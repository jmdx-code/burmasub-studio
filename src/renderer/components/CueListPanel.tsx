import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Download,
  Lock,
  LockOpen,
  Play,
  Redo2,
  SkipForward,
  Undo2,
} from 'lucide-react';
import { clampCueResize } from '../../shared/natural-sort';
import { formatSrtTime, parseSrtTime } from '../../shared/srt';
import type { BatchRow, SubtitleCue } from '../../shared/types';
import {
  countRowQaWarnings,
  formatShortSeconds,
  qaFlagLabel,
} from '../lib/cue-utils';

interface CueListPanelProps {
  activeRow: BatchRow | null;
  selectedCueId: string | null;
  minGapMs: number;
  canUndo: boolean;
  canRedo: boolean;
  onSelectCue: (rowId: string, cueId: string) => void;
  onUpdateCues: (
    rowId: string,
    cues: SubtitleCue[],
    options?: { recordUndo?: boolean },
  ) => void;
  onUndo: () => void;
  onRedo: () => void;
  onToggleRowLock: (rowId: string) => void;
  onExportCurrentSrt: (rowId: string) => void;
  onPlaySelectedCue: () => void;
}

export function CueListPanel({
  activeRow,
  selectedCueId,
  minGapMs,
  canUndo,
  canRedo,
  onSelectCue,
  onUpdateCues,
  onUndo,
  onRedo,
  onToggleRowLock,
  onExportCurrentSrt,
  onPlaySelectedCue,
}: CueListPanelProps) {
  const [panelHeight, setPanelHeight] = useState(304);
  const [collapsed, setCollapsed] = useState(false);
  const [filterMode, setFilterMode] = useState<'all' | 'qa'>('all');
  const [startDraft, setStartDraft] = useState('');
  const [endDraft, setEndDraft] = useState('');

  const rowElementMapRef = useRef<Map<string, HTMLTableRowElement>>(new Map());

  const cues = activeRow?.cues ?? [];
  const qaCount = useMemo(() => countRowQaWarnings(cues), [cues]);

  const displayedCues = useMemo(() => {
    if (filterMode === 'qa') {
      return cues.filter((c) => c.qa && c.qa.severity !== 'ok');
    }
    return cues;
  }, [cues, filterMode]);

  const selectedCueIndex = useMemo(
    () => cues.findIndex((c) => c.id === selectedCueId),
    [cues, selectedCueId],
  );
  const selectedCue =
    selectedCueIndex >= 0 ? cues[selectedCueIndex] : undefined;

  useEffect(() => {
    if (selectedCue) {
      setStartDraft(formatSrtTime(selectedCue.startMs));
      setEndDraft(formatSrtTime(selectedCue.endMs));
    } else {
      setStartDraft('');
      setEndDraft('');
    }
  }, [selectedCue]);

  // Auto-scroll active cue row into view
  useEffect(() => {
    if (!selectedCueId || collapsed) return;
    const el = rowElementMapRef.current.get(selectedCueId);
    if (el) {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [selectedCueId, collapsed]);

  // Vertical Panel Resizer
  const startResizePanel = (e: ReactMouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startY = e.clientY;
    const initialH = panelHeight;

    const onMove = (ev: globalThis.MouseEvent) => {
      const delta = startY - ev.clientY;
      setPanelHeight(Math.min(520, Math.max(190, initialH + delta)));
      if (collapsed) setCollapsed(false);
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const nudgeEdge = (edge: 'start' | 'end', deltaMs: number) => {
    if (!activeRow || selectedCueIndex < 0 || !selectedCue) return;
    const targetMs =
      (edge === 'start' ? selectedCue.startMs : selectedCue.endMs) + deltaMs;
    const nextCues = clampCueResize(
      activeRow.cues,
      selectedCueIndex,
      edge,
      targetMs,
      {
        minDurationMs: 100,
        minGapMs,
        maxDurationMs: activeRow.durationMs ?? undefined,
      },
    );
    onUpdateCues(activeRow.id, nextCues);
  };

  const commitTimestampDraft = (edge: 'start' | 'end') => {
    if (!activeRow || selectedCueIndex < 0 || !selectedCue) return;
    const raw = edge === 'start' ? startDraft : endDraft;
    try {
      const parsedMs = parseSrtTime(raw);
      const nextCues = clampCueResize(
        activeRow.cues,
        selectedCueIndex,
        edge,
        parsedMs,
        {
          minDurationMs: 100,
          minGapMs,
          maxDurationMs: activeRow.durationMs ?? undefined,
        },
      );
      onUpdateCues(activeRow.id, nextCues);
    } catch {
      setStartDraft(formatSrtTime(selectedCue.startMs));
      setEndDraft(formatSrtTime(selectedCue.endMs));
    }
  };

  const updateCueText = (nextText: string) => {
    if (!activeRow || selectedCueIndex < 0 || !selectedCue) return;
    const nextCues = activeRow.cues.map((c, idx) =>
      idx === selectedCueIndex ? { ...c, text: nextText } : c,
    );
    onUpdateCues(activeRow.id, nextCues);
  };

  const snapToNextCue = () => {
    if (!activeRow || selectedCueIndex < 0 || !selectedCue) return;
    const nextCue = activeRow.cues[selectedCueIndex + 1];
    if (!nextCue) return;
    const targetEndMs = Math.max(
      selectedCue.startMs + 100,
      nextCue.startMs - minGapMs,
    );
    const nextCues = clampCueResize(
      activeRow.cues,
      selectedCueIndex,
      'end',
      targetEndMs,
      {
        minDurationMs: 100,
        minGapMs,
        maxDurationMs: activeRow.durationMs ?? undefined,
      },
    );
    onUpdateCues(activeRow.id, nextCues);
  };

  if (!activeRow) {
    return (
      <section className="h-9 shrink-0 bg-[#FFFFFF] border-t border-[#DDE2EA] px-4 flex items-center justify-between text-[12px] text-[#5E6877]">
        <span>选中任意已完成对齐的视频行，在此查看逐句字幕表与精确时间微调</span>
        <span className="px-2 py-0.5 rounded bg-[#EEF1F5] border border-[#DDE2EA] font-mono-tabular text-[11px]">
          未选择素材
        </span>
      </section>
    );
  }

  const nextCueExists =
    selectedCueIndex >= 0 && selectedCueIndex < cues.length - 1;
  const durationMs = selectedCue
    ? Math.max(0, selectedCue.endMs - selectedCue.startMs)
    : 0;
  const cps = selectedCue?.qa?.syllablesPerSec ?? 0;

  return (
    <section
      style={{ height: collapsed ? '40px' : `${panelHeight}px` }}
      className="shrink-0 bg-[#FFFFFF] border-t border-[#DDE2EA] flex flex-col relative select-none"
    >
      {/* Draggable Vertical Splitter Handle */}
      <div
        onMouseDown={startResizePanel}
        title="上下拖拽调整底部字幕工作区高度"
        className="h-[6px] -mt-[3px] w-full cursor-ns-resize hover:bg-[#2563EB]/25 flex items-center justify-center z-20 shrink-0"
      >
        <div className="w-12 h-[3px] rounded-full bg-[#CBD5E1]" />
      </div>

      {/* Header Bar */}
      <div className="h-9 shrink-0 bg-[#EEF1F5] border-b border-[#DDE2EA] px-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="text-[12px] font-semibold text-[#1C2026] truncate">
            {activeRow.audioName}
          </span>
          <span className="text-[11px] text-[#5E6877] font-mono-tabular whitespace-nowrap">
            共 {cues.length} 条字幕片段
          </span>

          <div className="h-4 w-px bg-[#DDE2EA]" />

          {/* Filter Tabs */}
          <div className="inline-flex rounded-[6px] bg-[#FFFFFF] border border-[#DDE2EA] p-0.5">
            <button
              type="button"
              onClick={() => setFilterMode('all')}
              className={`px-2 py-0.5 rounded-[4px] text-[11px] font-medium cursor-pointer transition-colors ${
                filterMode === 'all'
                  ? 'bg-[#DCEEFF] text-[#2563EB]'
                  : 'text-[#5E6877] hover:text-[#1C2026]'
              }`}
            >
              全部 {cues.length}
            </button>
            <button
              type="button"
              onClick={() => setFilterMode('qa')}
              className={`px-2 py-0.5 rounded-[4px] text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors ${
                filterMode === 'qa'
                  ? 'bg-[#FEF3C7] text-[#B45309]'
                  : 'text-[#5E6877] hover:text-[#1C2026]'
              }`}
            >
              <span>仅看疑点</span>
              <span
                className={`px-1 rounded font-mono-tabular text-[10px] ${
                  qaCount > 0
                    ? 'bg-[#F59E0B] text-white'
                    : 'bg-[#EEF1F5] text-[#5E6877]'
                }`}
              >
                {qaCount}
              </span>
            </button>
          </div>
        </div>

        {/* Right Header Controls */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            title="撤销时间轴/文本修改 (Ctrl/Cmd+Z)"
            className="h-7 w-7 rounded-[6px] bg-[#FFFFFF] border border-[#DDE2EA] hover:bg-[#F5F7FA] disabled:opacity-40 text-[#1C2026] inline-flex items-center justify-center cursor-pointer"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo}
            title="重做修改 (Ctrl/Cmd+Y)"
            className="h-7 w-7 rounded-[6px] bg-[#FFFFFF] border border-[#DDE2EA] hover:bg-[#F5F7FA] disabled:opacity-40 text-[#1C2026] inline-flex items-center justify-center cursor-pointer"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => onToggleRowLock(activeRow.id)}
            className={`h-7 px-2.5 rounded-[6px] border text-[11px] font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
              activeRow.locked
                ? 'bg-[#DCFCE7] border-[#BBF7D0] text-[#15803D]'
                : 'bg-[#FFFFFF] border-[#DDE2EA] hover:bg-[#F5F7FA] text-[#1C2026]'
            }`}
          >
            {activeRow.locked ? (
              <Lock className="w-3 h-3" />
            ) : (
              <LockOpen className="w-3 h-3 text-[#5E6877]" />
            )}
            <span>锁定防重跑覆盖</span>
          </button>

          <button
            type="button"
            data-testid="cue-export-current"
            onClick={() => onExportCurrentSrt(activeRow.id)}
            disabled={cues.length === 0}
            className="h-7 px-3 rounded-[6px] bg-[#2563EB] hover:bg-[#1D4ED8] disabled:bg-[#93C5FD] text-white text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>导出当前 SRT</span>
          </button>

          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            title={collapsed ? '展开逐句字幕面板' : '收起逐句字幕面板'}
            className="h-7 w-7 rounded-[6px] bg-[#FFFFFF] border border-[#DDE2EA] hover:bg-[#F5F7FA] text-[#5E6877] inline-flex items-center justify-center cursor-pointer"
          >
            {collapsed ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* Main Split Body (~70% Table / ~30% Inspector) */}
      {!collapsed && (
        <div className="flex-1 min-h-0 flex">
          {/* Left 70%: 6-Column Cue Table */}
          <div className="w-[70%] min-w-0 h-full overflow-y-auto bg-[#FFFFFF]">
            {displayedCues.length === 0 ? (
              <div className="h-full flex items-center justify-center text-[12px] text-[#5E6877]">
                {cues.length === 0
                  ? '该行尚未对齐生成字幕时间轴，点击顶部「开始批量对齐」或行内对齐按钮即可生成。'
                  : '当前筛选条件下没有疑点字幕。'}
              </div>
            ) : (
              <table className="w-full border-collapse text-left">
                <thead className="sticky top-0 z-10 bg-[#EEF1F5] border-b border-[#DDE2EA] text-[11px] font-semibold text-[#5E6877]">
                  <tr>
                    <th className="py-1.5 px-2.5 w-12 font-mono-tabular">#</th>
                    <th className="py-1.5 px-2.5 w-28 font-mono-tabular">
                      起始时间
                    </th>
                    <th className="py-1.5 px-2.5 w-28 font-mono-tabular">
                      结束时间
                    </th>
                    <th className="py-1.5 px-2.5 w-20 font-mono-tabular">
                      时长
                    </th>
                    <th className="py-1.5 px-2.5 w-32">状态</th>
                    <th className="py-1.5 px-2.5">字幕文本 (MYANMAR)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DDE2EA]">
                  {displayedCues.map((cue, idx) => {
                    const isSelected = cue.id === selectedCueId;
                    const durMs = Math.max(0, cue.endMs - cue.startMs);
                    const hasQa = Boolean(cue.qa && cue.qa.severity !== 'ok');
                    const primaryFlag = cue.qa?.flags[0];

                    return (
                      <tr
                        key={cue.id}
                        ref={(el) => {
                          if (el) {
                            rowElementMapRef.current.set(cue.id, el);
                          } else {
                            rowElementMapRef.current.delete(cue.id);
                          }
                        }}
                        data-testid={`cue-row-${idx}`}
                        onClick={() => onSelectCue(activeRow.id, cue.id)}
                        className={`cursor-pointer transition-colors text-[12px] ${
                          isSelected
                            ? 'bg-[#DCEEFF]'
                            : hasQa
                              ? 'bg-[#FFFBEB]/60 hover:bg-[#FEF3C7]/60'
                              : 'hover:bg-[#F5F7FA]'
                        }`}
                      >
                        <td className="py-1.5 px-2.5 font-mono-tabular text-[11px] text-[#5E6877]">
                          {isSelected ? (
                            <span className="font-bold text-[#2563EB]">
                              ▸ {cue.index}
                            </span>
                          ) : (
                            cue.index
                          )}
                        </td>
                        <td
                          className={`py-1.5 px-2.5 font-mono-tabular text-[11px] ${
                            isSelected
                              ? 'font-semibold text-[#2563EB]'
                              : 'text-[#1C2026]'
                          }`}
                        >
                          {formatSrtTime(cue.startMs)}
                        </td>
                        <td
                          className={`py-1.5 px-2.5 font-mono-tabular text-[11px] ${
                            isSelected
                              ? 'font-semibold text-[#2563EB]'
                              : 'text-[#1C2026]'
                          }`}
                        >
                          {formatSrtTime(cue.endMs)}
                        </td>
                        <td
                          className={`py-1.5 px-2.5 font-mono-tabular text-[11px] ${
                            hasQa
                              ? 'font-semibold text-[#B45309]'
                              : 'text-[#5E6877]'
                          }`}
                        >
                          {formatShortSeconds(durMs)}
                        </td>
                        <td className="py-1.5 px-2.5">
                          {hasQa && primaryFlag ? (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#FEF3C7] border border-[#FDE68A] text-[#B45309] text-[10px] font-semibold whitespace-nowrap">
                              <AlertTriangle className="w-2.5 h-2.5" />
                              {qaFlagLabel(primaryFlag)}
                            </span>
                          ) : isSelected ? (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-[#2563EB] text-white text-[10px] font-medium whitespace-nowrap">
                              选中编辑
                            </span>
                          ) : (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-[#DCFCE7] border border-[#BBF7D0] text-[#15803D] text-[10px] font-medium whitespace-nowrap">
                              正常
                            </span>
                          )}
                        </td>
                        <td
                          className={`py-1.5 px-2.5 font-myanmar text-[13px] select-text ${
                            isSelected
                              ? 'font-medium text-[#1D4ED8]'
                              : 'text-[#1C2026]'
                          }`}
                        >
                          {cue.text}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>

          {/* Right 30%: Selected Cue Detail Card */}
          <div className="w-[30%] min-w-[270px] h-full border-l border-[#DDE2EA] bg-[#FFFFFF] p-2.5 flex flex-col justify-between overflow-y-auto">
            {selectedCue ? (
              <>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-[#2563EB]" />
                      <span className="text-[12px] font-semibold text-[#1C2026]">
                        Cue #{selectedCue.index} 详细属性调整
                      </span>
                    </div>
                    <span className="px-1.5 py-0.5 rounded bg-[#DCEEFF] text-[#2563EB] font-mono-tabular text-[10px] font-semibold">
                      ID: {selectedCue.index}/{cues.length}
                    </span>
                  </div>

                  {/* Burmese Textarea */}
                  <div>
                    <label className="block text-[10.5px] font-medium text-[#5E6877] mb-0.5">
                      缅文文本内容
                    </label>
                    <textarea
                      value={selectedCue.text}
                      onChange={(e) => updateCueText(e.target.value)}
                      rows={2}
                      spellCheck={false}
                      className="w-full h-11 resize-none rounded-[6px] border border-[#DDE2EA] focus:border-[#2563EB] focus:ring-1 focus:ring-[#2563EB] bg-[#F5F7FA]/50 px-2 py-1 font-myanmar text-[12.5px] leading-snug text-[#1C2026] outline-none select-text"
                    />
                  </div>

                  {/* Start Time + -50ms / +50ms */}
                  <div>
                    <label className="block text-[10px] font-semibold uppercase tracking-wide text-[#5E6877] mb-0.5">
                      起始时间 (START TIME)
                    </label>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        data-testid="cue-nudge-start-minus"
                        onClick={() => nudgeEdge('start', -50)}
                        className="h-[26px] px-2 rounded-[6px] bg-[#FFFFFF] border border-[#DDE2EA] hover:bg-[#EEF1F5] font-mono-tabular text-[11px] text-[#1C2026] cursor-pointer shrink-0"
                      >
                        -50ms
                      </button>
                      <input
                        type="text"
                        value={startDraft}
                        onChange={(e) => setStartDraft(e.target.value)}
                        onBlur={() => commitTimestampDraft('start')}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') commitTimestampDraft('start');
                        }}
                        className="flex-1 min-w-0 h-[26px] px-2 rounded-[6px] border border-[#DDE2EA] focus:border-[#2563EB] text-center font-mono-tabular text-[11.5px] font-semibold text-[#1C2026] outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => nudgeEdge('start', 50)}
                        className="h-[26px] px-2 rounded-[6px] bg-[#FFFFFF] border border-[#DDE2EA] hover:bg-[#EEF1F5] font-mono-tabular text-[11px] text-[#1C2026] cursor-pointer shrink-0"
                      >
                        +50ms
                      </button>
                    </div>
                  </div>

                  {/* End Time + -50ms / +50ms */}
                  <div>
                    <label className="block text-[10px] font-semibold uppercase tracking-wide text-[#5E6877] mb-0.5">
                      结束时间 (END TIME)
                    </label>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => nudgeEdge('end', -50)}
                        className="h-[26px] px-2 rounded-[6px] bg-[#FFFFFF] border border-[#DDE2EA] hover:bg-[#EEF1F5] font-mono-tabular text-[11px] text-[#1C2026] cursor-pointer shrink-0"
                      >
                        -50ms
                      </button>
                      <input
                        type="text"
                        value={endDraft}
                        onChange={(e) => setEndDraft(e.target.value)}
                        onBlur={() => commitTimestampDraft('end')}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') commitTimestampDraft('end');
                        }}
                        className="flex-1 min-w-0 h-[26px] px-2 rounded-[6px] border border-[#DDE2EA] focus:border-[#2563EB] text-center font-mono-tabular text-[11.5px] font-semibold text-[#1C2026] outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => nudgeEdge('end', 50)}
                        className="h-[26px] px-2 rounded-[6px] bg-[#FFFFFF] border border-[#DDE2EA] hover:bg-[#EEF1F5] font-mono-tabular text-[11px] text-[#1C2026] cursor-pointer shrink-0"
                      >
                        +50ms
                      </button>
                    </div>
                  </div>
                </div>

                {/* Footer Metrics & Quick Actions */}
                <div className="pt-2 mt-1.5 border-t border-[#DDE2EA] space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-[#5E6877]">
                      持续时长:{' '}
                      <strong className="font-mono-tabular text-[#1C2026]">
                        {formatShortSeconds(durationMs)}
                      </strong>
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded border font-mono-tabular text-[10px] font-medium ${
                        cps > 18
                          ? 'bg-[#FEF3C7] border-[#FDE68A] text-[#B45309]'
                          : 'bg-[#DCFCE7] border-[#BBF7D0] text-[#15803D]'
                      }`}
                    >
                      CPS: {cps.toFixed(1)} · {cps > 18 ? '偏快' : '良好'}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={onPlaySelectedCue}
                      disabled={!activeRow.audioPath}
                      className="h-7 px-2 rounded-[6px] bg-[#FFFFFF] border border-[#DDE2EA] hover:bg-[#EEF1F5] disabled:opacity-40 text-[#1C2026] text-[11px] font-medium inline-flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap"
                    >
                      <Play className="w-3 h-3 text-[#2563EB] shrink-0" />
                      <span>试听本句 (Space)</span>
                    </button>

                    <button
                      type="button"
                      onClick={snapToNextCue}
                      disabled={!nextCueExists}
                      className="h-7 px-2 rounded-[6px] bg-[#FFFFFF] border border-[#DDE2EA] hover:bg-[#EEF1F5] disabled:opacity-40 text-[#1C2026] text-[11px] font-medium inline-flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap"
                    >
                      <SkipForward className="w-3 h-3 text-[#22C55E] shrink-0" />
                      <span>紧贴下句前 {minGapMs}ms</span>
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <div className="h-full flex items-center justify-center text-center text-[12px] text-[#5E6877] px-4">
                点击左侧字幕行或上方波形块以查看和微调单句时间戳
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
