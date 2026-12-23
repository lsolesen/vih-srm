(function () {
  window.SRM = window.SRM || {};
  var el = window.SRM.utils.el;
  var sleep = window.SRM.utils.sleep;
  var showError = window.SRM.utils.showError;

  var ROHLOFF_STEP = 1.136;

  function getGear12RefRatio() {
    var v = el('gear12Ratio') ? Number(el('gear12Ratio').value) : 132.25;
    return (v >= 60 && v <= 220) ? v : 132.25;
  }

  function ratioForRohloffGear(gearNum) {
    var g = Math.max(1, Math.min(14, Number(gearNum) || 12));
    return getGear12RefRatio() * Math.pow(ROHLOFF_STEP, g - 12);
  }

  function estimateRohloffGearFromRatio(ratio) {
    if (!ratio || ratio < 40) return null;
    var g12 = getGear12RefRatio();
    var g = 12 + Math.log(ratio / g12) / Math.log(ROHLOFF_STEP);
    return Math.max(1, Math.min(14, Math.round(g)));
  }

  // 25-punkts tvær-gears fysisk bremsemodel (Gear 9..14, F = 6.789..14.168, 72..350 W, RMSE = 4.4 W):
  // W(B, F) = 55.079 * (F / 8000)^1.039 + 99.569 * (max(0, B - 423.4) / 1750)^1.624 * (F / 8000)^1.223
  function predictWattsAtBrakeAndFly(brakeVal, flyVal) {
    var b = Math.max(0, Number(brakeVal) || 0);
    var fNorm = Math.max(0.35, Math.min(2.45, (Number(flyVal) || 9600) / 8000));
    var wMech = 55.079 * Math.pow(fNorm, 1.039);
    if (b <= 423.4) return wMech;
    var wMag = 99.569 * Math.pow((b - 423.4) / 1750, 1.624) * Math.pow(fNorm, 1.223);
    return wMech + wMag;
  }

  function solveFeedforwardBrake(targetW, flyVal) {
    var fNorm = Math.max(0.50, Math.min(2.35, (Number(flyVal) || 9600) / 8000));
    var wMech = 55.079 * Math.pow(fNorm, 1.039);
    var netMagW = Number(targetW) - wMech;
    if (netMagW <= 1.2) return 480;
    var rawB = 423.4 + 1750 * Math.pow(netMagW / (99.569 * Math.pow(fNorm, 1.223)), 1 / 1.624);
    return Math.max(480, Math.min(4095, rawB));
  }

  function computeLocalBrakeSensitivity(targetW, flyVal, bFeedforward) {
    var fNorm = Math.max(0.50, Math.min(2.35, (Number(flyVal) || 9600) / 8000));
    var wMech = 55.079 * Math.pow(fNorm, 1.039);
    var netMagW = Math.max(18, Number(targetW) - wMech);
    var bEff = Math.max(140, (Number(bFeedforward) || 1200) - 423.4);
    return Math.max(4.5, Math.min(16.0, bEff / (1.624 * netMagW)));
  }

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
    var recElapsedS = Number(sample.elapsed_s) || 0;
    var stepElapsedNum = (sample.step_elapsed_s !== '' && sample.step_elapsed_s !== undefined && sample.step_elapsed_s !== null)
      ? Number(sample.step_elapsed_s)
      : 999;
    var inStartupOrStepGrace = (recElapsedS >= 0 && recElapsedS < 20) || (stepElapsedNum >= 0 && stepElapsedNum < 12);
    if (sample.mode === 'ERG' && !inStartupOrStepGrace && sample.cadence_est >= 58 && sample.target_watts > 0) {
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
    var r01 = await sendCommand(state, buildFrame(0x01, 0x00, 0x00, 0x00, 0x00), 280, false);
    if (r01 && r01[4] === 0x01) {
      var v01 = u16LE(r01[5], r01[6]);
      if (v01 > 200 && v01 < 1500) {
        state.storedZo = v01;
        state.qc.storedZo = v01;
      }
    }
    var r05 = await sendCommand(state, buildFrame(0x05, 0x00, 0x00, 0x01, 0x00), 280, false);
    if (r05 && (r05[4] === 0x02 || r05[4] === 0x05)) {
      var v05 = u16LE(r05[5], r05[6]);
      var refZo = state.storedZo || 455;
      // Hvis 0x05 ligger >160 Hz over gemt Zero-Offset ved forbindelse, hviler der fod/vægt på pedalen (ikke ubelastet nul-punkt)
      if (v05 > 200 && v05 < 1500 && Math.abs(v05 - refZo) <= 160) {
        state.liveZo = v05;
        state.qc.liveZo = v05;
      } else if (v05 > 200) {
        state.liveZo = 0;
        state.qc.liveZo = 0;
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
          } else if (state.perfPhase === 'POST_TAIL') {
            desiredTurboBrake = fullTestBrake > 0 ? Math.min(fullTestBrake, 1050) : 0;
            turboSubText = 'Efter-buffer (fanger 1 Hz slutpakke)';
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
      // Kontinuerlig Rohloff gear-detektion (F/RPM) i ALLE tilstande (ERG, Manuel, Fri og Sprint)
      var nowPollMs = Date.now();
      var hasNewCrankSample = (state.raw13a !== state.lastSeenRaw13a) || (state.raw14a !== state.lastSeenRaw14a);
      if (hasNewCrankSample) {
        state.lastSeenRaw13a = state.raw13a;
        state.lastSeenRaw14a = state.raw14a;
        state.lastCrankPacketMs = nowPollMs;
      }
      var msSinceLastCrank = nowPollMs - (state.lastCrankPacketMs || nowPollMs);
      var flyDroppingNow = (state.lastPollFly > 0) && ((state.raw13b - state.lastPollFly) < -80);
      if (state.raw13b !== state.lastPollFly) {
        state.isCoasting = (msSinceLastCrank > 1450) && flyDroppingNow;
        state.lastPollFly = state.raw13b;
      }

      if (!state.isCoasting && state.raw13b > 2400 && cad >= 45) {
        var measuredRatio = Math.max(55, Math.min(190, state.raw13b / cad));
        if (!state.flyPerCadRatio || (state.mode === 'ERG' && state.brakeIsIdle)) {
          state.flyPerCadRatio = measuredRatio;
        } else {
          var relJump = Math.abs(measuredRatio - state.flyPerCadRatio) / state.flyPerCadRatio;
          if (relJump > 0.068 && cad >= 50) {
            state.flyPerCadRatio = measuredRatio;
            if (state.mode === 'ERG' && state.ergLockedBrake > 0) {
              var ffAfterShift = solveFeedforwardBrake(state.targetWatts, state.raw13b);
              state.ergITrim = Math.max(-650, Math.min(650, Math.round((state.ergITrim || 0) * 0.5)));
              state.ergLockedBrake = 0;
              state.ergAnchorCad = 0;
              state.ergAnchorFly = 0;
              state.ergSteadyCount = 0;
              state._ergCadShiftTicks = 0;
              state._ergTargetBrake = ffAfterShift + state.ergITrim;
            }
          } else {
            var ratioAlpha = turbo ? 0.22 : 0.16;
            state.flyPerCadRatio = state.flyPerCadRatio * (1 - ratioAlpha) + measuredRatio * ratioAlpha;
          }
        }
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
          var nowMs = nowPollMs;
          var hasCrankPacket = hasNewCrankSample;
          var isStepProtocol = Boolean(state.stepActive || state.workoutActive);

          if (cad >= 22 && !state.isCoasting && (state.raw13a > 8 || !state.brakeIsIdle)) {
            var activeRatio = state.flyPerCadRatio || getGear12RefRatio();
            var effFly = state.raw13b > 1500 ? state.raw13b : (cad * activeRatio);

            // Responsiv svinghjuls-tracking: følg straks med op/ned når rytteren ændrer kadence (>2.2%), men glat små ±0.5 RPM udsving i steady-state
            if (!state.smoothFly || state.brakeIsIdle) {
              state.smoothFly = effFly;
            } else {
              var flyJumpRatio = Math.abs(effFly - state.smoothFly) / Math.max(2000, state.smoothFly);
              var alphaFly = flyJumpRatio > 0.022 ? 0.88 : 0.35;
              state.smoothFly = state.smoothFly * (1 - alphaFly) + effFly * alphaFly;
            }

            // Spin-up beskyttelse dækker hele opstartsfasen (op til 22 krankpakker eller <80 RPM),
            // og regner aldrig feedforward langsommere end 84 RPM * gear under opstart, så bremsen ALDRIG klodser på 2200+ ved 65 RPM!
            var isInitialSpinup = (state.ergSpinupTicks || 0) < 22;
            var gearFloorFly = Math.max(6800, 84 * activeRatio);
            var liveAccelFly = effFly > state.smoothFly + 60 ? effFly : state.smoothFly;
            var evalFly = (isInitialSpinup && cad < 82) ? Math.max(liveAccelFly, gearFloorFly) : liveAccelFly;

            var bFeedforward = solveFeedforwardBrake(state.targetWatts, evalFly);
            var dBdW = computeLocalBrakeSensitivity(state.targetWatts, evalFly, bFeedforward);

            // Under de første sekunders opstart (<76 RPM) begrænses maks-bremsen til max 108% af normal 86-RPM bremse
            var bRef86 = solveFeedforwardBrake(state.targetWatts, Math.max(7000, 86 * activeRatio));
            var maxAllowedBrake = (isInitialSpinup && cad < 76)
              ? Math.round(Math.min(4095, Math.max(900, bRef86 * 1.06)))
              : 4095;

            if (state.brakeIsIdle) {
              state.ergITrim = 0;
              state._ergLearnedTrim = 0;
              state._ergHasLearnedTrim = false;
              state.ergLockedBrake = 0;
              state.ergAnchorCad = 0;
              state.ergAnchorFly = 0;
              state.ergSteadyCount = 0;
              state.ergSpinupTicks = 0;
              state._ergCrankHist = [];
              state._ergCadShiftTicks = 0;
              state._ergShockTicks = 0;
              state._ergShockSign = 0;
              state._ergStandTicks = 0;
              state._ergStandRecoveryTicks = 0;
              state._ergStepGraceTicks = 0;
              state._ergMicroTicks = 0;
              state.lastErgFly = effFly;
              state.lastErgCad = cad;
              state.lastErgUpdateMs = nowMs;
              state.brakeLevel = Math.round(Math.max(480, Math.min(maxAllowedBrake, bRef86 * 0.90)));
              state._ergTargetBrake = state.brakeLevel;
              state.brakeIsIdle = false;
            }

            if (state._ergStepTransitionPending) {
              state._ergStepTransitionPending = false;
              state._ergCrankHist = [];
              state.ergLockedBrake = 0;
              state.ergAnchorCad = 0;
              state.ergAnchorFly = 0;
              state.ergSteadyCount = 0;
              state._ergCadShiftTicks = 0;
              state._ergShockTicks = 0;
              state._ergStepGraceTicks = 3;
              var immediateTargetB = Math.max(480, Math.min(maxAllowedBrake, Math.round(bFeedforward + (state.ergITrim || 0))));
              state._ergTargetBrake = immediateTargetB;
              var stepJumpB = immediateTargetB - state.brakeLevel;
              state.brakeLevel = Math.round(state.brakeLevel + Math.max(-280, Math.min(260, stepJumpB * 0.76)));
            }

            if (hasCrankPacket && state.raw13a > 0) {
              state.ergSpinupTicks = (state.ergSpinupTicks || 0) + 1;
              var dtSec = Math.max(0.45, Math.min(3.0, (nowMs - (state.lastErgUpdateMs || nowMs)) / 1000));
              var dFlyPerSec = (effFly - (state.lastErgFly || effFly)) / dtSec;
              var dCadPerSec = (cad - (state.lastErgCad || cad)) / dtSec;

              var fNormInst = Math.max(0.50, Math.min(2.35, effFly / 8000));
              var pAccelEst = Math.max(-165, Math.min(165, 50.0 * fNormInst * (dFlyPerSec / 100)));
              var steadyEquivWatts = watts - 0.88 * pAccelEst;

              // Brugervalgt ERG Ro-bånd i % (f.eks. ±5% i Fri ERG = ±8.5 W ved 170 W; fast ±2.5% i Trappe/Workout)
              var userBandPct = isStepProtocol ? 2.5 : Math.max(2.0, Math.min(12.0, Number(state.ergDeadbandPct) || 5.0));
              var deadbandW = Math.max(isStepProtocol ? 3.5 : 5.0, state.targetWatts * (userBandPct / 100));

              // Detektér kortvarig stående omjustering / kraft-surge i Fri ERG (så et 3-6 sek stående tråd IKKE forpester historik eller tømmer ergITrim!)
              var isStandingSurgeSample = !isStepProtocol &&
                ((state.ergSpinupTicks || 0) > 14) &&
                (watts > state.targetWatts + Math.max(18, deadbandW * 1.9)) &&
                (Math.abs(dCadPerSec) <= 3.2);

              if (isStandingSurgeSample && (state._ergStandTicks || 0) < 7) {
                state._ergStandTicks = (state._ergStandTicks || 0) + 1;
                state._ergStandRecoveryTicks = 3; // Ignorér også de 1-2 sekunders overgang lige når man sætter sig ned igen
              } else {
                if ((state._ergStandTicks || 0) > 0) {
                  state._ergStandTicks = 0;
                }
                if ((state._ergStandRecoveryTicks || 0) > 0) {
                  state._ergStandRecoveryTicks--;
                }
              }

              var freezeForStanding = !isStepProtocol && (((state._ergStandTicks || 0) > 0 && (state._ergStandTicks || 0) <= 6) || ((state._ergStandRecoveryTicks || 0) > 0));

              if (!state._ergCrankHist) state._ergCrankHist = [];
              // Skub KUN normale siddende målinger ind i 4-sekunders vinduet, så stående spikes aldrig udløser forsinket bremse-dyk 4 sek senere!
              if (!freezeForStanding) {
                state._ergCrankHist.push({ w: steadyEquivWatts, rawW: watts, cad: cad, fly: effFly });
                if (state._ergCrankHist.length > 5) state._ergCrankHist.shift();
              }

              var hist = state._ergCrankHist;
              var nWin = Math.min(4, hist.length);
              var avgW4 = steadyEquivWatts, avgCad4 = cad, avgFly4 = effFly, cadSpan4 = 0;
              if (nWin >= 1) {
                var sumW4 = 0, sumCad4 = 0, sumFly4 = 0;
                for (var hi = hist.length - nWin; hi < hist.length; hi++) {
                  sumW4 += hist[hi].w;
                  sumCad4 += hist[hi].cad;
                  sumFly4 += hist[hi].fly;
                }
                avgW4 = sumW4 / nWin;
                avgCad4 = sumCad4 / nWin;
                avgFly4 = sumFly4 / nWin;
                cadSpan4 = nWin >= 3
                  ? Math.abs(hist[hist.length - 1].cad - hist[hist.length - nWin].cad)
                  : Math.abs(cad - (state.lastErgCad || cad));
              }

              var errSteady = state.targetWatts - steadyEquivWatts;
              var errAvg4 = state.targetWatts - avgW4;
              var fastFlyTransient = Math.abs(dFlyPerSec) > 190 || Math.abs(dCadPerSec) > 1.7;

              // Hvis låst i Ro-båndet (Anker aktivt):
              if (state.ergLockedBrake > 0 && state.ergAnchorCad > 0) {
                // Husk det velfungerende steady-state trim, så vi altid kan vende direkte tilbage hertil uden minut-lang genindlæring
                state._ergLearnedTrim = Math.max(-450, Math.min(450, Math.round(state.ergLockedBrake - bFeedforward)));
                state._ergHasLearnedTrim = true;

                var driftFromAnchorCad = Math.abs(cad - state.ergAnchorCad);
                var cadUnlockThresh = isStepProtocol ? 2.8 : 3.2;
                if (driftFromAnchorCad > cadUnlockThresh) {
                  state._ergCadShiftTicks = (state._ergCadShiftTicks || 0) + 1;
                } else {
                  state._ergCadShiftTicks = 0;
                }

                // Tjek om 4s-gennemsnittet er gledet uden for Ro-båndet (i Fri ERG arbejdes der SLET IKKE inden for deadbandW!)
                var outOfDeadband = !freezeForStanding && (nWin >= 3) && (Math.abs(errAvg4) > deadbandW * 1.15);
                if (outOfDeadband) {
                  state._ergShockTicks = (state._ergShockTicks || 0) + 1;
                } else {
                  state._ergShockTicks = 0;
                }

                if (state._ergCadShiftTicks >= 2) {
                  // Rytteren ændrede kadence bevidst (>3.2 RPM): følg straks med via 2D-fysikmodellen med BEVARET lært trim!
                  state.ergITrim = state._ergLearnedTrim;
                  state.ergLockedBrake = 0;
                  state.ergAnchorCad = 0;
                  state.ergAnchorFly = 0;
                  state.ergSteadyCount = 0;
                  state._ergCadShiftTicks = 0;
                  state._ergShockTicks = 0;
                } else if (state._ergShockTicks >= 3) {
                  // Reel langsom drift uden for Ro-båndet i >=3 sek (f.eks. varm magnetbremse): lav én blid korrektion uden at rive låsen helt op
                  var gentleStep = Math.max(-10, Math.min(10, Math.round(errAvg4 * dBdW * 0.25)));
                  if (gentleStep !== 0) {
                    state.ergLockedBrake = Math.max(480, Math.min(maxAllowedBrake, state.ergLockedBrake + gentleStep));
                    state.ergITrim = Math.max(-450, Math.min(450, Math.round(state.ergLockedBrake - bFeedforward)));
                    state._ergLearnedTrim = state.ergITrim;
                  }
                  state._ergShockTicks = 1;
                } else if (isStepProtocol && !freezeForStanding && nWin >= 4 && Math.abs(errAvg4) > Math.max(2.5, state.targetWatts * 0.016)) {
                  // KUN i stram Trappetest/Protokol fin-trimmes der inden for båndet; i Fri ERG holdes bremsen 100% i ro i hele Ro-båndet!
                  state._ergMicroTicks = (state._ergMicroTicks || 0) + 1;
                  if (state._ergMicroTicks >= 2) {
                    state._ergMicroTicks = 0;
                    var microStep = Math.max(-6, Math.min(6, Math.round(errAvg4 * dBdW * 0.24)));
                    if (microStep !== 0) {
                      state.ergLockedBrake = Math.max(480, Math.min(maxAllowedBrake, state.ergLockedBrake + microStep));
                      state.ergITrim = Math.max(-450, Math.min(450, Math.round(state.ergLockedBrake - bFeedforward)));
                    }
                  }
                } else {
                  state._ergMicroTicks = 0;
                }
              }

              // Hvis IKKE låst endnu (opstart, nyt mål eller midt i et kadenceskift):
              if (!state.ergLockedBrake) {
                if ((state._ergStepGraceTicks || 0) > 0) {
                  state._ergStepGraceTicks--;
                } else if (!freezeForStanding) {
                  // Lås så snart vi rammer Ro-båndet ved stabil kadence
                  var readyToAnchor = !fastFlyTransient && (cad >= 62) && (nWin >= 2) &&
                    (Math.abs(errAvg4) <= deadbandW * 1.05) &&
                    (Math.abs(errSteady) <= deadbandW * 1.45) &&
                    (cadSpan4 <= 2.5);

                  if (readyToAnchor) {
                    state.ergSteadyCount = (state.ergSteadyCount || 0) + 1;
                    var neededSteady = state._ergHasLearnedTrim ? 1 : 2;
                    if (state.ergSteadyCount >= neededSteady) {
                      state.ergLockedBrake = Math.max(480, state.brakeLevel);
                      state.ergAnchorCad = Math.round(avgCad4 * 10) / 10;
                      state.ergAnchorFly = Math.round(avgFly4);
                      state.ergITrim = Math.max(-450, Math.min(450, Math.round(state.ergLockedBrake - bFeedforward)));
                      state._ergLearnedTrim = state.ergITrim;
                      state._ergHasLearnedTrim = true;
                      state._ergCadShiftTicks = 0;
                      state._ergShockTicks = 0;
                    }
                  } else {
                    state.ergSteadyCount = 0;
                    var ctrlErr = isStepProtocol ? (0.55 * errAvg4 + 0.45 * errSteady) : (0.70 * errAvg4 + 0.30 * errSteady);

                    // Opdatér ALDRIG I-trim inden for selve Ro-båndet i Fri ERG, og opdatér ALDRIG under kadence-acceleration/deceleration!
                    var insideFreeDeadband = !isStepProtocol && (Math.abs(ctrlErr) <= deadbandW);
                    var unclampedDes = bFeedforward + (state.ergITrim || 0);
                    var upSaturated = (isInitialSpinup && cad < 76) || (unclampedDes >= maxAllowedBrake - 5) || ((unclampedDes - state.brakeLevel) > 75);
                    var downSaturated = (unclampedDes <= 485) || ((state.brakeLevel - unclampedDes) > 95);

                    if (!fastFlyTransient && !insideFreeDeadband) {
                      var allowPositive = (ctrlErr > 0) && !upSaturated && !(dFlyPerSec < -100);
                      var allowNegative = (ctrlErr < 0) && !downSaturated && !(dFlyPerSec > 100);
                      if (allowPositive || allowNegative) {
                        var gainFrac = isStepProtocol ? 0.28 : 0.18;
                        var kiStep = Math.max(-38, Math.min(38, ctrlErr * dBdW * gainFrac));
                        var nextTrim = (state.ergITrim || 0) + kiStep;
                        // Hvis vi allerede kender cyklens steady-state trim i denne session, tillad maks ±90 afvigelse fra det lærte leje (stopper dybe -115 dyk!)
                        if (state._ergHasLearnedTrim && !isStepProtocol) {
                          var lRef = state._ergLearnedTrim || 0;
                          nextTrim = Math.max(lRef - 85, Math.min(lRef + 85, nextTrim));
                        }
                        if (isInitialSpinup) {
                          nextTrim = Math.max(-75, Math.min(60, nextTrim));
                        }
                        state.ergITrim = Math.max(-450, Math.min(450, Math.round(nextTrim)));
                      }
                    }
                  }
                }
              }

              state.lastErgFly = effFly;
              state.lastErgCad = cad;
              state.lastErgUpdateMs = nowMs;
            }

            // Hurtig feedforward-udførelse på ALLE polls når svinghjulet accelererer hurtigt, så bremsen sænkes ØJEBLIKKELIGT når rytteren øger kadencen!
            if (state.ergLockedBrake > 0 && cad >= 58) {
              state.brakeLevel = Math.max(480, Math.min(maxAllowedBrake, state.ergLockedBrake));
              el('mBrakeSub').textContent = (isStepProtocol ? 'Trin låst @ ' : 'Ro-bånd låst @ ') + Math.round(state.ergAnchorCad || cad) + ' RPM';
            } else {
              var desiredBrake = Math.max(480, Math.min(maxAllowedBrake, bFeedforward + (state.ergITrim || 0)));
              state._ergTargetBrake = desiredBrake;
              var deltaB = desiredBrake - state.brakeLevel;
              var inStepGlide = (state._ergStepGraceTicks || 0) > 0;
              var rapidSpinUpDrop = (deltaB < -25) && (effFly > (state.lastErgFly || effFly) + 45);

              if (hasCrankPacket || rapidSpinUpDrop || inStepGlide || !state._lastSentBrakeLevel) {
                var maxSlewUp = inStepGlide ? 190 : (isStepProtocol ? 88 : 56);
                // Tillad hurtig bremse-lettelse (op til -240 pr. skridt) når kadencen øges, så rytteren aldrig rammer en mur af gammel bremse!
                var maxSlewDown = rapidSpinUpDrop ? 240 : (inStepGlide ? 190 : 185);
                var maxSlew = deltaB < 0 ? maxSlewDown : maxSlewUp;
                var glideFrac = (deltaB < -20) ? 0.85 : (inStepGlide ? 0.75 : (isStepProtocol ? 0.60 : 0.50));

                if (Math.abs(deltaB) > maxSlew) {
                  state.brakeLevel = Math.round(state.brakeLevel + (deltaB > 0 ? maxSlew : -maxSlew));
                } else if (Math.abs(deltaB) >= 2) {
                  state.brakeLevel = Math.round(state.brakeLevel + glideFrac * deltaB);
                }
                state.brakeLevel = Math.max(480, Math.min(maxAllowedBrake, state.brakeLevel));
                el('mBrakeSub').textContent = (isInitialSpinup && cad < 76)
                  ? 'Blød spin-up'
                  : (inStepGlide ? 'Trin-skift (2s FF)' : (isStepProtocol ? 'Trappe ERG...' : 'ERG tilpasser kadence...'));
              }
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
            state.ergSpinupTicks = 0;
            state._ergCrankHist = [];
            state._ergCadShiftTicks = 0;
            state._ergStepGraceTicks = 0;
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
      var simRatio = getGear12RefRatio();
      if (state.mode === 'ERG') {
        w = state.targetWatts + Math.sin(t * 1.4) * 4 + (Math.random() - 0.5) * 3;
        state.brakeLevel = Math.round(solveFeedforwardBrake(state.targetWatts, cad * simRatio));
      } else if (state.mode === 'MANUAL') {
        w = Math.max(0, predictWattsAtBrakeAndFly(state.manualBrake, cad * simRatio) + Math.sin(t) * 4);
        state.brakeLevel = state.manualBrake;
      } else if (state.mode === 'PERF') {
        var fullSimB = Math.max(0, Number(state.perfActiveBrake) || 2500);
        var simB = fullSimB;
        if (!state.perfActive || state.perfPhase === 'POST_TAIL' || state.perfPhase === 'REST_COOLDOWN' || (state.perfPhase === 'ARMED' && state.perfEasyRollIn)) {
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
            w = predictWattsAtBrakeAndFly(simB, cad * simRatio) + Math.sin(sec * 0.5) * 8;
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
        w = freeB > 0 ? (predictWattsAtBrakeAndFly(freeB, cad * simRatio) + (Math.random() - 0.5) * 6) : (32 + Math.random() * 8);
      }

      if (!state._simHr) state._simHr = 112;
      var targetHr = Math.min(192, 82 + Math.max(0, w) * 0.36);
      state._simHr = state._simHr + (targetHr - state._simHr) * (dt * 0.08);
      state.raw13a = Math.max(0, Math.round(w));
      state.raw13b = Math.round(cad * simRatio); state.flyPerCadRatio = simRatio;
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
    getGear12RefRatio: getGear12RefRatio,
    ratioForRohloffGear: ratioForRohloffGear,
    estimateRohloffGearFromRatio: estimateRohloffGearFromRatio,
    predictWattsAtBrakeAndFly: predictWattsAtBrakeAndFly,
    solveFeedforwardBrake: solveFeedforwardBrake,
    readCalibrationRegisters: readCalibrationRegisters,
    updateCalibrationUI: updateCalibrationUI,
    connectSerial: connectSerial,
    disconnectSerial: disconnectSerial,
    startSimulator: startSimulator
  };
})();
