import { createSrmSerialTransport } from './hardware/srmSerialTransport.js';
import { startSrmSimulator } from './hardware/srmSimulator.js';
/**
 * @file ES-modul indgangspunkt for 3-lags arkitekturen (`domain` -> `data` -> `ui`).
 * Kobler verificerede domænemoduler og Sky-arkiv på `window.SRM.harness` uden at bryde eksisterende views.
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
  encodeFITBytes,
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
import { initTeacherCloudUI, syncRecordIfTeacherSignedIn } from './ui/cloudArchivePanel.js';
import { mountCloudSyncBadge } from './ui/cloudSyncBadge.js';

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
    encodeFITBytes,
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
  ui: {
    mountCloudSyncBadge,
    initTeacherCloudUI,
    syncRecordIfTeacherSignedIn,
  },
};

if (typeof window !== 'undefined') {
  const win = /** @type {Window & { SRM?: Record<string, unknown> }} */ (window);
  win.SRM = win.SRM || {};
  win.SRM.harness = SRMHarness;

  const bootCloudUI = () => {
    initTeacherCloudUI({ getDefaultSchoolId: () => 'vih-lab' });
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootCloudUI, { once: true });
  } else {
    bootCloudUI();
  }
}
