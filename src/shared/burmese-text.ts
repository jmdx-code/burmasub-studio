import { normalizeSpreadsheetCellQuotes } from './clipboard-parser.js';
import type { CleanerOptions, PronunciationEntry } from './types.js';

const MYANMAR_CONSONANTS = new Map<string, string>([
  ['က', 'k'],
  ['ခ', 'kh'],
  ['ဂ', 'g'],
  ['ဃ', 'gh'],
  ['င', 'ng'],
  ['စ', 'c'],
  ['ဆ', 'ch'],
  ['ဇ', 'j'],
  ['ဈ', 'jh'],
  ['ဉ', 'nya'],
  ['ည', 'nnya'],
  ['ဋ', 'tt'],
  ['ဌ', 'tth'],
  ['ဍ', 'dd'],
  ['ဎ', 'ddh'],
  ['ဏ', 'nn'],
  ['တ', 't'],
  ['ထ', 'th'],
  ['ဒ', 'd'],
  ['ဓ', 'dh'],
  ['န', 'n'],
  ['ပ', 'p'],
  ['ဖ', 'ph'],
  ['ဗ', 'b'],
  ['ဘ', 'bh'],
  ['မ', 'm'],
  ['ယ', 'y'],
  ['ရ', 'r'],
  ['လ', 'l'],
  ['ဝ', 'w'],
  ['သ', 's'],
  ['ဟ', 'h'],
  ['ဠ', 'll'],
  ['ဿ', 's'],
]);

const MYANMAR_INDEP_VOWELS = new Map<string, string>([
  ['အ', 'a'],
  ['ဢ', 'a'],
  ['ဣ', 'i'],
  ['ဤ', 'ii'],
  ['ဥ', 'u'],
  ['ဦ', 'uu'],
  ['ဧ', 'e'],
  ['ဨ', 'e'],
  ['ဩ', 'o'],
  ['ဪ', 'au'],
]);

const MYANMAR_DEP_VOWELS = new Map<string, string>([
  ['ါ', 'aa'],
  ['ာ', 'aa'],
  ['ိ', 'i'],
  ['ီ', 'ii'],
  ['ု', 'u'],
  ['ူ', 'uu'],
  ['ေ', 'e'],
  ['ဲ', 'ai'],
  ['ဳ', 'ii'],
  ['ဴ', 'o'],
  ['ဵ', 'e'],
]);

const MYANMAR_MEDIALS = new Map<string, string>([
  ['ျ', 'ya'],
  ['ြ', 'ra'],
  ['ွ', 'wa'],
  ['ှ', 'ha'],
]);

const MYANMAR_LIGATURES = new Map<string, string>([
  ['၌', 'nai'],
  ['၍', 'jwe'],
  ['၎', 'legau'],
  ['၏', 'i'],
]);

const MYANMAR_TONE_MARKS = new Set(['့', 'း']);
const MYANMAR_KILLERS = new Set(['်', '္']);

const MYANMAR_DIGIT_WORDS = [
  'သုည',
  'တစ်',
  'နှစ်',
  'သုံး',
  'လေး',
  'ငါး',
  'ခြောက်',
  'ခုနစ်',
  'ရှစ်',
  'ကိုး',
] as const;

export interface DualTrackText {
  displayText: string;
  alignText: string;
  convertedZawgyi: boolean;
}

export interface SplitSyllableOptions {
  maxSyllables: number;
  preferPunctuationBreaks: boolean;
}

export interface CleanedScriptResult {
  lines: string[];
  cleanedText: string;
  zawgyiFixed: boolean;
  strippedArtifactsCount: number;
  lineSyllables: number[];
}

/**
 * Conservative heuristic for legacy Zawgyi encoding vs standard Myanmar Unicode.
 * Avoids false positives on standard Unicode conjuncts (မင်္ဂလာ, မန္တလေး, ၎င်း).
 */
export function isLikelyZawgyi(text: string): boolean {
  if (!text) return false;
  // Zawgyi-only PUA/extended slots U+1060..U+1097 and Zawgyi U+1033/U+1034,
  // plus standalone U+104E not forming standard Unicode ၎င်း (U+104E U+1004 U+103A U+1038).
  const zgExclusive = /[\u1060-\u1097\u1033\u1034]|\u104E(?!\u1004\u103A\u1038)/;
  // In standard Unicode, e-vowel U+1031 and medial ra U+103C always follow the base consonant
  // (or another medial). In Zawgyi, they appear before the consonant.
  const zgLeadingOrder =
    /(?:^|[\s\u102B-\u1038\u103A\u104A-\u104F"'(«\[])[\u1031\u103C][\u1000-\u1021]/;
  // Unicode uses U+103A for visible killer while Zawgyi uses U+1039 without a following consonant.
  const zgTrailing1039 = /\u1039(?![\u1000-\u1021\u103F])/;
  return (
    zgExclusive.test(text) ||
    zgLeadingOrder.test(text) ||
    zgTrailing1039.test(text)
  );
}

/**
 * Basic Zawgyi -> Unicode conversion fallback for common Zawgyi patterns.
 */
export function zawgyiToUnicodeFallback(text: string): string {
  let s = String(text ?? '');
  const map: ReadonlyArray<readonly [string, string]> = [
    ['\u1064', '\u1004\u103A\u1039'],
    ['\u106A', 'ဉ'],
    ['\u106B', 'ည'],
    ['\u106E', 'ဏ္ဍ'],
    ['\u106F', 'ဏ္ဌ'],
    ['\u107D', 'ျ'],
    ['\u107E', 'ြ'],
    ['\u107F', 'ြ'],
    ['\u1080', 'ြ'],
    ['\u1081', 'ြ'],
    ['\u1082', 'ြ'],
    ['\u1083', 'ြ'],
    ['\u1084', 'ြ'],
    ['\u108A', 'ွှ'],
    ['\u108B', '\u1004\u103A\u1039\u102D'],
    ['\u108C', '\u1004\u103A\u1039\u102E'],
    ['\u108D', '\u1004\u103A\u1039\u1036'],
    ['\u108E', 'ိံ'],
    ['\u1094', '့'],
    ['\u1095', '့'],
    ['\u1033', 'ု'],
    ['\u1034', 'ူ'],
    ['\u104E', '၎'],
  ];
  for (const [zg, uni] of map) {
    s = s.replaceAll(zg, uni);
  }
  // Reorder leading medial ra (U+103C) + consonant -> consonant + U+103C
  s = s.replace(
    /(^|[\s\u102B-\u1038\u103A\u104A-\u104F"'(«\[])(\u103C)([\u1000-\u1021])/g,
    '$1$3$2',
  );
  // Reorder leading vowel e (U+1031) + consonant + optional medials -> consonant + medials + U+1031
  s = s.replace(
    /(^|[\s\u102B-\u1038\u103A\u104A-\u104F"'(«\[])(\u1031)([\u1000-\u1021][\u103B-\u103E]*)/g,
    '$1$3$2',
  );
  // Convert visible U+1039 (not before consonant) to Unicode asat U+103A
  s = s.replace(/\u1039(?![\u1000-\u1021\u103F])/g, '\u103A');
  return s;
}

function digitWord(d: number): string {
  return MYANMAR_DIGIT_WORDS[d] ?? '';
}

function readDigitByDigit(digitStr: string): string {
  return digitStr
    .split('')
    .map((ch) => digitWord(Number(ch)))
    .filter(Boolean)
    .join(' ');
}

/**
 * Convert an integer in 0..99,999,999 to positional Burmese words.
 */
export function integerToBurmeseWords(n: number): string {
  if (!Number.isFinite(n) || n < 0 || !Number.isInteger(n)) {
    return '';
  }
  if (n === 0) {
    return digitWord(0);
  }
  if (n > 99_999_999) {
    return readDigitByDigit(String(n));
  }

  const placeUnits: ReadonlyArray<readonly [number, string]> = [
    [10_000_000, 'ကုဋေ'],
    [1_000_000, 'သန်း'],
    [100_000, 'သိန်း'],
    [10_000, 'သောင်း'],
    [1_000, 'ထောင်'],
    [100, 'ရာ'],
  ];

  let rem = n;
  const parts: string[] = [];

  for (const [divisor, unitWord] of placeUnits) {
    if (rem >= divisor) {
      const q = Math.floor(rem / divisor);
      rem %= divisor;
      parts.push(`${digitWord(q)}${unitWord}`);
    }
  }

  if (rem >= 10) {
    const tens = Math.floor(rem / 10);
    const units = rem % 10;
    if (tens === 1) {
      parts.push(units === 0 ? 'တစ်ဆယ်' : `ဆယ့်${digitWord(units)}`);
    } else {
      parts.push(
        units === 0
          ? `${digitWord(tens)}ဆယ်`
          : `${digitWord(tens)}ဆယ့်${digitWord(units)}`,
      );
    }
    rem = 0;
  }

  if (rem > 0) {
    parts.push(digitWord(rem));
  }

  return parts.join('');
}

function normalizeMyanmarDigits(text: string): string {
  return text.replace(/[\u1040-\u1049]/g, (ch) =>
    String(ch.charCodeAt(0) - 0x1040),
  );
}

/**
 * Full positional Burmese number expander (0..99,999,999, percentages, decimals, Burmese digits ၀-၉).
 * For alignment track only.
 */
export function expandBurmeseNumbers(text: string): string {
  const normalized = normalizeMyanmarDigits(String(text ?? ''));
  // Match comma-grouped or plain numbers, optional decimal part, and optional % sign.
  const numberPattern = /(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?(%)?/g;

  return normalized.replace(
    numberPattern,
    (_full, rawInt: string, rawDec: string | undefined, pct: string | undefined) => {
      const cleanInt = rawInt.replace(/,/g, '');
      let intWords: string;
      if (cleanInt.length > 1 && cleanInt.startsWith('0')) {
        intWords = readDigitByDigit(cleanInt);
      } else {
        const val = Number(cleanInt);
        intWords = val <= 99_999_999 ? integerToBurmeseWords(val) : readDigitByDigit(cleanInt);
      }

      let result = intWords;
      if (rawDec !== undefined) {
        const decWords = readDigitByDigit(rawDec);
        result = `${result} ဒသမ ${decWords}`;
      }
      if (pct === '%') {
        result = `${result} ရာခိုင်နှုန်း`;
      }
      return result;
    },
  );
}

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Apply English/loanword phonetic replacements on alignment track only.
 */
export function applyPronunciationDict(
  text: string,
  dict: ReadonlyArray<PronunciationEntry>,
): string {
  let out = String(text ?? '');
  for (const entry of dict) {
    if (!entry.enabled || !entry.pattern) continue;
    const flags = entry.caseSensitive ? 'g' : 'gi';
    let re: RegExp;
    if (entry.isRegex) {
      try {
        re = new RegExp(entry.pattern, flags);
      } catch {
        continue;
      }
    } else {
      const escaped = escapeRegExp(entry.pattern);
      const isAsciiWord = /^[a-zA-Z0-9_]+$/.test(entry.pattern);
      re = new RegExp(isAsciiWord ? `\\b${escaped}\\b` : escaped, flags);
    }
    out = out.replace(re, entry.replacement);
  }
  return out;
}

/**
 * Prepare Display Track (kept exact) and Alignment Track (cleaned, dict-replaced, number-expanded, Unicode normalized).
 */
export function prepareDualTrackText(
  rawLine: string,
  dict: ReadonlyArray<PronunciationEntry> = [],
): DualTrackText {
  const displayText = String(rawLine ?? '').trim();
  let alignText = displayText.normalize('NFKC');
  const convertedZawgyi = isLikelyZawgyi(alignText);
  if (convertedZawgyi) {
    alignText = zawgyiToUnicodeFallback(alignText);
  }
  // Strip emojis, pictographs, variation selectors, zero-width joiners
  alignText = alignText.replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, ' ');
  // Apply custom pronunciation replacements before number expansion so entries like 5G/iPhone16 win
  if (dict.length > 0) {
    alignText = applyPronunciationDict(alignText, dict);
  }
  // Positional Burmese number expansion
  alignText = expandBurmeseNumbers(alignText);
  // Strip Burmese & Latin punctuation/quotes/brackets (including em/en dashes)
  alignText = alignText.replace(
    /[။၊….,!?;:"'“”‘’()[\]{}<>«»/\\|@#$%^&*_+=~`—–-]/g,
    ' ',
  );
  alignText = alignText.replace(/\s+/g, ' ').trim();
  return { displayText, alignText, convertedZawgyi };
}

/**
 * Returns true if the consonant at `consonantIdx` is killed by asat (U+103A),
 * stacked virama (U+1039), or canonical creaky-tone coda (dot-below U+1037 + asat U+103A).
 */
function isKilledConsonantAt(text: string, consonantIdx: number): boolean {
  const next = text[consonantIdx + 1];
  if (next === '\u103A' || next === '\u1039') return true;
  if (next === '\u1037' && text[consonantIdx + 2] === '\u103A') return true;
  return false;
}

/**
 * Romanize Myanmar script using USC ISI uroman rules (Myanmar abugida + default vowel 'a').
 * Returns space-normalized lowercase string matching MMS-FA vocab ([a-z' ]).
 */
export function uromanMyanmar(input: string): string {
  const text = String(input ?? '');
  const tokens: string[] = [];

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === undefined) continue;

    if (MYANMAR_CONSONANTS.has(ch) || MYANMAR_MEDIALS.has(ch)) {
      const base = MYANMAR_CONSONANTS.get(ch) ?? MYANMAR_MEDIALS.get(ch) ?? '';
      const next = text[i + 1];
      const suppressInherentA =
        next !== undefined &&
        (MYANMAR_MEDIALS.has(next) ||
          MYANMAR_DEP_VOWELS.has(next) ||
          MYANMAR_KILLERS.has(next) ||
          (next === '\u1037' && text[i + 2] === '\u103A'));

      if (suppressInherentA) {
        tokens.push(base.endsWith('a') ? base.slice(0, -1) : base);
      } else {
        tokens.push(base.endsWith('a') ? base : base + 'a');
      }
      continue;
    }

    const indepVowel = MYANMAR_INDEP_VOWELS.get(ch);
    if (indepVowel !== undefined) {
      tokens.push(indepVowel);
      continue;
    }

    const depVowel = MYANMAR_DEP_VOWELS.get(ch);
    if (depVowel !== undefined) {
      tokens.push(depVowel);
      continue;
    }

    const ligature = MYANMAR_LIGATURES.get(ch);
    if (ligature !== undefined) {
      tokens.push(ligature);
      continue;
    }

    if (ch === 'ံ') {
      tokens.push('n');
      continue;
    }
    if (MYANMAR_TONE_MARKS.has(ch) || MYANMAR_KILLERS.has(ch)) {
      continue;
    }
    if (/[a-zA-Z']/.test(ch)) {
      tokens.push(ch.toLowerCase());
      continue;
    }
    if (/\s/.test(ch)) {
      tokens.push(' ');
      continue;
    }
    tokens.push(' ');
  }

  return tokens
    .join('')
    .toLowerCase()
    .replace(/[^a-z' ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Count approximate Myanmar syllables (plus Latin words / numbers) for speaking-rate QA & splitting.
 */
export function countBurmeseSyllables(text: string): number {
  const s = String(text ?? '').trim();
  if (!s) return 0;
  let count = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === undefined) continue;
    if (MYANMAR_INDEP_VOWELS.has(ch) || MYANMAR_LIGATURES.has(ch)) {
      count++;
      continue;
    }
    if (MYANMAR_CONSONANTS.has(ch)) {
      // Coda consonant with asat, stacked virama, or U+1037+U+103A belongs to previous syllable
      if (isKilledConsonantAt(s, i)) continue;
      count++;
    }
  }
  const wordOrNumTokens = s.match(
    /[a-zA-Z0-9]+(?:[.,:'][a-zA-Z0-9]+)*|[\u1040-\u1049]+(?:[.,:][\u1040-\u1049]+)*/g,
  );
  if (wordOrNumTokens) {
    count += wordOrNumTokens.length;
  }
  return count;
}

interface SyllableUnit {
  text: string;
  syllables: number;
  isWhitespace: boolean;
  isSentenceBreak: boolean;
  isClauseBreak: boolean;
  isPureNumber?: boolean;
}

function isMyanmarDigitChar(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return code >= 0x1040 && code <= 0x1049;
}

function isDigitChar(ch: string): boolean {
  return isMyanmarDigitChar(ch) || (ch >= '0' && ch <= '9');
}

function isMyanmarBaseChar(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return (
    (code >= 0x1000 && code <= 0x102a) ||
    code === 0x103f ||
    (code >= 0x104c && code <= 0x104f)
  );
}

function isMyanmarConsonantChar(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return (code >= 0x1000 && code <= 0x1021) || code === 0x103f;
}

function isMyanmarNonBaseExtension(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return (
    (code >= 0x102b && code <= 0x1038) ||
    code === 0x103a ||
    (code >= 0x103b && code <= 0x103e) ||
    (code >= 0x1087 && code <= 0x108d) ||
    (code >= 0x109a && code <= 0x109d)
  );
}

const SENTENCE_BREAK_PUNCT = new Set(['။', '.', '!', '?']);
const CLAUSE_BREAK_PUNCT = new Set(['၊', ',', ';', ':', '…', '—', '–']);
const OPENING_LEADING_PUNCT = new Set(['“', '‘', '(', '[', '{', '«']);
const ATTACHABLE_TRAILING_PUNCT = new Set([
  '။',
  '၊',
  '.',
  ',',
  '!',
  '?',
  ';',
  ':',
  '…',
  '—',
  '–',
  '”',
  '’',
  ')',
  ']',
  '}',
  '»',
  '"',
  "'",
]);
const BURMESE_NUMBER_UNIT_PREFIX_RE =
  /^(?:ရာခိုင်နှုန်း|ခုနှစ်|ကျပ်|ဒေါ်လာ|နာရီ|မိနစ်|စက္ကန့်|ရက်|လ|နှစ်|အခန်း|အပိုဒ်)/;

/**
 * Segment text into atomic display units so Myanmar conjuncts (U+1039),
 * asat codas (U+103A / U+1037+U+103A), medials (U+103B-103E), numbers/Bible refs,
 * and dependent vowels/tones are NEVER split across lines.
 */
function segmentSyllableUnits(text: string): SyllableUnit[] {
  const units: SyllableUnit[] = [];
  let pendingLeading = '';
  let i = 0;

  const flushPendingLeading = () => {
    if (!pendingLeading) return;
    units.push({
      text: pendingLeading,
      syllables: 0,
      isWhitespace: false,
      isSentenceBreak: false,
      isClauseBreak: false,
    });
    pendingLeading = '';
  };

  const pushAtomicUnit = (unit: SyllableUnit) => {
    if (pendingLeading) {
      unit.text = pendingLeading + unit.text;
      pendingLeading = '';
    }
    units.push(unit);
  };

  while (i < text.length) {
    const ch = text[i];
    if (ch === undefined) break;

    // Whitespace run
    if (/\s/.test(ch)) {
      flushPendingLeading();
      let j = i + 1;
      while (j < text.length && /\s/.test(text[j] ?? '')) {
        j++;
      }
      units.push({
        text: text.slice(i, j),
        syllables: 0,
        isWhitespace: true,
        isSentenceBreak: false,
        isClauseBreak: false,
      });
      i = j;
      continue;
    }

    // Opening quotes/brackets attach to the FOLLOWING word/syllable so they never strand at end of line
    const nextChForQuote = text[i + 1];
    const prevChForQuote = i > 0 ? text[i - 1] : undefined;
    const prevUnit = units.length > 0 ? units[units.length - 1] : undefined;
    const isOpeningStraightQuote =
      (ch === '"' || ch === "'") &&
      nextChForQuote !== undefined &&
      !/\s/.test(nextChForQuote) &&
      !ATTACHABLE_TRAILING_PUNCT.has(nextChForQuote) &&
      (i === 0 ||
        /\s/.test(prevChForQuote ?? '') ||
        OPENING_LEADING_PUNCT.has(prevChForQuote ?? '') ||
        prevChForQuote === '"' ||
        prevChForQuote === "'" ||
        pendingLeading.length > 0 ||
        (prevUnit !== undefined && !prevUnit.isWhitespace && prevUnit.syllables === 0));

    if (OPENING_LEADING_PUNCT.has(ch) || isOpeningStraightQuote) {
      pendingLeading += ch;
      i++;
      continue;
    }

    // Atomic numeric token (Myanmar digits ၀-၉ and ASCII digits 0-9, including ၉:၇, 50,000, ၁၂.၃၄, 5G, ၁၅%)
    if (isDigitChar(ch)) {
      let j = i + 1;
      const startedAscii = ch >= '0' && ch <= '9';
      while (j < text.length) {
        const cur = text[j] ?? '';
        if (isDigitChar(cur)) {
          j++;
          continue;
        }
        if (
          (cur === ':' || cur === '.' || cur === ',') &&
          isDigitChar(text[j + 1] ?? '')
        ) {
          j += 2;
          continue;
        }
        break;
      }
      if (startedAscii) {
        while (
          j < text.length &&
          (/[a-zA-Z0-9_]/.test(text[j] ?? '') ||
            ((text[j] === "'" || text[j] === '-' || text[j] === '’') &&
              /[a-zA-Z0-9]/.test(text[j + 1] ?? '')))
        ) {
          j++;
        }
      }
      if (text[j] === '%') {
        j++;
      }
      const token = text.slice(i, j);
      pushAtomicUnit({
        text: token,
        syllables: 1,
        isWhitespace: false,
        isSentenceBreak: false,
        isClauseBreak: false,
        isPureNumber: /^[\u1040-\u10490-9]+$/.test(token),
      });
      i = j;
      continue;
    }

    // Myanmar syllable cluster (+ optional coda consonant + stacked virama conjuncts)
    if (isMyanmarBaseChar(ch)) {
      let j = i + 1;

      const consumeExtensions = () => {
        while (j < text.length) {
          const ext = text[j];
          if (ext !== undefined && isMyanmarNonBaseExtension(ext)) {
            j++;
            continue;
          }
          // Stacked conjunct via virama U+1039 + consonant
          if (
            ext === '\u1039' &&
            j + 1 < text.length &&
            isMyanmarConsonantChar(text[j + 1] ?? '')
          ) {
            j += 2;
            continue;
          }
          break;
        }
      };

      consumeExtensions();

      // Attach trailing coda consonant(s) (e.g. တစ်, ကျောင်း, မင်္ဂ, နှင့်, သင့်) to this syllable
      while (j < text.length && isMyanmarConsonantChar(text[j] ?? '')) {
        if (isKilledConsonantAt(text, j)) {
          j++;
          consumeExtensions();
        } else {
          break;
        }
      }

      const rawCluster = text.slice(i, j);
      const sylCount = Math.max(1, countBurmeseSyllables(rawCluster));
      pushAtomicUnit({
        text: rawCluster,
        syllables: sylCount,
        isWhitespace: false,
        isSentenceBreak: false,
        isClauseBreak: false,
      });
      i = j;
      continue;
    }

    // ASCII word token
    if (/[a-zA-Z]/.test(ch)) {
      let j = i + 1;
      while (
        j < text.length &&
        (/[a-zA-Z0-9_]/.test(text[j] ?? '') ||
          ((text[j] === "'" || text[j] === '-' || text[j] === '’') &&
            /[a-zA-Z0-9]/.test(text[j + 1] ?? '')))
      ) {
        j++;
      }
      pushAtomicUnit({
        text: text.slice(i, j),
        syllables: 1,
        isWhitespace: false,
        isSentenceBreak: false,
        isClauseBreak: false,
      });
      i = j;
      continue;
    }

    // Trailing punctuation attaches to the previous non-whitespace unit if present
    if (ATTACHABLE_TRAILING_PUNCT.has(ch) && units.length > 0 && !pendingLeading) {
      const prev = units[units.length - 1];
      if (prev && !prev.isWhitespace) {
        prev.text += ch;
        if (SENTENCE_BREAK_PUNCT.has(ch)) prev.isSentenceBreak = true;
        if (CLAUSE_BREAK_PUNCT.has(ch)) prev.isClauseBreak = true;
        i++;
        continue;
      }
    }

    // Emoji / grapheme cluster or standalone symbol (surrogate pairs + ZWJ/VS16)
    flushPendingLeading();
    const cp = text.codePointAt(i) ?? ch.charCodeAt(0);
    let j = i + (cp > 0xffff ? 2 : 1);
    while (j < text.length) {
      const nextCh = text[j];
      if (nextCh === '\uFE0F' || nextCh === '\u200D') {
        j++;
        if (nextCh === '\u200D' && j < text.length) {
          const nextCp = text.codePointAt(j) ?? 0;
          j += nextCp > 0xffff ? 2 : 1;
        }
        continue;
      }
      break;
    }
    const sym = text.slice(i, j);
    units.push({
      text: sym,
      syllables: 0,
      isWhitespace: false,
      isSentenceBreak: SENTENCE_BREAK_PUNCT.has(sym),
      isClauseBreak: CLAUSE_BREAK_PUNCT.has(sym),
    });
    i = j;
  }

  flushPendingLeading();
  return units;
}

function sumChunkSyllables(
  chunk: ReadonlyArray<SyllableUnit>,
  fromIdx: number,
  toIdxInclusive: number,
): number {
  let total = 0;
  for (let i = fromIdx; i <= toIdxInclusive && i < chunk.length; i++) {
    total += chunk[i]?.syllables ?? 0;
  }
  return total;
}

function findPrevSpaceBreak(
  chunk: ReadonlyArray<SyllableUnit>,
  startIdx: number,
  beforeIdx: number,
): number {
  for (let k = beforeIdx - 1; k >= startIdx + 1; k--) {
    if (chunk[k]?.isWhitespace && !chunk[k - 1]?.isWhitespace) {
      return k - 1;
    }
  }
  return -1;
}

function isPureNumberBeforeClassifier(
  chunk: ReadonlyArray<SyllableUnit>,
  cutIdx: number,
): boolean {
  if (!chunk[cutIdx]?.isPureNumber) return false;
  let nextNonWs = cutIdx + 1;
  while (nextNonWs < chunk.length && chunk[nextNonWs]?.isWhitespace) {
    nextNonWs++;
  }
  if (nextNonWs >= chunk.length) return false;
  let lookaheadWord = '';
  for (
    let k = nextNonWs;
    k < chunk.length && k < nextNonWs + 6 && !chunk[k]?.isWhitespace;
    k++
  ) {
    lookaheadWord += chunk[k]?.text ?? '';
  }
  return BURMESE_NUMBER_UNIT_PREFIX_RE.test(lookaheadWord);
}

/**
 * Split text into subtitle lines on ။ / ၊ / clause spaces / syllable boundaries
 * without ever breaking inside Myanmar conjuncts, medials, or dependent vowels/tones.
 */
export function splitBurmeseLinesSyllableSafe(
  text: string,
  options: SplitSyllableOptions,
): string[] {
  const maxSyllables = Math.max(1, Math.floor(options.maxSyllables));
  const preferPunct = options.preferPunctuationBreaks;
  const paragraphs = String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n');
  const outputLines: string[] = [];

  for (const para of paragraphs) {
    const trimmedPara = para.trim();
    if (!trimmedPara) continue;

    const allUnits = segmentSyllableUnits(trimmedPara);
    if (allUnits.length === 0) continue;

    // Step 1: When preferPunctuationBreaks is enabled, split on sentence breaks (။ ! ? .) first
    const sentenceChunks: SyllableUnit[][] = [];
    if (preferPunct) {
      let current: SyllableUnit[] = [];
      for (const u of allUnits) {
        if (current.length === 0 && u.isWhitespace) continue;
        current.push(u);
        if (u.isSentenceBreak) {
          sentenceChunks.push(current);
          current = [];
        }
      }
      if (current.length > 0) {
        sentenceChunks.push(current);
      }
    } else {
      sentenceChunks.push(allUnits);
    }

    // Step 2: Wrap each chunk at <= maxSyllables using clause punctuation / whitespace / syllable boundaries
    for (const chunk of sentenceChunks) {
      let startIdx = 0;
      while (startIdx < chunk.length) {
        while (startIdx < chunk.length && chunk[startIdx]?.isWhitespace) {
          startIdx++;
        }
        if (startIdx >= chunk.length) break;

        let sylSum = 0;
        let lastFitIdx = startIdx;
        let lastClauseBreakIdx = -1;
        let lastSpaceBreakIdx = -1;
        let exceeded = false;

        for (let idx = startIdx; idx < chunk.length; idx++) {
          const u = chunk[idx];
          if (!u) continue;
          if (sylSum + u.syllables > maxSyllables && idx > startIdx) {
            exceeded = true;
            break;
          }
          sylSum += u.syllables;
          lastFitIdx = idx;
          if (u.isClauseBreak || u.isSentenceBreak) {
            lastClauseBreakIdx = idx;
          } else if (u.isWhitespace) {
            lastSpaceBreakIdx = idx - 1;
          }
        }

        let cutIdx = lastFitIdx;
        if (exceeded) {
          const minPreferredSyllables = Math.max(2, Math.floor(maxSyllables * 0.4));
          if (preferPunct && lastClauseBreakIdx >= startIdx) {
            const clauseSyls = sumChunkSyllables(
              chunk,
              startIdx,
              lastClauseBreakIdx,
            );
            if (clauseSyls >= minPreferredSyllables) {
              cutIdx = lastClauseBreakIdx;
            } else if (lastSpaceBreakIdx >= startIdx) {
              cutIdx = lastSpaceBreakIdx;
            }
          } else if (preferPunct && lastSpaceBreakIdx >= startIdx) {
            const spaceSyls = sumChunkSyllables(
              chunk,
              startIdx,
              lastSpaceBreakIdx,
            );
            if (spaceSyls >= minPreferredSyllables) {
              cutIdx = lastSpaceBreakIdx;
            }
          }

          // Keep pure numeric tokens together with following Burmese unit classifiers (e.g. ၁၀ ရာခိုင်နှုန်း, ၂၀၂၆ ခုနှစ်)
          if (isPureNumberBeforeClassifier(chunk, cutIdx)) {
            const prevSpace = findPrevSpaceBreak(chunk, startIdx, cutIdx);
            if (
              prevSpace >= startIdx &&
              sumChunkSyllables(chunk, startIdx, prevSpace) >=
                minPreferredSyllables
            ) {
              cutIdx = prevSpace;
            }
          }

          // Balance short <=3-syllable orphan tails at the end of a chunk when an earlier break exists
          const currentSyls = sumChunkSyllables(chunk, startIdx, cutIdx);
          const remainingSyls = sumChunkSyllables(
            chunk,
            cutIdx + 1,
            chunk.length - 1,
          );
          if (remainingSyls > 0 && remainingSyls <= 3 && currentSyls >= 6) {
            let bestAltIdx = -1;
            let bestDiff = Number.POSITIVE_INFINITY;
            const minLeft = Math.max(4, minPreferredSyllables);
            for (let altIdx = startIdx; altIdx < cutIdx; altIdx++) {
              const u = chunk[altIdx];
              const nextU = chunk[altIdx + 1];
              const isBreakPoint =
                Boolean(u?.isClauseBreak) ||
                Boolean(u?.isSentenceBreak) ||
                Boolean(nextU?.isWhitespace);
              if (!isBreakPoint) continue;
              if (isPureNumberBeforeClassifier(chunk, altIdx)) continue;

              const leftSyls = sumChunkSyllables(chunk, startIdx, altIdx);
              const rightSyls = sumChunkSyllables(
                chunk,
                altIdx + 1,
                chunk.length - 1,
              );
              if (leftSyls < minLeft || rightSyls < 4 || rightSyls > maxSyllables) {
                continue;
              }
              const diff = Math.abs(leftSyls - rightSyls);
              if (diff < bestDiff) {
                bestDiff = diff;
                bestAltIdx = altIdx;
              }
            }
            if (bestAltIdx >= startIdx) {
              cutIdx = bestAltIdx;
            }
          }
        }

        // Never strand trailing whitespace or 0-syllable non-punctuation symbols (e.g. 👉) at line end
        while (cutIdx > startIdx) {
          const tailUnit = chunk[cutIdx];
          if (
            tailUnit &&
            (tailUnit.isWhitespace ||
              (tailUnit.syllables === 0 &&
                !tailUnit.isClauseBreak &&
                !tailUnit.isSentenceBreak))
          ) {
            cutIdx--;
          } else {
            break;
          }
        }

        const lineText = chunk
          .slice(startIdx, cutIdx + 1)
          .map((u) => u.text)
          .join('')
          .trim();
        if (lineText) {
          outputLines.push(lineText);
        }
        startIdx = cutIdx + 1;
      }
    }
  }

  return outputLines;
}

const SRT_ARROW_TIMESTAMP_LINE_RE =
  /^\d{1,3}:\d{2}:\d{2}[,.]\d{1,3}\s*-->\s*\d{1,3}:\d{2}:\d{2}[,.]\d{1,3}(?:\s+.*)?$/;
const SRT_SINGLE_TIMESTAMP_LINE_RE = /^\d{1,3}:\d{2}:\d{2}[,.]\d{1,3}$/;

/**
 * Clean pasted subtitle/script text (strip accidental SRT indices & timestamps,
 * normalize spreadsheet quote artifacts, collapse extra blank lines, fix Zawgyi,
 * keep/strip emojis, and syllable-safe split).
 */
export function cleanAndSplitScript(
  rawText: string,
  options: CleanerOptions,
): CleanedScriptResult {
  let text = normalizeSpreadsheetCellQuotes(
    String(rawText ?? '')
      .replace(/^\uFEFF/, '')
      .replace(/\r\n?/g, '\n'),
  );

  let strippedArtifactsCount = 0;

  if (options.cleanBlankAndTimestamps) {
    const rawLines = text.split('\n');
    const keptLines: string[] = [];

    for (let i = 0; i < rawLines.length; i++) {
      const trimmed = (rawLines[i] ?? '').trim();
      if (!trimmed || trimmed === '"') {
        strippedArtifactsCount++;
        continue;
      }
      if (
        SRT_ARROW_TIMESTAMP_LINE_RE.test(trimmed) ||
        SRT_SINGLE_TIMESTAMP_LINE_RE.test(trimmed)
      ) {
        strippedArtifactsCount++;
        continue;
      }
      // Strip SRT numeric cue index if immediately followed by an SRT timestamp line
      if (/^\d+$/.test(trimmed)) {
        const nextTrimmed = (rawLines[i + 1] ?? '').trim();
        if (SRT_ARROW_TIMESTAMP_LINE_RE.test(nextTrimmed)) {
          strippedArtifactsCount++;
          continue;
        }
      }
      keptLines.push(trimmed);
    }

    text = keptLines.join('\n');
  }

  let zawgyiFixed = false;
  if (options.fixZawgyi && isLikelyZawgyi(text)) {
    text = zawgyiToUnicodeFallback(text);
    zawgyiFixed = true;
  }

  if (options.emojiMode === 'strip') {
    text = text
      .replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, '')
      .replace(/[^\S\n]{2,}/g, ' ')
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => (options.cleanBlankAndTimestamps ? l.length > 0 : true))
      .join('\n');
  }

  let lines: string[];
  if (options.autoSplit) {
    lines = splitBurmeseLinesSyllableSafe(text, {
      maxSyllables: options.maxSyllables,
      preferPunctuationBreaks: options.preferPunctuationBreaks,
    });
  } else {
    lines = text
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
  }

  const lineSyllables = lines.map((line) => countBurmeseSyllables(line));
  const cleanedText = lines.join('\n');

  return {
    lines,
    cleanedText,
    zawgyiFixed,
    strippedArtifactsCount,
    lineSyllables,
  };
}
