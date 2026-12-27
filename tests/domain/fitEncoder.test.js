import { describe, expect, it } from 'vitest';
import {
  buildLapSegments,
  fitCrc16,
  serializeSamplesToCSV,
  toFitTimestamp,
} from '../../src/domain/fitEncoder.js';

describe('fitEncoder – Binær FIT CRC-16, Laps & CSV', () => {
  it('beregner deterministisk Garmin FIT CRC-16 og opdager 1-byte ændring', () => {
    const hdr = new Uint8Array([14, 0x20, 0x93, 0x08, 120, 0, 0, 0, 0x2e, 0x46, 0x49, 0x54]);
    const crc1 = fitCrc16(hdr, 0, 12);
    expect(crc1).toBeGreaterThan(0);
    hdr[4] = 121;
    expect(fitCrc16(hdr, 0, 12)).not.toBe(crc1);
  });

  it('opdeler Laps pr. trin og eksporterer gyldig CSV', () => {
    const samples = /** @type {any[]} */ ([
      {
        timestamp_ms: 1797925200000,
        elapsed_s: '0.00',
        mode: 'ERG',
        watts: 150,
        cadence_est: 88,
        stage: 1,
        marker: '',
      },
      {
        timestamp_ms: 1797925201000,
        elapsed_s: '1.00',
        mode: 'ERG',
        watts: 152,
        cadence_est: 89,
        stage: 1,
        marker: '',
      },
      {
        timestamp_ms: 1797925202000,
        elapsed_s: '2.00',
        mode: 'ERG',
        watts: 180,
        cadence_est: 90,
        stage: 2,
        marker: '',
      },
    ]);
    expect(buildLapSegments(samples)).toEqual([
      [0, 1],
      [2, 2],
    ]);
    expect(toFitTimestamp(1797925200000)).toBeGreaterThan(1000000000);
    const csv = serializeSamplesToCSV(samples);
    expect(csv.split('\n').length).toBe(4);
  });
});
