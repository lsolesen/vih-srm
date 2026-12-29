(function () {
  window.SRM = window.SRM || {};
  var el = window.SRM.utils.el;
  var sleep = window.SRM.utils.sleep;
  var showError = window.SRM.utils.showError;

  function getDomain() {
    return window.SRM.harness.domain;
  }

  function getGear12RefRatio() {
    var v = el('gear12Ratio') ? Number(el('gear12Ratio').value) : 132.25;
    return (v >= 60 && v <= 220) ? v : 132.25;
  }

  function ratioForRohloffGear(gearNum) {
    return getDomain().ratioForRohloffGear(gearNum, getGear12RefRatio());
  }

  function estimateRohloffGearFromRatio(ratio) {
    return getDomain().estimateRohloffGearFromRatio(ratio, getGear12RefRatio());
  }

  function predictWattsAtBrakeAndFly(brakeVal, flyVal) {
    return getDomain().predictWattsAtBrakeAndFly(brakeVal, flyVal);
  }

  function solveFeedforwardBrake(targetW, flyVal) {
    return getDomain().solveFeedforwardBrake(targetW, flyVal);
  }

  function computeLocalBrakeSensitivity(targetW, flyVal, bFeedforward) {
    return getDomain().computeLocalBrakeSensitivity(targetW, flyVal, bFeedforward);
  }

  function buildFrame(cmd, d0, d1, d2, d3) {
    return getDomain().buildSrmCommandFrame(cmd, d0, d1, d2, d3);
  }

  function u16LE(lo, hi) {
    return getDomain().u16LE(lo, hi);
  }

  function validReplyChecksum(pkt) {
    return getDomain().validReplyChecksum(pkt);
  }

  function evaluateQC(sample, stats) {
    return getDomain().evaluateSampleQC(sample, stats);
  }

  function isTurboPollingMode(state) {
    return state.mode === 'FREE' || state.mode === 'PERF';
  }

  var transport = null;
  function getTransport() {
    if (!transport) {
      transport = window.SRM.harness.hardware.createSrmSerialTransport({ onError: showError });
    }
    return transport;
  }

  function sendCommand(state, frame, timeoutMs, fastMode) {
    return getTransport().sendCommand(state, frame, timeoutMs, fastMode);
  }

  function sendBrakeSmart(state, level, active, force) {
    return getTransport().sendBrakeSmart(state, level, active, force);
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

            if (!state.smoothFly || state.brakeIsIdle) {
              state.smoothFly = effFly;
            } else {
              var flyJumpRatio = Math.abs(effFly - state.smoothFly) / Math.max(2000, state.smoothFly);
              var alphaFly = flyJumpRatio > 0.02 ? 0.85 : 0.40;
              state.smoothFly = state.smoothFly * (1 - alphaFly) + effFly * alphaFly;
            }

            var isInitialSpinup = (state.ergSpinupTicks || 0) < 12;
            var gearFloorFly = Math.max(6600, 78 * activeRatio);
            var evalFly = (isInitialSpinup && cad < 68) ? Math.max(state.smoothFly, gearFloorFly) : state.smoothFly;

            var bFeedforward = solveFeedforwardBrake(state.targetWatts, evalFly);
            var dBdW = computeLocalBrakeSensitivity(state.targetWatts, evalFly, bFeedforward);

            if (state.brakeIsIdle) {
              state.ergITrim = 0;
              state.ergSpinupTicks = 0;
              state._ergCrankHist = [];
              state._ergStandTicks = 0;
              state._ergStepGraceTicks = 0;
              state.lastErgFly = effFly;
              state.lastErgCad = cad;
              state.lastErgUpdateMs = nowMs;
              var bStart = solveFeedforwardBrake(state.targetWatts, Math.max(7000, 86 * activeRatio));
              state.brakeLevel = Math.round(Math.max(480, Math.min(4095, bStart * 0.92)));
              state._ergTargetBrake = state.brakeLevel;
              state.brakeIsIdle = false;
            }

            if (state._ergStepTransitionPending) {
              state._ergStepTransitionPending = false;
              state._ergCrankHist = [];
              state._ergStepGraceTicks = 2;
              var immediateB = Math.max(480, Math.min(4095, Math.round(bFeedforward + (state.ergITrim || 0))));
              var stepJump = immediateB - state.brakeLevel;
              state.brakeLevel = Math.round(state.brakeLevel + Math.max(-260, Math.min(260, stepJump * 0.80)));
              state._ergTargetBrake = immediateB;
            }

            if (hasCrankPacket && state.raw13a > 0) {
              state.ergSpinupTicks = (state.ergSpinupTicks || 0) + 1;
              var dtSec = Math.max(0.45, Math.min(3.0, (nowMs - (state.lastErgUpdateMs || nowMs)) / 1000));
              var dFlyPerSec = (effFly - (state.lastErgFly || effFly)) / dtSec;
              var dCadPerSec = (cad - (state.lastErgCad || cad)) / dtSec;

              // Inerti-kompensation: kun ved tydelig acceleration/deceleration, og dæmpet ved faldende kadence (0.35),
              // så langsomt faldende RPM ikke narrer regulatoren til at tro, at 150 W er 160 W
              var fNormInst = Math.max(0.50, Math.min(2.35, effFly / 8000));
              var pAccelEst = Math.abs(dFlyPerSec) > 95
                ? Math.max(-140, Math.min(140, 44.0 * fNormInst * (dFlyPerSec / 100)))
                : 0;
              var accelWeight = dFlyPerSec >= 0 ? 0.75 : 0.35;
              var steadyEquivWatts = watts - accelWeight * pAccelEst;

              // Kortvarig stående omjustering (> +30 W i maks 4 sek)
              var isStandingSurge = !isStepProtocol && ((state.ergSpinupTicks || 0) > 10) &&
                (watts > state.targetWatts + 30) && (Math.abs(dCadPerSec) <= 3.5);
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

              var hist = state._ergCrankHist;
              var avgW = steadyEquivWatts;
              if (hist.length > 0) {
                var sW = 0;
                for (var hi = 0; hi < hist.length; hi++) sW += hist[hi];
                avgW = sW / hist.length;
              }

              if ((state._ergStepGraceTicks || 0) > 0) {
                state._ergStepGraceTicks--;
              } else if ((state._ergStandTicks || 0) === 0) {
                var errAvg = state.targetWatts - avgW;
                var errInst = state.targetWatts - steadyEquivWatts;
                var ctrlErr = 0.65 * errAvg + 0.35 * errInst;
                var fastAccel = Math.abs(dFlyPerSec) > 260 || Math.abs(dCadPerSec) > 2.6;

                // Skarp ±1.5 W dødzone for symmetrisk centrering præcis på mål-watt
                if (Math.abs(errAvg) > 1.5) {
                  if (!fastAccel) {
                    var kiGain = isStepProtocol ? 0.30 : 0.25;
                    var kiStep = Math.max(-45, Math.min(45, ctrlErr * dBdW * kiGain));
                    if (!(kiStep > 0 && watts > state.targetWatts + 14)) {
                      state.ergITrim = Math.max(-450, Math.min(450, Math.round((state.ergITrim || 0) + kiStep)));
                    }
                  } else if (dFlyPerSec > 120 && watts > state.targetWatts + 15) {
                    // Ved hurtigt kadenceløft med tydeligt overshoot: tillad blid nedjustering straks
                    var fastDropStep = Math.max(-28, Math.round((state.targetWatts - watts) * dBdW * 0.14));
                    state.ergITrim = Math.max(-450, Math.min(450, Math.round((state.ergITrim || 0) + fastDropStep)));
                  }
                }
              }

              state.lastErgFly = effFly;
              state.lastErgCad = cad;
              state.lastErgUpdateMs = nowMs;
            }

            // Symmetrisk feedforward + PI-udførelse med ±5 stepmotor-hysterese
            var desiredBrake = Math.max(480, Math.min(4095, Math.round(bFeedforward + (state.ergITrim || 0))));
            state._ergTargetBrake = desiredBrake;
            var deltaB = desiredBrake - state.brakeLevel;
            var rapidDrop = (deltaB < -20) && (watts > state.targetWatts + 12);

            if (hasCrankPacket || rapidDrop || (state._ergStepGraceTicks || 0) > 0 || !state._lastSentBrakeLevel) {
              if (deltaB > 0 && watts > state.targetWatts + 12) {
                deltaB = 0;
              }
              if (Math.abs(deltaB) >= 5) {
                var maxUp = isStepProtocol ? 95 : 75;
                var maxDown = rapidDrop ? 220 : 140;
                var maxSlew = deltaB < 0 ? maxDown : maxUp;
                var frac = deltaB < -20 ? 0.78 : 0.65;
                var step = Math.abs(deltaB) > maxSlew
                  ? (deltaB > 0 ? maxSlew : -maxSlew)
                  : Math.round(deltaB * frac);
                state.brakeLevel = Math.max(480, Math.min(4095, state.brakeLevel + step));
              }
              el('mBrakeSub').textContent = (state._ergStandTicks || 0) > 0
                ? 'Stående pause'
                : (isStepProtocol ? 'Trappe ERG' : 'ERG aktiv');
            }
            await sendBrakeSmart(state, state.brakeLevel, true, forceBrakeSync);
          } else {
            state.brakeIsIdle = true;
            state.isCoasting = false;
            state.ergITrim = 0;
            state.ergSpinupTicks = 0;
            state._ergCrankHist = [];
            state._ergStandTicks = 0;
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
    try {
      await getTransport().connect(Number(el('baudRate').value) || 19200);
      setStatusFn(true, 'Forbundet (SRM)');
      await initErgometer(state);
      pollErgometerLoop(state, onMetricCallback);
    } catch (err) {
      if (err && err.name !== 'NotFoundError') showError(err.message);
      await disconnectSerial(state, setStatusFn);
    }
  }

  async function disconnectSerial(state, setStatusFn) {
    state.simulating = false;
    if (state.simTimer) {
      clearTimeout(state.simTimer);
      state.simTimer = null;
    }
    await getTransport().disconnect();
    setStatusFn(false, 'Afbrudt');
  }

  function startSimulator(state, setStatusFn, onMetricCallback) {
    showError('');
    window.SRM.harness.hardware.startSrmSimulator(state, {
      getGear12RefRatio: getGear12RefRatio,
      setStatus: setStatusFn,
      updateCalibrationUI: updateCalibrationUI,
      onMetric: onMetricCallback
    });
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
