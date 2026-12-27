/**
 * @file Repository for synkronisering og hentning af ergometertests i Firestore.
 * ARKITEKTUR-GRÆNSE (src/data/): Ingen ubegrænsede `onSnapshot` på hele collections!
 * Bruger `getDocs` med eksplicitte `where`-filtre og `limit` som standard.
 */

import { collection, doc, getDocs, limit, orderBy, query, setDoc, where } from 'firebase/firestore';
import { getFirebaseServices } from './firebaseClient.js';

/** @typedef {import('../types.js').FirestoreTestDocument} FirestoreTestDocument */
/** @typedef {import('../types.js').LocalTestRecord} LocalTestRecord */
/** @typedef {import('../types.js').TestProtocolType} TestProtocolType */

/**
 * Konverterer en lokal testoptagelse til et letvægts Firestore-dokument (< 50 KB uden rå 15 Hz samples),
 * klar til hurtig synkronisering til skolens sky-arkiv.
 *
 * @param {LocalTestRecord} record - Lokal testgang.
 * @param {{ schoolId: string, uid: string, teacherName: string, classGroup?: string }} owner - Lærer-kontekst.
 * @returns {FirestoreTestDocument}
 */
export function mapLocalRecordToFirestoreDoc(record, owner) {
  return {
    schoolId: owner.schoolId,
    createdByUid: owner.uid,
    teacherName: owner.teacherName,
    name: record.name || 'Uden navn',
    classGroup: owner.classGroup || '',
    testType: record.testType || 'GENERAL',
    athleteWeightKg: Number(record.athleteWeight) || 75,
    ftpWatts: Number(record.ftpWatts) || 250,
    createdAtMs: Number(record.createdAt) || Date.now(),
    durationS: Number(record.durationS) || 0,
    avgWatts: Number(record.avgWatts) || 0,
    peakWatts: Number(record.peakWatts) || 0,
    sampleCount: Number(record.sampleCount) || 0,
    qcStatus: record.qcStatus || 'OK',
    qcFlags: Array.isArray(record.qcFlags) ? record.qcFlags : [],
    calibration: record.calibration,
    summary: record.summary,
    markers: Array.isArray(record.markers) ? record.markers : [],
    schemaVersion: 1,
  };
}

/**
 * Gemmer et test-resumé i skolens Firestore-arkiv (`schools/{schoolId}/ergometerTests/{testId}`).
 * @param {FirestoreTestDocument} testDoc - Valideret testdokument.
 * @param {string} [customId] - Valgfrit dokument-ID.
 * @returns {Promise<string | null>} Gemt dokument-ID (eller null hvis Firebase ikke er sat op endnu).
 */
export async function saveTestSummaryToCloud(testDoc, customId) {
  const services = getFirebaseServices();
  if (!services) return null;

  const colRef = collection(services.db, 'schools', testDoc.schoolId, 'ergometerTests');
  const docRef = customId ? doc(colRef, customId) : doc(colRef);
  await setDoc(docRef, testDoc, { merge: true });
  return docRef.id;
}

/**
 * Henter testgange for en skole med påkrævede filtre og `limit` (aldrig åbne fuld-collection reads).
 * @param {Object} params
 * @param {string} params.schoolId - Skolens ID.
 * @param {TestProtocolType} [params.testType] - Valgfrit filter på testtype (f.eks. 'WINGATE_30').
 * @param {string} [params.classGroup] - Valgfrit filter på hold/klasse.
 * @param {number} [params.maxResults] - Maks antal dokumenter (standard 50, loft 200).
 * @returns {Promise<Array<FirestoreTestDocument & { id: string }>>}
 */
export async function fetchSchoolTestsFiltered(params) {
  const services = getFirebaseServices();
  if (!services) return [];

  const maxRows = Math.max(1, Math.min(200, Number(params.maxResults) || 50));
  const colRef = collection(services.db, 'schools', params.schoolId, 'ergometerTests');

  /** @type {import('firebase/firestore').QueryConstraint[]} */
  const constraints = [];
  if (params.testType) {
    constraints.push(where('testType', '==', params.testType));
  }
  if (params.classGroup) {
    constraints.push(where('classGroup', '==', params.classGroup));
  }
  constraints.push(orderBy('createdAtMs', 'desc'));
  constraints.push(limit(maxRows));

  const snap = await getDocs(query(colRef, ...constraints));
  return snap.docs.map((d) => {
    const data = /** @type {FirestoreTestDocument} */ (d.data());
    return {
      ...data,
      id: d.id,
    };
  });
}

/**
 * Gemmer både det lette oversigtsdokument OG rådata-chunks (400 samples/chunk) i Firestore,
 * så kolleger på andre computere kan hente hele grafen ned under Firestores 1 MB-grænse.
 *
 * @param {LocalTestRecord} record
 * @param {{ schoolId: string, uid: string, teacherName: string, classGroup?: string }} owner
 * @returns {Promise<string | null>} Oprettet Firestore testId.
 */
export async function saveFullTestToSchoolCloud(record, owner) {
  const services = getFirebaseServices();
  if (!services) return null;

  const summaryDoc = mapLocalRecordToFirestoreDoc(record, owner);
  const testsCol = collection(services.db, 'schools', owner.schoolId, 'ergometerTests');
  const testRef = doc(testsCol);
  await setDoc(testRef, summaryDoc);

  const samples = Array.isArray(record.samples) ? record.samples : [];
  const CHUNK_SIZE = 400;
  for (let i = 0; i < samples.length; i += CHUNK_SIZE) {
    const seq = Math.floor(i / CHUNK_SIZE);
    const chunkId = `chunk_${String(seq).padStart(4, '0')}`;
    const chunkRef = doc(services.db, testRef.path, 'sampleChunks', chunkId);
    await setDoc(chunkRef, {
      seq,
      schoolId: owner.schoolId,
      createdByUid: owner.uid,
      samples: samples.slice(i, i + CHUNK_SIZE),
    });
  }
  return testRef.id;
}
