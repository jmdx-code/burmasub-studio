import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { copyFile, mkdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { ModelStatus } from '../shared/types.js';
import { checkFfmpegAvailable } from './ffmpeg.js';

export type ModelKey = 'mmsModel' | 'mmsVocab' | 'sileroVad';
export type DownloadMirror = 'auto' | 'huggingface' | 'hf-mirror';

export interface ModelArtifactSpec {
  key: ModelKey;
  relativePath: string;
  sizeBytes: number;
  sha256: string;
  huggingfaceUrl: string;
  hfMirrorUrl: string;
}

export const MODEL_MANIFEST: ReadonlyArray<ModelArtifactSpec> = [
  {
    key: 'mmsModel',
    relativePath: path.join('mms-fa', 'model_int8.onnx'),
    sizeBytes: 317_341_664,
    sha256: '2eb5c3d2f6db2ef476aa7a7e1e5800145973e9064eb5292b1b9b8ada1207712a',
    huggingfaceUrl:
      'https://huggingface.co/onnx-community/mms-300m-1130-forced-aligner-ONNX/resolve/main/onnx/model_int8.onnx',
    hfMirrorUrl:
      'https://hf-mirror.com/onnx-community/mms-300m-1130-forced-aligner-ONNX/resolve/main/onnx/model_int8.onnx',
  },
  {
    key: 'mmsVocab',
    relativePath: path.join('mms-fa', 'vocab.json'),
    sizeBytes: 351,
    sha256: '0ff83fc9d044537f7c72d92db15b04917f1e50cada799957963bca61e4305971',
    huggingfaceUrl:
      'https://huggingface.co/onnx-community/mms-300m-1130-forced-aligner-ONNX/resolve/main/vocab.json',
    hfMirrorUrl:
      'https://hf-mirror.com/onnx-community/mms-300m-1130-forced-aligner-ONNX/resolve/main/vocab.json',
  },
  {
    key: 'sileroVad',
    relativePath: path.join('silero-vad', 'model.onnx'),
    sizeBytes: 2_243_022,
    sha256: 'a4a068cd6cf1ea8355b84327595838ca748ec29a25bc91fc82e6c299ccdc5808',
    huggingfaceUrl:
      'https://huggingface.co/onnx-community/silero-vad/resolve/main/onnx/model.onnx',
    hfMirrorUrl:
      'https://hf-mirror.com/onnx-community/silero-vad/resolve/main/onnx/model.onnx',
  },
];

export interface ModelPathSet {
  modelsDir: string;
  mmsModelPath: string;
  mmsVocabPath: string;
  sileroVadPath: string;
}

export interface ModelManagerOptions {
  modelsDir?: string;
  defaultModelsDir?: string;
  ffmpegPath?: string;
}

export interface DownloadModelsOptions extends ModelManagerOptions {
  mirror?: DownloadMirror;
  onProgress?: (status: ModelStatus) => void;
  signal?: AbortSignal;
}

/**
 * Resolve active models directory:
 * process.env.BURMASUB_MODELS_DIR -> explicit modelsDir -> defaultModelsDir -> ./models.
 */
export function resolveModelsDir(defaultModelsDir?: string, explicitModelsDir?: string): string {
  const envDir = process.env['BURMASUB_MODELS_DIR'];
  if (envDir && envDir.trim().length > 0) {
    return path.resolve(envDir.trim());
  }
  if (explicitModelsDir && explicitModelsDir.trim().length > 0) {
    return path.resolve(explicitModelsDir.trim());
  }
  if (defaultModelsDir && defaultModelsDir.trim().length > 0) {
    return path.resolve(defaultModelsDir.trim());
  }
  return path.resolve(process.cwd(), 'models');
}

export function getModelPaths(options: ModelManagerOptions = {}): ModelPathSet {
  const modelsDir = resolveModelsDir(options.defaultModelsDir, options.modelsDir);
  return {
    modelsDir,
    mmsModelPath: path.join(modelsDir, 'mms-fa', 'model_int8.onnx'),
    mmsVocabPath: path.join(modelsDir, 'mms-fa', 'vocab.json'),
    sileroVadPath: path.join(modelsDir, 'silero-vad', 'model.onnx'),
  };
}

async function safeFileSize(filePath: string): Promise<{ exists: boolean; sizeBytes: number }> {
  if (!existsSync(filePath)) {
    return { exists: false, sizeBytes: 0 };
  }
  try {
    const info = await stat(filePath);
    if (!info.isFile()) {
      return { exists: false, sizeBytes: 0 };
    }
    return { exists: true, sizeBytes: info.size };
  } catch {
    return { exists: false, sizeBytes: 0 };
  }
}

async function computeFileSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(filePath);
    stream.on('data', (chunk: Buffer | string) => {
      hash.update(chunk);
    });
    stream.on('error', (err) => reject(err));
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

/**
 * Fast filesystem presence & size check for models + FFmpeg availability.
 */
export async function getModelStatus(options: ModelManagerOptions = {}): Promise<ModelStatus> {
  const paths = getModelPaths(options);
  const [mmsModelStat, mmsVocabStat, vadStat, ffmpeg] = await Promise.all([
    safeFileSize(paths.mmsModelPath),
    safeFileSize(paths.mmsVocabPath),
    safeFileSize(paths.sileroVadPath),
    checkFfmpegAvailable(options.ffmpegPath),
  ]);

  const modelsReady =
    mmsModelStat.exists &&
    mmsModelStat.sizeBytes > 0 &&
    mmsVocabStat.exists &&
    mmsVocabStat.sizeBytes > 0 &&
    vadStat.exists &&
    vadStat.sizeBytes > 0;

  return {
    ready: modelsReady && ffmpeg.available,
    modelsDir: paths.modelsDir,
    mmsFa: {
      exists: mmsModelStat.exists,
      path: paths.mmsModelPath,
      sizeBytes: mmsModelStat.sizeBytes,
      vocabExists: mmsVocabStat.exists,
      vocabPath: paths.mmsVocabPath,
    },
    sileroVad: {
      exists: vadStat.exists,
      path: paths.sileroVadPath,
      sizeBytes: vadStat.sizeBytes,
    },
    ffmpeg,
    error: !ffmpeg.available ? 'FFmpeg binary not found or not executable' : null,
  };
}

async function verifySingleArtifact(
  modelsDir: string,
  spec: ModelArtifactSpec,
): Promise<{ ok: boolean; exists: boolean; sizeBytes: number; reason?: string }> {
  const fullPath = path.join(modelsDir, spec.relativePath);
  const { exists, sizeBytes } = await safeFileSize(fullPath);
  if (!exists) {
    return {
      ok: false,
      exists: false,
      sizeBytes: 0,
      reason: `Missing ${spec.relativePath}`,
    };
  }
  if (sizeBytes !== spec.sizeBytes) {
    return {
      ok: false,
      exists: true,
      sizeBytes,
      reason: `Size mismatch for ${spec.relativePath}: got ${sizeBytes}B, expected ${spec.sizeBytes}B`,
    };
  }
  const actualSha = await computeFileSha256(fullPath);
  if (actualSha !== spec.sha256) {
    return {
      ok: false,
      exists: true,
      sizeBytes,
      reason: `SHA-256 mismatch for ${spec.relativePath}: got ${actualSha.slice(0, 12)}..., expected ${spec.sha256.slice(0, 12)}...`,
    };
  }
  return { ok: true, exists: true, sizeBytes };
}

/**
 * Full SHA-256 + byte-size integrity verification against verified Hugging Face artifacts.
 */
export async function verifyModels(options: ModelManagerOptions = {}): Promise<ModelStatus> {
  const paths = getModelPaths(options);
  const [mmsSpec, vocabSpec, vadSpec] = MODEL_MANIFEST;
  if (!mmsSpec || !vocabSpec || !vadSpec) {
    throw new Error('Incomplete MODEL_MANIFEST');
  }

  const [mmsRes, vocabRes, vadRes, ffmpeg] = await Promise.all([
    verifySingleArtifact(paths.modelsDir, mmsSpec),
    verifySingleArtifact(paths.modelsDir, vocabSpec),
    verifySingleArtifact(paths.modelsDir, vadSpec),
    checkFfmpegAvailable(options.ffmpegPath),
  ]);

  const errors: string[] = [];
  if (!mmsRes.ok && mmsRes.reason) errors.push(mmsRes.reason);
  if (!vocabRes.ok && vocabRes.reason) errors.push(vocabRes.reason);
  if (!vadRes.ok && vadRes.reason) errors.push(vadRes.reason);
  if (!ffmpeg.available) errors.push('FFmpeg binary not found or not executable');

  return {
    ready: mmsRes.ok && vocabRes.ok && vadRes.ok && ffmpeg.available,
    modelsDir: paths.modelsDir,
    mmsFa: {
      exists: mmsRes.exists,
      path: paths.mmsModelPath,
      sizeBytes: mmsRes.sizeBytes,
      vocabExists: vocabRes.exists,
      vocabPath: paths.mmsVocabPath,
    },
    sileroVad: {
      exists: vadRes.exists,
      path: paths.sileroVadPath,
      sizeBytes: vadRes.sizeBytes,
    },
    ffmpeg,
    error: errors.length > 0 ? errors.join('; ') : null,
  };
}

function findCandidateFile(srcDir: string, candidates: ReadonlyArray<string>): string | null {
  for (const rel of candidates) {
    const full = path.join(srcDir, rel);
    if (existsSync(full)) {
      return full;
    }
  }
  return null;
}

/**
 * Import offline ONNX models & vocab from a user-selected directory into modelsDir, then verify SHA-256.
 */
export async function importModelsFromDir(
  srcDir: string,
  options: ModelManagerOptions = {},
): Promise<ModelStatus> {
  const resolvedSrc = path.resolve(srcDir);
  const paths = getModelPaths(options);

  const candidateMap: Record<ModelKey, ReadonlyArray<string>> = {
    mmsModel: [
      path.join('mms-fa', 'model_int8.onnx'),
      path.join('onnx', 'model_int8.onnx'),
      'model_int8.onnx',
    ],
    mmsVocab: [
      path.join('mms-fa', 'vocab.json'),
      'vocab.json',
    ],
    sileroVad: [
      path.join('silero-vad', 'model.onnx'),
      path.join('silero-vad', 'onnx', 'model.onnx'),
      'silero_vad.onnx',
      path.join('onnx', 'model.onnx'),
      'model.onnx',
    ],
  };

  const missingInSrc: string[] = [];
  for (const spec of MODEL_MANIFEST) {
    const found = findCandidateFile(resolvedSrc, candidateMap[spec.key]);
    if (!found) {
      missingInSrc.push(spec.relativePath);
      continue;
    }
    const destPath = path.join(paths.modelsDir, spec.relativePath);
    if (path.resolve(found) === path.resolve(destPath)) {
      continue;
    }
    await mkdir(path.dirname(destPath), { recursive: true });
    const tmpPath = `${destPath}.tmp`;
    try {
      await copyFile(found, tmpPath);
      await rename(tmpPath, destPath);
    } catch (err) {
      await rm(tmpPath, { force: true }).catch(() => undefined);
      throw err;
    }
  }

  const verified = await verifyModels(options);
  if (missingInSrc.length > 0) {
    const missingMsg = `Missing in import folder: ${missingInSrc.join(', ')}`;
    return {
      ...verified,
      ready: false,
      error: verified.error ? `${missingMsg}; ${verified.error}` : missingMsg,
    };
  }
  return verified;
}

function getDownloadUrls(spec: ModelArtifactSpec, mirror: DownloadMirror): string[] {
  if (mirror === 'huggingface') return [spec.huggingfaceUrl];
  if (mirror === 'hf-mirror') return [spec.hfMirrorUrl];
  return [spec.huggingfaceUrl, spec.hfMirrorUrl];
}

async function downloadFileVerified(
  urls: ReadonlyArray<string>,
  destPath: string,
  expectedSize: number,
  expectedSha256: string,
  onBytes: (deltaBytes: number) => void,
  signal?: AbortSignal,
): Promise<void> {
  await mkdir(path.dirname(destPath), { recursive: true });
  let lastErr: Error | null = null;

  for (const url of urls) {
    const tmpPath = `${destPath}.tmp`;
    let writtenForAttempt = 0;

    try {
      const response = await fetch(url, {
        redirect: 'follow',
        signal,
      });
      if (!response.ok || !response.body) {
        throw new Error(`HTTP ${response.status} from ${url}`);
      }

      const hash = createHash('sha256');
      const nodeStream = Readable.fromWeb(
        response.body as unknown as import('node:stream/web').ReadableStream,
      );
      const outStream = createWriteStream(tmpPath);

      await new Promise<void>((resolve, reject) => {
        let settled = false;
        const fail = (err: Error) => {
          if (settled) return;
          settled = true;
          nodeStream.destroy();
          outStream.destroy();
          reject(err);
        };

        const onAbort = () => {
          const abortErr = new Error('Model download aborted');
          abortErr.name = 'AbortError';
          fail(abortErr);
        };
        if (signal) {
          if (signal.aborted) {
            onAbort();
            return;
          }
          signal.addEventListener('abort', onAbort, { once: true });
        }

        nodeStream.on('data', (chunk: Buffer) => {
          hash.update(chunk);
          writtenForAttempt += chunk.byteLength;
          onBytes(chunk.byteLength);
          if (!outStream.write(chunk)) {
            nodeStream.pause();
            outStream.once('drain', () => nodeStream.resume());
          }
        });

        nodeStream.on('error', (err) => fail(err instanceof Error ? err : new Error(String(err))));
        outStream.on('error', (err) => fail(err instanceof Error ? err : new Error(String(err))));

        nodeStream.on('end', () => {
          outStream.end(() => {
            if (settled) return;
            settled = true;
            if (signal) signal.removeEventListener('abort', onAbort);
            resolve();
          });
        });
      });

      if (writtenForAttempt !== expectedSize) {
        throw new Error(
          `Downloaded size mismatch from ${url}: got ${writtenForAttempt}B, expected ${expectedSize}B`,
        );
      }
      const actualSha = hash.digest('hex');
      if (actualSha !== expectedSha256) {
        throw new Error(
          `Downloaded SHA-256 mismatch from ${url}: got ${actualSha.slice(0, 12)}..., expected ${expectedSha256.slice(0, 12)}...`,
        );
      }

      await rename(tmpPath, destPath);
      return;
    } catch (err) {
      await rm(tmpPath, { force: true }).catch(() => undefined);
      if (writtenForAttempt > 0) {
        onBytes(-writtenForAttempt);
      }
      if (err instanceof Error && err.name === 'AbortError') {
        throw err;
      }
      lastErr = err instanceof Error ? err : new Error(String(err));
    }
  }

  throw lastErr ?? new Error(`Failed to download ${path.basename(destPath)}`);
}

/**
 * Download missing/corrupt ONNX models & vocab atomically (.tmp -> rename)
 * with Hugging Face primary and hf-mirror.com fallback.
 */
export async function downloadModels(
  options: DownloadModelsOptions = {},
): Promise<ModelStatus> {
  const mirror = options.mirror ?? 'auto';
  const paths = getModelPaths(options);

  const totalBytes = MODEL_MANIFEST.reduce((acc, s) => acc + s.sizeBytes, 0);
  let completedBytes = 0;
  let lastEmitMs = 0;

  const baseStatus = await getModelStatus(options);
  const emitProgress = (force: boolean) => {
    if (!options.onProgress) return;
    const now = Date.now();
    if (!force && now - lastEmitMs < 150) return;
    lastEmitMs = now;
    const pct = Math.min(100, Math.max(0, Math.round((completedBytes / Math.max(1, totalBytes)) * 100)));
    options.onProgress({
      ...baseStatus,
      downloading: true,
      downloadProgress: pct,
    });
  };

  const pending: ModelArtifactSpec[] = [];
  for (const spec of MODEL_MANIFEST) {
    const check = await verifySingleArtifact(paths.modelsDir, spec);
    if (check.ok) {
      completedBytes += spec.sizeBytes;
    } else {
      pending.push(spec);
    }
  }

  emitProgress(true);

  for (const spec of pending) {
    const destPath = path.join(paths.modelsDir, spec.relativePath);
    const urls = getDownloadUrls(spec, mirror);
    await downloadFileVerified(
      urls,
      destPath,
      spec.sizeBytes,
      spec.sha256,
      (delta) => {
        completedBytes = Math.max(0, completedBytes + delta);
        emitProgress(false);
      },
      options.signal,
    );
    emitProgress(true);
  }

  const finalStatus = await verifyModels(options);
  options.onProgress?.({
    ...finalStatus,
    downloading: false,
    downloadProgress: finalStatus.ready ? 100 : undefined,
  });
  return finalStatus;
}
