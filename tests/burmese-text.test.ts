import { describe, expect, it } from 'vitest';
import {
  applyPronunciationDict,
  cleanAndSplitScript,
  countBurmeseSyllables,
  expandBurmeseNumbers,
  hasBurmeseScript,
  isLikelyZawgyi,
  prepareDualTrackText,
  splitBurmeseLinesSyllableSafe,
  uromanMyanmar,
  zawgyiToUnicodeFallback,
} from '../src/shared/burmese-text.js';
import type { CleanerOptions, PronunciationEntry } from '../src/shared/types.js';

describe('Zawgyi detection & conversion', () => {
  it('never false-positives on standard Myanmar Unicode including conjuncts and ၎င်း', () => {
    const unicodeSamples = [
      'မင်္ဂလာပါ ခင်ဗျာ။',
      'မန္တလေးမြို့မှ ကြိုဆိုပါတယ်။',
      'သတ္တဝါအားလုံး ဘေးကင်းကြပါစေ။',
      'ကျောင်းသားများ ပြောကြားချက် ဖြစ်ပါသည်။',
      'မြေကြီးပေါ်တွင် ၎င်းစာအုပ်ကို တွေ့ရှိခဲ့သည်။',
      'သင်္ကြန်ပွဲတော် အိန္ဒိယ ဘဏ္ဍာရေး ဌာန',
    ];
    for (const sample of unicodeSamples) {
      expect(isLikelyZawgyi(sample)).toBe(false);
    }
  });

  it('detects and converts common Zawgyi patterns to Unicode', () => {
    // ေက်ာင္း in Zawgyi (leading U+1031, U+103A after consonant, U+1039 as killer)
    const zgWord = '\u1031\u1000\u103B\u102C\u1004\u1039\u1038';
    expect(isLikelyZawgyi(zgWord)).toBe(true);
    const converted = zawgyiToUnicodeFallback(zgWord);
    expect(converted).toBe('ကျောင်း');

    // Zawgyi exclusive range e.g. U+107E (medial ra) + U+1094 (dot below) + trailing U+1039
    const zgExclusiveSample = '\u107E\u1019\u102D\u102F\u1038\u1094';
    expect(isLikelyZawgyi(zgExclusiveSample)).toBe(true);
    const converted2 = zawgyiToUnicodeFallback(zgExclusiveSample);
    expect(converted2).toContain('ြ');
    expect(converted2).toContain('့');
  });
});

describe('Burmese positional number expander', () => {
  it('expands 0..99,999,999 including 50000 and 2026 accurately', () => {
    expect(expandBurmeseNumbers('0')).toBe('သုည');
    expect(expandBurmeseNumbers('9')).toBe('ကိုး');
    expect(expandBurmeseNumbers('10')).toBe('တစ်ဆယ်');
    expect(expandBurmeseNumbers('15')).toBe('ဆယ့်ငါး');
    expect(expandBurmeseNumbers('20')).toBe('နှစ်ဆယ်');
    expect(expandBurmeseNumbers('26')).toBe('နှစ်ဆယ့်ခြောက်');
    expect(expandBurmeseNumbers('50000')).toBe('ငါးသောင်း');
    expect(expandBurmeseNumbers('50,000')).toBe('ငါးသောင်း');
    expect(expandBurmeseNumbers('2026')).toBe('နှစ်ထောင်နှစ်ဆယ့်ခြောက်');
    expect(expandBurmeseNumbers('100000')).toBe('တစ်သိန်း');
    expect(expandBurmeseNumbers('1000000')).toBe('တစ်သန်း');
    expect(expandBurmeseNumbers('10000000')).toBe('တစ်ကုဋေ');
    expect(expandBurmeseNumbers('99999999')).toBe(
      'ကိုးကုဋေကိုးသန်းကိုးသိန်းကိုးသောင်းကိုးထောင်ကိုးရာကိုးဆယ့်ကိုး',
    );
  });

  it('expands Burmese digits ၀-၉, percentages, and decimals', () => {
    expect(expandBurmeseNumbers('၂၀၂၆ ခုနှစ်')).toBe(
      'နှစ်ထောင်နှစ်ဆယ့်ခြောက် ခုနှစ်',
    );
    expect(expandBurmeseNumbers('၅၀၀၀၀ ကျပ်')).toBe('ငါးသောင်း ကျပ်');
    expect(expandBurmeseNumbers('50%')).toBe('ငါးဆယ် ရာခိုင်နှုန်း');
    expect(expandBurmeseNumbers('၁၅%')).toBe('ဆယ့်ငါး ရာခိုင်နှုန်း');
    expect(expandBurmeseNumbers('3.5')).toBe('သုံး ဒသမ ငါး');
    expect(expandBurmeseNumbers('၁၂.၃၄')).toBe('ဆယ့်နှစ် ဒသမ သုံး လေး');
  });
});

describe('Pronunciation dictionary & dual-track normalization', () => {
  const dict: PronunciationEntry[] = [
    { id: '1', pattern: 'AI', replacement: 'အေအိုင်', enabled: true },
    { id: '2', pattern: 'Facebook', replacement: 'ဖေ့စ်ဘွတ်ခ်', enabled: true },
    { id: '3', pattern: '5G', replacement: 'ဖိုက်ဂျီ', enabled: true },
    { id: '4', pattern: 'DisabledWord', replacement: 'မသုံး', enabled: false },
    { id: '5', pattern: '[invalid(', replacement: 'x', enabled: true, isRegex: true },
  ];

  it('applies pronunciation replacements cleanly with word boundaries', () => {
    expect(applyPronunciationDict('AI is used again', dict)).toBe(
      'အေအိုင် is used again',
    );
    expect(applyPronunciationDict('DisabledWord stays', dict)).toBe(
      'DisabledWord stays',
    );
  });

  it('skips ReDoS-prone nested quantifier regex patterns while allowing safe regexes', () => {
    const regexDict: PronunciationEntry[] = [
      { id: 'r1', pattern: '(a+)+$', replacement: 'bad', enabled: true, isRegex: true },
      { id: 'r2', pattern: 'v\\d+', replacement: 'ဗားရှင်း', enabled: true, isRegex: true },
    ];
    expect(applyPronunciationDict('aaaaaaaaaaaaaaaaaaaaaaaaaa! v2', regexDict)).toBe(
      'aaaaaaaaaaaaaaaaaaaaaaaaaa! ဗားရှင်း',
    );
  });

  it('keeps displayText exact while transforming alignText only', () => {
    const raw = '  Facebook AI 2026 မှာ 5G သုံးမယ် 🔥  ';
    const dual = prepareDualTrackText(raw, dict);
    expect(dual.displayText).toBe('Facebook AI 2026 မှာ 5G သုံးမယ် 🔥');
    expect(dual.convertedZawgyi).toBe(false);
    expect(dual.alignText).toBe(
      'ဖေ့စ်ဘွတ်ခ် အေအိုင် နှစ်ထောင်နှစ်ဆယ့်ခြောက် မှာ ဖိုက်ဂျီ သုံးမယ်',
    );
  });
});

describe('uromanMyanmar & countBurmeseSyllables', () => {
  it('romanizes Myanmar script and counts syllables accurately', () => {
    const roman = uromanMyanmar('မင်္ဂလာပါ');
    expect(roman).toMatch(/^[a-z' ]+$/);
    expect(roman.length).toBeGreaterThan(3);

    expect(countBurmeseSyllables('မင်္ဂလာပါ')).toBe(4);
    expect(countBurmeseSyllables('မန္တလေး')).toBe(3);
    expect(countBurmeseSyllables('တစ် နှစ် သုံး')).toBe(3);
    expect(countBurmeseSyllables('Hello မင်္ဂလာ')).toBe(4);
  });
});

describe('Syllable-safe splitting & script cleaner', () => {
  it('splits on punctuation and never breaks inside Myanmar conjuncts, codas, medials, or vowels', () => {
    const input =
      'မင်္ဂလာပါ ခင်ဗျာ။ မန္တလေးမြို့က သတ္တဝါတွေ ကျောင်းတက်နေကြပါတယ်၊ အားလုံးပျော်ရွှင်ကြပါစေ။';
    const lines = splitBurmeseLinesSyllableSafe(input, {
      maxSyllables: 5,
      preferPunctuationBreaks: true,
    });

    expect(lines.length).toBeGreaterThan(3);
    for (const line of lines) {
      // Must never start with virama, asat, medials, dependent vowels, or tone marks
      expect(line).not.toMatch(/^[\u102B-\u103E\u1087-\u109D]/);
      // Must never end with an open virama U+1039
      expect(line).not.toMatch(/\u1039$/);
    }
    // Verify conjuncts remain intact in the joined text
    expect(lines.join(' ')).toContain('မင်္ဂလာပါ');
    expect(lines.join(' ')).toContain('မန္တလေး');
    expect(lines.join(' ')).toContain('သတ္တဝါ');
    expect(lines.join(' ')).toContain('ကျောင်း');
  });

  it('cleans SRT artifacts, blank lines, Zawgyi, and emojis per CleanerOptions', () => {
    const pastedSrtLike = [
      '1',
      '00:00:01,000 --> 00:00:03,200',
      'မင်္ဂလာပါ 🔥',
      '',
      '',
      '2',
      '00:00:03,500 --> 00:00:05,800',
      '50000 ကျပ်ပါ။ နေကောင်းလား။',
    ].join('\n');

    const optsStrip: CleanerOptions = {
      fixZawgyi: true,
      cleanBlankAndTimestamps: true,
      emojiMode: 'strip',
      autoSplit: true,
      maxSyllables: 14,
      preferPunctuationBreaks: true,
    };

    const res = cleanAndSplitScript(pastedSrtLike, optsStrip);
    expect(res.strippedArtifactsCount).toBe(6); // 2 indices + 2 timestamps + 2 blank lines
    expect(res.zawgyiFixed).toBe(false);
    expect(res.lines).toEqual([
      'မင်္ဂလာပါ',
      '50000 ကျပ်ပါ။',
      'နေကောင်းလား။',
    ]);
    expect(res.cleanedText).toBe('မင်္ဂလာပါ\n50000 ကျပ်ပါ။\nနေကောင်းလား။');
    expect(res.lineSyllables).toEqual([4, 3, 3]);

    // Keeping emoji & keeping standalone numeric line when NOT followed by SRT timestamp
    const resKeep = cleanAndSplitScript('2026\nမင်္ဂလာပါ 🔥', {
      ...optsStrip,
      emojiMode: 'keep',
      autoSplit: false,
    });
    expect(resKeep.strippedArtifactsCount).toBe(0);
    expect(resKeep.lines).toEqual(['2026', 'မင်္ဂလာပါ 🔥']);
  });
});

describe('Real-world Burmese samples, canonical codas, atomic numbers, and punctuation', () => {
  const defaultOpts: CleanerOptions = {
    fixZawgyi: true,
    cleanBlankAndTimestamps: true,
    emojiMode: 'keep',
    autoSplit: true,
    maxSyllables: 14,
    preferPunctuationBreaks: true,
  };

  it('handles canonical U+1037+U+103A creaky codas identically in syllable count, uroman, and line splitting', () => {
    expect(countBurmeseSyllables('နှင့်')).toBe(1);
    expect(countBurmeseSyllables('နှင့်')).toBe(1);
    expect(countBurmeseSyllables('သင့်')).toBe(1);
    expect(countBurmeseSyllables('စောင့်ရှောက်')).toBe(2);

    expect(uromanMyanmar('နှင့်')).toBe('nhang');
    expect(uromanMyanmar('နှင့်')).toBe('nhang');
    expect(uromanMyanmar('သင့်')).toBe('sang');
    expect(uromanMyanmar('လိမ့်မယ်')).toBe('limmay');

    const phrase = 'သခင်ဘုရား၏နာမတော်နှင့်ကိုယ်တော့်အလိုတော်။';
    for (let maxSyllables = 6; maxSyllables <= 12; maxSyllables++) {
      const lines = splitBurmeseLinesSyllableSafe(phrase, {
        maxSyllables,
        preferPunctuationBreaks: true,
      });
      expect(lines.join('')).toBe(phrase);
      for (const line of lines) {
        expect(line).not.toMatch(/^[\u1037\u103A]/);
        expect(line).not.toMatch(/နှ$/);
      }
    }
  });

  it('keeps Myanmar digits, Bible references, and numeric+classifier phrases atomic across splits', () => {
    expect(countBurmeseSyllables('၂၀၂၆')).toBe(1);
    expect(countBurmeseSyllables('၉:၇')).toBe(1);
    expect(countBurmeseSyllables('၁၀ ရာခိုင်နှုန်း')).toBe(4);

    const noSpaceDigits = 'သတိပေးချက်ကြီးတစ်ခုဖြစ်ပါသည်၂၀၂၆ခုနှစ်တွင်။';
    for (let m = 10; m <= 14; m++) {
      const lines = splitBurmeseLinesSyllableSafe(noSpaceDigits, {
        maxSyllables: m,
        preferPunctuationBreaks: true,
      });
      expect(lines.join('')).toBe(noSpaceDigits);
      expect(lines.some((l) => l.includes('၂၀၂၆'))).toBe(true);
    }

    const bibleLine = '📖 ၂ ကောရိန္သု ၉:၇ မှာ ရှင်ပေါလုက ဒီလိုပြောထားပါတယ်။';
    for (let m = 8; m <= 18; m += 2) {
      const lines = splitBurmeseLinesSyllableSafe(bibleLine, {
        maxSyllables: m,
        preferPunctuationBreaks: true,
      });
      expect(lines.some((l) => l.includes('၉:၇'))).toBe(true);
    }
  });

  it('treats em-dash as attachable clause break, strips it on align track, and never strands opening quotes or emojis', () => {
    const sampleWithDash =
      'သင့်မှာ ယုံကြည်ရန် တာဝန်မရှိသော်လည်း သင့်ကို အသိပေးရန် ကျွန်ုပ်မှာ တာဝန်ရှိပါသည်—\nဗိုင်းရပ်စ်ရောဂါများ။';
    const res = cleanAndSplitScript(sampleWithDash, defaultOpts);
    for (const line of res.lines) {
      expect(line).not.toMatch(/^[—–]/);
    }
    const dashLine = res.lines.find((l) => l.includes('—'));
    expect(dashLine).toBeTruthy();
    expect(prepareDualTrackText(dashLine ?? '').alignText).not.toContain('—');

    const tightQuote = 'ခရစ်ယာန်တော်တော်များများလည်း“သခင်ဘုရား”';
    for (let m = 7; m <= 10; m++) {
      const lines = splitBurmeseLinesSyllableSafe(tightQuote, {
        maxSyllables: m,
        preferPunctuationBreaks: true,
      });
      for (const line of lines) {
        expect(line).not.toMatch(/[“‘(\[{«]$/);
      }
    }

    const sample2IconStrip = cleanAndSplitScript(
      '✝️ ခရစ်ယာန်တွေ ဝင်ငွေရဲ့ ၁၀ ရာခိုင်နှုန်းကို',
      { ...defaultOpts, emojiMode: 'strip' },
    );
    expect(sample2IconStrip.lines[0]).not.toMatch(/[\u271D\uFE0F]/);
  });

  it('cleans all 4 production Burmese samples cleanly without quote artifacts or <=3-syl orphan tails', () => {
    const sample0 = `"""၂၀၂၆ ခုနှစ် တစ်ကမ္ဘာလုံးဆိုင်ရာ သတိပေးချက်။ ခရစ်ယာန်များ လက်လွတ်မခံသင့်ပါ။
သင့်မှာ ယုံကြည်ရန် တာဝန်မရှိသော်လည်း သင့်ကို အသိပေးရန် ကျွန်ုပ်မှာ တာဝန်ရှိပါသည်—
ဗိုင်းရပ်စ်ရောဂါများ၊ အပူချိန်မြင့်မားခြင်း၊ ကုန်ဈေးနှုန်းမြင့်တက်ခြင်းနှင့် အလုပ်အကိုင် ဖိအားများပြားခြင်းတို့သည်
တိုက်ဆိုင်မှုများ မဟုတ်ပါ၊
သခင်ယေရှုခရစ်တော်သည် မကြာမီ ပြန်လည်ကြွလာတော်မူပြီး ကိုယ်တော်ကို စိတ်ရင်းမှန်ဖြင့် ချစ်၍ စစ်မှန်စွာ နောင်တရသူများကို ကောင်းကင်ဘုံသို့ ကယ်တင်ခေါ်ဆောင်သွားတော့မည် ဖြစ်ပါသည်။
မယုံကြည်သူများက ကျော်သွားကြလိမ့်မည်၊ သင်ယုံကြည်ပါက အာမင်ဟု ပြောပါ။"""`;

    const res0Max18 = cleanAndSplitScript(sample0, {
      ...defaultOpts,
      maxSyllables: 18,
    });
    expect(res0Max18.zawgyiFixed).toBe(false);
    expect(res0Max18.lines[0]).not.toMatch(/^"/);
    expect(res0Max18.lines[res0Max18.lines.length - 1]).not.toMatch(/"$/);
    // Paragraph 5 should balance instead of leaving a 3-syllable ဖြစ်ပါသည်။ orphan
    expect(res0Max18.lines).not.toContain('ဖြစ်ပါသည်။');

    const sample1Direct = `"🌙 ဒီည အိပ်မပျော်ရင် အတင်း မခံစားပါနဲ့၊ စိတ်နှလုံးကို ဘုရားထံ အပ်နှံပါ၊ ကိုယ်တော် နားထောင်နေပါတယ်။

📖 ရှင်ယောဟန်ခရစ်ဝင်ကျမ်း အခန်းကြီး ၁၄ အခန်းငယ် ၁၄
""သင်တို့သည် ငါ၏နာမကိုအမှီပြု၍ တစုံတခုသောဆုကိုတောင်းလျှင်၊ တောင်းသည်အတိုင်းငါပြုမည်။""
မှတ်ချက်ရေးခဲ့ပါ၊ 👉 ""သခင်ဘုရား၊ ကျွန်ုပ်၏ ဆုတောင်းချက်ကို နားထောင်တော်မူပါ""
မှတ်ချက်ရေးခဲ့ပါ၊ 👉 ""ကျွန်ုပ် လေ့လာလိုပါသည်""

"`;

    const res1 = cleanAndSplitScript(sample1Direct, defaultOpts);
    expect(res1.lines[0]).toMatch(/^🌙/);
    expect(res1.lines).not.toContain('"');
    for (const line of res1.lines) {
      expect(line).not.toContain('""');
      expect(line).not.toMatch(/👉$/);
    }
    expect(res1.lines.join('\n')).toContain('"သင်တို့သည်');
    expect(res1.lines.join('\n')).toContain('👉 "ကျွန်ုပ် လေ့လာလိုပါသည်"');

    const sample2 = `"✝️ ခရစ်ယာန်တွေ ဝင်ငွေရဲ့ ၁၀ ရာခိုင်နှုန်းကို မဖြစ်မနေ ဆက်ကပ်လှူဒါန်းရမလား။
ဒါကြောင့် ဒီနေ့ ခရစ်ယာန်တိုင်း လစာရဲ့ ၁၀ ရာခိုင်နှုန်းကို မဖြစ်မနေ လှူရမယ်လို့ တိုက်ရိုက် သတ်မှတ်လို့ မရပါဘူး။
📖 ၂ ကောရိန္သု ၉:၇ မှာ ရှင်ပေါလုက ဒီလိုပြောထားပါတယ်။
နှမြောသောစိတ်နှင့် မလှူရ၊"`;

    const res2 = cleanAndSplitScript(sample2, defaultOpts);
    expect(res2.zawgyiFixed).toBe(false);
    expect(res2.lines.some((l) => l.includes('၁၀ ရာခိုင်နှုန်းကို'))).toBe(true);
    expect(res2.lines.some((l) => l.includes('၉:၇'))).toBe(true);

    const sample3 =
      '"ယေရှုကို လိုအပ်နေသော မိတ်ဆွေများ၊ မကျော်သွားပါနှင့်။ လူ ၉၉ ရာခိုင်နှုန်းက သင့်ရဲ့ ကြံ့ခိုင်မှုကိုသာ မြင်တွေ့ကြသော်လည်း၊ ဘုရားသခင် တစ်ပါးတည်းသာ သင့်ရဲ့ မျက်ရည်ကို မြင်တော်မူသည်။"';
    const res3 = cleanAndSplitScript(sample3, defaultOpts);
    expect(res3.zawgyiFixed).toBe(false);
    expect(res3.lines[0]).not.toMatch(/^"/);
    expect(res3.lines[res3.lines.length - 1]).not.toMatch(/"$/);
    expect(res3.lines.some((l) => l.includes('၉၉ ရာခိုင်နှုန်း'))).toBe(true);
  });

  it('balances long sentences near the midpoint and keeps trailing parenthesized Bible citations attached', () => {
    const screenshotSentence =
      '🙏 သင်လည်း ဒီစကားကို သဘောတူတယ်ဆိုရင် “အာမင်” လို့ ရေးခဲ့ပါ။';
    const balanced = splitBurmeseLinesSyllableSafe(screenshotSentence, {
      maxSyllables: 14,
      preferPunctuationBreaks: true,
    });
    expect(balanced).toEqual([
      '🙏 သင်လည်း ဒီစကားကို သဘောတူတယ်ဆိုရင်',
      '“အာမင်” လို့ ရေးခဲ့ပါ။',
    ]);

    const verseInline =
      'သခင်ယေရှုက အလင်းဖြစ်ကြ၏။ (ရှင်ယောဟန် ၁၄:၁၄)';
    const inlineSplit = splitBurmeseLinesSyllableSafe(verseInline, {
      maxSyllables: 14,
      preferPunctuationBreaks: true,
    });
    expect(inlineSplit).toEqual([verseInline]);

    const verseWithLongerTail =
      'သင်တို့သည် ငါ၏နာမကိုအမှီပြု၍ တစုံတခုသောဆုကိုတောင်းလျှင်၊ တောင်းသည်အတိုင်းငါပြုမည်။ (ရှင်ယောဟန် ၁၄:၁၄)';
    const wrappedVerse = splitBurmeseLinesSyllableSafe(verseWithLongerTail, {
      maxSyllables: 14,
      preferPunctuationBreaks: true,
    });
    expect(wrappedVerse[wrappedVerse.length - 1]).toContain('(ရှင်ယောဟန် ၁၄:၁၄)');
    expect(wrappedVerse.length).toBeLessThanOrEqual(2);

    const verseNextLineFullWidth =
      'သခင်ယေရှုက အလင်းဖြစ်ကြ၏။\n（မဿဲ ၅:၁၆）';
    const nextLineAttached = splitBurmeseLinesSyllableSafe(
      verseNextLineFullWidth,
      {
        maxSyllables: 14,
        preferPunctuationBreaks: true,
      },
    );
    expect(nextLineAttached).toEqual([
      'သခင်ယေရှုက အလင်းဖြစ်ကြ၏။ （မဿဲ ၅:၁၆）',
    ]);

    const dualIgnored = prepareDualTrackText(
      'တောင်းသည်အတိုင်းငါပြုမည်။ (ရှင်ယောဟန် ၁၄:၁၄)',
    );
    expect(dualIgnored.displayText).toContain('(ရှင်ယောဟန် ၁၄:၁၄)');
    expect(dualIgnored.alignText).not.toContain('ရှင်ယောဟန်');
    expect(dualIgnored.hasIgnoredTrailingParen).toBe(true);
    expect(dualIgnored.hasIgnoredLeadingParen).toBe(false);

    const dualTrailingScreenshot = prepareDualTrackText(
      '📖 “သင်သည် အသက်မရှင်၊ သေရမည်။” (၄ ဓမ္မရာဇဝင် ၂၀:၁)',
    );
    expect(dualTrailingScreenshot.alignText).not.toContain('ဓမ္မရာဇဝင်');
    expect(dualTrailingScreenshot.hasIgnoredTrailingParen).toBe(true);
    expect(dualTrailingScreenshot.hasIgnoredLeadingParen).toBe(false);

    const dualLeading = prepareDualTrackText(
      '📖 (ရှင်ယောဟန် ၁၄:၁၄) “သင်တို့သည် ငါ၏နာမကိုအမှီပြု၍”',
    );
    expect(dualLeading.hasIgnoredLeadingParen).toBe(true);
    expect(dualLeading.hasIgnoredTrailingParen).toBe(false);

    const dualKept = prepareDualTrackText(
      'တောင်းသည်အတိုင်းငါပြုမည်။ (ရှင်ယောဟန် ၁၄:၁၄)',
      [],
      { ignoreParenthesizedNotes: false },
    );
    expect(dualKept.alignText).toContain('ရှင်ယောဟန်');
    expect(dualKept.hasIgnoredTrailingParen).toBe(false);
    expect(dualKept.hasIgnoredLeadingParen).toBe(false);

    const dualOnlyParens = prepareDualTrackText('(ရှင်ယောဟန် ၁၄:၁၄)');
    expect(dualOnlyParens.alignText).toContain('ရှင်ယောဟန်');
    expect(dualOnlyParens.hasIgnoredTrailingParen).toBe(false);
    expect(dualOnlyParens.hasIgnoredLeadingParen).toBe(false);

    expect(hasBurmeseScript('မင်္ဂလာပါ')).toBe(true);
    expect(hasBurmeseScript('', ['Hello', '၁၂၃'])).toBe(true);
    expect(hasBurmeseScript('English only 123\n2026')).toBe(false);
    expect(hasBurmeseScript('   \n\t  ')).toBe(false);
  });
});
