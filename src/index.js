/**
 * @file ES-modul indgangspunkt for 3-lags arkitekturen (`domain` -> `data` -> `ui`).
 * Leverer `window.SRM.*` direkte fra ES-modulerne under Strangler Fig-migreringen.
 */

import { signInTeacher, signOutTeacher, subscribeTeacherAuth } from './data/authService.js';
import {
  appendDraftChunk,
  assembleRecoveredDraft,
  clearActiveDraft,
  deleteTestRecord,
  getActiveDraft,
  getAllTestRecords,
  saveActiveDraft,
  saveTestRecord,
} from './data/localTestDb.js';
import { readLabSettings, writeLabSettings } from './data/settingsStore.js';
import {
  fetchSchoolTestsFiltered,
  mapLocalRecordToFirestoreDoc,
  saveFullTestToSchoolCloud,
  saveTestSummaryToCloud,
} from './data/testRepository.js';
import {
  computeErgDeadbandWatts,
  computeLocalBrakeSensitivity,
  estimateRohloffGearFromRatio,
  predictWattsAtBrakeAndFly,
  ratioForRohloffGear,
  solveFeedforwardBrake,
} from './domain/ergPhysics.js';
import {
  buildLapSegments,
  encodeFITBytes as encodeFitDomain,
  fitCrc16,
  serializeSamplesToCSV,
  toFitTimestamp,
} from './domain/fitEncoder.js';
import {
  computeKuipersWmax,
  computeTimeWeightedPower,
  computeWingateFatigue,
} from './domain/physiologyMetrics.js';
import { computeProtocolSummary } from './domain/protocolSummary.js';
import {
  computeRollingBest,
  computeSingleSprintProfile,
  computeTimeWeightedMeanRange,
  computeTotalKj,
  filterSprintActiveWindow,
  maxInList,
} from './domain/sprintProfile.js';
import {
  buildSrmCommandFrame,
  evaluateSampleQC,
  isValidSrmReplyPacket,
  u16LE,
  validReplyChecksum,
} from './domain/srmPacketProtocol.js';
import {
  WORKOUT_PRESETS,
  parseDurationSec,
  parseErgMrc,
  parseIntervalsText,
  parseWorkoutAuto,
  parseZWO,
  totalDurationSec,
} from './domain/workoutParser.js';
import {
  createBleHeartRateController,
  parseHeartRateMeasurement,
} from './hardware/bleHeartRate.js';
import { createSrmSerialTransport } from './hardware/srmSerialTransport.js';
import { startSrmSimulator } from './hardware/srmSimulator.js';
import { createInitialLabState } from './state/labState.js';
import { drawComparisonOverlayChart, drawWingateAnalysisChart } from './ui/analysisCharts.js';
import { createArchiveView } from './ui/archiveView.js';
import { isAudioEnabled, playBeep, setAudioEnabled } from './ui/audio.js';
import { initLabBootstrap } from './ui/bootstrap.js';
import { invalidateThemeCache } from './ui/chartCanvas.js';
import { initTeacherCloudUI, syncRecordIfTeacherSignedIn } from './ui/cloudArchivePanel.js';
import { mountCloudSyncBadge } from './ui/cloudSyncBadge.js';
import {
  escapeHtml,
  formatTime,
  getCanvas,
  getEl,
  getInput,
  getSelect,
  showError,
  sleep,
} from './ui/dom.js';
import { createErgModeControls } from './ui/ergModeControls.js';
import {
  downloadCSV,
  downloadFIT,
  downloadTestJSON,
  encodeFITBytesWithDom,
  exportFullBackupJson,
  importBackupJsonFile,
  printTestReport,
} from './ui/exportDownloads.js';
import { drawLiveChart, scheduleLiveChartDraw, updateTargetAccuracyUI } from './ui/liveChart.js';
import { createManualFreeControls } from './ui/manualFreeControls.js';
import { renderStagesTableHtml, renderSummaryCardsHtml } from './ui/metricsRenderer.js';
import { createPerfProtocolRunner } from './ui/perfProtocolRunner.js';
import { initPWA } from './ui/pwaBridge.js';
import { createRecordingManager } from './ui/recordingManager.js';
import { loadSettingsIntoDom, saveSettingsFromDom } from './ui/settingsDomBridge.js';
import { applyAppearanceUI, applyShowHrUI, initSettingsModal } from './ui/settingsModal.js';
import {
  connectSerial,
  disconnectSerial,
  getGear12RefRatio,
  isTurboPollingMode,
  readCalibrationRegisters,
  startSimulator,
  updateCalibrationUI,
} from './ui/srmController.js';
import { drawStepStaircase, drawWorkoutProfile } from './ui/stepChart.js';
import { createStepTestRunner } from './ui/stepTestRunner.js';
import { createWorkoutRunner } from './ui/workoutRunner.js';

export const SRMHarness = {
  domain: {
    ratioForRohloffGear,
    estimateRohloffGearFromRatio,
    predictWattsAtBrakeAndFly,
    solveFeedforwardBrake,
    computeLocalBrakeSensitivity,
    computeErgDeadbandWatts,
    computeKuipersWmax,
    computeWingateFatigue,
    computeTimeWeightedPower,
    buildSrmCommandFrame,
    isValidSrmReplyPacket,
    u16LE,
    validReplyChecksum,
    evaluateSampleQC,
    WORKOUT_PRESETS,
    parseDurationSec,
    parseIntervalsText,
    parseZWO,
    parseErgMrc,
    parseWorkoutAuto,
    totalDurationSec,
    fitCrc16,
    toFitTimestamp,
    buildLapSegments,
    serializeSamplesToCSV,
    encodeFITBytes: encodeFitDomain,
    filterSprintActiveWindow,
    computeSingleSprintProfile,
    computeTimeWeightedMeanRange,
    computeRollingBest,
    computeTotalKj,
    computeProtocolSummary,
  },
  data: {
    mapLocalRecordToFirestoreDoc,
    saveTestSummaryToCloud,
    saveFullTestToSchoolCloud,
    fetchSchoolTestsFiltered,
    signInTeacher,
    signOutTeacher,
    subscribeTeacherAuth,
    readLabSettings,
    writeLabSettings,
    saveTestRecord,
    getAllTestRecords,
    deleteTestRecord,
    appendDraftChunk,
    assembleRecoveredDraft,
    saveActiveDraft,
    getActiveDraft,
    clearActiveDraft,
  },
  hardware: {
    createBleHeartRateController,
    parseHeartRateMeasurement,
    createSrmSerialTransport,
    startSrmSimulator,
  },
  state: {
    createInitialLabState,
  },
  ui: {
    mountCloudSyncBadge,
    isAudioEnabled,
    setAudioEnabled,
    playBeep,
    getEl,
    getInput,
    getSelect,
    getCanvas,
    showError,
    formatTime,
    escapeHtml,
    sleep,
    initTeacherCloudUI,
    syncRecordIfTeacherSignedIn,
    invalidateThemeCache,
  },
};

if (typeof window !== 'undefined') {
  const win = /** @type {Window & { SRM?: Record<string, any> }} */ (window);
  win.SRM = win.SRM || {};
  win.SRM.harness = SRMHarness;

  win.onerror = (message, source, lineno) => {
    const file = source ? String(source).split('/').pop()?.split('?')[0] : 'ukendt fil';
    showError(`JavaScript-fejl i ${file} linje ${lineno}: ${message}`);
  };

  /** @type {ReturnType<typeof createBleHeartRateController> | null} */
  let bleCtrl = null;
  const getBleCtrl = () => {
    if (!bleCtrl) bleCtrl = createBleHeartRateController({ onError: showError });
    return bleCtrl;
  };

  win.SRM.utils = {
    el: getEl,
    showError,
    maxInList: (arr, getter) => maxInList(arr, getter || ((x) => Number(x) || 0)),
    formatTime,
    sleep,
    escapeHtml,
  };
  win.SRM.audio = {
    isEnabled: isAudioEnabled,
    setEnabled: setAudioEnabled,
    playBeep,
  };
  win.SRM.bleHr = {
    toggleBleHr: (cb) => getBleCtrl().toggleBleHr(cb),
    getActiveHr: () => getBleCtrl().getActiveHr(),
    isConnected: () => getBleCtrl().isConnected(),
  };
  win.SRM.workout = {
    PRESETS: WORKOUT_PRESETS,
    parseWorkoutAuto,
    totalDurationSec,
  };
  win.SRM.metrics = {
    filterSprintActiveWindow,
    computeSingleSprintProfile,
    computeTimeWeightedMeanRange,
    computeRollingBest,
    computeTotalKj,
    computeProtocolSummary,
    renderSummaryCardsHtml,
    renderStagesTableHtml,
  };
  win.SRM.storage = {
    loadSettings: loadSettingsIntoDom,
    saveSettings: saveSettingsFromDom,
    saveTestRecord,
    getAllTestRecords,
    deleteTestRecord,
    appendDraftChunk,
    saveActiveDraft,
    getActiveDraft,
    clearActiveDraft,
  };
  win.SRM.exporter = {
    downloadCSV,
    downloadFIT,
    downloadTestJSON,
    encodeFITBytes: encodeFITBytesWithDom,
    printTestReport,
    exportFullBackupJson,
    importBackupJsonFile,
  };
  win.SRM.pwa = {
    initPWA,
  };
  win.SRM.charts = {
    invalidateThemeCache,
    updateTargetAccuracyUI,
    drawLiveChart,
    scheduleLiveChartDraw,
    drawStepStaircase,
    drawWorkoutProfile,
    drawWingateAnalysisChart,
    drawComparisonOverlayChart,
  };
  win.SRM.protocol = {
    evaluateQC: evaluateSampleQC,
    isTurboPollingMode,
    getGear12RefRatio,
    ratioForRohloffGear: (gearNum) => ratioForRohloffGear(gearNum, getGear12RefRatio()),
    estimateRohloffGearFromRatio: (ratio) =>
      estimateRohloffGearFromRatio(ratio, getGear12RefRatio()),
    predictWattsAtBrakeAndFly,
    solveFeedforwardBrake,
    readCalibrationRegisters,
    updateCalibrationUI,
    connectSerial,
    disconnectSerial,
    startSimulator,
  };
  win.SRM.settingsModal = {
    applyAppearanceUI,
    applyShowHrUI,
    initSettingsModal,
  };
  win.SRM.createArchiveView = createArchiveView;
  win.SRM.createManualFreeControls = createManualFreeControls;
  win.SRM.createWorkoutRunner = createWorkoutRunner;
  win.SRM.createStepTestRunner = createStepTestRunner;
  win.SRM.createPerfProtocolRunner = createPerfProtocolRunner;
  win.SRM.createRecordingManager = createRecordingManager;
  win.SRM.createErgModeControls = createErgModeControls;

  const bootCloudUI = () => {
    initTeacherCloudUI({ getDefaultSchoolId: () => 'vih-lab' });
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootCloudUI, { once: true });
  } else {
    bootCloudUI();
  }
}

initLabBootstrap();
