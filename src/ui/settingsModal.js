/**
 * @file Udseende (tema/skin/brand), HR-visning og Indstillinger-modal (Hardware, Udseende, Backup).
 * ARKITEKTUR-GRÆNSE (src/ui/): Kun DOM/UI-styring; persistens via settingsDomBridge og eksport via exportDownloads.
 */

import { invalidateThemeCache } from './chartCanvas.js';
import { getEl, getInput } from './dom.js';
import { exportFullBackupJson, importBackupJsonFile } from './exportDownloads.js';
import { drawLiveChart } from './liveChart.js';
import { saveSettingsFromDom } from './settingsDomBridge.js';
import { updateCalibrationUI } from './srmController.js';
import { drawStepStaircase, drawWorkoutProfile } from './stepChart.js';

/**
 * @typedef {{
 *   state: Record<string, any>,
 *   canvas: HTMLCanvasElement | null,
 *   stepCanvas: HTMLCanvasElement | null,
 *   updateLiveGearIndicator: () => void,
 *   onBackupImported: () => Promise<void>
 * }} SettingsModalContext
 */

/** @param {Pick<SettingsModalContext, 'state' | 'canvas' | 'stepCanvas'>} ctx */
export function applyAppearanceUI(ctx) {
  invalidateThemeCache();
  const theme = document.documentElement.getAttribute('data-theme') || 'dark';
  const skin = document.documentElement.getAttribute('data-skin') || 'lab';
  const brand = getInput('brandNameInput')?.value.trim() || 'SRM Lab';

  const brandTitle = getEl('brandTitleText');
  if (brandTitle) brandTitle.textContent = brand;

  const themeBtn = getEl('themeToggleBtn');
  if (themeBtn) themeBtn.textContent = theme === 'dark' ? '☀' : '☾';

  getEl('themeDarkBtn')?.classList.toggle('active', theme === 'dark');
  getEl('themeLightBtn')?.classList.toggle('active', theme === 'light');
  getEl('skinLabBtn')?.classList.toggle('active', skin === 'lab');
  getEl('skinSrmBtn')?.classList.toggle('active', skin === 'srm');

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    const bgCol =
      getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() ||
      'rgb(15, 23, 42)';
    metaTheme.setAttribute('content', bgCol);
  }

  if (ctx.canvas) {
    drawLiveChart(ctx.canvas, ctx.state.graphData, true, ctx.state);
  }
  if (!drawWorkoutProfile(ctx.stepCanvas, ctx.state)) {
    drawStepStaircase(ctx.stepCanvas, ctx.state);
  }
}

/** @param {Pick<SettingsModalContext, 'state' | 'canvas'>} ctx */
export function applyShowHrUI(ctx) {
  const toggle = getInput('showHrToggle');
  ctx.state.showHr = toggle ? toggle.checked : false;
  const hrCard = getEl('hrMetricCard');
  if (hrCard) hrCard.style.display = ctx.state.showHr ? 'block' : 'none';
  if (ctx.canvas) {
    drawLiveChart(ctx.canvas, ctx.state.graphData, true, ctx.state);
  }
}

/** @param {'hardware' | 'appearance' | 'backup'} tab */
function selectSettingsTab(tab) {
  getEl('sTabHardware')?.classList.toggle('active', tab === 'hardware');
  getEl('sTabAppearance')?.classList.toggle('active', tab === 'appearance');
  getEl('sTabBackup')?.classList.toggle('active', tab === 'backup');

  const pHw = getEl('sPanelHardware');
  const pApp = getEl('sPanelAppearance');
  const pBk = getEl('sPanelBackup');
  if (pHw) pHw.style.display = tab === 'hardware' ? 'block' : 'none';
  if (pApp) pApp.style.display = tab === 'appearance' ? 'block' : 'none';
  if (pBk) pBk.style.display = tab === 'backup' ? 'block' : 'none';
}

/** @param {SettingsModalContext} ctx */
export function initSettingsModal(ctx) {
  getEl('sTabHardware')?.addEventListener('click', () => selectSettingsTab('hardware'));
  getEl('sTabAppearance')?.addEventListener('click', () => selectSettingsTab('appearance'));
  getEl('sTabBackup')?.addEventListener('click', () => selectSettingsTab('backup'));

  const modal = getEl('settingsModal');
  getEl('settingsBtn')?.addEventListener('click', () => {
    const msg = getEl('backupStatusMsg');
    if (msg) msg.textContent = '';
    modal?.classList.add('open');
  });
  getEl('closeSettingsBtn')?.addEventListener('click', () => {
    modal?.classList.remove('open');
  });
  getEl('saveSettingsBtn')?.addEventListener('click', () => {
    saveSettingsFromDom();
    updateCalibrationUI(ctx.state);
    ctx.updateLiveGearIndicator();
    modal?.classList.remove('open');
  });
  getEl('resetSettingsBtn')?.addEventListener('click', () => {
    const setVal = (id, val) => {
      const inp = getInput(id);
      if (inp) inp.value = val;
    };
    setVal('baudRate', '19200');
    setVal('labelSlope', '20.82');
    setVal('wattScale', '1.000');
    setVal('cadDiv', '32');
    setVal('hrDiv', '32');
    setVal('gear12Ratio', '132.25');
    ctx.updateLiveGearIndicator();
    saveSettingsFromDom();
    updateCalibrationUI(ctx.state);
  });
  modal?.addEventListener('click', (e) => {
    if (e.target === modal) modal.classList.remove('open');
  });

  getEl('exportBackupBtn')?.addEventListener('click', () => {
    void exportFullBackupJson();
  });
  getEl('importBackupTriggerBtn')?.addEventListener('click', () => {
    getEl('importBackupFile')?.click();
  });
  getInput('importBackupFile')?.addEventListener('change', (e) => {
    const target = /** @type {HTMLInputElement | null} */ (e.target);
    const file = target?.files?.[0];
    if (file) {
      void importBackupJsonFile(file, ctx.onBackupImported);
    }
  });
}
