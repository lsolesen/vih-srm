/**
 * @file Ren persistens af laboratorie-indstillinger i localStorage.
 * ARKITEKTUR-GRÆNSE (src/data/): Ingen DOM-opslag — UI sender og modtager et rent LabSettings-objekt.
 */

/** @typedef {import('../types.js').LabSettings} LabSettings */

const SETTINGS_KEY = 'srm_settings_v8';
const LEGACY_SETTINGS_KEY = 'srm_settings_v7';

/**
 * Læser gemte indstillinger fra storage (standard: globalThis.localStorage).
 * @param {Pick<Storage, 'getItem'>} [storage]
 * @returns {LabSettings | null}
 */
export function readLabSettings(storage = globalThis.localStorage) {
  try {
    if (!storage) return null;
    const raw = storage.getItem(SETTINGS_KEY) || storage.getItem(LEGACY_SETTINGS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Gemmer indstillinger i storage.
 * @param {LabSettings} settings
 * @param {Pick<Storage, 'setItem'>} [storage]
 * @returns {boolean}
 */
export function writeLabSettings(settings, storage = globalThis.localStorage) {
  try {
    if (!storage) return false;
    storage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    return true;
  } catch {
    return false;
  }
}
