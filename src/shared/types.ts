import { z } from 'zod';

export const CueQaFlagSchema = z.enum([
  'too_fast',
  'too_slow',
  'too_short',
  'too_long',
  'overlap',
  'low_confidence',
  'empty_align',
  'unaligned',
]);
export type CueQaFlag = z.infer<typeof CueQaFlagSchema>;

export const CueQaSchema = z.object({
  syllablesPerSec: z.number().nonnegative(),
  durationMs: z.number().nonnegative(),
  charCount: z.number().int().nonnegative(),
  syllableCount: z.number().int().nonnegative(),
  confidence: z.number().min(0).max(1).optional(),
  flags: z.array(CueQaFlagSchema).default([]),
  severity: z.enum(['ok', 'warn', 'error']).default('ok'),
});
export type CueQa = z.infer<typeof CueQaSchema>;

export const SubtitleCueSchema = z.object({
  id: z.string().min(1),
  index: z.number().int().positive(),
  startMs: z.number().nonnegative(),
  endMs: z.number().nonnegative(),
  text: z.string(),
  alignText: z.string().optional(),
  confidence: z.number().min(0).max(1).optional(),
  locked: z.boolean().optional(),
  qa: CueQaSchema.optional(),
});
export type SubtitleCue = z.infer<typeof SubtitleCueSchema>;

export const BatchRowStatusSchema = z.enum([
  'idle',
  'ready',
  'queued',
  'processing',
  'done',
  'error',
]);
export type BatchRowStatus = z.infer<typeof BatchRowStatusSchema>;

export const BatchRowSchema = z.object({
  id: z.string().min(1),
  order: z.number().int().nonnegative(),
  audioPath: z.string().nullable(),
  audioName: z.string(),
  durationMs: z.number().nonnegative().nullable(),
  scriptLines: z.array(z.string()).default([]),
  rawScript: z.string().default(''),
  cues: z.array(SubtitleCueSchema).default([]),
  status: BatchRowStatusSchema.default('idle'),
  locked: z.boolean().default(false),
  progress: z.number().min(0).max(100).default(0),
  stage: z.string().optional(),
  error: z.string().nullable().optional(),
  outputPath: z.string().nullable().optional(),
  updatedAt: z.number().int().nonnegative().default(0),
});
export type BatchRow = z.infer<typeof BatchRowSchema>;

export const AlignmentPresetSchema = z.enum(['smooth', 'tight', 'custom']);
export type AlignmentPreset = z.infer<typeof AlignmentPresetSchema>;

export const ComputeDevicePreferenceSchema = z.enum(['auto', 'cpu']);
export type ComputeDevicePreference = z.infer<typeof ComputeDevicePreferenceSchema>;

export const ExecutionProviderSchema = z.enum(['dml', 'coreml', 'cuda', 'cpu']);
export type ExecutionProvider = z.infer<typeof ExecutionProviderSchema>;

export const AlignmentSettingsSchema = z.object({
  preset: AlignmentPresetSchema.default('smooth'),
  onsetBacktrackMs: z.number().int().min(0).max(500).default(150),
  tailHoldMs: z.number().int().min(0).max(2000).default(400),
  minGapMs: z.number().int().min(0).max(500).default(5),
  bridgeGapMs: z.number().int().min(0).max(3000).default(450),
  skipLockedRows: z.boolean().default(false),
  ignoreParenthesizedNotes: z.boolean().default(true),
  reservedCpuCores: z.number().int().min(0).max(16).default(2),
  computeDevice: ComputeDevicePreferenceSchema.default('auto'),
});
export type AlignmentSettings = z.infer<typeof AlignmentSettingsSchema>;

export const DEFAULT_ALIGNMENT_SETTINGS: AlignmentSettings = {
  preset: 'smooth',
  onsetBacktrackMs: 150,
  tailHoldMs: 400,
  minGapMs: 5,
  bridgeGapMs: 450,
  skipLockedRows: false,
  ignoreParenthesizedNotes: true,
  reservedCpuCores: 2,
  computeDevice: 'auto',
};

export const ALIGNMENT_PRESETS: Record<'smooth' | 'tight', AlignmentSettings> = {
  smooth: { ...DEFAULT_ALIGNMENT_SETTINGS },
  tight: {
    preset: 'tight',
    onsetBacktrackMs: 30,
    tailHoldMs: 160,
    minGapMs: 5,
    bridgeGapMs: 220,
    skipLockedRows: false,
    ignoreParenthesizedNotes: true,
    reservedCpuCores: 2,
    computeDevice: 'auto',
  },
};

export const PronunciationEntrySchema = z.object({
  id: z.string().min(1),
  pattern: z.string(),
  replacement: z.string(),
  enabled: z.boolean().default(true),
  isRegex: z.boolean().optional(),
  caseSensitive: z.boolean().optional(),
  notes: z.string().optional(),
});
export type PronunciationEntry = z.infer<typeof PronunciationEntrySchema>;

export const ExportSettingsSchema = z.object({
  utf8Bom: z.boolean().default(true),
  outputMode: z.enum(['alongside', 'folder']).default('alongside'),
  outputDir: z.string().default(''),
  autoWrapLines: z.boolean().default(true),
  maxLineSyllables: z.number().int().min(4).max(20).default(8),
});
export type ExportSettings = z.infer<typeof ExportSettingsSchema>;

export const DEFAULT_EXPORT_SETTINGS: ExportSettings = {
  utf8Bom: true,
  outputMode: 'alongside',
  outputDir: '',
  autoWrapLines: true,
  maxLineSyllables: 8,
};

export const CleanerOptionsSchema = z.object({
  fixZawgyi: z.boolean().default(true),
  cleanBlankAndTimestamps: z.boolean().default(true),
  emojiMode: z.enum(['keep', 'strip']).default('keep'),
  autoSplit: z.boolean().default(true),
  maxSyllables: z.number().int().min(4).max(40).default(14),
  preferPunctuationBreaks: z.boolean().default(true),
});
export type CleanerOptions = z.infer<typeof CleanerOptionsSchema>;

export const DEFAULT_CLEANER_OPTIONS: CleanerOptions = {
  fixZawgyi: true,
  cleanBlankAndTimestamps: true,
  emojiMode: 'keep',
  autoSplit: true,
  maxSyllables: 14,
  preferPunctuationBreaks: true,
};

export const AppSettingsSchema = z.object({
  settingsVersion: z.number().int().default(2),
  alignment: AlignmentSettingsSchema.default(DEFAULT_ALIGNMENT_SETTINGS),
  export: ExportSettingsSchema.default(DEFAULT_EXPORT_SETTINGS),
  cleaner: CleanerOptionsSchema.default(DEFAULT_CLEANER_OPTIONS),
  pronunciationDict: z.array(PronunciationEntrySchema).default([]),
  modelsDir: z.string().optional(),
  theme: z.enum(['dark', 'light']).default('light'),
});
export type AppSettings = z.infer<typeof AppSettingsSchema>;

export const DEFAULT_APP_SETTINGS: AppSettings = {
  settingsVersion: 2,
  alignment: DEFAULT_ALIGNMENT_SETTINGS,
  export: DEFAULT_EXPORT_SETTINGS,
  cleaner: DEFAULT_CLEANER_OPTIONS,
  pronunciationDict: [],
  theme: 'light',
};

export const VadIslandSchema = z.object({
  startMs: z.number().nonnegative(),
  endMs: z.number().nonnegative(),
});
export type VadIsland = z.infer<typeof VadIslandSchema>;

export const WaveformPeaksPayloadSchema = z.object({
  rowId: z.string().min(1),
  audioPath: z.string(),
  durationMs: z.number().nonnegative(),
  sampleRate: z.number().int().positive(),
  peaks: z.array(z.number().min(0).max(1)),
  peaksPerSecond: z.number().positive(),
  vadIslands: z.array(VadIslandSchema).optional(),
});
export type WaveformPeaksPayload = z.infer<typeof WaveformPeaksPayloadSchema>;

export const ModelStatusSchema = z.object({
  ready: z.boolean(),
  modelsDir: z.string(),
  mmsFa: z.object({
    exists: z.boolean(),
    path: z.string(),
    sizeBytes: z.number().nonnegative(),
    vocabExists: z.boolean(),
    vocabPath: z.string(),
  }),
  sileroVad: z.object({
    exists: z.boolean(),
    path: z.string(),
    sizeBytes: z.number().nonnegative(),
  }),
  ffmpeg: z.object({
    available: z.boolean(),
    path: z.string().nullable(),
  }),
  downloading: z.boolean().optional(),
  downloadProgress: z.number().min(0).max(100).optional(),
  activeExecutionProvider: ExecutionProviderSchema.optional(),
  executionFallbackReason: z.string().nullable().optional(),
  error: z.string().nullable().optional(),
});
export type ModelStatus = z.infer<typeof ModelStatusSchema>;

export const BatchProgressStageSchema = z.enum([
  'queued',
  'decoding',
  'vad',
  'mms',
  'postprocess',
  'exporting',
  'done',
  'error',
  'cancelled',
]);
export type BatchProgressStage = z.infer<typeof BatchProgressStageSchema>;

export const BatchProgressEventSchema = z.object({
  batchId: z.string().min(1),
  rowId: z.string().min(1),
  status: BatchRowStatusSchema,
  stage: BatchProgressStageSchema,
  progress: z.number().min(0).max(100),
  message: z.string().optional(),
  cues: z.array(SubtitleCueSchema).optional(),
  outputPath: z.string().nullable().optional(),
  durationMs: z.number().nonnegative().optional(),
  error: z.string().optional(),
  elapsedMs: z.number().nonnegative().optional(),
  executionProvider: ExecutionProviderSchema.optional(),
});
export type BatchProgressEvent = z.infer<typeof BatchProgressEventSchema>;

export const IPC_CHANNELS = {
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

export interface BurmaSubBridge {
  selectAudioFiles(): Promise<string[]>;
  selectAudioFolder(): Promise<{ folderPath: string; files: string[] } | null>;
  selectOutputFolder(): Promise<string | null>;
  inspectMediaPaths(
    paths: string[],
  ): Promise<Array<{ path: string; name: string; durationMs: number | null }>>;
  readClipboard(): Promise<{ html?: string; plain?: string }>;
  getModelStatus(): Promise<ModelStatus>;
  verifyModels(): Promise<ModelStatus>;
  importModels(): Promise<ModelStatus>;
  openModelsDir(): Promise<void>;
  downloadModels(): Promise<ModelStatus>;
  getSettings(): Promise<AppSettings>;
  saveSettings(patch: Partial<AppSettings>): Promise<AppSettings>;
  extractWaveformPeaks(payload: {
    rowId: string;
    audioPath: string;
    peaksPerSecond?: number;
  }): Promise<WaveformPeaksPayload>;
  alignRow(payload: {
    row: BatchRow;
    settings: AlignmentSettings;
    pronunciationDict: PronunciationEntry[];
    exportSettings?: ExportSettings;
  }): Promise<{
    rowId: string;
    cues: SubtitleCue[];
    outputPath?: string | null;
    durationMs: number;
  }>;
  runBatch(payload: {
    rows: BatchRow[];
    settings: AlignmentSettings;
    pronunciationDict: PronunciationEntry[];
    exportSettings: ExportSettings;
  }): Promise<{
    batchId: string;
    completed: number;
    failed: number;
    skipped: number;
  }>;
  cancelBatch(batchId?: string): Promise<void>;
  exportSrt(payload: {
    rowId: string;
    audioPath: string | null;
    audioName: string;
    cues: SubtitleCue[];
    exportSettings: ExportSettings;
  }): Promise<{ outputPath: string }>;
  exportBatchSrt(payload: {
    rows: BatchRow[];
    exportSettings: ExportSettings;
  }): Promise<{ exported: Array<{ rowId: string; outputPath: string }> }>;
  getAudioPlayUrl(audioPath: string): Promise<string>;
  revealInFolder(filePath: string): Promise<void>;
  onBatchProgress(listener: (event: BatchProgressEvent) => void): () => void;
  onModelDownloadProgress(listener: (status: ModelStatus) => void): () => void;
}
