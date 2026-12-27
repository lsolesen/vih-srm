/**
 * @file Firebase & Firestore klient-initialisering med offline-first `persistentLocalCache()`.
 * ARKITEKTUR-GRÆNSE (src/data/): Kun filer i `src/data/` må importere fra `firebase/*`.
 */

import { getApps, initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth } from 'firebase/auth';
import {
  connectFirestoreEmulator,
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from 'firebase/firestore';

/**
 * @typedef {Object} FirebaseEnvConfig
 * @property {string} apiKey
 * @property {string} authDomain
 * @property {string} projectId
 * @property {string} [storageBucket]
 * @property {string} [messagingSenderId]
 * @property {string} [appId]
 * @property {boolean} [useEmulators]
 */

let cachedServices = null;

/**
 * Initialiserer Firebase App, Auth og Firestore med `persistentLocalCache()` til hurtig opstart
 * og fuld offline-robusthed i testlaboratoriet. Hvis ingen API-nøgle er konfigureret endnu,
 * returneres `null` uden at kaste fejl (så lokal IndexedDB-tilstand fortsætter uforstyrret).
 *
 * @param {Partial<FirebaseEnvConfig>} [overrideConfig]
 * @returns {{ app: import('firebase/app').FirebaseApp, db: import('firebase/firestore').Firestore, auth: import('firebase/auth').Auth } | null}
 */
export function getFirebaseServices(overrideConfig = {}) {
  if (cachedServices) return cachedServices;

  const meta = /** @type {ImportMeta & { env?: Record<string, string | undefined> }} */ (
    import.meta
  );
  const env = typeof meta !== 'undefined' && meta.env ? meta.env : {};
  const apiKey = overrideConfig.apiKey || env.VITE_FIREBASE_API_KEY || '';
  const projectId = overrideConfig.projectId || env.VITE_FIREBASE_PROJECT_ID || '';

  if (!apiKey || !projectId) {
    return null;
  }

  const existing = getApps();
  const app =
    existing.length > 0
      ? existing[0]
      : initializeApp({
          apiKey,
          authDomain:
            overrideConfig.authDomain ||
            env.VITE_FIREBASE_AUTH_DOMAIN ||
            `${projectId}.firebaseapp.com`,
          projectId,
          storageBucket: overrideConfig.storageBucket || env.VITE_FIREBASE_STORAGE_BUCKET,
          messagingSenderId:
            overrideConfig.messagingSenderId || env.VITE_FIREBASE_MESSAGING_SENDER_ID,
          appId: overrideConfig.appId || env.VITE_FIREBASE_APP_ID,
        });

  let db;
  try {
    db = initializeFirestore(app, {
      localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager(),
      }),
    });
  } catch {
    db = getFirestore(app);
  }

  const auth = getAuth(app);
  const useEmulators = overrideConfig.useEmulators ?? env.VITE_USE_FIREBASE_EMULATORS === 'true';

  if (useEmulators) {
    connectFirestoreEmulator(db, '127.0.0.1', 8080);
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  }

  cachedServices = { app, db, auth };
  return cachedServices;
}
