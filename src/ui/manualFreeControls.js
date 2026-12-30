/**
 * @file Manuel bremse, Fri/Vej-modstand og Rohloff gear-indikator.
 * ARKITEKTUR-GRÆNSE (src/ui/): DOM-opdateringer; fysik importeres fra src/domain/ergPhysics.js.
 */

import {
  estimateRohloffGearFromRatio,
  predictWattsAtBrakeAndFly,
  ratioForRohloffGear,
  solveFeedforwardBrake,
} from '../domain/ergPhysics.js';
import { getEl, getInput } from './dom.js';
import { getGear12RefRatio } from './srmController.js';

/**
 * @param {{
 *   state: Record<string, any>,
 *   onPerfModeGearUpdate: () => void
 * }} ctx
 */
export function createManualFreeControls(ctx) {
  const { state } = ctx;

  function getDefaultGear12Ratio() {
    return getGear12RefRatio();
  }

  /** @param {number} ratio */
  function estimateRohloffGear(ratio) {
    if (!ratio || ratio < 40) return null;
    return estimateRohloffGearFromRatio(ratio, getDefaultGear12Ratio());
  }

  function getActiveOrSelectedManualRatio() {
    const sel = getInput('manualRefGear')?.value || 'AUTO';
    if (sel && sel !== 'AUTO') {
      return ratioForRohloffGear(Number(sel), getDefaultGear12Ratio());
    }
    return state.flyPerCadRatio || getDefaultGear12Ratio();
  }

  /**
   * @param {number} brakeVal
   * @param {number} rpm
   * @param {number} [ratio]
   */
  function predictSteadyWatts(brakeVal, rpm, ratio) {
    const b = Math.max(0, Number(brakeVal) || 0);
    const r = ratio || state.flyPerCadRatio || getDefaultGear12Ratio();
    return Math.round(predictWattsAtBrakeAndFly(b, rpm * r));
  }

  /**
   * @param {number} targetW
   * @param {number} rpm
   * @param {number} [ratio]
   */
  function solveBrakeForTargetWatts(targetW, rpm, ratio) {
    const r = ratio || state.flyPerCadRatio || getDefaultGear12Ratio();
    const solved = solveFeedforwardBrake(targetW, rpm * r);
    return Math.max(480, Math.min(3950, Math.round(solved / 25) * 25));
  }

  function updateManualBrakeUI() {
    const slider = getInput('manualBrakeSlider');
    if (slider) slider.value = String(state.manualBrake);
    const valEl = getEl('manualBrakeVal');
    if (valEl) valEl.textContent = String(state.manualBrake);

    const ratio = getActiveOrSelectedManualRatio();
    const gEst = estimateRohloffGear(ratio) || 12;
    const refGear = getInput('manualRefGear');
    const isLiveMeasured = Boolean(state.flyPerCadRatio && (!refGear || refGear.value === 'AUTO'));

    const gearBadge = getEl('manualGearBadge');
    if (gearBadge) {
      gearBadge.textContent = `${isLiveMeasured ? 'Live Gear ~' : 'Valgt Gear ~'}${gEst} (F/RPM ${Math.round(ratio)})`;
    }
    const preview = getEl('manualPowerPreview');
    if (preview) {
      const w80 = predictSteadyWatts(state.manualBrake, 80, ratio);
      const w90 = predictSteadyWatts(state.manualBrake, 90, ratio);
      preview.textContent = `Gear ~${gEst}: ~${w80} W @ 80 RPM • ~${w90} W @ 90 RPM`;
    }

    const pBtns = document.querySelectorAll('.presetBrakeBtn');
    for (const btn of pBtns) {
      const bVal = Number(btn.getAttribute('data-val')) || 1500;
      const baseLbl =
        btn.getAttribute('data-label') || (bVal <= 1400 ? 'Let' : bVal <= 2300 ? 'Mellem' : 'Tung');
      const wEst90 = predictSteadyWatts(bVal, 90, ratio);
      btn.textContent = `${baseLbl} (~${wEst90} W @ 90rpm / ${bVal})`;
      btn.classList.toggle('active', bVal === state.manualBrake);
    }

    if (state.mode === 'MANUAL') {
      const targetEl = getEl('mTarget');
      const brakeEl = getEl('mBrake');
      if (targetEl) targetEl.textContent = `B${state.manualBrake}`;
      if (brakeEl) brakeEl.textContent = String(state.manualBrake);
      state.modeChanged = true;
    }
  }

  function updateFreePowerPreviewText() {
    const preview = getEl('freePowerPreview');
    if (!preview) return;
    const ratio = state.flyPerCadRatio || getDefaultGear12Ratio();
    const gEst = estimateRohloffGear(ratio) || 12;
    const w85 = predictSteadyWatts(state.freeBrake, 85, ratio);
    const w95 = predictSteadyWatts(state.freeBrake, 95, ratio);
    preview.textContent = `Gear ~${gEst}: ~${w85} W @ 85 RPM • ~${w95} W @ 95 RPM`;
  }

  function updateFreeRoadUI() {
    const slider = getInput('freeBrakeSlider');
    if (slider) slider.value = String(state.freeBrake);
    const valEl = getEl('freeBrakeVal');
    if (valEl) valEl.textContent = String(state.freeBrake);

    const btns = document.querySelectorAll('.freeProfileBtn');
    for (const btn of btns) {
      const bVal = Number(btn.getAttribute('data-brake'));
      btn.classList.toggle('active', bVal === state.freeBrake);
    }
    updateFreePowerPreviewText();

    if (state.mode === 'FREE') {
      const stageSub = getEl('mStageSub');
      const brakeEl = getEl('mBrake');
      if (stageSub) {
        stageSub.textContent =
          state.freeBrake > 0 ? `Vej-bremse B${state.freeBrake}` : 'Kun inerti (B0)';
      }
      if (brakeEl) brakeEl.textContent = String(state.freeBrake);
      state.modeChanged = true;
    }
  }

  function updateLiveGearIndicator() {
    const ratio = state.flyPerCadRatio || getDefaultGear12Ratio();
    const gEst = estimateRohloffGear(ratio);
    const badge = getEl('freeGearEstBadge');
    if (badge && gEst) {
      badge.textContent = `${state.flyPerCadRatio ? 'Live Gear ~' : 'Ref Gear ~'}${gEst} (F/RPM ${Math.round(ratio)})`;
    }
    updateManualBrakeUI();
    if (state.mode === 'FREE') updateFreePowerPreviewText();
    if (state.mode === 'PERF') ctx.onPerfModeGearUpdate();
  }

  return {
    getDefaultGear12Ratio,
    estimateRohloffGear,
    getActiveOrSelectedManualRatio,
    predictSteadyWatts,
    solveBrakeForTargetWatts,
    updateManualBrakeUI,
    updateLiveGearIndicator,
    updateFreePowerPreviewText,
    updateFreeRoadUI,
  };
}
