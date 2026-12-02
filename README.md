# 批量对字幕-缅甸语版（BurmaSub Studio）

纯本地缅甸语字幕精准强制对齐桌面工作台（**Silero VAD** + **Meta MMS-FA INT8 ONNX**），无需云端 AI 接口或 API Key，支持批量音视频处理、Google 表格文案一键粘贴、缅文智能分行、可视化双轨时间轴微调与 `.srt` 一键批量导出。

## 核心特性

- **批量工作台（Spreadsheet + Timeline）**：一次拖入多个视频/音频文件，右侧对照行直接支持从 **Google 表格 / Excel** 多行多列粘贴（自动保留单元格内多行换行并剥离重复复制引号）。
- **纯本地语音强制对齐（Offline Forced Alignment）**：
  - 使用 **FFmpeg** 解码重采样（16kHz 单声道）；
  - 使用 **Silero VAD** 识别有效语音岛屿；
  - 使用 **MMS-FA（`onnxruntime-node` INT8）** 做音素级 CTC 强制对齐；
  - 内置边界精修（前探起音 `onsetBacktrackMs`、静音延展 `tailHoldMs`、防重叠 `minGapMs`、短停顿桥接 `bridgeGapMs`）。
- **专为缅甸语优化的文本双轨处理**：
  - 自动检测 Zawgyi 并转回标准 Unicode；
  - 显示轨保持原文不变，对齐轨自动清理标点/Emoji、展开缅文/阿拉伯数字与百分比、应用自定义发音词典并做 USC ISI `uroman` 转写；
  - 智能分行保证不拆碎叠字（`U+1039`）、杀音韵尾（含标准 `U+1037+U+103A`）、缅文数字与经文章节能号（如 `၉:၇`），避免开引号/句中 Emoji 悬停行尾。
- **可视化时间轴精调**：总览全项目多行波形与字幕块，支持缩放时间轴、拖拽起止边界、`Shift + 拖拽` 前后句联动微调、手工微调后自动锁定保护、即时音频试听。
- **一键导出标准 SRT**：支持一键导出当前行或全部已完成项目，默认带 UTF-8 BOM 以兼容 Windows 剪辑软件与播放器。

## 下载与安装（Releases）

前往本仓库的 [Releases 页面](https://github.com/jmdx-code/burmasub-studio/releases) 下载最新安装包：

- **Windows (x64)**：`BurmaSub-Studio-Setup-x.x.x-x64.exe`（安装版）或 `BurmaSub-Studio-x.x.x-win-x64.zip`（免安装压缩包，解压后双击 `批量对字幕-缅甸语版.exe`）
- **macOS (Apple Silicon `arm64`)**：`BurmaSub-Studio-x.x.x-mac-arm64.dmg`
  > 注意：由于未配置 Apple Developer 商业签名，macOS 首次打开若遇到“已损坏”或“无法验证开发者”提示，在终端执行以下命令解除隔离属性即可正常运行：
  > ```bash
  > xattr -cr "/Applications/批量对字幕-缅甸语版.app"
  > ```

## 首次启动与模型下载

为保持安装包精简，开源仓库与安装包内未捆绑 `~300MB` 模型权重。首次启动应用后：

1. 打开右上角 **「模型与设置」**；
2. 选择下载源（支持 **HuggingFace 官方源** 或 **HF-Mirror 国内加速镜像**，也可自动回退）；
3. 点击 **「下载并校验模型」**，软件会自动拉取并校验 SHA-256：
   - `mms-fa/model_int8.onnx`（317.3 MB）
   - `mms-fa/vocab.json`
   - `silero-vad/model.onnx`（2.2 MB）

下载校验通过后即可完全离线运行。

## 本地开发

环境要求：**Node.js >= 22**。

```bash
npm ci
npm run typecheck
npm test
npm run build
```

本地打包桌面端：

```bash
npm run package:dir   # 生成免安装目录
npm run package:win   # Windows 安装包 / 便携版
npm run package:mac   # macOS arm64 DMG
```

## 自动构建与发布（GitHub Actions）

- `.github/workflows/ci.yml`：每次推送到 `main` / `master` 或发起 PR 时，在 `windows-latest` 与 `macos-15` 上自动执行 `npm ci`、`npm run typecheck`、`npx vitest run` 与 `npm run build`。
- `.github/workflows/release.yml`：推送 `v*` 标签（例如 `git tag -a v0.1.0 -m "v0.1.0" && git push origin v0.1.0`）或在 Actions 页面手动触发 `workflow_dispatch`，自动构建 Windows x64（NSIS + Portable）与 macOS arm64（DMG）安装包，并发布到对应 GitHub Release。
