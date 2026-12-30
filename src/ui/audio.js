/**
 * @file Web Audio API lydsignaler til nedtælling, trinskift og sprint-trigger.
 * ARKITEKTUR-GRÆNSE (src/ui/): Ren browser-lyd uden domæne- eller datakald.
 */

let soundEnabled = true;
/** @type {AudioContext | null} */
let audioCtx = null;

/** @returns {boolean} */
export function isAudioEnabled() {
  return soundEnabled;
}

/** @param {boolean} val */
export function setAudioEnabled(val) {
  soundEnabled = Boolean(val);
}

/**
 * Afspiller et kort lydsignal hvis lyd er aktiveret.
 * @param {number} [freq]
 * @param {number} [durationMs]
 * @param {OscillatorType} [type]
 */
export function playBeep(freq = 880, durationMs = 120, type = 'sine') {
  if (!soundEnabled || typeof window === 'undefined') return;
  try {
    const win =
      /** @type {Window & { AudioContext?: typeof AudioContext, webkitAudioContext?: typeof AudioContext }} */ (
        window
      );
    const Ctx = win.AudioContext || win.webkitAudioContext;
    if (!Ctx) return;
    const ctx = audioCtx || new Ctx();
    audioCtx = ctx;
    if (ctx.state === 'suspended') void ctx.resume();

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.14, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + durationMs / 1000);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + durationMs / 1000);
  } catch {
    // ignorér autoplay-blokering
  }
}
