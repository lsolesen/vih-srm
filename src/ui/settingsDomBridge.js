/**
 * @file Synkroniserer LabSettings mellem localStorage (`settingsStore.js`) og cockpit-DOM.
 * ARKITEKTUR-GRÆNSE (src/ui/): DOM-læsning/skrivning, persistens delegeres til src/data/.
 */

import { readLabSettings, writeLabSettings } from '../data/settingsStore.js';
import { isAudioEnabled, setAudioEnabled } from './audio.js';
import { getEl, getInput } from './dom.js';

/** @type {Array<[string, string, string, boolean?]>} [settingsKey, domId, fallback, allowZero] */
const VALUE_FIELDS = [
  ['baudRate', 'baudRate', '9600'],
  ['labelSlope', 'labelSlope', '20.82'],
  ['wattScale', 'wattScale', '1.0'],
  ['cadDiv', 'cadDiv', '32'],
  ['hrDiv', 'hrDiv', '32'],
  ['athleteWeight', 'athleteWeight', '75'],
  ['ftp', 'ftpInput', '250'],
  ['rollingWindow', 'rollingWindowSelect', '3'],
  ['targetRpm', 'targetRpmInput', '90'],
  ['ergDeadbandPct', 'ergDeadbandSelect', '5'],
  ['brandName', 'brandNameInput', 'SRM Lab'],
  ['perfBrakeValV19', 'perfBrakeVal', '3150'],
  ['perf6sBrakeValV19', 'perf6sBrakeVal', '2500', true],
  ['perfAlloutBrakeVal', 'perfAlloutBrakeVal', '2350'],
  ['p6StartMode', 'p6StartMode', 'AUTO_DETECT'],
  ['wgStartMode', 'wgStartMode', 'AUTO_DETECT'],
  ['aoStartMode', 'aoStartMode', 'COUNTDOWN_3S'],
  ['perfTargetRepsV18', 'perfTargetReps', '2'],
  ['wgTargetReps', 'wgTargetReps', '1'],
  ['perfRestSec', 'perfRestSec', '90', true],
  ['perfTriggerWV19', 'perfTriggerW', '260'],
  ['wgTriggerW', 'wgTriggerW', '260'],
  ['freeBrake', 'freeBrakeSlider', '1850', true],
  ['manualBrake', 'manualBrakeSlider', '1500', true],
  ['gear12Ratio', 'gear12Ratio', '132.25'],
  ['manualRefGear', 'manualRefGear', 'AUTO'],
];

/** @type {Array<[string, string, boolean]>} [settingsKey, domId, fallback] */
const CHECKBOX_FIELDS = [
  ['showHr', 'showHrToggle', false],
  ['targetRpmEnabled', 'targetRpmToggle', false],
  ['wgEasyRollIn', 'wgEasyRollIn', true],
];

export function loadSettingsIntoDom() {
  try {
    const saved = /** @type {Record<string, any> | null} */ (readLabSettings());
    if (!saved) return;

    for (const [key, domId, , allowZero] of VALUE_FIELDS) {
      const val = saved[key];
      const input = getInput(domId);
      if (input && (allowZero ? val !== undefined : Boolean(val))) {
        input.value = String(val);
      }
    }
    for (const [key, domId] of CHECKBOX_FIELDS) {
      const input = getInput(domId);
      if (input && saved[key] !== undefined) input.checked = Boolean(saved[key]);
    }
    if (saved.theme) document.documentElement.setAttribute('data-theme', String(saved.theme));
    if (saved.skin) document.documentElement.setAttribute('data-skin', String(saved.skin));
    if (saved.cockpitSide === 'left' || saved.cockpitSide === 'right') {
      document.body.setAttribute('data-cockpit-side', saved.cockpitSide);
    }
    if (saved.soundEnabled !== undefined) {
      setAudioEnabled(Boolean(saved.soundEnabled));
      const soundBtn = getEl('soundToggleBtn');
      if (soundBtn) soundBtn.textContent = isAudioEnabled() ? '🔊' : '🔇';
    }
  } catch {
    // ignorér storage-fejl
  }
}

export function saveSettingsFromDom() {
  try {
    /** @type {Record<string, any>} */
    const payload = {
      theme: document.documentElement.getAttribute('data-theme') || 'dark',
      skin: document.documentElement.getAttribute('data-skin') || 'lab',
      cockpitSide: document.body.getAttribute('data-cockpit-side') || 'right',
      soundEnabled: isAudioEnabled(),
    };
    for (const [key, domId, fallback] of VALUE_FIELDS) {
      const input = getInput(domId);
      const raw = input ? input.value : fallback;
      payload[key] = key === 'brandName' ? String(raw).trim() : raw;
    }
    for (const [key, domId, fallback] of CHECKBOX_FIELDS) {
      const input = getInput(domId);
      payload[key] = input ? input.checked : fallback;
    }
    writeLabSettings(/** @type {import('../types.js').LabSettings} */ (payload));
  } catch {
    // ignorér storage-fejl
  }
}
