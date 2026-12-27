import { describe, expect, it } from 'vitest';
import {
  ACTIVE_BRAKE_FLOOR,
  computeErgDeadbandWatts,
  estimateRohloffGearFromRatio,
  predictWattsAtBrakeAndFly,
  ratioForRohloffGear,
  solveFeedforwardBrake,
} from '../../src/domain/ergPhysics.js';

describe('ergPhysics – Rohloff Speedhub 14-gear kalibrering', () => {
  it('rammer Gear 12 = 132.25 og Gear 9 ≈ 90.2 med 13.6% trin', () => {
    expect(ratioForRohloffGear(12)).toBeCloseTo(132.25, 2);
    expect(ratioForRohloffGear(9)).toBeCloseTo(90.21, 1);
    expect(estimateRohloffGearFromRatio(132.24)).toBe(12);
    expect(estimateRohloffGearFromRatio(90.16)).toBe(9);
    expect(estimateRohloffGearFromRatio(0)).toBeNull();
  });
});

describe('ergPhysics – 25-punkts SRM bremsemodel & feedforward-inversion', () => {
  it('inverterer predictWattsAtBrakeAndFly nøjagtigt over dødbåndet', () => {
    const flyGear12At90Rpm = 90 * 132.25; // ~11.902
    const targetWatts = 170;
    const brake = solveFeedforwardBrake(targetWatts, flyGear12At90Rpm);
    const predictedW = predictWattsAtBrakeAndFly(brake, flyGear12At90Rpm);

    expect(brake).toBeGreaterThan(1400);
    expect(brake).toBeLessThan(1800);
    expect(predictedW).toBeCloseTo(targetWatts, 1);
  });

  it('respekterer aktivt magnet-gulv (480) ved meget lav mål-effekt i højt gear', () => {
    const flyHigh = 107 * 132.25; // ~14.150 (egenmodstand alene ~99 W)
    const brake = solveFeedforwardBrake(95, flyHigh);
    expect(brake).toBe(ACTIVE_BRAKE_FLOOR);
  });

  it('beregner korrekt ERG Ro-bånd i Watt for Fri ERG vs. Trappetest', () => {
    // 170 W med ±5% i Fri ERG -> 8.5 W
    expect(computeErgDeadbandWatts(170, 5, false)).toBeCloseTo(8.5, 2);
    // 170 W i Trappetest låses til stram ±2.5% -> 4.25 W
    expect(computeErgDeadbandWatts(170, 7, true)).toBeCloseTo(4.25, 2);
  });
});
