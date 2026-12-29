/**
 * @file Deterministisk SRM-ergometersimulator (ERG, Manuel, Fri, Wingate, 6s Peak, 5m All-Out).
 * ARKITEKTUR-GRÆNSE (src/hardware/): Ingen DOM-kald.
 */

import { predictWattsAtBrakeAndFly, solveFeedforwardBrake } from '../domain/ergPhysics.js';

/**
 * Starter ergometersimulatoren og kalder onMetricCallback ved hvert tick.
 * @param {Record<string, any>} state
 * @param {Object} opts
 * @param {() => number} opts.getGear12RefRatio
 * @param {(connected: boolean, label: string) => void} opts.setStatus
 * @param {(state: Record<string, any>) => void} opts.updateCalibrationUI
 * @param {(watts: number, cad: number, hr: number, commsOk: boolean) => void} opts.onMetric
 */
export function startSrmSimulator(state, opts) {
  state.simulating = true;
  state.storedZo = 455;
  state.liveZo = 474;
  state.reg2f = 20532;
  state.reg31 = 2109;
  state.qc.storedZo = 455;
  state.qc.liveZo = 474;
  opts.updateCalibrationUI(state);
  opts.setStatus(true, 'Simulator');

  let t = 0;

  // fallow-ignore-next-line complexity
  function runSimStep() {
    if (!state.simulating) return;
    const turbo = state.mode === 'FREE' || state.mode === 'PERF';
    const dt = turbo ? 0.08 : 0.25;
    t += dt;

    let cad = 90 + Math.sin(t * 0.9) * 4;
    let w = 0;
    const simRatio = opts.getGear12RefRatio();

    if (state.mode === 'ERG') {
      w = state.targetWatts + Math.sin(t * 1.4) * 4 + (Math.random() - 0.5) * 3;
      state.brakeLevel = Math.round(solveFeedforwardBrake(state.targetWatts, cad * simRatio));
    } else if (state.mode === 'MANUAL') {
      w = Math.max(
        0,
        predictWattsAtBrakeAndFly(state.manualBrake, cad * simRatio) + Math.sin(t) * 4
      );
      state.brakeLevel = state.manualBrake;
    } else if (state.mode === 'PERF') {
      const fullSimB = Math.max(0, Number(state.perfActiveBrake) || 2500);
      let simB = fullSimB;
      if (
        !state.perfActive ||
        state.perfPhase === 'POST_TAIL' ||
        state.perfPhase === 'REST_COOLDOWN' ||
        (state.perfPhase === 'ARMED' && state.perfEasyRollIn)
      ) {
        simB = fullSimB > 0 ? Math.min(fullSimB, 1150) : 0;
      }
      state.brakeLevel = simB;
      if (state.perfActive && state.perfPhase === 'SPRINTING') {
        const sec = state.perfElapsedMs / 1000;
        if (state.currentTestType === 'WINGATE_30') {
          cad = Math.round(132 - sec * 1.35);
          const peakSim = 1020;
          w =
            sec < 2.1
              ? 390 + (sec / 2.1) * (peakSim - 390)
              : peakSim * Math.exp(-0.0175 * (sec - 2.1)) + (Math.random() - 0.5) * 16;
        } else if (state.currentTestType === 'PEAK_6S') {
          cad = Math.round(126 + Math.sin(sec * 0.8) * 7);
          w =
            sec < 1.6
              ? 480 + (sec / 1.6) * 670
              : 1150 - (sec - 1.6) * 28 + (Math.random() - 0.5) * 18;
        } else {
          cad = 94 + Math.sin(sec * 0.3) * 3;
          w = predictWattsAtBrakeAndFly(simB, cad * simRatio) + Math.sin(sec * 0.5) * 8;
        }
      } else if (state.perfActive && state.perfPhase === 'ARMED') {
        const waitS = (Date.now() - (state.perfArmedSinceMs || Date.now())) / 1000;
        cad = waitS < 2.4 ? 75 : 110;
        w = waitS < 2.4 ? 88 + Math.random() * 12 : 480 + Math.random() * 50;
      } else {
        cad = 75;
        w = 85 + Math.random() * 12;
      }
    } else {
      cad = 88 + Math.sin(t * 0.6) * 6;
      const freeB = Math.max(0, Number(state.freeBrake) || 0);
      state.brakeLevel = freeB;
      w =
        freeB > 0
          ? predictWattsAtBrakeAndFly(freeB, cad * simRatio) + (Math.random() - 0.5) * 6
          : 32 + Math.random() * 8;
    }

    if (!state._simHr) state._simHr = 112;
    const targetHr = Math.min(192, 82 + Math.max(0, w) * 0.36);
    state._simHr = state._simHr + (targetHr - state._simHr) * (dt * 0.08);
    state.raw13a = Math.max(0, Math.round(w));
    state.raw13b = Math.round(cad * simRatio);
    state.flyPerCadRatio = simRatio;
    state.raw14a = Math.round(cad * 32);
    state.raw14b = Math.round(state._simHr);
    state.raw14bWord = state.raw14b * 32;
    opts.onMetric(Math.max(0, w), cad, state.raw14b, true);
    state.simTimer = setTimeout(runSimStep, turbo ? 75 : 250);
  }

  runSimStep();
}
