/**
 * @file ES-modul indgangspunkt for 3-lags arkitekturen (`domain` -> `data` -> `ui`).
 * Kobler verificerede domænemoduler og Sky-arkiv på `window.SRM.harness` uden at bryde eksisterende views.
 */

import { signInTeacher, signOutTeacher, subscribeTeacherAuth } from './data/authService.js';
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
  fitCrc16,
  serializeSamplesToCSV,
  toFitTimestamp,
} from './domain/fitEncoder.js';
import {
  buildSrmCommandFrame,
  computeKuipersWmax,
  computeTimeWeightedPower,
  computeWingateFatigue,
  isValidSrmReplyPacket,
} from './domain/physiologyMetrics.js';
import {
  WORKOUT_PRESETS,
  parseDurationSec,
  parseErgMrc,
  parseIntervalsText,
  parseWorkoutAuto,
  parseZWO,
  totalDurationSec,
} from './domain/workoutParser.js';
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
  },
  data: {
    mapLocalRecordToFirestoreDoc,
    saveTestSummaryToCloud,
    saveFullTestToSchoolCloud,
    fetchSchoolTestsFiltered,
    signInTeacher,
    signOutTeacher,
    subscribeTeacherAuth,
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
