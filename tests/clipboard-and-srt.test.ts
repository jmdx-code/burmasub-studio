import { describe, expect, it } from 'vitest';
import {
  extractClipboardLines,
  normalizeSpreadsheetCellQuotes,
  parseDelimitedRfc4180,
  parseGoogleSheetsClipboard,
} from '../src/shared/clipboard-parser.js';
import {
  clampCueMove,
  clampCueResize,
  enforceNonOverlap,
  naturalCompare,
  sortByNaturalFilename,
} from '../src/shared/natural-sort.js';
import { formatSrtTime, parseSrt, parseSrtTime, serializeSrt, wrapSrtCueText } from '../src/shared/srt.js';
import type { SubtitleCue } from '../src/shared/types.js';

describe('Google Sheets clipboard parser', () => {
  it('parses HTML table cells preserving multiline <br>/<p>/<div> inside a single cell', () => {
    const html = `
      <google-sheets-html-origin>
      <style>td { border: 1px solid #ccc; }</style>
      <table>
        <tbody>
          <tr>
            <td data-sheets-value='{"1":2}'>မင်္ဂလာပါ<br>နေကောင်းလား &amp; ကျန်းမာပါစေ</td>
            <td>Line 1 note</td>
          </tr>
          <tr>
            <td><div>First para</div><div>Second para</div></td>
            <td><p>Alpha</p><p>Beta</p></td>
          </tr>
        </tbody>
      </table>
    `;
    const rows = parseGoogleSheetsClipboard({ html, plain: 'fallback' });
    expect(rows).toEqual([
      ['မင်္ဂလာပါ\nနေကောင်းလား & ကျန်းမာပါစေ', 'Line 1 note'],
      ['First para\nSecond para', 'Alpha\nBeta'],
    ]);

    expect(extractClipboardLines({ html }, 0)).toEqual([
      'မင်္ဂလာပါ\nနေကောင်းလား & ကျန်းမာပါစေ',
      'First para\nSecond para',
    ]);
  });

  it('falls back to RFC-4180 TSV parser handling multiline quoted cells and "" escaped quotes', () => {
    const plain = [
      '"မင်္ဂလာပါ\nဒုတိယစာကြောင်း"\t"He said ""Hello, world"""',
      'ရိုးရိုးစာသား\t"Single ""quote"" test"',
      '',
    ].join('\r\n');

    const rows = parseGoogleSheetsClipboard({ plain });
    expect(rows).toEqual([
      ['မင်္ဂလာပါ\nဒုတိယစာကြောင်း', 'He said "Hello, world"'],
      ['ရိုးရိုးစာသား', 'Single "quote" test'],
    ]);

    // Also test CSV comma mode directly
    const csvRows = parseDelimitedRfc4180('a,"b,c\nd","e""f"', ',');
    expect(csvRows).toEqual([['a', 'b,c\nd', 'e"f']]);
  });

  it('normalizes repeated spreadsheet quotes and multi-copy outer envelopes without stripping short quotes', () => {
    expect(
      normalizeSpreadsheetCellQuotes('"""၂၀၂၆ ခုနှစ်။\nနောက်တစ်ကြောင်း။"""'),
    ).toBe('၂၀၂၆ ခုနှစ်။\nနောက်တစ်ကြောင်း။');

    expect(
      normalizeSpreadsheetCellQuotes('👉 ""ကျွန်ုပ် လေ့လာလိုပါသည်""'),
    ).toBe('👉 "ကျွန်ုပ် လေ့လာလိုပါသည်"');

    expect(
      normalizeSpreadsheetCellQuotes('"ကျွန်ုပ် လေ့လာလိုပါသည်"'),
    ).toBe('"ကျွန်ုပ် လေ့လာလိုပါသည်"');

    expect(
      normalizeSpreadsheetCellQuotes('"Line A"\n"Line B"'),
    ).toBe('"Line A"\n"Line B"');

    const sheetsPaste = [
      '"🌙 ပထမစာပိုဒ်\n""ကိုယ်တော့်နာမ""\n"',
      '"✝️ ဒုတိယစာပိုဒ်\n“၁၀ ရာခိုင်နှုန်း”"',
      '"“တတိယစာပိုဒ်”။ ဒုတိယဝါကျ။"',
    ].join('\n');

    const parsed = parseGoogleSheetsClipboard({ plain: sheetsPaste });
    expect(parsed).toEqual([
      ['🌙 ပထမစာပိုဒ်\n"ကိုယ်တော့်နာမ"\n'],
      ['✝️ ဒုတိယစာပိုဒ်\n“၁၀ ရာခိုင်နှုန်း”'],
      ['“တတိယစာပိုဒ်”။ ဒုတိယဝါကျ။'],
    ]);
    expect(extractClipboardLines({ plain: sheetsPaste }, 0)).toEqual([
      '🌙 ပထမစာပိုဒ်\n"ကိုယ်တော့်နာမ"',
      '✝️ ဒုတိယစာပိုဒ်\n“၁၀ ရာခိုင်နှုန်း”',
      '“တတိယစာပိုဒ်”။ ဒုတိယဝါကျ။',
    ]);
  });
});

describe('SRT parser & serializer', () => {
  it('parses and formats SRT timestamps and cues with optional UTF-8 BOM', () => {
    expect(parseSrtTime('01:02:03,45')).toBe(3723450);
    expect(formatSrtTime(3723450)).toBe('01:02:03,450');

    const rawSrt =
      '\uFEFF1\r\n00:00:01,000 --> 00:00:03,250\r\nမင်္ဂလာပါ\r\n\r\n2\r\n00:00:03,500 --> 00:00:05,000 align:start\r\nနေကောင်းလား\r\n';
    const parsed = parseSrt(rawSrt);
    expect(parsed).toEqual([
      { index: 1, startMs: 1000, endMs: 3250, text: 'မင်္ဂလာပါ' },
      { index: 2, startMs: 3500, endMs: 5000, text: 'နေကောင်းလား' },
    ]);

    const withBom = serializeSrt(parsed, { utf8Bom: true });
    expect(withBom.startsWith('\uFEFF1\n00:00:01,000 --> 00:00:03,250\n')).toBe(true);

    const withoutBom = serializeSrt(parsed, { utf8Bom: false });
    expect(withoutBom.startsWith('1\n00:00:01,000 --> 00:00:03,250\n')).toBe(true);
    expect(serializeSrt([], { utf8Bom: true })).toBe('\uFEFF');
  });

  it('auto-wraps long SRT cues into 2-3 balanced display lines without breaking conjuncts or citations', () => {
    const shortWrapped = wrapSrtCueText('မင်္ဂလာပါ။', 8);
    expect(shortWrapped).toBe('မင်္ဂလာပါ။');

    const twoLineCue = wrapSrtCueText(
      '🙏 သင်လည်း ဒီစကားကို သဘောတူတယ်ဆိုရင် “အာမင်” လို့ ရေးခဲ့ပါ။',
      10,
    );
    const twoLines = twoLineCue.split('\n');
    expect(twoLines.length).toBeGreaterThanOrEqual(2);
    expect(twoLines.length).toBeLessThanOrEqual(3);
    for (const l of twoLines) {
      expect(l).not.toMatch(/^[\u102B-\u103E\u1037\u103A]/);
    }

    const withCitation = wrapSrtCueText(
      'တောင်းသည်အတိုင်းငါပြုမည်။ (ရှင်ယောဟန် ၁၄:၁၄)',
      8,
    );
    expect(withCitation).toContain('(ရှင်ယောဟန် ၁၄:၁၄)');

    const srtWrapped = serializeSrt(
      [
        {
          index: 1,
          startMs: 0,
          endMs: 2400,
          text: '🙏 သင်လည်း ဒီစကားကို သဘောတူတယ်ဆိုရင်',
        },
        {
          index: 2,
          startMs: 2500,
          endMs: 5600,
          text: 'သခင်ယေရှုခရစ်တော်သည် မကြာမီ ပြန်လည်ကြွလာတော်မူပြီး',
        },
      ],
      { utf8Bom: false, autoWrapLines: true, maxLineSyllables: 8 },
    );
    const parsedBack = parseSrt(srtWrapped);
    expect(parsedBack).toHaveLength(2);
    const cue1Lines = parsedBack[0]!.text.split('\n');
    expect(cue1Lines.length).toBe(2);
    const cue2Lines = parsedBack[1]!.text.split('\n');
    expect(cue2Lines.length).toBe(3);
  });
});

describe('Natural filename sort & cue timeline helpers', () => {
  it('sorts filenames naturally (ep2 before ep10)', () => {
    const files = ['ep10.wav', 'ep2.wav', 'ep1.wav', 'part_10.mp3', 'part_2.mp3'];
    expect(sortByNaturalFilename(files)).toEqual([
      'ep1.wav',
      'ep2.wav',
      'ep10.wav',
      'part_2.mp3',
      'part_10.mp3',
    ]);
    expect(naturalCompare('01.wav', '1.wav')).not.toBe(0);
  });

  const makeCues = (): SubtitleCue[] => [
    { id: 'c1', index: 1, startMs: 1000, endMs: 2000, text: 'A' },
    { id: 'c2', index: 2, startMs: 2200, endMs: 3500, text: 'B' },
    { id: 'c3', index: 3, startMs: 4000, endMs: 5000, text: 'C' },
  ];

  it('clamps cue resize without overlap and supports shiftLinked boundary edits', () => {
    const cues = makeCues();

    // Non-linked resize respects minGapMs against previous cue
    const clampedStart = clampCueResize(cues, 1, 'start', 1500, {
      minDurationMs: 100,
      minGapMs: 25,
    });
    expect(clampedStart[1]?.startMs).toBe(2025);
    expect(clampedStart[0]?.endMs).toBe(2000);

    // Linked resize moves previous cue's endMs together with current cue's startMs
    const linkedStart = clampCueResize(cues, 1, 'start', 1600, {
      minDurationMs: 100,
      minGapMs: 25,
      shiftLinked: true,
    });
    expect(linkedStart[1]?.startMs).toBe(1600);
    expect(linkedStart[0]?.endMs).toBe(1575);

    // Linked end resize pushes next cue's startMs
    const linkedEnd = clampCueResize(cues, 1, 'end', 4400, {
      minDurationMs: 100,
      minGapMs: 25,
      shiftLinked: true,
    });
    expect(linkedEnd[1]?.endMs).toBe(4400);
    expect(linkedEnd[2]?.startMs).toBe(4425);
  });

  it('clamps cue move preserving duration and enforces non-overlap globally', () => {
    const cues = makeCues();
    const moved = clampCueMove(cues, 1, 5000, { minGapMs: 50, maxDurationMs: 6000 });
    expect(moved[1]?.endMs).toBe(3950);
    expect(moved[1]?.startMs).toBe(2650); // duration 1300 preserved

    const messy: SubtitleCue[] = [
      { id: 'b', index: 2, startMs: 1800, endMs: 2500, text: 'Second' },
      { id: 'a', index: 1, startMs: 1000, endMs: 2000, text: 'First' },
    ];
    const fixed = enforceNonOverlap(messy, { minGapMs: 25, minDurationMs: 100 });
    expect(fixed[0]?.id).toBe('a');
    expect(fixed[0]?.index).toBe(1);
    expect(fixed[1]?.id).toBe('b');
    expect(fixed[1]?.index).toBe(2);
    expect(fixed[1]?.startMs).toBe(2025);
    expect(fixed[1]?.endMs).toBe(2500);
  });
});
