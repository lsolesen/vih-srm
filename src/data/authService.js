/**
 * @file Lærer-autentificering mod Firebase Auth.
 * ARKITEKTUR-GRÆNSE (src/data/): Returnerer altid `unsubscribe()` på auth-listeners.
 */

import { onAuthStateChanged, signInWithEmailAndPassword, signOut } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { getFirebaseServices } from './firebaseClient.js';

/** @typedef {import('../types.js').FirestoreTeacherProfile} FirestoreTeacherProfile */

/**
 * Logger en lærer ind med arbejdsmail og adgangskode.
 * @param {string} email
 * @param {string} password
 * @returns {Promise<import('firebase/auth').User>}
 */
export async function signInTeacher(email, password) {
  const services = getFirebaseServices();
  if (!services) {
    throw new Error('Firebase er ikke konfigureret endnu (sæt VITE_FIREBASE_* i .env).');
  }
  const cred = await signInWithEmailAndPassword(services.auth, email.trim(), password);
  return cred.user;
}

/**
 * Logger aktiv lærer ud.
 * @returns {Promise<void>}
 */
export async function signOutTeacher() {
  const services = getFirebaseServices();
  if (!services) return;
  await signOut(services.auth);
}

/**
 * Henter lærerens skoleprofil fra `users/{uid}` (med fallback til valgt skole-ID).
 * @param {import('firebase/auth').User} user
 * @param {string} [fallbackSchoolId]
 * @returns {Promise<FirestoreTeacherProfile>}
 */
async function fetchTeacherProfile(user, fallbackSchoolId = 'standard-skole') {
  const services = getFirebaseServices();
  if (services) {
    try {
      const snap = await getDoc(doc(services.db, 'users', user.uid));
      if (snap.exists()) {
        const d = snap.data();
        return {
          uid: user.uid,
          email: user.email || '',
          displayName: d.displayName || user.displayName || user.email || 'Lærer',
          schoolId: d.schoolId || fallbackSchoolId,
          role: d.role === 'admin' ? 'admin' : 'teacher',
        };
      }
    } catch {
      // Fortsæt med fallback-profil hvis brugerdokument ikke er provisioneret endnu
    }
  }
  return {
    uid: user.uid,
    email: user.email || '',
    displayName: user.displayName || (user.email ? user.email.split('@')[0] : 'Lærer'),
    schoolId: fallbackSchoolId,
    role: 'teacher',
  };
}

/**
 * Lytter på auth-status og returnerer altid en `unsubscribe`-funktion jf. AGENTS.md.
 * @param {(profile: FirestoreTeacherProfile | null) => void} onChange
 * @param {string} [fallbackSchoolId]
 * @returns {() => void} Unsubscribe-funktion.
 */
export function subscribeTeacherAuth(onChange, fallbackSchoolId = 'standard-skole') {
  const services = getFirebaseServices();
  if (!services) {
    onChange(null);
    return () => {};
  }
  return onAuthStateChanged(services.auth, async (user) => {
    if (!user) {
      onChange(null);
      return;
    }
    const profile = await fetchTeacherProfile(user, fallbackSchoolId);
    onChange(profile);
  });
}
