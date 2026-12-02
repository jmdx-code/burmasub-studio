import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_APP_SETTINGS,
  type AppSettings,
  type BatchProgressEvent,
  type BatchRow,
  type ModelStatus,
  type SubtitleCue,
  type WaveformPeaksPayload,
} from '../../shared/types';
import { hasBurmeseScript } from '../../shared/burmese-text';
import {
  parseGoogleSheetsClipboard,
  type ClipboardInput,
} from '../../shared/clipboard-parser';
import { sortByNaturalFilename } from '../../shared/natural-sort';
import {
  createDefaultModelStatus,
  getBridge,
  getDroppedFilePath,
  loadFallbackSettings,
  saveFallbackSettings,
  triggerBrowserSrtDownload,
} from '../lib/bridge';
import {
  extractBaseFilename,
  isSupportedMediaFilename,
  recomputeRowCuesQa,
} from '../lib/cue-utils';

export type ActiveModalState =
  | { type: 'none' }
  | { type: 'cleaner'; rowId: string | null }
  | {
      type: 'settings';
      tab: 'alignment' | 'dictionary' | 'models' | 'export';
    };

export interface StudioNotice {
  id: number;
  kind: 'info' | 'success' | 'warn' | 'error';
  text: string;
}

interface CueHistoryStack {
  past: SubtitleCue[][];
  future: SubtitleCue[][];
}

const DEFAULT_ROW_HEIGHT = 156;
export const MIN_ROW_HEIGHT = 84;
export const MAX_ROW_HEIGHT = 280;

function createId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function splitScriptToLines(raw: string): string[] {
  return raw
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

function deriveRowStatus(row: BatchRow): BatchRow['status'] {
  if (row.status === 'processing' || row.status === 'queued') {
    return row.status;
  }
  if (row.cues.length > 0 && row.status === 'done') {
    return 'done';
  }
  if (row.error) {
    return 'error';
  }
  if (row.audioPath && hasBurmeseScript(row.rawScript, row.scriptLines)) {
    return 'ready';
  }
  return 'idle';
}

function chooseScriptColumnIndex(matrix: string[][]): number {
  const firstRow = matrix[0];
  if (!firstRow || firstRow.length <= 1) return 0;

  let bestCol = 0;
  let bestScore = -1;
  for (let col = 0; col < firstRow.length; col++) {
    let score = 0;
    for (const row of matrix) {
      const cell = (row[col] ?? '').trim();
      if (!cell) continue;
      // Prefer columns containing Myanmar script or multi-word script text over filenames/indices
      const myanmarMatches = cell.match(/[\u1000-\u109F]/g);
      if (myanmarMatches) {
        score += myanmarMatches.length * 3;
      } else if (
        !/^\d+$/.test(cell) &&
        !/\.(wav|mp3|mp4|mov|m4a|srt)$/i.test(cell)
      ) {
        score += cell.length;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestCol = col;
    }
  }
  return bestCol;
}

export function useStudioStore() {
  const [rows, setRows] = useState<BatchRow[]>([]);
  const [selectedRowIds, setSelectedRowIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [activeRowId, setActiveRowId] = useState<string | null>(null);
  const [selectedCueId, setSelectedCueId] = useState<string | null>(null);
  const [rowHeights, setRowHeights] = useState<Record<string, number>>({});
  const [waveforms, setWaveforms] = useState<
    Record<string, WaveformPeaksPayload>
  >({});
  const [historyByRow, setHistoryByRow] = useState<
    Record<string, CueHistoryStack>
  >({});

  const [settings, setSettings] = useState<AppSettings>(() =>
    loadFallbackSettings(),
  );
  const [modelStatus, setModelStatus] = useState<ModelStatus>(() =>
    createDefaultModelStatus(),
  );
  const [modal, setModal] = useState<ActiveModalState>({ type: 'none' });
  const [notice, setNotice] = useState<StudioNotice | null>(null);
  const [batchRunning, setBatchRunning] = useState(false);

  // Audio playback state (single global HTML5 <audio> player synced at 60fps)
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlCacheRef = useRef<Map<string, string>>(new Map());
  const loadedAudioRowIdRef = useRef<string | null>(null);
  const loadedAudioSrcRef = useRef<string | null>(null);
  const rafRef = useRef<number | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [playheadMs, setPlayheadMs] = useState(0);
  const [loopCue, setLoopCue] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<0.75 | 1.0 | 1.25>(1.0);

  // Refs for latest state inside rAF & IPC callbacks
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const selectedRowIdsRef = useRef(selectedRowIds);
  selectedRowIdsRef.current = selectedRowIds;
  const activeRowIdRef = useRef(activeRowId);
  activeRowIdRef.current = activeRowId;
  const selectedCueIdRef = useRef(selectedCueId);
  selectedCueIdRef.current = selectedCueId;
  const loopCueRef = useRef(loopCue);
  loopCueRef.current = loopCue;
  const playbackRateRef = useRef(playbackRate);
  playbackRateRef.current = playbackRate;
  const waveformsRef = useRef(waveforms);
  waveformsRef.current = waveforms;
  const extractingWaveformsRef = useRef<Set<string>>(new Set());

  const showNotice = useCallback(
    (kind: StudioNotice['kind'], text: string) => {
      const id = Date.now() + Math.floor(Math.random() * 1000);
      setNotice({ id, kind, text });
    },
    [],
  );

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => {
      setNotice((curr) => (curr?.id === notice.id ? null : curr));
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // Initialize HTML5 audio element once
  useEffect(() => {
    const audio = new Audio();
    audio.preload = 'auto';
    audioRef.current = audio;

    const handleEnded = () => {
      setIsPlaying(false);
    };
    const handlePause = () => {
      setIsPlaying(false);
    };
    const handlePlay = () => {
      setIsPlaying(true);
    };

    audio.addEventListener('ended', handleEnded);
    audio.addEventListener('pause', handlePause);
    audio.addEventListener('play', handlePlay);

    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
      }
      audio.pause();
      audio.removeEventListener('ended', handleEnded);
      audio.removeEventListener('pause', handlePause);
      audio.removeEventListener('play', handlePlay);
      for (const url of audioUrlCacheRef.current.values()) {
        if (url.startsWith('blob:')) {
          URL.revokeObjectURL(url);
        }
      }
      audioUrlCacheRef.current.clear();
    };
  }, []);

  // 60fps requestAnimationFrame playhead & cue loop sync
  useEffect(() => {
    if (!isPlaying) {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      return;
    }

    const tick = () => {
      const audio = audioRef.current;
      if (!audio) return;

      const currentMs = Math.round(audio.currentTime * 1000);
      setPlayheadMs(currentMs);

      const currentActiveRowId = activeRowIdRef.current;
      const activeRow = rowsRef.current.find((r) => r.id === currentActiveRowId);
      if (activeRow && activeRow.cues.length > 0) {
        const currentSelCue = activeRow.cues.find(
          (c) => c.id === selectedCueIdRef.current,
        );
        if (loopCueRef.current && currentSelCue) {
          if (currentMs >= currentSelCue.endMs) {
            audio.currentTime = currentSelCue.startMs / 1000;
            setPlayheadMs(currentSelCue.startMs);
          }
        } else {
          const hit = activeRow.cues.find(
            (c) => currentMs >= c.startMs && currentMs <= c.endMs,
          );
          if (hit && hit.id !== selectedCueIdRef.current) {
            setSelectedCueId(hit.id);
          }
        }
      }

      if (!audio.paused && !audio.ended) {
        rafRef.current = requestAnimationFrame(tick);
      }
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [isPlaying]);

  // Keep playbackRate synced
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate]);

  // Load initial settings, model status, and IPC event listeners
  useEffect(() => {
    const bridge = getBridge();
    if (!bridge) return;

    let mounted = true;

    void bridge
      .getSettings()
      .then((loaded) => {
        if (mounted) setSettings(loaded);
      })
      .catch(() => {
        // Keep fallback settings
      });

    void bridge
      .getModelStatus()
      .then((status) => {
        if (mounted) setModelStatus(status);
      })
      .catch(() => {
        // Keep default status
      });

    const unsubBatch = bridge.onBatchProgress((event: BatchProgressEvent) => {
      setRows((prev) =>
        prev.map((row) => {
          if (row.id !== event.rowId) return row;
          const nextCues = event.cues
            ? recomputeRowCuesQa(event.cues)
            : row.cues;
          const nextDuration =
            event.durationMs !== undefined ? event.durationMs : row.durationMs;
          return {
            ...row,
            status: event.status,
            stage: event.stage,
            progress: event.progress,
            cues: nextCues,
            outputPath:
              event.outputPath !== undefined
                ? event.outputPath
                : row.outputPath,
            durationMs: nextDuration,
            error: event.error ?? (event.status === 'error' ? row.error : null),
            updatedAt: Date.now(),
          };
        }),
      );

      if (event.executionProvider) {
        setModelStatus((prev) => ({
          ...prev,
          activeExecutionProvider: event.executionProvider,
        }));
      }

      if (event.cues && event.cues.length > 0 && event.status === 'done') {
        setActiveRowId((curr) => curr ?? event.rowId);
        if (activeRowIdRef.current === event.rowId) {
          const firstCue = event.cues[0];
          if (firstCue) {
            setSelectedCueId((curr) => curr ?? firstCue.id);
          }
        }
      }
    });

    const unsubModel = bridge.onModelDownloadProgress((status) => {
      setModelStatus(status);
    });

    return () => {
      mounted = false;
      unsubBatch();
      unsubModel();
    };
  }, []);

  const ensureWaveformLoaded = useCallback(async (row: BatchRow) => {
    if (!row.audioPath) return;
    if (waveformsRef.current[row.id]) return;
    if (extractingWaveformsRef.current.has(row.id)) return;

    const bridge = getBridge();
    if (!bridge) return;

    extractingWaveformsRef.current.add(row.id);
    try {
      const payload = await bridge.extractWaveformPeaks({
        rowId: row.id,
        audioPath: row.audioPath,
        peaksPerSecond: 50,
      });
      setWaveforms((prev) => ({
        ...prev,
        [row.id]: payload,
      }));
      if (payload.durationMs > 0 && (!row.durationMs || row.durationMs <= 0)) {
        setRows((prev) =>
          prev.map((r) =>
            r.id === row.id ? { ...r, durationMs: payload.durationMs } : r,
          ),
        );
      }
    } catch {
      // Waveform extraction failure shouldn't crash UI
    } finally {
      extractingWaveformsRef.current.delete(row.id);
    }
  }, []);

  // Automatically extract waveforms for rows with audioPath
  useEffect(() => {
    for (const row of rows) {
      if (
        row.audioPath &&
        !waveforms[row.id] &&
        !extractingWaveformsRef.current.has(row.id)
      ) {
        void ensureWaveformLoaded(row);
      }
    }
  }, [rows, waveforms, ensureWaveformLoaded]);

  const ensureRowAudioLoaded = useCallback(
    async (row: BatchRow): Promise<HTMLAudioElement | null> => {
      const audio = audioRef.current;
      if (!audio || !row.audioPath) return null;

      let url = audioUrlCacheRef.current.get(row.audioPath);
      if (!url) {
        const bridge = getBridge();
        if (bridge) {
          try {
            url = await bridge.getAudioPlayUrl(row.audioPath);
            audioUrlCacheRef.current.set(row.audioPath, url);
          } catch (err) {
            showNotice(
              'error',
              `无法加载音频播放流: ${err instanceof Error ? err.message : String(err)}`,
            );
            return null;
          }
        }
      }

      if (!url) return null;

      if (
        loadedAudioRowIdRef.current !== row.id ||
        loadedAudioSrcRef.current !== url
      ) {
        audio.src = url;
        audio.playbackRate = playbackRateRef.current;
        loadedAudioRowIdRef.current = row.id;
        loadedAudioSrcRef.current = url;
        await new Promise<void>((resolve) => {
          if (audio.readyState >= 1) {
            resolve();
            return;
          }
          const onReady = () => {
            audio.removeEventListener('loadedmetadata', onReady);
            audio.removeEventListener('error', onReady);
            resolve();
          };
          audio.addEventListener('loadedmetadata', onReady);
          audio.addEventListener('error', onReady);
        });
      }

      return audio;
    },
    [showNotice],
  );

  const selectRow = useCallback((rowId: string) => {
    setActiveRowId(rowId);
    const targetRow = rowsRef.current.find((r) => r.id === rowId);
    if (targetRow && targetRow.cues.length > 0) {
      setSelectedCueId((curr) => {
        if (curr && targetRow.cues.some((c) => c.id === curr)) return curr;
        return targetRow.cues[0]?.id ?? null;
      });
    } else {
      setSelectedCueId(null);
    }
  }, []);

  const seekToMs = useCallback(
    async (rowId: string, ms: number, autoPlay = false) => {
      const row = rowsRef.current.find((r) => r.id === rowId);
      if (!row) return;
      if (activeRowIdRef.current !== rowId) {
        setActiveRowId(rowId);
      }
      const clampedMs = Math.max(0, Math.round(ms));
      setPlayheadMs(clampedMs);

      const audio = await ensureRowAudioLoaded(row);
      if (!audio) return;
      audio.currentTime = clampedMs / 1000;
      if (autoPlay) {
        try {
          await audio.play();
        } catch {
          // Ignore autoplay restriction
        }
      }
    },
    [ensureRowAudioLoaded],
  );

  const selectCue = useCallback(
    (rowId: string, cueId: string, seekToStart = false) => {
      setActiveRowId(rowId);
      setSelectedCueId(cueId);
      if (seekToStart) {
        const row = rowsRef.current.find((r) => r.id === rowId);
        const cue = row?.cues.find((c) => c.id === cueId);
        if (cue) {
          void seekToMs(rowId, cue.startMs, false);
        }
      }
    },
    [seekToMs],
  );

  const togglePlay = useCallback(
    async (targetRowId?: string) => {
      const rowId =
        targetRowId ?? activeRowIdRef.current ?? rowsRef.current[0]?.id;
      if (!rowId) return;
      const row = rowsRef.current.find((r) => r.id === rowId);
      if (!row || !row.audioPath) {
        showNotice('warn', '当前行尚未关联音视频文件');
        return;
      }

      const audio = audioRef.current;
      if (!audio) return;

      if (
        loadedAudioRowIdRef.current === rowId &&
        !audio.paused &&
        !audio.ended
      ) {
        audio.pause();
        return;
      }

      const switchingRow = activeRowIdRef.current !== rowId;
      if (switchingRow) {
        setActiveRowId(rowId);
        const firstCue = row.cues[0];
        if (firstCue) setSelectedCueId(firstCue.id);
      }

      const loaded = await ensureRowAudioLoaded(row);
      if (!loaded) return;

      if (switchingRow) {
        const startMs = row.cues[0]?.startMs ?? 0;
        loaded.currentTime = startMs / 1000;
        setPlayheadMs(startMs);
      } else if (loopCueRef.current) {
        const selCue = row.cues.find((c) => c.id === selectedCueIdRef.current);
        if (
          selCue &&
          (loaded.currentTime * 1000 < selCue.startMs ||
            loaded.currentTime * 1000 >= selCue.endMs)
        ) {
          loaded.currentTime = selCue.startMs / 1000;
          setPlayheadMs(selCue.startMs);
        }
      }

      try {
        await loaded.play();
      } catch (err) {
        showNotice(
          'error',
          `音频播放失败: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    },
    [ensureRowAudioLoaded, showNotice],
  );

  const playSelectedCue = useCallback(async () => {
    const rowId = activeRowIdRef.current;
    const cueId = selectedCueIdRef.current;
    if (!rowId || !cueId) return;
    const row = rowsRef.current.find((r) => r.id === rowId);
    const cue = row?.cues.find((c) => c.id === cueId);
    if (!row || !cue) return;
    await seekToMs(rowId, cue.startMs, true);
  }, [seekToMs]);

  const appendOrPairMediaItems = useCallback(
    (
      items: Array<{ path: string; name: string; durationMs: number | null }>,
    ) => {
      if (items.length === 0) return;
      const sorted = sortByNaturalFilename(items, (item) => item.name);
      const now = Date.now();

      let newlySelectedId: string | null = null;

      setRows((prev) => {
        const existingPaths = new Set(
          prev.map((r) => r.audioPath).filter((p): p is string => Boolean(p)),
        );
        const freshItems = sorted.filter((item) => !existingPaths.has(item.path));
        if (freshItems.length === 0) return prev;

        const nextRows = [...prev];
        let freshCursor = 0;

        // First pair with any script-only rows waiting for audio
        for (let i = 0; i < nextRows.length && freshCursor < freshItems.length; i++) {
          const r = nextRows[i];
          if (r && r.audioPath === null) {
            const item = freshItems[freshCursor++];
            if (!item) break;
            const paired: BatchRow = {
              ...r,
              audioPath: item.path,
              audioName: item.name,
              durationMs: item.durationMs,
              updatedAt: now,
            };
            paired.status = deriveRowStatus(paired);
            nextRows[i] = paired;
            if (!newlySelectedId) newlySelectedId = paired.id;
          }
        }

        // Append remaining media items as new rows
        while (freshCursor < freshItems.length) {
          const item = freshItems[freshCursor++];
          if (!item) break;
          const id = createId('row');
          if (!newlySelectedId) newlySelectedId = id;
          nextRows.push({
            id,
            order: nextRows.length,
            audioPath: item.path,
            audioName: item.name,
            durationMs: item.durationMs,
            scriptLines: [],
            rawScript: '',
            cues: [],
            status: 'idle',
            locked: false,
            progress: 0,
            updatedAt: now,
          });
        }

        return nextRows.map((r, idx) => ({ ...r, order: idx }));
      });

      if (newlySelectedId && !activeRowIdRef.current) {
        setActiveRowId(newlySelectedId);
      }
      showNotice('success', `已导入 ${sorted.length} 个音视频素材`);
    },
    [showNotice],
  );

  const importPaths = useCallback(
    async (paths: string[]) => {
      const mediaPaths = paths.filter((p) =>
        isSupportedMediaFilename(extractBaseFilename(p)),
      );
      if (mediaPaths.length === 0) {
        showNotice('warn', '未检测到受支持的音视频格式 (MP4/MOV/WAV/MP3/M4A)');
        return;
      }

      const bridge = getBridge();
      if (bridge) {
        try {
          const inspected = await bridge.inspectMediaPaths(mediaPaths);
          appendOrPairMediaItems(inspected);
          return;
        } catch (err) {
          showNotice(
            'error',
            `读取媒体元信息失败: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }

      appendOrPairMediaItems(
        mediaPaths.map((p) => ({
          path: p,
          name: extractBaseFilename(p),
          durationMs: null,
        })),
      );
    },
    [appendOrPairMediaItems, showNotice],
  );

  const importFiles = useCallback(async () => {
    const bridge = getBridge();
    if (bridge) {
      try {
        const selected = await bridge.selectAudioFiles();
        if (selected.length > 0) {
          await importPaths(selected);
        }
      } catch (err) {
        showNotice(
          'error',
          `选择文件失败: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      return;
    }

    // Pure browser fallback via hidden file input
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.accept =
      'audio/*,video/*,.mp4,.mov,.mkv,.wav,.mp3,.m4a,.aac,.flac,.ogg';
    input.onchange = () => {
      const fileList = Array.from(input.files ?? []);
      const mediaFiles = fileList.filter((f) =>
        isSupportedMediaFilename(f.name),
      );
      if (mediaFiles.length === 0) return;
      const items = mediaFiles.map((file) => {
        const blobUrl = URL.createObjectURL(file);
        const pseudoPath = `browser-file://${file.name}#${createId('f')}`;
        audioUrlCacheRef.current.set(pseudoPath, blobUrl);
        return {
          path: pseudoPath,
          name: file.name,
          durationMs: null,
        };
      });
      appendOrPairMediaItems(items);
    };
    input.click();
  }, [appendOrPairMediaItems, importPaths, showNotice]);

  const importFolder = useCallback(async () => {
    const bridge = getBridge();
    if (!bridge) {
      showNotice('warn', '文件夹批量导入需在 Electron 桌面运行时中使用');
      return;
    }
    try {
      const result = await bridge.selectAudioFolder();
      if (result && result.files.length > 0) {
        await importPaths(result.files);
      } else if (result) {
        showNotice('warn', '所选文件夹中未找到受支持的音视频文件');
      }
    } catch (err) {
      showNotice(
        'error',
        `读取文件夹失败: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }, [importPaths, showNotice]);

  const handleDroppedFiles = useCallback(
    async (files: File[]) => {
      const electronPaths: string[] = [];
      const browserFiles: File[] = [];

      for (const file of files) {
        const p = getDroppedFilePath(file);
        if (p) {
          electronPaths.push(p);
        } else if (isSupportedMediaFilename(file.name)) {
          browserFiles.push(file);
        }
      }

      if (electronPaths.length > 0) {
        const bridge = getBridge();
        if (bridge) {
          try {
            // inspectMediaPaths also handles folders if backend supports, or filters media files
            const inspected = await bridge.inspectMediaPaths(electronPaths);
            if (inspected.length > 0) {
              appendOrPairMediaItems(inspected);
              return;
            }
          } catch {
            // Fallback to importPaths
          }
        }
        await importPaths(electronPaths);
        return;
      }

      if (browserFiles.length > 0) {
        const items = browserFiles.map((file) => {
          const blobUrl = URL.createObjectURL(file);
          const pseudoPath = `browser-file://${file.name}#${createId('f')}`;
          audioUrlCacheRef.current.set(pseudoPath, blobUrl);
          return {
            path: pseudoPath,
            name: file.name,
            durationMs: null,
          };
        });
        appendOrPairMediaItems(items);
      } else {
        showNotice('warn', '拖入的文件中没有受支持的音视频格式');
      }
    },
    [appendOrPairMediaItems, importPaths, showNotice],
  );

  const sortRowsNatural = useCallback(() => {
    setRows((prev) => {
      const withAudio = prev.filter((r) => r.audioPath !== null);
      const withoutAudio = prev.filter((r) => r.audioPath === null);
      const sortedAudio = sortByNaturalFilename(withAudio, (r) => r.audioName);
      return [...sortedAudio, ...withoutAudio].map((r, idx) => ({
        ...r,
        order: idx,
      }));
    });
    showNotice('info', '已按文件名自然排序');
  }, [showNotice]);

  const moveRow = useCallback((rowId: string, direction: 'up' | 'down') => {
    setRows((prev) => {
      const idx = prev.findIndex((r) => r.id === rowId);
      if (idx < 0) return prev;
      const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
      if (targetIdx < 0 || targetIdx >= prev.length) return prev;
      const copy = [...prev];
      const current = copy[idx];
      const neighbor = copy[targetIdx];
      if (!current || !neighbor) return prev;
      copy[idx] = neighbor;
      copy[targetIdx] = current;
      return copy.map((r, i) => ({ ...r, order: i }));
    });
  }, []);

  const removeRow = useCallback((rowId: string) => {
    setRows((prev) =>
      prev.filter((r) => r.id !== rowId).map((r, i) => ({ ...r, order: i })),
    );
    setSelectedRowIds((prev) => {
      if (!prev.has(rowId)) return prev;
      const next = new Set(prev);
      next.delete(rowId);
      return next;
    });
    if (activeRowIdRef.current === rowId) {
      if (loadedAudioRowIdRef.current === rowId) {
        audioRef.current?.pause();
        setIsPlaying(false);
      }
      setActiveRowId(null);
      setSelectedCueId(null);
    }
  }, []);

  const removeSelectedRows = useCallback(() => {
    const selected = selectedRowIdsRef.current;
    if (selected.size === 0) return;

    if (
      loadedAudioRowIdRef.current &&
      selected.has(loadedAudioRowIdRef.current)
    ) {
      audioRef.current?.pause();
      setIsPlaying(false);
      loadedAudioRowIdRef.current = null;
    }

    const remaining = rowsRef.current
      .filter((r) => !selected.has(r.id))
      .map((r, i) => ({ ...r, order: i }));
    const removedCount = rowsRef.current.length - remaining.length;

    setRows(remaining);
    setSelectedRowIds(new Set());

    if (activeRowIdRef.current && selected.has(activeRowIdRef.current)) {
      const nextActive = remaining[0] ?? null;
      setActiveRowId(nextActive ? nextActive.id : null);
      setSelectedCueId(nextActive?.cues[0]?.id ?? null);
    }

    if (removedCount > 0) {
      showNotice('info', `已批量删除 ${removedCount} 行素材`);
    }
  }, [showNotice]);

  const toggleRowSelect = useCallback((rowId: string) => {
    setSelectedRowIds((prev) => {
      const next = new Set(prev);
      if (next.has(rowId)) {
        next.delete(rowId);
      } else {
        next.add(rowId);
      }
      return next;
    });
  }, []);

  const toggleAllSelected = useCallback(() => {
    setSelectedRowIds((prev) => {
      const allIds = rowsRef.current.map((r) => r.id);
      if (allIds.length > 0 && allIds.every((id) => prev.has(id))) {
        return new Set();
      }
      return new Set(allIds);
    });
  }, []);

  const setRowHeight = useCallback((rowId: string, heightPx: number) => {
    const clamped = Math.min(
      MAX_ROW_HEIGHT,
      Math.max(MIN_ROW_HEIGHT, Math.round(heightPx)),
    );
    setRowHeights((prev) => {
      if (prev[rowId] === clamped) return prev;
      return { ...prev, [rowId]: clamped };
    });
  }, []);

  const getRowHeight = useCallback(
    (rowId: string) => rowHeights[rowId] ?? DEFAULT_ROW_HEIGHT,
    [rowHeights],
  );

  const updateRowScript = useCallback(
    (rowId: string, rawScript: string, explicitLines?: string[]) => {
      const scriptLines = explicitLines ?? splitScriptToLines(rawScript);
      const now = Date.now();
      setRows((prev) =>
        prev.map((row) => {
          if (row.id !== rowId) return row;
          const updated: BatchRow = {
            ...row,
            rawScript,
            scriptLines,
            updatedAt: now,
          };
          if (updated.status !== 'done' && updated.status !== 'processing') {
            updated.status = deriveRowStatus(updated);
          }
          return updated;
        }),
      );
    },
    [],
  );

  const pasteGoogleSheetsAtRow = useCallback(
    (startIndex: number, clipboard: ClipboardInput): number => {
      const matrix = parseGoogleSheetsClipboard(clipboard);
      if (matrix.length === 0) return 0;

      const colIdx = chooseScriptColumnIndex(matrix);
      const cellScripts = matrix
        .map((r) => (r[colIdx] ?? '').trim())
        .filter((cell) => cell.length > 0);

      if (cellScripts.length === 0) return 0;

      const now = Date.now();
      setRows((prev) => {
        const next = [...prev];
        const safeStart = Math.max(0, startIndex);

        for (let i = 0; i < cellScripts.length; i++) {
          const scriptText = cellScripts[i];
          if (scriptText === undefined) continue;
          const lines = splitScriptToLines(scriptText);
          const targetIdx = safeStart + i;
          const existing = next[targetIdx];

          if (existing) {
            const updated: BatchRow = {
              ...existing,
              rawScript: scriptText,
              scriptLines: lines,
              updatedAt: now,
            };
            if (updated.status !== 'done' && updated.status !== 'processing') {
              updated.status = deriveRowStatus(updated);
            }
            next[targetIdx] = updated;
          } else {
            next.push({
              id: createId('row'),
              order: next.length,
              audioPath: null,
              audioName: `待关联音视频 #${next.length + 1}`,
              durationMs: null,
              scriptLines: lines,
              rawScript: scriptText,
              cues: [],
              status: 'idle',
              locked: false,
              progress: 0,
              updatedAt: now,
            });
          }
        }

        return next.map((r, idx) => ({ ...r, order: idx }));
      });

      showNotice(
        'success',
        `已从剪贴板填充 ${cellScripts.length} 行文案（保留单元格内换行）`,
      );
      return cellScripts.length;
    },
    [showNotice],
  );

  const pasteFromSystemClipboard = useCallback(
    async (startIndex = 0) => {
      const bridge = getBridge();
      if (bridge) {
        try {
          const clip = await bridge.readClipboard();
          const applied = pasteGoogleSheetsAtRow(startIndex, clip);
          if (applied === 0) {
            showNotice('warn', '剪贴板中未检测到可映射的文本内容');
          }
          return;
        } catch {
          // Fallback to navigator.clipboard below
        }
      }

      if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
        try {
          const plain = await navigator.clipboard.readText();
          const applied = pasteGoogleSheetsAtRow(startIndex, { plain });
          if (applied === 0) {
            showNotice('warn', '剪贴板中未检测到文本内容');
          }
        } catch {
          showNotice('warn', '请使用 Ctrl/Cmd+V 直接在表格文案列粘贴');
        }
      }
    },
    [pasteGoogleSheetsAtRow, showNotice],
  );

  const toggleRowLock = useCallback((rowId: string) => {
    setRows((prev) =>
      prev.map((row) =>
        row.id === rowId
          ? { ...row, locked: !row.locked, updatedAt: Date.now() }
          : row,
      ),
    );
  }, []);

  const updateRowCues = useCallback(
    (
      rowId: string,
      nextCues: SubtitleCue[],
      options?: { recordUndo?: boolean; prevSnapshot?: SubtitleCue[] },
    ) => {
      const normalized = recomputeRowCuesQa(nextCues);
      const recordUndo = options?.recordUndo ?? true;

      if (recordUndo) {
        const snapshot =
          options?.prevSnapshot ??
          rowsRef.current.find((r) => r.id === rowId)?.cues ??
          [];
        setHistoryByRow((prevHist) => {
          const current = prevHist[rowId] ?? { past: [], future: [] };
          const nextPast = [...current.past, snapshot].slice(-50);
          return {
            ...prevHist,
            [rowId]: { past: nextPast, future: [] },
          };
        });
      }

      setRows((prev) =>
        prev.map((row) =>
          row.id === rowId
            ? {
                ...row,
                cues: normalized,
                locked: recordUndo ? true : row.locked,
                updatedAt: Date.now(),
              }
            : row,
        ),
      );
    },
    [],
  );

  const undoRowCues = useCallback((rowId?: string) => {
    const targetId = rowId ?? activeRowIdRef.current;
    if (!targetId) return;

    setHistoryByRow((prevHist) => {
      const stack = prevHist[targetId];
      if (!stack || stack.past.length === 0) return prevHist;
      const previousCues = stack.past[stack.past.length - 1];
      if (!previousCues) return prevHist;

      const currentRow = rowsRef.current.find((r) => r.id === targetId);
      const currentCues = currentRow?.cues ?? [];

      setRows((prevRows) =>
        prevRows.map((row) =>
          row.id === targetId
            ? {
                ...row,
                cues: recomputeRowCuesQa(previousCues),
                updatedAt: Date.now(),
              }
            : row,
        ),
      );

      return {
        ...prevHist,
        [targetId]: {
          past: stack.past.slice(0, -1),
          future: [currentCues, ...stack.future].slice(0, 50),
        },
      };
    });
  }, []);

  const redoRowCues = useCallback((rowId?: string) => {
    const targetId = rowId ?? activeRowIdRef.current;
    if (!targetId) return;

    setHistoryByRow((prevHist) => {
      const stack = prevHist[targetId];
      if (!stack || stack.future.length === 0) return prevHist;
      const nextCues = stack.future[0];
      if (!nextCues) return prevHist;

      const currentRow = rowsRef.current.find((r) => r.id === targetId);
      const currentCues = currentRow?.cues ?? [];

      setRows((prevRows) =>
        prevRows.map((row) =>
          row.id === targetId
            ? {
                ...row,
                cues: recomputeRowCuesQa(nextCues),
                updatedAt: Date.now(),
              }
            : row,
        ),
      );

      return {
        ...prevHist,
        [targetId]: {
          past: [...stack.past, currentCues].slice(-50),
          future: stack.future.slice(1),
        },
      };
    });
  }, []);

  const alignSingleRow = useCallback(
    async (rowId: string) => {
      const row = rowsRef.current.find((r) => r.id === rowId);
      if (!row) return;
      if (!row.audioPath) {
        showNotice('warn', '该行尚未关联音视频文件');
        return;
      }
      if (!hasBurmeseScript(row.rawScript, row.scriptLines)) {
        showNotice('warn', '该行尚未输入缅文文案，已自动跳过');
        return;
      }

      const bridge = getBridge();
      if (!bridge) {
        showNotice('warn', '离线强对齐引擎需在 Electron 桌面端运行');
        return;
      }

      setRows((prev) =>
        prev.map((r) =>
          r.id === rowId
            ? { ...r, status: 'processing', progress: 5, error: null }
            : r,
        ),
      );

      try {
        const res = await bridge.alignRow({
          row,
          settings: settings.alignment,
          pronunciationDict: settings.pronunciationDict,
          exportSettings: settings.export,
        });
        const nextCues = recomputeRowCuesQa(res.cues);
        setRows((prev) =>
          prev.map((r) =>
            r.id === rowId
              ? {
                  ...r,
                  cues: nextCues,
                  status: 'done',
                  progress: 100,
                  durationMs: res.durationMs || r.durationMs,
                  outputPath: res.outputPath ?? r.outputPath,
                  error: null,
                  updatedAt: Date.now(),
                }
              : r,
          ),
        );
        setActiveRowId(rowId);
        if (nextCues[0]) {
          setSelectedCueId(nextCues[0].id);
        }
        showNotice('success', `${row.audioName} 对齐完成 (${nextCues.length} 条)`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setRows((prev) =>
          prev.map((r) =>
            r.id === rowId
              ? { ...r, status: 'error', progress: 0, error: msg }
              : r,
          ),
        );
        showNotice('error', `${row.audioName} 对齐失败: ${msg}`);
      }
    },
    [settings, showNotice],
  );

  const startBatchAlignment = useCallback(
    async (mode: 'auto' | 'new' = 'auto') => {
      const bridge = getBridge();
      if (!bridge) {
        showNotice('warn', '批量对齐引擎需在 Electron 桌面端运行');
        return;
      }

      const selected = selectedRowIdsRef.current;
      const candidateRows =
        mode === 'new'
          ? rowsRef.current.filter((r) => r.status !== 'done')
          : selected.size > 0
            ? rowsRef.current.filter((r) => selected.has(r.id))
            : rowsRef.current;

      const runnable = candidateRows.filter(
        (r) =>
          r.audioPath !== null &&
          hasBurmeseScript(r.rawScript, r.scriptLines) &&
          !(settings.alignment.skipLockedRows && r.locked),
      );
      if (runnable.length === 0) {
        const emptyMsg =
          mode === 'new'
            ? '没有未完成且含缅文的新任务行（空文案或无缅文的行已自动跳过）'
            : selected.size > 0
              ? '所选行中没有可对齐的素材（需同时包含音视频和缅文文案）'
              : '没有可对齐的素材（请确保已导入音视频并输入缅文文案）';
        showNotice('warn', emptyMsg);
        return;
      }

      setBatchRunning(true);
      try {
        const result = await bridge.runBatch({
          rows: candidateRows,
          settings: settings.alignment,
          pronunciationDict: settings.pronunciationDict,
          exportSettings: settings.export,
        });
        showNotice(
          result.failed > 0 ? 'warn' : 'success',
          `批量处理结束：完成 ${result.completed}，跳过 ${result.skipped}，失败 ${result.failed}`,
        );
      } catch (err) {
        showNotice(
          'error',
          `批量对齐异常: ${err instanceof Error ? err.message : String(err)}`,
        );
      } finally {
        setBatchRunning(false);
      }
    },
    [settings, showNotice],
  );

  const cancelBatchAlignment = useCallback(async () => {
    const bridge = getBridge();
    if (!bridge) return;
    try {
      await bridge.cancelBatch();
      showNotice('info', '已请求停止批量队列');
    } catch {
      // Ignore cancel errors
    } finally {
      setBatchRunning(false);
    }
  }, [showNotice]);

  const exportRowSrt = useCallback(
    async (rowId: string) => {
      const row = rowsRef.current.find((r) => r.id === rowId);
      if (!row || row.cues.length === 0) {
        showNotice('warn', '当前行暂无可导出的对齐字幕');
        return;
      }

      const bridge = getBridge();
      if (bridge) {
        try {
          const res = await bridge.exportSrt({
            rowId: row.id,
            audioPath: row.audioPath,
            audioName: row.audioName,
            cues: row.cues,
            exportSettings: settings.export,
          });
          setRows((prev) =>
            prev.map((r) =>
              r.id === row.id ? { ...r, outputPath: res.outputPath } : r,
            ),
          );
          showNotice('success', `已导出 SRT: ${res.outputPath}`);
          return;
        } catch (err) {
          showNotice(
            'error',
            `导出失败: ${err instanceof Error ? err.message : String(err)}`,
          );
          return;
        }
      }

      const fileName = triggerBrowserSrtDownload(
        row.audioName,
        row.cues,
        settings.export,
      );
      showNotice('success', `已下载 ${fileName}`);
    },
    [settings.export, showNotice],
  );

  const exportBatchSrt = useCallback(async () => {
    const exportable = rowsRef.current.filter((r) => r.cues.length > 0);
    if (exportable.length === 0) {
      showNotice('warn', '当前没有已完成对齐的字幕可导出');
      return;
    }

    const bridge = getBridge();
    if (bridge) {
      try {
        const res = await bridge.exportBatchSrt({
          rows: exportable,
          exportSettings: settings.export,
        });
        const map = new Map(
          res.exported.map((item) => [item.rowId, item.outputPath]),
        );
        setRows((prev) =>
          prev.map((r) => {
            const p = map.get(r.id);
            return p ? { ...r, outputPath: p } : r;
          }),
        );
        showNotice('success', `批量导出完成，共生成 ${res.exported.length} 个 SRT 文件`);
        return;
      } catch (err) {
        showNotice(
          'error',
          `批量导出失败: ${err instanceof Error ? err.message : String(err)}`,
        );
        return;
      }
    }

    for (const row of exportable) {
      triggerBrowserSrtDownload(
        row.audioName,
        row.cues,
        settings.export,
      );
    }
    showNotice('success', `已触发下载 ${exportable.length} 个 SRT 文件`);
  }, [settings.export, showNotice]);

  const updateSettings = useCallback(
    async (patch: Partial<AppSettings>) => {
      const bridge = getBridge();
      if (bridge) {
        try {
          const saved = await bridge.saveSettings(patch);
          setSettings(saved);
          void bridge.getModelStatus().then(setModelStatus).catch(() => undefined);
          showNotice('success', '设置已保存');
          return saved;
        } catch (err) {
          showNotice(
            'error',
            `保存设置失败: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
      const next = saveFallbackSettings(patch);
      setSettings(next);
      showNotice('success', '设置已保存');
      return next;
    },
    [showNotice],
  );

  const resetDefaultSettings = useCallback(async () => {
    return updateSettings(DEFAULT_APP_SETTINGS);
  }, [updateSettings]);

  const verifyModels = useCallback(async () => {
    const bridge = getBridge();
    if (!bridge) {
      showNotice('warn', '模型完整性校验需在桌面端执行');
      return;
    }
    try {
      const status = await bridge.verifyModels();
      setModelStatus(status);
      showNotice(
        status.ready ? 'success' : 'warn',
        status.ready ? '离线声学模型校验通过' : '部分离线模型缺失或未就绪',
      );
    } catch (err) {
      showNotice(
        'error',
        `校验模型失败: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }, [showNotice]);

  const downloadModels = useCallback(async () => {
    const bridge = getBridge();
    if (!bridge) {
      showNotice('warn', '模型下载需在桌面端执行');
      return;
    }
    try {
      const status = await bridge.downloadModels();
      setModelStatus(status);
      if (status.ready) {
        showNotice('success', '离线模型包下载并校验完成');
      }
    } catch (err) {
      showNotice(
        'error',
        `下载模型失败: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }, [showNotice]);

  const importModels = useCallback(async () => {
    const bridge = getBridge();
    if (!bridge) {
      showNotice('warn', '导入离线模型包需在桌面端执行');
      return;
    }
    try {
      const status = await bridge.importModels();
      setModelStatus(status);
      showNotice(
        status.ready ? 'success' : 'info',
        status.ready ? '离线模型包导入并校验通过' : '已导入文件，请检查缺失组件',
      );
    } catch (err) {
      showNotice(
        'error',
        `导入模型失败: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }, [showNotice]);

  const openModelsDir = useCallback(async () => {
    const bridge = getBridge();
    if (!bridge) return;
    try {
      await bridge.openModelsDir();
    } catch {
      // Ignore
    }
  }, []);

  const selectOutputFolder = useCallback(async (): Promise<string | null> => {
    const bridge = getBridge();
    if (!bridge) return null;
    try {
      return await bridge.selectOutputFolder();
    } catch {
      return null;
    }
  }, []);

  const activeRow = useMemo(
    () => rows.find((r) => r.id === activeRowId) ?? null,
    [rows, activeRowId],
  );

  const selectedCue = useMemo(
    () => activeRow?.cues.find((c) => c.id === selectedCueId) ?? null,
    [activeRow, selectedCueId],
  );

  const canUndoActiveRow = useMemo(() => {
    if (!activeRowId) return false;
    return (historyByRow[activeRowId]?.past.length ?? 0) > 0;
  }, [activeRowId, historyByRow]);

  const canRedoActiveRow = useMemo(() => {
    if (!activeRowId) return false;
    return (historyByRow[activeRowId]?.future.length ?? 0) > 0;
  }, [activeRowId, historyByRow]);

  const batchSummary = useMemo(() => {
    let doneCount = 0;
    let qaWarningCount = 0;
    let exportableCount = 0;
    let runnableAllCount = 0;
    let runnableSelectedCount = 0;
    let runnableNewCount = 0;

    for (const row of rows) {
      if (row.status === 'done') doneCount++;
      if (row.cues.length > 0) exportableCount++;
      const canRun =
        row.audioPath !== null &&
        hasBurmeseScript(row.rawScript, row.scriptLines) &&
        !(settings.alignment.skipLockedRows && row.locked);
      if (canRun) {
        runnableAllCount++;
        if (selectedRowIds.has(row.id)) {
          runnableSelectedCount++;
        }
        if (row.status !== 'done') {
          runnableNewCount++;
        }
      }
      for (const cue of row.cues) {
        if (cue.qa && cue.qa.severity !== 'ok') {
          qaWarningCount++;
        }
      }
    }

    const selectedCount = selectedRowIds.size;
    return {
      totalCount: rows.length,
      doneCount,
      qaWarningCount,
      exportableCount,
      selectedCount,
      runnableCount: selectedCount > 0 ? runnableSelectedCount : runnableAllCount,
      runnableNewCount,
    };
  }, [rows, selectedRowIds, settings.alignment.skipLockedRows]);

  return {
    rows,
    selectedRowIds,
    activeRowId,
    activeRow,
    selectedCueId,
    selectedCue,
    waveforms,
    settings,
    modelStatus,
    modal,
    setModal,
    notice,
    dismissNotice: () => setNotice(null),
    showNotice,
    batchRunning,
    batchSummary,
    isPlaying,
    playheadMs,
    loopCue,
    setLoopCue,
    playbackRate,
    setPlaybackRate,
    canUndoActiveRow,
    canRedoActiveRow,
    getRowHeight,
    setRowHeight,
    selectRow,
    selectCue,
    seekToMs,
    togglePlay,
    playSelectedCue,
    importFiles,
    importFolder,
    handleDroppedFiles,
    sortRowsNatural,
    moveRow,
    removeRow,
    removeSelectedRows,
    toggleRowSelect,
    toggleAllSelected,
    updateRowScript,
    pasteGoogleSheetsAtRow,
    pasteFromSystemClipboard,
    toggleRowLock,
    updateRowCues,
    undoRowCues,
    redoRowCues,
    alignSingleRow,
    startBatchAlignment,
    cancelBatchAlignment,
    exportRowSrt,
    exportBatchSrt,
    updateSettings,
    resetDefaultSettings,
    verifyModels,
    downloadModels,
    importModels,
    openModelsDir,
    selectOutputFolder,
    // Helper for test/demo hydration if needed
    setRows,
  };
}

export type StudioStore = ReturnType<typeof useStudioStore>;
