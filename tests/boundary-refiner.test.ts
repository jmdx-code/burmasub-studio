import { describe, expect, it } from 'vitest';
import { refineAlignmentBoundaries } from '../src/engine/boundary-refiner.js';
import type { RmsFrames } from '../src/engine/ffmpeg.js';
import type { RawAlignedCue } from '../src/engine/mms-aligner.js';
import type { SileroVadResult } from '../src/engine/silero-vad.js';
import {
  DEFAULT_ALIGNMENT_SETTINGS,
  SubtitleCueSchema,
  type AlignmentSettings,
} from '../src/shared/types.js';

function makeAudioFeatures(
  durationMs: number,
  activeRangesMs: Array<{ startMs: number; endMs: number; rms?: number; vad?: number }>,
): { durationMs: number; rms: RmsFrames; vad: SileroVadResult } {
  const frameMs = 20;
  const numFrames = Math.ceil(durationMs / frameMs);
  const rmsLinear = new Float32Array(numFrames).fill(0.002);
  const rmsDb = new Float32Array(numFrames).fill(-54);
  const peakLinear = new Float32Array(numFrames).fill(0.003);
  const speechProb20ms = new Float32Array(numFrames).fill(0.02);

  for (const r of activeRangesMs) {
    const f0 = Math.max(0, Math.floor(r.startMs / frameMs));
    const f1 = Math.min(numFrames, Math.ceil(r.endMs / frameMs));
    for (let f = f0; f < f1; f++) {
      const rmsVal = r.rms ?? 0.08;
      rmsLinear[f] = rmsVal;
      rmsDb[f] = 20 * Math.log10(rmsVal);
      peakLinear[f] = Math.min(1, rmsVal * 1.5);
      speechProb20ms[f] = r.vad ?? 0.9;
    }
  }

  return {
    durationMs,
    rms: {
      numFrames,
      strideMs: frameMs,
      rmsLinear,
      rmsDb,
      peakLinear,
    },
    vad: {
      chunkProbs: new Float32Array(Math.ceil(durationMs / 32)).fill(0.5),
      chunkMs: 32,
      speechProb20ms,
      frameMs,
      speechIslands: activeRangesMs.map((r) => ({ startMs: r.startMs, endMs: r.endMs })),
    },
  };
}

function makeRawCue(overrides: Partial<RawAlignedCue> & { index: number }): RawAlignedCue {
  return {
    displayText: 'မင်္ဂလာပါ။',
    alignText: 'မင်္ဂလာပါ',
    romanText: 'mingalaabaa',
    convertedZawgyi: false,
    rawStartMs: 1000,
    rawEndMs: 2000,
    startFrame: 50,
    endFrameExclusive: 100,
    score: -0.35,
    wordSpans: [],
    ...overrides,
  };
}

describe('boundary-refiner', () => {
  it('pulls startMs backward up to onsetBacktrackMs on RMS/VAD rise without intruding into previous cue', () => {
    const audio = makeAudioFeatures(5000, [
      { startMs: 400, endMs: 940 },
      // Consonant onset starts at 960ms, 60ms before rawStartMs=1020ms
      { startMs: 960, endMs: 2000 },
    ]);

    const rawCues: RawAlignedCue[] = [
      makeRawCue({ index: 1, rawStartMs: 400, rawEndMs: 920 }),
      makeRawCue({ index: 2, rawStartMs: 1020, rawEndMs: 2000 }),
    ];

    const settings: AlignmentSettings = {
      ...DEFAULT_ALIGNMENT_SETTINGS,
      onsetBacktrackMs: 60,
      minGapMs: 25,
      tailHoldMs: 400,
      bridgeGapMs: 450,
    };

    const { cues } = refineAlignmentBoundaries(rawCues, audio, settings);
    expect(cues).toHaveLength(2);
    // Cue 2 should pull back to 960ms (within 1020 - 60 = 960, and >= 920 + 25 = 945)
    expect(cues[1]?.startMs).toBe(960);
    // Cue 1 must stay <= cue2.startMs - minGapMs (935)
    expect(cues[0]!.endMs).toBeLessThanOrEqual(cues[1]!.startMs - settings.minGapMs);
  });

  it('clamps onset backtrack so it never intrudes into previous cue speech + minGapMs', () => {
    const audio = makeAudioFeatures(4000, [
      { startMs: 400, endMs: 1200 },
    ]);

    const rawCues: RawAlignedCue[] = [
      makeRawCue({ index: 1, rawStartMs: 400, rawEndMs: 960 }),
      makeRawCue({ index: 2, rawStartMs: 1000, rawEndMs: 1500 }),
    ];

    const settings: AlignmentSettings = {
      ...DEFAULT_ALIGNMENT_SETTINGS,
      onsetBacktrackMs: 60,
      minGapMs: 25,
    };

    const { cues } = refineAlignmentBoundaries(rawCues, audio, settings);
    // prev rawEndMs (960) + minGapMs (25) = 985, so cue 2 cannot backtrack past 985
    expect(cues[1]?.startMs).toBeGreaterThanOrEqual(985);
    expect(cues[0]!.endMs).toBeLessThanOrEqual(cues[1]!.startMs - settings.minGapMs);
  });

  it('captures trailing vowel RMS energy, applies tailHoldMs, bridges short gaps, and clamps to durationMs', () => {
    const audio = makeAudioFeatures(4200, [
      // Cue 1 has trailing vowel energy up to 1040ms (40ms past rawEndMs=1000)
      { startMs: 300, endMs: 1040 },
      // Cue 2 starts at 1400ms (gap from 1040 is 360ms <= bridgeGapMs 450ms -> should bridge!)
      { startMs: 1400, endMs: 2000 },
      // Cue 3 starts at 3200ms (gap from 2000 is 1200ms > bridgeGapMs 450ms -> tailHold 400ms -> 2400ms)
      { startMs: 3200, endMs: 4050 },
    ]);

    const rawCues: RawAlignedCue[] = [
      makeRawCue({ index: 1, displayText: '🎆 မင်္ဂလာပါ။', rawStartMs: 300, rawEndMs: 1000 }),
      makeRawCue({ index: 2, displayText: 'ဒါက ဒုတိယစာကြောင်းပါ။ 🙏', rawStartMs: 1400, rawEndMs: 2000 }),
      makeRawCue({ index: 3, displayText: 'နောက်ဆုံးစာကြောင်း။', rawStartMs: 3200, rawEndMs: 4050 }),
    ];

    const { cues } = refineAlignmentBoundaries(rawCues, audio, DEFAULT_ALIGNMENT_SETTINGS);
    expect(cues).toHaveLength(3);

    // Exact display text preserved
    expect(cues[0]?.text).toBe('🎆 မင်္ဂလာပါ။');
    expect(cues[1]?.text).toBe('ဒါက ဒုတိယစာကြောင်းပါ။ 🙏');

    // Cue 1 bridged up to cue2.startMs - 25 = 1375
    expect(cues[0]?.endMs).toBe(cues[1]!.startMs - DEFAULT_ALIGNMENT_SETTINGS.minGapMs);
    // Cue 2 extended by tailHoldMs (400ms) -> 2400ms (since gap 1200 > bridgeGapMs 450)
    expect(cues[1]?.endMs).toBe(2400);
    // Cue 3 clamped strictly to audio durationMs (4200)
    expect(cues[2]?.endMs).toBe(4200);

    for (const cue of cues) {
      expect(SubtitleCueSchema.safeParse(cue).success).toBe(true);
    }
  });

  it('guarantees zero overlaps even when raw alignment bounds collide', () => {
    const audio = makeAudioFeatures(3000, [
      { startMs: 200, endMs: 2600 },
    ]);

    const rawCues: RawAlignedCue[] = [
      makeRawCue({ index: 1, rawStartMs: 200, rawEndMs: 1200 }),
      makeRawCue({ index: 2, rawStartMs: 1100, rawEndMs: 1900 }),
      makeRawCue({ index: 3, rawStartMs: 1850, rawEndMs: 2600 }),
    ];

    const { cues } = refineAlignmentBoundaries(rawCues, audio, DEFAULT_ALIGNMENT_SETTINGS);
    for (let i = 0; i < cues.length - 1; i++) {
      const cur = cues[i]!;
      const next = cues[i + 1]!;
      expect(cur.endMs).toBeLessThanOrEqual(next.startMs);
      expect(cur.startMs).toBeLessThanOrEqual(cur.endMs);
    }
  });

  it('supports 150ms onset backtrack + 5ms minGapMs without jumping across silence into previous cue', () => {
    const audio = makeAudioFeatures(4000, [
      { startMs: 300, endMs: 900 },
      // Real silence between 900ms and 980ms; new cue onset begins at 980ms, 120ms before rawStartMs=1100ms
      { startMs: 980, endMs: 2200 },
    ]);

    const rawCues: RawAlignedCue[] = [
      makeRawCue({ index: 1, rawStartMs: 300, rawEndMs: 880 }),
      makeRawCue({ index: 2, rawStartMs: 1100, rawEndMs: 2200 }),
    ];

    const { cues } = refineAlignmentBoundaries(
      rawCues,
      audio,
      DEFAULT_ALIGNMENT_SETTINGS,
    );
    expect(DEFAULT_ALIGNMENT_SETTINGS.onsetBacktrackMs).toBe(150);
    expect(DEFAULT_ALIGNMENT_SETTINGS.minGapMs).toBe(5);
    expect(DEFAULT_ALIGNMENT_SETTINGS.skipLockedRows).toBe(false);
    // Should backtrack to 980ms (full onset of cue 2) without jumping back across silence into cue 1 (<=900ms)
    expect(cues[1]?.startMs).toBe(980);
    expect(cues[0]!.endMs).toBeLessThanOrEqual(
      cues[1]!.startMs - DEFAULT_ALIGNMENT_SETTINGS.minGapMs,
    );
  });

  it('populates 4-metric acoustic QA flags and severity accurately', () => {
    const audio = makeAudioFeatures(10000, [
      // Cue 1: strong speech
      { startMs: 500, endMs: 2000, vad: 0.95 },
      // Cue 2: mostly silent frames (high silenceRatio > 0.65)
      { startMs: 2500, endMs: 2600, vad: 0.9 },
      // Cue 3: active but short
      { startMs: 5000, endMs: 5180, vad: 0.9 },
    ]);

    const rawCues: RawAlignedCue[] = [
      makeRawCue({
        index: 1,
        displayText: 'နှစ်သစ်မှာ ကျန်းမာပါစေ။',
        alignText: 'နှစ်သစ်မှာ ကျန်းမာပါစေ',
        rawStartMs: 500,
        rawEndMs: 2000,
        score: -0.25,
      }),
      makeRawCue({
        index: 2,
        displayText: 'မင်္ဂလာပါ',
        alignText: 'မင်္ဂလာပါ',
        rawStartMs: 2500,
        rawEndMs: 4500,
        score: -4.2,
      }),
      makeRawCue({
        index: 3,
        displayText: 'ဟုတ်',
        alignText: 'ဟုတ်',
        rawStartMs: 5000,
        rawEndMs: 5150,
        score: -0.4,
      }),
      makeRawCue({
        index: 4,
        displayText: '🙏🙏',
        alignText: '',
        romanText: '',
        rawStartMs: 0,
        rawEndMs: 0,
        score: -99,
      }),
    ];

    const tightZeroHold: AlignmentSettings = {
      ...DEFAULT_ALIGNMENT_SETTINGS,
      tailHoldMs: 0,
      bridgeGapMs: 0,
      onsetBacktrackMs: 0,
    };

    const { cues } = refineAlignmentBoundaries(rawCues, audio, tightZeroHold);
    expect(cues[0]?.qa?.severity).toBe('ok');
    expect(cues[0]?.qa?.flags).toEqual([]);
    expect(cues[0]?.qa?.confidence).toBeGreaterThan(0.7);

    // Cue 2: low score (-4.2) + high silence ratio -> error with low_confidence
    expect(cues[1]?.qa?.flags).toContain('low_confidence');
    expect(cues[1]?.qa?.severity).toBe('error');

    // Cue 3: duration 150ms < 250ms -> too_short warn
    expect(cues[2]?.qa?.flags).toContain('too_short');
    expect(cues[2]?.qa?.severity).toBe('warn');

    // Cue 4: emoji-only unaligned -> empty_align + unaligned -> error
    expect(cues[3]?.qa?.flags).toContain('empty_align');
    expect(cues[3]?.qa?.flags).toContain('unaligned');
    expect(cues[3]?.qa?.severity).toBe('error');
  });

  it('extends cue endMs across unclaimed spoken parenthesized citation without intruding into next cue', () => {
    // Mirrors Cue #7 screenshot geometry: verse ends at 41740ms, spoken citation (၄ ဓမ္မရာဇဝင် ၂၀:၁) spans 42200..45700ms, Cue #8 starts at 46760ms
    const audio = makeAudioFeatures(52000, [
      { startMs: 39140, endMs: 41740 },
      { startMs: 42200, endMs: 45700 },
      { startMs: 46760, endMs: 51027 },
    ]);

    const rawCues: RawAlignedCue[] = [
      makeRawCue({
        index: 1,
        displayText: '📖 “သင်သည် အသက်မရှင်၊ သေရမည်။” (၄ ဓမ္မရာဇဝင် ၂၀:၁)',
        alignText: 'သင်သည် အသက်မရှင် သေရမည်',
        hasIgnoredTrailingParen: true,
        rawStartMs: 39140,
        rawEndMs: 41740,
      }),
      makeRawCue({
        index: 2,
        displayText: 'ဟေဇကိမင်းကြီးက ရှည်ရှည်ဝေးဝေး ဆုမတောင်းခဲ့ပါဘူး။',
        alignText: 'ဟေဇကိမင်းကြီးက ရှည်ရှည်ဝေးဝေး ဆုမတောင်းခဲ့ပါဘူး',
        rawStartMs: 46760,
        rawEndMs: 51027,
      }),
    ];

    const { cues } = refineAlignmentBoundaries(
      rawCues,
      audio,
      DEFAULT_ALIGNMENT_SETTINGS,
    );
    expect(cues).toHaveLength(2);
    // Absorbs spoken island [42200, 45700] + tailHoldMs (400ms) -> 46100ms, leaving clean safety gap before Cue #2 (46760ms)
    expect(cues[0]?.endMs).toBe(46100);
    expect(cues[0]!.endMs).toBeLessThanOrEqual(
      cues[1]!.startMs - DEFAULT_ALIGNMENT_SETTINGS.minGapMs,
    );
  });

  it('absorbs multi-island and continuous spoken citations up to nextStart - minGapMs', () => {
    const audioMulti = makeAudioFeatures(20000, [
      { startMs: 1000, endMs: 4000 },
      { startMs: 4500, endMs: 5600 },
      { startMs: 6000, endMs: 7400 },
      { startMs: 10000, endMs: 14000 },
    ]);

    const rawMulti: RawAlignedCue[] = [
      makeRawCue({
        index: 1,
        hasIgnoredTrailingParen: true,
        rawStartMs: 1000,
        rawEndMs: 4000,
      }),
      makeRawCue({
        index: 2,
        rawStartMs: 10000,
        rawEndMs: 14000,
      }),
    ];

    const { cues: multiCues } = refineAlignmentBoundaries(
      rawMulti,
      audioMulti,
      DEFAULT_ALIGNMENT_SETTINGS,
    );
    expect(multiCues[0]?.endMs).toBe(7400 + DEFAULT_ALIGNMENT_SETTINGS.tailHoldMs);

    // Continuous VAD island spanning straight from spoken citation into next cue
    const audioCont = makeAudioFeatures(15000, [
      { startMs: 1000, endMs: 3500 },
      { startMs: 4000, endMs: 12000 },
    ]);
    const rawCont: RawAlignedCue[] = [
      makeRawCue({
        index: 1,
        hasIgnoredTrailingParen: true,
        rawStartMs: 1000,
        rawEndMs: 3500,
      }),
      makeRawCue({
        index: 2,
        rawStartMs: 7500,
        rawEndMs: 12000,
      }),
    ];

    const { cues: contCues } = refineAlignmentBoundaries(
      rawCont,
      audioCont,
      DEFAULT_ALIGNMENT_SETTINGS,
    );
    expect(contCues[0]?.endMs).toBe(
      contCues[1]!.startMs - DEFAULT_ALIGNMENT_SETTINGS.minGapMs,
    );
  });

  it('does NOT over-extend unspoken parenthesized citations when pause only has silence/low-RMS BGM', () => {
    const audio = makeAudioFeatures(12000, [
      { startMs: 1000, endMs: 3500 },
      { startMs: 7500, endMs: 11000 },
    ]);
    // Inject soft background music RMS in the pause (4000..7000ms), while Silero VAD islands remain silent in the gap
    const f0 = Math.floor(4000 / 20);
    const f1 = Math.floor(7000 / 20);
    for (let f = f0; f < f1; f++) {
      audio.rms.rmsLinear[f] = 0.025;
    }

    const rawCues: RawAlignedCue[] = [
      makeRawCue({
        index: 1,
        hasIgnoredTrailingParen: true,
        rawStartMs: 1000,
        rawEndMs: 3500,
      }),
      makeRawCue({
        index: 2,
        rawStartMs: 7500,
        rawEndMs: 11000,
      }),
    ];

    const { cues } = refineAlignmentBoundaries(
      rawCues,
      audio,
      DEFAULT_ALIGNMENT_SETTINGS,
    );
    expect(cues[0]?.endMs).toBe(3500 + DEFAULT_ALIGNMENT_SETTINGS.tailHoldMs);
  });

  it('pulls startMs backward across unclaimed leading speech island when hasIgnoredLeadingParen is true', () => {
    const audio = makeAudioFeatures(12000, [
      { startMs: 400, endMs: 1500 },
      { startMs: 2200, endMs: 4100 },
      { startMs: 4600, endMs: 7800 },
    ]);

    const rawCues: RawAlignedCue[] = [
      makeRawCue({
        index: 1,
        rawStartMs: 400,
        rawEndMs: 1500,
      }),
      makeRawCue({
        index: 2,
        displayText: '(ရှင်ယောဟန် ၁၄:၁၄) “သင်တို့သည်...”',
        hasIgnoredLeadingParen: true,
        rawStartMs: 4600,
        rawEndMs: 7800,
      }),
    ];

    const { cues } = refineAlignmentBoundaries(
      rawCues,
      audio,
      DEFAULT_ALIGNMENT_SETTINGS,
    );
    expect(cues[1]?.startMs).toBe(2200);
    expect(cues[0]!.endMs).toBeLessThanOrEqual(
      cues[1]!.startMs - DEFAULT_ALIGNMENT_SETTINGS.minGapMs,
    );
  });
});
