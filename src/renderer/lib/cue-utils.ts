import { countBurmeseSyllables } from '../../shared/burmese-text';
import type { CueQa, CueQaFlag, SubtitleCue } from '../../shared/types';

const SUPPORTED_MEDIA_EXTENSIONS = new Set([
  '.mp4',
  '.mov',
  '.mkv',
  '.webm',
  '.avi',
  '.wav',
  '.mp3',
  '.m4a',
  '.aac',
  '.flac',
  '.ogg',
  '.opus',
]);

export function isSupportedMediaFilename(fileName: string): boolean {
  const idx = fileName.lastIndexOf('.');
  if (idx < 0) return false;
  return SUPPORTED_MEDIA_EXTENSIONS.has(fileName.slice(idx).toLowerCase());
}

export function extractBaseFilename(filePath: string): string {
  const parts = filePath.split(/[/\\]/);
  return parts[parts.length - 1] ?? filePath;
}

export function formatDurationClock(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) {
    return '--:--.---';
  }
  const safe = Math.max(0, Math.round(ms));
  const hours = Math.floor(safe / 3_600_000);
  const remAfterHours = safe % 3_600_000;
  const minutes = Math.floor(remAfterHours / 60_000);
  const remAfterMinutes = remAfterHours % 60_000;
  const seconds = Math.floor(remAfterMinutes / 1000);
  const millis = remAfterMinutes % 1000;

  if (hours > 0) {
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(millis).padStart(3, '0')}`;
  }
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(millis).padStart(3, '0')}`;
}

export function formatShortSeconds(ms: number): string {
  if (!Number.isFinite(ms)) return '0.000s';
  return `${(Math.max(0, ms) / 1000).toFixed(3)}s`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function qaFlagLabel(flag: CueQaFlag): string {
  switch (flag) {
    case 'too_fast':
      return '语速过快';
    case 'too_slow':
      return '语速偏慢';
    case 'too_short':
      return '时长过短';
    case 'too_long':
      return '时长过长';
    case 'overlap':
      return '时间轴重叠';
    case 'low_confidence':
      return '低置信度';
    case 'empty_align':
      return '对齐词为空';
    case 'unaligned':
      return '未匹配到音素';
    default:
      return flag;
  }
}

export function computeSingleCueQa(
  cue: SubtitleCue,
  prevCue?: SubtitleCue,
  nextCue?: SubtitleCue,
): CueQa {
  const durationMs = Math.max(0, Math.round(cue.endMs - cue.startMs));
  const syllableCount = countBurmeseSyllables(cue.text);
  const charCount = [...cue.text.trim()].length;
  const syllablesPerSec =
    durationMs > 0 ? Number(((syllableCount * 1000) / durationMs).toFixed(2)) : 0;

  const flags: CueQaFlag[] = [];
  if (durationMs < 350) {
    flags.push('too_short');
  } else if (durationMs > 9000) {
    flags.push('too_long');
  }
  if (syllableCount > 0 && syllablesPerSec > 18) {
    flags.push('too_fast');
  } else if (syllableCount >= 4 && durationMs > 2500 && syllablesPerSec < 1.5) {
    flags.push('too_slow');
  }
  if (
    (prevCue && cue.startMs < prevCue.endMs) ||
    (nextCue && cue.endMs > nextCue.startMs)
  ) {
    flags.push('overlap');
  }
  if (cue.confidence !== undefined && cue.confidence < 0.45) {
    flags.push('low_confidence');
  }
  if (cue.qa?.flags.includes('unaligned')) {
    flags.push('unaligned');
  }
  if (cue.qa?.flags.includes('empty_align')) {
    flags.push('empty_align');
  }

  let severity: 'ok' | 'warn' | 'error' = 'ok';
  if (flags.includes('overlap') || flags.includes('unaligned')) {
    severity = 'error';
  } else if (flags.length > 0) {
    severity = 'warn';
  }

  return {
    syllablesPerSec,
    durationMs,
    charCount,
    syllableCount,
    confidence: cue.confidence ?? cue.qa?.confidence,
    flags,
    severity,
  };
}

export function recomputeRowCuesQa(
  cues: ReadonlyArray<SubtitleCue>,
): SubtitleCue[] {
  return cues.map((cue, idx) => {
    const prev = idx > 0 ? cues[idx - 1] : undefined;
    const next = idx < cues.length - 1 ? cues[idx + 1] : undefined;
    return {
      ...cue,
      index: idx + 1,
      qa: computeSingleCueQa(cue, prev, next),
    };
  });
}

export function countRowQaWarnings(cues: ReadonlyArray<SubtitleCue>): number {
  let count = 0;
  for (const cue of cues) {
    if (cue.qa && cue.qa.severity !== 'ok') {
      count++;
    }
  }
  return count;
}
