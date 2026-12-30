/**
 * @file Web Serial-styringsløkke, kalibrerings-UI, ERG-regulator og simulator-bro for SRM Ergometer.
 * ARKITEKTUR-GRÆNSE (src/ui/): DOM-opdateringer og transport-orkestrering; fysik/pakker i src/domain/ og I/O i src/hardware/.
 */

import { solveFeedforwardBrake } from '../domain/ergPhysics.js';
import { buildSrmCommandFrame, u16LE } from '../domain/srmPacketProtocol.js';
import { createSrmSerialTransport } from '../hardware/srmSerialTransport.js';
import { startSrmSimulator } from '../hardware/srmSimulator.js';
import { getEl, getInput, showError, sleep } from './dom.js';
import { runErgRegulationStep } from './ergRegulator.js';

/** @typedef {Record<string, any> & { qc: Record<string, any> & { pollOk: number, pollFail: number } }} SrmState */

/** @type {ReturnType<typeof createSrmSerialTransport> | null} */
let transport = null;

function getTransport() {
  if (!transport) {
    transport = createSrmSerialTransport({ onError: showError });
  }
  return transport;
}

/** @returns {number} */
export function getGear12RefRatio() {
  const v = Number(getInput('gear12Ratio')?.value) || 132.25;
  return v >= 60 && v <= 220 ? v : 132.25;
}

/** @returns {number} */
function getLabelSlope() {
  const val = Number(getInput('labelSlope')?.value) || 20.82;
  return val > 5 && val < 60 ? val : 20.82;
}

/** @param {Record<string, any>} state */
export function isTurboPollingMode(state) {
  return state.mode === 'FREE' || state.mode === 'PERF';
}

/** @param {Record<string, any>} state */
export function updateCalibrationUI(state) {
  const labelSlope = getLabelSlope();
  const sTxt = state.storedZo > 0 ? `${state.storedZo} Hz` : '--';
  const lTxt = state.liveZo > 0 ? `${state.liveZo} Hz` : '--';
  const storedEl = getEl('rawStoredZo');
  const liveEl = getEl('rawLiveZo');
  if (storedEl) storedEl.textContent = sTxt;
  if (liveEl) liveEl.textContent = lTxt;

  /** @type {number[]} */
  const candslopes = [];
  if (state.reg2f) candslopes.push(state.reg2f / 1000);
  if (state.reg31) candslopes.push(state.reg31 / 100);

  const slopeRegsEl = getEl('rawSlopeRegs');
  if (slopeRegsEl) {
    const sr = candslopes.map((v) => v.toFixed(2));
    slopeRegsEl.textContent = sr.length
      ? `${sr.join(' / ')} (mærkat ${labelSlope.toFixed(2)})`
      : `-- (mærkat ${labelSlope.toFixed(2)})`;
  }

  /** @type {string[]} */
  const warnings = [];
  if (state.storedZo > 0 && state.liveZo > 0) {
    const diffHz = state.liveZo - state.storedZo;
    const errW = (Math.abs(diffHz) / labelSlope) * ((2 * Math.PI * 90) / 60);
    if (Math.abs(diffHz) >= 10) {
      warnings.push(
        `Zero-Offset afvigelse: Ubelastet (0x05 = ${state.liveZo} Hz) afviger ${diffHz > 0 ? '+' : ''}${diffHz} Hz fra gemt ref (0x01 = ${state.storedZo} Hz, ca. ${errW.toFixed(1)} W ved 90 RPM).`
      );
    }
  }

  if (candslopes.length > 0) {
    let minSlopePct = 999;
    for (const cs of candslopes) {
      const pct = (Math.abs(cs - labelSlope) / labelSlope) * 100;
      if (pct < minSlopePct) minSlopePct = pct;
    }
    if (minSlopePct > 3.5) {
      warnings.push(
        `Slope-afvigelse: Cyklens registre (${candslopes.map((x) => x.toFixed(2)).join('/')} Hz/Nm) afviger ${minSlopePct.toFixed(1)}% fra mærkat-slope (${labelSlope.toFixed(2)} Hz/Nm).`
      );
    }
  }

  const warnBanner = getEl('calWarnBanner');
  const warnText = getEl('calWarnText');
  if (warnBanner) {
    if (warnings.length > 0 && !state.calWarnDismissed) {
      warnBanner.style.display = 'flex';
      if (warnText) {
        warnText.textContent = ` ${warnings.join(' • ')} Tjek kalibrering i SRMWin/PowerControl før test.`;
      }
    } else {
      warnBanner.style.display = 'none';
    }
  }
}

/** @param {SrmState} state */
export async function readCalibrationRegisters(state) {
  const tr = getTransport();
  const r01 = await tr.sendCommand(
    state,
    buildSrmCommandFrame(0x01, 0x00, 0x00, 0x00, 0x00),
    280,
    false
  );
  if (r01 && r01[4] === 0x01) {
    const v01 = u16LE(r01[5], r01[6]);
    if (v01 > 200 && v01 < 1500) {
      state.storedZo = v01;
      state.qc.storedZo = v01;
    }
  }
  const r05 = await tr.sendCommand(
    state,
    buildSrmCommandFrame(0x05, 0x00, 0x00, 0x01, 0x00),
    280,
    false
  );
  if (r05 && (r05[4] === 0x02 || r05[4] === 0x05)) {
    const v05 = u16LE(r05[5], r05[6]);
    const refZo = state.storedZo || 455;
    if (v05 > 200 && v05 < 1500 && Math.abs(v05 - refZo) <= 160) {
      state.liveZo = v05;
      state.qc.liveZo = v05;
    } else if (v05 > 200) {
      state.liveZo = 0;
      state.qc.liveZo = 0;
    }
  }
  const r2f = await tr.sendCommand(
    state,
    buildSrmCommandFrame(0x2f, 0x08, 0x07, 0x00, 0x14),
    250,
    false
  );
  if (r2f && r2f[4] === 0x2f) state.reg2f = u16LE(r2f[7], r2f[8]);
  const r31 = await tr.sendCommand(
    state,
    buildSrmCommandFrame(0x31, 0x00, 0x02, 0xcd, 0x00),
    250,
    false
  );
  if (r31 && r31[4] === 0x31) state.reg31 = u16LE(r31[7], r31[8]);
  updateCalibrationUI(state);
}

/** @param {SrmState} state */
async function initErgometer(state) {
  const tr = getTransport();
  await readCalibrationRegisters(state);
  await tr.sendCommand(state, buildSrmCommandFrame(0x10, 0xff, 0x60, 0x26, 0x00), 280, false);
  await tr.sendCommand(state, buildSrmCommandFrame(0x0f, 0x01, 0x00, 0x02, 0x00), 280, false);
  await tr.sendCommand(state, buildSrmCommandFrame(0x0f, 0x00, 0x00, 0x02, 0x00), 280, false);
  state.brakeIsIdle = true;
  state.brakeLevel = 512;
  state._lastSentBrakeLevel = -1;
  state._lastSentBrakeActive = null;
  state._lastSentBrakeMs = 0;
  await tr.sendBrakeSmart(state, 512, false, true);
}

/**
 * @param {SrmState} state
 * @param {ReturnType<typeof createSrmSerialTransport>} tr
 */
// fallow-ignore-next-line complexity
async function syncTurboBrake(state, tr) {
  let desiredTurboBrake = 0;
  let turboSubText = 'Fri (Kun inerti • Turbo)';

  if (state.mode === 'FREE') {
    desiredTurboBrake = Math.max(0, Math.min(4095, Math.round(Number(state.freeBrake) || 0)));
    turboSubText =
      desiredTurboBrake > 0
        ? `Fri / Vej-modstand (${desiredTurboBrake})`
        : 'Fri (Kun inerti • Turbo)';
  } else if (state.mode === 'PERF') {
    const fullTestBrake = Math.max(
      0,
      Math.min(4095, Math.round(Number(state.perfActiveBrake) || 0))
    );
    if (!state.perfActive) {
      desiredTurboBrake = fullTestBrake > 0 ? Math.min(fullTestBrake, 1150) : 0;
      turboSubText =
        desiredTurboBrake > 0
          ? `Indrulning (${desiredTurboBrake} → ${fullTestBrake})`
          : 'Fri (Kun inerti • Turbo)';
    } else if (state.perfPhase === 'POST_TAIL') {
      desiredTurboBrake = fullTestBrake > 0 ? Math.min(fullTestBrake, 1050) : 0;
      turboSubText = 'Efter-buffer (fanger 1 Hz slutpakke)';
    } else if (state.perfPhase === 'REST_COOLDOWN') {
      desiredTurboBrake = fullTestBrake > 0 ? Math.min(fullTestBrake, 1050) : 0;
      turboSubText = `Pause-rul (lette ben • ${desiredTurboBrake})`;
    } else if (state.perfPhase === 'ARMED' && state.perfEasyRollIn && fullTestBrake > 1150) {
      desiredTurboBrake = 1150;
      turboSubText = `Indrulning (1150 → låser ${fullTestBrake} ved antrit)`;
    } else if (
      state.perfPhase === 'COUNTDOWN' &&
      state.perfEasyRollIn &&
      fullTestBrake > 1150 &&
      (state.perfCountdownEndMs || 0) - Date.now() > 1200
    ) {
      desiredTurboBrake = 1150;
      turboSubText = `Nedtælling (låser ${fullTestBrake} om 1s)`;
    } else {
      desiredTurboBrake = fullTestBrake;
      const tName =
        state.currentTestType === 'WINGATE_30'
          ? 'Wingate-bremse'
          : state.currentTestType === 'ALLOUT_5M'
            ? '5m All-Out bremse'
            : '6s Sprint-bremse';
      turboSubText =
        desiredTurboBrake > 0 ? `${tName} (${desiredTurboBrake})` : 'Fri (Kun inerti • Turbo)';
    }
  }

  const turboActive = desiredTurboBrake > 0;
  const turboLevelToSend = turboActive ? desiredTurboBrake : 0;
  const needTurboBrakeSync =
    Boolean(state.modeChanged) ||
    turboLevelToSend !== state._lastSentBrakeLevel ||
    turboActive !== state._lastSentBrakeActive ||
    (turboActive && Date.now() - (state._lastSentBrakeMs || 0) >= 1400);

  state.modeChanged = false;
  state.brakeLevel = turboLevelToSend;
  const brakeSub = getEl('mBrakeSub');
  if (brakeSub) brakeSub.textContent = turboSubText;
  if (needTurboBrakeSync) {
    await tr.sendBrakeSmart(state, turboLevelToSend, turboActive, true);
  }
}

/**
 * @param {SrmState} state
 * @param {(watts: number, cad: number, hr: number, commsOk: boolean) => void} onMetricCallback
 */
// fallow-ignore-next-line complexity
async function pollErgometerLoop(state, onMetricCallback) {
  const tr = getTransport();
  let lastStatusPollMs = 0;

  while (state.connected && !state.simulating) {
    if (state.pendingCalRecheck) {
      state.pendingCalRecheck = false;
      await readCalibrationRegisters(state);
    }
    const turbo = isTurboPollingMode(state);
    if (turbo) await syncTurboBrake(state, tr);

    const r13 = await tr.sendCommand(
      state,
      buildSrmCommandFrame(0x13, 0x00, 0x00, 0x00, 0x01),
      turbo ? 140 : 240,
      turbo
    );
    if (r13 && r13[4] === 0x13) {
      state.raw13a = u16LE(r13[5], r13[6]);
      state.raw13b = u16LE(r13[7], r13[8]);
    }

    const r14 = await tr.sendCommand(
      state,
      buildSrmCommandFrame(0x14, 0x00, 0x00, 0x00, 0x00),
      turbo ? 140 : 240,
      turbo
    );
    if (r14 && r14[4] === 0x14) {
      state.raw14a = u16LE(r14[5], r14[6]);
      state.raw14bWord = u16LE(r14[7], r14[8]);
      state.raw14b = 0;
    }

    const wattScale = Number(getInput('wattScale')?.value) || 1.0;
    const cadDiv = Number(getInput('cadDiv')?.value) || 32;
    const watts = state.raw13a * wattScale;
    const cad = state.raw14a > 0 ? state.raw14a / cadDiv : 0;
    const nowPollMs = Date.now();

    const hasNewCrankSample =
      state.raw13a !== state.lastSeenRaw13a || state.raw14a !== state.lastSeenRaw14a;
    if (hasNewCrankSample) {
      state.lastSeenRaw13a = state.raw13a;
      state.lastSeenRaw14a = state.raw14a;
      state.lastCrankPacketMs = nowPollMs;
    }
    const msSinceLastCrank = nowPollMs - (state.lastCrankPacketMs || nowPollMs);
    const flyDroppingNow = state.lastPollFly > 0 && state.raw13b - state.lastPollFly < -80;
    if (state.raw13b !== state.lastPollFly) {
      state.isCoasting = msSinceLastCrank > 1450 && flyDroppingNow;
      state.lastPollFly = state.raw13b;
    }

    if (!state.isCoasting && state.raw13b > 2400 && cad >= 45) {
      const measuredRatio = Math.max(55, Math.min(190, state.raw13b / cad));
      if (!state.flyPerCadRatio || (state.mode === 'ERG' && state.brakeIsIdle)) {
        state.flyPerCadRatio = measuredRatio;
      } else {
        const relJump = Math.abs(measuredRatio - state.flyPerCadRatio) / state.flyPerCadRatio;
        if (relJump > 0.068 && cad >= 50) {
          state.flyPerCadRatio = measuredRatio;
          if (state.mode === 'ERG' && state.ergLockedBrake > 0) {
            const ffAfterShift = solveFeedforwardBrake(state.targetWatts, state.raw13b);
            state.ergITrim = Math.max(-650, Math.min(650, Math.round((state.ergITrim || 0) * 0.5)));
            state.ergLockedBrake = 0;
            state.ergAnchorCad = 0;
            state.ergAnchorFly = 0;
            state.ergSteadyCount = 0;
            state._ergCadShiftTicks = 0;
            state._ergTargetBrake = ffAfterShift + state.ergITrim;
          }
        } else {
          const ratioAlpha = turbo ? 0.22 : 0.16;
          state.flyPerCadRatio =
            state.flyPerCadRatio * (1 - ratioAlpha) + measuredRatio * ratioAlpha;
        }
      }
    }

    const forceBrakeSync = Boolean(state.modeChanged);
    if (!turbo) {
      state.modeChanged = false;
      if (Date.now() - lastStatusPollMs >= 850) {
        lastStatusPollMs = Date.now();
        await tr.sendCommand(state, buildSrmCommandFrame(0x39, 0x00, 0x00, 0x00, 0x00), 170, false);
        await tr.sendCommand(state, buildSrmCommandFrame(0x3c, 0xff, 0x60, 0x3d, 0x08), 170, false);
      }
      if (state.mode === 'ERG') {
        await runErgRegulationStep(
          state,
          watts,
          cad,
          hasNewCrankSample,
          nowPollMs,
          forceBrakeSync,
          getGear12RefRatio(),
          tr
        );
      } else if (state.mode === 'MANUAL') {
        state.brakeIsIdle = false;
        state.brakeLevel = state.manualBrake;
        const brakeSub = getEl('mBrakeSub');
        if (brakeSub) brakeSub.textContent = 'Fast manuel';
        await tr.sendBrakeSmart(state, state.brakeLevel, true, forceBrakeSync);
      }
    } else if (Date.now() - lastStatusPollMs >= 1500) {
      lastStatusPollMs = Date.now();
      await tr.sendCommand(state, buildSrmCommandFrame(0x39, 0x00, 0x00, 0x00, 0x00), 140, true);
    }

    onMetricCallback(watts, cad, state.raw14b, Boolean(r13 && r14));
    await sleep(turbo ? 2 : 45);
  }
}

/**
 * @param {SrmState} state
 * @param {(connected: boolean, label: string) => void} setStatusFn
 * @param {(watts: number, cad: number, hr: number, commsOk: boolean) => void} onMetricCallback
 */
export async function connectSerial(state, setStatusFn, onMetricCallback) {
  showError('');
  try {
    await getTransport().connect(Number(getInput('baudRate')?.value) || 19200);
    setStatusFn(true, 'Forbundet (SRM)');
    await initErgometer(state);
    void pollErgometerLoop(state, onMetricCallback);
  } catch (err) {
    if (err instanceof Error && err.name !== 'NotFoundError') showError(err.message);
    await disconnectSerial(state, setStatusFn);
  }
}

/**
 * @param {SrmState} state
 * @param {(connected: boolean, label: string) => void} setStatusFn
 */
export async function disconnectSerial(state, setStatusFn) {
  state.simulating = false;
  if (state.simTimer) {
    clearTimeout(state.simTimer);
    state.simTimer = null;
  }
  await getTransport().disconnect();
  setStatusFn(false, 'Afbrudt');
}

/**
 * @param {SrmState} state
 * @param {(connected: boolean, label: string) => void} setStatusFn
 * @param {(watts: number, cad: number, hr: number, commsOk: boolean) => void} onMetricCallback
 */
export function startSimulator(state, setStatusFn, onMetricCallback) {
  showError('');
  startSrmSimulator(state, {
    getGear12RefRatio,
    setStatus: setStatusFn,
    updateCalibrationUI,
    onMetric: onMetricCallback,
  });
}
