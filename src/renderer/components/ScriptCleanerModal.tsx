import { useMemo, useState } from 'react';
import { Check, Info, RotateCcw, Sparkles, X } from 'lucide-react';
import { cleanAndSplitScript } from '../../shared/burmese-text';
import {
  DEFAULT_CLEANER_OPTIONS,
  type BatchRow,
  type CleanerOptions,
} from '../../shared/types';

interface ScriptCleanerModalProps {
  rows: BatchRow[];
  selectedRowIds: Set<string>;
  initialRowId: string | null;
  initialOptions: CleanerOptions;
  onClose: () => void;
  onApplyToSingleRow: (
    rowId: string,
    cleanedText: string,
    lines: string[],
    options: CleanerOptions,
  ) => void;
  onApplyToBatchRows: (
    rowIds: string[],
    options: CleanerOptions,
  ) => void;
}

const SAMPLE_BURMESE_RAW = `🌟 နှစ်သစ်မှာ သခင်ဘုရားရဲ့ ကျေးဇူးတော်အားဖြင့် ခွန်အားသစ်များ ရရှိပါစေ။ အသက်တာသစ်တွင် အောင်မြင်မှုအပေါင်း ခံစားရပါစေသော်။

00:00:15,000 --> 00:00:18,500

👇 ဒီဟာ ဒီနှစ်သစ်မှာ ကျွန်တော်တို့ ဆွဲကိုင်ရယူရမယ့် ဝိညာဉ်ရေးရာ အခွင့်အာဏာ ဖြစ်ပါတယ်။`;

export function ScriptCleanerModal({
  rows,
  selectedRowIds,
  initialRowId,
  initialOptions,
  onClose,
  onApplyToSingleRow,
  onApplyToBatchRows,
}: ScriptCleanerModalProps) {
  const activeRow =
    rows.find((r) => r.id === initialRowId) ?? rows[0] ?? null;

  const [options, setOptions] = useState<CleanerOptions>(() => ({
    ...initialOptions,
    maxSyllables: Math.min(22, Math.max(8, initialOptions.maxSyllables)),
  }));
  const [rawDraft, setRawDraft] = useState<string>(
    activeRow?.rawScript.trim() ? activeRow.rawScript : SAMPLE_BURMESE_RAW,
  );

  const batchTargetRows = useMemo(() => {
    const checked = rows.filter((r) => selectedRowIds.has(r.id));
    return checked.length > 0 ? checked : rows;
  }, [rows, selectedRowIds]);

  const preview = useMemo(
    () => cleanAndSplitScript(rawDraft, options),
    [rawDraft, options],
  );

  const avgSyllables = useMemo(() => {
    if (preview.lineSyllables.length === 0) return 0;
    const sum = preview.lineSyllables.reduce((a, b) => a + b, 0);
    return Number((sum / preview.lineSyllables.length).toFixed(1));
  }, [preview.lineSyllables]);

  const applyPreset = (preset: 'speech' | 'literary' | 'short') => {
    if (preset === 'speech') {
      setOptions((o) => ({
        ...o,
        autoSplit: true,
        maxSyllables: 14,
        preferPunctuationBreaks: true,
      }));
    } else if (preset === 'literary') {
      setOptions((o) => ({
        ...o,
        autoSplit: true,
        maxSyllables: 18,
        preferPunctuationBreaks: true,
      }));
    } else {
      setOptions((o) => ({
        ...o,
        autoSplit: true,
        maxSyllables: 10,
        preferPunctuationBreaks: true,
      }));
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="原始文案清洗与智能分行"
      className="fixed inset-0 z-50 bg-[#1C2026]/40 flex items-center justify-center p-4"
    >
      <div className="w-full max-w-[1060px] h-[86vh] max-h-[760px] rounded-[8px] bg-[#FFFFFF] border border-[#DDE2EA] shadow-xl flex flex-col overflow-hidden">
        {/* Modal Header */}
        <div className="h-14 shrink-0 bg-[#FFFFFF] border-b border-[#DDE2EA] px-5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-[6px] bg-[#DCEEFF] text-[#2563EB] flex items-center justify-center shrink-0">
              <Sparkles className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-[14px] font-semibold text-[#1C2026]">
                  原始文案清洗与智能分行
                </h2>
                <span className="px-2 py-0.5 rounded-[4px] bg-[#EEF1F5] border border-[#DDE2EA] font-mono-tabular text-[11px] text-[#5E6877]">
                  Myanmar Syllable Tokenizer
                </span>
              </div>
              <p className="text-[11px] text-[#5E6877] truncate">
                当前预览对象：
                <strong className="text-[#1C2026] font-medium">
                  {activeRow ? activeRow.audioName : '示例文案（尚未导入行）'}
                </strong>
                {batchTargetRows.length > 0 &&
                  ` · 可批量应用到 ${batchTargetRows.length} 个项目`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="text-[11px] text-[#5E6877]">预设规则:</span>
            <div className="inline-flex rounded-[6px] bg-[#F5F7FA] border border-[#DDE2EA] p-0.5">
              <button
                type="button"
                onClick={() => applyPreset('speech')}
                className={`px-2.5 py-1 rounded-[4px] text-[11px] font-medium cursor-pointer ${
                  options.maxSyllables === 14
                    ? 'bg-[#2563EB] text-white'
                    : 'text-[#5E6877] hover:text-[#1C2026]'
                }`}
              >
                口语视频演讲 (14)
              </button>
              <button
                type="button"
                onClick={() => applyPreset('literary')}
                className={`px-2.5 py-1 rounded-[4px] text-[11px] font-medium cursor-pointer ${
                  options.maxSyllables === 18
                    ? 'bg-[#2563EB] text-white'
                    : 'text-[#5E6877] hover:text-[#1C2026]'
                }`}
              >
                文学朗读 (18)
              </button>
              <button
                type="button"
                onClick={() => applyPreset('short')}
                className={`px-2.5 py-1 rounded-[4px] text-[11px] font-medium cursor-pointer ${
                  options.maxSyllables === 10
                    ? 'bg-[#2563EB] text-white'
                    : 'text-[#5E6877] hover:text-[#1C2026]'
                }`}
              >
                快节奏短视频 (10)
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="关闭弹窗"
              className="w-8 h-8 rounded-[6px] hover:bg-[#EEF1F5] text-[#5E6877] inline-flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Rule Controls Bar */}
        <div className="shrink-0 bg-[#F5F7FA] border-b border-[#DDE2EA] px-5 py-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            {/* Zawgyi Fix */}
            <label className="inline-flex items-center gap-2 text-[12px] text-[#1C2026] cursor-pointer">
              <input
                type="checkbox"
                checked={options.fixZawgyi}
                onChange={(e) =>
                  setOptions((o) => ({ ...o, fixZawgyi: e.target.checked }))
                }
                className="w-4 h-4 accent-[#2563EB] rounded cursor-pointer"
              />
              <span className="font-medium">
                自动检测并修复 Zawgyi → Unicode
              </span>
              <span
                className={`px-2 py-0.5 rounded-[4px] text-[10px] font-medium border ${
                  preview.zawgyiFixed
                    ? 'bg-[#FEF3C7] border-[#FDE68A] text-[#B45309]'
                    : 'bg-[#DCFCE7] border-[#BBF7D0] text-[#15803D]'
                }`}
              >
                {preview.zawgyiFixed
                  ? '已检测到 Zawgyi 并自动转换'
                  : '原生 Unicode · 未检测到 Zawgyi 乱码'}
              </span>
            </label>

            {/* Blank & Timestamp Strip */}
            <label className="inline-flex items-center gap-2 text-[12px] text-[#1C2026] cursor-pointer">
              <input
                type="checkbox"
                checked={options.cleanBlankAndTimestamps}
                onChange={(e) =>
                  setOptions((o) => ({
                    ...o,
                    cleanBlankAndTimestamps: e.target.checked,
                  }))
                }
                className="w-4 h-4 accent-[#2563EB] rounded cursor-pointer"
              />
              <span className="font-medium">
                清理多余空行与误粘贴时间轴/序号
              </span>
              <span className="font-mono-tabular text-[11px] text-[#5E6877]">
                (已过滤 {preview.strippedArtifactsCount} 处噪点)
              </span>
            </label>

            {/* Emoji Mode */}
            <div className="inline-flex items-center gap-2">
              <span className="text-[12px] text-[#5E6877]">Emoji 处理:</span>
              <div className="inline-flex rounded-[6px] bg-[#FFFFFF] border border-[#DDE2EA] p-0.5">
                <button
                  type="button"
                  onClick={() =>
                    setOptions((o) => ({ ...o, emojiMode: 'keep' }))
                  }
                  className={`px-2.5 py-0.5 rounded-[4px] text-[11px] font-medium cursor-pointer ${
                    options.emojiMode === 'keep'
                      ? 'bg-[#DCEEFF] text-[#2563EB]'
                      : 'text-[#5E6877]'
                  }`}
                >
                  保留 Emoji
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setOptions((o) => ({ ...o, emojiMode: 'strip' }))
                  }
                  className={`px-2.5 py-0.5 rounded-[4px] text-[11px] font-medium cursor-pointer ${
                    options.emojiMode === 'strip'
                      ? 'bg-[#DCEEFF] text-[#2563EB]'
                      : 'text-[#5E6877]'
                  }`}
                >
                  剥离全部表情符
                </button>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-[#DDE2EA]">
            <div className="flex flex-wrap items-center gap-4">
              <label className="inline-flex items-center gap-2 text-[12px] text-[#1C2026] cursor-pointer">
                <input
                  type="checkbox"
                  checked={options.autoSplit}
                  onChange={(e) =>
                    setOptions((o) => ({ ...o, autoSplit: e.target.checked }))
                  }
                  className="w-4 h-4 accent-[#2563EB] rounded cursor-pointer"
                />
                <span className="font-medium">启用缅文音节安全自动断行</span>
                <span className="px-1.5 py-0.5 rounded bg-[#EEF1F5] border border-[#DDE2EA] text-[10px] text-[#5E6877]">
                  Virama/Asat 辅音堆叠零破坏
                </span>
              </label>

              <div className="inline-flex items-center gap-2.5">
                <span className="text-[12px] text-[#5E6877]">
                  每行目标音节上限:
                </span>
                <span className="px-2 py-0.5 rounded bg-[#DCEEFF] text-[#2563EB] font-mono-tabular text-[11px] font-semibold">
                  {options.maxSyllables} 音节
                </span>
                <input
                  type="range"
                  min={8}
                  max={22}
                  step={1}
                  disabled={!options.autoSplit}
                  value={options.maxSyllables}
                  onChange={(e) =>
                    setOptions((o) => ({
                      ...o,
                      maxSyllables: Number(e.target.value),
                    }))
                  }
                  className="w-28 accent-[#2563EB] cursor-pointer disabled:opacity-40"
                />
                <span className="font-mono-tabular text-[10px] text-[#5E6877]">
                  范围 8–22
                </span>
              </div>

              <label className="inline-flex items-center gap-1.5 text-[12px] text-[#1C2026] cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!options.autoSplit}
                  checked={options.preferPunctuationBreaks}
                  onChange={(e) =>
                    setOptions((o) => ({
                      ...o,
                      preferPunctuationBreaks: e.target.checked,
                    }))
                  }
                  className="w-4 h-4 accent-[#2563EB] rounded cursor-pointer disabled:opacity-40"
                />
                <span>优先在 ။ / ၊ 标点及空格意群处断行</span>
              </label>
            </div>

            <button
              type="button"
              onClick={() => setOptions(DEFAULT_CLEANER_OPTIONS)}
              className="text-[11px] font-medium text-[#2563EB] hover:underline inline-flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>重置为默认规则</span>
            </button>
          </div>
        </div>

        {/* Side-by-Side Raw vs Cleaned Preview */}
        <div className="flex-1 min-h-0 grid grid-cols-2 divide-x divide-[#DDE2EA]">
          {/* Left: Raw Text */}
          <div className="min-h-0 flex flex-col bg-[#FFFFFF]">
            <div className="h-9 shrink-0 bg-[#EEF1F5] border-b border-[#DDE2EA] px-4 flex items-center justify-between text-[11px]">
              <span className="font-semibold text-[#1C2026] flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-[#F59E0B]" />
                处理前 · 原始粘贴文案
              </span>
              <span className="font-mono-tabular text-[#5E6877]">
                可直接在此编辑原文
              </span>
            </div>
            <div className="flex-1 min-h-0 p-4">
              <textarea
                value={rawDraft}
                onChange={(e) => setRawDraft(e.target.value)}
                spellCheck={false}
                placeholder="在此粘贴原始缅文段落..."
                className="w-full h-full resize-none rounded-[6px] border border-[#DDE2EA] focus:border-[#2563EB] focus:ring-1 focus:ring-[#2563EB] bg-[#F5F7FA]/50 p-3 font-myanmar text-[13.5px] text-[#1C2026] outline-none"
              />
            </div>
          </div>

          {/* Right: Cleaned Line-by-Line Preview */}
          <div className="min-h-0 flex flex-col bg-[#FFFFFF]">
            <div className="h-9 shrink-0 bg-[#EEF1F5] border-b border-[#DDE2EA] px-4 flex items-center justify-between text-[11px]">
              <div className="flex items-center gap-2">
                <span className="font-semibold text-[#1C2026] flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-[#22C55E]" />
                  处理后 · 断行字幕预览
                </span>
                <span className="px-2 py-0.5 rounded bg-[#DCEEFF] text-[#2563EB] font-mono-tabular text-[10px] font-semibold">
                  共 {preview.lines.length} 行 · 平均 {avgSyllables} 音节/行
                </span>
              </div>
              <div className="flex items-center gap-2 text-[10px] font-mono-tabular">
                <span className="text-[#15803D]">
                  ● 合规 (≤{options.maxSyllables})
                </span>
                <span className="text-[#B45309]">
                  ● 超限 (&gt;{options.maxSyllables})
                </span>
              </div>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2 bg-[#F5F7FA]/40">
              {preview.lines.length === 0 ? (
                <div className="h-full flex items-center justify-center text-[12px] text-[#5E6877]">
                  清洗结果为空，请在左侧输入缅文文案。
                </div>
              ) : (
                preview.lines.map((line, idx) => {
                  const syl = preview.lineSyllables[idx] ?? 0;
                  const overLimit = syl > options.maxSyllables;
                  return (
                    <div
                      key={`${idx}-${line.slice(0, 12)}`}
                      className="rounded-[6px] border border-[#DDE2EA] bg-[#FFFFFF] px-3 py-2 flex items-start justify-between gap-3"
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <span className="font-mono-tabular text-[11px] font-semibold text-[#5E6877] pt-0.5 shrink-0">
                          {String(idx + 1).padStart(2, '0')}
                        </span>
                        <p className="font-myanmar text-[13.5px] text-[#1C2026] break-words">
                          {line}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 px-2 py-0.5 rounded-[4px] border font-mono-tabular text-[10px] font-semibold whitespace-nowrap ${
                          overLimit
                            ? 'bg-[#FEF3C7] border-[#FDE68A] text-[#B45309]'
                            : 'bg-[#DCFCE7] border-[#BBF7D0] text-[#15803D]'
                        }`}
                      >
                        {syl} 音节
                      </span>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="h-14 shrink-0 bg-[#F5F7FA] border-t border-[#DDE2EA] px-5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-1.5 text-[11px] text-[#5E6877] min-w-0">
            <Info className="w-3.5 h-3.5 text-[#2563EB] shrink-0" />
            <span className="truncate">
              展示文本原样导出 SRT；强对齐引擎运行时会自动剥离标点与 Emoji 进行声学对齐。
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="h-8 px-3.5 rounded-[6px] bg-[#FFFFFF] border border-[#DDE2EA] hover:bg-[#EEF1F5] text-[#1C2026] text-[12px] font-medium cursor-pointer"
            >
              取消
            </button>

            <button
              type="button"
              disabled={!activeRow || preview.lines.length === 0}
              onClick={() => {
                if (!activeRow) return;
                onApplyToSingleRow(
                  activeRow.id,
                  preview.cleanedText,
                  preview.lines,
                  options,
                );
              }}
              className="h-8 px-3.5 rounded-[6px] bg-[#FFFFFF] border border-[#DDE2EA] hover:bg-[#EEF1F5] disabled:opacity-45 text-[#1C2026] text-[12px] font-medium cursor-pointer"
            >
              仅应用到当前行
            </button>

            <button
              type="button"
              disabled={batchTargetRows.length === 0}
              onClick={() =>
                onApplyToBatchRows(
                  batchTargetRows.map((r) => r.id),
                  options,
                )
              }
              className="h-8 px-4 rounded-[6px] bg-[#2563EB] hover:bg-[#1D4ED8] disabled:bg-[#93C5FD] text-white text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" />
              <span>
                批量应用到{selectedRowIds.size > 0 ? '已勾选' : '全部'}行 (
                {batchTargetRows.length})
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
