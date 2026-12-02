import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { Pause, Play, Repeat, ZoomIn, ZoomOut } from 'lucide-react';
import { clampCueMove, clampCueResize } from '../../shared/natural-sort';
import type {
  BatchRow,
  SubtitleCue,
  WaveformPeaksPayload,
} from '../../shared/types';
import { formatDurationClock, formatShortSeconds } from '../lib/cue-utils';

interface WaveformLaneProps {
  row: BatchRow;
  rowIndex: number;
  isActiveRow: boolean;
  isPlaying: boolean;
  playheadMs: number;
  selectedCueId: string | null;
  loopCue: boolean;
  playbackRate: 0.75 | 1.0 | 1.25;
  minGapMs: number;
  waveform?: WaveformPeaksPayload;
  onTogglePlay: (rowId: string) => void;
  onToggleLoopCue: () => void;
  onChangePlaybackRate: (rate: 0.75 | 1.0 | 1.25) => void;
  onSelectCue: (rowId: string, cueId: string) => void;
  onSeekMs: (rowId: string, ms: number) => void;
  onUpdateCues: (
    rowId: string,
    cues: SubtitleCue[],
    options?: { recordUndo?: boolean; prevSnapshot?: SubtitleCue[] },
  ) => void;
}

type DragMode =
  | {
      kind: 'none';
    }
  | {
      kind: 'move' | 'start' | 'end';
      cueIndex: number;
      startClientX: number;
      initialCueStartMs: number;
      initialCueEndMs: number;
      initialCues: SubtitleCue[];
      latestCues: SubtitleCue[];
      moved: boolean;
    };

const ZOOM_PRESETS = [50, 75, 100, 150, 200, 300, 400] as const;
const BASE_VISIBLE_WINDOW_MS = 12_000; // 12s visible at 100% zoom
const RULER_HEIGHT_PX = 20;

function formatRulerTime(ms: number): string {
  const safe = Math.max(0, Math.round(ms));
  const mins = Math.floor(safe / 60_000);
  const secs = Math.floor((safe % 60_000) / 1000);
  const millis = safe % 1000;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(millis).padStart(3, '0')}`;
}

export function WaveformLane({
  row,
  rowIndex,
  isActiveRow,
  isPlaying,
  playheadMs,
  selectedCueId,
  loopCue,
  playbackRate,
  minGapMs,
  waveform,
  onTogglePlay,
  onToggleLoopCue,
  onChangePlaybackRate,
  onSelectCue,
  onSeekMs,
  onUpdateCues,
}: WaveformLaneProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [canvasSize, setCanvasSize] = useState({ width: 520, height: 112 });
  const [zoomPct, setZoomPct] = useState<number>(100);
  const [viewStartMs, setViewStartMs] = useState<number>(0);
  const [hoverCursor, setHoverCursor] = useState<
    'default' | 'ew-resize' | 'grab' | 'grabbing'
  >('default');

  const dragRef = useRef<DragMode>({ kind: 'none' });

  const totalDurationMs = useMemo(() => {
    const lastCueEnd =
      row.cues.length > 0 ? (row.cues[row.cues.length - 1]?.endMs ?? 0) : 0;
    const raw = Math.max(
      row.durationMs ?? 0,
      waveform?.durationMs ?? 0,
      lastCueEnd + 1000,
      10_000,
    );
    return raw;
  }, [row.durationMs, row.cues, waveform?.durationMs]);

  const visibleWindowMs = useMemo(() => {
    const scaled = Math.round((BASE_VISIBLE_WINDOW_MS * 100) / zoomPct);
    return Math.min(Math.max(2000, scaled), Math.max(totalDurationMs, 2000));
  }, [zoomPct, totalDurationMs]);

  const maxViewStartMs = Math.max(0, totalDurationMs - visibleWindowMs);

  const clampedViewStartMs = Math.min(Math.max(0, viewStartMs), maxViewStartMs);

  const viewStartRef = useRef(clampedViewStartMs);
  viewStartRef.current = clampedViewStartMs;
  const visibleWindowRef = useRef(visibleWindowMs);
  visibleWindowRef.current = visibleWindowMs;
  const maxViewStartRef = useRef(maxViewStartMs);
  maxViewStartRef.current = maxViewStartMs;
  const lastFollowedCueIdRef = useRef<string | null>(null);
  const lastPlayheadRef = useRef<number>(playheadMs);

  // Follow newly selected cue ONLY when selection changes (never fight manual Shift+Wheel panning)
  useEffect(() => {
    if (!isActiveRow) {
      lastFollowedCueIdRef.current = null;
      return;
    }
    if (isPlaying || dragRef.current.kind !== 'none') return;
    if (!selectedCueId || selectedCueId === lastFollowedCueIdRef.current) return;

    lastFollowedCueIdRef.current = selectedCueId;
    const cue = row.cues.find((c) => c.id === selectedCueId);
    if (!cue) return;

    const curStart = viewStartRef.current;
    const visMs = visibleWindowRef.current;
    const maxStart = maxViewStartRef.current;

    if (cue.startMs < curStart) {
      setViewStartMs(Math.max(0, cue.startMs - visMs * 0.15));
    } else if (cue.startMs > curStart + visMs * 0.9) {
      setViewStartMs(Math.min(maxStart, cue.startMs - visMs * 0.25));
    }
  }, [isActiveRow, selectedCueId, isPlaying, row.cues]);

  // Auto-page timeline during playback or seek without fighting manual horizontal scroll
  useEffect(() => {
    const prevPlayhead = lastPlayheadRef.current;
    lastPlayheadRef.current = playheadMs;

    if (!isActiveRow || dragRef.current.kind !== 'none') return;
    if (!isPlaying) return;

    const curStart = viewStartRef.current;
    const visMs = visibleWindowRef.current;
    const maxStart = maxViewStartRef.current;
    const wasInView = prevPlayhead >= curStart && prevPlayhead <= curStart + visMs;
    const jumped = Math.abs(playheadMs - prevPlayhead) > 350;

    if (playheadMs < curStart && (jumped || !wasInView)) {
      setViewStartMs(Math.max(0, playheadMs - visMs * 0.15));
    } else if (playheadMs > curStart + visMs * 0.92 && (wasInView || jumped)) {
      setViewStartMs(Math.min(maxStart, playheadMs - visMs * 0.2));
    }
  }, [isActiveRow, isPlaying, playheadMs]);

  // Observe canvas container size
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setCanvasSize({
          width: Math.floor(rect.width),
          height: Math.floor(rect.height),
        });
      }
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const msToX = useCallback(
    (ms: number) => {
      return ((ms - clampedViewStartMs) / visibleWindowMs) * canvasSize.width;
    },
    [clampedViewStartMs, visibleWindowMs, canvasSize.width],
  );

  const xToMs = useCallback(
    (x: number) => {
      return clampedViewStartMs + (x / canvasSize.width) * visibleWindowMs;
    },
    [clampedViewStartMs, visibleWindowMs, canvasSize.width],
  );

  // Draw HiDPI Waveform Canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const width = canvasSize.width;
    const height = canvasSize.height;

    if (
      canvas.width !== Math.floor(width * dpr) ||
      canvas.height !== Math.floor(height * dpr)
    ) {
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
    }

    ctx.save();
    ctx.scale(dpr, dpr);

    // 1. Background (#14181F)
    ctx.fillStyle = '#14181F';
    ctx.fillRect(0, 0, width, height);

    // 2. Top Ruler & Vertical Gridlines (#232936)
    ctx.fillStyle = '#1A1F29';
    ctx.fillRect(0, 0, width, RULER_HEIGHT_PX);
    ctx.strokeStyle = '#232936';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, RULER_HEIGHT_PX + 0.5);
    ctx.lineTo(width, RULER_HEIGHT_PX + 0.5);
    ctx.stroke();

    const majorStepMs =
      visibleWindowMs > 20_000 ? 5000 : visibleWindowMs > 8000 ? 2000 : 1000;
    const minorStepMs = majorStepMs / 4;
    const viewEndMs = clampedViewStartMs + visibleWindowMs;
    const firstTick =
      Math.floor(clampedViewStartMs / minorStepMs) * minorStepMs;

    ctx.font = '10px "JetBrains Mono", monospace';
    ctx.textBaseline = 'middle';

    for (let t = firstTick; t <= viewEndMs; t += minorStepMs) {
      if (t < 0) continue;
      const x = Math.round(msToX(t)) + 0.5;
      const isMajor = Math.abs(t % majorStepMs) < 1;
      ctx.strokeStyle = isMajor ? '#283040' : '#1D232E';
      ctx.beginPath();
      ctx.moveTo(x, isMajor ? 0 : RULER_HEIGHT_PX - 5);
      ctx.lineTo(x, height);
      ctx.stroke();

      if (isMajor) {
        ctx.fillStyle = '#94A3B8';
        ctx.fillText(formatRulerTime(t), x + 4, RULER_HEIGHT_PX / 2);
      }
    }

    const laneTop = RULER_HEIGHT_PX + 2;
    const laneHeight = Math.max(24, height - laneTop - 4);
    const centerY = laneTop + laneHeight / 2;

    // Center baseline
    ctx.strokeStyle = '#1E2532';
    ctx.beginPath();
    ctx.moveTo(0, Math.round(centerY) + 0.5);
    ctx.lineTo(width, Math.round(centerY) + 0.5);
    ctx.stroke();

    // 3. VAD Speech Islands Strip
    if (waveform?.vadIslands && waveform.vadIslands.length > 0) {
      ctx.fillStyle = 'rgba(34, 197, 94, 0.14)';
      for (const island of waveform.vadIslands) {
        if (island.endMs < clampedViewStartMs || island.startMs > viewEndMs) {
          continue;
        }
        const x1 = Math.max(0, msToX(island.startMs));
        const x2 = Math.min(width, msToX(island.endMs));
        if (x2 > x1) {
          ctx.fillRect(x1, laneTop, x2 - x1, 5);
        }
      }
    }

    // 4. Waveform Amplitude Peaks (#84CC16)
    if (waveform && waveform.peaks.length > 0) {
      const peaks = waveform.peaks;
      const pps = waveform.peaksPerSecond;
      const maxBarHalfH = laneHeight * 0.42;
      const stepPx = Math.max(1.5, width / 260);

      for (let px = 0; px < width; px += stepPx) {
        const tMs = xToMs(px);
        const tEndMs = xToMs(px + stepPx);
        const iStart = Math.max(0, Math.floor((tMs / 1000) * pps));
        const iEnd = Math.min(
          peaks.length - 1,
          Math.ceil((tEndMs / 1000) * pps),
        );
        let peakVal = 0;
        for (let idx = iStart; idx <= iEnd; idx++) {
          const val = peaks[idx] ?? 0;
          if (val > peakVal) peakVal = val;
        }
        const barH = Math.max(2, peakVal * maxBarHalfH);
        const insideSelectedCue = row.cues.some(
          (c) =>
            c.id === selectedCueId &&
            isActiveRow &&
            tMs >= c.startMs &&
            tMs <= c.endMs,
        );
        ctx.fillStyle = insideSelectedCue
          ? 'rgba(239, 68, 68, 0.85)'
          : 'rgba(132, 204, 22, 0.85)';
        ctx.fillRect(px, centerY - barH, Math.max(1, stepPx - 0.8), barH * 2);
      }
    } else if (row.audioPath) {
      // Subtle ambient placeholder bars while peaks load
      ctx.fillStyle = 'rgba(132, 204, 22, 0.22)';
      for (let px = 8; px < width - 8; px += 6) {
        const wave = Math.sin(px * 0.08 + rowIndex) * 0.5 + 0.5;
        const h = 4 + wave * 12;
        ctx.fillRect(px, centerY - h, 2, h * 2);
      }
    }

    // 5. Subtitle Cue Overlay Blocks
    const activeRowPlayheadCueId = isActiveRow
      ? row.cues.find(
          (c) => playheadMs >= c.startMs && playheadMs <= c.endMs,
        )?.id
      : undefined;

    for (const cue of row.cues) {
      if (cue.endMs < clampedViewStartMs || cue.startMs > viewEndMs) {
        continue;
      }

      const x1 = msToX(cue.startMs);
      const x2 = msToX(cue.endMs);
      const blockW = Math.max(4, x2 - x1);
      const isSelected =
        isActiveRow &&
        (cue.id === selectedCueId || cue.id === activeRowPlayheadCueId);
      const hasQaWarn = Boolean(cue.qa && cue.qa.severity !== 'ok');

      // Block background tint
      if (isSelected) {
        ctx.fillStyle = 'rgba(239, 68, 68, 0.22)';
      } else if (hasQaWarn) {
        ctx.fillStyle = 'rgba(245, 158, 11, 0.16)';
      } else {
        ctx.fillStyle = 'rgba(37, 99, 235, 0.13)';
      }
      ctx.fillRect(x1, laneTop, blockW, laneHeight);

      // Top/bottom subtle border
      ctx.strokeStyle = isSelected
        ? 'rgba(239, 68, 68, 0.8)'
        : hasQaWarn
          ? 'rgba(245, 158, 11, 0.7)'
          : 'rgba(148, 163, 184, 0.28)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x1 + 0.5, laneTop + 0.5, Math.max(1, blockW - 1), laneHeight - 1);

      // Left Start Handle: solid emerald (#22C55E)
      ctx.strokeStyle = '#22C55E';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(x1 + 1, laneTop);
      ctx.lineTo(x1 + 1, laneTop + laneHeight);
      ctx.stroke();

      // Right End Handle: dashed crimson (#EF4444)
      ctx.save();
      ctx.strokeStyle = '#EF4444';
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(x2 - 1, laneTop);
      ctx.lineTo(x2 - 1, laneTop + laneHeight);
      ctx.stroke();
      ctx.restore();

      // Text & Index inside block if wide enough
      if (blockW >= 42) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(x1 + 4, laneTop + 2, blockW - 8, laneHeight - 4);
        ctx.clip();

        // Top badge: #idx + duration
        const durText = `${formatShortSeconds(cue.endMs - cue.startMs)}`;
        ctx.font = '600 10px "JetBrains Mono", monospace';
        ctx.fillStyle = isSelected
          ? '#FCA5A5'
          : hasQaWarn
            ? '#FCD34D'
            : '#CBD5E1';
        ctx.textBaseline = 'top';
        const headerLabel = hasQaWarn
          ? `#${cue.index} ! ${durText}`
          : `#${cue.index} ${durText}`;
        ctx.fillText(headerLabel, x1 + 6, laneTop + 5);

        if (row.locked && blockW >= 95 && isSelected) {
          ctx.fillStyle = '#86EFAC';
          ctx.font = '500 9px "Geist", sans-serif';
          ctx.fillText('● 锁定中', x1 + 6, laneTop + 18);
        }

        // Bottom Burmese cue text
        ctx.font = '12px "Noto Sans Myanmar", sans-serif';
        ctx.fillStyle = isSelected ? '#FFFFFF' : '#E2E8F0';
        ctx.textBaseline = 'bottom';
        ctx.fillText(cue.text, x1 + 6, laneTop + laneHeight - 5);

        ctx.restore();
      }
    }

    // 6. Active Playhead Needle
    if (isActiveRow && playheadMs >= clampedViewStartMs && playheadMs <= viewEndMs) {
      const px = msToX(playheadMs);
      ctx.strokeStyle = '#FACC15';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(px, 0);
      ctx.lineTo(px, height);
      ctx.stroke();

      ctx.fillStyle = '#FACC15';
      ctx.beginPath();
      ctx.moveTo(px - 5, 0);
      ctx.lineTo(px + 5, 0);
      ctx.lineTo(px, 7);
      ctx.closePath();
      ctx.fill();
    }

    ctx.restore();
  }, [
    canvasSize,
    clampedViewStartMs,
    visibleWindowMs,
    msToX,
    xToMs,
    waveform,
    row.cues,
    row.audioPath,
    row.locked,
    rowIndex,
    selectedCueId,
    isActiveRow,
    playheadMs,
  ]);

  const hitTestCue = useCallback(
    (localX: number, localY: number) => {
      if (localY < RULER_HEIGHT_PX) return null;
      const EDGE_TOLERANCE_PX = 7;
      for (let i = 0; i < row.cues.length; i++) {
        const cue = row.cues[i];
        if (!cue) continue;
        const x1 = msToX(cue.startMs);
        const x2 = msToX(cue.endMs);
        if (Math.abs(localX - x1) <= EDGE_TOLERANCE_PX) {
          return { cueIndex: i, kind: 'start' as const, cue };
        }
        if (Math.abs(localX - x2) <= EDGE_TOLERANCE_PX) {
          return { cueIndex: i, kind: 'end' as const, cue };
        }
        if (localX > x1 && localX < x2) {
          return { cueIndex: i, kind: 'move' as const, cue };
        }
      }
      return null;
    },
    [row.cues, msToX],
  );

  const handleMouseDown = (e: ReactMouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const localX = e.clientX - rect.left;
    const localY = e.clientY - rect.top;

    const hit = hitTestCue(localX, localY);
    if (!hit) {
      const targetMs = Math.max(0, Math.round(xToMs(localX)));
      onSeekMs(row.id, targetMs);
      return;
    }

    onSelectCue(row.id, hit.cue.id);
    dragRef.current = {
      kind: hit.kind,
      cueIndex: hit.cueIndex,
      startClientX: e.clientX,
      initialCueStartMs: hit.cue.startMs,
      initialCueEndMs: hit.cue.endMs,
      initialCues: row.cues,
      latestCues: row.cues,
      moved: false,
    };
    setHoverCursor(hit.kind === 'move' ? 'grabbing' : 'ew-resize');
  };

  useEffect(() => {
    const handleWindowMouseMove = (e: globalThis.MouseEvent) => {
      const drag = dragRef.current;
      if (drag.kind === 'none') return;

      const deltaPx = e.clientX - drag.startClientX;
      if (Math.abs(deltaPx) >= 2) {
        drag.moved = true;
      }
      if (!drag.moved) return;

      const deltaMs = (deltaPx / Math.max(1, canvasSize.width)) * visibleWindowMs;
      let nextCues: SubtitleCue[];

      if (drag.kind === 'move') {
        nextCues = clampCueMove(
          drag.initialCues,
          drag.cueIndex,
          drag.initialCueStartMs + deltaMs,
          {
            minGapMs,
            maxDurationMs: totalDurationMs,
          },
        );
      } else if (drag.kind === 'start') {
        nextCues = clampCueResize(
          drag.initialCues,
          drag.cueIndex,
          'start',
          drag.initialCueStartMs + deltaMs,
          {
            minDurationMs: 100,
            minGapMs,
            maxDurationMs: totalDurationMs,
            shiftLinked: e.shiftKey,
          },
        );
      } else {
        nextCues = clampCueResize(
          drag.initialCues,
          drag.cueIndex,
          'end',
          drag.initialCueEndMs + deltaMs,
          {
            minDurationMs: 100,
            minGapMs,
            maxDurationMs: totalDurationMs,
            shiftLinked: e.shiftKey,
          },
        );
      }

      drag.latestCues = nextCues;
      onUpdateCues(row.id, nextCues, { recordUndo: false });
    };

    const handleWindowMouseUp = () => {
      const drag = dragRef.current;
      if (drag.kind === 'none') return;
      if (drag.moved) {
        onUpdateCues(row.id, drag.latestCues, {
          recordUndo: true,
          prevSnapshot: drag.initialCues,
        });
      }
      dragRef.current = { kind: 'none' };
      setHoverCursor('default');
    };

    window.addEventListener('mousemove', handleWindowMouseMove);
    window.addEventListener('mouseup', handleWindowMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleWindowMouseMove);
      window.removeEventListener('mouseup', handleWindowMouseUp);
    };
  }, [
    canvasSize.width,
    visibleWindowMs,
    minGapMs,
    totalDurationMs,
    onUpdateCues,
    row.id,
  ]);

  const handleMouseMoveCanvas = (e: ReactMouseEvent<HTMLCanvasElement>) => {
    if (dragRef.current.kind !== 'none') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const hit = hitTestCue(e.clientX - rect.left, e.clientY - rect.top);
    if (!hit) {
      setHoverCursor('default');
    } else if (hit.kind === 'move') {
      setHoverCursor('grab');
    } else {
      setHoverCursor('ew-resize');
    }
  };

  const handleWheelNative = useCallback(
    (e: globalThis.WheelEvent) => {
      if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        e.preventDefault();
        const rawDelta =
          Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        const panMs = (rawDelta / Math.max(1, canvasSize.width)) * visibleWindowMs * 1.4;
        setViewStartMs((prev) => {
          const base = Math.min(maxViewStartRef.current, Math.max(0, prev));
          return Math.min(maxViewStartRef.current, Math.max(0, base + panMs));
        });
        return;
      }

      e.preventDefault();
      const canvas = canvasRef.current;
      const rect = canvas?.getBoundingClientRect();
      const anchorRatio =
        rect && rect.width > 0
          ? Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width))
          : 0.5;
      const anchorMs = clampedViewStartMs + anchorRatio * visibleWindowMs;

      const factor = e.deltaY < 0 ? 1.18 : 0.85;
      const nextZoom = Math.round(Math.min(400, Math.max(50, zoomPct * factor)));
      const nextVisible = Math.min(
        Math.max(2000, Math.round((BASE_VISIBLE_WINDOW_MS * 100) / nextZoom)),
        Math.max(totalDurationMs, 2000),
      );
      const nextMaxStart = Math.max(0, totalDurationMs - nextVisible);
      setZoomPct(nextZoom);
      setViewStartMs(
        Math.min(nextMaxStart, Math.max(0, anchorMs - anchorRatio * nextVisible)),
      );
    },
    [
      canvasSize.width,
      clampedViewStartMs,
      totalDurationMs,
      visibleWindowMs,
      zoomPct,
    ],
  );

  const handleWheelRef = useRef(handleWheelNative);
  handleWheelRef.current = handleWheelNative;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const listener = (e: globalThis.WheelEvent) => {
      handleWheelRef.current(e);
    };
    canvas.addEventListener('wheel', listener, { passive: false });
    return () => {
      canvas.removeEventListener('wheel', listener);
    };
  }, []);

  const stepZoom = (dir: 1 | -1) => {
    setZoomPct((prev) => {
      if (dir > 0) {
        return ZOOM_PRESETS.find((p) => p > prev) ?? 400;
      }
      return [...ZOOM_PRESETS].reverse().find((p) => p < prev) ?? 50;
    });
  };

  const nextRate = () => {
    const order: Array<0.75 | 1.0 | 1.25> = [0.75, 1.0, 1.25];
    const idx = order.indexOf(playbackRate);
    const next = order[(idx + 1) % order.length] ?? 1.0;
    onChangePlaybackRate(next);
  };

  return (
    <div className="h-full w-full bg-[#14181F] flex flex-col relative select-none overflow-hidden">
      {/* Main Waveform Canvas Area */}
      <div ref={containerRef} className="flex-1 min-h-0 relative">
        <canvas
          ref={canvasRef}
          data-testid={`waveform-canvas-${rowIndex}`}
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMoveCanvas}
          onMouseLeave={() => {
            if (dragRef.current.kind === 'none') setHoverCursor('default');
          }}
          style={{ cursor: hoverCursor }}
          className="w-full h-full block"
        />

        {/* Processing Overlay */}
        {row.status === 'processing' && (
          <div className="absolute inset-0 bg-[#14181F]/85 flex flex-col items-center justify-center px-6 gap-2 pointer-events-none">
            <div className="w-full max-w-md flex items-center justify-between text-[12px] text-[#E2E8F0]">
              <span className="font-medium">
                {row.stage ? `阶段: ${row.stage}` : '离线声学对齐运行中...'}
              </span>
              <span className="font-mono-tabular text-[#60A5FA]">
                {Math.round(row.progress)}%
              </span>
            </div>
            <div className="w-full max-w-md h-1.5 rounded-full bg-[#232936] overflow-hidden">
              <div
                className="h-full bg-[#2563EB] transition-all duration-150"
                style={{ width: `${Math.min(100, Math.max(4, row.progress))}%` }}
              />
            </div>
          </div>
        )}

        {/* Empty / Script-only Overlay */}
        {!row.audioPath && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <span className="px-3 py-1 rounded bg-[#1A1F29] border border-[#2D3646] text-[11px] text-[#94A3B8]">
              等待关联音视频文件后生成离线波形
            </span>
          </div>
        )}
      </div>

      {/* Bottom Compact Control Strip */}
      <div className="h-7 shrink-0 bg-[#0F131A] border-t border-[#232936] px-2.5 flex items-center justify-between gap-2 text-[11px] text-[#94A3B8]">
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => onTogglePlay(row.id)}
            disabled={!row.audioPath}
            title="播放 / 暂停 (Space)"
            className="w-5 h-5 rounded bg-[#1E2532] hover:bg-[#2563EB] hover:text-white disabled:opacity-40 text-[#E2E8F0] inline-flex items-center justify-center transition-colors cursor-pointer"
          >
            {isActiveRow && isPlaying ? (
              <Pause className="w-3 h-3" />
            ) : (
              <Play className="w-3 h-3 ml-0.5" />
            )}
          </button>

          <button
            type="button"
            onClick={onToggleLoopCue}
            title="循环试听当前选中句"
            className={`h-5 px-1.5 rounded inline-flex items-center gap-1 text-[10px] transition-colors cursor-pointer ${
              loopCue
                ? 'bg-[#2563EB]/25 text-[#93C5FD] border border-[#2563EB]/60'
                : 'bg-[#1A1F29] hover:bg-[#232936] text-[#94A3B8]'
            }`}
          >
            <Repeat className="w-2.5 h-2.5" />
            <span className="hidden xl:inline">循环</span>
          </button>

          <button
            type="button"
            onClick={nextRate}
            title="切换倍速"
            className="h-5 px-1.5 rounded bg-[#1A1F29] hover:bg-[#232936] text-[#CBD5E1] font-mono-tabular text-[10px] cursor-pointer"
          >
            {playbackRate.toFixed(2).replace(/\.00$/, '.0')}x
          </button>

          <span className="h-3.5 w-px bg-[#232936] mx-0.5" />

          <span className="font-mono-tabular text-[10px] text-[#CBD5E1]">
            光标: {formatDurationClock(isActiveRow ? playheadMs : 0)}
          </span>
        </div>

        {/* Horizontal Timeline Scroll Track */}
        <div className="flex-1 max-w-[200px] min-w-[60px] flex items-center">
          <input
            type="range"
            aria-label="时间轴滚动条"
            min={0}
            max={Math.max(1, maxViewStartMs)}
            value={clampedViewStartMs}
            disabled={maxViewStartMs <= 0}
            onChange={(e) => setViewStartMs(Number(e.target.value))}
            className="w-full h-1 accent-[#2563EB] bg-[#232936] rounded cursor-pointer disabled:opacity-40"
          />
        </div>

        {/* Zoom Controls */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => stepZoom(-1)}
            title="缩小时间轴"
            className="w-5 h-5 rounded bg-[#1A1F29] hover:bg-[#232936] text-[#CBD5E1] inline-flex items-center justify-center cursor-pointer"
          >
            <ZoomOut className="w-3 h-3" />
          </button>

          <select
            aria-label="波形缩放比例"
            value={
              ZOOM_PRESETS.includes(zoomPct as (typeof ZOOM_PRESETS)[number])
                ? String(zoomPct)
                : 'custom'
            }
            onChange={(e) => {
              const val = Number(e.target.value);
              if (Number.isFinite(val)) setZoomPct(val);
            }}
            className="h-5 px-1 rounded bg-[#1A1F29] border border-[#232936] text-[#E2E8F0] font-mono-tabular text-[10px] outline-none cursor-pointer"
          >
            {ZOOM_PRESETS.map((p) => (
              <option key={p} value={String(p)}>
                {p}%
              </option>
            ))}
            {!ZOOM_PRESETS.includes(zoomPct as (typeof ZOOM_PRESETS)[number]) && (
              <option value="custom">{zoomPct}%</option>
            )}
          </select>

          <button
            type="button"
            onClick={() => stepZoom(1)}
            title="放大时间轴"
            className="w-5 h-5 rounded bg-[#1A1F29] hover:bg-[#232936] text-[#CBD5E1] inline-flex items-center justify-center cursor-pointer"
          >
            <ZoomIn className="w-3 h-3" />
          </button>
        </div>
      </div>
    </div>
  );
}
