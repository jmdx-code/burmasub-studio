import os from 'node:os';
import {
  DEFAULT_ALIGNMENT_SETTINGS,
  type AlignmentSettings,
  type BatchProgressStage,
  type ComputeDevicePreference,
  type ExecutionProvider,
  type PronunciationEntry,
  type SubtitleCue,
} from '../shared/types.js';
import { refineAlignmentBoundaries, type CueAcousticDiagnostic } from './boundary-refiner.js';
import {
  computeRmsFrames,
  computeWaveformPeaks,
  decodeAudio16kMono,
} from './ffmpeg.js';
import {
  alignLines,
  generateEmissions,
  loadMmsAligner,
  type MmsAligner,
} from './mms-aligner.js';
import { getModelPaths } from './model-manager.js';
import {
  loadSileroVad,
  runSileroVad,
  type SileroVadSession,
  type SpeechIsland,
} from './silero-vad.js';

export interface PipelineProgressUpdate {
  stage: BatchProgressStage;
  progress: number;
  message?: string;
}

export interface AlignAudioAndScriptInput {
  audioPath: string;
  scriptLines: ReadonlyArray<string>;
  settings?: AlignmentSettings;
  pronunciationDict?: ReadonlyArray<PronunciationEntry>;
  modelsDir?: string;
  defaultModelsDir?: string;
  ffmpegPath?: string;
  signal?: AbortSignal;
  onProgress?: (update: PipelineProgressUpdate) => void;
  peaksPerSecond?: number;
  starFrequency?: 'segment' | 'line' | 'edges';
}

export interface AlignAudioAndScriptResult {
  cues: SubtitleCue[];
  diagnostics: CueAcousticDiagnostic[];
  durationMs: number;
  peaks: number[];
  vadIslands: SpeechIsland[];
  elapsedMs: number;
  executionProvider: ExecutionProvider;
  fallbackReason: string | null;
}

interface CachedEngineSessions {
  key: string;
  alignerPromise: Promise<MmsAligner>;
  vadPromise: Promise<SileroVadSession>;
}

let cachedSessions: CachedEngineSessions | null = null;

function computeIntraOpThreads(reservedCpuCores: number): number {
  const cpuCount = Math.max(1, os.cpus().length);
  const reserved = Math.max(0, Math.floor(reservedCpuCores));
  return Math.max(1, cpuCount - reserved);
}

function formatProviderLabel(provider: ExecutionProvider): string {
  switch (provider) {
    case 'dml':
      return 'DirectML GPU';
    case 'coreml':
      return 'CoreML GPU';
    case 'cuda':
      return 'CUDA GPU';
    default:
      return 'CPU';
  }
}

async function getOrLoadSessions(
  mmsModelPath: string,
  mmsVocabPath: string,
  sileroVadPath: string,
  intraOpNumThreads: number,
  computeDevice: ComputeDevicePreference,
): Promise<{ aligner: MmsAligner; vad: SileroVadSession }> {
  const key = `${mmsModelPath}|${mmsVocabPath}|${sileroVadPath}|${intraOpNumThreads}|${computeDevice}`;
  if (!cachedSessions || cachedSessions.key !== key) {
    if (cachedSessions) {
      void disposeCachedSessions();
    }
    const alignerPromise = loadMmsAligner(mmsModelPath, mmsVocabPath, {
      intraOpNumThreads,
      computeDevice,
    });
    const vadPromise = loadSileroVad(sileroVadPath, {
      intraOpNumThreads: Math.min(2, intraOpNumThreads),
    });
    cachedSessions = { key, alignerPromise, vadPromise };
  }

  try {
    const [aligner, vad] = await Promise.all([
      cachedSessions.alignerPromise,
      cachedSessions.vadPromise,
    ]);
    return { aligner, vad };
  } catch (err) {
    if (cachedSessions?.key === key) {
      cachedSessions = null;
    }
    throw err;
  }
}

/**
 * Release cached ONNX InferenceSessions cleanly (e.g. on app exit or settings thread change).
 */
export async function disposeCachedSessions(): Promise<void> {
  const current = cachedSessions;
  cachedSessions = null;
  if (!current) return;

  const [aligner, vad] = await Promise.all([
    current.alignerPromise.catch(() => null),
    current.vadPromise.catch(() => null),
  ]);
  await Promise.all([
    aligner ? aligner.session.release().catch(() => undefined) : Promise.resolve(),
    vad ? vad.session.release().catch(() => undefined) : Promise.resolve(),
  ]);
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    const err = new Error('Alignment pipeline aborted');
    err.name = 'AbortError';
    throw err;
  }
}

/**
 * End-to-end audio + Burmese script forced alignment pipeline:
 * FFmpeg 16kHz decode -> RMS + waveform peaks + Silero VAD v5 -> MMS-FA CTC -> Boundary refiner & 4-metric QA.
 */
export async function alignAudioAndScript(
  input: AlignAudioAndScriptInput,
): Promise<AlignAudioAndScriptResult> {
  const tStart = performance.now();
  const settings = input.settings ?? DEFAULT_ALIGNMENT_SETTINGS;
  const pronunciationDict = input.pronunciationDict ?? [];
  const peaksPerSecond = input.peaksPerSecond ?? 100;
  const starFrequency = input.starFrequency ?? 'segment';

  throwIfAborted(input.signal);

  const modelPaths = getModelPaths({
    modelsDir: input.modelsDir,
    defaultModelsDir: input.defaultModelsDir,
    ffmpegPath: input.ffmpegPath,
  });

  // 1. Decode 16kHz mono PCM
  input.onProgress?.({
    stage: 'decoding',
    progress: 5,
    message: 'Decoding 16kHz mono audio',
  });
  const decoded = await decodeAudio16kMono(
    input.audioPath,
    input.ffmpegPath,
    input.signal,
  );
  throwIfAborted(input.signal);

  // 2. Compute waveform peaks, RMS envelope, and Silero VAD
  input.onProgress?.({
    stage: 'vad',
    progress: 20,
    message: 'Extracting RMS envelope & Silero VAD speech islands',
  });
  const intraOpNumThreads = computeIntraOpThreads(settings.reservedCpuCores);
  const computeDevice = settings.computeDevice ?? 'auto';
  const sessionsPromise = getOrLoadSessions(
    modelPaths.mmsModelPath,
    modelPaths.mmsVocabPath,
    modelPaths.sileroVadPath,
    intraOpNumThreads,
    computeDevice,
  );

  const rms = computeRmsFrames(decoded.samples);
  const peaks = computeWaveformPeaks(decoded.samples, peaksPerSecond);
  const { aligner, vad: vadSession } = await sessionsPromise;
  throwIfAborted(input.signal);

  const vadResult = await runSileroVad(decoded.samples, vadSession, {
    signal: input.signal,
  });
  throwIfAborted(input.signal);

  // 3. Generate MMS-FA emissions (windowed, cancellable between chunks)
  const providerLabel = formatProviderLabel(aligner.executionProvider);
  input.onProgress?.({
    stage: 'mms',
    progress: 38,
    message: `Running MMS-FA acoustic inference (${providerLabel})`,
  });
  const emissionsResult = await generateEmissions(aligner, decoded.samples, {
    windowSeconds: 30,
    contextSeconds: 2,
    normalizeInput: false,
    signal: input.signal,
    onProgress: ({ ratio }) => {
      input.onProgress?.({
        stage: 'mms',
        progress: Math.round(38 + ratio * 48),
        message: `Running MMS-FA acoustic inference (${formatProviderLabel(aligner.executionProvider)})`,
      });
    },
  });
  throwIfAborted(input.signal);

  // 4. Band-pruned Viterbi CTC forced alignment
  input.onProgress?.({
    stage: 'postprocess',
    progress: 90,
    message: 'Aligning lines & refining subtitle boundaries',
  });
  const aligned = alignLines({
    aligner,
    emissionsResult,
    lines: input.scriptLines,
    pronunciationDict,
    starFrequency,
    ignoreParenthesizedNotes: settings.ignoreParenthesizedNotes,
  });

  // 5. Refine boundaries + 4-metric QA gate
  const refined = refineAlignmentBoundaries(
    aligned.cues,
    {
      durationMs: decoded.durationMs,
      rms,
      vad: vadResult,
    },
    settings,
  );

  const elapsedMs = Math.round(performance.now() - tStart);
  input.onProgress?.({
    stage: 'done',
    progress: 100,
    message: `Aligned ${refined.cues.length} cues in ${elapsedMs}ms`,
  });

  return {
    cues: refined.cues,
    diagnostics: refined.diagnostics,
    durationMs: decoded.durationMs,
    peaks,
    vadIslands: vadResult.speechIslands,
    elapsedMs,
    executionProvider: aligner.executionProvider,
    fallbackReason: aligner.fallbackReason,
  };
}
