/**
 * @file Feedforward + PI-bremse-regulator til SRM Ergometer i ERG-tilstand.
 * Almindelig ERG kører den rolige v9.27.3-profil; Trappetest/Protokol har spinup-beskyttelse og hurtig trin-indsvingning.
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

  // Kun i trappe/protokol: ignorér kortvarigt 0-RPM udfald (<2 s) når svinghjulet er i fuld fart
  if (
    isStepProtocol &&
    cad < 22 &&
    !state.brakeIsIdle &&
    !state.isCoasting &&
    state.raw13b > 6000 &&
    nowPollMs - (state.lastErgUpdateMs || 0) < 2000
  ) {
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
      state._ergStepSettleTicks = isStepProtocol ? 6 : 0;
      state.lastErgFly = effFly;
      state.lastErgCad = cad;
      state.lastErgUpdateMs = nowPollMs;
      const bStart = solveFeedforwardBrake(state.targetWatts, Math.max(7000, 86 * activeRatio));
      // Ved koldstart fra ro i trappetest: læg ud med moderat bremse så rytteren kan spinne svinghjulet op uden 200 W mur
      const startFactor = isStepProtocol && effFly < 7500 ? 0.72 : 0.92;
      state.brakeLevel = Math.round(Math.max(480, Math.min(4095, bStart * startFactor)));
      state._ergTargetBrake = state.brakeLevel;
      state.brakeIsIdle = false;
    }

    let stepTransitionJustApplied = false;
    if (state._ergStepTransitionPending) {
      state._ergStepTransitionPending = false;
      if (isStepProtocol) {
        stepTransitionJustApplied = true;
        // Brug faktisk målt effekt/bremse-balance fra slutningen af forrige trin til at lande tæt på det nye mål straks
        const prevHist = state._ergCrankHist || [];
        const prevAvgW =
          prevHist.length > 0 ? prevHist.reduce((acc, v) => acc + v, 0) / prevHist.length : watts;
        if (prevAvgW > 45 && effFly > 8500 && state.brakeLevel > 520) {
          const bPrevModel = solveFeedforwardBrake(prevAvgW, evalFly);
          const learnedTrim = Math.max(
            -450,
            Math.min(450, Math.round(state.brakeLevel - bPrevModel))
          );
          state.ergITrim = learnedTrim;
        }
        state._ergCrankHist = [];
        state._ergStepGraceTicks = 1;
        state._ergStepSettleTicks = 6;
        const immediateB = Math.max(
          480,
          Math.min(4095, Math.round(bFeedforward + (state.ergITrim || 0)))
        );
        const stepJump = immediateB - state.brakeLevel;
        state.brakeLevel = Math.round(
          state.brakeLevel + Math.max(-420, Math.min(420, stepJump * 0.92))
        );
        state._ergTargetBrake = immediateB;
      } else {
        // Uændret v9.27.3 adfærd for almindelig ERG-mode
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
    }

    const elapsedSinceErg = nowPollMs - (state.lastErgUpdateMs || 0);
    const wattChanged = state.raw13a !== state._lastErgRaw13a;
    const ergSampleReady =
      hasNewCrankSample && ((wattChanged && elapsedSinceErg >= 550) || elapsedSinceErg >= 950);

    if (ergSampleReady && state.raw13a > 0) {
      state.ergSpinupTicks = (state.ergSpinupTicks || 0) + 1;
      const dtSec = Math.max(0.45, Math.min(3.0, elapsedSinceErg / 1000));
      const dFlyPerSec = (effFly - (state.lastErgFly || effFly)) / dtSec;
      const dCadPerSec = (cad - (state.lastErgCad || cad)) / dtSec;

      // Detektér kold spin-up af svinghjul i trappetest (undgår -520 integral windup mens svinghjulet accelereres fra 0)
      const isColdFlywheelSpinup =
        isStepProtocol && ((effFly < 9200 && dFlyPerSec > 130) || (cad < 74 && dCadPerSec > 1.4));

      if (isColdFlywheelSpinup) {
        state.ergITrim = 0;
        state._ergCrankHist = [];
        state._ergStepSettleTicks = 6;
      } else {
        if (isStepProtocol && (state._ergStepSettleTicks || 0) > 0) {
          state._ergStepSettleTicks -= 1;
        }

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
          const deadbandPct = Math.max(2, Math.min(12, Number(state.ergDeadbandPct) || 5));
          const innerDeadbandW = Math.max(
            3,
            Math.round(state.targetWatts * (deadbandPct / 100) * 0.6)
          );

          if (!isStepProtocol) {
            // 100 % uændret v9.27.3 regulator for almindelig ERG-mode
            const ctrlErr = 0.55 * errAvg + 0.45 * errInst;
            const fastAccel = Math.abs(dFlyPerSec) > 260 || Math.abs(dCadPerSec) > 2.6;
            const crossedTarget = errAvg * errInst < 0;

            if (Math.abs(errAvg) > innerDeadbandW && !crossedTarget) {
              if (!fastAccel) {
                const kiStep = Math.max(-24, Math.min(24, ctrlErr * dBdW * 0.14));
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
          } else {
            // Trappetest / Protokol: hurtig indsvingning ved afvigelse, rolig Ro-zone når trinnet er ramt
            const stepFast =
              (state._ergStepSettleTicks || 0) > 0 ||
              Math.abs(errInst) > Math.max(10, innerDeadbandW * 2);
            const ctrlErr = stepFast
              ? 0.25 * errAvg + 0.75 * errInst
              : 0.55 * errAvg + 0.45 * errInst;
            const fastAccel = Math.abs(dFlyPerSec) > 320 || Math.abs(dCadPerSec) > 3.2;
            const crossedTarget = !stepFast && errAvg * errInst < 0;
            const evalErr = stepFast ? Math.abs(errInst) : Math.abs(errAvg);

            if (evalErr > innerDeadbandW && !crossedTarget) {
              if (!fastAccel) {
                const kiGain = stepFast ? 0.42 : 0.18;
                const maxStep = stepFast ? 65 : 26;
                const kiStep = Math.max(-maxStep, Math.min(maxStep, ctrlErr * dBdW * kiGain));
                if (!(kiStep > 0 && watts > state.targetWatts + 8)) {
                  state.ergITrim = Math.max(
                    -450,
                    Math.min(450, Math.round((state.ergITrim || 0) + kiStep))
                  );
                }
              } else if (dFlyPerSec > 140 && watts > state.targetWatts + 16) {
                const fastDropStep = Math.max(
                  -28,
                  Math.round((state.targetWatts - watts) * dBdW * 0.12)
                );
                state.ergITrim = Math.max(
                  -450,
                  Math.min(450, Math.round((state.ergITrim || 0) + fastDropStep))
                );
              }
            }
          }
        }
      }

      state.lastErgFly = effFly;
      state.lastErgCad = cad;
      state.lastErgUpdateMs = nowPollMs;
      state._lastErgRaw13a = state.raw13a;
    }

    const isSpinningUpCold = isStepProtocol && effFly < 8800 && cad < 74;
    const rawDesired = isSpinningUpCold
      ? Math.round(bFeedforward * 0.78)
      : Math.round(bFeedforward + (state.ergITrim || 0));
    const desiredBrake = Math.max(480, Math.min(4095, rawDesired));
    state._ergTargetBrake = desiredBrake;
    let deltaB = desiredBrake - state.brakeLevel;

    if (
      (isStepProtocol && stepTransitionJustApplied) ||
      ergSampleReady ||
      (state._ergStepGraceTicks || 0) > 0 ||
      !state._lastSentBrakeLevel
    ) {
      if (deltaB > 0 && watts > state.targetWatts + 8 && !stepTransitionJustApplied) deltaB = 0;

      if (!isStepProtocol) {
        // 100 % uændret v9.27.3 slew for almindelig ERG-mode
        if (Math.abs(deltaB) >= 6) {
          const maxSlew = deltaB < 0 ? 85 : 50;
          const step =
            Math.abs(deltaB) > maxSlew
              ? deltaB > 0
                ? maxSlew
                : -maxSlew
              : Math.round(deltaB * 0.5);
          state.brakeLevel = Math.max(480, Math.min(4095, state.brakeLevel + step));
        }
      } else {
        // Trappetest / Protokol slew
        const stepFastSlew = (state._ergStepSettleTicks || 0) > 0 || Math.abs(deltaB) > 60;
        if (Math.abs(deltaB) >= (stepFastSlew ? 4 : 6)) {
          const maxUp = stepFastSlew ? 185 : 70;
          const maxDown = stepFastSlew ? 185 : 110;
          const maxSlew = deltaB < 0 ? maxDown : maxUp;
          const frac = stepFastSlew ? 0.85 : 0.5;
          const step =
            Math.abs(deltaB) > maxSlew
              ? deltaB > 0
                ? maxSlew
                : -maxSlew
              : Math.round(deltaB * frac);
          state.brakeLevel = Math.max(480, Math.min(4095, state.brakeLevel + step));
        }
      }

      if (brakeSub) {
        brakeSub.textContent =
          (state._ergStandTicks || 0) > 0
            ? 'Stående pause'
            : isSpinningUpCold
              ? 'Trappe spin-up'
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
    state._ergStepSettleTicks = 0;
    state.brakeLevel = 512;
    if (brakeSub) brakeSub.textContent = 'Hvile (sluppet)';
    await tr.sendBrakeSmart(state, 512, false, forceBrakeSync);
  }
}
