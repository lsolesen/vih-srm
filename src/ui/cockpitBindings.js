/**
 * @file Event-bindings for hele live-cockpittet, Rider-mode, QC-skuffe, ResizeObserver og tastaturgenveje.
 * ARKITEKTUR-GRÆNSE (src/ui/): DOM event-delegation; al forretningslogik ligger i specialiserede moduler.
 */

import { getAllTestRecords } from '../data/localTestDb.js';
import { WORKOUT_PRESETS, parseWorkoutAuto } from '../domain/workoutParser.js';
import { drawWingateAnalysisChart } from './analysisCharts.js';
import { isAudioEnabled, playBeep, setAudioEnabled } from './audio.js';
import { bindCockpitShortcutsAndTimer } from './cockpitShortcuts.js';
import { getCanvas, getEl, getInput, showError } from './dom.js';
import {
  downloadCSV,
  downloadFIT,
  downloadTestJSON,
  exportFullBackupJson,
} from './exportDownloads.js';
import { drawLiveChart, updateTargetAccuracyUI } from './liveChart.js';
import { saveSettingsFromDom } from './settingsDomBridge.js';
import { connectSerial, disconnectSerial, startSimulator } from './srmController.js';
import { drawStepStaircase, drawWorkoutProfile } from './stepChart.js';

/**
 * @param {{
 *   state: Record<string, any>,
 *   canvas: HTMLCanvasElement | null,
 *   stepCanvas: HTMLCanvasElement | null,
 *   hud: any,
 *   recordingMgr: any,
 *   ergMode: any,
 *   stepRunner: any,
 *   manualFree: any,
 *   perfRunner: any,
 *   workoutRunner: any,
 *   archiveView: any,
 *   applyAppearanceUI: () => void,
 *   applyShowHrUI: () => void,
 *   toggleBleHr: (cb: (connected: boolean, devName: string, bpm: number) => void) => void
 * }} ctx
 */
// fallow-ignore-next-line complexity
export function bindCockpitEvents(ctx) {
  const {
    state,
    canvas,
    stepCanvas,
    hud,
    recordingMgr,
    ergMode,
    stepRunner,
    manualFree,
    perfRunner,
    workoutRunner,
    archiveView,
  } = ctx;

  function redrawAllVisibleCharts() {
    if (canvas) drawLiveChart(canvas, state.graphData, true, state);
    if (!drawWorkoutProfile(stepCanvas, state)) {
      drawStepStaircase(stepCanvas, state);
    }
    const lastLiveRec = recordingMgr.getLastCompletedLiveRecord();
    const liveWgWrap = getEl('liveWingateWrap');
    if (lastLiveRec && liveWgWrap && liveWgWrap.style.display !== 'none') {
      drawWingateAnalysisChart(getCanvas('liveWingateCanvas'), lastLiveRec, false, {
        stageMode: recordingMgr.getLiveSprintFocusMode(),
      });
    }
    const actDet = archiveView.getActiveDetailTest();
    const detBox = getEl('selectedTestDetail');
    if (actDet && detBox && detBox.style.display !== 'none') {
      const detWgWrap = getEl('detailWingateWrap');
      if (detWgWrap && detWgWrap.style.display !== 'none') {
        drawWingateAnalysisChart(getCanvas('detailWingateCanvas'), actDet, false, {
          stageMode: archiveView.getDetailSprintFocusMode(),
        });
      }
      const dSeries = (actDet.samples || []).map((s) => ({
        w: Number(s.watts) || 0,
        c: Number(s.cadence_est) || 0,
        hr: Number(s.hr_bpm) || 0,
        t: Number(s.target_watts) || 0,
        marker: s.marker ? String(s.marker).split('@')[0] : '',
      }));
      const detChart = getCanvas('detailChart');
      if (detChart) drawLiveChart(detChart, dSeries, false, state);
    }
  }

  /** @param {'live' | 'tests'} view */
  function switchView(view) {
    const vLive = getEl('viewLive');
    const vTests = getEl('viewTests');
    if (vLive) vLive.style.display = view === 'live' ? '' : 'none';
    if (vTests) vTests.style.display = view === 'tests' ? 'block' : 'none';
    getEl('navLiveBtn')?.classList.toggle('active', view === 'live');
    getEl('navTestsBtn')?.classList.toggle('active', view === 'tests');
    if (view === 'tests') void archiveView.renderTestsList();
    else setTimeout(redrawAllVisibleCharts, 20);
  }

  /** @param {boolean} enable */
  function setRiderMode(enable) {
    document.body.classList.toggle('rider-mode', enable);
    setTimeout(redrawAllVisibleCharts, 30);
    if (enable) {
      const docEl = /** @type {any} */ (document.documentElement);
      if (!document.fullscreenElement && docEl) {
        const req = docEl.requestFullscreen || docEl.webkitRequestFullscreen;
        if (req) {
          try {
            const p = req.call(docEl);
            if (p && typeof p.catch === 'function') p.catch(() => {});
          } catch {
            // ignorér
          }
        }
      }
    } else {
      const doc = /** @type {any} */ (document);
      if (doc.fullscreenElement || doc.webkitFullscreenElement) {
        const exit = doc.exitFullscreen || doc.webkitExitFullscreen;
        if (exit) {
          try {
            const pe = exit.call(doc);
            if (pe && typeof pe.catch === 'function') pe.catch(() => {});
          } catch {
            // ignorér
          }
        }
      }
    }
  }

  getEl('navLiveBtn')?.addEventListener('click', () => switchView('live'));
  getEl('navTestsBtn')?.addEventListener('click', () => switchView('tests'));
  getEl('refreshTestsBtn')?.addEventListener('click', () => void archiveView.renderTestsList());
  getEl('backupFromTestsBtn')?.addEventListener('click', () => void exportFullBackupJson());

  getEl('recheckCalBtn')?.addEventListener('click', () => {
    if (state.connected && !state.simulating) {
      state.calWarnDismissed = false;
      state.pendingCalRecheck = true;
    }
  });
  getEl('dismissCalWarnBtn')?.addEventListener('click', () => {
    state.calWarnDismissed = true;
    const banner = getEl('calWarnBanner');
    if (banner) banner.style.display = 'none';
  });

  getEl('themeToggleBtn')?.addEventListener('click', () => {
    const cur = document.documentElement.getAttribute('data-theme') || 'dark';
    document.documentElement.setAttribute('data-theme', cur === 'dark' ? 'light' : 'dark');
    ctx.applyAppearanceUI();
    saveSettingsFromDom();
  });
  getEl('themeDarkBtn')?.addEventListener('click', () => {
    document.documentElement.setAttribute('data-theme', 'dark');
    ctx.applyAppearanceUI();
    saveSettingsFromDom();
  });
  getEl('themeLightBtn')?.addEventListener('click', () => {
    document.documentElement.setAttribute('data-theme', 'light');
    ctx.applyAppearanceUI();
    saveSettingsFromDom();
  });
  getEl('skinLabBtn')?.addEventListener('click', () => {
    document.documentElement.setAttribute('data-skin', 'lab');
    ctx.applyAppearanceUI();
    saveSettingsFromDom();
  });
  getEl('skinSrmBtn')?.addEventListener('click', () => {
    document.documentElement.setAttribute('data-skin', 'srm');
    ctx.applyAppearanceUI();
    saveSettingsFromDom();
  });
  getEl('brandNameInput')?.addEventListener('input', () => ctx.applyAppearanceUI());

  let resizeRaf = false;
  const scheduleRedraw = () => {
    if (resizeRaf) return;
    resizeRaf = true;
    const raf = window.requestAnimationFrame || ((cb) => setTimeout(cb, 16));
    raf(() => {
      resizeRaf = false;
      redrawAllVisibleCharts();
    });
  };
  window.addEventListener('resize', scheduleRedraw);
  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement && document.body.classList.contains('rider-mode')) {
      document.body.classList.remove('rider-mode');
    }
    setTimeout(redrawAllVisibleCharts, 40);
  });

  getEl('riderModeBtn')?.addEventListener('click', () => {
    setRiderMode(!document.body.classList.contains('rider-mode'));
  });
  getEl('exitRiderBtn')?.addEventListener('click', () => setRiderMode(false));
  getEl('riderRecToggleBtn')?.addEventListener('click', () => {
    if (state.recording || state.stepActive || state.workoutActive || state.perfActive) {
      void recordingMgr.stopUserSessionAndSave();
    } else {
      recordingMgr.startRecording('Test', 'GENERAL');
    }
  });
  getEl('riderMarkerBtn')?.addEventListener('click', () => recordingMgr.addMarker());

  getEl('soundToggleBtn')?.addEventListener('click', () => {
    const next = !isAudioEnabled();
    setAudioEnabled(next);
    const btn = getEl('soundToggleBtn');
    if (btn) btn.textContent = next ? '🔊' : '🔇';
    saveSettingsFromDom();
    if (next) playBeep(880, 90, 'sine');
  });

  getEl('targetRpmToggle')?.addEventListener('change', () => {
    hud.syncTargetRpmTopbarUI();
    saveSettingsFromDom();
  });
  getEl('targetRpmInput')?.addEventListener('input', () => hud.updateCadenceTargetUI());
  getEl('targetRpmInput')?.addEventListener('change', () => {
    hud.syncTargetRpmTopbarUI();
    saveSettingsFromDom();
  });
  getEl('rpmMinusBtn')?.addEventListener('click', () => hud.adjustUserTargetRpm(-2));
  getEl('rpmPlusBtn')?.addEventListener('click', () => hud.adjustUserTargetRpm(2));

  getEl('athleteWeight')?.addEventListener('change', saveSettingsFromDom);
  getEl('rollingWindowSelect')?.addEventListener('change', saveSettingsFromDom);
  getEl('ftpInput')?.addEventListener('change', saveSettingsFromDom);
  getEl('showHrToggle')?.addEventListener('change', () => {
    ctx.applyShowHrUI();
    hud.syncTargetRpmTopbarUI();
    saveSettingsFromDom();
  });

  getEl('seeAllTestsLink')?.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    switchView('tests');
  });

  getEl('recentTestsList')?.addEventListener('click', async (e) => {
    const btn = /** @type {HTMLElement | null} */ (e.target);
    const act = btn?.getAttribute?.('data-recent-action');
    if (!act) return;
    const id = Number(btn?.getAttribute('data-id'));
    const all = await getAllTestRecords();
    const item = all.find((r) => r.id === id);
    if (!item) return;
    const safe = (item.name || 'srm-test').replace(/[^a-zA-Z0-9_-]+/g, '-');
    if (act === 'fit') downloadFIT(`${safe}.fit`, item);
    else if (act === 'json') downloadTestJSON(`${safe}.json`, item);
    else if (act === 'csv') downloadCSV(`${safe}.csv`, item.samples);
  });

  getEl('tabErg')?.addEventListener('click', () => ergMode.selectControlTab('ERG'));
  getEl('tabStep')?.addEventListener('click', () => ergMode.selectControlTab('STEP'));
  getEl('tabImport')?.addEventListener('click', () => ergMode.selectControlTab('IMPORT'));
  getEl('tabPerf')?.addEventListener('click', () => ergMode.selectControlTab('PERF'));
  getEl('tabManual')?.addEventListener('click', () => ergMode.selectControlTab('MANUAL'));
  getEl('tabFree')?.addEventListener('click', () => ergMode.selectControlTab('FREE'));

  getEl('importWorkoutFileBtn')?.addEventListener('click', () =>
    getEl('importWorkoutFile')?.click()
  );
  getInput('importWorkoutFile')?.addEventListener('change', async (e) => {
    const inp = /** @type {HTMLInputElement | null} */ (e.target);
    const f = inp?.files?.[0];
    if (!f) return;
    try {
      const txt = await f.text();
      const ta = /** @type {HTMLTextAreaElement | null} */ (getEl('workoutTextInput'));
      if (ta) ta.value = txt;
      const wk = parseWorkoutAuto(txt, f.name, Number(getInput('ftpInput')?.value) || 250);
      workoutRunner.loadParsedWorkout(wk);
    } catch (err) {
      showError(`Import-fejl: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (inp) inp.value = '';
  });

  getEl('parseWorkoutTextBtn')?.addEventListener('click', () => {
    try {
      const ta = /** @type {HTMLTextAreaElement | null} */ (getEl('workoutTextInput'));
      const wk = parseWorkoutAuto(
        ta?.value || '',
        'Tekst-protokol',
        Number(getInput('ftpInput')?.value) || 250
      );
      workoutRunner.loadParsedWorkout(wk);
    } catch (err) {
      showError(`Parse-fejl: ${err instanceof Error ? err.message : String(err)}`);
    }
  });

  getEl('loadCalManualBtn')?.addEventListener('click', () => {
    const p = WORKOUT_PRESETS.cal_manual;
    const ta = /** @type {HTMLTextAreaElement | null} */ (getEl('workoutTextInput'));
    if (ta) ta.value = p.text;
    workoutRunner.loadParsedWorkout(
      parseWorkoutAuto(p.text, p.name, Number(getInput('ftpInput')?.value) || 250)
    );
  });
  getEl('loadCalErgBtn')?.addEventListener('click', () => {
    const p = WORKOUT_PRESETS.cal_erg;
    const ta = /** @type {HTMLTextAreaElement | null} */ (getEl('workoutTextInput'));
    if (ta) ta.value = p.text;
    workoutRunner.loadParsedWorkout(
      parseWorkoutAuto(p.text, p.name, Number(getInput('ftpInput')?.value) || 250)
    );
  });
  getEl('workoutToggleBtn')?.addEventListener('click', workoutRunner.toggleWorkout);
  getEl('workoutNextBtn')?.addEventListener('click', workoutRunner.advanceWorkoutBlock);

  getEl('subTab6s')?.addEventListener('click', () => perfRunner.selectPerfSubTab('6S'));
  getEl('subTabWingate')?.addEventListener('click', () => perfRunner.selectPerfSubTab('WINGATE'));
  getEl('subTab5m')?.addEventListener('click', () => perfRunner.selectPerfSubTab('5M'));

  for (const btn of document.querySelectorAll('.step-adj')) {
    btn.addEventListener('click', () => {
      const targetId = btn.getAttribute('data-target') || '';
      const stepDelta = Number(btn.getAttribute('data-step')) || 0;
      const inp = getInput(targetId);
      if (!inp) return;
      const minV = inp.min !== '' ? Number(inp.min) : Number.NEGATIVE_INFINITY;
      const maxV = inp.max !== '' ? Number(inp.max) : Number.POSITIVE_INFINITY;
      inp.value = String(Math.max(minV, Math.min(maxV, (Number(inp.value) || 0) + stepDelta)));
      perfRunner.updatePerfControlsUI();
      saveSettingsFromDom();
    });
  }

  /**
   * @param {string} sel
   * @param {string} inputId
   */
  const bindPresetGroup = (sel, inputId) => {
    for (const btn of document.querySelectorAll(sel)) {
      btn.addEventListener('click', () => {
        const inp = getInput(inputId);
        if (inp) inp.value = String(Number(btn.getAttribute('data-val')));
        perfRunner.updatePerfControlsUI();
        saveSettingsFromDom();
      });
    }
  };
  bindPresetGroup('.p6Preset', 'perf6sBrakeVal');
  bindPresetGroup('.wgPreset', 'perfBrakeVal');
  bindPresetGroup('.aoPreset', 'perfAlloutBrakeVal');

  getEl('calc6sBrakeBtn')?.addEventListener('click', perfRunner.calcRecommended6sBrake);
  getEl('calcWingateBrakeBtn')?.addEventListener('click', perfRunner.calcRecommendedWingateBrake);
  getEl('calcAlloutBrakeBtn')?.addEventListener('click', perfRunner.calcRecommendedAlloutBrake);

  const perfInputs = [
    'perf6sBrakeVal',
    'perfTargetReps',
    'perfRestSec',
    'p6StartMode',
    'perfTriggerW',
    'perfBrakeVal',
    'wgStartMode',
    'wgTriggerW',
    'wgTargetReps',
    'wgEasyRollIn',
    'perfAlloutBrakeVal',
    'aoStartMode',
  ];
  for (const id of perfInputs) {
    const pEl = getEl(id);
    if (pEl) {
      pEl.addEventListener('input', perfRunner.updatePerfControlsUI);
      pEl.addEventListener('change', () => {
        perfRunner.updatePerfControlsUI();
        saveSettingsFromDom();
      });
    }
  }

  getEl('start6sBtn')?.addEventListener('click', () =>
    perfRunner.startPerfProtocol('PEAK_6S', 6, '6s Peak Power')
  );
  getEl('startWingateBtn')?.addEventListener('click', () =>
    perfRunner.startPerfProtocol('WINGATE_30', 30, '30s Wingate')
  );
  getEl('start5mBtn')?.addEventListener('click', () =>
    perfRunner.startPerfProtocol('ALLOUT_5M', 300, '5-min All-Out')
  );
  getEl('skipPerfRestBtn')?.addEventListener('click', () => {
    if (!state.perfActive || state.perfPhase !== 'REST_COOLDOWN') return;
    if (state.perfStartModeActive === 'COUNTDOWN_3S') perfRunner.beginPerfCountdown();
    else perfRunner.armNextPerfSprint();
  });
  getEl('finishPerfSeriesBtn')?.addEventListener(
    'click',
    () => void perfRunner.finishPerfProtocol()
  );
  getEl('abortPerfBtn')?.addEventListener('click', () => perfRunner.abortPerfProtocol(false));
  getEl('closeLiveResultBtn')?.addEventListener('click', () =>
    recordingMgr.hidePreviousTestBanner(false)
  );

  getEl('ergDeadbandSelect')?.addEventListener('change', () => {
    ergMode.updateErgDeadbandUI();
    saveSettingsFromDom();
  });
  getEl('applyWattBtn')?.addEventListener('click', () => {
    ergMode.lockManualErgWatts(Number(getInput('manualWatt')?.value));
  });
  getInput('manualWatt')?.addEventListener('input', () => ergMode.updateErgLockButtonUI(false));
  getInput('manualWatt')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      ergMode.lockManualErgWatts(Number(getInput('manualWatt')?.value));
      getInput('manualWatt')?.blur();
    }
  });
  getEl('warmupBtn')?.addEventListener('click', () =>
    ergMode.lockManualErgWatts(75, 'Opvarmning låst (75 W)')
  );
  getEl('cooldownBtn')?.addEventListener('click', () =>
    ergMode.lockManualErgWatts(50, 'Nedkøling låst (50 W)')
  );
  for (const btn of document.querySelectorAll('.deltaBtn')) {
    btn.addEventListener('click', () => {
      ergMode.lockManualErgWatts(state.targetWatts + Number(btn.getAttribute('data-delta')));
    });
  }

  getEl('stepToggleBtn')?.addEventListener('click', stepRunner.toggleStepTest);
  getEl('nextStageBtn')?.addEventListener('click', stepRunner.advanceStepStage);
  getEl('stepPreviewBtn')?.addEventListener('click', () => {
    state.stepPreview = !state.stepPreview;
    drawStepStaircase(stepCanvas, state);
  });
  getEl('stepPurpose')?.addEventListener('change', () => {
    const wrap = getEl('exhaustStopWrap');
    if (wrap) wrap.style.opacity = getInput('stepPurpose')?.value === 'MAX' ? '1' : '0.45';
    drawStepStaircase(stepCanvas, state);
  });
  for (const id of ['stepStart', 'stepInc', 'stepDur', 'stepCount']) {
    getEl(id)?.addEventListener('input', () => drawStepStaircase(stepCanvas, state));
  }

  getInput('manualBrakeSlider')?.addEventListener('input', (e) => {
    state.manualBrake = Number(/** @type {HTMLInputElement} */ (e.target).value);
    manualFree.updateManualBrakeUI();
  });
  getEl('manualBrakeSlider')?.addEventListener('change', saveSettingsFromDom);
  getEl('manualRefGear')?.addEventListener('change', () => {
    manualFree.updateManualBrakeUI();
    saveSettingsFromDom();
  });
  for (const btn of document.querySelectorAll('.presetBrakeBtn')) {
    btn.addEventListener('click', () => {
      state.manualBrake = Number(btn.getAttribute('data-val'));
      manualFree.updateManualBrakeUI();
      saveSettingsFromDom();
    });
  }

  getInput('freeBrakeSlider')?.addEventListener('input', (e) => {
    state.freeBrake = Math.max(
      0,
      Math.min(4095, Number(/** @type {HTMLInputElement} */ (e.target).value) || 0)
    );
    manualFree.updateFreeRoadUI();
  });
  getEl('freeBrakeSlider')?.addEventListener('change', saveSettingsFromDom);
  for (const btn of document.querySelectorAll('.freeProfileBtn')) {
    btn.addEventListener('click', () => {
      state.freeBrake = Math.max(0, Math.min(4095, Number(btn.getAttribute('data-brake')) || 0));
      manualFree.updateFreeRoadUI();
      saveSettingsFromDom();
    });
  }
  getEl('calcFreeRoadBrakeBtn')?.addEventListener('click', () => {
    const ftpW = Math.max(100, Math.min(600, Number(getInput('ftpInput')?.value) || 250));
    const ratio = state.flyPerCadRatio || manualFree.getDefaultGear12Ratio();
    state.freeBrake = manualFree.solveBrakeForTargetWatts(Math.round(ftpW * 0.82), 88, ratio);
    manualFree.updateFreeRoadUI();
    saveSettingsFromDom();
  });
  getEl('freeLapBtn')?.addEventListener('click', () => {
    if (!state.recording) {
      recordingMgr.startRecording('Fri Træning', 'GENERAL');
    } else {
      state.freeLapStage = (state.freeLapStage || 1) + 1;
      recordingMgr.addMarker(`Omgang${state.freeLapStage}`);
    }
    const sc = getEl('sprintCountdown');
    if (sc) sc.textContent = `Omgang #${state.freeLapStage || 1}`;
  });

  bindCockpitShortcutsAndTimer({
    state,
    hud,
    recordingMgr,
    ergMode,
    stepRunner,
    manualFree,
    perfRunner,
    archiveView,
    setRiderMode,
    redrawAllVisibleCharts,
  });

  getEl('resetPeakBtn')?.addEventListener('click', () => {
    state.peakWatts = 0;
    state.best5sLive = 0;
    const mPeak = getEl('mPeak');
    const mPeak5s = getEl('mPeak5sSub');
    if (mPeak) mPeak.textContent = '0';
    if (mPeak5s) mPeak5s.textContent = 'Best 5s: 0 W';
  });

  getEl('bleHrBtn')?.addEventListener('click', () => {
    ctx.toggleBleHr((connected, devName, bpm) => {
      const btn = getEl('bleHrBtn');
      const mHr = getEl('mHr');
      const mHrSub = getEl('mHrSub');
      btn?.classList.toggle('ble-on', connected);
      if (btn) btn.textContent = connected ? '♥ Aktiv' : '♥ BLE';
      if (connected) {
        if (mHr) mHr.textContent = bpm > 0 ? String(bpm) : '--';
        if (mHrSub) mHrSub.textContent = devName || 'Bluetooth (BLE)';
      } else {
        if (mHr) mHr.textContent = '--';
        if (mHrSub) mHrSub.textContent = '5 kHz / Klik ♥ BLE';
      }
    });
  });

  if (typeof ResizeObserver !== 'undefined' && canvas?.parentElement) {
    new ResizeObserver(scheduleRedraw).observe(canvas.parentElement);
  }

  getEl('connectBtn')?.addEventListener('click', () => {
    void connectSerial(/** @type {any} */ (state), hud.setStatus, hud.onNewMetric);
  });
  getEl('simBtn')?.addEventListener('click', () => {
    startSimulator(/** @type {any} */ (state), hud.setStatus, hud.onNewMetric);
  });
  getEl('disconnectBtn')?.addEventListener('click', async () => {
    await disconnectSerial(/** @type {any} */ (state), hud.setStatus);
    updateTargetAccuracyUI(state);
  });

  getEl('recStartBtn')?.addEventListener('click', () =>
    recordingMgr.startRecording('Test', 'GENERAL')
  );
  getEl('recStopBtn')?.addEventListener('click', () => void recordingMgr.stopUserSessionAndSave());
  getEl('addMarkerBtn')?.addEventListener('click', () => recordingMgr.addMarker());

  getEl('exportLiveFitBtn')?.addEventListener('click', () => {
    const safe = (state.currentTestName || 'srm-test').replace(/[^a-zA-Z0-9_-]+/g, '-');
    downloadFIT(`${safe}.fit`, recordingMgr.buildTestRecordFromCurrentState());
  });
  getEl('exportLiveJsonBtn')?.addEventListener('click', () => {
    const safe = (state.currentTestName || 'srm-test').replace(/[^a-zA-Z0-9_-]+/g, '-');
    downloadTestJSON(`${safe}.json`, recordingMgr.buildTestRecordFromCurrentState());
  });
  getEl('exportLiveCsvBtn')?.addEventListener('click', () => {
    const safe = (state.currentTestName || 'srm-test').replace(/[^a-zA-Z0-9_-]+/g, '-');
    downloadCSV(`${safe}.csv`, state.samples);
  });

  return { switchView, redrawAllVisibleCharts };
}
