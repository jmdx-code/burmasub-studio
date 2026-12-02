import { useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Cpu,
  Download,
  FolderOpen,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  ALIGNMENT_PRESETS,
  DEFAULT_APP_SETTINGS,
  type AlignmentSettings,
  type AppSettings,
  type ModelStatus,
  type PronunciationEntry,
} from '../../shared/types';
import { APP_NAME, APP_VERSION } from '../lib/app-meta';
import { formatBytes } from '../lib/cue-utils';

export type SettingsTab = 'alignment' | 'dictionary' | 'models' | 'export';

interface SettingsModalProps {
  initialTab: SettingsTab;
  settings: AppSettings;
  modelStatus: ModelStatus;
  onClose: () => void;
  onSaveSettings: (patch: Partial<AppSettings>) => Promise<AppSettings>;
  onResetDefaults: () => Promise<AppSettings>;
  onDownloadModels: () => Promise<void>;
  onVerifyModels: () => Promise<void>;
  onImportModels: () => Promise<void>;
  onOpenModelsDir: () => Promise<void>;
  onSelectOutputFolder: () => Promise<string | null>;
}

function NumberStepper({
  label,
  value,
  min,
  max,
  step,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (next: number) => void;
}) {
  const clamp = (v: number) => Math.min(max, Math.max(min, Math.round(v)));
  return (
    <div className="rounded-[6px] border border-[#DDE2EA] bg-[#FFFFFF] px-3 py-2 flex items-center justify-between gap-2">
      <span className="text-[12px] font-medium text-[#1C2026]">{label}</span>
      <div className="flex items-center gap-1 shrink-0">
        <button
          type="button"
          onClick={() => onChange(clamp(value - step))}
          className="w-7 h-7 rounded-[5px] bg-[#F5F7FA] border border-[#DDE2EA] hover:bg-[#EEF1F5] font-mono-tabular text-[13px] text-[#1C2026] cursor-pointer"
        >
          -
        </button>
        <input
          type="number"
          min={min}
          max={max}
          value={value}
          onChange={(e) => {
            const parsed = Number(e.target.value);
            if (Number.isFinite(parsed)) onChange(clamp(parsed));
          }}
          className="w-16 h-7 px-1.5 rounded-[5px] border border-[#DDE2EA] focus:border-[#2563EB] text-center font-mono-tabular text-[12px] font-semibold text-[#1C2026] outline-none"
        />
        <button
          type="button"
          onClick={() => onChange(clamp(value + step))}
          className="w-7 h-7 rounded-[5px] bg-[#F5F7FA] border border-[#DDE2EA] hover:bg-[#EEF1F5] font-mono-tabular text-[13px] text-[#1C2026] cursor-pointer"
        >
          +
        </button>
      </div>
    </div>
  );
}

export function SettingsModal({
  initialTab,
  settings,
  modelStatus,
  onClose,
  onSaveSettings,
  onResetDefaults,
  onDownloadModels,
  onVerifyModels,
  onImportModels,
  onOpenModelsDir,
  onSelectOutputFolder,
}: SettingsModalProps) {
  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab);
  const [alignment, setAlignment] = useState<AlignmentSettings>(() => ({
    ...settings.alignment,
  }));
  const [dictionary, setDictionary] = useState<PronunciationEntry[]>(() =>
    settings.pronunciationDict.map((e) => ({ ...e })),
  );
  const [exportPref, setExportPref] = useState(() => ({
    ...settings.export,
  }));
  const [saving, setSaving] = useState(false);

  const updateAlignmentField = <K extends keyof AlignmentSettings>(
    key: K,
    value: AlignmentSettings[K],
  ) => {
    setAlignment((prev) => ({
      ...prev,
      [key]: value,
      preset:
        key === 'skipLockedRows' ||
        key === 'ignoreParenthesizedNotes' ||
        key === 'reservedCpuCores' ||
        key === 'computeDevice'
          ? prev.preset
          : 'custom',
    }));
  };

  const applyAlignmentPreset = (preset: 'smooth' | 'tight') => {
    const base = ALIGNMENT_PRESETS[preset];
    setAlignment((prev) => ({
      ...base,
      skipLockedRows: prev.skipLockedRows,
      ignoreParenthesizedNotes: prev.ignoreParenthesizedNotes,
      reservedCpuCores: prev.reservedCpuCores,
      computeDevice: prev.computeDevice,
    }));
  };

  const addDictEntry = (pattern = '', replacement = '') => {
    const id = `dict_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    setDictionary((prev) => [
      ...prev,
      {
        id,
        pattern,
        replacement,
        enabled: true,
        isRegex: false,
        caseSensitive: false,
      },
    ]);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSaveSettings({
        alignment,
        pronunciationDict: dictionary.filter(
          (e) => e.pattern.trim().length > 0,
        ),
        export: exportPref,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    const reset = await onResetDefaults();
    setAlignment({ ...reset.alignment });
    setDictionary(reset.pronunciationDict.map((e) => ({ ...e })));
    setExportPref({ ...reset.export });
  };

  const engineRuntimeLabel = (() => {
    switch (modelStatus.activeExecutionProvider) {
      case 'dml':
        return 'ONNX Runtime · DirectML GPU';
      case 'coreml':
        return 'ONNX Runtime · CoreML GPU';
      case 'cuda':
        return 'ONNX Runtime · CUDA GPU';
      case 'cpu':
        return 'ONNX Runtime · CPU';
      default:
        return alignment.computeDevice === 'cpu'
          ? 'ONNX Runtime · CPU'
          : 'ONNX Runtime · GPU 优先';
    }
  })();

  // Dynamic schematic coordinates
  const onsetWidth = Math.min(80, Math.max(16, alignment.onsetBacktrackMs * 0.45));
  const tailWidth = Math.min(120, Math.max(20, alignment.tailHoldMs * 0.18));
  const gapWidth = Math.min(60, Math.max(10, alignment.minGapMs * 0.45));
  const greenBarX = 120 - onsetWidth;
  const speechStartX = 120;
  const speechEndX = 330;
  const redEndX = speechEndX + tailWidth;
  const nextWordX = redEndX + gapWidth;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="偏好设置与离线引擎"
      className="fixed inset-0 z-50 bg-[#1C2026]/40 flex items-center justify-center p-4"
    >
      <div className="w-full max-w-[960px] h-[84vh] max-h-[680px] rounded-[8px] bg-[#FFFFFF] border border-[#DDE2EA] shadow-xl flex flex-col overflow-hidden">
        {/* Modal Header */}
        <div className="h-14 shrink-0 bg-[#FFFFFF] border-b border-[#DDE2EA] px-5 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-[6px] bg-[#2563EB] text-white flex items-center justify-center">
              <SlidersHorizontal className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-[14px] font-semibold text-[#1C2026]">
                偏好设置与离线引擎
              </h2>
              <p className="text-[11px] text-[#5E6877]">
                {APP_NAME} v{APP_VERSION} · macOS &amp; Windows 跨平台离线字幕强制对齐配置
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="关闭设置"
            className="w-8 h-8 rounded-[6px] hover:bg-[#EEF1F5] text-[#5E6877] inline-flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body: Left Rail + Right Tab Content */}
        <div className="flex-1 min-h-0 flex">
          {/* Left Navigation Rail */}
          <aside className="w-52 shrink-0 bg-[#F5F7FA] border-r border-[#DDE2EA] p-3 flex flex-col justify-between">
            <nav className="space-y-1">
              <button
                type="button"
                onClick={() => setActiveTab('alignment')}
                className={`w-full px-3 py-2 rounded-[6px] text-[12px] font-medium flex items-center gap-2 cursor-pointer transition-colors ${
                  activeTab === 'alignment'
                    ? 'bg-[#2563EB] text-white'
                    : 'text-[#1C2026] hover:bg-[#EEF1F5]'
                }`}
              >
                <SlidersHorizontal className="w-4 h-4 shrink-0" />
                <span>时间轴对齐规则</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('dictionary')}
                className={`w-full px-3 py-2 rounded-[6px] text-[12px] font-medium flex items-center gap-2 cursor-pointer transition-colors ${
                  activeTab === 'dictionary'
                    ? 'bg-[#2563EB] text-white'
                    : 'text-[#1C2026] hover:bg-[#EEF1F5]'
                }`}
              >
                <BookOpen className="w-4 h-4 shrink-0" />
                <span>缅语读法词典</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('models')}
                className={`w-full px-3 py-2 rounded-[6px] text-[12px] font-medium flex items-center gap-2 cursor-pointer transition-colors ${
                  activeTab === 'models'
                    ? 'bg-[#2563EB] text-white'
                    : 'text-[#1C2026] hover:bg-[#EEF1F5]'
                }`}
              >
                <Cpu className="w-4 h-4 shrink-0" />
                <span>离线声学模型</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('export')}
                className={`w-full px-3 py-2 rounded-[6px] text-[12px] font-medium flex items-center gap-2 cursor-pointer transition-colors ${
                  activeTab === 'export'
                    ? 'bg-[#2563EB] text-white'
                    : 'text-[#1C2026] hover:bg-[#EEF1F5]'
                }`}
              >
                <Download className="w-4 h-4 shrink-0" />
                <span>批量导出偏好</span>
              </button>
            </nav>

            <div className="rounded-[6px] border border-[#DDE2EA] bg-[#FFFFFF] p-2.5 text-[11px]">
              <div className="flex items-center justify-between mb-1">
                <span className="text-[#5E6877]">引擎状态</span>
                <span
                  className={`inline-flex items-center gap-1 font-medium ${
                    modelStatus.ready ? 'text-[#15803D]' : 'text-[#B45309]'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      modelStatus.ready ? 'bg-[#22C55E]' : 'bg-[#F59E0B]'
                    }`}
                  />
                  {modelStatus.ready ? '离线就绪' : '待配置'}
                </span>
              </div>
              <p className="font-mono-tabular text-[10px] text-[#5E6877]">
                {engineRuntimeLabel}
              </p>
              <p className="font-mono-tabular text-[10px] text-[#94A3B8] mt-0.5">
                版本 v{APP_VERSION}
              </p>
            </div>
          </aside>

          {/* Right Tab Content */}
          <div className="flex-1 min-w-0 overflow-y-auto p-5 bg-[#FFFFFF]">
            {activeTab === 'alignment' && (
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-[14px] font-semibold text-[#1C2026]">
                      字幕边界与空音延伸规则
                    </h3>
                    <p className="text-[12px] text-[#5E6877]">
                      控制语音起止边缘回溯、句尾自然停留及相邻字幕防重叠安全间隔
                    </p>
                  </div>

                  <div className="inline-flex rounded-[6px] bg-[#F5F7FA] border border-[#DDE2EA] p-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => applyAlignmentPreset('smooth')}
                      className={`px-2.5 py-1 rounded-[4px] text-[11px] font-medium cursor-pointer ${
                        alignment.preset === 'smooth'
                          ? 'bg-[#2563EB] text-white'
                          : 'text-[#5E6877] hover:text-[#1C2026]'
                      }`}
                    >
                      短视频连贯型 (推荐)
                    </button>
                    <button
                      type="button"
                      onClick={() => applyAlignmentPreset('tight')}
                      className={`px-2.5 py-1 rounded-[4px] text-[11px] font-medium cursor-pointer ${
                        alignment.preset === 'tight'
                          ? 'bg-[#2563EB] text-white'
                          : 'text-[#5E6877] hover:text-[#1C2026]'
                      }`}
                    >
                      声学紧贴型
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setAlignment((prev) => ({ ...prev, preset: 'custom' }))
                      }
                      className={`px-2.5 py-1 rounded-[4px] text-[11px] font-medium cursor-pointer ${
                        alignment.preset === 'custom'
                          ? 'bg-[#2563EB] text-white'
                          : 'text-[#5E6877] hover:text-[#1C2026]'
                      }`}
                    >
                      自定义
                    </button>
                  </div>
                </div>

                {/* Live SVG Acoustic Boundary Schematic */}
                <div className="rounded-[8px] border border-[#232936] bg-[#14181F] p-3">
                  <div className="flex items-center justify-between font-mono-tabular text-[10px] text-[#94A3B8] mb-1.5">
                    <span>ACOUSTIC BOUNDARY SCHEMATIC</span>
                    <span>UNIT: MILLISECONDS (ms)</span>
                  </div>
                  <svg viewBox="0 0 600 96" className="w-full h-24">
                    {/* Baseline */}
                    <line
                      x1="16"
                      y1="54"
                      x2="584"
                      y2="54"
                      stroke="#232936"
                      strokeWidth="1"
                    />

                    {/* Cue shaded region */}
                    <rect
                      x={greenBarX}
                      y="22"
                      width={redEndX - greenBarX}
                      height="56"
                      fill="rgba(37, 99, 235, 0.16)"
                    />

                    {/* Active speech waveform */}
                    <polyline
                      fill="none"
                      stroke="#84CC16"
                      strokeWidth="1.8"
                      points={Array.from({ length: 42 })
                        .map((_, i) => {
                          const px =
                            speechStartX +
                            (i / 41) * (speechEndX - speechStartX);
                          const py =
                            54 + (i % 2 === 0 ? -1 : 1) * (8 + ((i * 7) % 16));
                          return `${px.toFixed(1)},${py.toFixed(1)}`;
                        })
                        .join(' ')}
                    />

                    {/* Next phrase dim waveform */}
                    <polyline
                      fill="none"
                      stroke="#64748B"
                      strokeWidth="1.4"
                      points={Array.from({ length: 12 })
                        .map((_, i) => {
                          const px = nextWordX + i * 5;
                          const py =
                            54 + (i % 2 === 0 ? -1 : 1) * (5 + ((i * 5) % 10));
                          return `${px.toFixed(1)},${py.toFixed(1)}`;
                        })
                        .join(' ')}
                    />

                    {/* Left onset backtrack bar */}
                    <line
                      x1={greenBarX}
                      y1="20"
                      x2={greenBarX}
                      y2="80"
                      stroke="#22C55E"
                      strokeWidth="3"
                    />
                    <text
                      x={greenBarX}
                      y="13"
                      fill="#4ADE80"
                      fontSize="10"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      起音回溯 (-{alignment.onsetBacktrackMs}ms)
                    </text>

                    {/* Speech label */}
                    <text
                      x={(speechStartX + speechEndX) / 2 - 28}
                      y="13"
                      fill="#A3E635"
                      fontSize="10"
                    >
                      完整发音区间
                    </text>

                    {/* Right tail hold bar */}
                    <line
                      x1={redEndX}
                      y1="20"
                      x2={redEndX}
                      y2="80"
                      stroke="#EF4444"
                      strokeWidth="2"
                      strokeDasharray="4 3"
                    />
                    <text
                      x={speechEndX + 4}
                      y="13"
                      fill="#FCA5A5"
                      fontSize="10"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      空音延伸 (+{alignment.tailHoldMs}ms)
                    </text>

                    {/* Safety gap annotation */}
                    <text
                      x={Math.min(430, redEndX + 4)}
                      y="91"
                      fill="#FBBF24"
                      fontSize="10"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      下句最小间隔 {alignment.minGapMs}ms (绝不重叠)
                    </text>
                  </svg>
                </div>

                {/* 4 Steppers */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <NumberStepper
                    label="起音前沿回溯 (ms)"
                    value={alignment.onsetBacktrackMs}
                    min={0}
                    max={500}
                    step={10}
                    onChange={(v) =>
                      updateAlignmentField('onsetBacktrackMs', v)
                    }
                  />
                  <NumberStepper
                    label="句尾空音延伸上限 (ms)"
                    value={alignment.tailHoldMs}
                    min={0}
                    max={2000}
                    step={20}
                    onChange={(v) => updateAlignmentField('tailHoldMs', v)}
                  />
                  <NumberStepper
                    label="与下句最小安全间隔 (ms)"
                    value={alignment.minGapMs}
                    min={0}
                    max={500}
                    step={5}
                    onChange={(v) => updateAlignmentField('minGapMs', v)}
                  />
                  <NumberStepper
                    label="短静音自动衔接阈值 (ms)"
                    value={alignment.bridgeGapMs}
                    min={0}
                    max={3000}
                    step={25}
                    onChange={(v) => updateAlignmentField('bridgeGapMs', v)}
                  />
                </div>

                <label className="rounded-[6px] border border-[#BFDBFE] bg-[#EFF6FF] px-3.5 py-2.5 flex items-center gap-2.5 text-[12px] text-[#1C2026] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={alignment.skipLockedRows}
                    onChange={(e) =>
                      updateAlignmentField('skipLockedRows', e.target.checked)
                    }
                    className="w-4 h-4 accent-[#2563EB] rounded cursor-pointer"
                  />
                  <span className="font-medium">
                    重新批量处理时自动跳过「已手动调整锁定」的行
                  </span>
                </label>

                <label className="rounded-[6px] border border-[#DDE2EA] bg-[#FFFFFF] px-3.5 py-2.5 flex items-center gap-2.5 text-[12px] text-[#1C2026] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={alignment.ignoreParenthesizedNotes}
                    onChange={(e) =>
                      updateAlignmentField(
                        'ignoreParenthesizedNotes',
                        e.target.checked,
                      )
                    }
                    className="w-4 h-4 accent-[#2563EB] rounded cursor-pointer"
                  />
                  <span className="font-medium">
                    对齐时忽略括号内经文章节/注释（导出仍完整保留；若音频实际读出章节名将自动延长字幕时长覆盖）
                  </span>
                </label>
              </div>
            )}

            {activeTab === 'dictionary' && (
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-[14px] font-semibold text-[#1C2026]">
                      缅语读法词典 (英文 / 专有名词音译映射)
                    </h3>
                    <p className="text-[12px] text-[#5E6877]">
                      仅作用于底层强对齐音素轨道；最终导出的 SRT 字幕仍原样保留您的展示文本。
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => addDictEntry('5G', 'ဖိုက်ဂျီ')}
                      className="h-7 px-2.5 rounded-[6px] bg-[#F5F7FA] border border-[#DDE2EA] hover:bg-[#EEF1F5] text-[11px] text-[#5E6877] cursor-pointer"
                    >
                      + 示例 5G
                    </button>
                    <button
                      type="button"
                      onClick={() => addDictEntry('', '')}
                      className="h-7 px-3 rounded-[6px] bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>添加词条</span>
                    </button>
                  </div>
                </div>

                <div className="rounded-[6px] border border-[#DDE2EA] overflow-hidden">
                  <table className="w-full border-collapse text-left">
                    <thead className="bg-[#EEF1F5] border-b border-[#DDE2EA] text-[11px] font-semibold text-[#5E6877]">
                      <tr>
                        <th className="py-2 px-3">原文匹配词 (Pattern)</th>
                        <th className="py-2 px-3">缅语读法替换 (Replacement)</th>
                        <th className="py-2 px-2 w-14 text-center">正则</th>
                        <th className="py-2 px-2 w-14 text-center">大小写</th>
                        <th className="py-2 px-2 w-14 text-center">启用</th>
                        <th className="py-2 px-2 w-12 text-center">操作</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#DDE2EA]">
                      {dictionary.length === 0 ? (
                        <tr>
                          <td
                            colSpan={6}
                            className="py-8 text-center text-[12px] text-[#5E6877]"
                          >
                            暂无自定义读法词条，点击右上角「添加词条」新增英文或缩写映射。
                          </td>
                        </tr>
                      ) : (
                        dictionary.map((entry) => (
                          <tr key={entry.id} className="bg-[#FFFFFF]">
                            <td className="p-2">
                              <input
                                type="text"
                                value={entry.pattern}
                                placeholder="如 iPhone / 5G / AI"
                                onChange={(e) =>
                                  setDictionary((prev) =>
                                    prev.map((item) =>
                                      item.id === entry.id
                                        ? { ...item, pattern: e.target.value }
                                        : item,
                                    ),
                                  )
                                }
                                className="w-full h-7 px-2 rounded-[5px] border border-[#DDE2EA] focus:border-[#2563EB] font-mono-tabular text-[12px] text-[#1C2026] outline-none"
                              />
                            </td>
                            <td className="p-2">
                              <input
                                type="text"
                                value={entry.replacement}
                                placeholder="如 အေအိုင်"
                                onChange={(e) =>
                                  setDictionary((prev) =>
                                    prev.map((item) =>
                                      item.id === entry.id
                                        ? {
                                            ...item,
                                            replacement: e.target.value,
                                          }
                                        : item,
                                    ),
                                  )
                                }
                                className="w-full h-7 px-2 rounded-[5px] border border-[#DDE2EA] focus:border-[#2563EB] font-myanmar text-[13px] text-[#1C2026] outline-none"
                              />
                            </td>
                            <td className="p-2 text-center">
                              <input
                                type="checkbox"
                                checked={Boolean(entry.isRegex)}
                                onChange={(e) =>
                                  setDictionary((prev) =>
                                    prev.map((item) =>
                                      item.id === entry.id
                                        ? { ...item, isRegex: e.target.checked }
                                        : item,
                                    ),
                                  )
                                }
                                className="w-3.5 h-3.5 accent-[#2563EB] cursor-pointer"
                              />
                            </td>
                            <td className="p-2 text-center">
                              <input
                                type="checkbox"
                                checked={Boolean(entry.caseSensitive)}
                                onChange={(e) =>
                                  setDictionary((prev) =>
                                    prev.map((item) =>
                                      item.id === entry.id
                                        ? {
                                            ...item,
                                            caseSensitive: e.target.checked,
                                          }
                                        : item,
                                    ),
                                  )
                                }
                                className="w-3.5 h-3.5 accent-[#2563EB] cursor-pointer"
                              />
                            </td>
                            <td className="p-2 text-center">
                              <input
                                type="checkbox"
                                checked={entry.enabled}
                                onChange={(e) =>
                                  setDictionary((prev) =>
                                    prev.map((item) =>
                                      item.id === entry.id
                                        ? { ...item, enabled: e.target.checked }
                                        : item,
                                    ),
                                  )
                                }
                                className="w-3.5 h-3.5 accent-[#2563EB] cursor-pointer"
                              />
                            </td>
                            <td className="p-2 text-center">
                              <button
                                type="button"
                                onClick={() =>
                                  setDictionary((prev) =>
                                    prev.filter((item) => item.id !== entry.id),
                                  )
                                }
                                className="w-7 h-7 rounded-[5px] hover:bg-[#FEE2E2] text-[#5E6877] hover:text-[#DC2626] inline-flex items-center justify-center cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {activeTab === 'models' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-[14px] font-semibold text-[#1C2026]">
                      离线声学模型与性能
                    </h3>
                    <p className="text-[12px] text-[#5E6877]">
                      模型目录：<span className="font-mono-tabular">{modelStatus.modelsDir}</span>
                    </p>
                  </div>
                  <span
                    className={`px-2.5 py-1 rounded-[5px] font-mono-tabular text-[11px] font-semibold ${
                      modelStatus.ready
                        ? 'bg-[#DCFCE7] text-[#15803D]'
                        : 'bg-[#FEF3C7] text-[#B45309]'
                    }`}
                  >
                    {modelStatus.ready
                      ? 'LOCAL MODEL STORE · VERIFIED'
                      : 'LOCAL MODEL STORE · INCOMPLETE'}
                  </span>
                </div>

                {modelStatus.downloading && (
                  <div className="rounded-[6px] border border-[#BFDBFE] bg-[#EFF6FF] p-3 space-y-1.5">
                    <div className="flex items-center justify-between text-[12px] text-[#1D4ED8] font-medium">
                      <span>正在下载离线声学模型包...</span>
                      <span className="font-mono-tabular">
                        {Math.round(modelStatus.downloadProgress ?? 0)}%
                      </span>
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-[#DBEAFE] overflow-hidden">
                      <div
                        className="h-full bg-[#2563EB] transition-all"
                        style={{
                          width: `${Math.min(100, Math.max(3, modelStatus.downloadProgress ?? 0))}%`,
                        }}
                      />
                    </div>
                  </div>
                )}

                {modelStatus.error && (
                  <div className="rounded-[6px] border border-[#FECACA] bg-[#FEE2E2] px-3 py-2 text-[12px] text-[#B91C1C]">
                    {modelStatus.error}
                  </div>
                )}

                <div className="space-y-2">
                  {/* MMS-FA */}
                  <div className="rounded-[6px] border border-[#DDE2EA] bg-[#FFFFFF] px-3.5 py-2.5 flex items-center justify-between gap-3">
                    <div>
                      <p className="text-[13px] font-medium text-[#1C2026]">
                        Meta MMS-300M 缅语句强对齐模型 (int8 ONNX
                        {modelStatus.mmsFa.sizeBytes > 0
                          ? ` · ${formatBytes(modelStatus.mmsFa.sizeBytes)}`
                          : ''}
                        )
                      </p>
                      <p className="font-mono-tabular text-[11px] text-[#5E6877]">
                        {modelStatus.mmsFa.path}
                      </p>
                    </div>
                    <span
                      className={`px-2.5 py-1 rounded-full text-[11px] font-medium shrink-0 ${
                        modelStatus.mmsFa.exists && modelStatus.mmsFa.vocabExists
                          ? 'bg-[#DCFCE7] text-[#15803D]'
                          : 'bg-[#FEF3C7] text-[#B45309]'
                      }`}
                    >
                      {modelStatus.mmsFa.exists && modelStatus.mmsFa.vocabExists
                        ? '● 已就绪 · 校验通过'
                        : '● 缺失模型或词表'}
                    </span>
                  </div>

                  {/* Silero VAD */}
                  <div className="rounded-[6px] border border-[#DDE2EA] bg-[#FFFFFF] px-3.5 py-2.5 flex items-center justify-between gap-3">
                    <div>
                      <p className="text-[13px] font-medium text-[#1C2026]">
                        Silero VAD v5 人声活动检测模型
                        {modelStatus.sileroVad.sizeBytes > 0
                          ? ` (${formatBytes(modelStatus.sileroVad.sizeBytes)})`
                          : ''}
                      </p>
                      <p className="font-mono-tabular text-[11px] text-[#5E6877]">
                        {modelStatus.sileroVad.path}
                      </p>
                    </div>
                    <span
                      className={`px-2.5 py-1 rounded-full text-[11px] font-medium shrink-0 ${
                        modelStatus.sileroVad.exists
                          ? 'bg-[#DCFCE7] text-[#15803D]'
                          : 'bg-[#FEF3C7] text-[#B45309]'
                      }`}
                    >
                      {modelStatus.sileroVad.exists ? '● 已就绪' : '● 缺失'}
                    </span>
                  </div>

                  {/* FFmpeg */}
                  <div className="rounded-[6px] border border-[#DDE2EA] bg-[#FFFFFF] px-3.5 py-2.5 flex items-center justify-between gap-3">
                    <div>
                      <p className="text-[13px] font-medium text-[#1C2026]">
                        内置 FFmpeg 跨平台音频引擎
                      </p>
                      <p className="font-mono-tabular text-[11px] text-[#5E6877]">
                        {modelStatus.ffmpeg.path ?? '当前平台原生二进制'}
                      </p>
                    </div>
                    <span
                      className={`px-2.5 py-1 rounded-full text-[11px] font-medium shrink-0 ${
                        modelStatus.ffmpeg.available
                          ? 'bg-[#DCFCE7] text-[#15803D]'
                          : 'bg-[#FEE2E2] text-[#B91C1C]'
                      }`}
                    >
                      {modelStatus.ffmpeg.available
                        ? '● 已就绪 (原生二进制)'
                        : '● 不可用'}
                    </span>
                  </div>
                </div>

                {/* Compute Acceleration Card */}
                <div className="rounded-[6px] border border-[#DDE2EA] bg-[#F5F7FA] px-3.5 py-2.5 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-[12px] font-semibold text-[#1C2026]">
                        MMS-FA 推理加速设备
                      </p>
                      <p className="text-[11px] text-[#5E6877]">
                        Windows 优先使用 DirectML 显卡加速，macOS 尝试 CoreML，无可用显卡或显存不足时自动无缝回退 CPU
                      </p>
                    </div>
                    <div className="inline-flex rounded-[6px] bg-[#FFFFFF] border border-[#DDE2EA] p-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          updateAlignmentField('computeDevice', 'auto')
                        }
                        className={`px-2.5 py-1 rounded-[4px] text-[11px] font-medium cursor-pointer ${
                          alignment.computeDevice === 'auto'
                            ? 'bg-[#2563EB] text-white'
                            : 'text-[#5E6877] hover:text-[#1C2026]'
                        }`}
                      >
                        自动 GPU 优先 (推荐)
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          updateAlignmentField('computeDevice', 'cpu')
                        }
                        className={`px-2.5 py-1 rounded-[4px] text-[11px] font-medium cursor-pointer ${
                          alignment.computeDevice === 'cpu'
                            ? 'bg-[#2563EB] text-white'
                            : 'text-[#5E6877] hover:text-[#1C2026]'
                        }`}
                      >
                        仅使用 CPU
                      </button>
                    </div>
                  </div>
                  {modelStatus.activeExecutionProvider && (
                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      <span className="px-2 py-0.5 rounded-[4px] bg-[#DCFCE7] text-[#15803D] font-mono-tabular font-medium">
                        当前已验证后端: {engineRuntimeLabel}
                      </span>
                      {modelStatus.executionFallbackReason && (
                        <span className="text-[#B45309] font-mono-tabular">
                          (已回退: {modelStatus.executionFallbackReason})
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {/* Model Actions & CPU Core Stepper */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {!modelStatus.ready && (
                      <button
                        type="button"
                        disabled={Boolean(modelStatus.downloading)}
                        onClick={() => void onDownloadModels()}
                        className="h-8 px-3 rounded-[6px] bg-[#2563EB] hover:bg-[#1D4ED8] disabled:bg-[#93C5FD] text-white text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>在线下载缺失模型</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void onImportModels()}
                      className="h-8 px-3 rounded-[6px] bg-[#FFFFFF] border border-[#DDE2EA] hover:bg-[#EEF1F5] text-[#1C2026] text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5 text-[#2563EB]" />
                      <span>导入离线模型包</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void onVerifyModels()}
                      className="h-8 px-3 rounded-[6px] bg-[#FFFFFF] border border-[#DDE2EA] hover:bg-[#EEF1F5] text-[#1C2026] text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5 text-[#5E6877]" />
                      <span>重新校验完整性</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void onOpenModelsDir()}
                      className="h-8 px-3 rounded-[6px] bg-[#FFFFFF] border border-[#DDE2EA] hover:bg-[#EEF1F5] text-[#1C2026] text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <FolderOpen className="w-3.5 h-3.5 text-[#5E6877]" />
                      <span>打开模型目录</span>
                    </button>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="text-[12px] text-[#5E6877]">
                      为前台交互保留 CPU 核心数:
                    </span>
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          updateAlignmentField(
                            'reservedCpuCores',
                            Math.max(0, alignment.reservedCpuCores - 1),
                          )
                        }
                        className="w-7 h-7 rounded-[5px] bg-[#F5F7FA] border border-[#DDE2EA] hover:bg-[#EEF1F5] font-mono-tabular text-[13px] cursor-pointer"
                      >
                        -
                      </button>
                      <span className="w-8 text-center font-mono-tabular text-[12px] font-semibold text-[#1C2026]">
                        {alignment.reservedCpuCores}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          updateAlignmentField(
                            'reservedCpuCores',
                            Math.min(16, alignment.reservedCpuCores + 1),
                          )
                        }
                        className="w-7 h-7 rounded-[5px] bg-[#F5F7FA] border border-[#DDE2EA] hover:bg-[#EEF1F5] font-mono-tabular text-[13px] cursor-pointer"
                      >
                        +
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'export' && (
              <div className="space-y-4">
                <div>
                  <h3 className="text-[14px] font-semibold text-[#1C2026]">
                    批量导出偏好
                  </h3>
                  <p className="text-[12px] text-[#5E6877]">
                    设置导出标准 SRT 字幕文件时的编码签名与目标路径策略
                  </p>
                </div>

                <label className="rounded-[6px] border border-[#DDE2EA] bg-[#FFFFFF] p-3.5 flex items-start gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={exportPref.utf8Bom}
                    onChange={(e) =>
                      setExportPref((p) => ({
                        ...p,
                        utf8Bom: e.target.checked,
                      }))
                    }
                    className="mt-0.5 w-4 h-4 accent-[#2563EB] rounded cursor-pointer"
                  />
                  <div>
                    <p className="text-[13px] font-medium text-[#1C2026]">
                      写入 UTF-8 BOM 头 (推荐)
                    </p>
                    <p className="text-[12px] text-[#5E6877]">
                      在文件头部写入 `\uFEFF`，确保 Windows 记事本、Premiere Pro 与剪映正确识别缅文 Unicode 字符。
                    </p>
                  </div>
                </label>

                <div className="rounded-[6px] border border-[#DDE2EA] bg-[#FFFFFF] p-3.5 space-y-3">
                  <label className="flex items-start gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={exportPref.autoWrapLines}
                      onChange={(e) =>
                        setExportPref((p) => ({
                          ...p,
                          autoWrapLines: e.target.checked,
                        }))
                      }
                      className="mt-0.5 w-4 h-4 accent-[#2563EB] rounded cursor-pointer"
                    />
                    <div>
                      <p className="text-[13px] font-medium text-[#1C2026]">
                        导出 SRT 自动折行（单条字幕自动分成 2～3 行显示）
                      </p>
                      <p className="text-[12px] text-[#5E6877]">
                        在音节安全与括号章节完整的前提下，将较长的单条字幕自动折成均衡的 2～3 行，便于视频画面居中排版。
                      </p>
                    </div>
                  </label>

                  {exportPref.autoWrapLines && (
                    <div className="pl-7">
                      <NumberStepper
                        label="单行上限音节数 (推荐 8～10)"
                        value={exportPref.maxLineSyllables}
                        min={4}
                        max={20}
                        step={1}
                        onChange={(v) =>
                          setExportPref((p) => ({ ...p, maxLineSyllables: v }))
                        }
                      />
                    </div>
                  )}
                </div>

                <div className="space-y-2.5">
                  <p className="text-[12px] font-semibold text-[#1C2026]">
                    SRT 输出位置
                  </p>

                  <label
                    className={`rounded-[6px] border p-3.5 flex items-start gap-3 cursor-pointer ${
                      exportPref.outputMode === 'alongside'
                        ? 'border-[#2563EB] bg-[#EFF6FF]/60'
                        : 'border-[#DDE2EA] bg-[#FFFFFF]'
                    }`}
                  >
                    <input
                      type="radio"
                      name="export-output-mode"
                      checked={exportPref.outputMode === 'alongside'}
                      onChange={() =>
                        setExportPref((p) => ({ ...p, outputMode: 'alongside' }))
                      }
                      className="mt-0.5 accent-[#2563EB] cursor-pointer"
                    />
                    <div>
                      <p className="text-[13px] font-medium text-[#1C2026]">
                        导出到原音视频同级目录
                      </p>
                      <p className="text-[12px] text-[#5E6877]">
                        在每个音视频文件的同级文件夹下生成同名 `.srt` 文件（例如 `ep01.mp4` → `ep01.srt`）。
                      </p>
                    </div>
                  </label>

                  <label
                    className={`rounded-[6px] border p-3.5 flex flex-col gap-2.5 cursor-pointer ${
                      exportPref.outputMode === 'folder'
                        ? 'border-[#2563EB] bg-[#EFF6FF]/60'
                        : 'border-[#DDE2EA] bg-[#FFFFFF]'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <input
                        type="radio"
                        name="export-output-mode"
                        checked={exportPref.outputMode === 'folder'}
                        onChange={() =>
                          setExportPref((p) => ({ ...p, outputMode: 'folder' }))
                        }
                        className="mt-0.5 accent-[#2563EB] cursor-pointer"
                      />
                      <div>
                        <p className="text-[13px] font-medium text-[#1C2026]">
                          统一导出到指定文件夹
                        </p>
                        <p className="text-[12px] text-[#5E6877]">
                          将所有批量生成的 SRT 集中保存到同一输出目录，方便统一交付。
                        </p>
                      </div>
                    </div>

                    <div className="pl-7 flex items-center gap-2">
                      <input
                        type="text"
                        value={exportPref.outputDir}
                        onChange={(e) =>
                          setExportPref((p) => ({
                            ...p,
                            outputDir: e.target.value,
                            outputMode: 'folder',
                          }))
                        }
                        placeholder="请选择或输入导出文件夹路径..."
                        className="flex-1 h-8 px-2.5 rounded-[6px] border border-[#DDE2EA] bg-[#FFFFFF] font-mono-tabular text-[12px] text-[#1C2026] outline-none"
                      />
                      <button
                        type="button"
                        onClick={async (e) => {
                          e.preventDefault();
                          const chosen = await onSelectOutputFolder();
                          if (chosen) {
                            setExportPref((p) => ({
                              ...p,
                              outputMode: 'folder',
                              outputDir: chosen,
                            }));
                          }
                        }}
                        className="h-8 px-3 rounded-[6px] bg-[#FFFFFF] border border-[#DDE2EA] hover:bg-[#EEF1F5] text-[#1C2026] text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                      >
                        <FolderOpen className="w-3.5 h-3.5 text-[#2563EB]" />
                        <span>选择文件夹</span>
                      </button>
                    </div>
                  </label>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="h-14 shrink-0 bg-[#F5F7FA] border-t border-[#DDE2EA] px-5 flex items-center justify-between">
          <button
            type="button"
            onClick={() => void handleReset()}
            className="text-[12px] font-medium text-[#5E6877] hover:text-[#1C2026] cursor-pointer"
          >
            恢复默认参数 ({DEFAULT_APP_SETTINGS.alignment.onsetBacktrackMs}ms /{' '}
            {DEFAULT_APP_SETTINGS.alignment.tailHoldMs}ms)
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-8 px-4 rounded-[6px] bg-[#FFFFFF] border border-[#DDE2EA] hover:bg-[#EEF1F5] text-[#1C2026] text-[12px] font-medium cursor-pointer"
            >
              取消
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="h-8 px-4 rounded-[6px] bg-[#2563EB] hover:bg-[#1D4ED8] disabled:bg-[#93C5FD] text-white text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>{saving ? '保存中...' : '保存设置'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
