import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type {
  AlignmentSettings,
  AppSettings,
  BatchProgressEvent,
  BatchRow,
  BurmaSubBridge,
  ExportSettings,
  IPC_CHANNELS,
  ModelStatus,
  PronunciationEntry,
  SubtitleCue,
  WaveformPeaksPayload,
} from '../shared/types.js';

// Mirror IPC_CHANNELS statically so preload.cjs never issues runtime require()
// into ESM shared modules and works even under Electron sandbox=true.
const CHANNELS: {
  [K in keyof typeof IPC_CHANNELS]: (typeof IPC_CHANNELS)[K];
} = {
  selectAudioFiles: 'burmasub:select-audio-files',
  selectAudioFolder: 'burmasub:select-audio-folder',
  selectOutputFolder: 'burmasub:select-output-folder',
  inspectMediaPaths: 'burmasub:inspect-media-paths',
  readClipboard: 'burmasub:read-clipboard',
  getModelStatus: 'burmasub:get-model-status',
  verifyModels: 'burmasub:verify-models',
  importModels: 'burmasub:import-models',
  openModelsDir: 'burmasub:open-models-dir',
  downloadModels: 'burmasub:download-models',
  getSettings: 'burmasub:get-settings',
  saveSettings: 'burmasub:save-settings',
  extractWaveformPeaks: 'burmasub:extract-waveform-peaks',
  alignRow: 'burmasub:align-row',
  runBatch: 'burmasub:run-batch',
  cancelBatch: 'burmasub:cancel-batch',
  exportSrt: 'burmasub:export-srt',
  exportBatchSrt: 'burmasub:export-batch-srt',
  getAudioPlayUrl: 'burmasub:get-audio-play-url',
  revealInFolder: 'burmasub:reveal-in-folder',
  batchProgress: 'burmasub:batch-progress',
  modelDownloadProgress: 'burmasub:model-download-progress',
} as const;

type PreloadBurmaSubBridge = BurmaSubBridge & {
  getPathForFile(file: File): string;
};

const api: PreloadBurmaSubBridge = {
  selectAudioFiles: (): Promise<string[]> =>
    ipcRenderer.invoke(CHANNELS.selectAudioFiles),

  selectAudioFolder: (): Promise<{ folderPath: string; files: string[] } | null> =>
    ipcRenderer.invoke(CHANNELS.selectAudioFolder),

  selectOutputFolder: (): Promise<string | null> =>
    ipcRenderer.invoke(CHANNELS.selectOutputFolder),

  inspectMediaPaths: (
    paths: string[],
  ): Promise<Array<{ path: string; name: string; durationMs: number | null }>> =>
    ipcRenderer.invoke(CHANNELS.inspectMediaPaths, paths),

  readClipboard: (): Promise<{ html?: string; plain?: string }> =>
    ipcRenderer.invoke(CHANNELS.readClipboard),

  getModelStatus: (): Promise<ModelStatus> =>
    ipcRenderer.invoke(CHANNELS.getModelStatus),

  verifyModels: (): Promise<ModelStatus> =>
    ipcRenderer.invoke(CHANNELS.verifyModels),

  importModels: (): Promise<ModelStatus> =>
    ipcRenderer.invoke(CHANNELS.importModels),

  openModelsDir: (): Promise<void> =>
    ipcRenderer.invoke(CHANNELS.openModelsDir),

  downloadModels: (): Promise<ModelStatus> =>
    ipcRenderer.invoke(CHANNELS.downloadModels),

  getSettings: (): Promise<AppSettings> =>
    ipcRenderer.invoke(CHANNELS.getSettings),

  saveSettings: (patch: Partial<AppSettings>): Promise<AppSettings> =>
    ipcRenderer.invoke(CHANNELS.saveSettings, patch),

  extractWaveformPeaks: (payload: {
    rowId: string;
    audioPath: string;
    peaksPerSecond?: number;
  }): Promise<WaveformPeaksPayload> =>
    ipcRenderer.invoke(CHANNELS.extractWaveformPeaks, payload),

  alignRow: (payload: {
    row: BatchRow;
    settings: AlignmentSettings;
    pronunciationDict: PronunciationEntry[];
    exportSettings?: ExportSettings;
  }): Promise<{
    rowId: string;
    cues: SubtitleCue[];
    outputPath?: string | null;
    durationMs: number;
  }> => ipcRenderer.invoke(CHANNELS.alignRow, payload),

  runBatch: (payload: {
    rows: BatchRow[];
    settings: AlignmentSettings;
    pronunciationDict: PronunciationEntry[];
    exportSettings: ExportSettings;
  }): Promise<{
    batchId: string;
    completed: number;
    failed: number;
    skipped: number;
  }> => ipcRenderer.invoke(CHANNELS.runBatch, payload),

  cancelBatch: (batchId?: string): Promise<void> =>
    ipcRenderer.invoke(CHANNELS.cancelBatch, batchId),

  exportSrt: (payload: {
    rowId: string;
    audioPath: string | null;
    audioName: string;
    cues: SubtitleCue[];
    exportSettings: ExportSettings;
  }): Promise<{ outputPath: string }> =>
    ipcRenderer.invoke(CHANNELS.exportSrt, payload),

  exportBatchSrt: (payload: {
    rows: BatchRow[];
    exportSettings: ExportSettings;
  }): Promise<{ exported: Array<{ rowId: string; outputPath: string }> }> =>
    ipcRenderer.invoke(CHANNELS.exportBatchSrt, payload),

  getAudioPlayUrl: (audioPath: string): Promise<string> =>
    ipcRenderer.invoke(CHANNELS.getAudioPlayUrl, audioPath),

  revealInFolder: (filePath: string): Promise<void> =>
    ipcRenderer.invoke(CHANNELS.revealInFolder, filePath),

  onBatchProgress: (listener: (event: BatchProgressEvent) => void): (() => void) => {
    const wrapped = (_event: Electron.IpcRendererEvent, payload: BatchProgressEvent) => {
      listener(payload);
    };
    ipcRenderer.on(CHANNELS.batchProgress, wrapped);
    return () => {
      ipcRenderer.removeListener(CHANNELS.batchProgress, wrapped);
    };
  },

  onModelDownloadProgress: (listener: (status: ModelStatus) => void): (() => void) => {
    const wrapped = (_event: Electron.IpcRendererEvent, payload: ModelStatus) => {
      listener(payload);
    };
    ipcRenderer.on(CHANNELS.modelDownloadProgress, wrapped);
    return () => {
      ipcRenderer.removeListener(CHANNELS.modelDownloadProgress, wrapped);
    };
  },

  getPathForFile: (file: File): string => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return '';
    }
  },
};

contextBridge.exposeInMainWorld('burmaSub', api);
