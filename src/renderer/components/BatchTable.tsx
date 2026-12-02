import {
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  AlertTriangle,
  ArrowDown,
  ArrowDownAZ,
  ArrowUp,
  CheckCircle2,
  ClipboardPaste,
  Download,
  FileAudio,
  Lock,
  LockOpen,
  Pause,
  Play,
  RefreshCw,
  Scissors,
  Trash2,
} from 'lucide-react';
import {
  parseGoogleSheetsClipboard,
  type ClipboardInput,
} from '../../shared/clipboard-parser';
import type {
  BatchRow,
  SubtitleCue,
  WaveformPeaksPayload,
} from '../../shared/types';
import {
  countRowQaWarnings,
  formatDurationClock,
} from '../lib/cue-utils';
import { MAX_ROW_HEIGHT, MIN_ROW_HEIGHT } from '../state/useStudioStore';
import { WaveformLane } from './WaveformLane';

interface BatchTableProps {
  rows: BatchRow[];
  selectedRowIds: Set<string>;
  activeRowId: string | null;
  selectedCueId: string | null;
  isPlaying: boolean;
  playheadMs: number;
  loopCue: boolean;
  playbackRate: 0.75 | 1.0 | 1.25;
  minGapMs: number;
  waveforms: Record<string, WaveformPeaksPayload>;
  getRowHeight: (rowId: string) => number;
  onSetRowHeight: (rowId: string, heightPx: number) => void;
  onSelectRow: (rowId: string) => void;
  onSelectCue: (rowId: string, cueId: string) => void;
  onToggleRowSelect: (rowId: string) => void;
  onToggleAllSelected: () => void;
  onSortNatural: () => void;
  onMoveRow: (rowId: string, direction: 'up' | 'down') => void;
  onRemoveRow: (rowId: string) => void;
  onRemoveSelectedRows: () => void;
  onToggleRowLock: (rowId: string) => void;
  onUpdateRowScript: (rowId: string, rawScript: string) => void;
  onPasteClipboard: (startIndex: number, input: ClipboardInput) => void;
  onPasteFromButton: (startIndex: number) => void;
  onOpenRowCleaner: (rowId: string) => void;
  onAlignRow: (rowId: string) => void;
  onExportRowSrt: (rowId: string) => void;
  onDropFiles: (files: File[]) => void;
  onTogglePlay: (rowId: string) => void;
  onToggleLoopCue: () => void;
  onChangePlaybackRate: (rate: 0.75 | 1.0 | 1.25) => void;
  onSeekMs: (rowId: string, ms: number) => void;
  onUpdateCues: (
    rowId: string,
    cues: SubtitleCue[],
    options?: { recordUndo?: boolean; prevSnapshot?: SubtitleCue[] },
  ) => void;
}

export function BatchTable({
  rows,
  selectedRowIds,
  activeRowId,
  selectedCueId,
  isPlaying,
  playheadMs,
  loopCue,
  playbackRate,
  minGapMs,
  waveforms,
  getRowHeight,
  onSetRowHeight,
  onSelectRow,
  onSelectCue,
  onToggleRowSelect,
  onToggleAllSelected,
  onSortNatural,
  onMoveRow,
  onRemoveRow,
  onRemoveSelectedRows,
  onToggleRowLock,
  onUpdateRowScript,
  onPasteClipboard,
  onPasteFromButton,
  onOpenRowCleaner,
  onAlignRow,
  onExportRowSrt,
  onDropFiles,
  onTogglePlay,
  onToggleLoopCue,
  onChangePlaybackRate,
  onSeekMs,
  onUpdateCues,
}: BatchTableProps) {
  const scrollParentRef = useRef<HTMLDivElement | null>(null);
  const [audioColPx, setAudioColPx] = useState(290);
  const [scriptColPx, setScriptColPx] = useState(370);
  const [focusedRowIndex, setFocusedRowIndex] = useState(0);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);

  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollParentRef.current,
    estimateSize: (index) => {
      const row = rows[index];
      return row ? getRowHeight(row.id) : 156;
    },
    overscan: 4,
  });

  // Remeasure virtualizer whenever row heights or row order change
  useEffect(() => {
    rowVirtualizer.measure();
  }, [rowVirtualizer, rows, getRowHeight]);

  // Column Splitter Dragging
  const startColumnResize = (
    col: 'audio' | 'script',
    e: ReactMouseEvent<HTMLDivElement>,
  ) => {
    e.preventDefault();
    const startX = e.clientX;
    const startVal = col === 'audio' ? audioColPx : scriptColPx;

    const onMove = (ev: globalThis.MouseEvent) => {
      const delta = ev.clientX - startX;
      if (col === 'audio') {
        setAudioColPx(Math.min(440, Math.max(220, startVal + delta)));
      } else {
        setScriptColPx(Math.min(580, Math.max(260, startVal + delta)));
      }
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  // Per-row Bottom Height Drag Handle
  const startRowResize = (
    rowId: string,
    e: ReactMouseEvent<HTMLDivElement>,
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const startY = e.clientY;
    const initialH = getRowHeight(rowId);

    const onMove = (ev: globalThis.MouseEvent) => {
      const nextH = Math.min(
        MAX_ROW_HEIGHT,
        Math.max(MIN_ROW_HEIGHT, initialH + (ev.clientY - startY)),
      );
      onSetRowHeight(rowId, nextH);
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!isDraggingFiles) setIsDraggingFiles(true);
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (e.currentTarget === e.target) {
      setIsDraggingFiles(false);
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingFiles(false);
    const files = Array.from(e.dataTransfer.files);
    if (files.length > 0) {
      onDropFiles(files);
    }
  };

  const handleScriptCellPaste = (
    rowIndex: number,
    rowId: string,
    e: ClipboardEvent<HTMLTextAreaElement>,
  ) => {
    const html = e.clipboardData.getData('text/html');
    const plain = e.clipboardData.getData('text/plain');
    if (!html && !plain) return;

    const matrix = parseGoogleSheetsClipboard({ html, plain });
    if (matrix.length > 1) {
      e.preventDefault();
      onPasteClipboard(rowIndex, { html, plain });
      return;
    }

    // Single spreadsheet cell copied from Google Sheets / Excel (HTML table or outer-quoted cell)
    if (matrix.length === 1 && matrix[0]?.length === 1) {
      const cellText = (matrix[0][0] ?? '').trim();
      const trimmedPlain = plain.trim();
      const isHtmlTable = /<table[\s>]/i.test(html);
      const isQuotedPlainCell =
        trimmedPlain.startsWith('"') &&
        trimmedPlain.endsWith('"') &&
        cellText !== trimmedPlain;
      if (cellText && (isHtmlTable || isQuotedPlainCell)) {
        e.preventDefault();
        onUpdateRowScript(rowId, cellText);
      }
    }
  };

  const allSelected =
    rows.length > 0 && rows.every((r) => selectedRowIds.has(r.id));

  return (
    <div
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={`flex-1 min-h-0 flex flex-col bg-[#F5F7FA] relative ${
        isDraggingFiles ? 'ring-2 ring-inset ring-[#2563EB]' : ''
      }`}
    >
      {/* Sticky 3-Column Spreadsheet Header */}
      <div className="h-9 shrink-0 bg-[#EEF1F5] border-b border-[#DDE2EA] flex items-center text-[11px] font-semibold text-[#5E6877] select-none">
        {/* Col 1 Header */}
        <div
          style={{ width: `${audioColPx}px` }}
          className="shrink-0 h-full px-3 border-r border-[#DDE2EA] flex items-center justify-between gap-2 relative"
        >
          <div className="flex items-center gap-2 min-w-0">
            <input
              type="checkbox"
              aria-label="全选素材行"
              checked={allSelected}
              onChange={onToggleAllSelected}
              className="w-3.5 h-3.5 accent-[#2563EB] rounded cursor-pointer"
            />
            <span className="text-[#1C2026] truncate">
              音视频队列 ({rows.length})
            </span>
            {selectedRowIds.size > 0 && (
              <button
                type="button"
                data-testid="table-delete-selected"
                onClick={onRemoveSelectedRows}
                title={`批量删除所选 ${selectedRowIds.size} 行`}
                className="h-5 px-1.5 rounded bg-[#FEE2E2] hover:bg-[#FECACA] text-[#DC2626] text-[10px] font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0"
              >
                <Trash2 className="w-3 h-3" />
                <span>删 {selectedRowIds.size}</span>
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={onSortNatural}
            title="按文件名自然排序"
            className="h-6 px-2 rounded bg-[#FFFFFF] border border-[#DDE2EA] hover:bg-[#F5F7FA] text-[#1C2026] text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer shrink-0"
          >
            <ArrowDownAZ className="w-3 h-3 text-[#2563EB]" />
            <span>自然排序</span>
          </button>

          {/* Column 1-2 Splitter */}
          <div
            onMouseDown={(e) => startColumnResize('audio', e)}
            title="拖拽调整音视频列宽度"
            className="absolute right-[-3px] top-0 bottom-0 w-[6px] cursor-col-resize hover:bg-[#2563EB]/30 z-10"
          />
        </div>

        {/* Col 2 Header */}
        <div
          style={{ width: `${scriptColPx}px` }}
          className="shrink-0 h-full px-3 border-r border-[#DDE2EA] flex items-center justify-between gap-2 relative"
        >
          <span className="text-[#1C2026] truncate">
            原文案 (GOOGLE 表格 / 文档粘贴)
          </span>
          <button
            type="button"
            onClick={() => onPasteFromButton(focusedRowIndex)}
            title="从当前焦点行向下批量粘贴"
            className="h-6 px-2 rounded bg-[#FFFFFF] border border-[#DDE2EA] hover:bg-[#F5F7FA] text-[#2563EB] text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer shrink-0"
          >
            <ClipboardPaste className="w-3 h-3" />
            <span>快捷粘贴</span>
          </button>

          {/* Column 2-3 Splitter */}
          <div
            onMouseDown={(e) => startColumnResize('script', e)}
            title="拖拽调整文案列宽度"
            className="absolute right-[-3px] top-0 bottom-0 w-[6px] cursor-col-resize hover:bg-[#2563EB]/30 z-10"
          />
        </div>

        {/* Col 3 Header */}
        <div className="flex-1 min-w-[320px] h-full px-3 flex items-center justify-between gap-2">
          <span className="text-[#1C2026] truncate">
            可视化波形时间轴 (SUBTITLE-EDIT TIMELINE LANE)
          </span>
          <div className="hidden md:flex items-center gap-3 text-[10px] font-medium shrink-0">
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-[2px] bg-[#84CC16]" />
              波形强度
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-[2px] bg-[#EF4444]" />
              当前选区
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-[2px] bg-[#F59E0B]" />
              质检标旗
            </span>
          </div>
        </div>
      </div>

      {/* Virtualized Rows Container */}
      <div
        ref={scrollParentRef}
        className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden bg-[#FFFFFF]"
      >
        <div
          style={{
            height: `${rowVirtualizer.getTotalSize()}px`,
            width: '100%',
            position: 'relative',
          }}
        >
          {rowVirtualizer.getVirtualItems().map((virtualRow) => {
            const idx = virtualRow.index;
            const row = rows[idx];
            if (!row) return null;

            const isActive = row.id === activeRowId;
            const isChecked = selectedRowIds.has(row.id);
            const rowH = getRowHeight(row.id);
            const qaCount = countRowQaWarnings(row.cues);
            const charCount = [...row.rawScript.replace(/\s+/g, '')].length;

            return (
              <div
                key={row.id}
                data-testid={`batch-row-${idx}`}
                onClick={() => onSelectRow(row.id)}
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  width: '100%',
                  height: `${rowH}px`,
                  transform: `translateY(${virtualRow.start}px)`,
                }}
                className={`flex border-b border-[#DDE2EA] transition-colors ${
                  isActive
                    ? 'bg-[#F8FBFF] ring-1 ring-inset ring-[#2563EB]/40'
                    : 'bg-[#FFFFFF] hover:bg-[#F5F7FA]/50'
                }`}
              >
                {/* Column 1: Audio / Video Metadata & Controls */}
                <div
                  style={{ width: `${audioColPx}px` }}
                  className={`shrink-0 h-full border-r border-[#DDE2EA] p-2.5 flex flex-col justify-between relative ${
                    isActive ? 'border-l-[3px] border-l-[#2563EB]' : ''
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2 min-w-0">
                      <input
                        type="checkbox"
                        aria-label={`选择 ${row.audioName}`}
                        checked={isChecked}
                        onClick={(e) => e.stopPropagation()}
                        onChange={() => onToggleRowSelect(row.id)}
                        className="mt-0.5 w-3.5 h-3.5 accent-[#2563EB] rounded cursor-pointer shrink-0"
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <FileAudio className="w-3.5 h-3.5 text-[#2563EB] shrink-0" />
                          <span
                            title={row.audioPath ?? row.audioName}
                            className="text-[12px] font-semibold text-[#1C2026] truncate"
                          >
                            {row.audioName}
                          </span>
                        </div>
                        <div className="mt-0.5 flex items-center gap-2 text-[11px] font-mono-tabular text-[#5E6877]">
                          <span>#{idx + 1}</span>
                          <span>·</span>
                          <span>{formatDurationClock(row.durationMs)}</span>
                        </div>
                      </div>
                    </div>

                    {/* Status / QA Badge */}
                    <div className="flex items-center gap-1 shrink-0">
                      {row.status === 'done' && qaCount > 0 ? (
                        <span className="px-1.5 py-0.5 rounded-[4px] bg-[#FEF3C7] border border-[#FDE68A] text-[#B45309] text-[10px] font-semibold inline-flex items-center gap-1">
                          <AlertTriangle className="w-3 h-3" />
                          {qaCount} 疑点
                        </span>
                      ) : row.status === 'done' ? (
                        <span className="px-1.5 py-0.5 rounded-[4px] bg-[#DCFCE7] border border-[#BBF7D0] text-[#15803D] text-[10px] font-semibold inline-flex items-center gap-1">
                          <CheckCircle2 className="w-3 h-3" />
                          已完成
                        </span>
                      ) : row.status === 'processing' ? (
                        <span className="px-1.5 py-0.5 rounded-[4px] bg-[#DCEEFF] border border-[#BFDBFE] text-[#1D4ED8] text-[10px] font-semibold font-mono-tabular">
                          对齐中 {Math.round(row.progress)}%
                        </span>
                      ) : row.status === 'error' ? (
                        <span
                          title={row.error ?? '对齐失败'}
                          className="px-1.5 py-0.5 rounded-[4px] bg-[#FEE2E2] border border-[#FECACA] text-[#B91C1C] text-[10px] font-semibold"
                        >
                          失败
                        </span>
                      ) : row.status === 'ready' ? (
                        <span className="px-1.5 py-0.5 rounded-[4px] bg-[#EFF6FF] border border-[#BFDBFE] text-[#2563EB] text-[10px] font-medium">
                          就绪
                        </span>
                      ) : (
                        <span className="px-1.5 py-0.5 rounded-[4px] bg-[#EEF1F5] border border-[#DDE2EA] text-[#5E6877] text-[10px] font-medium">
                          待配对
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Middle Error or Lock Notice */}
                  <div className="flex items-center justify-between gap-2 my-1">
                    {row.error ? (
                      <span
                        title={row.error}
                        className="text-[11px] text-[#DC2626] truncate"
                      >
                        {row.error}
                      </span>
                    ) : (
                      <span className="text-[11px] text-[#5E6877] font-mono-tabular truncate">
                        {row.cues.length > 0
                          ? `${row.cues.length} 条字幕`
                          : `${row.scriptLines.length} 行待对齐`}
                      </span>
                    )}

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleRowLock(row.id);
                      }}
                      title={
                        row.locked
                          ? '已手调锁定（批量重跑将跳过）；点击解锁'
                          : '点击锁定防重跑覆盖'
                      }
                      className={`px-1.5 py-0.5 rounded-[4px] border text-[10px] font-medium inline-flex items-center gap-1 shrink-0 cursor-pointer transition-colors ${
                        row.locked
                          ? 'bg-[#DCFCE7] border-[#BBF7D0] text-[#15803D]'
                          : 'bg-[#F5F7FA] border-[#DDE2EA] text-[#5E6877] hover:bg-[#EEF1F5]'
                      }`}
                    >
                      {row.locked ? (
                        <>
                          <Lock className="w-2.5 h-2.5" />
                          <span>已手调锁定</span>
                        </>
                      ) : (
                        <>
                          <LockOpen className="w-2.5 h-2.5" />
                          <span>未锁定</span>
                        </>
                      )}
                    </button>
                  </div>

                  {/* Bottom Action Strip */}
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="flex items-center justify-between gap-1"
                  >
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onTogglePlay(row.id)}
                        disabled={!row.audioPath}
                        title="播放 / 暂停"
                        className="w-6 h-6 rounded-[5px] bg-[#2563EB] hover:bg-[#1D4ED8] disabled:bg-[#CBD5E1] text-white inline-flex items-center justify-center cursor-pointer"
                      >
                        {isActive && isPlaying ? (
                          <Pause className="w-3 h-3" />
                        ) : (
                          <Play className="w-3 h-3 ml-0.5" />
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => onAlignRow(row.id)}
                        disabled={
                          !row.audioPath ||
                          row.scriptLines.length === 0 ||
                          row.status === 'processing'
                        }
                        title="单独对齐此行"
                        className="w-6 h-6 rounded-[5px] bg-[#FFFFFF] border border-[#DDE2EA] hover:bg-[#EEF1F5] disabled:opacity-40 text-[#1C2026] inline-flex items-center justify-center cursor-pointer"
                      >
                        <RefreshCw
                          className={`w-3 h-3 ${
                            row.status === 'processing' ? 'animate-spin' : ''
                          }`}
                        />
                      </button>

                      <button
                        type="button"
                        onClick={() => onMoveRow(row.id, 'up')}
                        disabled={idx === 0}
                        title="上移一行"
                        className="w-6 h-6 rounded-[5px] bg-[#FFFFFF] border border-[#DDE2EA] hover:bg-[#EEF1F5] disabled:opacity-40 text-[#5E6877] inline-flex items-center justify-center cursor-pointer"
                      >
                        <ArrowUp className="w-3 h-3" />
                      </button>

                      <button
                        type="button"
                        onClick={() => onMoveRow(row.id, 'down')}
                        disabled={idx === rows.length - 1}
                        title="下移一行"
                        className="w-6 h-6 rounded-[5px] bg-[#FFFFFF] border border-[#DDE2EA] hover:bg-[#EEF1F5] disabled:opacity-40 text-[#5E6877] inline-flex items-center justify-center cursor-pointer"
                      >
                        <ArrowDown className="w-3 h-3" />
                      </button>

                      <button
                        type="button"
                        onClick={() => onRemoveRow(row.id)}
                        title="移除此行"
                        className="w-6 h-6 rounded-[5px] bg-[#FFFFFF] border border-[#DDE2EA] hover:bg-[#FEE2E2] hover:text-[#DC2626] text-[#5E6877] inline-flex items-center justify-center cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => onExportRowSrt(row.id)}
                      disabled={row.cues.length === 0}
                      className="h-6 px-2 rounded-[5px] bg-[#FFFFFF] border border-[#DDE2EA] hover:bg-[#EEF1F5] disabled:opacity-40 text-[#1C2026] text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Download className="w-3 h-3 text-[#2563EB]" />
                      <span>导出 SRT</span>
                    </button>
                  </div>
                </div>

                {/* Column 2: Script Editor & Google Sheets Paste Cell */}
                <div
                  style={{ width: `${scriptColPx}px` }}
                  className="shrink-0 h-full border-r border-[#DDE2EA] p-2.5 flex flex-col gap-1.5 bg-[#FFFFFF]"
                >
                  <div className="flex items-center justify-between gap-2 shrink-0">
                    <div className="flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#2563EB]" />
                      <span className="text-[11px] font-medium text-[#5E6877]">
                        缅文段落
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="px-1.5 py-0.5 rounded bg-[#EEF1F5] border border-[#DDE2EA] font-mono-tabular text-[10px] font-medium text-[#1C2026]">
                        {row.scriptLines.length} 行 · {charCount} 字符
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenRowCleaner(row.id);
                        }}
                        className="px-1.5 py-0.5 rounded bg-[#FFFFFF] border border-[#DDE2EA] hover:bg-[#EEF1F5] text-[#2563EB] text-[10px] font-medium inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Scissors className="w-2.5 h-2.5" />
                        <span>重分行</span>
                      </button>
                    </div>
                  </div>

                  <textarea
                    data-testid={`script-cell-${idx}`}
                    value={row.rawScript}
                    onFocus={() => setFocusedRowIndex(idx)}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => onUpdateRowScript(row.id, e.target.value)}
                    onPaste={(e) => handleScriptCellPaste(idx, row.id, e)}
                    placeholder="在此输入或从 Google 表格整列粘贴缅文文案..."
                    spellCheck={false}
                    className="flex-1 min-h-0 w-full resize-none rounded-[5px] border border-[#DDE2EA] focus:border-[#2563EB] focus:ring-1 focus:ring-[#2563EB] bg-[#F5F7FA]/45 px-2.5 py-1.5 font-myanmar text-[12.5px] text-[#1C2026] outline-none"
                  />
                </div>

                {/* Column 3: Dark Acoustic Waveform Lane */}
                <div className="flex-1 min-w-[320px] h-full overflow-hidden">
                  <WaveformLane
                    row={row}
                    rowIndex={idx}
                    isActiveRow={isActive}
                    isPlaying={isPlaying}
                    playheadMs={playheadMs}
                    selectedCueId={selectedCueId}
                    loopCue={loopCue}
                    playbackRate={playbackRate}
                    minGapMs={minGapMs}
                    waveform={waveforms[row.id]}
                    onTogglePlay={onTogglePlay}
                    onToggleLoopCue={onToggleLoopCue}
                    onChangePlaybackRate={onChangePlaybackRate}
                    onSelectCue={onSelectCue}
                    onSeekMs={onSeekMs}
                    onUpdateCues={onUpdateCues}
                  />
                </div>

                {/* Per-Row Bottom Drag Handle to Resize Row Height (84px..280px) */}
                <div
                  onMouseDown={(e) => startRowResize(row.id, e)}
                  title="上下拖拽调整当前行高度 (84px ~ 280px)"
                  className="absolute left-0 right-0 bottom-0 h-[5px] cursor-ns-resize hover:bg-[#2563EB]/35 z-20 flex items-center justify-center group"
                >
                  <div className="w-10 h-[2px] rounded-full bg-[#CBD5E1] opacity-0 group-hover:opacity-100 transition-opacity" />
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
