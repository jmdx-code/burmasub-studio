import {
  DEFAULT_APP_SETTINGS,
  type AppSettings,
  type BatchProgressEvent,
  type BurmaSubBridge,
  type ExportSettings,
  type ModelStatus,
} from '../../shared/types';
import { serializeSrt } from '../../shared/srt';

interface ElectronBridgeWithPath extends BurmaSubBridge {
  getPathForFile?: (file: File) => string;
}

declare global {
  interface Window {
    burmaSub?: ElectronBridgeWithPath;
  }
}

export function getBridge(): ElectronBridgeWithPath | null {
  if (typeof window !== 'undefined' && window.burmaSub) {
    return window.burmaSub;
  }
  return null;
}

export function getDroppedFilePath(file: File): string | null {
  const bridge = getBridge();
  if (bridge?.getPathForFile) {
    try {
      const p = bridge.getPathForFile(file);
      if (p) return p;
    } catch {
      // Fallback below
    }
  }
  const maybePath = (file as File & { path?: unknown }).path;
  return typeof maybePath === 'string' && maybePath.length > 0 ? maybePath : null;
}

const FALLBACK_SETTINGS_KEY = 'burmasub-studio-fallback-settings-v1';

export function loadFallbackSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(FALLBACK_SETTINGS_KEY);
    if (!raw) return DEFAULT_APP_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    const rawVersion =
      typeof parsed.settingsVersion === 'number' ? parsed.settingsVersion : 1;
    let alignment = {
      ...DEFAULT_APP_SETTINGS.alignment,
      ...(parsed.alignment ?? {}),
    };
    if (
      rawVersion < 2 &&
      alignment.preset === 'smooth' &&
      alignment.onsetBacktrackMs === 60 &&
      alignment.minGapMs === 25 &&
      alignment.tailHoldMs === 400 &&
      alignment.bridgeGapMs === 450 &&
      alignment.skipLockedRows === true
    ) {
      alignment = {
        ...alignment,
        onsetBacktrackMs: 150,
        minGapMs: 5,
        skipLockedRows: false,
      };
    }
    return {
      ...DEFAULT_APP_SETTINGS,
      ...parsed,
      settingsVersion: 2,
      alignment,
      export: {
        ...DEFAULT_APP_SETTINGS.export,
        ...(parsed.export ?? {}),
      },
      cleaner: {
        ...DEFAULT_APP_SETTINGS.cleaner,
        ...(parsed.cleaner ?? {}),
      },
      pronunciationDict: Array.isArray(parsed.pronunciationDict)
        ? parsed.pronunciationDict
        : DEFAULT_APP_SETTINGS.pronunciationDict,
    };
  } catch {
    return DEFAULT_APP_SETTINGS;
  }
}

export function saveFallbackSettings(patch: Partial<AppSettings>): AppSettings {
  const current = loadFallbackSettings();
  const next: AppSettings = {
    ...current,
    ...patch,
    alignment: patch.alignment
      ? { ...current.alignment, ...patch.alignment }
      : current.alignment,
    export: patch.export
      ? { ...current.export, ...patch.export }
      : current.export,
    cleaner: patch.cleaner
      ? { ...current.cleaner, ...patch.cleaner }
      : current.cleaner,
    pronunciationDict:
      patch.pronunciationDict !== undefined
        ? patch.pronunciationDict
        : current.pronunciationDict,
  };
  try {
    localStorage.setItem(FALLBACK_SETTINGS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
  return next;
}

export function createDefaultModelStatus(): ModelStatus {
  return {
    ready: false,
    modelsDir: '~/.burmasub-studio/models',
    mmsFa: {
      exists: false,
      path: 'mms_fa_int8.onnx',
      sizeBytes: 0,
      vocabExists: false,
      vocabPath: 'mms_fa_vocab.json',
    },
    sileroVad: {
      exists: false,
      path: 'silero_vad_v5.onnx',
      sizeBytes: 0,
    },
    ffmpeg: {
      available: false,
      path: null,
    },
    downloading: false,
    downloadProgress: 0,
    error: null,
  };
}

export function triggerBrowserSrtDownload(
  audioName: string,
  cues: Parameters<typeof serializeSrt>[0],
  exportSettings: ExportSettings,
): string {
  const content = serializeSrt(cues, {
    utf8Bom: exportSettings.utf8Bom,
    autoWrapLines: exportSettings.autoWrapLines,
    maxLineSyllables: exportSettings.maxLineSyllables,
  });
  const baseName = audioName.replace(/\.[^.]+$/, '') || 'subtitles';
  const fileName = `${baseName}.srt`;
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  return fileName;
}

export type BridgeBatchListener = (event: BatchProgressEvent) => void;
