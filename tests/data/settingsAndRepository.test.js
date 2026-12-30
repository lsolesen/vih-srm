import { describe, expect, it } from 'vitest';
import { readLabSettings, writeLabSettings } from '../../src/data/settingsStore.js';
import { mapLocalRecordToFirestoreDoc } from '../../src/data/testRepository.js';

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => {
      map.set(k, String(v));
    },
  };
}

describe('settingsStore.js', () => {
  it('gemmer og indlæser LabSettings korrekt', () => {
    const store = createMemoryStorage();
    const ok = writeLabSettings(/** @type {any} */ ({ athleteWeight: 78, ftp: 280 }), store);
    expect(ok).toBe(true);
    expect(readLabSettings(store)).toEqual({ athleteWeight: 78, ftp: 280 });
  });

  it('falder tilbage til legacy srm_settings_v7 og håndterer ugyldig JSON', () => {
    const legacy = createMemoryStorage({ srm_settings_v7: JSON.stringify({ theme: 'light' }) });
    expect(readLabSettings(legacy)).toEqual({ theme: 'light' });

    const broken = createMemoryStorage({ srm_settings_v8: '{not-valid-json' });
    expect(readLabSettings(broken)).toBeNull();
    expect(readLabSettings(/** @type {any} */ (null))).toBeNull();
  });
});

describe('testRepository.js', () => {
  it('mapper LocalTestRecord til letvægts FirestoreTestDocument uden rå samples', () => {
    const doc = mapLocalRecordToFirestoreDoc(
      /** @type {any} */ ({
        name: 'Wingate Test',
        testType: 'WINGATE_30',
        athleteWeight: 72,
        ftpWatts: 260,
        createdAt: 1_700_000_000_000,
        durationS: 30,
        avgWatts: 620,
        peakWatts: 980,
        sampleCount: 300,
        samples: [{ watts: 980 }],
        markers: [{ label: 'M1' }],
      }),
      { schoolId: 'vih', uid: 'teacher-1', teacherName: 'Lars', classGroup: 'Idræt A' }
    );

    expect(doc.schoolId).toBe('vih');
    expect(doc.classGroup).toBe('Idræt A');
    expect(doc.peakWatts).toBe(980);
    expect(doc.schemaVersion).toBe(1);
    expect('samples' in doc).toBe(false);
  });
});
