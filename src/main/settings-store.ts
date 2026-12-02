import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { app } from 'electron';
import {
  AppSettingsSchema,
  DEFAULT_APP_SETTINGS,
  type AppSettings,
  type PronunciationEntry,
} from '../shared/types.js';

export const DEFAULT_PRONUNCIATION_DICT: PronunciationEntry[] = [
  {
    id: 'dict-facebook',
    pattern: 'Facebook',
    replacement: 'ဖေ့စ်ဘွတ်ခ်',
    enabled: true,
    isRegex: false,
    caseSensitive: false,
    notes: 'Social platform',
  },
  {
    id: 'dict-live',
    pattern: 'Live',
    replacement: 'လိုက်ဖ်',
    enabled: true,
    isRegex: false,
    caseSensitive: false,
    notes: 'Livestream',
  },
  {
    id: 'dict-youtube',
    pattern: 'YouTube',
    replacement: 'ယူကျု့',
    enabled: true,
    isRegex: false,
    caseSensitive: false,
    notes: 'Video platform',
  },
  {
    id: 'dict-vip',
    pattern: 'VIP',
    replacement: 'ဗွီအိုင်ပီ',
    enabled: true,
    isRegex: false,
    caseSensitive: false,
    notes: 'Abbreviation',
  },
  {
    id: 'dict-ok',
    pattern: 'OK',
    replacement: 'အိုကေ',
    enabled: true,
    isRegex: false,
    caseSensitive: false,
    notes: 'Loanword',
  },
  {
    id: 'dict-online',
    pattern: 'Online',
    replacement: 'အွန်လိုင်း',
    enabled: true,
    isRegex: false,
    caseSensitive: false,
    notes: 'Loanword',
  },
  {
    id: 'dict-admin',
    pattern: 'Admin',
    replacement: 'အက်ဒ်မင်',
    enabled: true,
    isRegex: false,
    caseSensitive: false,
    notes: 'Role',
  },
];

function stripUndefined<T extends Record<string, unknown>>(obj: T): Partial<T> {
  const result: Partial<T> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) {
      (result as Record<string, unknown>)[key] = value;
    }
  }
  return result;
}

function createInitialDefaultSettings(): AppSettings {
  return AppSettingsSchema.parse({
    ...DEFAULT_APP_SETTINGS,
    pronunciationDict: DEFAULT_PRONUNCIATION_DICT.map((entry) => ({ ...entry })),
  });
}

function parseAndMigrateSettings(rawJson: unknown): {
  settings: AppSettings;
  migrated: boolean;
} | null {
  const rawObj =
    rawJson !== null && typeof rawJson === 'object'
      ? (rawJson as Record<string, unknown>)
      : null;
  const rawVersion =
    rawObj && typeof rawObj.settingsVersion === 'number'
      ? rawObj.settingsVersion
      : 1;
  const parsed = AppSettingsSchema.safeParse(rawJson);
  if (!parsed.success) return null;

  let settings = parsed.data;
  let migrated = false;

  if (rawVersion < 2) {
    const a = settings.alignment;
    const isUntouchedV1Smooth =
      a.preset === 'smooth' &&
      a.onsetBacktrackMs === 60 &&
      a.minGapMs === 25 &&
      a.tailHoldMs === 400 &&
      a.bridgeGapMs === 450 &&
      a.skipLockedRows === true;

    settings = {
      ...settings,
      settingsVersion: 2,
      alignment: isUntouchedV1Smooth
        ? {
            ...a,
            onsetBacktrackMs: 150,
            minGapMs: 5,
            skipLockedRows: false,
          }
        : a,
    };
    migrated = true;
  }

  return { settings, migrated };
}

export class SettingsStore {
  private readonly settingsPath: string;
  private cached: AppSettings | null = null;

  public constructor(customSettingsPath?: string) {
    this.settingsPath =
      customSettingsPath ?? path.join(app.getPath('userData'), 'settings.json');
  }

  public getSettingsPath(): string {
    return this.settingsPath;
  }

  public resolveModelsDir(settings?: AppSettings): string {
    const envDir = process.env.BURMASUB_MODELS_DIR?.trim();
    if (envDir) {
      return path.resolve(envDir);
    }
    const configured = (settings ?? this.cached)?.modelsDir?.trim();
    if (configured) {
      return path.resolve(configured);
    }
    return path.join(app.getPath('userData'), 'models');
  }

  public async load(): Promise<AppSettings> {
    if (this.cached) {
      return this.cached;
    }

    try {
      const raw = await fsp.readFile(this.settingsPath, 'utf8');
      const parsedJson: unknown = JSON.parse(raw);
      const result = parseAndMigrateSettings(parsedJson);
      if (result) {
        this.cached = result.settings;
        if (result.migrated) {
          await this.writeAtomic(result.settings);
        }
        return result.settings;
      }
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT') {
        // Corrupt settings file: fall back cleanly to validated defaults.
      }
    }

    const initial = createInitialDefaultSettings();
    this.cached = initial;
    await this.writeAtomic(initial);
    return initial;
  }

  public async save(patch: Partial<AppSettings>): Promise<AppSettings> {
    const current = await this.load();
    const cleanedPatch = stripUndefined(patch as Record<string, unknown>);

    const mergedRaw = {
      ...current,
      ...cleanedPatch,
      alignment: {
        ...current.alignment,
        ...(patch.alignment ? stripUndefined(patch.alignment as Record<string, unknown>) : {}),
      },
      export: {
        ...current.export,
        ...(patch.export ? stripUndefined(patch.export as Record<string, unknown>) : {}),
      },
      cleaner: {
        ...current.cleaner,
        ...(patch.cleaner ? stripUndefined(patch.cleaner as Record<string, unknown>) : {}),
      },
      pronunciationDict:
        patch.pronunciationDict !== undefined
          ? patch.pronunciationDict
          : current.pronunciationDict,
    };

    const validated = AppSettingsSchema.parse(mergedRaw);
    this.cached = validated;
    await this.writeAtomic(validated);
    return validated;
  }

  public loadSyncOrDefault(): AppSettings {
    if (this.cached) return this.cached;
    try {
      if (fs.existsSync(this.settingsPath)) {
        const raw = fs.readFileSync(this.settingsPath, 'utf8');
        const result = parseAndMigrateSettings(JSON.parse(raw));
        if (result) {
          this.cached = result.settings;
          return result.settings;
        }
      }
    } catch {
      // Ignore and use defaults.
    }
    const fallback = createInitialDefaultSettings();
    this.cached = fallback;
    return fallback;
  }

  private async writeAtomic(settings: AppSettings): Promise<void> {
    const dir = path.dirname(this.settingsPath);
    await fsp.mkdir(dir, { recursive: true });
    const tmpPath = `${this.settingsPath}.${process.pid}.tmp`;
    await fsp.writeFile(tmpPath, JSON.stringify(settings, null, 2) + '\n', 'utf8');
    await fsp.rename(tmpPath, this.settingsPath);
  }
}
