/**
 * @file Afvikling af importerede træningsprotokoller (ZWO/ERG/MRC/tekst) med ramp-interpolation.
 * ARKITEKTUR-GRÆNSE (src/ui/): UI-timer og DOM-opdatering; varighedsberegning fra src/domain/workoutParser.js.
 */

import { totalDurationSec } from '../domain/workoutParser.js';
import { playBeep } from './audio.js';
import { escapeHtml, formatTime, getEl, getInput, showError } from './dom.js';
import { drawWorkoutProfile } from './stepChart.js';

/**
 * @param {{
 *   state: Record<string, any>,
 *   stepCanvas: HTMLCanvasElement | null,
 *   applyMode: (mode: string, keepTab?: boolean) => void,
 *   setTargetWatts: (w: number) => void,
 *   updateCadenceTargetUI: () => void,
 *   updateErgLockButtonUI: (justClicked: boolean) => void,
 *   refreshTimeCard: () => void,
 *   stopStepTest: (autoStopRec?: boolean, switchToCooldown?: boolean) => Promise<void> | void,
 *   abortPerfProtocol: (saveIfCompletedReps?: boolean) => void,
 *   hidePreviousTestBanner: (resetGraph?: boolean) => void,
 *   startRecording: (defaultPrefix: string, testType: string) => void,
 *   stopAndSaveRecording: (extraMeta?: Record<string, any>) => Promise<void>
 * }} ctx
 */
export function createWorkoutRunner(ctx) {
  const { state, stepCanvas } = ctx;

  /** @param {Record<string, any> | null} wk */
  function loadParsedWorkout(wk) {
    if (!wk?.blocks || wk.blocks.length === 0) {
      showError('Kunne ikke finde nogen gyldige blokke i træningen.');
      return;
    }
    showError('');
    state.loadedWorkout = wk;
    const totS = totalDurationSec(/** @type {any} */ (wk));
    const infoEl = getEl('workoutLoadedInfo');
    if (infoEl) {
      infoEl.innerHTML = `<strong style="color:var(--cad);">Indlæst: ${escapeHtml(wk.name)}</strong> (${escapeHtml(wk.format)} &bull; ${wk.blocks.length} blokke &bull; ${formatTime(totS)})`;
    }
    const toggleBtn = /** @type {HTMLButtonElement | null} */ (getEl('workoutToggleBtn'));
    if (toggleBtn) toggleBtn.disabled = false;
    drawWorkoutProfile(stepCanvas, state);
  }

  /** @param {number} idx */
  function applyWorkoutBlock(idx) {
    if (!state.loadedWorkout?.blocks?.[idx]) return;
    const blk = state.loadedWorkout.blocks[idx];
    if (blk.mode === 'MANUAL') {
      state.manualBrake = blk.brake || 1500;
      const slider = getInput('manualBrakeSlider');
      const valEl = getEl('manualBrakeVal');
      if (slider) slider.value = String(state.manualBrake);
      if (valEl) valEl.textContent = String(state.manualBrake);
      if (state.mode !== 'MANUAL') ctx.applyMode('MANUAL', true);
      else {
        const targetEl = getEl('mTarget');
        if (targetEl) targetEl.textContent = `B${state.manualBrake}`;
      }
    } else if (blk.mode === 'FREE') {
      if (state.mode !== 'FREE') ctx.applyMode('FREE', true);
    } else {
      if (state.mode !== 'ERG') ctx.applyMode('ERG', true);
      ctx.setTargetWatts(blk.startW);
    }

    const stageSub = getEl('mStageSub');
    if (stageSub) stageSub.textContent = blk.label || `Blok ${idx + 1}`;
    ctx.updateCadenceTargetUI();

    const totS = totalDurationSec(state.loadedWorkout);
    const banner = getEl('stepBannerInfo');
    if (banner) {
      const cadTxt = blk.cadence ? ` • ${blk.cadence} RPM` : '';
      banner.textContent = `Tid ${formatTime(state.workoutTotalElapsedS)} / ${formatTime(totS)} • Blok ${idx + 1}/${state.loadedWorkout.blocks.length} (${blk.label}${cadTxt})`;
    }
    drawWorkoutProfile(stepCanvas, state);
    ctx.refreshTimeCard();
  }

  /** @param {boolean} [autoSave] */
  async function stopWorkout(autoSave) {
    if (state.workoutTimer) clearInterval(state.workoutTimer);
    state.workoutTimer = null;
    state.workoutActive = false;

    const toggleBtn = getEl('workoutToggleBtn');
    if (toggleBtn) {
      toggleBtn.textContent = 'Start Protokol';
      toggleBtn.className = 'btn-success';
    }
    const nextBtn = /** @type {HTMLButtonElement | null} */ (getEl('workoutNextBtn'));
    if (nextBtn) nextBtn.disabled = true;

    state._lastStageStatNum = 0;
    state._lastStageStatMs = 0;
    ctx.updateCadenceTargetUI();
    const cadPill = getEl('stepCadencePill');
    if (cadPill) cadPill.style.display = 'none';
    ctx.updateErgLockButtonUI(false);

    const autoRec = getInput('autoRecWorkout');
    if (autoSave && autoRec?.checked && state.recording) {
      await ctx.stopAndSaveRecording();
    }
    playBeep(520, 380, 'triangle');
    drawWorkoutProfile(stepCanvas, state);
    ctx.refreshTimeCard();
  }

  function advanceWorkoutBlock() {
    if (!state.workoutActive || !state.loadedWorkout) return;
    if (state.workoutBlockIdx + 1 >= state.loadedWorkout.blocks.length) {
      void stopWorkout(true);
      return;
    }
    state.workoutBlockIdx += 1;
    state.workoutSecInBlock = 0;
    playBeep(980, 180, 'sine');
    applyWorkoutBlock(state.workoutBlockIdx);
  }

  function toggleWorkout() {
    if (state.workoutActive) {
      void stopWorkout(true);
      return;
    }
    if (!state.loadedWorkout?.blocks?.length) return;
    if (state.stepActive) void ctx.stopStepTest(false, false);
    if (state.perfActive) ctx.abortPerfProtocol();
    ctx.hidePreviousTestBanner(true);

    state.workoutActive = true;
    state.lastCompletedStepStages = false;
    state.stageLiveStats = {};
    state._lastStageStatNum = 0;
    state._lastStageStatMs = 0;
    state.workoutBlockIdx = 0;
    state.workoutSecInBlock = 0;
    state.workoutTotalElapsedS = 0;

    const autoRec = getInput('autoRecWorkout');
    if (autoRec?.checked && !state.recording) {
      ctx.startRecording(state.loadedWorkout.name, 'WORKOUT');
    }

    const toggleBtn = getEl('workoutToggleBtn');
    if (toggleBtn) {
      toggleBtn.textContent = 'Stop Protokol';
      toggleBtn.className = 'btn-danger';
    }
    const nextBtn = /** @type {HTMLButtonElement | null} */ (getEl('workoutNextBtn'));
    if (nextBtn) nextBtn.disabled = false;

    playBeep(880, 180, 'sine');
    applyWorkoutBlock(0);

    state.workoutTimer = setInterval(() => {
      if (!state.workoutActive || !state.loadedWorkout) return;
      state.workoutTotalElapsedS += 1;
      state.workoutSecInBlock += 1;
      const blk = state.loadedWorkout.blocks[state.workoutBlockIdx];

      if (blk.mode === 'ERG' && blk.startW !== blk.endW && blk.durationSec > 1) {
        const frac = Math.min(1, state.workoutSecInBlock / blk.durationSec);
        ctx.setTargetWatts(blk.startW + (blk.endW - blk.startW) * frac);
      }

      const left = blk.durationSec - state.workoutSecInBlock;
      if (left === 10 && blk.durationSec >= 20) playBeep(660, 90, 'sine');
      if (left <= 3 && left > 0) playBeep(740, 80, 'sine');

      if (state.workoutSecInBlock >= blk.durationSec) {
        advanceWorkoutBlock();
        return;
      }

      const totS = totalDurationSec(state.loadedWorkout);
      const leftInBlk = Math.max(0, blk.durationSec - state.workoutSecInBlock);
      const banner = getEl('stepBannerInfo');
      if (banner) {
        banner.textContent = `Blok ${state.workoutBlockIdx + 1}/${state.loadedWorkout.blocks.length}: ${blk.label} (${formatTime(leftInBlk)} tilbage • Total ${formatTime(state.workoutTotalElapsedS)} / ${formatTime(totS)})`;
      }
      drawWorkoutProfile(stepCanvas, state);
      ctx.refreshTimeCard();
    }, 1000);
  }

  return {
    loadParsedWorkout,
    applyWorkoutBlock,
    stopWorkout,
    advanceWorkoutBlock,
    toggleWorkout,
  };
}
