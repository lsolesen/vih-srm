/**
 * @file Fuld ES-modul opstart af SRM Ergometer Lab PWA.
 * Samler state, HUD, optagelse, protokol-afviklere, arkiv, indstillinger og PWA-bro.
 */

import { createBleHeartRateController } from '../hardware/bleHeartRate.js';
import { createInitialLabState } from '../state/labState.js';
import { createArchiveView } from './archiveView.js';
import { bindCockpitEvents } from './cockpitBindings.js';
import { getCanvas, getEl, getInput, showError } from './dom.js';
import { createErgModeControls } from './ergModeControls.js';
import { drawLiveChart, updateTargetAccuracyUI } from './liveChart.js';
import { createLiveHud } from './liveHud.js';
import { createManualFreeControls } from './manualFreeControls.js';
import { createPerfProtocolRunner } from './perfProtocolRunner.js';
import { initPWA } from './pwaBridge.js';
import { createRecordingManager } from './recordingManager.js';
import { loadSettingsIntoDom } from './settingsDomBridge.js';
import { applyAppearanceUI, applyShowHrUI, initSettingsModal } from './settingsModal.js';
import { createStepTestRunner } from './stepTestRunner.js';
import { createWorkoutRunner } from './workoutRunner.js';

let booted = false;

export function initAppBoot() {
  if (booted || typeof document === 'undefined') return;
  booted = true;

  const start = () => {
    const state = /** @type {Record<string, any>} */ (createInitialLabState());
    const canvas = getCanvas('chart');
    const stepCanvas = getCanvas('stepCanvas');

    /** @type {ReturnType<typeof createBleHeartRateController> | null} */
    let bleCtrl = null;
    const getBleCtrl = () => {
      if (!bleCtrl) bleCtrl = createBleHeartRateController({ onError: showError });
      return bleCtrl;
    };

    const hud = createLiveHud({
      state,
      canvas,
      getBleHr: () => getBleCtrl(),
      updateErgDeadbandUI: () => ergMode.updateErgDeadbandUI(),
      updateErgLockButtonUI: (j) => ergMode.updateErgLockButtonUI(j),
      updateLiveGearIndicator: () => manualFree.updateLiveGearIndicator(),
      checkPerfAutoTrigger: (w, c, now) => perfRunner.checkPerfAutoTrigger(w, c, now),
      armNextPerfSprint: () => perfRunner.armNextPerfSprint(),
      flushDraftChunk: () => recordingMgr.flushDraftChunk(),
    });

    const recordingMgr = createRecordingManager({
      state,
      canvas,
      syncWakeLock: hud.syncWakeLock,
      refreshTimeCard: hud.refreshTimeCard,
      resetLiveSplitAccumulator: hud.resetLiveSplitAccumulator,
      getCurrentSplitMeanWatts: hud.getCurrentSplitMeanWatts,
      stopStepTest: (a, b) => stepRunner.stopStepTest(a, b),
      stopWorkout: (a) => workoutRunner.stopWorkout(a),
      finishPerfProtocol: () => perfRunner.finishPerfProtocol(),
      updateNavTestCount: () => archiveView.updateNavTestCount(),
      getActiveDetailTest: () => archiveView.getActiveDetailTest(),
      getDetailSprintFocusMode: () => archiveView.getDetailSprintFocusMode(),
    });

    const ergMode = createErgModeControls({
      state,
      canvas,
      stepCanvas,
      refreshTimeCard: hud.refreshTimeCard,
      stopWorkout: (a) => workoutRunner.stopWorkout(a),
      stopStepTest: (a, b) => stepRunner.stopStepTest(a, b),
      abortPerfProtocol: (s) => perfRunner.abortPerfProtocol(s),
      updateManualBrakeUI: () => manualFree.updateManualBrakeUI(),
      updateFreeRoadUI: () => manualFree.updateFreeRoadUI(),
    });

    const stepRunner = createStepTestRunner({
      state,
      stepCanvas,
      applyMode: ergMode.applyMode,
      setTargetWatts: ergMode.setTargetWatts,
      updateErgLockButtonUI: ergMode.updateErgLockButtonUI,
      refreshTimeCard: hud.refreshTimeCard,
      stopWorkout: (a) => workoutRunner.stopWorkout(a),
      abortPerfProtocol: (s) => perfRunner.abortPerfProtocol(s),
      hidePreviousTestBanner: recordingMgr.hidePreviousTestBanner,
      startRecording: recordingMgr.startRecording,
      stopAndSaveRecording: recordingMgr.stopAndSaveRecording,
    });

    const manualFree = createManualFreeControls({
      state,
      onPerfModeGearUpdate: () => perfRunner.updatePerfControlsUI(),
    });

    const perfRunner = createPerfProtocolRunner({
      state,
      getDefaultGear12Ratio: manualFree.getDefaultGear12Ratio,
      estimateRohloffGear: manualFree.estimateRohloffGear,
      predictSteadyWatts: manualFree.predictSteadyWatts,
      solveBrakeForTargetWatts: manualFree.solveBrakeForTargetWatts,
      applyMode: ergMode.applyMode,
      refreshTimeCard: hud.refreshTimeCard,
      syncWakeLock: hud.syncWakeLock,
      stopWorkout: (a) => workoutRunner.stopWorkout(a),
      stopStepTest: stepRunner.stopStepTest,
      hidePreviousTestBanner: recordingMgr.hidePreviousTestBanner,
      startRecording: recordingMgr.startRecording,
      stopAndSaveRecording: recordingMgr.stopAndSaveRecording,
    });

    const workoutRunner = createWorkoutRunner({
      state,
      stepCanvas,
      applyMode: ergMode.applyMode,
      setTargetWatts: ergMode.setTargetWatts,
      updateCadenceTargetUI: hud.updateCadenceTargetUI,
      updateErgLockButtonUI: ergMode.updateErgLockButtonUI,
      refreshTimeCard: hud.refreshTimeCard,
      stopStepTest: stepRunner.stopStepTest,
      abortPerfProtocol: perfRunner.abortPerfProtocol,
      hidePreviousTestBanner: recordingMgr.hidePreviousTestBanner,
      startRecording: recordingMgr.startRecording,
      stopAndSaveRecording: recordingMgr.stopAndSaveRecording,
    });

    const archiveView = createArchiveView({
      state,
      onRefreshWingateDetail: () => recordingMgr.refreshWingateView('detail'),
      onSwitchToTestsView: () => cockpit.switchView('tests'),
    });

    const doAppearance = () => applyAppearanceUI({ state, canvas, stepCanvas });
    const doShowHr = () => applyShowHrUI({ state, canvas });

    initSettingsModal({
      state,
      canvas,
      stepCanvas,
      updateLiveGearIndicator: manualFree.updateLiveGearIndicator,
      onBackupImported: async () => {
        await archiveView.updateNavTestCount();
        await archiveView.renderTestsList();
      },
    });

    archiveView.bindEvents();
    const cockpit = bindCockpitEvents({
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
      applyAppearanceUI: doAppearance,
      applyShowHrUI: doShowHr,
      toggleBleHr: (cb) => void getBleCtrl().toggleBleHr(cb),
    });

    // Init
    loadSettingsIntoDom();
    doAppearance();
    doShowHr();
    const freeSl = getInput('freeBrakeSlider');
    const manSl = getInput('manualBrakeSlider');
    if (freeSl) state.freeBrake = Number(freeSl.value) || 1850;
    if (manSl) state.manualBrake = Number(manSl.value) || 1500;
    perfRunner.updatePerfControlsUI();
    manualFree.updateFreeRoadUI();
    manualFree.updateManualBrakeUI();
    manualFree.updateLiveGearIndicator();
    const exhaustWrap = getEl('exhaustStopWrap');
    if (exhaustWrap) {
      exhaustWrap.style.opacity = getInput('stepPurpose')?.value === 'MAX' ? '1' : '0.45';
    }
    const simBtn = getEl('simBtn');
    if (simBtn && new URLSearchParams(window.location.search).get('sim') === '1') {
      simBtn.hidden = false;
    }
    hud.setStatus(false, 'Klar – ikke forbundet');
    ergMode.updateErgLockButtonUI(false);
    updateTargetAccuracyUI(state);
    hud.refreshTimeCard();
    if (canvas) drawLiveChart(canvas, [], true, state);
    void archiveView.updateNavTestCount();
    void archiveView.checkCrashDraft();

    initPWA({
      appVersion: '9.27.3',
      isRecording: () => state.recording,
      stopAndSave: async () => {
        await recordingMgr.stopUserSessionAndSave();
      },
    });
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
}
