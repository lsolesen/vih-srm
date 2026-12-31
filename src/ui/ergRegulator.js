/**
 * @file Feedforward + to-trins PI-bremse-regulator til SRM Ergometer i ERG-tilstand.
 * Hurtig indsvingning ved start/trinskift + rolig Ro-zone i steady-state.
 * ARKITEKTUR-GRÆNSE (src/ui/): DOM-statusopdatering og bremsekommando via injiceret transport.
 */

import { computeLocalBrakeSensitivity, solveFeedforwardBrake } from '../domain/ergPhysics.js';
import { getEl } from './dom.js';

/**
 * @typedef {Record<string, any> & { qc: Record<string, any> & { pollOk: number, pollFail: number } }} SrmState
 */

/**
 * @param {SrmState} state
 * @param {number} watts
 * @param {number} cad
 * @param {boolean} hasNewCrankSample
 * @param {number} nowPollMs
 * @param {boolean} forceBrakeSync
 * @param {number} gear12RefRatio
 * @param {{ sendBrakeSmart: (state: any, level: number, active: boolean, force?: boolean) => Promise<any> }} tr
 */
// fallow-ignore-next-line complexity
export async function runErgRegulationStep(
  state,
  watts,
  cad,
  hasNewCrankSample,
  nowPollMs,
  forceBrakeSync,
  gear12RefRatio,
  tr
) {
  const isStepProtocol = Boolean(state.stepActive || state.workoutActive);
  const brakeSub = getEl('mBrakeSub');

  // Beskyt mod kortvarige 0-RPM/0-W udfald fra SRM (<2.2 s), mens svinghjulet stadig roterer hurtigt
  const flywheelStillSpinning =
    !state.brakeIsIdle && state.raw13b > 4500 && nowPollMs - (state.lastErgUpdateMs || 0) < 2200;

  if (cad < 22 && flywheelStillSpinning && !state.isCoasting) {
    await tr.sendBrakeSmart(state, state.brakeLevel, true, forceBrakeSync);
    return;
  }

  if (cad >= 22 && !state.isCoasting && (state.raw13a > 8 || !state.brakeIsIdle)) {
    const activeRatio = state.flyPerCadRatio || gear12RefRatio;
    const effFly = state.raw13b > 1500 ? state.raw13b : cad * activeRatio;

    if (!state.smoothFly || state.brakeIsIdle) {
      state.smoothFly = effFly;
    } else {
      const flyJumpRatio = Math.abs(effFly - state.smoothFly) / Math.max(2000, state.smoothFly);
      const alphaFly = flyJumpRatio > 0.02 ? 0.85 : 0.4;
      state.smoothFly = state.smoothFly * (1 - alphaFly) + effFly * alphaFly;
    }

    const isInitialSpinup = (state.ergSpinupTicks || 0) < 10;
    const gearFloorFly = Math.max(6600, 78 * activeRatio);
    const evalFly =
      isInitialSpinup && cad < 68 ? Math.max(state.smoothFly, gearFloorFly) : state.smoothFly;

    const bFeedforward = solveFeedforwardBrake(state.targetWatts, evalFly);
    const dBdW = computeLocalBrakeSensitivity(state.targetWatts, evalFly, bFeedforward);

    if (state.brakeIsIdle) {
      state.ergITrim = 0;
      state.ergSpinupTicks = 0;
      state._ergCrankHist = [];
      state._ergStandTicks = 0;
      state._ergStepGraceTicks = 0;
      state._ergFastSettleTicks = 10;
      state.lastErgFly = effFly;
      state.lastErgCad = cad;
      state.lastErgUpdateMs = nowPollMs;
      const startFly = effFly > 6500 ? effFly : Math.max(7000, 88 * activeRatio);
      const bStart = solveFeedforwardBrake(state.targetWatts, startFly);
      state.brakeLevel = Math.round(Math.max(480, Math.min(4095, bStart * 0.96)));
      state._ergTargetBrake = state.brakeLevel;
      state.brakeIsIdle = false;
    }

    let stepTransitionJustApplied = false;
    if (state._ergStepTransitionPending) {
      state._ergStepTransitionPending = false;
      stepTransitionJustApplied = true;
      state._ergCrankHist = [];
      state._ergStepGraceTicks = 1;
      state._ergFastSettleTicks = 8;
      const immediateB = Math.max(
        480,
        Math.min(4095, Math.round(bFeedforward + (state.ergITrim || 0)))
      );
      const stepJump = immediateB - state.brakeLevel;
      state.brakeLevel = Math.round(
        state.brakeLevel + Math.max(-420, Math.min(420, stepJump * 0.95))
      );
      state._ergTargetBrake = immediateB;
    }

    const elapsedSinceErg = nowPollMs - (state.lastErgUpdateMs || 0);
    const wattChanged = state.raw13a !== state._lastErgRaw13a;
    const ergSampleReady =
      hasNewCrankSample && ((wattChanged && elapsedSinceErg >= 550) || elapsedSinceErg >= 950);

    if (ergSampleReady && state.raw13a > 0) {
      state.ergSpinupTicks = (state.ergSpinupTicks || 0) + 1;
      if ((state._ergFastSettleTicks || 0) > 0) state._ergFastSettleTicks -= 1;

      const dtSec = Math.max(0.45, Math.min(3.0, elapsedSinceErg / 1000));
      const dFlyPerSec = (effFly - (state.lastErgFly || effFly)) / dtSec;
      const dCadPerSec = (cad - (state.lastErgCad || cad)) / dtSec;

      const fNormInst = Math.max(0.5, Math.min(2.35, effFly / 8000));
      const pAccelEst =
        Math.abs(dFlyPerSec) > 95
          ? Math.max(-140, Math.min(140, 44.0 * fNormInst * (dFlyPerSec / 100)))
          : 0;
      const accelWeight = dFlyPerSec >= 0 ? 0.75 : 0.35;
      const steadyEquivWatts = watts - accelWeight * pAccelEst;

      const isStandingSurge =
        !isStepProtocol &&
        (state.ergSpinupTicks || 0) > 10 &&
        watts > state.targetWatts + 30 &&
        Math.abs(dCadPerSec) <= 3.5;
      if (isStandingSurge && (state._ergStandTicks || 0) < 4) {
        state._ergStandTicks = (state._ergStandTicks || 0) + 1;
      } else {
        state._ergStandTicks = 0;
      }

      if (!state._ergCrankHist) state._ergCrankHist = [];
      if ((state._ergStandTicks || 0) === 0) {
        state._ergCrankHist.push(steadyEquivWatts);
        if (state._ergCrankHist.length > 3) state._ergCrankHist.shift();
      }

      const hist = state._ergCrankHist;
      const avgW =
        hist.length > 0 ? hist.reduce((acc, v) => acc + v, 0) / hist.length : steadyEquivWatts;

      if ((state._ergStepGraceTicks || 0) > 0) {
        state._ergStepGraceTicks -= 1;
      } else if ((state._ergStandTicks || 0) === 0) {
        const errAvg = state.targetWatts - avgW;
        const errInst = state.targetWatts - steadyEquivWatts;
        const inFastSettle =
          (state._ergFastSettleTicks || 0) > 0 ||
          Math.abs(errInst) > Math.max(12, state.targetWatts * 0.08);
        const ctrlErr = inFastSettle
          ? 0.25 * errAvg + 0.75 * errInst
          : 0.55 * errAvg + 0.45 * errInst;
        const fastAccel = Math.abs(dFlyPerSec) > 300 || Math.abs(dCadPerSec) > 3.0;

        const deadbandPct = Math.max(2, Math.min(12, Number(state.ergDeadbandPct) || 5));
        const innerDeadbandW = Math.max(
          3,
          Math.round(state.targetWatts * (deadbandPct / 100) * 0.6)
        );
        const crossedTarget = !inFastSettle && errAvg * errInst < 0;
        const evalErrAbs = inFastSettle ? Math.abs(errInst) : Math.abs(errAvg);

        if (evalErrAbs > innerDeadbandW && !crossedTarget) {
          if (!fastAccel) {
            const baseKi = isStepProtocol ? 0.2 : 0.14;
            const kiGain = inFastSettle ? (isStepProtocol ? 0.46 : 0.36) : baseKi;
            const maxKiStep = inFastSettle ? 68 : 24;
            const kiStep = Math.max(-maxKiStep, Math.min(maxKiStep, ctrlErr * dBdW * kiGain));
            if (!(kiStep > 0 && watts > state.targetWatts + 8)) {
              state.ergITrim = Math.max(
                -520,
                Math.min(520, Math.round((state.ergITrim || 0) + kiStep))
              );
            }
          } else if (dFlyPerSec > 120 && watts > state.targetWatts + 15) {
            const fastDropStep = Math.max(
              -36,
              Math.round((state.targetWatts - watts) * dBdW * 0.16)
            );
            state.ergITrim = Math.max(
              -520,
              Math.min(520, Math.round((state.ergITrim || 0) + fastDropStep))
            );
          }
        }
      }

      state.lastErgFly = effFly;
      state.lastErgCad = cad;
      state.lastErgUpdateMs = nowPollMs;
      state._lastErgRaw13a = state.raw13a;
    }

    const desiredBrake = Math.max(
      480,
      Math.min(4095, Math.round(bFeedforward + (state.ergITrim || 0)))
    );
    state._ergTargetBrake = desiredBrake;
    let deltaB = desiredBrake - state.brakeLevel;

    if (
      stepTransitionJustApplied ||
      ergSampleReady ||
      (state._ergStepGraceTicks || 0) > 0 ||
      !state._lastSentBrakeLevel
    ) {
      if (deltaB > 0 && watts > state.targetWatts + 8 && !stepTransitionJustApplied) deltaB = 0;
      const inFastSlew = (state._ergFastSettleTicks || 0) > 0 || Math.abs(deltaB) > 55;
      if (Math.abs(deltaB) >= (inFastSlew ? 4 : 6)) {
        const maxUp = inFastSlew ? (isStepProtocol ? 180 : 130) : isStepProtocol ? 75 : 50;
        const maxDown = inFastSlew ? 200 : isStepProtocol ? 115 : 85;
        const maxSlew = deltaB < 0 ? maxDown : maxUp;
        const frac = inFastSlew ? 0.85 : 0.52;
        const step =
          Math.abs(deltaB) > maxSlew
            ? deltaB > 0
              ? maxSlew
              : -maxSlew
            : Math.round(deltaB * frac);
        state.brakeLevel = Math.max(480, Math.min(4095, state.brakeLevel + step));
      }
      if (brakeSub) {
        brakeSub.textContent =
          (state._ergStandTicks || 0) > 0
            ? 'Stående pause'
            : isStepProtocol
              ? 'Trappe ERG'
              : 'ERG aktiv';
      }
    }
    await tr.sendBrakeSmart(state, state.brakeLevel, true, forceBrakeSync);
  } else {
    state.brakeIsIdle = true;
    state.isCoasting = false;
    state.ergITrim = 0;
    state.ergSpinupTicks = 0;
    state._ergCrankHist = [];
    state._ergStandTicks = 0;
    state._ergStepGraceTicks = 0;
    state._ergFastSettleTicks = 0;
    state.brakeLevel = 512;
    if (brakeSub) brakeSub.textContent = 'Hvile (sluppet)';
    await tr.sendBrakeSmart(state, 512, false, forceBrakeSync);
  }
}
