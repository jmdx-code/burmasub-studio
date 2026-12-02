import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import ffmpegStatic from 'ffmpeg-static';

export const SAMPLE_RATE = 16000;
export const FRAME_STRIDE_SAMPLES = 320; // 20ms at 16kHz
export const DEFAULT_RMS_FRAME_LEN = 400; // 25ms at 16kHz

export interface DecodedAudio {
  samples: Float32Array;
  sampleRate: number;
  durationMs: number;
}

export interface RmsFrames {
  numFrames: number;
  strideMs: number;
  rmsLinear: Float32Array;
  rmsDb: Float32Array;
  peakLinear: Float32Array;
}

function normalizeStaticFfmpegPath(raw: unknown): string | null {
  let candidate: string | null = null;
  if (typeof raw === 'string' && raw.trim().length > 0) {
    candidate = raw.trim();
  } else if (
    raw !== null &&
    typeof raw === 'object' &&
    'default' in raw &&
    typeof (raw as { default: unknown }).default === 'string'
  ) {
    candidate = (raw as { default: string }).default.trim();
  }
  if (!candidate) return null;

  // When packaged inside Electron app.asar, native binaries reside in app.asar.unpacked
  const unpacked = candidate.replace(/app\.asar([\\/])/i, 'app.asar.unpacked$1');
  if (existsSync(unpacked)) {
    return unpacked;
  }
  return candidate;
}

/**
 * Cross-platform FFmpeg binary resolution:
 * explicit override -> process.env.FFMPEG_PATH -> ffmpeg-static (app.asar -> app.asar.unpacked)
 * -> D:\software\audiokit\ffmpeg_win\ffmpeg.exe -> 'ffmpeg' on PATH.
 */
export function resolveFfmpegPath(explicitPath?: string): string {
  const candidates: string[] = [];

  if (explicitPath && explicitPath.trim().length > 0) {
    candidates.push(explicitPath.trim());
  }
  const envPath = process.env['FFMPEG_PATH'];
  if (envPath && envPath.trim().length > 0) {
    candidates.push(envPath.trim());
  }
  const staticPath = normalizeStaticFfmpegPath(ffmpegStatic);
  if (staticPath) {
    candidates.push(staticPath);
  }
  if (process.platform === 'win32') {
    candidates.push('D:\\software\\audiokit\\ffmpeg_win\\ffmpeg.exe');
  }

  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return 'ffmpeg';
}

/**
 * Probe whether resolved FFmpeg binary is actually executable.
 */
export async function checkFfmpegAvailable(
  explicitPath?: string,
): Promise<{ available: boolean; path: string | null }> {
  const bin = resolveFfmpegPath(explicitPath);
  if (bin !== 'ffmpeg' && !existsSync(bin)) {
    return { available: false, path: null };
  }

  return new Promise((resolve) => {
    const child = spawn(bin, ['-version'], { windowsHide: true });
    let settled = false;
    const finish = (available: boolean) => {
      if (settled) return;
      settled = true;
      resolve({ available, path: available ? bin : null });
    };
    child.on('error', () => finish(false));
    child.on('close', (code) => finish(code === 0));
  });
}

function createAbortError(message = 'Operation aborted'): Error {
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

function runSpawnCapture(
  bin: string,
  args: ReadonlyArray<string>,
  signal?: AbortSignal,
): Promise<{ code: number | null; stdout: Buffer; stderr: string }> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError('FFmpeg aborted before start'));
  }

  return new Promise((resolve, reject) => {
    const child = spawn(bin, [...args], { windowsHide: true, shell: false });
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let settled = false;

    const cleanup = () => {
      if (signal && onAbort) {
        signal.removeEventListener('abort', onAbort);
      }
    };

    const onAbort = signal
      ? () => {
          if (settled) return;
          settled = true;
          try {
            child.kill('SIGTERM');
          } catch {
            // ignore kill error if already exited
          }
          cleanup();
          reject(createAbortError('FFmpeg process aborted'));
        }
      : null;

    if (signal && onAbort) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    child.stdout.on('data', (chunk: Buffer) => {
      stdoutChunks.push(chunk);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderrChunks.push(chunk);
    });
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({
        code,
        stdout: Buffer.concat(stdoutChunks),
        stderr: Buffer.concat(stderrChunks).toString('utf8'),
      });
    });
  });
}

/**
 * Decode any audio/video file supported by FFmpeg into 16kHz mono Float32Array in [-1, 1].
 */
export async function decodeAudio16kMono(
  audioPath: string,
  ffmpegPath?: string,
  signal?: AbortSignal,
): Promise<DecodedAudio> {
  const bin = resolveFfmpegPath(ffmpegPath);
  const args = [
    '-nostdin',
    '-threads',
    '0',
    '-i',
    audioPath,
    '-vn',
    '-f',
    's16le',
    '-ac',
    '1',
    '-acodec',
    'pcm_s16le',
    '-ar',
    String(SAMPLE_RATE),
    '-',
  ];

  const { code, stdout, stderr } = await runSpawnCapture(bin, args, signal);
  if (code !== 0) {
    throw new Error(`FFmpeg decode failed (code ${String(code)}): ${stderr.slice(-500)}`);
  }

  const sampleCount = Math.floor(stdout.byteLength / 2);
  const samples = new Float32Array(sampleCount);
  const view = new DataView(stdout.buffer, stdout.byteOffset, sampleCount * 2);
  for (let i = 0; i < sampleCount; i++) {
    samples[i] = view.getInt16(i * 2, true) / 32768.0;
  }

  return {
    samples,
    sampleRate: SAMPLE_RATE,
    durationMs: Math.round((sampleCount / SAMPLE_RATE) * 1000),
  };
}

/**
 * Transcode audio/video to cached 16kHz mono PCM WAV for zero-drift HTTP Range preview seeking.
 */
export async function writePreviewWav16k(
  audioPath: string,
  outWavPath: string,
  ffmpegPath?: string,
  signal?: AbortSignal,
): Promise<string> {
  const bin = resolveFfmpegPath(ffmpegPath);
  await mkdir(path.dirname(outWavPath), { recursive: true });
  const tmpPath = `${outWavPath}.tmp`;

  const args = [
    '-nostdin',
    '-y',
    '-threads',
    '0',
    '-i',
    audioPath,
    '-vn',
    '-f',
    'wav',
    '-ac',
    '1',
    '-acodec',
    'pcm_s16le',
    '-ar',
    String(SAMPLE_RATE),
    tmpPath,
  ];

  try {
    const { code, stderr } = await runSpawnCapture(bin, args, signal);
    if (code !== 0) {
      throw new Error(`FFmpeg preview WAV write failed (code ${String(code)}): ${stderr.slice(-500)}`);
    }
    await rename(tmpPath, outWavPath);
    return outWavPath;
  } catch (err) {
    await rm(tmpPath, { force: true }).catch(() => undefined);
    throw err;
  }
}

function parseDurationFromFfmpegStderr(stderr: string): number | null {
  const match = stderr.match(/Duration:\s*(\d{1,3}):(\d{2}):(\d{2}(?:\.\d+)?)/);
  if (match) {
    const hh = Number(match[1]);
    const mm = Number(match[2]);
    const ss = Number(match[3]);
    if (Number.isFinite(hh) && Number.isFinite(mm) && Number.isFinite(ss)) {
      return Math.round(((hh * 3600 + mm * 60 + ss) * 1000));
    }
  }

  // Fallback: last progress time=HH:MM:SS.xx when container omits header duration
  const timeMatches = [...stderr.matchAll(/time=(\d{1,3}):(\d{2}):(\d{2}(?:\.\d+)?)/g)];
  const last = timeMatches[timeMatches.length - 1];
  if (last) {
    const hh = Number(last[1]);
    const mm = Number(last[2]);
    const ss = Number(last[3]);
    if (Number.isFinite(hh) && Number.isFinite(mm) && Number.isFinite(ss)) {
      return Math.round(((hh * 3600 + mm * 60 + ss) * 1000));
    }
  }
  return null;
}

/**
 * Fast media duration probe (ms) via FFmpeg stream header inspection with null-mux fallback.
 */
export async function probeAudioDurationMs(
  audioPath: string,
  ffmpegPath?: string,
  signal?: AbortSignal,
): Promise<number> {
  const bin = resolveFfmpegPath(ffmpegPath);
  const probeArgs = ['-nostdin', '-hide_banner', '-i', audioPath];
  const probeRes = await runSpawnCapture(bin, probeArgs, signal);
  const parsedHeader = parseDurationFromFfmpegStderr(probeRes.stderr);
  if (parsedHeader !== null && parsedHeader > 0) {
    return parsedHeader;
  }

  // Container lacked header duration (e.g. raw stream / webm without CueDuration): scan to null muxer
  const scanArgs = ['-nostdin', '-hide_banner', '-i', audioPath, '-vn', '-f', 'null', '-'];
  const scanRes = await runSpawnCapture(bin, scanArgs, signal);
  if (scanRes.code !== 0) {
    throw new Error(`FFmpeg duration probe failed (code ${String(scanRes.code)}): ${scanRes.stderr.slice(-400)}`);
  }
  const parsedScan = parseDurationFromFfmpegStderr(scanRes.stderr);
  if (parsedScan !== null) {
    return parsedScan;
  }
  throw new Error(`Could not determine audio duration for ${audioPath}`);
}

/**
 * Compute 20ms-grid RMS envelope (linear & dB) + peak amplitude for boundary refinement & QA.
 */
export function computeRmsFrames(
  samples: Float32Array,
  stride = FRAME_STRIDE_SAMPLES,
  frameLen = DEFAULT_RMS_FRAME_LEN,
): RmsFrames {
  const safeStride = Math.max(1, Math.floor(stride));
  const safeFrameLen = Math.max(1, Math.floor(frameLen));
  const numFrames = Math.max(1, Math.floor(samples.length / safeStride));
  const rmsLinear = new Float32Array(numFrames);
  const rmsDb = new Float32Array(numFrames);
  const peakLinear = new Float32Array(numFrames);

  for (let f = 0; f < numFrames; f++) {
    const center = f * safeStride + Math.floor(safeStride / 2);
    const start = Math.max(0, center - Math.floor(safeFrameLen / 2));
    const end = Math.min(samples.length, start + safeFrameLen);
    let sumSq = 0;
    let peak = 0;
    const count = Math.max(1, end - start);
    for (let i = start; i < end; i++) {
      const v = samples[i] ?? 0;
      const absV = v < 0 ? -v : v;
      if (absV > peak) peak = absV;
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / count);
    rmsLinear[f] = rms;
    rmsDb[f] = 20 * Math.log10(Math.max(rms, 1e-6));
    peakLinear[f] = peak;
  }

  return {
    numFrames,
    strideMs: (safeStride * 1000) / SAMPLE_RATE,
    rmsLinear,
    rmsDb,
    peakLinear,
  };
}

/**
 * Downsample 16kHz audio samples into normalized [0..1] amplitude peaks for WaveformPeaksPayload.
 */
export function computeWaveformPeaks(
  samples: Float32Array,
  peaksPerSecond = 100,
): number[] {
  if (samples.length === 0) return [];
  const safeRate = Math.max(1, peaksPerSecond);
  const bucketSamples = Math.max(1, Math.round(SAMPLE_RATE / safeRate));
  const numPeaks = Math.max(1, Math.ceil(samples.length / bucketSamples));
  const rawPeaks = new Float32Array(numPeaks);
  let globalMax = 0;

  for (let p = 0; p < numPeaks; p++) {
    const start = p * bucketSamples;
    const end = Math.min(samples.length, start + bucketSamples);
    let peak = 0;
    for (let i = start; i < end; i++) {
      const v = samples[i] ?? 0;
      const absV = v < 0 ? -v : v;
      if (absV > peak) peak = absV;
    }
    rawPeaks[p] = peak;
    if (peak > globalMax) globalMax = peak;
  }

  // Normalize relative to peak level while avoiding boosting pure silence noise
  const normDenom = globalMax > 0.02 ? globalMax : 1;
  const peaks: number[] = new Array<number>(numPeaks);
  for (let p = 0; p < numPeaks; p++) {
    const val = (rawPeaks[p] ?? 0) / normDenom;
    const clamped = Math.min(1, Math.max(0, Number.isFinite(val) ? val : 0));
    peaks[p] = Number(clamped.toFixed(4));
  }
  return peaks;
}
