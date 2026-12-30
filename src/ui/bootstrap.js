import {
  clearActiveDraft,
  getActiveDraft,
  getAllTestRecords,
  saveActiveDraft,
  saveTestRecord,
} from '../data/localTestDb.js';
import { encodeFITBytes, serializeSamplesToCSV } from '../domain/fitEncoder.js';
import { createSrmSerialTransport } from '../hardware/srmSerialTransport.js';
import { startSrmSimulator } from '../hardware/srmSimulator.js';
import { createInitialLabState } from '../state/labState.js';
import { drawLiveChart, scheduleLiveChartDraw, updateTargetAccuracyUI } from './liveChart.js';
import {
  bindImportAndStepperControls,
  bindPerfProtocolControls,
  bindStepProtocolControls,
} from './protocolBindings.js';

let initialized = false;
/** @type {Array<Record<string, any>>} */
let cachedRecords = [];
/** @type {Record<string, any> | null} */
let selectedRecord = null;
/** @type {string[]} */
let compareSelectedIds = [];
/** @type {Array<{ w: number, c: number, t: number, hr: number, marker?: string }>} */
const liveSeries = [];

/** @param {string} id */
function getEl(id) {
  return typeof document !== 'undefined' ? document.getElementById(id) : null;
}

/** @param {string} id */
function getInput(id) {
  return /** @type {HTMLInputElement | null} */ (getEl(id));
}

/**
 * @param {HTMLElement | null} el
 * @param {boolean} disabled
 */
function setDisabled(el, disabled) {
  if (!el) return;
  /** @type {HTMLButtonElement} */ (el).disabled = disabled;
}

/** @param {string} msg */
function showError(msg) {
  const banner = getEl('errorBanner') || getEl('errBanner');
  const textEl = getEl('errorText') || getEl('errText') || banner;
  if (textEl) textEl.textContent = msg;
  if (banner) banner.style.display = msg ? '' : 'none';
}

/**
 * @param {BlobPart} content
 * @param {string} filename
 * @param {string} mimeType
 */
function triggerDownload(content, filename, mimeType) {
  if (typeof document === 'undefined') return;
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 500);
}

/**
 * @param {string} filename
 * @param {import('../types.js').ErgometerSample[]} samples
 */
function downloadCSV(filename, samples) {
  triggerDownload(serializeSamplesToCSV(samples), filename, 'text/csv;charset=utf-8');
}

/**
 * @param {string} filename
 * @param {Record<string, any>} record
 */
function downloadTestJSON(filename, record) {
  triggerDownload(JSON.stringify(record, null, 2), filename, 'application/json;charset=utf-8');
}

/**
 * @param {string} filename
 * @param {Parameters<typeof encodeFITBytes>[0]} record
 */
function downloadFIT(filename, record) {
  const bytes = encodeFITBytes(record);
  triggerDownload(
    /** @type {BlobPart} */ (/** @type {unknown} */ (bytes)),
    filename,
    'application/octet-stream'
  );
}

/**
 * @param {ReturnType<typeof createInitialLabState>} state
 * @param {boolean} connected
 * @param {string} label
 */
function setConnectionUi(state, connected, label) {
  state.connected = connected;
  const idleGroup = getEl('connIdleGroup');
  const activeGroup = getEl('connActiveGroup');
  const statusEl = getEl('connStatusText') || getEl('statusText');
  if (idleGroup) idleGroup.style.display = connected ? 'none' : '';
  if (activeGroup) activeGroup.style.display = connected ? '' : 'none';
  if (statusEl) statusEl.textContent = label;
}

/** @param {ReturnType<typeof createInitialLabState>} state */
function syncRecordingUi(state) {
  const isRec = Boolean(state.recording);
  setDisabled(getEl('recStartBtn'), isRec);
  setDisabled(getEl('recStopBtn'), !isRec);
  setDisabled(getEl('addMarkerBtn'), !isRec);
  const badge = getEl('recStatusBadge') || getEl('recDot');
  if (badge) badge.classList.toggle('active', isRec);
  const markerCountEl = getEl('markerCount') || getEl('recMarkerCount');
  if (markerCountEl) markerCountEl.textContent = String(state.markers.length);
  const sampleCountEl = getEl('sampleCount');
  if (sampleCountEl) sampleCountEl.textContent = String(state.samples.length);
}

/**
 * @param {any} state
 * @param {number} watts
 * @param {number} cad
 * @param {number} hr
 */
function onSimulatorMetric(state, watts, cad, hr) {
  const w = Math.max(0, Math.round(Number(watts) || 0));
  const c = Math.max(0, Math.round(Number(cad) || 0));
  const h = Math.max(0, Math.round(Number(hr) || 0));

  state.wattsDisplay = w;
  state.cadence = c;
  state.heartRate = h;
  if (w > (state.peakWatts || 0)) state.peakWatts = w;

  const mWatts = getEl('mWatt') || getEl('mWatts') || getEl('liveWatts');
  const mCad = getEl('mCadence') || getEl('mCad') || getEl('liveCadence');
  const mHr = getEl('mHr') || getEl('mHR') || getEl('liveHr');
  if (mWatts) mWatts.textContent = String(w);
  if (mCad) mCad.textContent = String(c);
  if (mHr) mHr.textContent = h > 0 ? String(h) : '--';

  liveSeries.push({ w, c, t: state.mode === 'ERG' ? Number(state.targetWatts) || 0 : 0, hr: h });
  if (liveSeries.length > 240) liveSeries.shift();
  const chartCanvas = /** @type {HTMLCanvasElement | null} */ (getEl('chart'));
  scheduleLiveChartDraw(chartCanvas, liveSeries, true, state);
  updateTargetAccuracyUI(state);

  if (state.recording) {
    const now = Date.now();
    const elapsedS = Number(((now - (state.recStartTime || now)) / 1000).toFixed(2));
    state.samples.push(
      /** @type {import('../types.js').ErgometerSample} */ (
        /** @type {unknown} */ ({
          timestamp_ms: now,
          elapsed_s: elapsedS,
          step_elapsed_s: state.stepSecElapsedInStage || 0,
          mode: state.mode || 'ERG',
          watts: w,
          cadence: c,
          hr: h,
          target_watts: state.targetWatts || 0,
          brake: state.manualBrake || 0,
          stage: state.stepStage || 0,
        })
      )
    );
    const sampleCountEl = getEl('sampleCount');
    if (sampleCountEl) sampleCountEl.textContent = String(state.samples.length);
  }
}

/** @param {Array<Record<string, any>>} records */
function renderTestsTable(records) {
  cachedRecords = Array.isArray(records) ? records : [];
  const wrap = getEl('testsTableWrap');
  if (!wrap) return;

  if (cachedRecords.length === 0) {
    wrap.innerHTML = '<p class="muted">Ingen gemte tests endnu.</p>';
    return;
  }

  const rowsHtml = cachedRecords
    .map((rec, idx) => {
      const id = String(rec.id ?? idx);
      const checked = compareSelectedIds.includes(id) ? 'checked' : '';
      const name = String(rec.name || `Test #${idx + 1}`);
      const avg = Math.round(Number(rec.avgWatts) || 0);
      const peak = Math.round(Number(rec.peakWatts) || 0);
      const dur = Number(rec.durationS) || 0;
      return `<tr>
        <td><input type="checkbox" data-action="cmp" data-id="${id}" ${checked} /></td>
        <td>${name}</td>
        <td>${dur}s</td>
        <td>${avg} W</td>
        <td>${peak} W</td>
        <td><button type="button" data-action="open" data-idx="${idx}">Åbn</button></td>
      </tr>`;
    })
    .join('');

  wrap.innerHTML = `<table class="tests-table">
    <thead><tr><th>Sammenlign</th><th>Navn</th><th>Varighed</th><th>Gns</th><th>Peak</th><th>Handling</th></tr></thead>
    <tbody>${rowsHtml}</tbody>
  </table>`;
}

/** @param {Record<string, any>} rec */
function openRecordDetail(rec) {
  selectedRecord = rec;
  const modal =
    getEl('selectedTestDetail') ||
    getEl('testDetailModal') ||
    getEl('testDetailPanel') ||
    getEl('detailPanel');
  if (modal) {
    modal.style.display = 'block';
    modal.hidden = false;
  }
  const titleEl = getEl('detailTitle') || getEl('testDetailTitle');
  if (titleEl) titleEl.textContent = String(rec.name || 'Testdetaljer');
}

/** @param {'ERG' | 'STEP' | 'IMPORT' | 'PERF' | 'MANUAL' | 'FREE'} activeMode */
function activateControlTab(activeMode) {
  /** @type {Array<[string, string, 'ERG' | 'STEP' | 'IMPORT' | 'PERF' | 'MANUAL' | 'FREE']>} */
  const tabs = [
    ['tabErg', 'panelErg', 'ERG'],
    ['tabStep', 'panelStep', 'STEP'],
    ['tabImport', 'panelImport', 'IMPORT'],
    ['tabPerf', 'panelPerf', 'PERF'],
    ['tabManual', 'panelManual', 'MANUAL'],
    ['tabFree', 'panelFree', 'FREE'],
  ];
  for (const [tabId, panelId, mode] of tabs) {
    const isMatch = mode === activeMode;
    getEl(tabId)?.classList.toggle('active', isMatch);
    const panel = getEl(panelId);
    if (panel) {
      panel.style.display = isMatch ? '' : 'none';
      panel.hidden = !isMatch;
    }
  }
}

/** @param {'live' | 'tests'} view */
async function switchMainView(view) {
  const isTests = view === 'tests';
  getEl('navLiveBtn')?.classList.toggle('active', !isTests);
  getEl('navTestsBtn')?.classList.toggle('active', isTests);

  const liveView = getEl('viewLive') || getEl('liveView');
  const testsView = getEl('viewTests') || getEl('testsView');
  if (liveView) liveView.style.display = isTests ? 'none' : '';
  if (testsView) testsView.style.display = isTests ? '' : 'none';

  if (isTests) {
    const records = await getAllTestRecords();
    const navCount = getEl('navTestCount');
    if (navCount) navCount.textContent = String(records.length);
    renderTestsTable(records);
  }
}

function exposeWindowStorageBridge() {
  if (typeof window === 'undefined') return;
  const win = /** @type {Window & { SRM?: Record<string, any> }} */ (window);
  win.SRM = win.SRM || {};
  win.SRM.storage = Object.assign({}, win.SRM.storage, {
    saveActiveDraft,
    getActiveDraft,
    clearActiveDraft,
    getAllTestRecords,
    saveTestRecord,
  });
}

/**
 * @param {ReturnType<typeof createInitialLabState>} state
 * @param {ReturnType<typeof createSrmSerialTransport>} transport
 */
function bindConnectionControls(state, transport) {
  const stopTimers = () => {
    state.simulating = false;
    if (state.simTimer) {
      clearTimeout(state.simTimer);
      state.simTimer = null;
    }
  };

  const simBtn = getEl('simBtn');
  if (simBtn && !simBtn.dataset.esmBound) {
    simBtn.dataset.esmBound = '1';
    simBtn.addEventListener('click', () => {
      stopTimers();
      startSrmSimulator(state, {
        getGear12RefRatio: () => Number(getInput('gear12Ratio')?.value) || 2.5,
        setStatus: (connected, label) => setConnectionUi(state, connected, label),
        updateCalibrationUI: () => {},
        onMetric: (watts, cad, hr) => onSimulatorMetric(state, watts, cad, hr),
      });
    });
  }

  const connectBtn = getEl('connectBtn');
  if (connectBtn && !connectBtn.dataset.esmBound) {
    connectBtn.dataset.esmBound = '1';
    connectBtn.addEventListener('click', async () => {
      showError('');
      try {
        const baud = Number(getInput('baudRate')?.value) || 19200;
        await transport.connect(baud);
        setConnectionUi(state, true, 'Forbundet (SRM)');
      } catch (err) {
        const e = /** @type {Error & { name?: string }} */ (err);
        if (e?.name !== 'NotFoundError') showError(e?.message || String(err));
        setConnectionUi(state, false, 'Afbrudt');
      }
    });
  }

  const disconnectBtn = getEl('disconnectBtn');
  if (disconnectBtn && !disconnectBtn.dataset.esmBound) {
    disconnectBtn.dataset.esmBound = '1';
    disconnectBtn.addEventListener('click', async () => {
      stopTimers();
      await transport.disconnect();
      setConnectionUi(state, false, 'Afbrudt');
    });
  }
}

/** @param {ReturnType<typeof createInitialLabState>} state */
function bindRecordingControls(state) {
  const recStartBtn = getEl('recStartBtn');
  if (recStartBtn && !recStartBtn.dataset.esmBound) {
    recStartBtn.dataset.esmBound = '1';
    recStartBtn.addEventListener('click', () => {
      state.recording = true;
      state.recStartTime = Date.now();
      state.samples = [];
      state.markers = [];
      syncRecordingUi(state);
    });
  }

  const addMarkerBtn = getEl('addMarkerBtn');
  if (addMarkerBtn && !addMarkerBtn.dataset.esmBound) {
    addMarkerBtn.dataset.esmBound = '1';
    addMarkerBtn.addEventListener('click', () => {
      if (!state.recording) return;
      state.markers.push(
        /** @type {import('../types.js').TestMarker} */ (
          /** @type {unknown} */ ({
            watts: state.wattsDisplay || 0,
            label: `Markør ${state.markers.length + 1}`,
          })
        )
      );
      syncRecordingUi(state);
    });
  }

  const recStopBtn = getEl('recStopBtn');
  if (recStopBtn && !recStopBtn.dataset.esmBound) {
    recStopBtn.dataset.esmBound = '1';
    recStopBtn.addEventListener('click', async () => {
      state.recording = false;
      const name = getInput('testNameInput')?.value?.trim() || 'Test';
      const samples = state.samples.slice();
      const peakWatts = samples.reduce((m, s) => Math.max(m, Number(s.watts) || 0), 0);
      const avgWatts = samples.length
        ? Math.round(samples.reduce((sum, s) => sum + (Number(s.watts) || 0), 0) / samples.length)
        : 0;
      await saveTestRecord(
        /** @type {any} */ ({
          name,
          testType: state.currentTestType || 'GENERAL',
          createdAt: state.recStartTime || Date.now(),
          durationS: Number(((Date.now() - (state.recStartTime || Date.now())) / 1000).toFixed(1)),
          avgWatts,
          peakWatts,
          sampleCount: samples.length,
          markers: state.markers.slice(),
          samples,
        })
      );
      await clearActiveDraft();
      const records = await getAllTestRecords();
      const navCount = getEl('navTestCount');
      if (navCount) navCount.textContent = String(records.length);
      renderTestsTable(records);
      syncRecordingUi(state);
    });
  }
}

function bindArchiveAndExportControls() {
  const testsWrap = getEl('testsTableWrap');
  if (testsWrap && !testsWrap.dataset.esmBound) {
    testsWrap.dataset.esmBound = '1';
    testsWrap.addEventListener('change', (e) => {
      const target = /** @type {HTMLInputElement | null} */ (e.target);
      if (!target || target.dataset.action !== 'cmp') return;
      const id = target.dataset.id || '';
      if (target.checked) {
        if (!compareSelectedIds.includes(id)) compareSelectedIds.push(id);
        if (compareSelectedIds.length > 2) compareSelectedIds.shift();
      } else {
        compareSelectedIds = compareSelectedIds.filter((x) => x !== id);
      }
      const panel = getEl('compareTestsPanel');
      if (panel) panel.style.display = compareSelectedIds.length === 2 ? '' : 'none';
    });
    testsWrap.addEventListener('click', (e) => {
      const elTarget = /** @type {HTMLElement | null} */ (e.target);
      const btn = /** @type {HTMLButtonElement | null} */ (
        elTarget?.closest?.('button[data-action="open"]')
      );
      if (!btn) return;
      const idx = Number(btn.dataset.idx);
      const rec = Number.isFinite(idx) ? cachedRecords[idx] : null;
      if (rec) openRecordDetail(rec);
    });
  }

  const fitBtn = getEl('detailExportFitBtn');
  if (fitBtn && !fitBtn.dataset.esmBound) {
    fitBtn.dataset.esmBound = '1';
    fitBtn.addEventListener('click', () => {
      if (!selectedRecord) return;
      downloadFIT(`${selectedRecord.name || 'test'}.fit`, /** @type {any} */ (selectedRecord));
    });
  }

  const jsonBtn = getEl('detailExportJsonBtn');
  if (jsonBtn && !jsonBtn.dataset.esmBound) {
    jsonBtn.dataset.esmBound = '1';
    jsonBtn.addEventListener('click', () => {
      if (!selectedRecord) return;
      downloadTestJSON(
        `${selectedRecord.name || 'test'}.json`,
        /** @type {any} */ (selectedRecord)
      );
    });
  }

  const csvBtn = getEl('detailExportCsvBtn');
  if (csvBtn && !csvBtn.dataset.esmBound) {
    csvBtn.dataset.esmBound = '1';
    csvBtn.addEventListener('click', () => {
      if (!selectedRecord) return;
      downloadCSV(`${selectedRecord.name || 'test'}.csv`, selectedRecord.samples || []);
    });
  }
}

/** @param {ReturnType<typeof createInitialLabState>} state */
function bindNavigationAndModeTabs(state) {
  const navLiveBtn = getEl('navLiveBtn');
  if (navLiveBtn && !navLiveBtn.dataset.esmBound) {
    navLiveBtn.dataset.esmBound = '1';
    navLiveBtn.addEventListener('click', () => void switchMainView('live'));
  }

  const navTestsBtn = getEl('navTestsBtn');
  if (navTestsBtn && !navTestsBtn.dataset.esmBound) {
    navTestsBtn.dataset.esmBound = '1';
    navTestsBtn.addEventListener('click', () => void switchMainView('tests'));
  }

  /** @type {Array<[string, 'ERG' | 'STEP' | 'IMPORT' | 'PERF' | 'MANUAL' | 'FREE']>} */
  const tabMap = [
    ['tabErg', 'ERG'],
    ['tabStep', 'STEP'],
    ['tabImport', 'IMPORT'],
    ['tabPerf', 'PERF'],
    ['tabManual', 'MANUAL'],
    ['tabFree', 'FREE'],
  ];
  for (const [btnId, mode] of tabMap) {
    const btn = getEl(btnId);
    if (btn && !btn.dataset.esmBound) {
      btn.dataset.esmBound = '1';
      btn.addEventListener('click', () => {
        state.activeTab = mode;
        state.mode = /** @type {import('../types.js').ErgometerMode} */ (
          mode === 'STEP' || mode === 'IMPORT' ? 'ERG' : mode
        );
        activateControlTab(mode);
        const chartCanvas = /** @type {HTMLCanvasElement | null} */ (getEl('chart'));
        drawLiveChart(chartCanvas, liveSeries, true, state);
        updateTargetAccuracyUI(state);
      });
    }
  }
}

function bindDraftRecoveryControls() {
  void getActiveDraft().then((draft) => {
    if (!draft) return;
    const banner = getEl('draftBanner') || getEl('draftRecoveryBanner');
    if (banner) banner.style.display = '';
  });

  const recoverDraftBtn = getEl('recoverDraftBtn');
  if (recoverDraftBtn && !recoverDraftBtn.dataset.esmBound) {
    recoverDraftBtn.dataset.esmBound = '1';
    recoverDraftBtn.addEventListener('click', async () => {
      const draft = await getActiveDraft();
      if (!draft) return;
      const d = /** @type {Record<string, any>} */ (draft);
      const samples = Array.isArray(d.samples) ? d.samples : [];
      const peakWatts = samples.reduce((m, s) => Math.max(m, Number(s?.watts) || 0), 0);
      const avgWatts = samples.length
        ? Math.round(samples.reduce((sum, s) => sum + (Number(s?.watts) || 0), 0) / samples.length)
        : 0;
      await saveTestRecord(
        /** @type {any} */ ({
          name: d.name || 'Gendannet Kladde',
          testType: d.testType || 'GENERAL',
          createdAt: d.createdAt || Date.now(),
          durationS: Number(d.durationS) || 0,
          avgWatts,
          peakWatts,
          sampleCount: samples.length,
          markers: Array.isArray(d.markers) ? d.markers : [],
          samples,
        })
      );
      await clearActiveDraft();
      const banner = getEl('draftBanner') || getEl('draftRecoveryBanner');
      if (banner) banner.style.display = 'none';
      await switchMainView('tests');
    });
  }
}

/**
 * Initialiserer ES-modul-bootstrap hvis den ikke allerede er bundet.
 */
export function initLabBootstrap() {
  exposeWindowStorageBridge();

  if (initialized || typeof document === 'undefined') return;
  if (document.querySelector('script[src*="js/app.js"]')) return;
  initialized = true;

  const state = createInitialLabState();
  const transport = createSrmSerialTransport({ onError: showError });

  bindConnectionControls(state, transport);
  bindRecordingControls(state);
  bindStepProtocolControls(state);
  bindArchiveAndExportControls();
  bindNavigationAndModeTabs(state);
  bindPerfProtocolControls(state);
  bindImportAndStepperControls();
  syncRecordingUi(state);
  bindDraftRecoveryControls();

  const chartCanvas = /** @type {HTMLCanvasElement | null} */ (getEl('chart'));
  drawLiveChart(chartCanvas, liveSeries, true, state);
  updateTargetAccuracyUI(state);
  if (typeof window !== 'undefined') {
    window.addEventListener('resize', () => {
      scheduleLiveChartDraw(chartCanvas, liveSeries, true, state);
    });
  }

  void getAllTestRecords().then((records) => {
    const navCount = getEl('navTestCount');
    if (navCount) navCount.textContent = String(records.length);
  });
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initLabBootstrap, { once: true });
  } else {
    initLabBootstrap();
  }
}
