import { describe, expect, it } from 'vitest';
import { computeProtocolSummary } from '../../src/domain/protocolSummary.js';
import {
  computeRollingBest,
  computeSingleSprintProfile,
  computeTimeWeightedMeanRange,
  computeTotalKj,
  extractTimeAndWatts,
  filterSprintActiveWindow,
} from '../../src/domain/sprintProfile.js';

/**
 * Genererer syntetiske samples med 0,5 s interval.
 * @param {number} count
 * @param {(sec: number, idx: number) => Record<string, any>} build
 */
function makeSamples(count, build) {
  const t0 = 1_700_000_000_000;
  return Array.from({ length: count }, (_, idx) => {
    const sec = idx * 0.5;
    return {
      timestamp_ms: t0 + Math.round(sec * 1000),
      elapsed_s: sec,
      step_elapsed_s: sec,
      mode: 'ERG',
      watts: 200,
      cadence_est: 90,
      hr: 145,
      target_watts: 200,
      brake_0x23: 1500,
      stage: 1,
      ...build(sec, idx),
    };
  });
}

describe('sprintProfile.js', () => {
  it('beregner tid, kJ, vægtet gennemsnit og rolling best præcist', () => {
    const samples = makeSamples(21, (sec) => ({
      watts: sec >= 4 && sec <= 9 ? 400 : 200,
    }));
    const pre = extractTimeAndWatts(samples);
    expect(pre.t[pre.t.length - 1]).toBeCloseTo(10, 2);
    expect(computeTotalKj(samples, pre)).toBeGreaterThan(2.5);
    expect(computeTimeWeightedMeanRange(samples, 0, samples.length - 1)).toBeGreaterThan(250);
    expect(computeRollingBest(samples, 5)).toBeCloseTo(400, 0);
  });

  it('filtrerer sprint-vindue og beregner Wingate-profil med 6 tids-bins og fatigue index', () => {
    const samples = makeSamples(61, (sec) => ({
      mode: 'PERF',
      watts: Math.round(1000 * Math.exp(-0.02 * sec)),
      cadence_est: Math.round(130 - sec),
      brake_0x23: 2600,
      stage: 1,
    }));

    const active = filterSprintActiveWindow(samples, 30);
    expect(active.length).toBeGreaterThan(40);

    const prof = computeSingleSprintProfile(samples, 'WINGATE_30', 75);
    expect(prof.peakWatts).toBe(1000);
    expect(prof.timeBins).toHaveLength(6);
    expect(prof.wingatePeak5s).toBeGreaterThan(prof.wingateMin5s);
    expect(prof.fatigueIndexPct).toBeGreaterThan(20);
    expect(prof.powerDropW).toBeGreaterThan(200);
  });
});

describe('protocolSummary.js', () => {
  it('beregner Kuipers Wmax og estimeret VO2max for STEP_MAX', () => {
    const samples = makeSamples(20, (sec) => ({
      stage: sec < 5 ? 1 : 2,
      target_watts: sec < 5 ? 100 : 130,
      watts: sec < 5 ? 100 : 130,
    }));

    const summary = computeProtocolSummary(samples, {
      testType: 'STEP_MAX',
      athleteWeight: 75,
      stepConfig: { startW: 100, incW: 30, durS: 180 },
      finalStage: 5,
      finalSecInStage: 90,
    });

    // 4 fuldførte trin (100, 130, 160, 190) + 90/180 * 30 = 205 W
    expect(summary.wmax).toBe(205);
    expect(summary.wmaxWkg).toBeCloseTo(205 / 75, 2);
    expect(summary.estVo2MaxMlKg).toBeGreaterThan(30);
    expect(summary.stages.length).toBe(2);
  });

  it('beregner split-forskel for ALLOUT_5M og vælger bedste sprint i PEAK_6S', () => {
    const alloutSamples = makeSamples(40, (sec) => ({
      mode: 'PERF',
      watts: sec < 10 ? 350 : 300,
    }));
    const allout = computeProtocolSummary(alloutSamples, {
      testType: 'ALLOUT_5M',
      athleteWeight: 70,
    });
    expect(allout.firstHalfW).toBeGreaterThan(allout.secondHalfW);
    expect(allout.splitDiffPct).toBeLessThan(0);

    const s1 = makeSamples(13, (sec) => ({
      mode: 'PERF',
      stage: 1,
      step_elapsed_s: sec,
      watts: 850,
    }));
    const s2 = makeSamples(13, (sec) => ({
      mode: 'PERF',
      stage: 2,
      timestamp_ms: 1_700_000_020_000 + Math.round(sec * 1000),
      elapsed_s: 20 + sec,
      step_elapsed_s: sec,
      watts: 1050,
    }));
    const peak6 = computeProtocolSummary([...s1, ...s2], {
      testType: 'PEAK_6S',
      athleteWeight: 80,
    });
    expect(peak6.sprintCount).toBe(2);
    expect(peak6.bestSprintNum).toBe(2);
    expect(peak6.bestSprintMeanW).toBeGreaterThanOrEqual(1000);
  });
});
