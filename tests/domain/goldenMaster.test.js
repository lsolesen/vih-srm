import fs from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { fitCrc16 } from '../../src/domain/fitEncoder.js';

/**
 * Indlæser de nuværende IIFE-moduler (utils, metrics, export) i en isoleret sandbox,
 * så vi fastlåser deres eksakte produktionsadfærd før Fase 2-4 refaktorering.
 */
function loadLegacyMetricsAndExport() {
  const ctx = {
    window: { SRM: {} },
    document: { getElementById: () => null },
    console,
    Math,
    Date,
    Array,
    Object,
    Number,
    String,
    Boolean,
    Uint8Array,
    DataView,
    ArrayBuffer,
    TextEncoder,
    isFinite: Number.isFinite,
    isNaN: Number.isNaN,
  };
  vm.createContext(ctx);
  for (const file of ['js/utils.js', 'js/metrics.js', 'js/export.js']) {
    vm.runInContext(fs.readFileSync(file, 'utf8'), ctx, { filename: file });
  }
  return /** @type {any} */ (ctx.window.SRM);
}

/**
 * Genererer en deterministisk sample-serie.
 * @param {number} count
 * @param {(i: number) => Record<string, any>} builder
 */
function makeSamples(count, builder) {
  const t0 = 1798000000000;
  return Array.from({ length: count }, (_, i) => ({
    timestamp_ms: t0 + i * 1000,
    elapsed_s: i.toFixed(2),
    step_elapsed_s: '',
    mode: 'ERG',
    target_watts: 150,
    target_cadence: 90,
    watts: 150,
    watts_rolling: 150,
    w_per_kg: 2.0,
    cadence_est: 90,
    hr_bpm: 140,
    raw_0x13_a: 150,
    raw_0x13_b_flywheel: 11900,
    raw_0x14_a: 2880,
    brake_0x23: 1550,
    comms_ok: true,
    stage: '',
    marker: '',
    qc_severity: 'ok',
    qc_flags: '',
    ...builder(i),
  }));
}

describe('Golden-Master – Eksisterende protokolberegninger & FIT-eksport', () => {
  const srm = loadLegacyMetricsAndExport();

  it('låser Max-trappetest (Kuipers Wmax + 3 trin)', () => {
    const samples = makeSamples(300, (i) => {
      const stage = i < 120 ? 1 : i < 240 ? 2 : 3;
      const target = stage === 1 ? 100 : stage === 2 ? 130 : 160;
      return {
        stage,
        target_watts: target,
        watts: target,
        cadence_est: 88,
        hr_bpm: 120 + stage * 15,
      };
    });

    const summary = srm.metrics.computeProtocolSummary(samples, {
      testType: 'STEP_MAX',
      athleteWeight: 80,
      stepConfig: { startW: 100, incW: 30, durS: 120 },
      finalStage: 3,
      finalSecInStage: 60,
    });

    expect(summary.stages.length).toBe(3);
    expect(summary.wmax).toBe(145);
    expect(summary.wmaxWkg).toBeCloseTo(1.81, 2);
    expect(summary.meanWatts).toBeCloseTo(124, 0);
  });

  it('låser 30s Wingate (Peak 5s, Min 5s, Fatigue Index & 6 tidsblokke)', () => {
    const samples = makeSamples(30, (i) => {
      const w = Math.round(900 - i * 15);
      return {
        mode: 'PERF',
        target_watts: '',
        stage: 1,
        step_elapsed_s: i,
        watts: w,
        cadence_est: Math.round(125 - i * 1.2),
        brake_0x23: 2600,
      };
    });

    const summary = srm.metrics.computeProtocolSummary(samples, {
      testType: 'WINGATE_30',
      athleteWeight: 75,
    });

    expect(summary.peakWatts).toBe(900);
    expect(summary.wingatePeak5s).toBeGreaterThan(850);
    expect(summary.wingateMin5s).toBeLessThan(550);
    expect(summary.fatigueIndexPct).toBeGreaterThan(35);
    expect(summary.timeBins.length).toBe(6);
  });

  it('låser 2x 6s Peak Power & 5-min All-Out pacing-split', () => {
    const s6 = makeSamples(12, (i) => ({
      mode: 'PERF',
      stage: i < 6 ? 1 : 2,
      step_elapsed_s: i % 6,
      watts: i < 6 ? 950 : 1020,
      cadence_est: 120,
    }));
    const sum6 = srm.metrics.computeProtocolSummary(s6, { testType: 'PEAK_6S', athleteWeight: 80 });
    expect(sum6.stages.length).toBe(2);
    expect(sum6.peakWatts).toBe(1020);

    const s5m = makeSamples(60, (i) => ({
      mode: 'PERF',
      stage: 1,
      watts: i < 30 ? 320 : 280,
      cadence_est: 92,
    }));
    const sum5m = srm.metrics.computeProtocolSummary(s5m, {
      testType: 'ALLOUT_5M',
      athleteWeight: 75,
    });
    expect(sum5m.firstHalfW).toBe(319);
    expect(sum5m.secondHalfW).toBeCloseTo(280, 0);
  });

  it('låser binær encodeFITBytes (14-byte header, .FIT magic & gyldig CRC-16)', () => {
    const samples = makeSamples(10, (i) => ({
      stage: i < 5 ? 1 : 2,
      target_watts: i < 5 ? 150 : 180,
      watts: i < 5 ? 150 : 180,
    }));
    const bytes = srm.exporter.encodeFITBytes({
      name: 'Golden FIT',
      testType: 'STEP_SUBMAX',
      createdAt: samples[0].timestamp_ms,
      durationS: 9,
      samples,
    });

    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(bytes.length).toBeGreaterThan(100);
    expect(bytes[0]).toBe(14);
    expect(String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11])).toBe('.FIT');

    const fileCrc = bytes[bytes.length - 2] | (bytes[bytes.length - 1] << 8);
    expect(fitCrc16(bytes, 0, bytes.length - 2)).toBe(fileCrc);
  });
});
