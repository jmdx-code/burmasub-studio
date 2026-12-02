import { existsSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  alignAudioAndScript,
  disposeCachedSessions,
} from '../src/engine/align-pipeline.js';
import { probeAudioDurationMs, writePreviewWav16k } from '../src/engine/ffmpeg.js';
import { verifyModels } from '../src/engine/model-manager.js';
import { parseSrt } from '../src/shared/srt.js';
import {
  DEFAULT_ALIGNMENT_SETTINGS,
  SubtitleCueSchema,
} from '../src/shared/types.js';

const WORKSPACE_ROOT = process.env.BURMASUB_E2E_ROOT
  ? path.resolve(process.env.BURMASUB_E2E_ROOT)
  : path.resolve(import.meta.dirname, '..', '..');
const SAMPLE_DIR = process.env.BURMASUB_SAMPLE_DIR
  ? path.resolve(process.env.BURMASUB_SAMPLE_DIR)
  : path.join(WORKSPACE_ROOT, '2026年12月2日');
const AUDIO_PATH = path.join(SAMPLE_DIR, 'video-output-624BE016-B087-4CC2-B6B2-8F08ABAAEE68-1.wav');
const GT_SRT_PATH = path.join(SAMPLE_DIR, '字幕.srt');
const MODELS_DIR = process.env.BURMASUB_MODELS_DIR
  ? path.resolve(process.env.BURMASUB_MODELS_DIR)
  : path.join(WORKSPACE_ROOT, 'Toolkit_Burmese_Subtitle', 'models');

function percentile(sorted: ReadonlyArray<number>, p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p));
  return sorted[idx] ?? 0;
}

const HAS_EXTERNAL_E2E_ASSETS =
  existsSync(MODELS_DIR) && existsSync(AUDIO_PATH) && existsSync(GT_SRT_PATH);

describe.runIf(HAS_EXTERNAL_E2E_ASSETS)(
  'real-audio-e2e',
  () => {
  afterAll(async () => {
    await disposeCachedSessions();
  });

  it('verifies local ONNX models (SHA-256 + byte size) and FFmpeg availability', async () => {
    expect(existsSync(MODELS_DIR)).toBe(true);
    const status = await verifyModels({ modelsDir: MODELS_DIR });
    expect(status.ready).toBe(true);
    expect(status.mmsFa.exists).toBe(true);
    expect(status.mmsFa.vocabExists).toBe(true);
    expect(status.sileroVad.exists).toBe(true);
    expect(status.ffmpeg.available).toBe(true);
    expect(status.error).toBeNull();
  });

  it('probes duration and writes 16kHz mono preview WAV atomically', async () => {
    const durationMs = await probeAudioDurationMs(AUDIO_PATH);
    expect(durationMs).toBeGreaterThan(60_000);
    expect(durationMs).toBeLessThan(70_000);

    const previewPath = path.join(os.tmpdir(), `burmasub-preview-${Date.now()}.wav`);
    try {
      await writePreviewWav16k(AUDIO_PATH, previewPath);
      expect(existsSync(previewPath)).toBe(true);
      const previewDur = await probeAudioDurationMs(previewPath);
      expect(Math.abs(previewDur - durationMs)).toBeLessThan(100);
    } finally {
      await rm(previewPath, { force: true }).catch(() => undefined);
    }
  });

  it('performs blind forced alignment on 31-line Burmese audio with zero overlaps and low MAE', async () => {
    const gtRaw = await readFile(GT_SRT_PATH, 'utf8');
    const gtCues = parseSrt(gtRaw);
    expect(gtCues).toHaveLength(31);

    const blindLines = gtCues.map((c) => c.text);
    const stagesSeen: string[] = [];

    const result = await alignAudioAndScript({
      audioPath: AUDIO_PATH,
      scriptLines: blindLines,
      settings: DEFAULT_ALIGNMENT_SETTINGS,
      modelsDir: MODELS_DIR,
      onProgress: (ev) => {
        if (!stagesSeen.includes(ev.stage)) {
          stagesSeen.push(ev.stage);
        }
      },
    });

    expect(stagesSeen).toContain('decoding');
    expect(stagesSeen).toContain('vad');
    expect(stagesSeen).toContain('mms');
    expect(stagesSeen).toContain('postprocess');
    expect(stagesSeen).toContain('done');

    expect(result.cues).toHaveLength(31);
    expect(result.durationMs).toBeGreaterThan(65_000);
    expect(result.peaks.length).toBeGreaterThan(6000);
    expect(result.vadIslands.length).toBeGreaterThan(0);

    for (const p of result.peaks) {
      expect(p).toBeGreaterThanOrEqual(0);
      expect(p).toBeLessThanOrEqual(1);
    }

    const startAbs: number[] = [];
    const endAbs: number[] = [];

    for (let i = 0; i < gtCues.length; i++) {
      const pred = result.cues[i]!;
      const gt = gtCues[i]!;

      // Exact Display Track preservation (including emojis & Burmese punctuation)
      expect(pred.text).toBe(gt.text);
      expect(pred.index).toBe(i + 1);
      expect(SubtitleCueSchema.safeParse(pred).success).toBe(true);

      // Strict bounds & zero overlap
      expect(pred.startMs).toBeGreaterThanOrEqual(0);
      expect(pred.endMs).toBeGreaterThan(pred.startMs);
      expect(pred.endMs).toBeLessThanOrEqual(result.durationMs);
      if (i < result.cues.length - 1) {
        const next = result.cues[i + 1]!;
        expect(pred.endMs).toBeLessThanOrEqual(next.startMs - DEFAULT_ALIGNMENT_SETTINGS.minGapMs);
      }

      startAbs.push(Math.abs(pred.startMs - gt.startMs));
      endAbs.push(Math.abs(pred.endMs - gt.endMs));
    }

    const startMae = Math.round(startAbs.reduce((a, b) => a + b, 0) / startAbs.length);
    const endMae = Math.round(endAbs.reduce((a, b) => a + b, 0) / endAbs.length);
    const sSorted = [...startAbs].sort((a, b) => a - b);
    const eSorted = [...endAbs].sort((a, b) => a - b);
    const startMedian = Math.round(percentile(sSorted, 0.5));
    const endMedian = Math.round(percentile(eSorted, 0.5));
    const startP90 = Math.round(percentile(sSorted, 0.9));
    const endP90 = Math.round(percentile(eSorted, 0.9));
    const within200 = Math.round(
      (startAbs.filter((v) => v <= 200).length / startAbs.length) * 1000,
    ) / 10;

    console.info(
      `[real-audio-e2e] provider=${result.executionProvider}${result.fallbackReason ? ` (fallback=${result.fallbackReason})` : ''} | 31 cues aligned in ${result.elapsedMs}ms | StartMAE=${startMae}ms (Med=${startMedian}ms, P90=${startP90}ms, <=200ms=${within200}%) | EndMAE=${endMae}ms (Med=${endMedian}ms, P90=${endP90}ms)`,
    );

    if (process.platform === 'win32') {
      expect(result.executionProvider).toBe('dml');
    } else {
      expect(['coreml', 'cuda', 'cpu']).toContain(result.executionProvider);
    }
    expect(startMae).toBeLessThan(250);
    expect(endMae).toBeLessThan(250);
  }, 60_000);

  it('supports explicit computeDevice="cpu" selection cleanly', async () => {
    const gtRaw = await readFile(GT_SRT_PATH, 'utf8');
    const gtCues = parseSrt(gtRaw);
    const blindLines = gtCues.map((c) => c.text);

    const result = await alignAudioAndScript({
      audioPath: AUDIO_PATH,
      scriptLines: blindLines,
      settings: {
        ...DEFAULT_ALIGNMENT_SETTINGS,
        computeDevice: 'cpu',
      },
      modelsDir: MODELS_DIR,
    });

    expect(result.executionProvider).toBe('cpu');
    expect(result.cues).toHaveLength(31);
  }, 60_000);

  it('supports cancellation via AbortSignal', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      alignAudioAndScript({
        audioPath: AUDIO_PATH,
        scriptLines: ['မင်္ဂလာပါ။'],
        modelsDir: MODELS_DIR,
        signal: controller.signal,
      }),
    ).rejects.toThrow(/abort/i);
  });
});
