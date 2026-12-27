import { readFileSync } from 'node:fs';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';

let testEnv;

function buildValidTestPayload(overrides = {}) {
  return {
    schoolId: 'vih-lab',
    createdByUid: 'teacher-1',
    teacherName: 'Anders Lærer',
    name: '30s Wingate - Elev A',
    classGroup: 'Idræt Vinter 2026',
    testType: 'WINGATE_30',
    athleteWeightKg: 78,
    ftpWatts: 260,
    createdAtMs: 1797925201317,
    durationS: 30.0,
    avgWatts: 665,
    peakWatts: 931,
    sampleCount: 440,
    qcStatus: 'OK',
    qcFlags: [],
    schemaVersion: 1,
    ...overrides,
  };
}

beforeAll(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: 'demo-srm-ergometer-lab',
    firestore: {
      host: '127.0.0.1',
      port: 8080,
      rules: readFileSync('firestore.rules', 'utf8'),
    },
  });
});

beforeEach(async () => {
  await testEnv.clearFirestore();
});

afterAll(async () => {
  if (testEnv) await testEnv.cleanup();
});

describe('firestore.rules – Multi-tenant skole- og lærersikkerhed', () => {
  it('tillader en indlogget lærer på samme skole at oprette og læse en gyldig testgang', async () => {
    const teacherCtx = testEnv.authenticatedContext('teacher-1', {
      schoolId: 'vih-lab',
      role: 'teacher',
    });
    const db = teacherCtx.firestore();
    const ref = doc(db, 'schools/vih-lab/ergometerTests/test-001');

    await assertSucceeds(setDoc(ref, buildValidTestPayload()));
    await assertSucceeds(getDoc(ref));
  });

  it('afviser læsning og skrivning på tværs af skoler', async () => {
    const otherSchoolCtx = testEnv.authenticatedContext('teacher-2', {
      schoolId: 'anden-skole',
      role: 'teacher',
    });
    const db = otherSchoolCtx.firestore();
    const ref = doc(db, 'schools/vih-lab/ergometerTests/test-001');

    await assertFails(setDoc(ref, buildValidTestPayload({ createdByUid: 'teacher-2' })));
    await assertFails(getDoc(ref));
  });

  it('afviser ugyldige fysiologiske data (f.eks. negativ watt eller urealistisk vægt)', async () => {
    const teacherCtx = testEnv.authenticatedContext('teacher-1', {
      schoolId: 'vih-lab',
      role: 'teacher',
    });
    const db = teacherCtx.firestore();
    const ref = doc(db, 'schools/vih-lab/ergometerTests/test-bad');

    await assertFails(setDoc(ref, buildValidTestPayload({ athleteWeightKg: 5, avgWatts: -20 })));
  });

  it('tillader oprettelse af sampleChunks (<=500 samples) på egen skole og afviser >500 samples', async () => {
    const teacherCtx = testEnv.authenticatedContext('teacher-1', {
      schoolId: 'vih-lab',
      role: 'teacher',
    });
    const db = teacherCtx.firestore();
    const okChunk = doc(db, 'schools/vih-lab/ergometerTests/test-001/sampleChunks/chunk_0000');
    await assertSucceeds(
      setDoc(okChunk, {
        seq: 0,
        schoolId: 'vih-lab',
        createdByUid: 'teacher-1',
        samples: [
          { t: 0, w: 170 },
          { t: 1, w: 172 },
        ],
      })
    );

    const oversizedChunk = doc(
      db,
      'schools/vih-lab/ergometerTests/test-001/sampleChunks/chunk_bad'
    );
    await assertFails(
      setDoc(oversizedChunk, {
        seq: 1,
        schoolId: 'vih-lab',
        createdByUid: 'teacher-1',
        samples: new Array(505).fill({ w: 170 }),
      })
    );
  });
});
