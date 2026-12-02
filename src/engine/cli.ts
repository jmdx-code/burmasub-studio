import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { formatSrtTime, parseSrt, serializeSrt } from '../shared/srt.js';
import {
  ALIGNMENT_PRESETS,
  DEFAULT_ALIGNMENT_SETTINGS,
  type AlignmentSettings,
} from '../shared/types.js';
import { alignAudioAndScript, disposeCachedSessions } from './align-pipeline.js';

interface CliArgs {
  audio: string;
  script: string;
  out?: string;
  models?: string;
  preset?: 'smooth' | 'tight';
  gt?: string;
}

function parseCliArgs(argv: ReadonlyArray<string>): CliArgs {
  const map = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg || !arg.startsWith('--')) continue;
    const key = arg.slice(2);
    const val = argv[i + 1];
    if (val !== undefined && !val.startsWith('--')) {
      map.set(key, val);
      i++;
    }
  }

  const audio = map.get('audio');
  const script = map.get('script');
  if (!audio || !script) {
    throw new Error(
      'Usage: node dist/engine/cli.js --audio <audioPath> --script <scriptOrSrtPath> [--out <outSrtPath>] [--models <modelsDir>] [--preset smooth|tight] [--gt <groundTruthSrtPath>]',
    );
  }

  const presetRaw = map.get('preset');
  const preset = presetRaw === 'tight' ? 'tight' : presetRaw === 'smooth' ? 'smooth' : undefined;

  return {
    audio: path.resolve(audio),
    script: path.resolve(script),
    out: map.get('out') ? path.resolve(map.get('out') as string) : undefined,
    models: map.get('models') ? path.resolve(map.get('models') as string) : undefined,
    preset,
    gt: map.get('gt') ? path.resolve(map.get('gt') as string) : undefined,
  };
}

async function loadScriptLines(scriptPath: string): Promise<string[]> {
  const raw = await readFile(scriptPath, 'utf8');
  if (scriptPath.toLowerCase().endsWith('.srt')) {
    return parseSrt(raw).map((c) => c.text);
  }
  return raw
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
}

async function main(): Promise<void> {
  const args = parseCliArgs(process.argv.slice(2));
  const scriptLines = await loadScriptLines(args.script);
  const settings: AlignmentSettings = args.preset
    ? ALIGNMENT_PRESETS[args.preset]
    : DEFAULT_ALIGNMENT_SETTINGS;

  try {
    const result = await alignAudioAndScript({
      audioPath: args.audio,
      scriptLines,
      settings,
      modelsDir: args.models,
    });

    const outPath =
      args.out ??
      path.join(
        path.dirname(args.audio),
        `${path.basename(args.audio, path.extname(args.audio))}.srt`,
      );
    const srtContent = serializeSrt(result.cues, { utf8Bom: true });
    await writeFile(outPath, srtContent, 'utf8');

    console.log(
      `Aligned ${result.cues.length} cues (${(result.durationMs / 1000).toFixed(2)}s) in ${result.elapsedMs}ms -> ${outPath}`,
    );

    if (args.gt) {
      const gtRaw = await readFile(args.gt, 'utf8');
      const gtCues = parseSrt(gtRaw);
      const count = Math.min(gtCues.length, result.cues.length);
      let sumStartAbs = 0;
      let sumEndAbs = 0;
      for (let i = 0; i < count; i++) {
        const pred = result.cues[i];
        const gt = gtCues[i];
        if (!pred || !gt) continue;
        sumStartAbs += Math.abs(pred.startMs - gt.startMs);
        sumEndAbs += Math.abs(pred.endMs - gt.endMs);
        console.log(
          `#${String(pred.index).padStart(2)} ${formatSrtTime(pred.startMs)} --> ${formatSrtTime(pred.endMs)} (ΔS=${pred.startMs - gt.startMs}ms, ΔE=${pred.endMs - gt.endMs}ms)`,
        );
      }
      if (count > 0) {
        console.log(
          `MAE: Start=${Math.round(sumStartAbs / count)}ms, End=${Math.round(sumEndAbs / count)}ms`,
        );
      }
    }
  } finally {
    await disposeCachedSessions();
  }
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([a-zA-Z]:)/, '$1'));

if (isEntrypoint) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
