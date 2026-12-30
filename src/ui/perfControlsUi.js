/**
 * @file UI-kontroller, forhåndsvisning og bremseanbefalinger til 6s Peak, Wingate og 5-min All-Out.
 * ARKITEKTUR-GRÆNSE (src/ui/): Kun DOM-kontroller og indstillingslagring.
 */

import { getEl, getInput } from './dom.js';
import { saveSettingsFromDom } from './settingsDomBridge.js';

/**
 * @param {string} selector
 * @param {number} curVal
 */
function syncPresetHighlight(selector, curVal) {
  for (const node of document.querySelectorAll(selector)) {
    node.classList.toggle('active', Number(node.getAttribute('data-val')) === curVal);
  }
}

/**
 * @param {{
 *   state: Record<string, any>,
 *   getDefaultGear12Ratio: () => number,
 *   estimateRohloffGear: (ratio: number) => number | null,
 *   predictSteadyWatts: (brakeVal: number, rpm: number, ratio?: number) => number,
 *   solveBrakeForTargetWatts: (targetW: number, rpm: number, ratio?: number) => number
 * }} ctx
 */
export function createPerfControlsUi(ctx) {
  const { state } = ctx;

  /** @param {string} type */
  function getEffectivePerfBrakeForType(type) {
    if (type === 'WINGATE_30') {
      return Math.max(
        0,
        Math.min(4095, Math.round(Number(getInput('perfBrakeVal')?.value) || 3150))
      );
    }
    if (type === 'ALLOUT_5M') {
      return Math.max(
        0,
        Math.min(4095, Math.round(Number(getInput('perfAlloutBrakeVal')?.value) || 2350))
      );
    }
    const raw6 = getInput('perf6sBrakeVal') ? Number(getInput('perf6sBrakeVal')?.value) : 2500;
    return Math.max(0, Math.min(4095, Math.round(Number.isNaN(raw6) ? 2500 : raw6)));
  }

  /**
   * @param {string} msg
   * @param {string} [color]
   */
  function updatePerfStatusText(msg, color) {
    const elStatus = getEl('perfSeriesStatus');
    if (!elStatus) return;
    elStatus.textContent = msg;
    elStatus.style.color = color || 'var(--muted)';
  }

  function formatPerfRunLabel() {
    if (state.perfTargetReps > 1) {
      const unit = state.currentTestType === 'WINGATE_30' ? 'Wingate' : '6s Sprint';
      return `${unit} ${state.perfCurrentRep} af ${state.perfTargetReps}`;
    }
    return state.perfTitlePrefix;
  }

  /** @param {boolean} running */
  function setPerfButtonsDisabled(running) {
    const abortBtn = /** @type {HTMLButtonElement | null} */ (getEl('abortPerfBtn'));
    const start6sBtn = /** @type {HTMLButtonElement | null} */ (getEl('start6sBtn'));
    const startWgBtn = /** @type {HTMLButtonElement | null} */ (getEl('startWingateBtn'));
    const start5mBtn = /** @type {HTMLButtonElement | null} */ (getEl('start5mBtn'));
    if (abortBtn) abortBtn.disabled = !running;
    if (start6sBtn) start6sBtn.disabled = running;
    if (startWgBtn) startWgBtn.disabled = running;
    if (start5mBtn) start5mBtn.disabled = running;

    const skipBtn = getEl('skipPerfRestBtn');
    if (skipBtn) {
      skipBtn.style.display =
        running && state.perfPhase === 'REST_COOLDOWN' ? 'inline-flex' : 'none';
    }
    const finishBtn = getEl('finishPerfSeriesBtn');
    if (finishBtn) {
      const canSaveEarly =
        running && state.perfRepPeaks?.length >= 1 && state.perfPhase !== 'SPRINTING';
      finishBtn.style.display = canSaveEarly ? 'inline-flex' : 'none';
    }
  }

  // fallow-ignore-next-line complexity
  function updatePerfControlsUI() {
    const ratio = state.flyPerCadRatio || ctx.getDefaultGear12Ratio();
    const gEst = ctx.estimateRohloffGear(ratio) || 12;

    const b6 = getEffectivePerfBrakeForType('PEAK_6S');
    const reps6 = Math.max(
      1,
      Math.min(20, Math.round(Number(getInput('perfTargetReps')?.value) || 2))
    );
    syncPresetHighlight('.p6Preset', b6);
    const p6Prev = getEl('p6PowerPreview');
    if (p6Prev) {
      const w6_125 = ctx.predictSteadyWatts(b6, 125, ratio);
      p6Prev.textContent =
        b6 > 0
          ? `Gear ~${gEst}: ~${w6_125} W magnet-modstand @ 125 RPM + svinghjulsinerti`
          : 'Kun svinghjulets accelerations-inerti (bremse = 0)';
    }
    const p6TrigWrap = getEl('p6TriggerWrap');
    const p6Mode = getInput('p6StartMode');
    if (p6TrigWrap && p6Mode) {
      p6TrigWrap.style.display = p6Mode.value === 'AUTO_DETECT' ? 'flex' : 'none';
    }
    const start6sBtn = getEl('start6sBtn');
    if (start6sBtn && !state.perfActive) {
      start6sBtn.textContent = `⚡ Klargør 6 sek Peak Test (${reps6}${reps6 === 1 ? ' sprint)' : ' sprinter)'}`;
    }

    const bWg = getEffectivePerfBrakeForType('WINGATE_30');
    const repsWg = Math.max(
      1,
      Math.min(10, Math.round(Number(getInput('wgTargetReps')?.value) || 1))
    );
    syncPresetHighlight('.wgPreset', bWg);
    const wgPrev = getEl('wgPowerPreview');
    if (wgPrev) {
      const wWg125 = ctx.predictSteadyWatts(bWg, 125, ratio);
      const wWg90 = ctx.predictSteadyWatts(bWg, 90, ratio);
      wgPrev.textContent = `Gear ~${gEst}: ~${wWg125} W @ 125 RPM (start) → ~${wWg90} W @ 90 RPM (slut)`;
    }
    const wgTrigWrap = getEl('wgTriggerWrap');
    const wgMode = getInput('wgStartMode');
    if (wgTrigWrap && wgMode) {
      wgTrigWrap.style.display = wgMode.value === 'AUTO_DETECT' ? 'flex' : 'none';
    }
    const startWgBtn = getEl('startWingateBtn');
    if (startWgBtn && !state.perfActive) {
      startWgBtn.textContent = `🔥 Klargør 30 sek Wingate (${repsWg === 1 ? '1 test' : `${repsWg} tests`})`;
    }

    const bAo = getEffectivePerfBrakeForType('ALLOUT_5M');
    syncPresetHighlight('.aoPreset', bAo);
    const aoPrev = getEl('aoPowerPreview');
    if (aoPrev) {
      const wAo85 = ctx.predictSteadyWatts(bAo, 85, ratio);
      const wAo92 = ctx.predictSteadyWatts(bAo, 92, ratio);
      const wAo100 = ctx.predictSteadyWatts(bAo, 100, ratio);
      aoPrev.textContent = `Gear ~${gEst} steady: ~${wAo85} W (85 RPM) • ~${wAo92} W (92 RPM) • ~${wAo100} W (100 RPM)`;
    }

    if (!state.perfActive && state.mode === 'PERF') {
      const curSubType =
        state.perfSubTab === 'WINGATE'
          ? 'WINGATE_30'
          : state.perfSubTab === '5M'
            ? 'ALLOUT_5M'
            : 'PEAK_6S';
      state.perfActiveBrake = getEffectivePerfBrakeForType(curSubType);
      state.modeChanged = true;
    }
  }

  /** @param {'6S' | 'WINGATE' | '5M'} sub */
  function selectPerfSubTab(sub) {
    state.perfSubTab = sub;
    getEl('subTab6s')?.classList.toggle('active', sub === '6S');
    getEl('subTabWingate')?.classList.toggle('active', sub === 'WINGATE');
    getEl('subTab5m')?.classList.toggle('active', sub === '5M');

    const p6 = getEl('subPanel6s');
    const pWg = getEl('subPanelWingate');
    const p5m = getEl('subPanel5m');
    if (p6) p6.style.display = sub === '6S' ? 'block' : 'none';
    if (pWg) pWg.style.display = sub === 'WINGATE' ? 'block' : 'none';
    if (p5m) p5m.style.display = sub === '5M' ? 'block' : 'none';

    if (!state.perfActive) {
      const previewType = sub === 'WINGATE' ? 'WINGATE_30' : sub === '5M' ? 'ALLOUT_5M' : 'PEAK_6S';
      state.perfActiveBrake = getEffectivePerfBrakeForType(previewType);
      state.modeChanged = true;
    }
    updatePerfControlsUI();
  }

  function calcRecommended6sBrake() {
    const weightKg = Math.max(35, Math.min(160, Number(getInput('athleteWeight')?.value) || 75));
    const recB = Math.max(1600, Math.min(3800, Math.round((1300 + weightKg * 16.5) / 50) * 50));
    const inp = getInput('perf6sBrakeVal');
    if (inp) inp.value = String(recB);
    updatePerfControlsUI();
    saveSettingsFromDom();
    updatePerfStatusText(
      `6s Sprint-bremse sat til ${recB} (ud fra ${weightKg} kg vægt, så du undgår at spinne ud ved 4–6 sek).`,
      'rgb(216, 180, 254)'
    );
  }

  function calcRecommendedWingateBrake() {
    const weightKg = Math.max(35, Math.min(160, Number(getInput('athleteWeight')?.value) || 75));
    const recB = Math.max(2000, Math.min(3950, Math.round((1650 + weightKg * 20) / 50) * 50));
    const inp = getInput('perfBrakeVal');
    if (inp) inp.value = String(recB);
    updatePerfControlsUI();
    saveSettingsFromDom();
    updatePerfStatusText(
      `Wingate-bremse sat til ${recB} (ud fra ${weightKg} kg ryttervægt ~0.075 kp/kg).`,
      'var(--warn)'
    );
  }

  function calcRecommendedAlloutBrake() {
    const ftpW = Math.max(100, Math.min(600, Number(getInput('ftpInput')?.value) || 250));
    const target5mW = Math.round(ftpW * 1.18);
    const ratio = state.flyPerCadRatio || ctx.getDefaultGear12Ratio();
    const gEst = ctx.estimateRohloffGear(ratio) || 12;
    const recB = ctx.solveBrakeForTargetWatts(target5mW, 92, ratio);
    const inp = getInput('perfAlloutBrakeVal');
    if (inp) inp.value = String(recB);
    updatePerfControlsUI();
    saveSettingsFromDom();
    updatePerfStatusText(
      `5-min All-Out bremse sat til ${recB} (~${target5mW} W ved 92 RPM i gear ~${gEst} – skift frit Rohloff-gear undervejs!).`,
      'var(--watt)'
    );
  }

  return {
    getEffectivePerfBrakeForType,
    updatePerfStatusText,
    formatPerfRunLabel,
    setPerfButtonsDisabled,
    updatePerfControlsUI,
    selectPerfSubTab,
    calcRecommended6sBrake,
    calcRecommendedWingateBrake,
    calcRecommendedAlloutBrake,
  };
}
