/**
 * @file Afvikling af Submax- og Max-trappetest (inkl. auto-udmattelsesstop og Wmax-metadata).
 * ARKITEKTUR-GRÆNSE (src/ui/): UI-timer og DOM-opdatering; graf via stepChart og lyd via audio.
 */

import { playBeep } from './audio.js';
import { formatTime, getEl, getInput } from './dom.js';
import { drawStepStaircase } from './stepChart.js';

/**
 * @param {{
 *   state: Record<string, any>,
 *   stepCanvas: HTMLCanvasElement | null,
 *   applyMode: (mode: string, keepTab?: boolean) => void,
 *   setTargetWatts: (w: number) => void,
 *   updateErgLockButtonUI: (justClicked: boolean) => void,
 *   refreshTimeCard: () => void,
 *   stopWorkout: (autoSave?: boolean) => Promise<void> | void,
 *   abortPerfProtocol: (saveIfCompletedReps?: boolean) => void,
 *   hidePreviousTestBanner: (resetGraph?: boolean) => void,
 *   startRecording: (defaultPrefix: string, testType: string) => void,
 *   stopAndSaveRecording: (extraMeta?: Record<string, any>) => Promise<void>
 * }} ctx
 */
export function createStepTestRunner(ctx) {
  const { state, stepCanvas } = ctx;

  /**
   * @param {boolean} [autoStopRec]
   * @param {boolean} [switchToCooldown]
   */
  async function stopStepTest(autoStopRec, switchToCooldown) {
    const finalStage = state.stepStage;
    const finalSec = state.stepSecElapsedInStage;
    const startW = Number(getInput('stepStart')?.value) || 100;
    const incW = Number(getInput('stepInc')?.value) || 30;
    const durS = Math.max(5, Number(getInput('stepDur')?.value) || 180);

    if (state.stepTimer) clearInterval(state.stepTimer);
    state.stepTimer = null;
    state.stepActive = false;
    state.lowCadenceSec = 0;

    const toggleBtn = getEl('stepToggleBtn');
    if (toggleBtn) {
      toggleBtn.textContent = 'Start Trappetest';
      toggleBtn.className = 'btn-success';
    }
    const nextBtn = /** @type {HTMLButtonElement | null} */ (getEl('nextStageBtn'));
    if (nextBtn) nextBtn.disabled = true;

    const autoRec = getInput('autoRecStep');
    if (autoStopRec && autoRec?.checked && state.recording) {
      await ctx.stopAndSaveRecording({
        finalStage,
        finalSecInStage: finalSec,
        stepConfig: { startW, incW, durS },
      });
    }

    state.lastCompletedStepStages = Boolean(
      finalStage >= 1 && state.stageLiveStats && Object.keys(state.stageLiveStats).length > 0
    );
    state.stepStage = 0;
    state.stepSecElapsedInStage = 0;
    state.stepTotalElapsedS = 0;
    state._lastStageStatNum = 0;
    state._lastStageStatMs = 0;

    const stageSub = getEl('mStageSub');
    if (switchToCooldown) {
      ctx.setTargetWatts(50);
      if (stageSub) stageSub.textContent = 'Nedkøling (50 W)';
      playBeep(520, 400, 'sine');
    } else if (state.mode === 'ERG' && stageSub) {
      stageSub.textContent = `Fast mål (${state.targetWatts} W)`;
    }

    ctx.updateErgLockButtonUI(false);
    ctx.refreshTimeCard();
    const banner = getEl('stepBannerInfo');
    if (state.lastCompletedStepStages && banner) {
      banner.textContent =
        'Trappetest afsluttet – gennemsnitswatt pr. trin vises i søjlerne herunder';
    }
    drawStepStaircase(stepCanvas, state);
  }

  function advanceStepStage() {
    if (!state.stepActive) return;
    const startW = Number(getInput('stepStart')?.value) || 100;
    const incW = Number(getInput('stepInc')?.value) || 30;
    const maxStages = Math.max(2, Number(getInput('stepCount')?.value) || 7);
    if (state.stepStage >= maxStages) {
      void stopStepTest(true, getInput('stepPurpose')?.value === 'MAX');
      return;
    }
    state.stepStage += 1;
    state.stepSecElapsedInStage = 0;
    ctx.setTargetWatts(startW + (state.stepStage - 1) * incW);
    playBeep(980, 180, 'sine');
  }

  function toggleStepTest() {
    if (state.stepActive) {
      void stopStepTest(true, getInput('stepPurpose')?.value === 'MAX');
      return;
    }
    if (state.workoutActive) void ctx.stopWorkout(false);
    if (state.perfActive) ctx.abortPerfProtocol();
    ctx.hidePreviousTestBanner(true);
    if (state.mode !== 'ERG') ctx.applyMode('ERG', true);

    const startW = Number(getInput('stepStart')?.value) || 100;
    const incW = Number(getInput('stepInc')?.value) || 30;
    const durS = Math.max(5, Number(getInput('stepDur')?.value) || 180);
    const maxStages = Math.max(2, Number(getInput('stepCount')?.value) || 7);
    const isMaxPurpose = getInput('stepPurpose')?.value === 'MAX';

    state.stepActive = true;
    state.lastCompletedStepStages = false;
    state.stageLiveStats = {};
    state._lastStageStatNum = 0;
    state._lastStageStatMs = 0;
    state.stepTotalElapsedS = 0;
    state.stepStage = 1;
    state.stepSecElapsedInStage = 0;
    state.lowCadenceSec = 0;
    ctx.setTargetWatts(startW);

    const tType = isMaxPurpose ? 'STEP_MAX' : 'STEP_SUBMAX';
    const autoRec = getInput('autoRecStep');
    if (autoRec?.checked) {
      if (!state.recording) {
        ctx.startRecording(isMaxPurpose ? 'Max-Trappetest' : 'Submax-Trappe', tType);
      } else {
        state.currentTestType = tType;
      }
    }

    const toggleBtn = getEl('stepToggleBtn');
    if (toggleBtn) {
      toggleBtn.textContent = isMaxPurpose ? 'Stop & Beregn Wmax' : 'Stop Trappetest';
      toggleBtn.className = 'btn-danger';
    }
    const nextBtn = /** @type {HTMLButtonElement | null} */ (getEl('nextStageBtn'));
    if (nextBtn) nextBtn.disabled = false;
    playBeep(880, 180, 'sine');

    const updateStepBanner = () => {
      const left = Math.max(0, durS - state.stepSecElapsedInStage);
      const totalProt = maxStages * durS;
      const nextW = startW + state.stepStage * incW;
      const nextTxt =
        state.stepStage < maxStages
          ? `næste: ${nextW} W om ${formatTime(left)}`
          : `sidste trin: ${formatTime(left)} tilbage`;
      const banner = getEl('stepBannerInfo');
      if (banner) {
        banner.textContent = `Tid ${formatTime(state.stepTotalElapsedS)} / ${formatTime(totalProt)} • Trin ${state.stepStage}/${maxStages} (${state.targetWatts} W – ${nextTxt})`;
      }
      ctx.refreshTimeCard();
      drawStepStaircase(stepCanvas, state);
    };

    updateStepBanner();

    state.stepTimer = setInterval(() => {
      state.stepTotalElapsedS += 1;
      state.stepSecElapsedInStage += 1;

      const left = durS - state.stepSecElapsedInStage;
      if (left === 10) playBeep(660, 90, 'sine');
      if (left <= 3 && left > 0) playBeep(740, 80, 'sine');

      const autoExhaust = getInput('autoExhaustStop');
      if (isMaxPurpose && autoExhaust?.checked && state.stepTotalElapsedS > 15) {
        if (state.cadence > 0 && state.cadence < 50) {
          state.lowCadenceSec += 1;
          if (state.lowCadenceSec >= 5) {
            void stopStepTest(true, true);
            return;
          }
        } else {
          state.lowCadenceSec = 0;
        }
      }

      if (state.stepSecElapsedInStage >= durS) {
        advanceStepStage();
        if (!state.stepActive) return;
      }
      updateStepBanner();
    }, 1000);
  }

  return {
    stopStepTest,
    advanceStepStage,
    toggleStepTest,
  };
}
