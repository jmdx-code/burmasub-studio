import { useEffect } from 'react';
import { X } from 'lucide-react';
import { cleanAndSplitScript } from '../shared/burmese-text';
import { BatchTable } from './components/BatchTable';
import { CueListPanel } from './components/CueListPanel';
import { EmptyOnboarding } from './components/EmptyOnboarding';
import { ScriptCleanerModal } from './components/ScriptCleanerModal';
import { SettingsModal } from './components/SettingsModal';
import { TopToolbar } from './components/TopToolbar';
import { APP_NAME, APP_VERSION } from './lib/app-meta';
import { useStudioStore } from './state/useStudioStore';

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    return true;
  }
  return target.isContentEditable;
}

export function App() {
  const store = useStudioStore();

  useEffect(() => {
    document.title = `${APP_NAME} v${APP_VERSION}`;
  }, []);

  // Global keyboard shortcuts (when not typing inside input/textarea/select)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && store.modal.type !== 'none') {
        e.preventDefault();
        store.setModal({ type: 'none' });
        return;
      }

      if (store.modal.type !== 'none') return;
      if (isEditableTarget(e.target)) return;

      const isMod = e.ctrlKey || e.metaKey;

      if (isMod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        store.undoRowCues();
        return;
      }

      if (
        (isMod && e.key.toLowerCase() === 'z' && e.shiftKey) ||
        (isMod && e.key.toLowerCase() === 'y')
      ) {
        e.preventDefault();
        store.redoRowCues();
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        void store.togglePlay();
        return;
      }

      if (
        e.key === 'ArrowLeft' ||
        e.key === 'ArrowRight' ||
        e.key === 'Tab'
      ) {
        const activeRow = store.activeRow;
        if (!activeRow || activeRow.cues.length === 0) return;

        e.preventDefault();
        const cues = activeRow.cues;
        const currIdx = cues.findIndex((c) => c.id === store.selectedCueId);
        const goPrev = e.key === 'ArrowLeft' || (e.key === 'Tab' && e.shiftKey);
        let nextIdx: number;
        if (currIdx < 0) {
          nextIdx = 0;
        } else if (goPrev) {
          nextIdx = Math.max(0, currIdx - 1);
        } else {
          nextIdx = Math.min(cues.length - 1, currIdx + 1);
        }
        const targetCue = cues[nextIdx];
        if (targetCue) {
          store.selectCue(activeRow.id, targetCue.id, false);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [store]);

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col bg-[#F5F7FA] text-[#1C2026]">
      <TopToolbar
        modelStatus={store.modelStatus}
        batchSummary={store.batchSummary}
        batchRunning={store.batchRunning}
        onImportFiles={() => void store.importFiles()}
        onImportFolder={() => void store.importFolder()}
        onOpenCleaner={() =>
          store.setModal({ type: 'cleaner', rowId: store.activeRowId })
        }
        onOpenSettings={(tab) => store.setModal({ type: 'settings', tab })}
        onDeleteSelected={store.removeSelectedRows}
        onStartBatch={() => void store.startBatchAlignment('auto')}
        onStartNewBatch={() => void store.startBatchAlignment('new')}
        onStopBatch={() => void store.cancelBatchAlignment()}
        onExportBatch={() => void store.exportBatchSrt()}
      />

      {store.rows.length === 0 ? (
        <EmptyOnboarding
          onImportFiles={() => void store.importFiles()}
          onImportFolder={() => void store.importFolder()}
          onDropFiles={(files) => void store.handleDroppedFiles(files)}
          onPasteClipboard={(startIdx, clip) =>
            store.pasteGoogleSheetsAtRow(startIdx, clip)
          }
          onPasteFromButton={() => void store.pasteFromSystemClipboard(0)}
        />
      ) : (
        <main className="flex-1 min-h-0 flex flex-col">
          <BatchTable
            rows={store.rows}
            selectedRowIds={store.selectedRowIds}
            activeRowId={store.activeRowId}
            selectedCueId={store.selectedCueId}
            isPlaying={store.isPlaying}
            playheadMs={store.playheadMs}
            loopCue={store.loopCue}
            playbackRate={store.playbackRate}
            minGapMs={store.settings.alignment.minGapMs}
            waveforms={store.waveforms}
            getRowHeight={store.getRowHeight}
            onSetRowHeight={store.setRowHeight}
            onSelectRow={store.selectRow}
            onSelectCue={(rowId, cueId) => store.selectCue(rowId, cueId, false)}
            onToggleRowSelect={store.toggleRowSelect}
            onToggleAllSelected={store.toggleAllSelected}
            onSortNatural={store.sortRowsNatural}
            onMoveRow={store.moveRow}
            onRemoveRow={store.removeRow}
            onRemoveSelectedRows={store.removeSelectedRows}
            onToggleRowLock={store.toggleRowLock}
            onUpdateRowScript={(rowId, raw) =>
              store.updateRowScript(rowId, raw)
            }
            onPasteClipboard={(startIdx, clip) =>
              store.pasteGoogleSheetsAtRow(startIdx, clip)
            }
            onPasteFromButton={(startIdx) =>
              void store.pasteFromSystemClipboard(startIdx)
            }
            onOpenRowCleaner={(rowId) =>
              store.setModal({ type: 'cleaner', rowId })
            }
            onAlignRow={(rowId) => void store.alignSingleRow(rowId)}
            onExportRowSrt={(rowId) => void store.exportRowSrt(rowId)}
            onDropFiles={(files) => void store.handleDroppedFiles(files)}
            onTogglePlay={(rowId) => void store.togglePlay(rowId)}
            onToggleLoopCue={() => store.setLoopCue((l) => !l)}
            onChangePlaybackRate={store.setPlaybackRate}
            onSeekMs={(rowId, ms) => void store.seekToMs(rowId, ms, false)}
            onUpdateCues={store.updateRowCues}
          />

          <CueListPanel
            activeRow={store.activeRow}
            selectedCueId={store.selectedCueId}
            minGapMs={store.settings.alignment.minGapMs}
            canUndo={store.canUndoActiveRow}
            canRedo={store.canRedoActiveRow}
            onSelectCue={(rowId, cueId) => store.selectCue(rowId, cueId, false)}
            onUpdateCues={store.updateRowCues}
            onUndo={() => store.undoRowCues()}
            onRedo={() => store.redoRowCues()}
            onToggleRowLock={store.toggleRowLock}
            onExportCurrentSrt={(rowId) => void store.exportRowSrt(rowId)}
            onPlaySelectedCue={() => void store.playSelectedCue()}
          />
        </main>
      )}

      {/* Script Cleaner Modal */}
      {store.modal.type === 'cleaner' && (
        <ScriptCleanerModal
          rows={store.rows}
          selectedRowIds={store.selectedRowIds}
          initialRowId={store.modal.rowId}
          initialOptions={store.settings.cleaner}
          onClose={() => store.setModal({ type: 'none' })}
          onApplyToSingleRow={(rowId, cleanedText, lines, options) => {
            store.updateRowScript(rowId, cleanedText, lines);
            void store.updateSettings({ cleaner: options });
            store.setModal({ type: 'none' });
            store.showNotice('success', `已应用清洗断行（共 ${lines.length} 行）`);
          }}
          onApplyToBatchRows={(rowIds, options) => {
            let updatedCount = 0;
            for (const rowId of rowIds) {
              const target = store.rows.find((r) => r.id === rowId);
              if (!target || !target.rawScript.trim()) continue;
              const cleaned = cleanAndSplitScript(target.rawScript, options);
              store.updateRowScript(
                target.id,
                cleaned.cleanedText,
                cleaned.lines,
              );
              updatedCount++;
            }
            void store.updateSettings({ cleaner: options });
            store.setModal({ type: 'none' });
            store.showNotice(
              'success',
              `已批量清洗并重分行 ${updatedCount} 个素材文案`,
            );
          }}
        />
      )}

      {/* Settings Modal */}
      {store.modal.type === 'settings' && (
        <SettingsModal
          initialTab={store.modal.tab}
          settings={store.settings}
          modelStatus={store.modelStatus}
          onClose={() => store.setModal({ type: 'none' })}
          onSaveSettings={store.updateSettings}
          onResetDefaults={store.resetDefaultSettings}
          onDownloadModels={store.downloadModels}
          onVerifyModels={store.verifyModels}
          onImportModels={store.importModels}
          onOpenModelsDir={store.openModelsDir}
          onSelectOutputFolder={store.selectOutputFolder}
        />
      )}

      {/* Non-intrusive Status Toast */}
      {store.notice && (
        <div
          role="status"
          className={`fixed bottom-12 right-4 z-50 max-w-md px-3.5 py-2 rounded-[6px] border shadow-md flex items-center gap-2.5 text-[12px] font-medium ${
            store.notice.kind === 'error'
              ? 'bg-[#FEE2E2] border-[#FECACA] text-[#B91C1C]'
              : store.notice.kind === 'warn'
                ? 'bg-[#FEF3C7] border-[#FDE68A] text-[#B45309]'
                : store.notice.kind === 'success'
                  ? 'bg-[#DCFCE7] border-[#BBF7D0] text-[#15803D]'
                  : 'bg-[#FFFFFF] border-[#DDE2EA] text-[#1C2026]'
          }`}
        >
          <span className="truncate">{store.notice.text}</span>
          <button
            type="button"
            onClick={store.dismissNotice}
            aria-label="关闭提示"
            className="opacity-70 hover:opacity-100 cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
