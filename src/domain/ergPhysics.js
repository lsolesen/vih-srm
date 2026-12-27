/**
 * @file Ren fysisk model for SRM High Performance Ergometer & Rohloff Speedhub 14-gear.
 * ARKITEKTUR-GRÆNSE (src/domain/): Må ALDRIG importere DOM/window eller Firebase.
 */

const ROHLOFF_STEP = 1.136;
const DEFAULT_GEAR12_RATIO = 132.25;
const MAGNETIC_DEADBAND_BRAKE = 423.4;
export const ACTIVE_BRAKE_FLOOR = 480;
const MAX_BRAKE_LEVEL = 4095;

/**
 * Beregner forventet svinghjul/kadence-forhold (F / RPM) for et givet Rohloff-gear (1..14).
 * @param {number} gearNum - Rohloff-gear (1..14).
 * @param {number} [gear12Ref] - Kalibreret F/RPM i Gear 12 (standard 132.25).
 * @returns {number} Forventet F/RPM-ratio.
 */
export function ratioForRohloffGear(gearNum, gear12Ref = DEFAULT_GEAR12_RATIO) {
  const safeRef = gear12Ref >= 60 && gear12Ref <= 220 ? gear12Ref : DEFAULT_GEAR12_RATIO;
  const g = Math.max(1, Math.min(14, Number(gearNum) || 12));
  return safeRef * ROHLOFF_STEP ** (g - 12);
}

/**
 * Estimerer aktivt Rohloff-gear (1..14) ud fra målt F/RPM-forhold.
 * @param {number} ratio - Målt F / RPM (raw_0x13_b_flywheel / cadence_est).
 * @param {number} [gear12Ref] - Kalibreret F/RPM i Gear 12 (standard 132.25).
 * @returns {number | null} Estimeret gear (1..14) eller null hvis ratio er ugyldig.
 */
export function estimateRohloffGearFromRatio(ratio, gear12Ref = DEFAULT_GEAR12_RATIO) {
  if (!ratio || ratio < 40) return null;
  const safeRef = gear12Ref >= 60 && gear12Ref <= 220 ? gear12Ref : DEFAULT_GEAR12_RATIO;
  const g = 12 + Math.log(ratio / safeRef) / Math.log(ROHLOFF_STEP);
  return Math.max(1, Math.min(14, Math.round(g)));
}

/**
 * 25-punkts tvær-gears fysisk bremsemodel (Gear 9..14, F = 6.789..14.168, 72..350 W, RMSE ~4.4 W).
 * W(B, F) = 55.079 * (F / 8000)^1.039 + 99.569 * (max(0, B - 423.4) / 1750)^1.624 * (F / 8000)^1.223
 * @param {number} brakeVal - Magnetbremse-niveau (0..4095).
 * @param {number} flyVal - Svinghjulshastighed F fra 0x13[2..3].
 * @returns {number} Forudsagt steady-state effekt i Watt.
 */
export function predictWattsAtBrakeAndFly(brakeVal, flyVal) {
  const b = Math.max(0, Number(brakeVal) || 0);
  const fNorm = Math.max(0.35, Math.min(2.45, (Number(flyVal) || 9600) / 8000));
  const wMech = 55.079 * fNorm ** 1.039;
  if (b <= MAGNETIC_DEADBAND_BRAKE) return wMech;
  const wMag = 99.569 * ((b - MAGNETIC_DEADBAND_BRAKE) / 1750) ** 1.624 * fNorm ** 1.223;
  return wMech + wMag;
}

/**
 * Inverterer 25-punkts fysikmodellen og finder den nødvendige feedforward-bremse (480..4095)
 * for at opnå `targetW` ved den aktuelle svinghjulshastighed `flyVal`.
 * @param {number} targetW - Ønsket mål-effekt i Watt.
 * @param {number} flyVal - Svinghjulshastighed F.
 * @returns {number} Beregnet bremseværdi (clamped til 480..4095).
 */
export function solveFeedforwardBrake(targetW, flyVal) {
  const fNorm = Math.max(0.5, Math.min(2.35, (Number(flyVal) || 9600) / 8000));
  const wMech = 55.079 * fNorm ** 1.039;
  const netMagW = Number(targetW) - wMech;
  if (netMagW <= 1.2) return ACTIVE_BRAKE_FLOOR;
  const rawB =
    MAGNETIC_DEADBAND_BRAKE + 1750 * (netMagW / (99.569 * fNorm ** 1.223)) ** (1 / 1.624);
  return Math.max(ACTIVE_BRAKE_FLOOR, Math.min(MAX_BRAKE_LEVEL, rawB));
}

/**
 * Beregner lokal bremse-følsomhed (dB / dW) omkring arbejdspunktet.
 * @param {number} targetW - Mål-effekt i Watt.
 * @param {number} flyVal - Svinghjulshastighed F.
 * @param {number} bFeedforward - Aktuel feedforward-bremse.
 * @returns {number} Følsomhed i bremse-enheder pr. Watt (4.5..16.0).
 */
export function computeLocalBrakeSensitivity(targetW, flyVal, bFeedforward) {
  const fNorm = Math.max(0.5, Math.min(2.35, (Number(flyVal) || 9600) / 8000));
  const wMech = 55.079 * fNorm ** 1.039;
  const netMagW = Math.max(18, Number(targetW) - wMech);
  const bEff = Math.max(140, (Number(bFeedforward) || 1200) - MAGNETIC_DEADBAND_BRAKE);
  return Math.max(4.5, Math.min(16.0, bEff / (1.624 * netMagW)));
}

/**
 * Beregner ERG Ro-båndets tolerance i Watt ud fra mål-watt og valgt procent.
 * @param {number} targetWatts - Aktuel mål-watt.
 * @param {number} deadbandPct - Valgt procent (f.eks. 5 for ±5%).
 * @param {boolean} [isStepProtocol] - True ved Trappetest/Workout (låser til stram ±2.5%).
 * @returns {number} Tolerance i Watt (±W).
 */
export function computeErgDeadbandWatts(targetWatts, deadbandPct, isStepProtocol = false) {
  const pct = isStepProtocol ? 2.5 : Math.max(2.0, Math.min(12.0, Number(deadbandPct) || 5.0));
  const floorW = isStepProtocol ? 3.5 : 5.0;
  return Math.max(floorW, Number(targetWatts) * (pct / 100));
}
