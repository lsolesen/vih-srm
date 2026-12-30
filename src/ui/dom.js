/**
 * @file Typede DOM-hjælpere og formatering til UI-laget.
 * ARKITEKTUR-GRÆNSE (src/ui/): Kun DOM/UI-hjælpere, ingen Firebase/hardware-kald.
 */

/**
 * Henter et vilkårligt HTML-element efter ID.
 * @param {string} id
 * @returns {HTMLElement | null}
 */
export function getEl(id) {
  return typeof document !== 'undefined' ? document.getElementById(id) : null;
}

/**
 * Henter et typet HTMLInputElement efter ID.
 * @param {string} id
 * @returns {HTMLInputElement | null}
 */
export function getInput(id) {
  return /** @type {HTMLInputElement | null} */ (getEl(id));
}

/**
 * Henter et typet HTMLSelectElement efter ID.
 * @param {string} id
 * @returns {HTMLSelectElement | null}
 */
export function getSelect(id) {
  return /** @type {HTMLSelectElement | null} */ (getEl(id));
}

/**
 * Henter et typet HTMLCanvasElement efter ID.
 * @param {string} id
 * @returns {HTMLCanvasElement | null}
 */
export function getCanvas(id) {
  return /** @type {HTMLCanvasElement | null} */ (getEl(id));
}

/**
 * Viser eller skjuler fejl-banneret i topbaren.
 * @param {string} msg
 */
export function showError(msg) {
  const box = getEl('errorBox');
  if (!box) return;
  if (!msg) {
    box.style.display = 'none';
    box.textContent = '';
    return;
  }
  box.style.display = 'block';
  box.textContent = `Fejl: ${msg}`;
}

/**
 * Formaterer sekunder som mm:ss.
 * @param {number} sec
 * @returns {string}
 */
export function formatTime(sec) {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

/**
 * Escaper HTML-specialtegn sikkert før innerHTML.
 * @param {unknown} str
 * @returns {string}
 */
export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Asynkron pause i millisekunder.
 * @param {number} ms
 * @returns {Promise<void>}
 */
export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
