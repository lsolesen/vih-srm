/**
 * @file Kontrolfaner (ERG/STEP/IMPORT/PERF/MANUAL/FREE), tilstandsskift og ERG-mål-watt/dødzone.
 * ARKITEKTUR-GRÆNSE (src/ui/): DOM-opdateringer og grafopdateringer via liveChart og stepChart.
 */

import { getEl, getInput } from './dom.js';
import { drawLiveChart, updateTargetAccuracyUI } from './liveChart.js';
import { drawStepStaircase, drawWorkoutProfile } from './stepChart.js';

/**
 * @param {{
 *   state: Record<string, any>,
 *   canvas: HTMLCanvasElement | null,
 *   stepCanvas: HTMLCanvasElement | null,
 *   refreshTimeCard: () => void,
 *   stopWorkout: (autoSave?: boolean) => Promise<void> | void,
 *   stopStepTest: (autoStopRec?: boolean, switchToCooldown?: boolean) => Promise<void> | void,
 *   abortPerfProtocol: (saveIfCompletedReps?: boolean) => void,
 *   updateManualBrakeUI: () => void,
 *   updateFreeRoadUI: () => void
 * }} ctx
 */
export function createErgModeControls(ctx) {
  const { state, canvas, stepCanvas } = ctx;
  /** @type {ReturnType<typeof setTimeout> | null} */
  let ergLockFlashTimer = null;

  /** @param {boolean} justClicked */
  function updateErgLockButtonUI(justClicked) {
    const btn = getEl('applyWattBtn');
    const inp = getInput('manualWatt');
    if (!btn || !inp) return;
    const typedW = Math.max(20, Math.min(1500, Math.round(Number(inp.value) || state.targetWatts)));
    const isFreeErg = state.mode === 'ERG' && !state.stepActive && !state.workoutActive;
    const isDirty = !isFreeErg || typedW !== state.targetWatts;

    if (justClicked) {
      if (ergLockFlashTimer) clearTimeout(ergLockFlashTimer);
      btn.className = 'btn-success erg-watt-locked erg-lock-flash';
      btn.textContent = `✓ Låst på ${state.targetWatts} W`;
      ergLockFlashTimer = setTimeout(() => {
        btn.classList.remove('erg-lock-flash');
        updateErgLockButtonUI(false);
      }, 900);
      return;
    }

    if (isDirty) {
      btn.className = 'btn-warn';
      btn.textContent = state.stepActive
        ? `Stop trappe & Lås ${typedW} W`
        : state.workoutActive
          ? `Stop protokol & Lås ${typedW} W`
          : `Lås ${typedW} W`;
    } else {
      btn.className = 'btn-success erg-watt-locked';
      btn.textContent = `✓ Låst: ${state.targetWatts} W`;
    }
  }

  function updateErgDeadbandUI() {
    const sel = getInput('ergDeadbandSelect');
    const pct = sel ? Number(sel.value) || 5 : state.ergDeadbandPct || 5;
    state.ergDeadbandPct = Math.max(2, Math.min(12, pct));
    const tolW = Math.max(5, Math.round(state.targetWatts * (state.ergDeadbandPct / 100)));
    const info = getEl('ergDeadbandInfo');
    if (info) {
      info.textContent = `Ro-zone: ±${tolW} W (${state.targetWatts - tolW}–${state.targetWatts + tolW} W)`;
    }
    updateTargetAccuracyUI(state);
    if (canvas) drawLiveChart(canvas, state.graphData, true, state);
  }

  /** @param {number} w */
  function setTargetWatts(w) {
    const nextW = Math.max(20, Math.min(1500, Math.round(w)));
    const jumpW = Math.abs(nextW - state.targetWatts);
    if (nextW !== state.targetWatts) {
      state.ergLockedBrake = 0;
      state.ergAnchorCad = 0;
      state.ergAnchorFly = 0;
      state.ergSteadyCount = 0;
      state._ergCadShiftTicks = 0;
      state._ergShockTicks = 0;
    }
    const isProtocolStep = Boolean(state.stepActive || state.workoutActive);
    if (isProtocolStep ? jumpW >= 10 : jumpW >= 12) {
      const keepFrac = isProtocolStep ? (jumpW <= 60 ? 1.0 : 0.85) : jumpW <= 45 ? 0.65 : 0.4;
      state.ergITrim = Math.round((state.ergITrim || 0) * keepFrac);
      if (!state.brakeIsIdle && (isProtocolStep || jumpW >= 20)) {
        state._ergStepTransitionPending = true;
      }
    }
    state.targetWatts = nextW;
    const inp = getInput('manualWatt');
    if (inp) inp.value = String(state.targetWatts);
    if (state.mode === 'ERG') {
      const targetEl = getEl('mTarget');
      const stageSub = getEl('mStageSub');
      if (targetEl) targetEl.textContent = String(state.targetWatts);
      if (!state.stepActive && !state.workoutActive && stageSub) {
        stageSub.textContent = `Fast mål låst (${state.targetWatts} W)`;
      }
    }
    updateErgLockButtonUI(false);
    updateErgDeadbandUI();
  }

  /**
   * @param {string} mode
   * @param {boolean} [keepTab]
   */
  function applyMode(mode, keepTab) {
    state.mode = mode;
    state.modeChanged = true;
    state.brakeIsIdle = true;

    if (!keepTab) {
      state.activeTab = mode;
      getEl('tabErg')?.classList.toggle('active', mode === 'ERG');
      getEl('tabStep')?.classList.toggle('active', false);
      getEl('tabImport')?.classList.toggle('active', false);
      getEl('tabPerf')?.classList.toggle('active', mode === 'PERF');
      getEl('tabManual')?.classList.toggle('active', mode === 'MANUAL');
      getEl('tabFree')?.classList.toggle('active', mode === 'FREE');

      const setDisp = (id, show) => {
        const node = getEl(id);
        if (node) node.style.display = show ? 'block' : 'none';
      };
      setDisp('panelErg', mode === 'ERG');
      setDisp('panelStep', false);
      setDisp('panelImport', false);
      setDisp('panelPerf', mode === 'PERF');
      setDisp('panelManual', mode === 'MANUAL');
      setDisp('panelFree', mode === 'FREE');
    }

    if (!keepTab && state.workoutActive) void ctx.stopWorkout(false);
    if (mode !== 'ERG' && state.stepActive) void ctx.stopStepTest(false, false);
    if (mode !== 'PERF' && state.perfActive) ctx.abortPerfProtocol();

    const targetEl = getEl('mTarget');
    if (targetEl) {
      targetEl.textContent =
        mode === 'ERG'
          ? String(state.targetWatts)
          : mode === 'MANUAL'
            ? `B${state.manualBrake}`
            : mode === 'PERF'
              ? 'MAX'
              : 'FRI';
    }
    const stageSub = getEl('mStageSub');
    if (stageSub) {
      stageSub.textContent =
        mode === 'ERG'
          ? `Fast mål låst (${state.targetWatts} W)`
          : mode === 'PERF'
            ? 'Sprint / All-Out'
            : mode === 'MANUAL'
              ? 'Fast bremse'
              : state.freeBrake > 0
                ? `Vej-bremse B${state.freeBrake}`
                : 'Kun inerti (B0)';
    }

    if (mode === 'MANUAL') ctx.updateManualBrakeUI();
    if (mode === 'FREE') {
      state.brakeLevel = state.freeBrake;
      const mBrake = getEl('mBrake');
      const mBrakeSub = getEl('mBrakeSub');
      if (mBrake) mBrake.textContent = String(state.freeBrake);
      if (mBrakeSub) {
        mBrakeSub.textContent =
          state.freeBrake > 0
            ? `Fri / Vej-modstand (${state.freeBrake})`
            : 'Fri (Kun inerti • Turbo)';
      }
      ctx.updateFreeRoadUI();
    }

    updateTargetAccuracyUI(state);
    ctx.refreshTimeCard();
    if (!drawWorkoutProfile(stepCanvas, state)) {
      drawStepStaircase(stepCanvas, state);
    }
    if (canvas) drawLiveChart(canvas, state.graphData, true, state);
  }

  /** @param {string} tabName */
  function selectControlTab(tabName) {
    state.activeTab = tabName;
    getEl('tabErg')?.classList.toggle('active', tabName === 'ERG');
    getEl('tabStep')?.classList.toggle('active', tabName === 'STEP');
    getEl('tabImport')?.classList.toggle('active', tabName === 'IMPORT');
    getEl('tabPerf')?.classList.toggle('active', tabName === 'PERF');
    getEl('tabManual')?.classList.toggle('active', tabName === 'MANUAL');
    getEl('tabFree')?.classList.toggle('active', tabName === 'FREE');

    const setDisp = (id, show) => {
      const node = getEl(id);
      if (node) node.style.display = show ? 'block' : 'none';
    };
    setDisp('panelErg', tabName === 'ERG');
    setDisp('panelStep', tabName === 'STEP');
    setDisp('panelImport', tabName === 'IMPORT');
    setDisp('panelPerf', tabName === 'PERF');
    setDisp('panelManual', tabName === 'MANUAL');
    setDisp('panelFree', tabName === 'FREE');

    if (tabName === 'IMPORT') {
      if (!drawWorkoutProfile(stepCanvas, state)) {
        const wrap = getEl('stepVisualWrap');
        if (wrap) wrap.style.display = 'none';
      }
    } else if (tabName === 'STEP') {
      applyMode('ERG', true);
      drawStepStaircase(stepCanvas, state);
    } else {
      applyMode(tabName, true);
    }
  }

  /**
   * @param {number} w
   * @param {string} [customLabel]
   */
  function lockManualErgWatts(w, customLabel) {
    if (state.stepActive) void ctx.stopStepTest(false, false);
    if (state.workoutActive) void ctx.stopWorkout(false);
    if (state.perfActive) ctx.abortPerfProtocol();
    if (state.mode !== 'ERG') applyMode('ERG', true);
    setTargetWatts(w);
    const stageSub = getEl('mStageSub');
    if (stageSub) stageSub.textContent = customLabel || `Fast mål låst (${state.targetWatts} W)`;
    updateErgLockButtonUI(true);
    ctx.refreshTimeCard();
    if (!drawWorkoutProfile(stepCanvas, state)) {
      drawStepStaircase(stepCanvas, state);
    }
  }

  return {
    selectControlTab,
    applyMode,
    updateErgLockButtonUI,
    lockManualErgWatts,
    updateErgDeadbandUI,
    setTargetWatts,
  };
}
