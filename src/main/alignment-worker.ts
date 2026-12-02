import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isMainThread, parentPort } from 'node:worker_threads';
import { alignAudioAndScript, disposeCachedSessions } from '../engine/align-pipeline.js';
import { decodeAudio16kMono, writePreviewWav16k } from '../engine/ffmpeg.js';
import { getModelPaths } from '../engine/model-manager.js';
import { runSileroVad, type SpeechIsland } from '../engine/silero-vad.js';
import type {
  AlignmentSettings,
  BatchProgressStage,
  ExecutionProvider,
  PronunciationEntry,
  SubtitleCue,
} from '../shared/types.js';

export interface WorkerAlignPayload {
  taskId: string;
  batchId: string;
  rowId: string;
  audioPath: string;
  scriptLines: string[];
  settings: AlignmentSettings;
  pronunciationDict: PronunciationEntry[];
  modelsDir: string;
  ffmpegPath?: string;
  previewCacheDir: string;
}

export interface WorkerVadPayload {
  taskId: string;
  audioPath: string;
  modelsDir: string;
  ffmpegPath?: string;
  reservedCpuCores: number;
}

export type WorkerRequest =
  | { type: 'align'; payload: WorkerAlignPayload }
  | { type: 'vad'; payload: WorkerVadPayload }
  | { type: 'cancel'; batchId?: string; taskId?: string }
  | { type: 'shutdown' };

export type WorkerResponse =
  | {
      type: 'progress';
      taskId: string;
      batchId: string;
      rowId: string;
      stage: BatchProgressStage;
      progress: number;
      message?: string;
    }
  | {
      type: 'alignResult';
      taskId: string;
      batchId: string;
      rowId: string;
      cues: SubtitleCue[];
      durationMs: number;
      peaks: number[];
      vadIslands: SpeechIsland[];
      previewWavPath: string | null;
      elapsedMs: number;
      executionProvider: ExecutionProvider;
      fallbackReason: string | null;
    }
  | {
      type: 'vadResult';
      taskId: string;
      vadIslands: SpeechIsland[];
    }
  | {
      type: 'cancelled';
      taskId: string;
      batchId?: string;
      rowId?: string;
    }
  | {
      type: 'error';
      taskId: string;
      batchId?: string;
      rowId?: string;
      error: string;
    };

export function getPreviewWavPathForAudio(
  previewCacheDir: string,
  audioPath: string,
): string {
  const hash = crypto
    .createHash('sha256')
    .update(path.resolve(audioPath))
    .digest('hex')
    .slice(0, 24);
  return path.join(previewCacheDir, `${hash}.wav`);
}

interface QueuedTask {
  kind: 'align' | 'vad';
  taskId: string;
  batchId?: string;
  rowId?: string;
  run: (signal: AbortSignal) => Promise<void>;
}

function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError';
}

function resolveMessagePort(): {
  postMessage: (msg: WorkerResponse) => void;
  onMessage: (listener: (msg: WorkerRequest) => void) => void;
} | null {
  const utilityPort = (
    process as NodeJS.Process & {
      parentPort?: {
        postMessage: (msg: unknown) => void;
        on: (event: 'message', listener: (ev: { data: unknown }) => void) => void;
      };
    }
  ).parentPort;

  if (utilityPort) {
    return {
      postMessage: (msg) => utilityPort.postMessage(msg),
      onMessage: (listener) => {
        utilityPort.on('message', (ev) => {
          listener(ev.data as WorkerRequest);
        });
      },
    };
  }

  if (!isMainThread && parentPort) {
    const workerPort = parentPort;
    return {
      postMessage: (msg) => workerPort.postMessage(msg),
      onMessage: (listener) => {
        workerPort.on('message', (msg: WorkerRequest) => {
          listener(msg);
        });
      },
    };
  }

  return null;
}

function startWorkerLoop(): void {
  const port = resolveMessagePort();
  if (!port) {
    throw new Error('alignment-worker started without parentPort');
  }

  const queue: QueuedTask[] = [];
  const cancelledTaskIds = new Set<string>();
  const cancelledBatchIds = new Set<string>();
  let activeTask: {
    taskId: string;
    batchId?: string;
    controller: AbortController;
  } | null = null;
  let processing = false;
  let shuttingDown = false;

  const post = (msg: WorkerResponse): void => {
    port.postMessage(msg);
  };

  const isTaskCancelled = (taskId: string, batchId?: string): boolean => {
    if (cancelledTaskIds.has(taskId)) return true;
    if (batchId && cancelledBatchIds.has(batchId)) return true;
    return false;
  };

  const drainQueue = async (): Promise<void> => {
    if (processing) return;
    processing = true;

    try {
      while (!shuttingDown) {
        const next = queue.shift();
        if (!next) break;

        if (isTaskCancelled(next.taskId, next.batchId)) {
          post({
            type: 'cancelled',
            taskId: next.taskId,
            batchId: next.batchId,
            rowId: next.rowId,
          });
          continue;
        }

        const controller = new AbortController();
        activeTask = {
          taskId: next.taskId,
          batchId: next.batchId,
          controller,
        };

        try {
          await next.run(controller.signal);
        } catch (err) {
          if (isAbortError(err) || controller.signal.aborted) {
            post({
              type: 'cancelled',
              taskId: next.taskId,
              batchId: next.batchId,
              rowId: next.rowId,
            });
          } else {
            const message = err instanceof Error ? err.message : String(err);
            post({
              type: 'error',
              taskId: next.taskId,
              batchId: next.batchId,
              rowId: next.rowId,
              error: message,
            });
          }
        } finally {
          activeTask = null;
        }
      }
    } finally {
      processing = false;
    }
  };

  port.onMessage((msg: WorkerRequest) => {
    switch (msg.type) {
      case 'align': {
        const p = msg.payload;
        queue.push({
          kind: 'align',
          taskId: p.taskId,
          batchId: p.batchId,
          rowId: p.rowId,
          run: async (signal) => {
            const result = await alignAudioAndScript({
              audioPath: p.audioPath,
              scriptLines: p.scriptLines,
              settings: p.settings,
              pronunciationDict: p.pronunciationDict,
              modelsDir: p.modelsDir,
              ffmpegPath: p.ffmpegPath,
              signal,
              onProgress: (update) => {
                post({
                  type: 'progress',
                  taskId: p.taskId,
                  batchId: p.batchId,
                  rowId: p.rowId,
                  stage: update.stage,
                  progress: update.progress,
                  message: update.message,
                });
              },
            });

            if (signal.aborted) {
              const abortErr = new Error('Alignment aborted before preview cache');
              abortErr.name = 'AbortError';
              throw abortErr;
            }

            const previewWavPath = getPreviewWavPathForAudio(
              p.previewCacheDir,
              p.audioPath,
            );
            let resolvedPreviewPath: string | null = null;
            try {
              if (!fs.existsSync(previewWavPath)) {
                await writePreviewWav16k(
                  p.audioPath,
                  previewWavPath,
                  p.ffmpegPath,
                  signal,
                );
              }
              resolvedPreviewPath = previewWavPath;
            } catch (err) {
              if (isAbortError(err)) throw err;
              // Preview WAV is helpful for seeking, but never fail alignment if caching fails.
              resolvedPreviewPath = null;
            }

            post({
              type: 'alignResult',
              taskId: p.taskId,
              batchId: p.batchId,
              rowId: p.rowId,
              cues: result.cues,
              durationMs: result.durationMs,
              peaks: result.peaks,
              vadIslands: result.vadIslands,
              previewWavPath: resolvedPreviewPath,
              elapsedMs: result.elapsedMs,
              executionProvider: result.executionProvider,
              fallbackReason: result.fallbackReason,
            });
          },
        });
        void drainQueue();
        break;
      }

      case 'vad': {
        const p = msg.payload;
        queue.push({
          kind: 'vad',
          taskId: p.taskId,
          run: async (signal) => {
            const modelPaths = getModelPaths({
              modelsDir: p.modelsDir,
              ffmpegPath: p.ffmpegPath,
            });
            if (!fs.existsSync(modelPaths.sileroVadPath)) {
              post({
                type: 'vadResult',
                taskId: p.taskId,
                vadIslands: [],
              });
              return;
            }
            const decoded = await decodeAudio16kMono(
              p.audioPath,
              p.ffmpegPath,
              signal,
            );
            const vad = await runSileroVad(decoded.samples, modelPaths.sileroVadPath, {
              intraOpNumThreads: Math.max(1, 2 - Math.min(1, p.reservedCpuCores)),
              signal,
            });
            post({
              type: 'vadResult',
              taskId: p.taskId,
              vadIslands: vad.speechIslands,
            });
          },
        });
        void drainQueue();
        break;
      }

      case 'cancel': {
        if (msg.taskId) {
          cancelledTaskIds.add(msg.taskId);
        }
        if (msg.batchId) {
          cancelledBatchIds.add(msg.batchId);
        }
        if (!msg.taskId && !msg.batchId) {
          if (activeTask) {
            activeTask.controller.abort();
          }
          for (const queued of queue) {
            cancelledTaskIds.add(queued.taskId);
          }
          break;
        }
        if (
          activeTask &&
          ((msg.taskId && activeTask.taskId === msg.taskId) ||
            (msg.batchId && activeTask.batchId === msg.batchId))
        ) {
          activeTask.controller.abort();
        }
        break;
      }

      case 'shutdown': {
        shuttingDown = true;
        if (activeTask) {
          activeTask.controller.abort();
        }
        queue.length = 0;
        void disposeCachedSessions().finally(() => {
          process.exit(0);
        });
        break;
      }
    }
  });
}

if (resolveMessagePort()) {
  startWorkerLoop();
}
