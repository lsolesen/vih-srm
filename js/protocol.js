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

  async function readLoop() {
    try {
      while (keepReading && reader) {
        var res = await reader.read();
        if (res.done) break;
        if (res.value) {
          for (var i = 0; i < res.value.length; i++) rxBuffer.push(res.value[i]);
          if (rxBuffer.length > 128) rxBuffer = rxBuffer.slice(-64);
        }
      }
    } catch (err) {
      if (keepReading) showError(err.message);
    }
  }

  async function sendCommandOnce(frame, timeoutMs, pollSleepMs) {
    if (!writer) return { status: 'no_writer', pkt: null };
    rxBuffer = [];
    await writer.write(frame);
    var deadline = Date.now() + (timeoutMs || 220);
    var waitStep = pollSleepMs || 4;
    while (Date.now() < deadline) {
      if (rxBuffer.length >= 1 && rxBuffer[0] === 0x15) return { status: 'nak', pkt: null };
      for (var i = 0; i <= rxBuffer.length - 10; i++) {
        if (rxBuffer[i] === 0x06 && rxBuffer[i + 1] === 0x04 && rxBuffer[i + 2] === 0x20 && rxBuffer[i + 3] === 0x20) {
          var pkt = rxBuffer.slice(i, i + 10);
          if (validReplyChecksum(pkt)) return { status: 'ok', pkt: pkt };
        }
      }
      await sleep(waitStep);
    }
    return { status: 'timeout', pkt: null };
  }

  async function sendCommand(state, frame, timeoutMs, fastMode) {
    var waitStep = fastMode ? 2 : 5;
    var res = await sendCommandOnce(frame, timeoutMs, waitStep);
    if (res.status === 'nak') {
      await sleep(fastMode ? 6 : 14);
      res = await sendCommandOnce(frame, timeoutMs, waitStep);
    }
    if (res.pkt) state.qc.pollOk++;
    else state.qc.pollFail++;
    return res.pkt;
  }

  async function sendBrake(state, level, active) {
    var clamped = Math.max(0, Math.min(4095, Math.round(level)));
    var val = 0x8000 | clamped;
    await sendCommand(state, buildFrame(0x23, val & 0xFF, (val >> 8) & 0xFF, active ? 0x26 : 0x00, active ? 0x00 : 0x01), 200, false);
    await sendCommand(state, buildFrame(0x24, 0x00, 0x00, 0x00, 0x00), 200, false);
    await sendCommand(state, buildFrame(0x25, 0x00, 0x00, active ? 0xf0 : 0x00, 0x01), 200, false);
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
    if (r05) {
      state.liveZo = u16LE(r05[5], r05[6]);
      state.qc.liveZo = state.liveZo;
    }
    var r01 = await sendCommand(state, buildFrame(0x01, 0x00, 0x00, 0x00, 0x00), 280, false);
    if (r01) {
      state.storedZo = u16LE(r01[5], r01[6]);
      state.qc.storedZo = state.storedZo;
    }
    var r2f = await sendCommand(state, buildFrame(0x2f, 0x08, 0x07, 0x00, 0x14), 250, false);
    if (r2f) state.reg2f = u16LE(r2f[7], r2f[8]);
    var r31 = await sendCommand(state, buildFrame(0x31, 0x00, 0x02, 0xcd, 0x00), 250, false);
    if (r31) state.reg31 = u16LE(r31[7], r31[8]);
    updateCalibrationUI(state);
  }

  async function initErgometer(state) {
    await readCalibrationRegisters(state);
    await sendCommand(state, buildFrame(0x10, 0xff, 0x60, 0x26, 0x00), 280, false);
    await sendCommand(state, buildFrame(0x0f, 0x01, 0x00, 0x02, 0x00), 280, false);
    await sendCommand(state, buildFrame(0x0f, 0x00, 0x00, 0x02, 0x00), 280, false);
    state.brakeIsIdle = true;
    state.brakeLevel = 512;
    await sendBrake(state, 512, false);
  }

  async function pollErgometerLoop(state, onMetricCallback) {
    await initErgometer(state);
    var loopCounter = 0;

    while (keepReading && state.connected && !state.simulating) {
      loopCounter++;
      var turbo = isTurboPollingMode(state);

      if (turbo && state.modeChanged) {
        state.modeChanged = false;
        if (state.mode === 'PERF' && el('perfLoadMode').value === 'TORQUE') {
          var fixedB = Math.max(0, Math.min(4095, Number(el('perfBrakeVal').value) || 2600));
          state.brakeLevel = fixedB;
          el('mBrakeSub').textContent = 'Fast Wingate-bremse';
          await sendBrake(state, fixedB, true);
        } else {
          state.brakeLevel = 0;
          el('mBrakeSub').textContent = 'Slået fra (Turbo)';
          await sendBrake(state, 0, false);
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
        var hrWord = u16LE(r14[7], r14[8]);
        if (hrWord >= 35 && hrWord <= 240) state.raw14b = hrWord;
        else if (r14[7] >= 35 && r14[7] <= 240) state.raw14b = r14[7];
        else if (r14[8] >= 35 && r14[8] <= 240) state.raw14b = r14[8];
        else state.raw14b = hrWord;
      }

      var wattScale = Number(el('wattScale').value) || 1.0;
      var cadDiv = Number(el('cadDiv').value) || 32;
      var watts = state.raw13a * wattScale;
      var cad = state.raw14a > 0 ? (state.raw14a / cadDiv) : 0;

      if (!turbo) {
        if (loopCounter % 4 === 0) {
          await sendCommand(state, buildFrame(0x39, 0x00, 0x00, 0x00, 0x00), 180, false);
          await sendCommand(state, buildFrame(0x3c, 0xff, 0x60, 0x3d, 0x08), 180, false);
        }

        if (state.mode === 'ERG') {
          if (cad >= 20 && state.raw13a > 10) {
            if (state.brakeIsIdle) {
              state.brakeLevel = Math.max(250, Math.min(2600, Math.round(state.targetWatts * 10.5)));
              state.brakeIsIdle = false;
            }
            var maxAllowedBrake = cad < 55 ? Math.round(900 + (cad - 20) * 45) : 4095;
            var err = state.targetWatts - watts;
            var gain = Math.abs(err) > 25 ? 2.2 : 1.2;
            var step = Math.max(-140, Math.min(140, Math.round(err * gain)));

            state.brakeLevel = Math.max(150, Math.min(maxAllowedBrake, state.brakeLevel + step));
            el('mBrakeSub').textContent = cad < 55 ? 'Blød opstart' : 'ERG regulerer';
            await sendBrake(state, state.brakeLevel, true);
          } else {
            state.brakeIsIdle = true;
            state.brakeLevel = 512;
            el('mBrakeSub').textContent = 'Hvile (sluppet)';
            await sendBrake(state, 512, false);
          }
        } else if (state.mode === 'MANUAL') {
          state.brakeIsIdle = false;
          state.brakeLevel = state.manualBrake;
          el('mBrakeSub').textContent = 'Fast manuel';
          await sendBrake(state, state.brakeLevel, true);
        }
      } else if (loopCounter % 25 === 0) {
        await sendCommand(state, buildFrame(0x39, 0x00, 0x00, 0x00, 0x00), 150, true);
      }

      onMetricCallback(watts, cad, state.raw14b, Boolean(r13 && r14));
      await sleep(turbo ? 4 : 85);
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
        if (state.perfActive && state.perfLeadInLeft === 0) {
          var sec = state.perfElapsedMs / 1000;
          if (state.currentTestType === 'WINGATE_30') {
            cad = Math.round(138 - sec * 1.2);
            var peakSim = 980;
            w = sec < 2.2 ? (350 + (sec / 2.2) * (peakSim - 350)) : (peakSim * Math.exp(-0.016 * (sec - 2.2))) + (Math.random() - 0.5) * 18;
          } else if (state.currentTestType === 'PEAK_6S') {
            cad = Math.round(145 + Math.sin(sec) * 6);
            w = sec < 1.6 ? (450 + (sec / 1.6) * 680) : (1130 - (sec - 1.6) * 22) + (Math.random() - 0.5) * 20;
          } else {
            cad = 96 + Math.sin(sec * 0.3) * 3;
            w = 365 - sec * 0.08 + Math.sin(sec * 0.5) * 10;
          }
        } else {
          cad = 85;
          w = 110 + Math.random() * 15;
        }
        state.brakeLevel = el('perfLoadMode').value === 'TORQUE' ? Number(el('perfBrakeVal').value) : 0;
      } else {
        cad = 115 + Math.sin(t) * 10;
        w = 580 + Math.random() * 240;
        state.brakeLevel = 0;
      }

      state.raw13a = Math.max(0, Math.round(w));
      state.raw13b = Math.round(cad * 90);
      state.raw14a = Math.round(cad * 32);
      state.raw14b = 0;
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
