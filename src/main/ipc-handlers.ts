import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  shell,
  utilityProcess,
  type UtilityProcess,
} from 'electron';
import {
  computeWaveformPeaks,
  decodeAudio16kMono,
  probeAudioDurationMs,
} from '../engine/ffmpeg.js';
import {
  downloadModels,
  getModelPaths,
  getModelStatus,
  importModelsFromDir,
  verifyModels,
} from '../engine/model-manager.js';
import type { SpeechIsland } from '../engine/silero-vad.js';
import { hasBurmeseScript } from '../shared/burmese-text.js';
import { sortByNaturalFilename } from '../shared/natural-sort.js';
import { serializeSrt } from '../shared/srt.js';
import {
  IPC_CHANNELS,
  type AlignmentSettings,
  type AppSettings,
  type BatchProgressEvent,
  type BatchRow,
  type ExecutionProvider,
  type ExportSettings,
  type ModelStatus,
  type PronunciationEntry,
  type SubtitleCue,
  type WaveformPeaksPayload,
} from '../shared/types.js';
import type {
  WorkerRequest,
  WorkerResponse,
} from './alignment-worker.js';
import type { AudioStreamServer } from './audio-server.js';
import type { SettingsStore } from './settings-store.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MEDIA_EXTENSIONS = new Set([
  '.wav',
  '.mp3',
  '.m4a',
  '.aac',
  '.ogg',
  '.opus',
  '.flac',
  '.wma',
  '.mp4',
  '.mov',
  '.mkv',
  '.webm',
  '.avi',
  '.ts',
  '.m4v',
]);

const SKIPPED_SCAN_DIRS = new Set([
  '.git',
  'node_modules',
  '$recycle.bin',
  'system volume information',
]);

export interface MainIpcServices {
  dispose: () => Promise<void>;
}

interface PendingTask {
  resolve: (msg: WorkerResponse) => void;
  reject: (err: Error) => void;
  onProgress?: (event: {
    stage: BatchProgressEvent['stage'];
    progress: number;
    message?: string;
  }) => void;
}

function getPreviewWavPath(previewCacheDir: string, audioPath: string): string {
  const hash = crypto
    .createHash('sha256')
    .update(path.resolve(audioPath))
    .digest('hex')
    .slice(0, 24);
  return path.join(previewCacheDir, `${hash}.wav`);
}

async function writeFloat32AsWav16k(
  samples: Float32Array,
  outWavPath: string,
): Promise<string> {
  await fsp.mkdir(path.dirname(outWavPath), { recursive: true });
  const dataBytes = samples.length * 2;
  const buf = Buffer.allocUnsafe(44 + dataBytes);

  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(16000, 24);
  buf.writeUInt32LE(32000, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataBytes, 40);

  for (let i = 0; i < samples.length; i++) {
    const sample = samples[i] ?? 0;
    const clamped = Math.max(-32768, Math.min(32767, Math.round(sample * 32768)));
    buf.writeInt16LE(clamped, 44 + i * 2);
  }

  const tmpPath = `${outWavPath}.${process.pid}.tmp`;
  try {
    await fsp.writeFile(tmpPath, buf);
    await fsp.rename(tmpPath, outWavPath);
    return outWavPath;
  } catch (err) {
    await fsp.rm(tmpPath, { force: true }).catch(() => undefined);
    throw err;
  }
}

function isMediaFile(filePath: string): boolean {
  return MEDIA_EXTENSIONS.has(path.extname(filePath).toLowerCase());
}

async function scanMediaFilesRecursive(rootDir: string): Promise<string[]> {
  const found: string[] = [];
  const stack: string[] = [path.resolve(rootDir)];

  while (stack.length > 0) {
    const currentDir = stack.pop();
    if (!currentDir) continue;

    let entries: fs.Dirent[];
    try {
      entries = await fsp.readdir(currentDir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIPPED_SCAN_DIRS.has(entry.name.toLowerCase())) {
          stack.push(fullPath);
        }
      } else if (entry.isFile() && isMediaFile(fullPath)) {
        found.push(fullPath);
      }
    }
  }

  return sortByNaturalFilename(found, (filePath) => path.relative(rootDir, filePath));
}

async function mapWithConcurrency<T, R>(
  items: ReadonlyArray<T>,
  limit: number,
  mapper: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const workerCount = Math.max(1, Math.min(limit, items.length));

  const runWorker = async (): Promise<void> => {
    while (true) {
      const idx = cursor++;
      if (idx >= items.length) break;
      const item = items[idx];
      if (item === undefined) continue;
      results[idx] = await mapper(item, idx);
    }
  };

  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}

function sanitizeFileStem(raw: string, fallback: string): string {
  // Always strip directory components, path separators, NUL bytes, and traversal dots.
  const base = path.basename(raw.replace(/[\0<>:"|?*]/g, '_'));
  const ext = path.extname(base);
  const stem = (ext ? base.slice(0, -ext.length) : base)
    .replace(/[\\/]/g, '_')
    .replace(/^\.+/, '')
    .trim();
  return stem.length > 0 && stem !== '.' && stem !== '..' ? stem : fallback;
}

function isPathInsideDir(targetPath: string, baseDir: string): boolean {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(targetPath);
  const rel = path.relative(resolvedBase, resolvedTarget);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function resolveSrtOutputPath(
  audioPath: string | null,
  audioName: string,
  rowId: string,
  exportSettings: ExportSettings,
): string | null {
  const safeRowId = rowId.replace(/[^a-zA-Z0-9_-]/g, '_') || 'row';
  const rawName = audioPath ? path.basename(audioPath) : audioName;
  const baseName = sanitizeFileStem(rawName, `subtitle-${safeRowId}`);

  if (exportSettings.outputMode === 'folder' && exportSettings.outputDir.trim().length > 0) {
    const outDir = path.resolve(exportSettings.outputDir.trim());
    const candidate = path.join(outDir, `${baseName}.srt`);
    if (!isPathInsideDir(candidate, outDir)) {
      throw new Error('Invalid SRT output path outside target directory');
    }
    return candidate;
  }

  if (audioPath && audioPath.trim().length > 0) {
    const audioDir = path.dirname(path.resolve(audioPath));
    const candidate = path.join(audioDir, `${baseName}.srt`);
    if (!isPathInsideDir(candidate, audioDir)) {
      throw new Error('Invalid SRT output path outside audio directory');
    }
    return candidate;
  }

  if (exportSettings.outputDir.trim().length > 0) {
    const outDir = path.resolve(exportSettings.outputDir.trim());
    const candidate = path.join(outDir, `${baseName}.srt`);
    if (!isPathInsideDir(candidate, outDir)) {
      throw new Error('Invalid SRT output path outside target directory');
    }
    return candidate;
  }

  return null;
}

async function writeSrtFileAtomic(
  outputPath: string,
  cues: ReadonlyArray<SubtitleCue>,
  exportSettings: ExportSettings,
): Promise<string> {
  const resolved = path.resolve(outputPath);
  await fsp.mkdir(path.dirname(resolved), { recursive: true });
  const content = serializeSrt(cues, {
    utf8Bom: exportSettings.utf8Bom,
    autoWrapLines: exportSettings.autoWrapLines,
    maxLineSyllables: exportSettings.maxLineSyllables,
  });
  const tmpPath = `${resolved}.${process.pid}.tmp`;
  try {
    await fsp.writeFile(tmpPath, content, 'utf8');
    await fsp.rename(tmpPath, resolved);
    return resolved;
  } catch (err) {
    await fsp.rm(tmpPath, { force: true }).catch(() => undefined);
    throw err;
  }
}

class AlignmentWorkerClient {
  private worker: UtilityProcess | null = null;
  private readonly pending = new Map<string, PendingTask>();
  private activeAlignCount = 0;

  public isBusy(): boolean {
    return this.activeAlignCount > 0;
  }

  private ensureWorker(): UtilityProcess {
    if (this.worker) {
      return this.worker;
    }

    const workerPath = path.join(__dirname, 'alignment-worker.js');
    // Run ONNX Runtime (DirectML / CoreML / CPU) inside a dedicated Electron
    // UtilityProcess so native GPU/ONNX DLL teardown never deadlocks or crashes
    // the main browser process on exit.
    const worker = utilityProcess.fork(workerPath, [], {
      serviceName: 'BurmaSub Alignment Engine',
    });

    worker.on('message', (msg: WorkerResponse) => {
      const entry = this.pending.get(msg.taskId);
      if (!entry) return;

      if (msg.type === 'progress') {
        entry.onProgress?.({
          stage: msg.stage,
          progress: msg.progress,
          message: msg.message,
        });
        return;
      }

      this.pending.delete(msg.taskId);
      if (msg.type === 'error') {
        entry.reject(new Error(msg.error));
        return;
      }
      entry.resolve(msg);
    });

    worker.on('exit', (code) => {
      if (code !== 0) {
        this.rejectAllPending(new Error(`Alignment worker exited with code ${code}`));
      } else {
        this.rejectAllPending(new Error('Alignment worker stopped'));
      }
      if (this.worker === worker) {
        this.worker = null;
      }
    });

    this.worker = worker;
    return worker;
  }

  private rejectAllPending(err: Error): void {
    for (const [taskId, entry] of this.pending.entries()) {
      this.pending.delete(taskId);
      entry.reject(err);
    }
  }

  public async runAlign(
    payload: Omit<
      Extract<WorkerRequest, { type: 'align' }>['payload'],
      'taskId'
    >,
    onProgress?: PendingTask['onProgress'],
  ): Promise<
    | { cancelled: true }
    | {
        cancelled: false;
        cues: SubtitleCue[];
        durationMs: number;
        peaks: number[];
        vadIslands: SpeechIsland[];
        previewWavPath: string | null;
        elapsedMs: number;
        executionProvider: ExecutionProvider;
        fallbackReason: string | null;
      }
  > {
    const taskId = crypto.randomUUID();
    const worker = this.ensureWorker();
    this.activeAlignCount++;

    try {
      const response = await new Promise<WorkerResponse>((resolve, reject) => {
        this.pending.set(taskId, { resolve, reject, onProgress });
        const request: WorkerRequest = {
          type: 'align',
          payload: { ...payload, taskId },
        };
        worker.postMessage(request);
      });

      if (response.type === 'cancelled') {
        return { cancelled: true };
      }
      if (response.type !== 'alignResult') {
        throw new Error(`Unexpected worker response type: ${response.type}`);
      }
      return {
        cancelled: false,
        cues: response.cues,
        durationMs: response.durationMs,
        peaks: response.peaks,
        vadIslands: response.vadIslands,
        previewWavPath: response.previewWavPath,
        elapsedMs: response.elapsedMs,
        executionProvider: response.executionProvider,
        fallbackReason: response.fallbackReason,
      };
    } finally {
      this.activeAlignCount = Math.max(0, this.activeAlignCount - 1);
    }
  }

  public async runVad(payload: {
    audioPath: string;
    modelsDir: string;
    reservedCpuCores: number;
  }): Promise<SpeechIsland[]> {
    const taskId = crypto.randomUUID();
    const worker = this.ensureWorker();

    const response = await new Promise<WorkerResponse>((resolve, reject) => {
      this.pending.set(taskId, { resolve, reject });
      const request: WorkerRequest = {
        type: 'vad',
        payload: { ...payload, taskId },
      };
      worker.postMessage(request);
    });

    if (response.type === 'vadResult') {
      return response.vadIslands;
    }
    return [];
  }

  public cancel(batchId?: string): void {
    if (!this.worker) return;
    const request: WorkerRequest = { type: 'cancel', batchId };
    this.worker.postMessage(request);
  }

  public async dispose(): Promise<void> {
    const worker = this.worker;
    this.worker = null;
    this.rejectAllPending(new Error('Application shutting down'));
    if (!worker) return;

    try {
      const req: WorkerRequest = { type: 'shutdown' };
      worker.postMessage(req);
    } catch {
      // Ignore if worker already closed.
    }

    await new Promise<void>((resolve) => {
      let settled = false;
      let killTimer: ReturnType<typeof setTimeout> | undefined;
      let forceResolveTimer: ReturnType<typeof setTimeout> | undefined;
      const finish = () => {
        if (settled) return;
        settled = true;
        if (killTimer) clearTimeout(killTimer);
        if (forceResolveTimer) clearTimeout(forceResolveTimer);
        resolve();
      };
      killTimer = setTimeout(() => {
        try {
          worker.kill();
        } catch {
          // Ignore if already exited.
        }
        forceResolveTimer = setTimeout(finish, 300);
        forceResolveTimer.unref?.();
      }, 900);
      killTimer.unref?.();
      worker.once('exit', finish);
    });
  }
}

export function registerIpcHandlers(deps: {
  getMainWindow: () => BrowserWindow | null;
  audioServer: AudioStreamServer;
  settingsStore: SettingsStore;
  previewCacheDir: string;
}): MainIpcServices {
  const { getMainWindow, audioServer, settingsStore, previewCacheDir } = deps;
  const workerClient = new AlignmentWorkerClient();
  const cancelledBatches = new Set<string>();
  const activeBatches = new Set<string>();
  let activeDownloadPromise: Promise<ModelStatus> | null = null;
  let lastExecutionProvider: ExecutionProvider | undefined;
  let lastExecutionFallbackReason: string | null = null;

  const attachProviderStatus = (status: ModelStatus): ModelStatus =>
    lastExecutionProvider
      ? {
          ...status,
          activeExecutionProvider: lastExecutionProvider,
          executionFallbackReason: lastExecutionFallbackReason,
        }
      : status;

  const sendToRenderer = (channel: string, payload: unknown): void => {
    const win = getMainWindow();
    if (!win || win.isDestroyed()) return;
    win.webContents.send(channel, payload);
  };

  const emitBatchProgress = (event: BatchProgressEvent): void => {
    sendToRenderer(IPC_CHANNELS.batchProgress, event);
  };

  const getActiveModelsDir = async (): Promise<string> => {
    const settings = await settingsStore.load();
    return settingsStore.resolveModelsDir(settings);
  };

  // Validate that every IPC call originates from the active main window's top-level frame.
  const assertTrustedSender = (event: Electron.IpcMainInvokeEvent): void => {
    const win = getMainWindow();
    if (!win || win.isDestroyed() || event.sender !== win.webContents) {
      throw new Error('Untrusted IPC sender');
    }
    const senderFrame = event.senderFrame;
    if (senderFrame && senderFrame !== win.webContents.mainFrame) {
      throw new Error('IPC calls are only permitted from the main frame');
    }
  };

  const handleTrusted = <TArgs extends unknown[], TResult>(
    channel: string,
    handler: (event: Electron.IpcMainInvokeEvent, ...args: TArgs) => Promise<TResult> | TResult,
  ): void => {
    ipcMain.handle(channel, (event, ...args) => {
      assertTrustedSender(event);
      return handler(event, ...(args as TArgs));
    });
  };

  // --- File & Folder Dialogs + Clipboard ---

  handleTrusted(IPC_CHANNELS.selectAudioFiles, async (): Promise<string[]> => {
    const win = getMainWindow();
    const dialogOpts: Electron.OpenDialogOptions = {
      title: '选择音视频文件',
      properties: ['openFile', 'multiSelections'],
      filters: [
        {
          name: '音视频文件',
          extensions: [
            'wav',
            'mp3',
            'm4a',
            'aac',
            'ogg',
            'opus',
            'flac',
            'wma',
            'mp4',
            'mov',
            'mkv',
            'webm',
            'avi',
            'ts',
            'm4v',
          ],
        },
        { name: '所有文件', extensions: ['*'] },
      ],
    };
    const res = win
      ? await dialog.showOpenDialog(win, dialogOpts)
      : await dialog.showOpenDialog(dialogOpts);
    if (res.canceled || res.filePaths.length === 0) return [];
    const sorted = sortByNaturalFilename(res.filePaths, (p) => path.basename(p));
    for (const filePath of sorted) {
      audioServer.registerAudio(filePath);
    }
    return sorted;
  });

  handleTrusted(
    IPC_CHANNELS.selectAudioFolder,
    async (): Promise<{ folderPath: string; files: string[] } | null> => {
      const win = getMainWindow();
      const dialogOpts: Electron.OpenDialogOptions = {
        title: '选择音视频文件夹',
        properties: ['openDirectory'],
      };
      const res = win
        ? await dialog.showOpenDialog(win, dialogOpts)
        : await dialog.showOpenDialog(dialogOpts);
      const folderPath = res.filePaths[0];
      if (res.canceled || !folderPath) return null;

      const files = await scanMediaFilesRecursive(folderPath);
      for (const filePath of files) {
        audioServer.registerAudio(filePath);
      }
      return { folderPath, files };
    },
  );

  handleTrusted(IPC_CHANNELS.selectOutputFolder, async (): Promise<string | null> => {
    const win = getMainWindow();
    const dialogOpts: Electron.OpenDialogOptions = {
      title: '选择 SRT 导出目录',
      properties: ['openDirectory', 'createDirectory'],
    };
    const res = win
      ? await dialog.showOpenDialog(win, dialogOpts)
      : await dialog.showOpenDialog(dialogOpts);
    if (res.canceled) return null;
    return res.filePaths[0] ?? null;
  });

  handleTrusted(
    IPC_CHANNELS.inspectMediaPaths,
    async (
      _event,
      rawPaths: string[],
    ): Promise<Array<{ path: string; name: string; durationMs: number | null }>> => {
      if (!Array.isArray(rawPaths) || rawPaths.length === 0) {
        return [];
      }

      const unique = new Map<string, string>();
      for (const rawPath of rawPaths) {
        if (typeof rawPath !== 'string' || rawPath.trim().length === 0) continue;
        const resolved = path.resolve(rawPath);
        try {
          const stat = await fsp.stat(resolved);
          if (stat.isDirectory()) {
            const scanned = await scanMediaFilesRecursive(resolved);
            for (const file of scanned) {
              unique.set(path.resolve(file), path.resolve(file));
            }
          } else if (stat.isFile() && isMediaFile(resolved)) {
            unique.set(resolved, resolved);
          }
        } catch {
          // Ignore non-existent or inaccessible dropped path.
        }
      }

      const sortedFiles = sortByNaturalFilename([...unique.values()], (p) =>
        path.basename(p),
      );

      return mapWithConcurrency(sortedFiles, 4, async (filePath) => {
        audioServer.registerAudio(filePath);
        let durationMs: number | null = null;
        try {
          durationMs = await probeAudioDurationMs(filePath);
        } catch {
          durationMs = null;
        }
        return {
          path: filePath,
          name: path.basename(filePath),
          durationMs,
        };
      });
    },
  );

  handleTrusted(
    IPC_CHANNELS.readClipboard,
    async (): Promise<{ html?: string; plain?: string }> => {
      let html: string | undefined;
      let plain: string | undefined;

      try {
        const items = await clipboard.read();
        for (const item of items) {
          if (!html && item.types.includes('text/html')) {
            const blob = await item.getType('text/html');
            if (blob instanceof Blob) {
              html = await blob.text();
            }
          }
          if (!plain && item.types.includes('text/plain')) {
            const blob = await item.getType('text/plain');
            if (blob instanceof Blob) {
              plain = await blob.text();
            }
          }
        }
      } catch {
        // Fall through to readText() below.
      }

      if (!plain) {
        try {
          const text = await clipboard.readText();
          if (text) plain = text;
        } catch {
          plain = undefined;
        }
      }

      return {
        ...(html ? { html } : {}),
        ...(plain ? { plain } : {}),
      };
    },
  );

  // --- Model Management ---

  handleTrusted(IPC_CHANNELS.getModelStatus, async (): Promise<ModelStatus> => {
    const modelsDir = await getActiveModelsDir();
    return attachProviderStatus(await getModelStatus({ modelsDir }));
  });

  handleTrusted(IPC_CHANNELS.verifyModels, async (): Promise<ModelStatus> => {
    const modelsDir = await getActiveModelsDir();
    return attachProviderStatus(await verifyModels({ modelsDir }));
  });

  handleTrusted(IPC_CHANNELS.importModels, async (): Promise<ModelStatus> => {
    const modelsDir = await getActiveModelsDir();
    const win = getMainWindow();
    const dialogOpts: Electron.OpenDialogOptions = {
      title: '选择离线模型目录（包含 mms-fa 与 silero-vad）',
      properties: ['openDirectory'],
    };
    const res = win
      ? await dialog.showOpenDialog(win, dialogOpts)
      : await dialog.showOpenDialog(dialogOpts);
    const srcDir = res.filePaths[0];
    if (res.canceled || !srcDir) {
      return getModelStatus({ modelsDir });
    }
    return importModelsFromDir(srcDir, { modelsDir });
  });

  handleTrusted(IPC_CHANNELS.openModelsDir, async (): Promise<void> => {
    const modelsDir = await getActiveModelsDir();
    await fsp.mkdir(modelsDir, { recursive: true });
    const stat = await fsp.stat(modelsDir);
    if (!stat.isDirectory()) {
      throw new Error('Models path is not a directory');
    }
    const errMsg = await shell.openPath(modelsDir);
    if (errMsg) {
      throw new Error(errMsg);
    }
  });

  handleTrusted(IPC_CHANNELS.downloadModels, async (): Promise<ModelStatus> => {
    if (activeDownloadPromise) {
      return activeDownloadPromise;
    }

    const modelsDir = await getActiveModelsDir();
    activeDownloadPromise = downloadModels({
      modelsDir,
      mirror: 'auto',
      onProgress: (status) => {
        sendToRenderer(IPC_CHANNELS.modelDownloadProgress, status);
      },
    }).finally(() => {
      activeDownloadPromise = null;
    });

    return activeDownloadPromise;
  });

  // --- Settings ---

  handleTrusted(IPC_CHANNELS.getSettings, async (): Promise<AppSettings> => {
    return settingsStore.load();
  });

  handleTrusted(
    IPC_CHANNELS.saveSettings,
    async (_event, patch: Partial<AppSettings>): Promise<AppSettings> => {
      const prev = await settingsStore.load();
      const saved = await settingsStore.save(patch ?? {});
      if (
        patch?.alignment?.computeDevice !== undefined &&
        patch.alignment.computeDevice !== prev.alignment.computeDevice
      ) {
        lastExecutionProvider = undefined;
        lastExecutionFallbackReason = null;
      }
      return saved;
    },
  );

  // --- Waveform & Preview WAV ---

  handleTrusted(
    IPC_CHANNELS.extractWaveformPeaks,
    async (
      _event,
      payload: { rowId: string; audioPath: string; peaksPerSecond?: number },
    ): Promise<WaveformPeaksPayload> => {
      if (
        !payload ||
        typeof payload.audioPath !== 'string' ||
        payload.audioPath.trim().length === 0 ||
        !isMediaFile(payload.audioPath)
      ) {
        throw new Error('Unsupported or invalid media file path');
      }
      const peaksPerSecond = payload.peaksPerSecond ?? 100;
      const decoded = await decodeAudio16kMono(payload.audioPath);
      const peaks = computeWaveformPeaks(decoded.samples, peaksPerSecond);

      const previewWavPath = getPreviewWavPath(previewCacheDir, payload.audioPath);
      try {
        if (!fs.existsSync(previewWavPath)) {
          await writeFloat32AsWav16k(decoded.samples, previewWavPath);
        }
        audioServer.registerAudio(payload.audioPath, previewWavPath);
      } catch {
        audioServer.registerAudio(payload.audioPath);
      }

      let vadIslands: SpeechIsland[] | undefined;
      try {
        const settings = await settingsStore.load();
        const modelsDir = settingsStore.resolveModelsDir(settings);
        const modelPaths = getModelPaths({ modelsDir });
        if (fs.existsSync(modelPaths.sileroVadPath) && !workerClient.isBusy()) {
          const islands = await workerClient.runVad({
            audioPath: payload.audioPath,
            modelsDir,
            reservedCpuCores: settings.alignment.reservedCpuCores,
          });
          if (islands.length > 0) {
            vadIslands = islands;
          }
        }
      } catch {
        // Optional VAD islands on waveform inspection; never fail waveform loading.
      }

      return {
        rowId: payload.rowId,
        audioPath: payload.audioPath,
        durationMs: decoded.durationMs,
        sampleRate: decoded.sampleRate,
        peaks,
        peaksPerSecond,
        ...(vadIslands ? { vadIslands } : {}),
      };
    },
  );

  // --- Alignment (Single Row & Batch) ---

  const alignSingleRowInternal = async (params: {
    batchId: string;
    row: BatchRow;
    settings: AlignmentSettings;
    pronunciationDict: PronunciationEntry[];
    exportSettings?: ExportSettings;
    modelsDir: string;
  }): Promise<{
    cancelled: boolean;
    cues: SubtitleCue[];
    outputPath: string | null;
    durationMs: number;
    elapsedMs: number;
    executionProvider?: ExecutionProvider;
    fallbackReason?: string | null;
  }> => {
    const { batchId, row, settings, pronunciationDict, exportSettings, modelsDir } = params;
    if (!row.audioPath) {
      throw new Error(`Row "${row.audioName}" has no audio file path`);
    }
    const cleanLines = row.scriptLines
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    if (cleanLines.length === 0) {
      throw new Error(`Row "${row.audioName}" has no script lines to align`);
    }

    const res = await workerClient.runAlign(
      {
        batchId,
        rowId: row.id,
        audioPath: row.audioPath,
        scriptLines: cleanLines,
        settings,
        pronunciationDict,
        modelsDir,
        previewCacheDir,
      },
      (progress) => {
        emitBatchProgress({
          batchId,
          rowId: row.id,
          status: 'processing',
          stage: progress.stage,
          progress: progress.progress,
          message: progress.message,
        });
      },
    );

    if (res.cancelled) {
      return {
        cancelled: true,
        cues: row.cues,
        outputPath: row.outputPath ?? null,
        durationMs: row.durationMs ?? 0,
        elapsedMs: 0,
      };
    }

    if (res.previewWavPath) {
      audioServer.registerAudio(row.audioPath, res.previewWavPath);
    }
    lastExecutionProvider = res.executionProvider;
    lastExecutionFallbackReason = res.fallbackReason;

    let outputPath: string | null = row.outputPath ?? null;
    if (exportSettings) {
      const targetPath = resolveSrtOutputPath(
        row.audioPath,
        row.audioName,
        row.id,
        exportSettings,
      );
      if (targetPath) {
        emitBatchProgress({
          batchId,
          rowId: row.id,
          status: 'processing',
          stage: 'exporting',
          progress: 97,
          message: `Exporting ${path.basename(targetPath)}`,
        });
        outputPath = await writeSrtFileAtomic(
          targetPath,
          res.cues,
          exportSettings,
        );
      }
    }

    return {
      cancelled: false,
      cues: res.cues,
      outputPath,
      durationMs: res.durationMs,
      elapsedMs: res.elapsedMs,
      executionProvider: res.executionProvider,
      fallbackReason: res.fallbackReason,
    };
  };

  handleTrusted(
    IPC_CHANNELS.alignRow,
    async (
      _event,
      payload: {
        row: BatchRow;
        settings: AlignmentSettings;
        pronunciationDict: PronunciationEntry[];
        exportSettings?: ExportSettings;
      },
    ): Promise<{
      rowId: string;
      cues: SubtitleCue[];
      outputPath?: string | null;
      durationMs: number;
    }> => {
      const modelsDir = await getActiveModelsDir();
      const batchId = `single-${crypto.randomUUID()}`;
      activeBatches.add(batchId);

      try {
        const res = await alignSingleRowInternal({
          batchId,
          row: payload.row,
          settings: payload.settings,
          pronunciationDict: payload.pronunciationDict,
          exportSettings: payload.exportSettings,
          modelsDir,
        });

        if (res.cancelled) {
          emitBatchProgress({
            batchId,
            rowId: payload.row.id,
            status: payload.row.cues.length > 0 ? 'done' : 'ready',
            stage: 'cancelled',
            progress: 0,
            message: '对齐已取消',
          });
          throw new Error('Alignment cancelled');
        }

        emitBatchProgress({
          batchId,
          rowId: payload.row.id,
          status: 'done',
          stage: 'done',
          progress: 100,
          cues: res.cues,
          outputPath: res.outputPath,
          durationMs: res.durationMs,
          elapsedMs: res.elapsedMs,
          executionProvider: res.executionProvider,
        });

        return {
          rowId: payload.row.id,
          cues: res.cues,
          outputPath: res.outputPath,
          durationMs: res.durationMs,
        };
      } catch (err) {
        if (!cancelledBatches.has(batchId)) {
          const message = err instanceof Error ? err.message : String(err);
          emitBatchProgress({
            batchId,
            rowId: payload.row.id,
            status: 'error',
            stage: 'error',
            progress: 0,
            error: message,
          });
        }
        throw err;
      } finally {
        activeBatches.delete(batchId);
        cancelledBatches.delete(batchId);
      }
    },
  );

  handleTrusted(
    IPC_CHANNELS.runBatch,
    async (
      _event,
      payload: {
        rows: BatchRow[];
        settings: AlignmentSettings;
        pronunciationDict: PronunciationEntry[];
        exportSettings: ExportSettings;
      },
    ): Promise<{
      batchId: string;
      completed: number;
      failed: number;
      skipped: number;
    }> => {
      const modelsDir = await getActiveModelsDir();
      const batchId = crypto.randomUUID();
      activeBatches.add(batchId);

      let completed = 0;
      let failed = 0;
      let skipped = 0;

      const eligible: BatchRow[] = [];
      for (const row of payload.rows) {
        const hasAudio = typeof row.audioPath === 'string' && row.audioPath.trim().length > 0;
        const hasBurmese = hasBurmeseScript(row.rawScript, row.scriptLines);
        const lockedSkip = payload.settings.skipLockedRows && row.locked;

        if (!hasAudio || !hasBurmese || lockedSkip) {
          skipped++;
          continue;
        }
        eligible.push(row);
      }

      for (const row of eligible) {
        emitBatchProgress({
          batchId,
          rowId: row.id,
          status: 'queued',
          stage: 'queued',
          progress: 0,
          message: '排队等待对齐',
        });
      }

      try {
        for (const row of eligible) {
          if (cancelledBatches.has(batchId)) {
            emitBatchProgress({
              batchId,
              rowId: row.id,
              status: row.cues.length > 0 ? 'done' : 'ready',
              stage: 'cancelled',
              progress: 0,
              message: '已取消',
            });
            continue;
          }

          try {
            const res = await alignSingleRowInternal({
              batchId,
              row,
              settings: payload.settings,
              pronunciationDict: payload.pronunciationDict,
              exportSettings: payload.exportSettings,
              modelsDir,
            });

            if (res.cancelled || cancelledBatches.has(batchId)) {
              emitBatchProgress({
                batchId,
                rowId: row.id,
                status: row.cues.length > 0 ? 'done' : 'ready',
                stage: 'cancelled',
                progress: 0,
                message: '已取消',
              });
              continue;
            }

            completed++;
            emitBatchProgress({
              batchId,
              rowId: row.id,
              status: 'done',
              stage: 'done',
              progress: 100,
              cues: res.cues,
              outputPath: res.outputPath,
              durationMs: res.durationMs,
              elapsedMs: res.elapsedMs,
              executionProvider: res.executionProvider,
              message: `已完成 (${res.cues.length} 条字幕)`,
            });
          } catch (err) {
            failed++;
            const message = err instanceof Error ? err.message : String(err);
            emitBatchProgress({
              batchId,
              rowId: row.id,
              status: 'error',
              stage: 'error',
              progress: 0,
              error: message,
              message,
            });
          }
        }
      } finally {
        activeBatches.delete(batchId);
        cancelledBatches.delete(batchId);
      }

      return { batchId, completed, failed, skipped };
    },
  );

  handleTrusted(
    IPC_CHANNELS.cancelBatch,
    async (_event, batchId?: string): Promise<void> => {
      if (batchId) {
        cancelledBatches.add(batchId);
        workerClient.cancel(batchId);
        return;
      }
      for (const activeId of activeBatches) {
        cancelledBatches.add(activeId);
      }
      workerClient.cancel();
    },
  );

  // --- SRT Export ---

  handleTrusted(
    IPC_CHANNELS.exportSrt,
    async (
      _event,
      payload: {
        rowId: string;
        audioPath: string | null;
        audioName: string;
        cues: SubtitleCue[];
        exportSettings: ExportSettings;
      },
    ): Promise<{ outputPath: string }> => {
      let targetPath = resolveSrtOutputPath(
        payload.audioPath,
        payload.audioName,
        payload.rowId,
        payload.exportSettings,
      );

      if (!targetPath) {
        const win = getMainWindow();
        const fallbackName =
          (payload.audioName || `subtitle-${payload.rowId}`).replace(/\.[^.]+$/, '') +
          '.srt';
        const saveOpts: Electron.SaveDialogOptions = {
          title: '导出 SRT 字幕',
          defaultPath: path.join(app.getPath('documents'), fallbackName),
          filters: [{ name: 'SubRip 字幕 (*.srt)', extensions: ['srt'] }],
        };
        const res = win
          ? await dialog.showSaveDialog(win, saveOpts)
          : await dialog.showSaveDialog(saveOpts);
        if (res.canceled || !res.filePath) {
          throw new Error('Export cancelled');
        }
        targetPath = res.filePath;
      }

      const outputPath = await writeSrtFileAtomic(
        targetPath,
        payload.cues,
        payload.exportSettings,
      );
      return { outputPath };
    },
  );

  handleTrusted(
    IPC_CHANNELS.exportBatchSrt,
    async (
      _event,
      payload: {
        rows: BatchRow[];
        exportSettings: ExportSettings;
      },
    ): Promise<{ exported: Array<{ rowId: string; outputPath: string }> }> => {
      const exported: Array<{ rowId: string; outputPath: string }> = [];
      const usedPaths = new Set<string>();

      for (const row of payload.rows) {
        if (row.cues.length === 0) continue;
        const resolved = resolveSrtOutputPath(
          row.audioPath,
          row.audioName,
          row.id,
          payload.exportSettings,
        );
        if (!resolved) continue;

        let finalPath = resolved;
        if (usedPaths.has(finalPath.toLowerCase())) {
          const dir = path.dirname(resolved);
          const stem = path.basename(resolved, '.srt');
          finalPath = path.join(dir, `${stem}_${row.order + 1}.srt`);
        }
        usedPaths.add(finalPath.toLowerCase());

        const outputPath = await writeSrtFileAtomic(
          finalPath,
          row.cues,
          payload.exportSettings,
        );
        exported.push({ rowId: row.id, outputPath });
      }

      return { exported };
    },
  );

  // --- Audio Preview URL & Reveal ---

  handleTrusted(
    IPC_CHANNELS.getAudioPlayUrl,
    async (_event, audioPath: string): Promise<string> => {
      if (
        typeof audioPath !== 'string' ||
        audioPath.trim().length === 0 ||
        !isMediaFile(audioPath)
      ) {
        throw new Error('Unsupported or invalid audio file path');
      }
      const previewWavPath = getPreviewWavPath(previewCacheDir, audioPath);
      const hasPreview = fs.existsSync(previewWavPath);
      audioServer.registerAudio(audioPath, hasPreview ? previewWavPath : undefined);
      return audioServer.getPlayUrl(audioPath);
    },
  );

  handleTrusted(
    IPC_CHANNELS.revealInFolder,
    async (_event, filePath: string): Promise<void> => {
      if (typeof filePath !== 'string' || filePath.trim().length === 0) {
        throw new Error('Invalid file path');
      }
      shell.showItemInFolder(path.resolve(filePath));
    },
  );

  return {
    dispose: async () => {
      for (const activeId of activeBatches) {
        cancelledBatches.add(activeId);
      }
      await workerClient.dispose();
    },
  };
}
