(function () {
  window.SRM = window.SRM || {};
  var el = window.SRM.utils.el;
  var sleep = window.SRM.utils.sleep;
  var showError = window.SRM.utils.showError;

  var port = null, reader = null, writer = null, keepReading = false;
  var rxBuffer = [];

  function buildFrame(cmd, d0, d1, d2, d3) {
    var b0 = d0 || 0, b1 = d1 || 0, b2 = d2 || 0, b3 = d3 || 0;
    var sum = (0x20 + cmd + b0 + b1 + b2 + b3) & 0xFF;
    var cs = (256 - sum) & 0xFF;
    return new Uint8Array([0x04, 0x30, 0x20, cmd, b0, b1, b2, b3, cs]);
  }

  function u16LE(lo, hi) {
    return (lo & 0xFF) | ((hi & 0xFF) << 8);
  }

  function validReplyChecksum(pkt) {
    var sum = (pkt[3] + pkt[4] + pkt[5] + pkt[6] + pkt[7] + pkt[8]) & 0xFF;
    return ((256 - sum) & 0xFF) === pkt[9];
  }

  function evaluateQC(sample, stats) {
    var flags = [];
    var severity = 'ok';
    var isIdle = sample.cadence_est < 1 && sample.raw_0x13_b_flywheel === 0;
    if (isIdle && sample.raw_0x13_a > 5) {
      flags.push('IDLE_NONZERO');
      severity = 'warn';
    }
    if (stats.storedZo > 0 && stats.liveZo > 0 && Math.abs(stats.liveZo - stats.storedZo) >= 12) {
      flags.push('ZERO_OFFSET_DRIFT(' + (stats.liveZo - stats.storedZo) + 'Hz)');
      if (severity === 'ok') severity = 'warn';
    }
    var totalPolls = stats.pollOk + stats.pollFail;
    var okRatio = totalPolls > 0 ? stats.pollOk / totalPolls : 1;
    if (sample.comms_ok === false) {
      flags.push('PACKET_MISS');
      if (severity === 'ok') severity = 'warn';
    }
    if (totalPolls >= 10 && okRatio < 0.75) {
      flags.push('LOW_LINK_QUALITY');
      severity = 'bad';
    }
    if (sample.mode === 'ERG' && sample.cadence_est >= 55 && sample.target_watts > 0) {
      var diff = Math.abs(sample.watts - sample.target_watts);
      if (diff > Math.max(35, sample.target_watts * 0.25)) {
        flags.push('ERG_DEVIATION');
        if (severity === 'ok') severity = 'warn';
      }
    }
    return { severity: severity, flags: flags, okRatio: okRatio };
  }

  function isTurboPollingMode(state) {
    return state.mode === 'FREE' || state.mode === 'PERF';
  }

  var rxWaitResolver = null;
  var rxWaitTimer = null;

  function notifyRxData() {
    if (rxWaitTimer) {
      clearTimeout(rxWaitTimer);
      rxWaitTimer = null;
    }
    if (rxWaitResolver) {
      var fn = rxWaitResolver;
      rxWaitResolver = null;
      fn();
    }
  }

  function waitForRxOrTimeout(ms) {
    return new Promise(function (resolve) {
      if (ms <= 0) { resolve(); return; }
      rxWaitResolver = function () { resolve(); };
      rxWaitTimer = setTimeout(function () {
        rxWaitResolver = null;
        rxWaitTimer = null;
        resolve();
      }, ms);
    });
  }

  async function readLoop() {
    try {
      while (keepReading && reader) {
        var res = await reader.read();
        if (res.done) break;
        if (res.value && res.value.length > 0) {
          for (var i = 0; i < res.value.length; i++) rxBuffer.push(res.value[i]);
          if (rxBuffer.length > 256) rxBuffer = rxBuffer.slice(-128);
          notifyRxData();
        }
      }
    } catch (err) {
      if (keepReading) showError(err.message);
    } finally {
      notifyRxData();
    }
  }

  async function sendCommandOnce(frame, timeoutMs) {
    if (!writer) return { status: 'no_writer', pkt: null };
    rxBuffer = [];
    await writer.write(frame);
    var deadline = Date.now() + (timeoutMs || 220);
    while (keepReading && Date.now() < deadline) {
      if (rxBuffer.length >= 1 && rxBuffer[0] === 0x15) return { status: 'nak', pkt: null };
      for (var i = 0; i <= rxBuffer.length - 10; i++) {
        if (rxBuffer[i] === 0x06 && rxBuffer[i + 1] === 0x04 && rxBuffer[i + 2] === 0x20 && rxBuffer[i + 3] === 0x20) {
          var pkt = rxBuffer.slice(i, i + 10);
          if (validReplyChecksum(pkt)) return { status: 'ok', pkt: pkt };
        }
      }
      var rem = deadline - Date.now();
      if (rem <= 0) break;
      await waitForRxOrTimeout(Math.min(22, rem));
    }
    return { status: 'timeout', pkt: null };
  }

  async function sendCommand(state, frame, timeoutMs, fastMode) {
    var res = await sendCommandOnce(frame, timeoutMs);
    if (res.status === 'nak') {
      await sleep(fastMode ? 5 : 12);
      res = await sendCommandOnce(frame, timeoutMs);
    }
    if (res.pkt) state.qc.pollOk++;
    else state.qc.pollFail++;
    return res.pkt;
  }

  async function sendBrake(state, level, active) {
    var clamped = Math.max(0, Math.min(4095, Math.round(level)));
    var val = 0x8000 | clamped;
    await sendCommand(state, buildFrame(0x23, val & 0xFF, (val >> 8) & 0xFF, active ? 0x26 : 0x00, active ? 0x00 : 0x01), 190, false);
    await sendCommand(state, buildFrame(0x24, 0x00, 0x00, 0x00, 0x00), 190, false);
    await sendCommand(state, buildFrame(0x25, 0x00, 0x00, active ? 0xf0 : 0x00, 0x01), 190, false);
  }

  async function sendBrakeSmart(state, level, active, force) {
    var clamped = Math.max(0, Math.min(4095, Math.round(level)));
    var actBool = Boolean(active);
    var nowMs = Date.now();
    var changed = (clamped !== state._lastSentBrakeLevel) || (actBool !== state._lastSentBrakeActive);
    var heartbeatDue = (nowMs - (state._lastSentBrakeMs || 0)) >= 900;
    if (!force && !changed && !heartbeatDue) {
      return false;
    }
    await sendBrake(state, clamped, actBool);
    state._lastSentBrakeLevel = clamped;
    state._lastSentBrakeActive = actBool;
    state._lastSentBrakeMs = Date.now();
    return true;
  }

  function getLabelSlope() {
    var val = el('labelSlope') ? Number(el('labelSlope').value) : 20.82;
    return (val > 5 && val < 60) ? val : 20.82;
  }

  function updateCalibrationUI(state) {
    var labelSlope = getLabelSlope();
    var sTxt = state.storedZo > 0 ? (state.storedZo + ' Hz') : '--';
    var lTxt = state.liveZo > 0 ? (state.liveZo + ' Hz') : '--';
    if (el('rawStoredZo')) el('rawStoredZo').textContent = sTxt;
    if (el('rawLiveZo')) el('rawLiveZo').textContent = lTxt;

    var candslopes = [];
    if (state.reg2f) candslopes.push(state.reg2f / 1000);
    if (state.reg31) candslopes.push(state.reg31 / 100);

    if (el('rawSlopeRegs')) {
      var sr = candslopes.map(function (v) { return v.toFixed(2); });
      el('rawSlopeRegs').textContent = sr.length ? (sr.join(' / ') + ' (mærkat ' + labelSlope.toFixed(2) + ')') : ('-- (mærkat ' + labelSlope.toFixed(2) + ')');
    }

    var warnings = [];
    if (state.storedZo > 0 && state.liveZo > 0) {
      var diffHz = state.liveZo - state.storedZo;
      var errW = (Math.abs(diffHz) / labelSlope) * (2 * Math.PI * 90 / 60);
      if (Math.abs(diffHz) >= 10) {
        warnings.push(
          'Zero-Offset afvigelse: Ubelastet (0x05 = ' + state.liveZo + ' Hz) afviger ' +
          (diffHz > 0 ? '+' : '') + diffHz + ' Hz fra gemt ref (0x01 = ' + state.storedZo +
          ' Hz, ca. ' + errW.toFixed(1) + ' W ved 90 RPM).'
        );
      }
    }

    if (candslopes.length > 0) {
      var minSlopePct = 999;
      for (var i = 0; i < candslopes.length; i++) {
        var pct = Math.abs(candslopes[i] - labelSlope) / labelSlope * 100;
        if (pct < minSlopePct) minSlopePct = pct;
      }
      if (minSlopePct > 3.5) {
        warnings.push(
          'Slope-afvigelse: Cyklens registre (' + candslopes.map(function (x) { return x.toFixed(2); }).join('/') +
          ' Hz/Nm) afviger ' + minSlopePct.toFixed(1) + '% fra mærkat-slope (' + labelSlope.toFixed(2) + ' Hz/Nm).'
        );
      }
    }

    if (warnings.length > 0 && !state.calWarnDismissed) {
      el('calWarnBanner').style.display = 'flex';
      el('calWarnText').textContent = ' ' + warnings.join(' • ') + ' Tjek kalibrering i SRMWin/PowerControl før test.';
    } else {
      el('calWarnBanner').style.display = 'none';
    }
  }

  async function readCalibrationRegisters(state) {
    // KUN PASSIV AFLÆSNING (Read-only): skriver aldrig til cyklens kalibreringsregistre
    var r05 = await sendCommand(state, buildFrame(0x05, 0x00, 0x00, 0x01, 0x00), 280, false);
    if (r05 && (r05[4] === 0x02 || r05[4] === 0x05)) {
      var v05 = u16LE(r05[5], r05[6]);
      if (v05 > 200 && v05 < 1500) {
        state.liveZo = v05;
        state.qc.liveZo = v05;
      }
    }
    var r01 = await sendCommand(state, buildFrame(0x01, 0x00, 0x00, 0x00, 0x00), 280, false);
    if (r01 && r01[4] === 0x01) {
      var v01 = u16LE(r01[5], r01[6]);
      if (v01 > 200 && v01 < 1500) {
        state.storedZo = v01;
        state.qc.storedZo = v01;
      }
    }
    var r2f = await sendCommand(state, buildFrame(0x2f, 0x08, 0x07, 0x00, 0x14), 250, false);
    if (r2f && r2f[4] === 0x2f) state.reg2f = u16LE(r2f[7], r2f[8]);
    var r31 = await sendCommand(state, buildFrame(0x31, 0x00, 0x02, 0xcd, 0x00), 250, false);
    if (r31 && r31[4] === 0x31) state.reg31 = u16LE(r31[7], r31[8]);
    updateCalibrationUI(state);
  }

  async function initErgometer(state) {
    await readCalibrationRegisters(state);
    await sendCommand(state, buildFrame(0x10, 0xff, 0x60, 0x26, 0x00), 280, false);
    await sendCommand(state, buildFrame(0x0f, 0x01, 0x00, 0x02, 0x00), 280, false);
    await sendCommand(state, buildFrame(0x0f, 0x00, 0x00, 0x02, 0x00), 280, false);
    state.brakeIsIdle = true;
    state.brakeLevel = 512;
    state._lastSentBrakeLevel = -1;
    state._lastSentBrakeActive = null;
    state._lastSentBrakeMs = 0;
    await sendBrakeSmart(state, 512, false, true);
  }

  async function pollErgometerLoop(state, onMetricCallback) {
    await initErgometer(state);
    var lastStatusPollMs = 0;

    while (keepReading && state.connected && !state.simulating) {
      if (state.pendingCalRecheck) {
        state.pendingCalRecheck = false;
        await readCalibrationRegisters(state);
      }
      var turbo = isTurboPollingMode(state);

      if (turbo) {
        var desiredTurboBrake = 0;
        var turboSubText = 'Fri (Kun inerti • Turbo)';

        if (state.mode === 'FREE') {
          desiredTurboBrake = Math.max(0, Math.min(4095, Math.round(Number(state.freeBrake) || 0)));
          turboSubText = desiredTurboBrake > 0
            ? ('Fri / Vej-modstand (' + desiredTurboBrake + ')')
            : 'Fri (Kun inerti • Turbo)';
        } else if (state.mode === 'PERF') {
          var fullTestBrake = Math.max(0, Math.min(4095, Math.round(Number(state.perfActiveBrake) || 0)));
          if (!state.perfActive) {
            desiredTurboBrake = fullTestBrake > 0 ? Math.min(fullTestBrake, 1150) : 0;
            turboSubText = desiredTurboBrake > 0 ? ('Indrulning (' + desiredTurboBrake + ' → ' + fullTestBrake + ')') : 'Fri (Kun inerti • Turbo)';
          } else if (state.perfPhase === 'REST_COOLDOWN') {
            desiredTurboBrake = fullTestBrake > 0 ? Math.min(fullTestBrake, 1050) : 0;
            turboSubText = 'Pause-rul (lette ben • ' + desiredTurboBrake + ')';
          } else if (state.perfPhase === 'ARMED' && state.perfEasyRollIn && fullTestBrake > 1150) {
            desiredTurboBrake = 1150;
            turboSubText = 'Indrulning (1150 → låser ' + fullTestBrake + ' ved antrit)';
          } else if (state.perfPhase === 'COUNTDOWN' && state.perfEasyRollIn && fullTestBrake > 1150 && ((state.perfCountdownEndMs || 0) - Date.now()) > 1200) {
            desiredTurboBrake = 1150;
            turboSubText = 'Nedtælling (låser ' + fullTestBrake + ' om 1s)';
          } else {
            desiredTurboBrake = fullTestBrake;
            var tName = state.currentTestType === 'WINGATE_30'
              ? 'Wingate-bremse'
              : (state.currentTestType === 'ALLOUT_5M' ? '5m All-Out bremse' : '6s Sprint-bremse');
            turboSubText = desiredTurboBrake > 0 ? (tName + ' (' + desiredTurboBrake + ')') : 'Fri (Kun inerti • Turbo)';
          }
        }

        var turboActive = desiredTurboBrake > 0;
        var turboLevelToSend = turboActive ? desiredTurboBrake : 0;
        var needTurboBrakeSync = Boolean(state.modeChanged) ||
          (turboLevelToSend !== state._lastSentBrakeLevel) ||
          (turboActive !== state._lastSentBrakeActive) ||
          (turboActive && (Date.now() - (state._lastSentBrakeMs || 0)) >= 1400);

        state.modeChanged = false;
        state.brakeLevel = turboLevelToSend;
        el('mBrakeSub').textContent = turboSubText;
        if (needTurboBrakeSync) {
          await sendBrakeSmart(state, turboLevelToSend, turboActive, true);
        }
      }

      var r13 = await sendCommand(state, buildFrame(0x13, 0x00, 0x00, 0x00, 0x01), turbo ? 140 : 240, turbo);
      if (r13 && r13[4] === 0x13) {
        state.raw13a = u16LE(r13[5], r13[6]);
        state.raw13b = u16LE(r13[7], r13[8]);
      }

      var r14 = await sendCommand(state, buildFrame(0x14, 0x00, 0x00, 0x00, 0x00), turbo ? 140 : 240, turbo);
      if (r14 && r14[4] === 0x14) {
        state.raw14a = u16LE(r14[5], r14[6]);
        state.raw14bWord = u16LE(r14[7], r14[8]);
        state.raw14b = 0;
      }

      var wattScale = Number(el('wattScale').value) || 1.0;
      var cadDiv = Number(el('cadDiv').value) || 32;
      var watts = state.raw13a * wattScale;
      var cad = state.raw14a > 0 ? (state.raw14a / cadDiv) : 0;
      if (state.raw13b > 2200 && cad >= 45 && (turbo || state.mode !== 'ERG')) {
        var liveRatio = Math.max(55, Math.min(185, state.raw13b / cad));
        state.flyPerCadRatio = state.flyPerCadRatio
          ? (state.flyPerCadRatio * 0.80 + liveRatio * 0.20)
          : liveRatio;
      }

      var forceBrakeSync = Boolean(state.modeChanged);
      if (!turbo) {
        state.modeChanged = false;
        if (Date.now() - lastStatusPollMs >= 850) {
          lastStatusPollMs = Date.now();
          await sendCommand(state, buildFrame(0x39, 0x00, 0x00, 0x00, 0x00), 170, false);
          await sendCommand(state, buildFrame(0x3c, 0xff, 0x60, 0x3d, 0x08), 170, false);
        }

        if (state.mode === 'ERG') {
          var nowMs = Date.now();
          var hasCrankPacket = (state.raw13a !== state.lastSeenRaw13a) || (state.raw14a !== state.lastSeenRaw14a);
          if (hasCrankPacket) {
            state.lastSeenRaw13a = state.raw13a;
            state.lastSeenRaw14a = state.raw14a;
            state.lastCrankPacketMs = nowMs;
          }

          // Friløbs-detektor: SRM fryser 0x13/0x14 i ~3 sek når rytteren stopper, mens svinghjulet falder
          var msSinceCrank = nowMs - (state.lastCrankPacketMs || nowMs);
          var flyDropping = (state.lastPollFly > 0) && ((state.raw13b - state.lastPollFly) < -80);
          if (state.raw13b !== state.lastPollFly) {
            state.isCoasting = (msSinceCrank > 1450) && flyDropping;
            state.lastPollFly = state.raw13b;
          }

          if (cad >= 22 && !state.isCoasting && (state.raw13a > 8 || !state.brakeIsIdle)) {
            // Lær automatisk det aktive Rohloff-gears udveksling (F / RPM), f.eks. ~90 i gear 9-10 og ~123 i gear 12!
            var curRatio = (state.raw13b > 2200 && cad >= 45) ? (state.raw13b / cad) : (state.flyPerCadRatio || 98.0);
            if (!state.flyPerCadRatio || state.brakeIsIdle) {
              state.flyPerCadRatio = Math.max(55, Math.min(185, curRatio));
            } else if (state.raw13b > 2200 && cad >= 50) {
              var ratioJump = Math.abs(curRatio - state.flyPerCadRatio) / state.flyPerCadRatio;
              // Hvis rytteren skifter Rohloff-gear midt i kørslen (>7% spring i F/RPM), frigiv kadence-anker straks
              if (ratioJump > 0.07) {
                state.flyPerCadRatio = curRatio;
                state.ergLockedBrake = 0;
                state.ergAnchorCad = 0;
                state.ergSteadyCount = 0;
                state._ergCadShiftTicks = 0;
              } else {
                state.flyPerCadRatio = state.flyPerCadRatio * 0.85 + curRatio * 0.15;
              }
            }

            var effFly = state.raw13b > 1500 ? state.raw13b : (cad * (state.flyPerCadRatio || 98.0));

            // Eksponentielt glattet svinghjulshastighed så naturligt pedaltråd (±1 RPM) ikke får bremsen til at vandre
            if (!state.smoothFly || state.brakeIsIdle) {
              state.smoothFly = effFly;
            } else {
              var flyJumpRatio = Math.abs(effFly - state.smoothFly) / Math.max(2000, state.smoothFly);
              var alphaFly = flyJumpRatio > 0.06 ? 0.50 : 0.18;
              state.smoothFly = state.smoothFly * (1 - alphaFly) + effFly * alphaFly;
            }

            // 1. 21-punkts tvær-gears hvirvelstrøms-model (dækker F = 6.650..12.400 på tværs af Rohloff-gear 9..14):
            //    W = 25.64 + 115.434 * (B / 2000)^1.503 * (F / 8000)^1.375
            //    Under spin-up (<68 RPM) bruges mindst 72 RPM * aktivt gear-forhold som gulv, så bremsen aldrig klodser i starten.
            var gearFloorFly = Math.max(6200, 72 * (state.flyPerCadRatio || 116.0));
            var spinupFloorFly = cad < 68 ? Math.max(state.smoothFly, gearFloorFly) : state.smoothFly;
            var fNormSmooth = Math.max(0.55, Math.min(2.15, spinupFloorFly / 8000));
            var netTargetW = Math.max(6, state.targetWatts - 25.64);
            var bFeedforward = 2000 * Math.pow(netTargetW / (115.434 * Math.pow(fNormSmooth, 1.375)), 1 / 1.503);

            // Lokal bremse-følsomhed (dB/dW ≈ 7..11 bremseenheder pr. Watt) gør indsvingning lige hurtig i både lave og høje gear
            var dBdW = Math.max(4.5, Math.min(14.0, bFeedforward / (1.503 * Math.max(25, netTargetW))));

            // Blødt kadence-loft under spin-up (op til 64 RPM) så svinghjulet kommer let i gang i alle gear
            var maxAllowedBrake = cad < 64
              ? Math.round(760 + Math.max(0, cad - 22) * 34)
              : 4095;

            if (state.brakeIsIdle) {
              state.ergITrim = 0;
              state.ergLockedBrake = 0;
              state.ergAnchorCad = 0;
              state.ergAnchorFly = 0;
              state.ergSteadyCount = 0;
              state.ergSpinupTicks = 0;
              state._ergCrankHist = [];
              state._ergCadShiftTicks = 0;
              state._ergShockTicks = 0;
              state._ergMicroTicks = 0;
              state.lastErgFly = effFly;
              state.lastErgCad = cad;
              state.lastErgUpdateMs = nowMs;
              var nominalStartFly = Math.max(7200, 84 * (state.flyPerCadRatio || 116.0));
              var bNominalStart = 2000 * Math.pow(netTargetW / (115.434 * Math.pow(nominalStartFly / 8000, 1.375)), 1 / 1.503);
              state.brakeLevel = Math.round(Math.max(350, Math.min(maxAllowedBrake, bNominalStart * 0.82)));
              state._ergTargetBrake = state.brakeLevel;
              state.brakeIsIdle = false;
            }

            // 2. Opdatér KUN ved ny reel ~1 Hz SRM-pedalmåling (med Anti-Windup & stødfri Kadence-Anker)
            if (hasCrankPacket && state.raw13a > 0) {
              state.ergSpinupTicks = (state.ergSpinupTicks || 0) + 1;
              var dtSec = Math.max(0.45, Math.min(3.0, (nowMs - (state.lastErgUpdateMs || nowMs)) / 1000));
              var dFlyPerSec = (effFly - (state.lastErgFly || effFly)) / dtSec;

              // Fuld inerti-kompensation (±75 W) så hurtig spin-up i højt Rohloff-gear (F > 10.000) ikke forveksles med for høj magnetbremse
              var fNormInst = Math.max(0.50, Math.min(2.15, effFly / 8000));
              var pAccelEst = Math.max(-75, Math.min(75, 28.0 * fNormInst * (dFlyPerSec / 100)));
              var steadyEquivWatts = watts - 0.72 * pAccelEst;

              if (!state._ergCrankHist) state._ergCrankHist = [];
              state._ergCrankHist.push({ w: steadyEquivWatts, rawW: watts, cad: cad, fly: effFly });
              if (state._ergCrankHist.length > 5) state._ergCrankHist.shift();

              var hist = state._ergCrankHist;
              var nWin = Math.min(4, hist.length);
              var sumW4 = 0, sumCad4 = 0, sumFly4 = 0;
              for (var hi = hist.length - nWin; hi < hist.length; hi++) {
                sumW4 += hist[hi].w;
                sumCad4 += hist[hi].cad;
                sumFly4 += hist[hi].fly;
              }
              var avgW4 = sumW4 / nWin;
              var avgCad4 = sumCad4 / nWin;
              var avgFly4 = sumFly4 / nWin;
              var cadSpan4 = nWin >= 3
                ? Math.abs(hist[hist.length - 1].cad - hist[hist.length - nWin].cad)
                : Math.abs(cad - (state.lastErgCad || cad));

              var errSteady = state.targetWatts - steadyEquivWatts;
              var errAvg4 = state.targetWatts - avgW4;
              var deadbandW = Math.max(4.0, state.targetWatts * 0.028); // ±2.8% (min ±4.0 W)

              if (state.ergLockedBrake > 0 && state.ergAnchorCad > 0) {
                var driftFromAnchorCad = Math.abs(cad - state.ergAnchorCad);
                var rawDevW = Math.abs(state.targetWatts - watts);
                var hugeShock = rawDevW > Math.max(48, state.targetWatts * 0.30);

                if (driftFromAnchorCad > 3.8) {
                  state._ergCadShiftTicks = (state._ergCadShiftTicks || 0) + 1;
                } else {
                  state._ergCadShiftTicks = 0;
                }

                // Kræv 2 på hinanden følgende pedalmålinger for rå watt-afvigelse (>16%), så ét enkelt ujævnt tråd ALDRIG river låsen op!
                if (rawDevW > Math.max(25, state.targetWatts * 0.16)) {
                  state._ergShockTicks = (state._ergShockTicks || 0) + 1;
                } else {
                  state._ergShockTicks = 0;
                }

                if (state._ergCadShiftTicks >= 2 || state._ergShockTicks >= 2 || hugeShock || Math.abs(errAvg4) > Math.max(10.5, deadbandW * 2.3)) {
                  // Stødfri (bumpless) oplåsning: synkronisér ergITrim til den aktuelle låste bremse, så bremsen ALDRIG dykker brat!
                  state.ergITrim = Math.max(-750, Math.min(700, Math.round(state.ergLockedBrake - bFeedforward)));
                  state.ergLockedBrake = 0;
                  state.ergAnchorCad = 0;
                  state.ergAnchorFly = 0;
                  state.ergSteadyCount = 0;
                  state._ergCadShiftTicks = 0;
                  state._ergShockTicks = 0;
                  state._ergMicroTicks = 0;
                } else if (hist.length >= 4 && Math.abs(errAvg4) > Math.max(2.2, state.targetWatts * 0.015)) {
                  // Præcis mikro-trim hver 2. pedalmåling trækker effekten helt ind på målwatt (kompenserer magnetisk hysterese & varme)
                  state._ergMicroTicks = (state._ergMicroTicks || 0) + 1;
                  if (state._ergMicroTicks >= 2) {
                    state._ergMicroTicks = 0;
                    var microStep = Math.max(-6, Math.min(6, Math.round(errAvg4 * dBdW * 0.22)));
                    if (microStep !== 0) {
                      state.ergLockedBrake = Math.max(250, Math.min(maxAllowedBrake, state.ergLockedBrake + microStep));
                      state.ergITrim = Math.max(-750, Math.min(700, Math.round(state.ergLockedBrake - bFeedforward)));
                    }
                  }
                } else {
                  state._ergMicroTicks = 0;
                }
              }

              if (!state.ergLockedBrake) {
                var readyToAnchor = (cad >= 62) && (nWin >= 3) && (Math.abs(errAvg4) <= deadbandW) &&
                  (Math.abs(errSteady) <= deadbandW * 1.75) && (cadSpan4 <= 2.4);

                if (readyToAnchor) {
                  state.ergSteadyCount = (state.ergSteadyCount || 0) + 1;
                  if (state.ergSteadyCount >= 2) {
                    state.ergLockedBrake = state.brakeLevel;
                    state.ergAnchorCad = Math.round(avgCad4 * 10) / 10;
                    state.ergAnchorFly = Math.round(avgFly4);
                    state.ergITrim = Math.max(-750, Math.min(700, Math.round(state.ergLockedBrake - bFeedforward)));
                    state._ergCadShiftTicks = 0;
                    state._ergShockTicks = 0;
                    state._ergMicroTicks = 0;
                  }
                } else {
                  state.ergSteadyCount = 0;
                  var ctrlErr = 0.62 * errAvg4 + 0.38 * errSteady;
                  // Striks Anti-Windup: opbyg ALDRIG positiv I-trim mens bremsen er loft-begrænset under spin-up eller allerede slewer maks opad
                  var unclampedDes = bFeedforward + (state.ergITrim || 0);
                  var upSaturated = (cad < 65) || (unclampedDes >= maxAllowedBrake - 5) || ((unclampedDes - state.brakeLevel) > 65);
                  if (ctrlErr < 0 || !upSaturated) {
                    var gainFrac = ctrlErr < -12 ? 0.36 : 0.28;
                    var kiStep = Math.max(-95, Math.min(68, ctrlErr * dBdW * gainFrac));
                    state.ergITrim = Math.max(-750, Math.min(700, (state.ergITrim || 0) + kiStep));
                    if (state.ergSpinupTicks <= 8 && cad < 68) {
                      state.ergITrim = Math.min(75, state.ergITrim);
                    }
                  }
                }
              }

              state.lastErgFly = effFly;
              state.lastErgCad = cad;
              state.lastErgUpdateMs = nowMs;
            }

            // 3. Fasthold foretrukken modstand ved Kadence-Anker, eller tilpas glidende ved skift
            if (state.ergLockedBrake > 0 && cad >= 60) {
              state.brakeLevel = Math.min(maxAllowedBrake, state.ergLockedBrake);
              el('mBrakeSub').textContent = 'Anker låst @ ' + Math.round(state.ergAnchorCad || cad) + ' RPM';
            } else if (hasCrankPacket || !state._ergTargetBrake) {
              var desiredBrake = Math.max(250, Math.min(maxAllowedBrake, bFeedforward + (state.ergITrim || 0)));
              state._ergTargetBrake = desiredBrake;
              var deltaB = desiredBrake - state.brakeLevel;
              var rawErrW = state.targetWatts - watts;

              var maxSlewUp = rawErrW > 25 ? 85 : 54;
              var maxSlewDown = rawErrW < -25 ? 140 : (rawErrW < -12 ? 88 : 52);
              var maxSlew = deltaB < 0 ? maxSlewDown : maxSlewUp;
              var glideFrac = Math.abs(rawErrW) > 15 ? 0.66 : 0.50;

              if (Math.abs(deltaB) > maxSlew) {
                state.brakeLevel = Math.round(state.brakeLevel + (deltaB > 0 ? maxSlew : -maxSlew));
              } else if (Math.abs(deltaB) >= 2) {
                state.brakeLevel = Math.round(state.brakeLevel + glideFrac * deltaB);
              }
              el('mBrakeSub').textContent = cad < 64 ? 'Blød opstart' : 'ERG tilpasser...';
            }
            await sendBrakeSmart(state, state.brakeLevel, true, forceBrakeSync);
          } else {
            state.brakeIsIdle = true;
            state.isCoasting = false;
            state.ergITrim = 0;
            state.ergLockedBrake = 0;
            state.ergAnchorCad = 0;
            state.ergAnchorFly = 0;
            state.ergSteadyCount = 0;
            state._ergCrankHist = [];
            state._ergCadShiftTicks = 0;
            state.brakeLevel = 512;
            el('mBrakeSub').textContent = 'Hvile (sluppet)';
            await sendBrakeSmart(state, 512, false, forceBrakeSync);
          }
        } else if (state.mode === 'MANUAL') {
          state.brakeIsIdle = false;
          state.brakeLevel = state.manualBrake;
          el('mBrakeSub').textContent = 'Fast manuel';
          await sendBrakeSmart(state, state.brakeLevel, true, forceBrakeSync);
        }
      } else if (Date.now() - lastStatusPollMs >= 1500) {
        lastStatusPollMs = Date.now();
        await sendCommand(state, buildFrame(0x39, 0x00, 0x00, 0x00, 0x00), 140, true);
      }

      onMetricCallback(watts, cad, state.raw14b, Boolean(r13 && r14));
      await sleep(turbo ? 2 : 45);
    }
  }

  async function connectSerial(state, setStatusFn, onMetricCallback) {
    showError('');
    if (!('serial' in navigator)) {
      showError('Web Serial API kræver Chrome eller Edge over HTTPS (f.eks. GitHub Pages) eller localhost.');
      return;
    }
    try {
      port = await navigator.serial.requestPort();
      var baudRate = Number(el('baudRate').value) || 19200;
      await port.open({ baudRate: baudRate });
      try { await port.setSignals({ dataTerminalReady: true, requestToSend: true }); } catch (e) {}

      writer = port.writable.getWriter();
      reader = port.readable.getReader();
      keepReading = true;
      state.qc.pollOk = 0;
      state.qc.pollFail = 0;
      state.brakeIsIdle = true;
      setStatusFn(true, 'COM3 • ' + baudRate);
      readLoop();
      pollErgometerLoop(state, onMetricCallback);
    } catch (err) {
      setStatusFn(false, 'Ikke forbundet');
      showError(err.message);
    }
  }

  async function disconnectSerial(state, setStatusFn) {
    keepReading = false;
    notifyRxData();
    if (state.simulating) {
      clearTimeout(state.simTimer);
      state.simulating = false;
    } else {
      try {
        if (reader) { await reader.cancel(); reader.releaseLock(); reader = null; }
        if (writer) { writer.releaseLock(); writer = null; }
        if (port) { await port.close(); port = null; }
      } catch (err) {
        showError(err.message);
      }
    }
    setStatusFn(false, 'Afbrudt');
  }

  function startSimulator(state, setStatusFn, onMetricCallback) {
    showError('');
    state.simulating = true;
    state.storedZo = 455;
    state.liveZo = 474;
    state.reg2f = 20532;
    state.reg31 = 2109;
    state.qc.storedZo = 455;
    state.qc.liveZo = 474;
    updateCalibrationUI(state);
    setStatusFn(true, 'Simulator');
    var t = 0;

    function runSimStep() {
      if (!state.simulating) return;
      var turbo = isTurboPollingMode(state);
      var dt = turbo ? 0.08 : 0.25;
      t += dt;

      var cad = 90 + Math.sin(t * 0.9) * 4;
      var w = 0;
      if (state.mode === 'ERG') {
        w = state.targetWatts + Math.sin(t * 1.4) * 5 + (Math.random() - 0.5) * 4;
        state.brakeLevel = Math.round((state.targetWatts + 11.5) / 0.0894);
      } else if (state.mode === 'MANUAL') {
        w = Math.max(0, state.manualBrake * 0.0894 - 11.5 + Math.sin(t) * 6);
        state.brakeLevel = state.manualBrake;
      } else if (state.mode === 'PERF') {
        var fullSimB = Math.max(0, Number(state.perfActiveBrake) || 2500);
        var simB = fullSimB;
        if (!state.perfActive || state.perfPhase === 'REST_COOLDOWN' || (state.perfPhase === 'ARMED' && state.perfEasyRollIn)) {
          simB = fullSimB > 0 ? Math.min(fullSimB, 1150) : 0;
        }
        state.brakeLevel = simB;
        if (state.perfActive && state.perfPhase === 'SPRINTING') {
          var sec = state.perfElapsedMs / 1000;
          if (state.currentTestType === 'WINGATE_30') {
            cad = Math.round(132 - sec * 1.35);
            var peakSim = 1020;
            w = sec < 2.1 ? (390 + (sec / 2.1) * (peakSim - 390)) : (peakSim * Math.exp(-0.0175 * (sec - 2.1))) + (Math.random() - 0.5) * 16;
          } else if (state.currentTestType === 'PEAK_6S') {
            cad = Math.round(126 + Math.sin(sec * 0.8) * 7);
            w = sec < 1.6 ? (480 + (sec / 1.6) * 670) : (1150 - (sec - 1.6) * 28) + (Math.random() - 0.5) * 18;
          } else {
            cad = 94 + Math.sin(sec * 0.3) * 3;
            var fSim5 = cad * 116;
            w = (25.64 + 115.434 * Math.pow(Math.max(200, simB) / 2000, 1.503) * Math.pow(fSim5 / 8000, 1.375)) + Math.sin(sec * 0.5) * 8;
          }
        } else if (state.perfActive && state.perfPhase === 'ARMED') {
          var waitS = (Date.now() - (state.perfArmedSinceMs || Date.now())) / 1000;
          if (waitS < 2.4) {
            cad = 75;
            w = 88 + Math.random() * 12;
          } else {
            cad = 110;
            w = 480 + Math.random() * 50;
          }
        } else {
          cad = 75;
          w = 85 + Math.random() * 12;
        }
      } else {
        // FREE / OPEN mode simulator (Gear 12 ~ F/Cad = 116)
        cad = 88 + Math.sin(t * 0.6) * 6;
        var freeB = Math.max(0, Number(state.freeBrake) || 0);
        state.brakeLevel = freeB;
        var simFlyFree = cad * 116;
        w = freeB > 0
          ? (25.64 + 115.434 * Math.pow(freeB / 2000, 1.503) * Math.pow(simFlyFree / 8000, 1.375) + (Math.random() - 0.5) * 6)
          : (28 + Math.random() * 10);
      }

      if (!state._simHr) state._simHr = 112;
      var targetHr = Math.min(192, 82 + Math.max(0, w) * 0.36);
      state._simHr = state._simHr + (targetHr - state._simHr) * (dt * 0.08);
      state.raw13a = Math.max(0, Math.round(w));
      state.raw13b = Math.round(cad * 116); state.flyPerCadRatio = 116;
      state.raw14a = Math.round(cad * 32);
      state.raw14b = Math.round(state._simHr);
      state.raw14bWord = state.raw14b * 32;
      onMetricCallback(Math.max(0, w), cad, state.raw14b, true);
      state.simTimer = setTimeout(runSimStep, turbo ? 75 : 250);
    }
    runSimStep();
  }

  window.SRM.protocol = {
    evaluateQC: evaluateQC,
    isTurboPollingMode: isTurboPollingMode,
    readCalibrationRegisters: readCalibrationRegisters,
    updateCalibrationUI: updateCalibrationUI,
    connectSerial: connectSerial,
    disconnectSerial: disconnectSerial,
    startSimulator: startSimulator
  };
})();
