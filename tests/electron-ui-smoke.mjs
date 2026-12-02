import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';

const require = createRequire(import.meta.url);
const electronExecutablePath = require('electron');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');
const workspaceRoot = process.env.BURMASUB_E2E_ROOT
  ? path.resolve(process.env.BURMASUB_E2E_ROOT)
  : path.resolve(projectRoot, '..');

const PACKAGED_ONLY = process.argv.includes('--packaged-only');
const PACKAGED_EXE_PATH = path.join(
  projectRoot,
  'release',
  'win-unpacked',
  '批量对字幕-缅甸语版.exe',
);

const SAMPLE_DIR = process.env.BURMASUB_SAMPLE_DIR
  ? path.resolve(process.env.BURMASUB_SAMPLE_DIR)
  : path.join(workspaceRoot, '2026年12月2日');
const REAL_WAV_PATH = path.join(
  SAMPLE_DIR,
  'video-output-624BE016-B087-4CC2-B6B2-8F08ABAAEE68-1.wav',
);
const REAL_SRT_PATH = path.join(SAMPLE_DIR, '字幕.srt');
const MODELS_DIR = process.env.BURMASUB_MODELS_DIR
  ? path.resolve(process.env.BURMASUB_MODELS_DIR)
  : path.join(workspaceRoot, 'Toolkit_Burmese_Subtitle', 'models');

const ARTIFACT_DIR =
  process.env.BURMASUB_SCREENSHOT_DIR ||
  path.join(os.tmpdir(), 'burmasub-studio-smoke-artifacts');

function parseSrtTimeToMs(ts) {
  const m = /^(\d{2}):(\d{2}):(\d{2}),(\d{3})$/.exec(ts.trim());
  assert.ok(m, `Invalid SRT timestamp: ${ts}`);
  const h = Number(m[1]);
  const min = Number(m[2]);
  const s = Number(m[3]);
  const ms = Number(m[4]);
  return ((h * 60 + min) * 60 + s) * 1000 + ms;
}

function parseSrtBlocks(rawText) {
  const clean = rawText.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  const blocks = clean.split(/\n{2,}/);
  return blocks.map((block) => {
    const lines = block.split('\n');
    assert.ok(lines.length >= 3, `Malformed SRT block: ${block}`);
    const index = Number(lines[0].trim());
    const [startRaw, endRaw] = lines[1].split('-->').map((s) => s.trim());
    const startMs = parseSrtTimeToMs(startRaw);
    const endMs = parseSrtTimeToMs(endRaw);
    const text = lines.slice(2).join('\n');
    return { index, startRaw, endRaw, startMs, endMs, text };
  });
}

function escapeHtml(str) {
  return str
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

async function setWindowViewport(electronApp, page, width, height) {
  await page.setViewportSize({ width, height });
  await electronApp.evaluate(
    ({ BrowserWindow }, dims) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (!win) throw new Error('No BrowserWindow found');
      win.setContentSize(dims.width, dims.height);
    },
    { width, height },
  );
  await page.waitForTimeout(250);
  const actual = await page.evaluate(() => ({
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    dpr: window.devicePixelRatio,
  }));
  console.log(`Viewport ${width}x${height} -> actual:`, actual);
}

async function run() {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'burmasub-ui-smoke-'));
  const tempAppData = path.join(tempRoot, 'appdata');
  const tempLocalAppData = path.join(tempRoot, 'localappdata');
  const tempExportDir = path.join(tempRoot, 'exports');
  const tempWavPath = path.join(tempRoot, path.basename(REAL_WAV_PATH));
  await fs.mkdir(tempAppData, { recursive: true });
  await fs.mkdir(tempLocalAppData, { recursive: true });
  await fs.mkdir(tempExportDir, { recursive: true });
  await fs.copyFile(REAL_WAV_PATH, tempWavPath);
  await fs.mkdir(ARTIFACT_DIR, { recursive: true });

  const srtRaw = await fs.readFile(REAL_SRT_PATH, 'utf8');
  const gtCues = parseSrtBlocks(srtRaw);
  assert.equal(gtCues.length, 31, 'Expected 31 ground-truth cues');
  const blindLines = gtCues.map((c) => c.text);

  const consoleErrors = [];
  const pageErrors = [];

  const electronApp = await electron.launch({
    executablePath: PACKAGED_ONLY ? PACKAGED_EXE_PATH : electronExecutablePath,
    args: PACKAGED_ONLY ? [] : [path.join(projectRoot, 'dist', 'main', 'index.js')],
    cwd: projectRoot,
    env: {
      ...process.env,
      BURMASUB_MODELS_DIR: MODELS_DIR,
      APPDATA: tempAppData,
      LOCALAPPDATA: tempLocalAppData,
    },
  });

  try {
    const page = await electronApp.firstWindow();
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => {
      pageErrors.push(err.message || String(err));
    });

    await page.waitForLoadState('domcontentloaded');
    await setWindowViewport(electronApp, page, 1440, 900);

    const pkgRaw = await fs.readFile(path.join(projectRoot, 'package.json'), 'utf8');
    const pkgJson = JSON.parse(pkgRaw);
    const pkgVersion = pkgJson.version;
    const pkgProductName = pkgJson.productName || '批量对字幕-缅甸语版';

    // b) Empty state checks & 01-empty.png
    const modelBadge = page.getByRole('button', { name: /本地模型就绪 · 离线/ });
    await modelBadge.waitFor({ state: 'visible', timeout: 15000 });
    const versionBadge = page.getByTestId('app-version-badge');
    await versionBadge.waitFor({ state: 'visible', timeout: 5000 });
    const versionBadgeText = (await versionBadge.innerText()).trim();
    assert.equal(
      versionBadgeText,
      `v${pkgVersion}`,
      `Expected top toolbar version badge "v${pkgVersion}", got "${versionBadgeText}"`,
    );
    const pageTitle = await page.title();
    assert.equal(
      pageTitle,
      `${pkgProductName} v${pkgVersion}`,
      `Expected page title "${pkgProductName} v${pkgVersion}", got "${pageTitle}"`,
    );
    const resolvedUserData = await electronApp.evaluate(({ app }) => app.getPath('userData'));
    assert.equal(
      path.basename(resolvedUserData),
      'BurmaSub Studio',
      `Expected stable ASCII userData folder "BurmaSub Studio", got "${resolvedUserData}"`,
    );
    const fullBodyText = await page.locator('body').innerText();
    assert.ok(!fullBodyText.includes('CUDA_0'), 'Must not contain CUDA_0');
    const asideCount = await page.locator('aside').count();
    assert.equal(asideCount, 0, 'Must have NO left sidebar (<aside>)');

    if (PACKAGED_ONLY) {
      // Packaged smoke check: verify FFmpeg + ONNX unpacked native modules work end-to-end
      await electronApp.evaluate(({ dialog }, wavPath) => {
        dialog.showOpenDialog = async () => ({
          canceled: false,
          filePaths: [wavPath],
        });
      }, tempWavPath);
      await page.getByTestId('toolbar-import-files').click();
      await page.getByTestId('batch-row-0').waitFor({ state: 'visible', timeout: 10000 });
      await page.getByTestId('script-cell-0').fill(blindLines[0]);
      await page.getByTestId('toolbar-start-batch').click();
      await page.getByTestId('cue-row-0').waitFor({ state: 'visible', timeout: 120000 });
      assert.equal(consoleErrors.length, 0, `Packaged console errors: ${JSON.stringify(consoleErrors)}`);
      assert.equal(pageErrors.length, 0, `Packaged page errors: ${JSON.stringify(pageErrors)}`);
      console.log('PACKAGED WIN-UNPACKED EXE SMOKE CHECK PASSED!');
      return;
    }

    await page.screenshot({
      path: path.join(ARTIFACT_DIR, '01-empty.png'),
      fullPage: false,
    });
    console.log('Captured 01-empty.png');

    // c) Mock open dialog to load real WAV file + paste Google Sheets HTML table
    await electronApp.evaluate(({ dialog }, wavPath) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [wavPath],
      });
    }, tempWavPath);

    await page.getByTestId('toolbar-import-files').click();
    await page.getByTestId('batch-row-0').waitFor({ state: 'visible', timeout: 10000 });
    await page.getByTestId('script-cell-0').waitFor({ state: 'visible', timeout: 10000 });
    await page.getByTestId('waveform-canvas-0').waitFor({ state: 'visible', timeout: 10000 });

    // Wait for waveform extraction to complete (peaks loaded)
    await page.waitForTimeout(800);

    // Simulate pasting Google Sheets HTML table with 31 lines inside 1st <td> + 2nd dummy row <td>
    const singleCellHtmlLines = blindLines.map(escapeHtml).join('<br>');
    const googleSheetsHtml = `<table><tbody><tr><td>${singleCellHtmlLines}</td></tr><tr><td>DUMMY_ROW_2</td></tr></tbody></table>`;
    const plainFallback = `"${blindLines.join('\n').replaceAll('"', '""')}"\nDUMMY_ROW_2`;

    const scriptCell0 = page.getByTestId('script-cell-0');
    await scriptCell0.click();
    await scriptCell0.evaluate(
      (el, payload) => {
        const dt = new DataTransfer();
        dt.setData('text/html', payload.html);
        dt.setData('text/plain', payload.plain);
        const ev = new ClipboardEvent('paste', {
          clipboardData: dt,
          bubbles: true,
          cancelable: true,
        });
        el.dispatchEvent(ev);
      },
      { html: googleSheetsHtml, plain: plainFallback },
    );

    await page.waitForFunction(() => {
      const cell = document.querySelector('[data-testid="script-cell-0"]');
      return cell && cell.value.split('\n').filter((l) => l.trim()).length === 31;
    });

    const row0Text = await page.getByTestId('batch-row-0').innerText();
    assert.ok(row0Text.includes('31 行'), `Expected Row 1 to show 31 行, got: ${row0Text}`);

    // Verify Row 2 received only DUMMY_ROW_2 (zero row-splitting of the 31 lines!)
    await page.getByTestId('batch-row-1').waitFor({ state: 'visible', timeout: 5000 });
    const row1Val = await page.getByTestId('script-cell-1').inputValue();
    assert.equal(row1Val.trim(), 'DUMMY_ROW_2', 'Second row must receive DUMMY_ROW_2 intact');

    // Remove dummy row 2 so batch table holds the real media row cleanly
    await page.getByTestId('batch-row-1').getByTitle('移除此行').click();
    await page.getByTestId('batch-row-1').waitFor({ state: 'detached', timeout: 5000 });

    // d) Click toolbar-start-batch & wait for real ONNX alignment to complete
    await page.getByTestId('toolbar-start-batch').click();
    await page.getByTestId('cue-row-30').waitFor({ state: 'visible', timeout: 120000 });
    const alignedRow0Text = await page.getByTestId('batch-row-0').innerText();
    assert.ok(
      alignedRow0Text.includes('31 条字幕'),
      `Expected Row 1 to display 31 条字幕, got: ${alignedRow0Text}`,
    );

    // e) Verify 31 aligned cues in canvas + cue table, click Cue #10, nudge -50ms, check lock, Ctrl+Z rollback
    const cueRowCount = await page.locator('[data-testid^="cue-row-"]').count();
    assert.equal(cueRowCount, 31, `Expected 31 cue rows, got ${cueRowCount}`);

    // Check waveform canvas has non-zero dimensions and drawn pixels
    const canvasOk = await page.getByTestId('waveform-canvas-0').evaluate((canvas) => {
      if (!(canvas instanceof HTMLCanvasElement)) return false;
      if (canvas.width === 0 || canvas.height === 0) return false;
      const ctx = canvas.getContext('2d');
      if (!ctx) return false;
      const sample = ctx.getImageData(0, 0, Math.min(200, canvas.width), Math.min(80, canvas.height)).data;
      let nonBg = 0;
      for (let i = 0; i < sample.length; i += 4) {
        if (sample[i] !== 20 || sample[i + 1] !== 24 || sample[i + 2] !== 31) {
          nonBg++;
        }
      }
      return nonBg > 50;
    });
    assert.ok(canvasOk, 'Waveform canvas must be rendered with visible pixels');

    // Verify clicking cue rows or waveform cue blocks does NOT move the yellow playhead
    const canvasBoxForPlayhead = await page.getByTestId('waveform-canvas-0').boundingBox();
    assert.ok(canvasBoxForPlayhead, 'Waveform canvas boundingBox missing');
    await page.mouse.click(
      canvasBoxForPlayhead.x + canvasBoxForPlayhead.width * 0.55,
      canvasBoxForPlayhead.y + 8,
    );
    await page.waitForTimeout(100);
    const playheadBefore = (await page.getByTestId('waveform-playhead-0').innerText()).trim();
    console.log('Playhead after ruler click:', playheadBefore);
    assert.ok(
      !playheadBefore.includes('00:00.000'),
      `Expected non-zero playhead after clicking top ruler, got: ${playheadBefore}`,
    );

    const cue2StartMs = parseSrtTimeToMs(
      await page.getByTestId('cue-row-1').locator('td').nth(1).innerText(),
    );
    const cue2EndMs = parseSrtTimeToMs(
      await page.getByTestId('cue-row-1').locator('td').nth(2).innerText(),
    );
    const cue2MidMs = (cue2StartMs + cue2EndMs) / 2;
    if (cue2MidMs > 0 && cue2MidMs < 11500) {
      const cue2ClickX =
        canvasBoxForPlayhead.x + (cue2MidMs / 12000) * canvasBoxForPlayhead.width;
      await page.mouse.click(
        cue2ClickX,
        canvasBoxForPlayhead.y + canvasBoxForPlayhead.height * 0.55,
      );
      await page.waitForTimeout(80);
      const playheadAfterCanvasCueClick = (
        await page.getByTestId('waveform-playhead-0').innerText()
      ).trim();
      assert.equal(
        playheadAfterCanvasCueClick,
        playheadBefore,
        `Clicking waveform cue block must not move playhead (${playheadBefore} -> ${playheadAfterCanvasCueClick})`,
      );
    }

    await page.getByTestId('cue-row-9').click();
    await page.getByText('Cue #10 详细属性调整').waitFor({ state: 'visible', timeout: 5000 });
    await page.getByText('ID: 10/31').waitFor({ state: 'visible', timeout: 5000 });
    const playheadAfterRowClick = (
      await page.getByTestId('waveform-playhead-0').innerText()
    ).trim();
    assert.equal(
      playheadAfterRowClick,
      playheadBefore,
      `Clicking cue table row must not move playhead (${playheadBefore} -> ${playheadAfterRowClick})`,
    );

    const prevEndTime = await page.getByTestId('cue-row-8').locator('td').nth(2).innerText();
    const prevEndMs = parseSrtTimeToMs(prevEndTime);
    const startTimeBefore = await page.getByTestId('cue-row-9').locator('td').nth(1).innerText();
    const startMsBefore = parseSrtTimeToMs(startTimeBefore);

    await page.getByTestId('cue-nudge-start-minus').click();
    await page.waitForTimeout(100);

    const startTimeAfterNudge = await page.getByTestId('cue-row-9').locator('td').nth(1).innerText();
    const startMsAfterNudge = parseSrtTimeToMs(startTimeAfterNudge);
    const expectedClampedStart = Math.max(prevEndMs + 5, startMsBefore - 50);
    console.log(
      `Cue #10 -50ms nudge: before=${startMsBefore}ms, prevEnd=${prevEndMs}ms, after=${startMsAfterNudge}ms, expected=${expectedClampedStart}ms`,
    );
    assert.equal(
      startMsAfterNudge,
      expectedClampedStart,
      `Expected -50ms nudge clamped by minGapMs=5 (${startMsBefore} -> ${expectedClampedStart}), got ${startMsAfterNudge}`,
    );

    // Verify Shift+Wheel horizontal panning moves across the timeline without snapping back
    const timelineScrollSlider = page.getByTestId('batch-row-0').getByRole('slider', {
      name: '时间轴滚动条',
    });
    const scrollBefore = Number(await timelineScrollSlider.inputValue());
    const canvasBox = await page.getByTestId('waveform-canvas-0').boundingBox();
    assert.ok(canvasBox, 'Waveform canvas boundingBox missing');
    await page.mouse.move(canvasBox.x + canvasBox.width / 2, canvasBox.y + canvasBox.height / 2);
    await page.keyboard.down('Shift');
    await page.mouse.wheel(0, 600);
    await page.waitForTimeout(80);
    await page.mouse.wheel(0, 600);
    await page.keyboard.up('Shift');
    await page.waitForTimeout(260);
    const scrollAfterPan = Number(await timelineScrollSlider.inputValue());
    console.log(`Shift+Wheel horizontal pan: before=${scrollBefore}ms, after=${scrollAfterPan}ms`);
    assert.ok(
      scrollAfterPan > scrollBefore + 500,
      `Expected Shift+Wheel to pan timeline far right without snapping back (${scrollBefore} -> ${scrollAfterPan})`,
    );

    // Verify batch delete & new-task toolbar controls exist cleanly
    await page.getByTestId('toolbar-delete-selected').waitFor({ state: 'visible', timeout: 3000 });
    await page.getByTestId('toolbar-start-new-batch').waitFor({ state: 'visible', timeout: 3000 });

    const lockedBadgeVisible = await page
      .getByTestId('batch-row-0')
      .getByText('已手调锁定')
      .isVisible();
    console.log('Auto-lock after nudge (已手调锁定) visible:', lockedBadgeVisible);

    await page.keyboard.press('Control+z');
    await page.waitForTimeout(100);
    const startTimeAfterUndo = await page.getByTestId('cue-row-9').locator('td').nth(1).innerText();
    const startMsAfterUndo = parseSrtTimeToMs(startTimeAfterUndo);
    assert.equal(
      startMsAfterUndo,
      startMsBefore,
      `Expected Ctrl+Z to roll back startMs to ${startMsBefore}, got ${startMsAfterUndo}`,
    );

    // f) Drag Row 1 bottom vertical resize handle
    const row0Locator = page.getByTestId('batch-row-0');
    const row0BoxBefore = await row0Locator.boundingBox();
    assert.ok(row0BoxBefore, 'Row 0 boundingBox missing');
    const resizeHandle = row0Locator.locator('[title*="调整当前行高度"]');
    const handleBox = await resizeHandle.boundingBox();
    assert.ok(handleBox, 'Row resize handle boundingBox missing');
    await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2 + 56, {
      steps: 8,
    });
    await page.mouse.up();
    await page.waitForTimeout(150);
    const row0BoxAfter = await row0Locator.boundingBox();
    assert.ok(
      row0BoxAfter && row0BoxAfter.height > row0BoxBefore.height + 30,
      `Expected row height to increase cleanly (${row0BoxBefore.height} -> ${row0BoxAfter?.height})`,
    );

    // g) Open 文案清洗/分行 modal -> capture 04-cleaner-modal.png, close
    await page.getByTestId('toolbar-clean-script').click();
    const cleanerModal = page.getByRole('dialog', { name: '原始文案清洗与智能分行' });
    await cleanerModal.waitFor({ state: 'visible', timeout: 5000 });
    await page.waitForTimeout(200);
    await page.screenshot({
      path: path.join(ARTIFACT_DIR, '04-cleaner-modal.png'),
      fullPage: false,
    });
    console.log('Captured 04-cleaner-modal.png');
    await cleanerModal.getByRole('button', { name: '取消' }).click();
    await cleanerModal.waitFor({ state: 'detached', timeout: 5000 });

    // h) Open 对齐设置 modal -> capture 05-settings-modal.png, configure temp export folder & save
    await page.getByTestId('toolbar-settings').click();
    const settingsModal = page.getByRole('dialog');
    await settingsModal.waitFor({ state: 'visible', timeout: 5000 });
    await page.waitForTimeout(200);
    await page.screenshot({
      path: path.join(ARTIFACT_DIR, '05-settings-modal.png'),
      fullPage: false,
    });
    console.log('Captured 05-settings-modal.png');

    // Switch to export tab and point outputMode='folder' to tempExportDir so 2026年12月2日 stays untouched
    await settingsModal.getByRole('button', { name: /批量导出偏好/ }).click();
    const dirInput = settingsModal.getByPlaceholder('请选择或输入导出文件夹路径...');
    await dirInput.fill(tempExportDir);
    await settingsModal.getByRole('button', { name: '保存设置' }).click();
    await settingsModal.waitFor({ state: 'detached', timeout: 5000 });

    // Dismiss any active toast so Cue Detail Card is cleanly visible in screenshots
    const dismissBtn = page.getByRole('button', { name: '关闭提示' });
    if (await dismissBtn.isVisible().catch(() => false)) {
      await dismissBtn.click();
      await page.waitForTimeout(100);
    }

    // Verify detail card action buttons are visible without scrolling
    await page.getByRole('button', { name: /试听本句/ }).waitFor({ state: 'visible', timeout: 3000 });
    await page.getByRole('button', { name: /紧贴下句前/ }).waitFor({ state: 'visible', timeout: 3000 });

    // i) Capture 02-main-1440x900.png and 03-main-1280x800.png with zero horizontal overflow
    await setWindowViewport(electronApp, page, 1440, 900);
    const overflow1440 = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    assert.ok(
      overflow1440.scrollWidth <= overflow1440.innerWidth,
      `1440x900 horizontal overflow: ${JSON.stringify(overflow1440)}`,
    );
    await page.screenshot({
      path: path.join(ARTIFACT_DIR, '02-main-1440x900.png'),
      fullPage: false,
    });
    console.log('Captured 02-main-1440x900.png');

    await setWindowViewport(electronApp, page, 1280, 800);
    const overflow1280 = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    assert.ok(
      overflow1280.scrollWidth <= overflow1280.innerWidth,
      `1280x800 horizontal overflow: ${JSON.stringify(overflow1280)}`,
    );
    await page.screenshot({
      path: path.join(ARTIFACT_DIR, '03-main-1280x800.png'),
      fullPage: false,
    });
    console.log('Captured 03-main-1280x800.png');

    // j) Trigger real .srt export via cue-export-current -> verify exported .srt in tempExportDir
    await page.getByTestId('cue-export-current').click();
    const expectedSrtPath = path.join(
      tempExportDir,
      'video-output-624BE016-B087-4CC2-B6B2-8F08ABAAEE68-1.srt',
    );
    for (let i = 0; i < 30; i++) {
      try {
        await fs.access(expectedSrtPath);
        break;
      } catch {
        await page.waitForTimeout(100);
      }
    }
    const exportedSrt = await fs.readFile(expectedSrtPath, 'utf8');
    const exportedCues = parseSrtBlocks(exportedSrt);
    assert.equal(exportedCues.length, 31, `Expected 31 exported SRT cues, got ${exportedCues.length}`);
    for (let i = 0; i < exportedCues.length; i++) {
      const c = exportedCues[i];
      assert.equal(c.index, i + 1, `Cue index mismatch at ${i}`);
      assert.ok(c.startMs < c.endMs, `Cue ${i + 1} startMs >= endMs`);
      if (i > 0) {
        const prev = exportedCues[i - 1];
        assert.ok(
          prev.endMs < c.startMs,
          `Overlap or zero-gap at cue ${i} -> ${i + 1}: prev.endMs=${prev.endMs}, curr.startMs=${c.startMs}`,
        );
      }
    }
    for (const emoji of ['🎆', '👇', '🌟', '🙏']) {
      assert.ok(exportedSrt.includes(emoji), `Exported SRT missing emoji ${emoji}`);
    }

    assert.equal(consoleErrors.length, 0, `Console errors detected: ${JSON.stringify(consoleErrors)}`);
    assert.equal(pageErrors.length, 0, `Page errors detected: ${JSON.stringify(pageErrors)}`);
    assert.ok(lockedBadgeVisible, 'Expected Row 1 to auto-lock (已手调锁定) after manual -50ms nudge');

    console.log('ALL ELECTRON UI SMOKE CHECKS PASSED!');
  } finally {
    await electronApp.close().catch(() => undefined);
    await fs.rm(tempRoot, { recursive: true, force: true }).catch(() => undefined);
  }
}

run().catch((err) => {
  console.error('ELECTRON UI SMOKE FAILED:', err);
  process.exit(1);
});
