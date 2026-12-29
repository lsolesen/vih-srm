import { describe, expect, it } from 'vitest';
import {
  computeKuipersWmax,
  computeTimeWeightedPower,
  computeWingateFatigue,
} from '../../src/domain/physiologyMetrics.js';

describe('physiologyMetrics – Kuipers Wmax, Wingate & Trapez-energi', () => {
  it('beregner Kuipers Wmax korrekt ved ufuldendt sidste trin', () => {
    // Start 100 W, +30 W pr. 180s trin. Rytter stopper 90s (50%) inde i Trin 6 (250 W).
    // Sidst fuldførte trin = Trin 5 (220 W) + 0.5 * 30 W = 235.0 W.
    const res = computeKuipersWmax({ startW: 100, incW: 30, durS: 180 }, 6, 90, 85);
    expect(res.wmax).toBe(235);
    expect(res.wmaxWkg).toBeCloseTo(2.76, 2);
    expect(res.estVo2MaxMlKg).toBeGreaterThan(35);
  });

  it('beregner Wingate 30s Fatigue Index og effektfald præcist', () => {
    const wg = computeWingateFatigue(915, 461, 85, 25);
    expect(wg.powerDropW).toBe(454);
    expect(wg.fatigueIndexPct).toBeCloseTo(49.6, 1);
    expect(wg.fatigueRateWs).toBeCloseTo(18.2, 1);
  });

  it('integrerer tidsvægtet effekt med trapez-metoden og ignorerer pauser > 5s', () => {
    const samples = [
      { timestamp_ms: 0, watts: 200 },
      { timestamp_ms: 1000, watts: 200 },
      { timestamp_ms: 2000, watts: 300 },
      // 10s pause (skal ignoreres i aktiv tid)
      { timestamp_ms: 12000, watts: 300 },
      { timestamp_ms: 13000, watts: 300 },
    ];
    const stats = computeTimeWeightedPower(samples);
    expect(stats.activeDurationS).toBe(3);
    // Energi: 200*1 + 250*1 + 300*1 = 750 J -> 250.0 W snit, 0.8 kJ
    expect(stats.meanWatts).toBe(250);
    expect(stats.totalKj).toBe(0.8);
  });
});
