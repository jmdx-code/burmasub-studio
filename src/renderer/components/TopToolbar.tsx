import {
  Download,
  FileAudio,
  FolderOpen,
  Play,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react';
import type { ModelStatus } from '../../shared/types';
import { APP_VERSION } from '../lib/app-meta';
import type { ActiveModalState } from '../state/useStudioStore';

interface TopToolbarProps {
  modelStatus: ModelStatus;
  batchSummary: {
    totalCount: number;
    doneCount: number;
    qaWarningCount: number;
    exportableCount: number;
    selectedCount: number;
    runnableCount: number;
    runnableNewCount: number;
  };
  batchRunning: boolean;
  onImportFiles: () => void;
  onImportFolder: () => void;
  onOpenCleaner: () => void;
  onOpenSettings: (tab: Extract<ActiveModalState, { type: 'settings' }>['tab']) => void;
  onDeleteSelected: () => void;
  onStartBatch: () => void;
  onStartNewBatch: () => void;
  onStopBatch: () => void;
  onExportBatch: () => void;
}

export function TopToolbar({
  modelStatus,
  batchSummary,
  batchRunning,
  onImportFiles,
  onImportFolder,
  onOpenCleaner,
  onOpenSettings,
  onDeleteSelected,
  onStartBatch,
  onStartNewBatch,
  onStopBatch,
  onExportBatch,
}: TopToolbarProps) {
  const isDownloading = Boolean(modelStatus.downloading);
  const downloadPct = Math.round(modelStatus.downloadProgress ?? 0);

  return (
    <header className="h-[52px] shrink-0 bg-[#FFFFFF] border-b border-[#DDE2EA] px-4 flex items-center justify-between gap-3 select-none">
      {/* Left Cluster: Brand + Honest Offline Status + Batch Summary */}
      <div className="flex items-center gap-2.5 min-w-0">
        <div className="flex items-center gap-2 shrink-0">
          <div className="w-7 h-7 rounded-[6px] bg-[#2563EB] flex items-center justify-center text-white">
            <svg
              viewBox="0 0 20 20"
              className="w-4 h-4"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            >
              <line x1="4" y1="7" x2="4" y2="13" />
              <line x1="8" y1="4" x2="8" y2="16" />
              <line x1="12" y1="6" x2="12" y2="14" />
              <line x1="16" y1="8" x2="16" y2="12" />
            </svg>
          </div>
          <span className="text-[14px] font-bold tracking-tight text-[#1C2026] whitespace-nowrap">
            批量对字幕<span className="text-[#2563EB]">-缅甸语版</span>
          </span>
          <span
            data-testid="app-version-badge"
            title={`当前版本 v${APP_VERSION}`}
            className="px-1.5 py-0.5 rounded-[4px] bg-[#EEF1F5] border border-[#DDE2EA] font-mono-tabular text-[10px] font-semibold text-[#5E6877] whitespace-nowrap"
          >
            v{APP_VERSION}
          </span>
        </div>

        <div className="h-5 w-px bg-[#DDE2EA] shrink-0" />

        <button
          type="button"
          onClick={() => onOpenSettings('models')}
          title="点击查看或管理离线声学模型与加速设备"
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[6px] border text-[12px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
            modelStatus.ready
              ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#15803D] hover:bg-[#DCFCE7]'
              : isDownloading
                ? 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1D4ED8]'
                : 'bg-[#FFFBEB] border-[#FDE68A] text-[#B45309] hover:bg-[#FEF3C7]'
          }`}
        >
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              modelStatus.ready
                ? 'bg-[#22C55E]'
                : isDownloading
                  ? 'bg-[#2563EB] animate-pulse'
                  : 'bg-[#F59E0B]'
            }`}
          />
          <span>
            {isDownloading
              ? `模型下载中 ${downloadPct}%`
              : modelStatus.ready
                ? '本地模型就绪 · 离线'
                : '模型待配置 · 离线'}
          </span>
        </button>

        <div className="hidden min-[1380px]:inline-flex items-center gap-2 px-2.5 py-1 rounded-[6px] bg-[#EEF1F5] border border-[#DDE2EA] text-[12px] text-[#5E6877] font-mono-tabular whitespace-nowrap">
          <span>
            <strong className="text-[#1C2026] font-semibold">
              {batchSummary.totalCount}
            </strong>{' '}
            素材
          </span>
          <span className="text-[#CBD5E1]">/</span>
          <span>
            <strong className="text-[#15803D] font-semibold">
              {batchSummary.doneCount}
            </strong>{' '}
            完成
          </span>
          <span className="text-[#CBD5E1]">/</span>
          <span>
            <strong
              className={`font-semibold ${
                batchSummary.qaWarningCount > 0
                  ? 'text-[#D97706]'
                  : 'text-[#1C2026]'
              }`}
            >
              {batchSummary.qaWarningCount}
            </strong>{' '}
            疑点
          </span>
        </div>
      </div>

      {/* Right Cluster: Single-row Action Controls */}
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          data-testid="toolbar-import-files"
          onClick={onImportFiles}
          className="h-8 px-2.5 xl:px-3 rounded-[6px] bg-[#FFFFFF] border border-[#DDE2EA] hover:bg-[#EEF1F5] text-[#1C2026] text-[12px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer"
        >
          <FileAudio className="w-3.5 h-3.5 text-[#2563EB]" />
          <span>+ 导入音视频</span>
        </button>

        <button
          type="button"
          onClick={onImportFolder}
          className="h-8 px-2.5 xl:px-3 rounded-[6px] bg-[#FFFFFF] border border-[#DDE2EA] hover:bg-[#EEF1F5] text-[#1C2026] text-[12px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer"
        >
          <FolderOpen className="w-3.5 h-3.5 text-[#5E6877]" />
          <span>+ 导入文件夹</span>
        </button>

        <button
          type="button"
          data-testid="toolbar-clean-script"
          onClick={onOpenCleaner}
          className="h-8 px-2.5 xl:px-3 rounded-[6px] bg-[#FFFFFF] border border-[#DDE2EA] hover:bg-[#EEF1F5] text-[#1C2026] text-[12px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer"
        >
          <Sparkles className="w-3.5 h-3.5 text-[#5E6877]" />
          <span>文案清洗/分行</span>
        </button>

        <button
          type="button"
          data-testid="toolbar-settings"
          onClick={() => onOpenSettings('alignment')}
          className="h-8 px-2 xl:px-2.5 rounded-[6px] bg-[#FFFFFF] border border-[#DDE2EA] hover:bg-[#EEF1F5] text-[#1C2026] text-[12px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer"
        >
          <SlidersHorizontal className="w-3.5 h-3.5 text-[#5E6877]" />
          <span>对齐设置</span>
        </button>

        <button
          type="button"
          data-testid="toolbar-delete-selected"
          onClick={onDeleteSelected}
          disabled={batchRunning || batchSummary.selectedCount === 0}
          title={
            batchSummary.selectedCount > 0
              ? `批量删除已勾选的 ${batchSummary.selectedCount} 行素材`
              : '请先勾选要删除的素材行'
          }
          className="h-8 px-2 rounded-[6px] bg-[#FFFFFF] border border-[#DDE2EA] hover:bg-[#FEE2E2] hover:border-[#FCA5A5] hover:text-[#DC2626] disabled:opacity-45 disabled:hover:bg-[#FFFFFF] disabled:hover:border-[#DDE2EA] disabled:hover:text-[#5E6877] disabled:cursor-not-allowed text-[#5E6877] text-[12px] font-medium inline-flex items-center gap-1 whitespace-nowrap transition-colors cursor-pointer"
        >
          <Trash2 className="w-3.5 h-3.5" />
          {batchSummary.selectedCount > 0 && (
            <span className="font-mono-tabular text-[11px] font-semibold">
              {batchSummary.selectedCount}
            </span>
          )}
        </button>

        {batchRunning ? (
          <button
            type="button"
            data-testid="toolbar-start-batch"
            onClick={onStopBatch}
            className="h-8 px-3 xl:px-3.5 rounded-[6px] bg-[#EF4444] hover:bg-[#DC2626] text-white text-[12px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer"
          >
            <Square className="w-3.5 h-3.5 fill-current" />
            <span>停止批量</span>
          </button>
        ) : (
          <>
            <button
              type="button"
              data-testid="toolbar-start-new-batch"
              onClick={onStartNewBatch}
              disabled={batchSummary.runnableNewCount === 0}
              title="仅对齐尚未完成且含缅文的新任务行"
              className="h-8 px-2.5 rounded-[6px] bg-[#EFF6FF] border border-[#BFDBFE] hover:bg-[#DBEAFE] disabled:opacity-45 disabled:cursor-not-allowed text-[#1D4ED8] text-[12px] font-semibold inline-flex items-center gap-1 whitespace-nowrap transition-colors cursor-pointer"
            >
              <Play className="w-3 h-3 fill-current" />
              <span>
                对齐新任务
                {batchSummary.runnableNewCount > 0
                  ? ` (${batchSummary.runnableNewCount})`
                  : ''}
              </span>
            </button>

            <button
              type="button"
              data-testid="toolbar-start-batch"
              onClick={onStartBatch}
              disabled={batchSummary.runnableCount === 0}
              title={
                batchSummary.selectedCount > 0
                  ? '仅批量对齐当前勾选的行'
                  : '批量对齐列表中全部包含缅文的行'
              }
              className="h-8 px-2.5 xl:px-3 rounded-[6px] bg-[#2563EB] hover:bg-[#1D4ED8] disabled:bg-[#93C5FD] disabled:cursor-not-allowed text-white text-[12px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>
                {batchSummary.selectedCount > 0
                  ? `对齐所选 (${batchSummary.runnableCount})`
                  : '批量对齐全部'}
              </span>
            </button>
          </>
        )}

        <button
          type="button"
          data-testid="toolbar-export-batch"
          onClick={onExportBatch}
          disabled={batchSummary.exportableCount === 0}
          className="h-8 px-2 xl:px-2.5 rounded-[6px] bg-[#FFFFFF] border border-[#DDE2EA] hover:bg-[#EEF1F5] disabled:opacity-50 disabled:cursor-not-allowed text-[#1C2026] text-[12px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer"
        >
          <Download className="w-3.5 h-3.5 text-[#5E6877]" />
          <span>批量导出 SRT</span>
        </button>
      </div>
    </header>
  );
}
