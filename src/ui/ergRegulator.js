/**
 * @file Feedforward + PI-bremse-regulator til SRM Ergometer i ERG-tilstand.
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

  if (cad >= 22 && !state.isCoasting && (state.raw13a > 8 || !state.brakeIsIdle)) {
    const activeRatio = state.flyPerCadRatio || gear12RefRatio;
    const effFly = state.raw13b > 1500 ? state.raw13b : cad * activeRatio;

    if (!state.smoothFly || state.brakeIsIdle) {
      state.smoothFly = effFly;
    } else {
      const flyJumpRatio = Math.abs(effFly - state.smoothFly) / Math.max(2000, state.smoothFly);
      const alphaFly = flyJumpRatio > 0.02 ? 0.85 : 0.35;
      state.smoothFly = state.smoothFly * (1 - alphaFly) + effFly * alphaFly;
    }

    const isInitialSpinup = (state.ergSpinupTicks || 0) < 12;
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
      state.lastErgFly = effFly;
      state.lastErgCad = cad;
      state.lastErgUpdateMs = nowPollMs;
      state._lastErgRaw13a = state.raw13a;
      const bStart = solveFeedforwardBrake(state.targetWatts, Math.max(7000, 86 * activeRatio));
      state.brakeLevel = Math.round(Math.max(480, Math.min(4095, bStart * 0.92)));
      state._ergTargetBrake = state.brakeLevel;
      state.brakeIsIdle = false;
    }

    if (state._ergStepTransitionPending) {
      state._ergStepTransitionPending = false;
      state._ergCrankHist = [];
      state._ergStepGraceTicks = 2;
      const immediateB = Math.max(
        480,
        Math.min(4095, Math.round(bFeedforward + (state.ergITrim || 0)))
      );
      const stepJump = immediateB - state.brakeLevel;
      state.brakeLevel = Math.round(
        state.brakeLevel + Math.max(-260, Math.min(260, stepJump * 0.8))
      );
      state._ergTargetBrake = immediateB;
    }

    const ergSampleReady = hasNewCrankSample && nowPollMs - (state.lastErgUpdateMs || 0) >= 750;
    if (ergSampleReady && state.raw13a > 0) {
      state.ergSpinupTicks = (state.ergSpinupTicks || 0) + 1;
      const dtSec = Math.max(
        0.45,
        Math.min(3.0, (nowPollMs - (state.lastErgUpdateMs || nowPollMs)) / 1000)
      );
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
        const ctrlErr = 0.55 * errAvg + 0.45 * errInst;
        const fastAccel = Math.abs(dFlyPerSec) > 260 || Math.abs(dCadPerSec) > 2.6;

        // Respektér brugerens Ro-zone (ergDeadbandPct) for at undgå "hunting" ved stabil kadence
        const deadbandPct = Math.max(2, Math.min(12, Number(state.ergDeadbandPct) || 5));
        const innerDeadbandW = Math.max(
          3,
          Math.round(state.targetWatts * (deadbandPct / 100) * 0.6)
        );
        const crossedTarget = errAvg * errInst < 0;

        if (Math.abs(errAvg) > innerDeadbandW && !crossedTarget) {
          if (!fastAccel) {
            const kiGain = isStepProtocol ? 0.18 : 0.14;
            const kiStep = Math.max(-24, Math.min(24, ctrlErr * dBdW * kiGain));
            if (!(kiStep > 0 && watts > state.targetWatts + 8)) {
              state.ergITrim = Math.max(
                -450,
                Math.min(450, Math.round((state.ergITrim || 0) + kiStep))
              );
            }
          } else if (dFlyPerSec > 120 && watts > state.targetWatts + 15) {
            const fastDropStep = Math.max(
              -20,
              Math.round((state.targetWatts - watts) * dBdW * 0.1)
            );
            state.ergITrim = Math.max(
              -450,
              Math.min(450, Math.round((state.ergITrim || 0) + fastDropStep))
            );
          }
        }
      }

      state.lastErgFly = effFly;
      state.lastErgCad = cad;
      state.lastErgUpdateMs = nowPollMs;
    }

    const desiredBrake = Math.max(
      480,
      Math.min(4095, Math.round(bFeedforward + (state.ergITrim || 0)))
    );
    state._ergTargetBrake = desiredBrake;
    let deltaB = desiredBrake - state.brakeLevel;

    // Justér kun bremsen ved ny krank-måling, trin-overgang eller første sync (undgår 11 Hz over-slewing)
    if (ergSampleReady || (state._ergStepGraceTicks || 0) > 0 || !state._lastSentBrakeLevel) {
      if (deltaB > 0 && watts > state.targetWatts + 8) deltaB = 0;
      if (Math.abs(deltaB) >= 6) {
        const maxUp = isStepProtocol ? 70 : 50;
        const maxDown = isStepProtocol ? 110 : 85;
        const maxSlew = deltaB < 0 ? maxDown : maxUp;
        const frac = 0.5;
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
    state.brakeLevel = 512;
    if (brakeSub) brakeSub.textContent = 'Hvile (sluppet)';
    await tr.sendBrakeSmart(state, 512, false, forceBrakeSync);
  }
}
