/**
 * @file Sprint / All-Out protokol-afvikler (6s Peak, 30s Wingate og 5-min All-Out).
 * ARKITEKTUR-GRÆNSE (src/ui/): UI-timer, auto-trigger og DOM-kontroller; data via localTestDb og indstillinger via settingsDomBridge.
 */

import { clearActiveDraft } from '../data/localTestDb.js';
import { playBeep } from './audio.js';
import { formatTime, getEl, getInput } from './dom.js';
import { createPerfControlsUi } from './perfControlsUi.js';

/**
 * @param {{
 *   state: Record<string, any>,
 *   getDefaultGear12Ratio: () => number,
 *   estimateRohloffGear: (ratio: number) => number | null,
 *   predictSteadyWatts: (brakeVal: number, rpm: number, ratio?: number) => number,
 *   solveBrakeForTargetWatts: (targetW: number, rpm: number, ratio?: number) => number,
 *   applyMode: (mode: string, keepTab?: boolean) => void,
 *   refreshTimeCard: () => void,
 *   syncWakeLock: () => Promise<void> | void,
 *   stopWorkout: (autoSave?: boolean) => Promise<void> | void,
 *   stopStepTest: (autoStopRec?: boolean, switchToCooldown?: boolean) => Promise<void> | void,
 *   hidePreviousTestBanner: (resetGraph?: boolean) => void,
 *   startRecording: (defaultPrefix: string, testType: string) => void,
 *   stopAndSaveRecording: (extraMeta?: Record<string, any>) => Promise<void>
 * }} ctx
 */
export function createPerfProtocolRunner(ctx) {
  const { state } = ctx;

  const ui = createPerfControlsUi(ctx);
  const {
    getEffectivePerfBrakeForType,
    updatePerfStatusText,
    formatPerfRunLabel,
    setPerfButtonsDisabled,
    updatePerfControlsUI,
    selectPerfSubTab,
    calcRecommended6sBrake,
    calcRecommendedWingateBrake,
    calcRecommendedAlloutBrake,
  } = ui;

  function triggerPerfSprintNow() {
    if (!state.perfActive || state.perfPhase === 'SPRINTING') return;
    const now = Date.now();
    state.perfPhase = 'SPRINTING';
    state.perfLeadInLeft = 0;
    state.perfStartMs = now;
    state.perfElapsedMs = 0;
    state.perfLastBeepSec = 0;
    state.perfCurRepPeak = state.wattsRaw || 0;
    state.modeChanged = true;

    state.brakeLevel = state.perfActiveBrake;
    const mBrake = getEl('mBrake');
    if (mBrake) mBrake.textContent = String(state.perfActiveBrake);

    if (!state.recording) {
      const seriesTitle =
        state.perfTargetReps > 1
          ? `${state.perfTargetReps}x ${state.perfTitlePrefix}`
          : state.perfTitlePrefix;
      ctx.startRecording(seriesTitle, state.currentTestType);
    }

    state.perfRepStartSampleIdx = state.samples.length;
    const mkPrefix =
      state.currentTestType === 'WINGATE_30'
        ? state.perfTargetReps > 1
          ? `Wingate${state.perfCurrentRep}`
          : 'Wingate'
        : state.currentTestType === 'ALLOUT_5M'
          ? 'AllOut5m'
          : `Sprint${state.perfCurrentRep}`;

    if (state.perfPreBuffer?.length > 0) {
      const cutoff = now - 850;
      let addedFirst = false;
      for (const ps of state.perfPreBuffer) {
        if (ps.timestamp_ms >= cutoff) {
          const copyS = {
            ...ps,
            stage: state.perfCurrentRep,
            elapsed_s: ((ps.timestamp_ms - state.recStartTime) / 1000).toFixed(2),
            step_elapsed_s: Number(((ps.timestamp_ms - now) / 1000).toFixed(2)),
          };
          if (!addedFirst) {
            copyS.marker = `${mkPrefix}@${Math.max(0, (now - state.recStartTime) / 1000).toFixed(1)}s`;
            addedFirst = true;
          }
          state.samples.push(copyS);
        }
      }
      const scEl = getEl('sampleCount');
      if (scEl) scEl.textContent = String(state.samples.length);
    } else {
      state._pendingMarkerLabel = `${mkPrefix}@${Math.max(0, (now - state.recStartTime) / 1000).toFixed(1)}s`;
    }
    state.perfPreBuffer = [];

    const shortMk =
      state.currentTestType === 'WINGATE_30'
        ? `W${state.perfCurrentRep}`
        : `S${state.perfCurrentRep}`;
    state.markers.push({
      elapsed_s: Math.max(0, (now - state.recStartTime) / 1000).toFixed(1),
      label: mkPrefix,
      watts: state.wattsRaw,
      stage: state.perfCurrentRep,
    });
    const mkCount = getEl('markerCount');
    if (mkCount) mkCount.textContent = String(state.markers.length);
    if (state.graphData.length > 0) state.graphData[state.graphData.length - 1].marker = shortMk;

    playBeep(1200, 280, 'square');
    setPerfButtonsDisabled(true);
    updatePerfStatusText(
      `⚡ ${formatPerfRunLabel()} IGANG – GIV ALT! (${state.perfDurationS} sek • Bremse ${state.perfActiveBrake})`,
      'var(--cad)'
    );
    ctx.refreshTimeCard();
  }

  /**
   * @param {number} wattsFloat
   * @param {number} cadFloat
   * @param {number} nowMs
   */
  function checkPerfAutoTrigger(wattsFloat, cadFloat, nowMs) {
    if (state.perfPhase !== 'ARMED') return;
    if (nowMs - state.perfArmedSinceMs < 750) return;

    const trigW = state.perfTriggerW || 260;
    let baseW = 0;
    let baseCad = 0;
    let bCnt = 0;
    for (const s of state.perfPreBuffer) {
      if (nowMs - s.timestamp_ms >= 400) {
        baseW += Number(s.watts) || 0;
        baseCad += Number(s.cadence_est) || 0;
        bCnt += 1;
      }
    }
    const avgBaseW = bCnt > 0 ? baseW / bCnt : wattsFloat;
    const avgBaseCad = bCnt > 0 ? baseCad / bCnt : cadFloat;

    const hitThresholdWithSurge =
      wattsFloat >= trigW &&
      (bCnt < 2 || wattsFloat - avgBaseW >= 65 || wattsFloat >= trigW * 1.25);
    const hitExplosiveJump =
      bCnt >= 3 &&
      wattsFloat >= Math.max(175, trigW * 0.78) &&
      wattsFloat - avgBaseW >= 120 &&
      cadFloat - avgBaseCad >= 8;

    if (hitThresholdWithSurge || hitExplosiveJump) {
      triggerPerfSprintNow();
    }
  }

  function armNextPerfSprint() {
    state.perfPhase = 'ARMED';
    state.perfArmedSinceMs = Date.now();
    state.perfRestEndMs = 0;
    state.perfPreBuffer = [];
    state.perfElapsedMs = 0;
    state.modeChanged = true;

    const shownBrake =
      state.perfEasyRollIn && state.perfActiveBrake > 1150 ? 1150 : state.perfActiveBrake;
    state.brakeLevel = shownBrake;
    const mBrake = getEl('mBrake');
    if (mBrake) mBrake.textContent = String(shownBrake);

    playBeep(880, 150, 'sine');
    setPerfButtonsDisabled(true);
    const runLbl = formatPerfRunLabel();
    const brkInfo =
      state.perfEasyRollIn && state.perfActiveBrake > 1150
        ? ` • Let indrulning (låser bremse ${state.perfActiveBrake} ved antrit)`
        : ` • Bremse ${state.perfActiveBrake}`;
    updatePerfStatusText(
      `🟢 KLAR til ${runLbl}${brkInfo} – træd maks an når du er klar (> ${state.perfTriggerW} W)!`,
      'var(--cad)'
    );
    ctx.refreshTimeCard();
  }

  function beginPerfCountdown() {
    state.perfPhase = 'COUNTDOWN';
    state.perfCountdownEndMs = Date.now() + 3000;
    state.perfLeadInLeft = 3;
    state.perfPreBuffer = [];
    state.modeChanged = true;
    playBeep(700, 130, 'sine');
    setPerfButtonsDisabled(true);
    updatePerfStatusText(`⏳ Nedtælling til ${formatPerfRunLabel()}: 3...`, 'var(--warn)');
    ctx.refreshTimeCard();
  }

  async function finishPerfProtocol() {
    if (state.perfTimer) clearInterval(state.perfTimer);
    state.perfTimer = null;
    state.perfActive = false;
    state.perfPhase = 'IDLE';
    state.perfLeadInLeft = 0;
    state.perfPreBuffer = [];
    playBeep(540, 450, 'triangle');

    setPerfButtonsDisabled(false);
    updatePerfControlsUI();
    state.modeChanged = true;

    if (state.recording && state.samples.length > 0) {
      if (state.perfRepPeaks.length > 1) {
        state.currentTestName = `${state.perfRepPeaks.length}x ${state.perfTitlePrefix} ${new Date().toLocaleString('da-DK')}`;
      }
      await ctx.stopAndSaveRecording();
      const cnt = Math.max(1, state.perfRepPeaks.length);
      updatePerfStatusText(
        `✓ Serie færdig og gemt (${cnt} sprint${state.perfRepPeaks.length > 1 ? 'er' : ''}).`,
        'var(--cad)'
      );
    } else {
      updatePerfStatusText('Klar til ny sprint-test.', 'var(--muted)');
    }
    ctx.refreshTimeCard();
  }

  async function completeCurrentPerfRep() {
    const finishedPeak = state.perfCurRepPeak || state.peakWatts || 0;
    state.perfRepPeaks.push(finishedPeak);

    if (state.perfCurrentRep < state.perfTargetReps) {
      playBeep(620, 200, 'triangle');
      setTimeout(() => playBeep(820, 180, 'triangle'), 220);

      const doneRep = state.perfCurrentRep;
      state.perfCurrentRep += 1;
      state.perfPhase = 'REST_COOLDOWN';
      const now = Date.now();
      state.perfCooldownUntilMs = now + 3500;
      state.perfRestEndMs = state.perfRestSec > 0 ? now + state.perfRestSec * 1000 : now + 3500;
      state.perfLastRestBeepSec = 0;
      state.perfPreBuffer = [];
      state.modeChanged = true;
      setPerfButtonsDisabled(true);

      const pauseInfo =
        state.perfRestSec > 0
          ? `Hvile-timer ${formatTime(state.perfRestSec)} (eller klik "Klar nu")`
          : 'Rul roligt – klargør straks næste sprint';
      updatePerfStatusText(
        `✓ Sprint ${doneRep}/${state.perfTargetReps} gemt (Peak ${finishedPeak} W) • ${pauseInfo}`,
        'var(--watt)'
      );
      ctx.refreshTimeCard();
      return;
    }

    await finishPerfProtocol();
  }

  /** @param {boolean} [saveIfCompletedReps] */
  function abortPerfProtocol(saveIfCompletedReps) {
    if (state.perfTimer) clearInterval(state.perfTimer);
    state.perfTimer = null;
    const hadCompletedReps = Boolean(state.perfRepPeaks?.length > 0);
    state.perfActive = false;
    state.perfPhase = 'IDLE';
    state.perfLeadInLeft = 0;
    state.perfPreBuffer = [];
    setPerfButtonsDisabled(false);
    updatePerfControlsUI();

    if (saveIfCompletedReps && hadCompletedReps && state.recording && state.samples.length > 0) {
      state.currentTestName = `${state.perfRepPeaks.length}x ${state.perfTitlePrefix} ${new Date().toLocaleString('da-DK')}`;
      void ctx.stopAndSaveRecording();
      updatePerfStatusText(
        `✓ Afsluttet og gemt ${state.perfRepPeaks.length} gennemført(e) sprint(er).`,
        'var(--cad)'
      );
    } else {
      if (state.recording) {
        state.recording = false;
        void ctx.syncWakeLock();
        const recStart = /** @type {HTMLButtonElement | null} */ (getEl('recStartBtn'));
        const recStop = /** @type {HTMLButtonElement | null} */ (getEl('recStopBtn'));
        const recHint = getEl('recStateHint');
        if (recStart) recStart.disabled = false;
        if (recStop) recStop.disabled = true;
        if (recHint) {
          recHint.textContent = '(Afbrudt)';
          recHint.style.color = 'var(--muted)';
        }
        void clearActiveDraft();
      }
      updatePerfStatusText('Test afbrudt.', 'var(--muted)');
    }
    ctx.refreshTimeCard();
  }

  /**
   * @param {string} type
   * @param {number} durationSec
   * @param {string} titlePrefix
   */
  // fallow-ignore-next-line complexity
  function startPerfProtocol(type, durationSec, titlePrefix) {
    if (state.workoutActive) void ctx.stopWorkout(false);
    if (state.stepActive) void ctx.stopStepTest(false, false);
    if (state.perfActive) abortPerfProtocol(false);

    let reps = 1;
    let restSec = 90;
    let trigW = 260;
    let startMode = 'AUTO_DETECT';
    let easyRollIn = true;

    if (type === 'PEAK_6S') {
      selectPerfSubTab('6S');
      reps = Math.max(1, Math.min(20, Math.round(Number(getInput('perfTargetReps')?.value) || 2)));
      restSec = Math.max(0, Math.min(600, Math.round(Number(getInput('perfRestSec')?.value) || 0)));
      startMode = getInput('p6StartMode')?.value || 'AUTO_DETECT';
      trigW = Math.max(
        100,
        Math.min(900, Math.round(Number(getInput('perfTriggerW')?.value) || 260))
      );
      easyRollIn = true;
    } else if (type === 'WINGATE_30') {
      selectPerfSubTab('WINGATE');
      reps = Math.max(1, Math.min(10, Math.round(Number(getInput('wgTargetReps')?.value) || 1)));
      restSec = 120;
      startMode = getInput('wgStartMode')?.value || 'AUTO_DETECT';
      trigW = Math.max(
        120,
        Math.min(900, Math.round(Number(getInput('wgTriggerW')?.value) || 260))
      );
      const wgRoll = getInput('wgEasyRollIn');
      easyRollIn = wgRoll ? Boolean(wgRoll.checked) : true;
    } else {
      selectPerfSubTab('5M');
      reps = 1;
      restSec = 0;
      startMode = getInput('aoStartMode')?.value || 'COUNTDOWN_3S';
      trigW = 200;
      easyRollIn = false;
    }

    const targetBrk = getEffectivePerfBrakeForType(type);
    state.currentTestType = type;
    state.perfActiveBrake = targetBrk;
    state.perfEasyRollIn = easyRollIn;
    state.perfStartModeActive = startMode;

    ctx.applyMode('PERF', true);
    state.modeChanged = true;

    const stageSub = getEl('mStageSub');
    if (stageSub) {
      stageSub.textContent = `${titlePrefix}${targetBrk > 0 ? ` (B${targetBrk})` : ' (B0)'}`;
    }

    state.perfActive = true;
    state.perfDurationS = durationSec;
    state.perfTitlePrefix = titlePrefix;
    state.perfTargetReps = reps;
    state.perfRestSec = restSec;
    state.perfRestEndMs = 0;
    state.perfLastRestBeepSec = 0;
    state.perfCurrentRep = 1;
    state.perfTriggerW = trigW;
    state.perfElapsedMs = 0;
    state.perfPreBuffer = [];
    state.perfRepPeaks = [];
    state.perfCurRepPeak = 0;
    state.perfTotalActiveOffsetMs = 0;

    if (state.recording) state.recording = false;
    ctx.hidePreviousTestBanner(true);
    setPerfButtonsDisabled(true);

    if (startMode === 'AUTO_DETECT') armNextPerfSprint();
    else if (startMode === 'COUNTDOWN_3S') beginPerfCountdown();
    else triggerPerfSprintNow();

    state.perfTimer = setInterval(() => {
      if (!state.perfActive) return;
      const now = Date.now();

      if (state.perfPhase === 'COUNTDOWN') {
        const remMs = state.perfCountdownEndMs - now;
        if (remMs <= 1200 && state.perfEasyRollIn && state.brakeLevel !== state.perfActiveBrake) {
          state.modeChanged = true;
        }
        if (remMs <= 0) {
          triggerPerfSprintNow();
          return;
        }
        const ceilSec = Math.ceil(remMs / 1000);
        if (ceilSec !== state.perfLeadInLeft) {
          state.perfLeadInLeft = ceilSec;
          playBeep(700, 130, 'sine');
          updatePerfStatusText(
            `⏳ Nedtælling til ${formatPerfRunLabel()}: ${ceilSec}...`,
            'var(--warn)'
          );
          ctx.refreshTimeCard();
        }
        return;
      }

      if (state.perfPhase === 'REST_COOLDOWN') {
        const restRemMs = (state.perfRestEndMs || 0) - now;
        const restRemS = Math.max(0, Math.ceil(restRemMs / 1000));
        if (restRemS === 10 && state.perfLastRestBeepSec !== 10) {
          state.perfLastRestBeepSec = 10;
          playBeep(660, 110, 'sine');
        } else if (restRemS === 5 && state.perfLastRestBeepSec !== 5) {
          state.perfLastRestBeepSec = 5;
          playBeep(740, 110, 'sine');
        }
        if (restRemMs <= 0 && now >= state.perfCooldownUntilMs) {
          if ((state.wattsRaw || 0) < state.perfTriggerW * 0.72) {
            if (state.perfStartModeActive === 'COUNTDOWN_3S' && state.perfRestSec >= 10) {
              beginPerfCountdown();
            } else {
              armNextPerfSprint();
            }
            return;
          }
        }
        ctx.refreshTimeCard();
        return;
      }

      if (state.perfPhase === 'SPRINTING') {
        state.perfElapsedMs = now - state.perfStartMs;
        const remSprintS = Math.ceil((state.perfDurationS * 1000 - state.perfElapsedMs) / 1000);
        if (remSprintS <= 3 && remSprintS > 0 && remSprintS !== state.perfLastBeepSec) {
          state.perfLastBeepSec = remSprintS;
          playBeep(840, 75, 'sine');
        }
        ctx.refreshTimeCard();

        if (state.perfElapsedMs >= state.perfDurationS * 1000) {
          if (state.currentTestType === 'PEAK_6S' || state.currentTestType === 'WINGATE_30') {
            state.perfPhase = 'POST_TAIL';
            state.perfPostTailEndMs = now + 1450;
            state.modeChanged = true;
            playBeep(620, 220, 'triangle');
            updatePerfStatusText(
              `✓ Tid gået (${state.perfDurationS}s) – fanger sidste 1 Hz SRM-krankpakke...`,
              'var(--watt)'
            );
            ctx.refreshTimeCard();
          } else {
            void completeCurrentPerfRep();
          }
        }
        return;
      }

      if (state.perfPhase === 'POST_TAIL') {
        state.perfElapsedMs = now - state.perfStartMs;
        if (now >= (state.perfPostTailEndMs || now)) {
          void completeCurrentPerfRep();
        }
      }
    }, 50);
  }

  return {
    selectPerfSubTab,
    getEffectivePerfBrakeForType,
    updatePerfControlsUI,
    calcRecommended6sBrake,
    calcRecommendedWingateBrake,
    calcRecommendedAlloutBrake,
    setPerfButtonsDisabled,
    updatePerfStatusText,
    formatPerfRunLabel,
    triggerPerfSprintNow,
    checkPerfAutoTrigger,
    armNextPerfSprint,
    beginPerfCountdown,
    startPerfProtocol,
    completeCurrentPerfRep,
    finishPerfProtocol,
    abortPerfProtocol,
  };
}
