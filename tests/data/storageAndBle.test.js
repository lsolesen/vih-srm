import { beforeEach, describe, expect, it } from 'vitest';
import {
  appendDraftChunk,
  clearActiveDraft,
  deleteTestRecord,
  getActiveDraft,
  getAllTestRecords,
  saveTestRecord,
} from '../../src/data/localTestDb.js';
import { readLabSettings, writeLabSettings } from '../../src/data/settingsStore.js';
import { parseHeartRateMeasurement } from '../../src/hardware/bleHeartRate.js';

describe('settingsStore – Ren localStorage persistens', () => {
  it('skriver og læser LabSettings uden DOM', () => {
    /** @type {Record<string, string>} */
    const map = {};
    const mockStorage = {
      getItem: (k) => map[k] ?? null,
      setItem: (k, v) => {
        map[k] = String(v);
      },
    };
    expect(readLabSettings(mockStorage)).toBeNull();
    expect(writeLabSettings({ athleteWeight: 82, ftp: 270, theme: 'dark' }, mockStorage)).toBe(
      true
    );
    expect(readLabSettings(mockStorage)).toEqual({
      athleteWeight: 82,
      ftp: 270,
      theme: 'dark',
    });
  });
});

describe('localTestDb – CRUD & chunked crash-recovery (memory fallback i Node)', () => {
  beforeEach(async () => {
    await clearActiveDraft();
    const all = await getAllTestRecords();
    for (const t of all) {
      if (t.id) await deleteTestRecord(t.id);
    }
  });

  it('gemmer, henter og sletter testgange', async () => {
    const id = await saveTestRecord(
      /** @type {any} */ ({
        name: 'Unit Test Gang',
        testType: 'GENERAL',
        createdAt: 1798000000000,
        avgWatts: 160,
        peakWatts: 210,
      })
    );
    const list = await getAllTestRecords();
    expect(list.length).toBe(1);
    expect(list[0].name).toBe('Unit Test Gang');

    await deleteTestRecord(id);
    expect((await getAllTestRecords()).length).toBe(0);
  });

  it('samler chunked crash-draft korrekt ved gendannelse', async () => {
    const t0 = 1798000000000;
    await appendDraftChunk(
      { name: 'Crash Test', testType: 'STEP_SUBMAX', createdAt: t0, athleteWeight: 80 },
      [
        { timestamp_ms: t0, watts: 150 },
        { timestamp_ms: t0 + 1000, watts: 170 },
      ],
      1
    );
    const recovered = await getActiveDraft();
    expect(recovered).not.toBeNull();
    expect(recovered?.name).toBe('Crash Test');
    expect(recovered?.avgWatts).toBe(160);
    expect(recovered?.peakWatts).toBe(170);
    expect(recovered?.qcFlags).toContain('RECOVERED_DRAFT');
  });
});

describe('bleHeartRate – GATT 8-bit og 16-bit dekodning', () => {
  it('dekoder 8-bit og 16-bit Heart Rate Measurement pakker præcist', () => {
    const buf8 = new ArrayBuffer(2);
    const dv8 = new DataView(buf8);
    dv8.setUint8(0, 0x00); // 8-bit flag
    dv8.setUint8(1, 148);
    expect(parseHeartRateMeasurement(dv8)).toBe(148);

    const buf16 = new ArrayBuffer(3);
    const dv16 = new DataView(buf16);
    dv16.setUint8(0, 0x01); // 16-bit flag
    dv16.setUint16(1, 192, true);
    expect(parseHeartRateMeasurement(dv16)).toBe(192);
  });
});
