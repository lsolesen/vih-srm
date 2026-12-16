(function () {
  window.SRM = window.SRM || {};
  var el = window.SRM.utils.el;
  var formatTime = window.SRM.utils.formatTime;
  var escapeHtml = window.SRM.utils.escapeHtml;
  var playBeep = window.SRM.audio.playBeep;

  var state = {
    connected: false,
    simulating: false,
    mode: 'ERG',
    modeChanged: false,
    brakeIsIdle: true,
    targetWatts: 120,
    brakeLevel: 512,
    manualBrake: 1500,
    raw13a: 0,
    raw13b: 0,
    raw14a: 0,
    raw14b: 0,
    storedZo: 0,
    liveZo: 0,
    reg2f: 0,
    reg31: 0,
    calWarnDismissed: false,
    wattsRaw: 0,
    wattsDisplay: 0,
    rollingBuffer: [],
    cadence: 0,
    hrBpm: 0,
    peakWatts: 0,
    best5sLive: 0,
    sampleHz: 0,
    hzTimestamps: [],

    recording: false,
    recStartTime: 0,
    lastDraftSaveMs: 0,
    currentTestName: '',
    currentTestType: 'GENERAL',
    samples: [],
    markers: [],
    graphData: [],

    stepActive: false,
    stepPreview: false,
    stepTotalElapsedS: 0,
    stepStage: 0,
    stepSecElapsedInStage: 0,
    lowCadenceSec: 0,
    stepTimer: null,

    perfActive: false,
    perfLeadInLeft: 0,
    perfDurationS: 0,
    perfElapsedMs: 0,
    perfStartMs: 0,
    perfTimer: null,

    sprintActive: false,
    sprintLeftS: 0,
    sprintTotalS: 15,
    sprintTimer: null,

    simTimer: null,
    qc: { pollOk: 0, pollFail: 0, recWarnings: 0, recFlags: {}, storedZo: 0, liveZo: 0 }
  };

  var activeDetailTest = null;
  var deferredInstallPrompt = null;
  var canvas = el('chart');
  var stepCanvas = el('stepCanvas');

  function setStatus(connected, text) {
    state.connected = connected;
    el('connIdleGroup').style.display = connected ? 'none' : 'inline-flex';
    el('connActiveGroup').style.display = connected ? 'inline-flex' : 'none';
    el('statusDot').className = 'status-dot' + (connected ? ' on' : '');
    el('statusText').textContent = text;
    if (!connected) el('hzBadge').style.display = 'none';
  }

  function refreshTimeCard() {
    var recElapsed = state.recording ? Math.floor((Date.now() - state.recStartTime) / 1000) : 0;

    if (state.perfActive) {
      if (state.perfLeadInLeft > 0) {
        el('mTimeLabel').textContent = 'Gør klar!';
        el('mTime').textContent = '00:0' + state.perfLeadInLeft;
        el('mTimeSub').textContent = 'ACCELERÉR NU!';
      } else {
        var leftS = Math.max(0, Math.ceil((state.perfDurationS * 1000 - state.perfElapsedMs) / 1000));
        el('mTimeLabel').textContent = state.currentTestType === 'ALLOUT_5M'
          ? '5-min All-Out'
          : (state.currentTestType === 'WINGATE_30' ? 'Wingate Rest' : '6s Sprint Rest');
        el('mTime').textContent = formatTime(leftS);
        el('mTimeSub').textContent = 'Kørt: ' + (state.perfElapsedMs / 1000).toFixed(1) + 's / ' + state.perfDurationS + 's';
      }
    } else if (state.stepActive) {
      var durS = Math.max(5, Number(el('stepDur').value) || 180);
      var maxStages = Math.max(2, Number(el('stepCount').value) || 7);
      var leftInStage = Math.max(0, durS - state.stepSecElapsedInStage);
      var purposeTxt = el('stepPurpose').value === 'MAX' ? 'MAX' : 'SUBMAX';
      el('mTimeLabel').textContent = 'Trappe (' + purposeTxt + ')';
      el('mTime').textContent = formatTime(state.stepTotalElapsedS);
      el('mTimeSub').textContent = 'Trin ' + state.stepStage + '/' + maxStages + ' • skift om ' + formatTime(leftInStage);
      el('mStageSub').textContent = purposeTxt + ' trin ' + state.stepStage + '/' + maxStages;
    } else if (state.sprintActive) {
      el('mTimeLabel').textContent = 'Fri Timer';
      el('mTime').textContent = formatTime(state.sprintLeftS);
      el('mTimeSub').textContent = 'Af ' + state.sprintTotalS + ' sek';
    } else if (state.recording) {
      el('mTimeLabel').textContent = 'Optagetid';
      el('mTime').textContent = formatTime(recElapsed);
      el('mTimeSub').textContent = '● Optager + Auto-kladde';
    } else {
      el('mTimeLabel').textContent = 'Tid';
      el('mTime').textContent = '00:00';
      el('mTimeSub').textContent = 'Klar';
    }
  }

  function onNewMetric(wattsFloat, cadFloat, rawHrCandidate, commsOk) {
    var now = Date.now();

    state.hzTimestamps.push(now);
    while (state.hzTimestamps.length > 0 && state.hzTimestamps[0] < now - 2000) {
      state.hzTimestamps.shift();
    }
    state.sampleHz = state.hzTimestamps.length > 1
      ? Number(((state.hzTimestamps.length - 1) / ((now - state.hzTimestamps[0]) / 1000)).toFixed(1))
      : 0;
    el('qcHz').textContent = state.sampleHz + ' Hz';
    if (state.connected) {
      el('hzBadge').style.display = 'inline-block';
      el('hzBadge').textContent = state.sampleHz + ' Hz';
    }

    state.wattsRaw = Math.round(wattsFloat);
    state.cadence = Math.round(cadFloat);
    if (state.wattsRaw > state.peakWatts) state.peakWatts = state.wattsRaw;

    state.rollingBuffer.push({ t: now, w: wattsFloat });
    while (state.rollingBuffer.length > 0 && state.rollingBuffer[0].t < now - 6000) {
      state.rollingBuffer.shift();
    }

    var winSec = Number(el('rollingWindowSelect').value) || 3;
    if (winSec <= 1) {
      state.wattsDisplay = state.wattsRaw;
      el('mWattLabel').textContent = 'Watt (Rå live)';
    } else {
      var cutoff = now - winSec * 1000;
      var rSum = 0, rCnt = 0;
      for (var i = state.rollingBuffer.length - 1; i >= 0; i--) {
        if (state.rollingBuffer[i].t < cutoff) break;
        rSum += state.rollingBuffer[i].w;
        rCnt++;
      }
      state.wattsDisplay = rCnt > 0 ? Math.round(rSum / rCnt) : state.wattsRaw;
      el('mWattLabel').textContent = 'Watt (' + winSec + 's gns.)';
    }

    var cut5 = now - 5000, s5 = 0, c5 = 0;
    for (var j = state.rollingBuffer.length - 1; j >= 0; j--) {
      if (state.rollingBuffer[j].t < cut5) break;
      s5 += state.rollingBuffer[j].w;
      c5++;
    }
    if (c5 >= 3) {
      var cur5 = Math.round(s5 / c5);
      if (cur5 > state.best5sLive) state.best5sLive = cur5;
    }

    var bleBpm = (window.SRM.bleHr && window.SRM.bleHr.getActiveHr) ? window.SRM.bleHr.getActiveHr() : 0;
    var bleConn = (window.SRM.bleHr && window.SRM.bleHr.isConnected) ? window.SRM.bleHr.isConnected() : false;
    if (bleBpm >= 30 && bleBpm <= 245) {
      state.hrBpm = bleBpm;
      el('mHr').textContent = state.hrBpm;
      el('mHrSub').textContent = 'Bluetooth (BLE)';
    } else if (state.simulating && rawHrCandidate >= 35 && rawHrCandidate <= 240) {
      state.hrBpm = rawHrCandidate;
      el('mHr').textContent = state.hrBpm;
      el('mHrSub').textContent = 'Simuleret puls';
    } else {
      state.hrBpm = 0;
      el('mHr').textContent = '--';
      el('mHrSub').textContent = bleConn ? 'BLE venter på puls...' : 'Ikke i COM3 (Se PowerControl)';
    }

    var weight = Math.max(30, Number(el('athleteWeight').value) || 75);
    var wkgNow = (state.wattsDisplay / weight).toFixed(2);
    var wkgPeak = (state.peakWatts / weight).toFixed(2);

    el('mWatt').textContent = state.wattsDisplay;
    el('mWattSub').textContent = winSec > 1 ? ('Rå: ' + state.wattsRaw + ' W') : (state.mode + ' aktiv');
    el('mWkg').textContent = wkgNow;
    el('mWkgSub').textContent = 'Peak: ' + wkgPeak + ' W/kg';
    el('mCad').textContent = state.cadence;
    el('mPeak').textContent = state.peakWatts;
    el('mPeak5sSub').textContent = 'Best 5s: ' + state.best5sLive + ' W';
    el('mBrake').textContent = state.brakeLevel;

    el('raw13a').textContent = state.raw13a;
    el('raw13b').textContent = state.raw13b;
    el('raw14a').textContent = state.raw14a;
    el('raw14b').textContent = state.raw14bWord || 0;

    window.SRM.charts.updateTargetAccuracyUI(state);
    refreshTimeCard();

    var isIdle = state.cadence < 1 && state.raw13b === 0;
    if (isIdle) el('rawIdle').textContent = state.raw13a;

    var pendingMarker = state._pendingMarkerLabel || '';
    state._pendingMarkerLabel = '';

    var sample = {
      timestamp_ms: now,
      elapsed_s: state.recording ? ((now - state.recStartTime) / 1000).toFixed(2) : '0.00',
      step_elapsed_s: state.stepActive ? state.stepTotalElapsedS : '',
      mode: state.mode,
      target_watts: state.mode === 'ERG' ? state.targetWatts : '',
      watts: Number(wattsFloat.toFixed(1)),
      watts_rolling: state.wattsDisplay,
      w_per_kg: Number((wattsFloat / weight).toFixed(2)),
      cadence_est: Number(cadFloat.toFixed(1)),
      hr_bpm: state.hrBpm || '',
      raw_0x13_a: state.raw13a,
      raw_0x13_b_flywheel: state.raw13b,
      raw_0x14_a: state.raw14a,
      brake_0x23: state.brakeLevel,
      comms_ok: commsOk,
      stage: state.stepActive ? state.stepStage : '',
      marker: pendingMarker
    };

    var qcNow = window.SRM.protocol.evaluateQC(sample, state.qc);
    sample.qc_severity = qcNow.severity;
    sample.qc_flags = qcNow.flags.join('|');

    var totalPolls = state.qc.pollOk + state.qc.pollFail;
    el('qcOkRate').textContent = totalPolls > 0 ? (Math.round(qcNow.okRatio * 100) + '%') : 'Sim';

    var badge = el('qcBadge');
    if (qcNow.severity === 'bad') {
      badge.className = 'badge badge-bad';
      badge.textContent = 'FEJL';
      el('qcShortText').textContent = qcNow.flags.join(', ');
    } else if (qcNow.severity === 'warn') {
      badge.className = 'badge badge-warn';
      badge.textContent = 'ADVARSEL';
      el('qcShortText').textContent = qcNow.flags.join(', ');
    } else {
      badge.className = 'badge badge-ok';
      badge.textContent = 'OK';
      el('qcShortText').textContent = 'Målinger stabile (' + state.sampleHz + ' Hz)';
    }

    if (state.recording) {
      if (qcNow.severity !== 'ok') {
        state.qc.recWarnings++;
        for (var fi = 0; fi < qcNow.flags.length; fi++) state.qc.recFlags[qcNow.flags[fi]] = true;
        el('qcWarnCount').textContent = state.qc.recWarnings;
      }
      state.samples.push(sample);
      el('sampleCount').textContent = state.samples.length;

      if (now - state.lastDraftSaveMs >= 4000) {
        state.lastDraftSaveMs = now;
        window.SRM.storage.saveActiveDraft(buildTestRecordFromCurrentState());
      }
    }

    state.graphData.push({
      w: state.wattsDisplay,
      c: state.cadence,
      hr: state.hrBpm || 0,
      t: state.mode === 'ERG' ? state.targetWatts : 0,
      marker: Boolean(pendingMarker)
    });
    var maxPoints = window.SRM.protocol.isTurboPollingMode(state) ? 260 : 160;
    while (state.graphData.length > maxPoints) state.graphData.shift();
    window.SRM.charts.drawLiveChart(canvas, state.graphData, true, state);
  }

  function buildTestRecordFromCurrentState(extraMeta) {
    var meta = Object.assign({
      testType: state.currentTestType,
      athleteWeight: Number(el('athleteWeight').value) || 75,
      stepConfig: {
        startW: Number(el('stepStart').value) || 100,
        incW: Number(el('stepInc').value) || 30,
        durS: Number(el('stepDur').value) || 180
      },
      finalStage: state.stepStage,
      finalSecInStage: state.stepSecElapsedInStage
    }, extraMeta || {});

    var summary = window.SRM.metrics.computeProtocolSummary(state.samples, meta);
    var durationS = state.samples.length > 0
      ? Number(((state.samples[state.samples.length - 1].timestamp_ms - state.recStartTime) / 1000).toFixed(1))
      : 0;
    var qcStatus = state.qc.recWarnings === 0 ? 'OK' : (state.qc.recWarnings > 15 ? 'FEJL' : 'ADVARSEL');

    return {
      name: state.currentTestName,
      testType: state.currentTestType,
      athleteWeight: meta.athleteWeight,
      createdAt: state.recStartTime,
      durationS: durationS,
      avgWatts: Math.round(summary.meanWatts),
      peakWatts: summary.peakWatts,
      sampleCount: state.samples.length,
      markers: state.markers.slice(),
      qcStatus: qcStatus,
      qcWarnings: state.qc.recWarnings,
      qcFlags: Object.keys(state.qc.recFlags),
      summary: summary,
      samples: state.samples
    };
  }

  function hidePreviousTestBanner(resetGraph) {
    if (el('liveResultBanner')) hidePreviousTestBanner(true);
    if (el('liveResultGrid')) el('liveResultGrid').innerHTML = '';
    if (resetGraph) {
      state.graphData = [];
      window.SRM.charts.drawLiveChart(canvas, state.graphData, true, state);
    }
  }

  function startRecording(defaultPrefix, testType) {
    hidePreviousTestBanner(true);
    if (state.recording) {
      if (testType) state.currentTestType = testType;
      return;
    }
    var typed = el('testNameInput').value.trim();
    var prefix = defaultPrefix || 'Test';
    state.currentTestName = typed || (prefix + ' ' + new Date().toLocaleString('da-DK'));
    state.currentTestType = testType || 'GENERAL';
    state.samples = [];
    state.markers = [];
    state.peakWatts = 0;
    state.best5sLive = 0;
    if (el('mPeak')) el('mPeak').textContent = '0';
    if (el('mPeak5sSub')) el('mPeak5sSub').textContent = 'Best 5s: 0 W';
    state.recStartTime = Date.now();
    state.lastDraftSaveMs = Date.now();
    state.recording = true;
    state.qc.recWarnings = 0;
    state.qc.recFlags = {};

    el('sampleCount').textContent = '0';
    el('markerCount').textContent = '0';
    el('qcWarnCount').textContent = '0';
    el('recStartBtn').disabled = true;
    el('recStopBtn').disabled = false;
    el('addMarkerBtn').disabled = false;
    el('exportLiveCsvBtn').disabled = true;
    el('exportLiveTcxBtn').disabled = true;
    el('recStateHint').textContent = '(● Optager: ' + state.currentTestName + ')';
    el('recStateHint').style.color = '#4ade80';
    refreshTimeCard();
  }

  async function stopAndSaveRecording(extraMeta) {
    if (!state.recording) return null;
    state.recording = false;
    el('recStartBtn').disabled = false;
    el('recStopBtn').disabled = true;
    el('addMarkerBtn').disabled = true;
    el('recStateHint').textContent = '(Gemt under Tests)';
    el('recStateHint').style.color = '#94a3b8';
    refreshTimeCard();

    await window.SRM.storage.clearActiveDraft();

    if (state.samples.length > 0) {
      el('exportLiveCsvBtn').disabled = false;
      el('exportLiveTcxBtn').disabled = false;
      var record = buildTestRecordFromCurrentState(extraMeta);
      await window.SRM.storage.saveTestRecord(record);
      await updateNavTestCount();
      showLiveSummaryBanner(record);
      return record;
    }
    return null;
  }

  function showLiveSummaryBanner(record) {
    if (!record || !record.summary) return;
    el('liveResultBanner').style.display = 'block';
    el('liveResultTitle').textContent = 'Færdig: ' + record.name;
    el('liveResultGrid').innerHTML = window.SRM.metrics.renderSummaryCardsHtml(record.summary);
  }

  function addMarker(customLabel) {
    if (!state.recording) return;
    var elapsed = ((Date.now() - state.recStartTime) / 1000).toFixed(1);
    var lbl = customLabel || ('M' + (state.markers.length + 1) + '@' + elapsed + 's');
    state.markers.push({ elapsed_s: elapsed, label: lbl, watts: state.wattsRaw, stage: state.stepStage || '' });
    state._pendingMarkerLabel = lbl;
    el('markerCount').textContent = state.markers.length;
    playBeep(1100, 80, 'triangle');
  }

  function applyMode(mode) {
    state.mode = mode;
    state.modeChanged = true;
    state.brakeIsIdle = true;

    el('tabErg').classList.toggle('active', mode === 'ERG');
    el('tabPerf').classList.toggle('active', mode === 'PERF');
    el('tabManual').classList.toggle('active', mode === 'MANUAL');
    el('tabFree').classList.toggle('active', mode === 'FREE');

    el('panelErg').style.display = mode === 'ERG' ? 'block' : 'none';
    el('panelPerf').style.display = mode === 'PERF' ? 'block' : 'none';
    el('panelManual').style.display = mode === 'MANUAL' ? 'block' : 'none';
    el('panelFree').style.display = mode === 'FREE' ? 'block' : 'none';

    if (mode !== 'ERG' && state.stepActive) stopStepTest(false, false);
    if (mode !== 'PERF' && state.perfActive) abortPerfProtocol();

    el('mTarget').textContent = mode === 'ERG' ? state.targetWatts : (mode === 'MANUAL' ? 'MAN' : (mode === 'PERF' ? 'MAX' : 'FRI'));
    el('mStageSub').textContent = mode === 'ERG' ? 'Fast mål' : (mode === 'PERF' ? 'All-Out Protokol' : (mode === 'MANUAL' ? 'Fast bremse' : 'Fri Turbo'));

    window.SRM.charts.updateTargetAccuracyUI(state);
    refreshTimeCard();
    window.SRM.charts.drawStepStaircase(stepCanvas, state);
    window.SRM.charts.drawLiveChart(canvas, state.graphData, true, state);
  }

  function setTargetWatts(w) {
    var nextW = Math.max(20, Math.min(1500, Math.round(w)));
    if (nextW !== state.targetWatts) {
      state.ergLockedBrake = 0;
      state.ergSteadyCount = 0;
    }
    if (Math.abs(nextW - state.targetWatts) >= 15) {
      state.ergITrim = Math.round((state.ergITrim || 0) * 0.4);
    }
    state.targetWatts = nextW;
    el('manualWatt').value = state.targetWatts;
    if (state.mode === 'ERG') el('mTarget').textContent = state.targetWatts;
    window.SRM.charts.updateTargetAccuracyUI(state);
    window.SRM.charts.drawLiveChart(canvas, state.graphData, true, state);
  }

  async function stopStepTest(autoStopRec, switchToCooldown) {
    var finalStage = state.stepStage;
    var finalSec = state.stepSecElapsedInStage;
    var startW = Number(el('stepStart').value) || 100;
    var incW = Number(el('stepInc').value) || 30;
    var durS = Math.max(5, Number(el('stepDur').value) || 180);

    if (state.stepTimer) clearInterval(state.stepTimer);
    state.stepTimer = null;
    state.stepActive = false;
    state.lowCadenceSec = 0;

    el('stepToggleBtn').textContent = 'Start Trappetest';
    el('stepToggleBtn').className = 'btn-success';
    el('nextStageBtn').disabled = true;

    if (autoStopRec && el('autoRecStep').checked && state.recording) {
      await stopAndSaveRecording({
        finalStage: finalStage,
        finalSecInStage: finalSec,
        stepConfig: { startW: startW, incW: incW, durS: durS }
      });
    }

    state.stepStage = 0;
    state.stepSecElapsedInStage = 0;
    state.stepTotalElapsedS = 0;

    if (switchToCooldown) {
      setTargetWatts(50);
      el('mStageSub').textContent = 'Nedkøling (50 W)';
      playBeep(520, 400, 'sine');
    }

    refreshTimeCard();
    window.SRM.charts.drawStepStaircase(stepCanvas, state);
  }

  function advanceStepStage() {
    if (!state.stepActive) return;
    var startW = Number(el('stepStart').value) || 100;
    var incW = Number(el('stepInc').value) || 30;
    var maxStages = Math.max(2, Number(el('stepCount').value) || 7);
    if (state.stepStage >= maxStages) {
      stopStepTest(true, el('stepPurpose').value === 'MAX');
      return;
    }
    state.stepStage++;
    state.stepSecElapsedInStage = 0;
    setTargetWatts(startW + (state.stepStage - 1) * incW);
    playBeep(980, 180, 'sine');
  }

  function toggleStepTest() {
    if (state.stepActive) {
      stopStepTest(true, el('stepPurpose').value === 'MAX');
      return;
    }
    hidePreviousTestBanner(true);
    var startW = Number(el('stepStart').value) || 100;
    var incW = Number(el('stepInc').value) || 30;
    var durS = Math.max(5, Number(el('stepDur').value) || 180);
    var maxStages = Math.max(2, Number(el('stepCount').value) || 7);
    var isMaxPurpose = el('stepPurpose').value === 'MAX';

    state.stepActive = true;
    state.stepTotalElapsedS = 0;
    state.stepStage = 1;
    state.stepSecElapsedInStage = 0;
    state.lowCadenceSec = 0;
    setTargetWatts(startW);

    var tType = isMaxPurpose ? 'STEP_MAX' : 'STEP_SUBMAX';
    if (el('autoRecStep').checked) {
      if (!state.recording) startRecording(isMaxPurpose ? 'Max-Trappetest' : 'Submax-Trappe', tType);
      else state.currentTestType = tType;
    }

    el('stepToggleBtn').textContent = isMaxPurpose ? 'Stop & Beregn Wmax' : 'Stop Trappetest';
    el('stepToggleBtn').className = 'btn-danger';
    el('nextStageBtn').disabled = false;
    playBeep(880, 180, 'sine');

    function updateStepBanner() {
      var left = Math.max(0, durS - state.stepSecElapsedInStage);
      var totalProt = maxStages * durS;
      var nextW = startW + state.stepStage * incW;
      var nextTxt = state.stepStage < maxStages
        ? ('næste: ' + nextW + ' W om ' + formatTime(left))
        : ('sidste trin: ' + formatTime(left) + ' tilbage');
      el('stepBannerInfo').textContent =
        'Tid ' + formatTime(state.stepTotalElapsedS) + ' / ' + formatTime(totalProt) +
        ' • Trin ' + state.stepStage + '/' + maxStages + ' (' + state.targetWatts + ' W – ' + nextTxt + ')';
      refreshTimeCard();
      window.SRM.charts.drawStepStaircase(stepCanvas, state);
    }

    updateStepBanner();

    state.stepTimer = setInterval(function () {
      state.stepTotalElapsedS++;
      state.stepSecElapsedInStage++;

      var left = durS - state.stepSecElapsedInStage;
      if (left === 10) playBeep(660, 90, 'sine');
      if (left <= 3 && left > 0) playBeep(740, 80, 'sine');

      if (isMaxPurpose && el('autoExhaustStop').checked && state.stepTotalElapsedS > 15) {
        if (state.cadence > 0 && state.cadence < 50) {
          state.lowCadenceSec++;
          if (state.lowCadenceSec >= 5) {
            stopStepTest(true, true);
            return;
          }
        } else {
          state.lowCadenceSec = 0;
        }
      }

      if (state.stepSecElapsedInStage >= durS) {
        advanceStepStage();
        if (!state.stepActive) return;
      }
      updateStepBanner();
    }, 1000);
  }

  function startPerfProtocol(type, durationSec, titlePrefix) {
    if (state.perfActive) abortPerfProtocol();
    applyMode('PERF');
    state.modeChanged = true;

    var withLeadIn = el('leadInCheck').checked;
    state.perfActive = true;
    state.currentTestType = type;
    state.perfDurationS = durationSec;
    state.perfElapsedMs = 0;
    state.perfLeadInLeft = withLeadIn ? 3 : 0;

    el('abortPerfBtn').disabled = false;
    el('start6sBtn').disabled = true;
    el('startWingateBtn').disabled = true;
    el('start5mBtn').disabled = true;
    hidePreviousTestBanner(true);

    function beginActualTest() {
      state.perfLeadInLeft = 0;
      state.perfStartMs = Date.now();
      playBeep(1200, 320, 'square');
      if (state.recording) {
        state.samples = [];
        state.recStartTime = Date.now();
      }
      startRecording(titlePrefix, type);
    }

    if (state.perfLeadInLeft > 0) {
      playBeep(700, 120, 'sine');
      refreshTimeCard();
    } else {
      beginActualTest();
    }

    state.perfTimer = setInterval(function () {
      if (state.perfLeadInLeft > 0) {
        state.perfLeadInLeft--;
        if (state.perfLeadInLeft > 0) {
          playBeep(700, 120, 'sine');
          refreshTimeCard();
        } else {
          beginActualTest();
        }
        return;
      }

      state.perfElapsedMs = Date.now() - state.perfStartMs;
      var remS = Math.ceil((state.perfDurationS * 1000 - state.perfElapsedMs) / 1000);
      if (remS <= 3 && remS > 0 && (state.perfElapsedMs % 1000) < 120) {
        playBeep(820, 70, 'sine');
      }
      refreshTimeCard();

      if (state.perfElapsedMs >= state.perfDurationS * 1000) {
        finishPerfProtocol();
      }
    }, 100);
  }

  async function finishPerfProtocol() {
    if (state.perfTimer) clearInterval(state.perfTimer);
    state.perfTimer = null;
    state.perfActive = false;
    playBeep(540, 450, 'triangle');

    el('abortPerfBtn').disabled = true;
    el('start6sBtn').disabled = false;
    el('startWingateBtn').disabled = false;
    el('start5mBtn').disabled = false;

    state.modeChanged = true;
    await stopAndSaveRecording();
    refreshTimeCard();
  }

  function abortPerfProtocol() {
    if (state.perfTimer) clearInterval(state.perfTimer);
    state.perfTimer = null;
    state.perfActive = false;
    state.perfLeadInLeft = 0;
    el('abortPerfBtn').disabled = true;
    el('start6sBtn').disabled = false;
    el('startWingateBtn').disabled = false;
    el('start5mBtn').disabled = false;
    if (state.recording) stopAndSaveRecording();
    refreshTimeCard();
  }

  async function updateNavTestCount() {
    var all = await window.SRM.storage.getAllTestRecords();
    el('navTestCount').textContent = all.length;
  }

  async function renderTestsList() {
    var wrap = el('testsTableWrap');
    var tests = await window.SRM.storage.getAllTestRecords();
    el('navTestCount').textContent = tests.length;
    if (tests.length === 0) {
      wrap.innerHTML = '<div class="empty-state">Ingen gemte testgange endnu. Start en protokol under "Live Test" eller indlæs en JSON-backup.</div>';
      return;
    }

    var html = '<table><thead><tr><th>Testnavn</th><th>Type</th><th>Tidspunkt</th><th>Varighed</th><th>Gns / Peak</th><th>Nøgletal</th><th>QC</th><th>Handlinger</th></tr></thead><tbody>';
    for (var i = 0; i < tests.length; i++) {
      var t = tests[i];
      var dt = new Date(t.createdAt).toLocaleString('da-DK');
      var badgeCls = t.qcStatus === 'OK' ? 'badge-ok' : (t.qcStatus === 'FEJL' ? 'badge-bad' : 'badge-warn');
      var keyMetric = '--';
      if (t.summary) {
        if (t.summary.wmax) keyMetric = 'Wmax: ' + t.summary.wmax + ' W (' + t.summary.wmaxWkg + ' W/kg)';
        else if (t.testType === 'WINGATE_30') keyMetric = 'FI: ' + t.summary.fatigueIndexPct + '% • ' + t.summary.peakWkg + ' W/kg';
        else if (t.testType === 'PEAK_6S') keyMetric = '1s: ' + t.peakWatts + 'W • TTP: ' + t.summary.timeToPeakS + 's';
        else if (t.testType === 'ALLOUT_5M') keyMetric = t.summary.meanWkg + ' W/kg • ' + t.summary.totalKj + ' kJ';
        else if (t.summary.meanWkg) keyMetric = t.summary.meanWkg + ' W/kg';
      }
      html += '<tr>' +
        '<td><strong>' + escapeHtml(t.name) + '</strong></td>' +
        '<td>' + escapeHtml(t.testType || 'GENERAL') + '</td>' +
        '<td>' + escapeHtml(dt) + '</td>' +
        '<td>' + t.durationS + 's</td>' +
        '<td>' + t.avgWatts + ' W / <strong>' + t.peakWatts + ' W</strong></td>' +
        '<td>' + escapeHtml(keyMetric) + '</td>' +
        '<td><span class="badge ' + badgeCls + '">' + t.qcStatus + '</span></td>' +
        '<td class="row">' +
          '<button type="button" data-action="open" data-id="' + t.id + '">Åbn</button>' +
          '<button type="button" data-action="csv" data-id="' + t.id + '">CSV</button>' +
          '<button type="button" data-action="tcx" data-id="' + t.id + '">TCX</button>' +
          '<button type="button" class="btn-danger" data-action="del" data-id="' + t.id + '">Slet</button>' +
        '</td></tr>';
    }
    html += '</tbody></table>';
    wrap.innerHTML = html;
  }

  function switchView(view) {
    el('viewLive').style.display = view === 'live' ? 'block' : 'none';
    el('viewTests').style.display = view === 'tests' ? 'block' : 'none';
    el('navLiveBtn').classList.toggle('active', view === 'live');
    el('navTestsBtn').classList.toggle('active', view === 'tests');
    if (view === 'tests') renderTestsList();
  }

  // Event bindings
  el('navLiveBtn').addEventListener('click', function () { switchView('live'); });
  el('navTestsBtn').addEventListener('click', function () { switchView('tests'); });
  el('refreshTestsBtn').addEventListener('click', renderTestsList);
  el('backupFromTestsBtn').addEventListener('click', window.SRM.exporter.exportFullBackupJson);

  el('recheckCalBtn').addEventListener('click', async function () {
    if (state.connected && !state.simulating) {
      state.calWarnDismissed = false;
      await window.SRM.protocol.readCalibrationRegisters(state);
    }
  });
  el('dismissCalWarnBtn').addEventListener('click', function () {
    state.calWarnDismissed = true;
    el('calWarnBanner').style.display = 'none';
  });

  el('riderModeBtn').addEventListener('click', function () { document.body.classList.toggle('rider-mode'); });
  el('exitRiderBtn').addEventListener('click', function () { document.body.classList.remove('rider-mode'); });

  el('soundToggleBtn').addEventListener('click', function () {
    var next = !window.SRM.audio.isEnabled();
    window.SRM.audio.setEnabled(next);
    el('soundToggleBtn').innerHTML = next ? '&#128266;' : '&#128263;';
    window.SRM.storage.saveSettings();
    if (next) playBeep(880, 90, 'sine');
  });

  el('athleteWeight').addEventListener('change', window.SRM.storage.saveSettings);
  el('rollingWindowSelect').addEventListener('change', window.SRM.storage.saveSettings);

  el('tabErg').addEventListener('click', function () { applyMode('ERG'); });
  el('tabPerf').addEventListener('click', function () { applyMode('PERF'); });
  el('tabManual').addEventListener('click', function () { applyMode('MANUAL'); });
  el('tabFree').addEventListener('click', function () { applyMode('FREE'); });

  el('perfLoadMode').addEventListener('change', function () {
    el('perfBrakeVal').style.display = el('perfLoadMode').value === 'TORQUE' ? 'inline-block' : 'none';
    state.modeChanged = true;
  });
  el('perfBrakeVal').addEventListener('change', function () { state.modeChanged = true; });

  el('start6sBtn').addEventListener('click', function () { startPerfProtocol('PEAK_6S', 6, '6s Peak Power'); });
  el('startWingateBtn').addEventListener('click', function () { startPerfProtocol('WINGATE_30', 30, '30s Wingate'); });
  el('start5mBtn').addEventListener('click', function () { startPerfProtocol('ALLOUT_5M', 300, '5-min All-Out'); });
  el('abortPerfBtn').addEventListener('click', abortPerfProtocol);
  el('closeLiveResultBtn').addEventListener('click', function () { hidePreviousTestBanner(true); });

  el('applyWattBtn').addEventListener('click', function () { setTargetWatts(Number(el('manualWatt').value)); });
  el('warmupBtn').addEventListener('click', function () { setTargetWatts(75); el('mStageSub').textContent = 'Opvarmning (75 W)'; });
  el('cooldownBtn').addEventListener('click', function () { setTargetWatts(50); el('mStageSub').textContent = 'Nedkøling (50 W)'; });

  var deltaBtns = document.querySelectorAll('.deltaBtn');
  for (var d = 0; d < deltaBtns.length; d++) {
    deltaBtns[d].addEventListener('click', function () {
      setTargetWatts(state.targetWatts + Number(this.getAttribute('data-delta')));
    });
  }

  el('stepToggleBtn').addEventListener('click', toggleStepTest);
  el('nextStageBtn').addEventListener('click', advanceStepStage);
  el('stepPreviewBtn').addEventListener('click', function () {
    state.stepPreview = !state.stepPreview;
    window.SRM.charts.drawStepStaircase(stepCanvas, state);
  });
  el('stepPurpose').addEventListener('change', function () {
    el('exhaustStopWrap').style.opacity = el('stepPurpose').value === 'MAX' ? '1' : '0.45';
    window.SRM.charts.drawStepStaircase(stepCanvas, state);
  });
  var stepInputs = ['stepStart', 'stepInc', 'stepDur', 'stepCount'];
  for (var si = 0; si < stepInputs.length; si++) {
    el(stepInputs[si]).addEventListener('input', function () {
      window.SRM.charts.drawStepStaircase(stepCanvas, state);
    });
  }

  el('manualBrakeSlider').addEventListener('input', function (e) {
    state.manualBrake = Number(e.target.value);
    el('manualBrakeVal').textContent = state.manualBrake;
  });
  var presetBtns = document.querySelectorAll('.presetBrakeBtn');
  for (var p = 0; p < presetBtns.length; p++) {
    presetBtns[p].addEventListener('click', function () {
      state.manualBrake = Number(this.getAttribute('data-val'));
      el('manualBrakeSlider').value = state.manualBrake;
      el('manualBrakeVal').textContent = state.manualBrake;
    });
  }

  el('sprintBtn').addEventListener('click', function () {
    hidePreviousTestBanner(true);
    if (state.sprintTimer) clearInterval(state.sprintTimer);
    state.peakWatts = 0;
    el('mPeak').textContent = '0';
    var total = Math.max(5, Number(el('sprintSecInput').value) || 15);
    state.sprintTotalS = total;
    state.sprintLeftS = total;
    state.sprintActive = true;
    playBeep(1000, 200, 'square');
    el('sprintCountdown').textContent = state.sprintLeftS + 's';
    refreshTimeCard();
    state.sprintTimer = setInterval(function () {
      state.sprintLeftS--;
      if (state.sprintLeftS > 0) {
        el('sprintCountdown').textContent = state.sprintLeftS + 's';
      } else {
        el('sprintCountdown').textContent = 'FÆRDIG!';
        state.sprintActive = false;
        clearInterval(state.sprintTimer);
        state.sprintTimer = null;
        playBeep(540, 350, 'triangle');
      }
      refreshTimeCard();
    }, 1000);
  });

  el('resetPeakBtn').addEventListener('click', function () {
    state.peakWatts = 0;
    state.best5sLive = 0;
    el('mPeak').textContent = '0';
    el('mPeak5sSub').textContent = 'Best 5s: 0 W';
  });

  if (el('bleHrBtn')) {
    el('bleHrBtn').addEventListener('click', function () {
      window.SRM.bleHr.toggleBleHr(function (connected, devName, bpm) {
        el('bleHrBtn').classList.toggle('ble-on', connected);
        el('bleHrBtn').innerHTML = connected ? '&#9829; Aktiv' : '&#9829; BLE';
        if (connected) {
          el('mHr').textContent = bpm > 0 ? bpm : '--';
          el('mHrSub').textContent = devName || 'Bluetooth (BLE)';
        } else {
          el('mHr').textContent = '--';
          el('mHrSub').textContent = '5 kHz / Klik ♥ BLE';
        }
      });
    });
  }

  el('qcToggleHeader').addEventListener('click', function () {
    var open = el('qcBody').classList.toggle('open');
    el('qcChevron').innerHTML = open ? '&#9650; Luk' : '&#9660; Detaljer';
  });

  el('settingsBtn').addEventListener('click', function () {
    el('backupStatusMsg').textContent = '';
    el('settingsModal').classList.add('open');
  });
  el('closeSettingsBtn').addEventListener('click', function () { el('settingsModal').classList.remove('open'); });
  el('saveSettingsBtn').addEventListener('click', function () {
    window.SRM.storage.saveSettings();
    window.SRM.protocol.updateCalibrationUI(state);
    el('settingsModal').classList.remove('open');
  });
  el('resetSettingsBtn').addEventListener('click', function () {
    el('baudRate').value = '19200';
    if (el('labelSlope')) el('labelSlope').value = '20.82';
    el('wattScale').value = '1.000';
    el('cadDiv').value = '32';
    if (el('hrDiv')) el('hrDiv').value = '32';
    window.SRM.storage.saveSettings();
    window.SRM.protocol.updateCalibrationUI(state);
  });
  el('settingsModal').addEventListener('click', function (e) {
    if (e.target === el('settingsModal')) el('settingsModal').classList.remove('open');
  });
  el('exportBackupBtn').addEventListener('click', window.SRM.exporter.exportFullBackupJson);
  el('importBackupTriggerBtn').addEventListener('click', function () { el('importBackupFile').click(); });
  el('importBackupFile').addEventListener('change', function (e) {
    if (e.target.files && e.target.files[0]) {
      window.SRM.exporter.importBackupJsonFile(e.target.files[0], async function () {
        await updateNavTestCount();
        await renderTestsList();
      });
    }
  });

  el('connectBtn').addEventListener('click', function () {
    window.SRM.protocol.connectSerial(state, setStatus, onNewMetric);
  });
  el('simBtn').addEventListener('click', function () {
    window.SRM.protocol.startSimulator(state, setStatus, onNewMetric);
  });
  el('disconnectBtn').addEventListener('click', async function () {
    await window.SRM.protocol.disconnectSerial(state, setStatus);
    window.SRM.charts.updateTargetAccuracyUI(state);
  });

  el('recStartBtn').addEventListener('click', function () { startRecording('Test', 'GENERAL'); });
  el('recStopBtn').addEventListener('click', function () { stopAndSaveRecording(); });
  el('addMarkerBtn').addEventListener('click', function () { addMarker(); });

  el('exportLiveCsvBtn').addEventListener('click', function () {
    var safe = (state.currentTestName || 'srm-test').replace(/[^a-zA-Z0-9_-]+/g, '-');
    window.SRM.exporter.downloadCSV(safe + '.csv', state.samples);
  });
  el('exportLiveTcxBtn').addEventListener('click', function () {
    var safe = (state.currentTestName || 'srm-test').replace(/[^a-zA-Z0-9_-]+/g, '-');
    window.SRM.exporter.downloadTCX(safe + '.tcx', buildTestRecordFromCurrentState());
  });

  el('testsTableWrap').addEventListener('click', async function (e) {
    var btn = e.target;
    if (!btn || !btn.getAttribute) return;
    var action = btn.getAttribute('data-action');
    if (!action) return;
    var id = Number(btn.getAttribute('data-id'));
    var all = await window.SRM.storage.getAllTestRecords();
    var test = null;
    for (var i = 0; i < all.length; i++) {
      if (all[i].id === id) { test = all[i]; break; }
    }

    if (action === 'open' && test) {
      activeDetailTest = test;
      el('selectedTestDetail').style.display = 'block';
      el('detailTitle').textContent = test.name;
      var flagsTxt = (test.qcFlags && test.qcFlags.length) ? (' • Flag: ' + test.qcFlags.join(', ')) : '';
      el('detailMeta').textContent =
        new Date(test.createdAt).toLocaleString('da-DK') + ' • Type: ' + (test.testType || 'GENERAL') +
        ' • Vægt: ' + (test.athleteWeight || 75) + ' kg • ' + test.sampleCount + ' målinger • QC: ' + test.qcStatus + flagsTxt;
      var sumObj = test.summary || window.SRM.metrics.computeProtocolSummary(
        test.samples || [],
        { testType: test.testType, athleteWeight: test.athleteWeight || 75 }
      );
      el('detailMetricsGrid').innerHTML = window.SRM.metrics.renderSummaryCardsHtml(sumObj);
      var series = [];
      for (var k = 0; k < test.samples.length; k++) {
        var s = test.samples[k];
        series.push({ w: Number(s.watts) || 0, c: Number(s.cadence_est) || 0, hr: Number(s.hr_bpm) || 0, t: Number(s.target_watts) || 0, marker: Boolean(s.marker) });
      }
      window.SRM.charts.drawLiveChart(el('detailChart'), series, false, state);
    } else if (action === 'csv' && test) {
      var safeCsv = (test.name || 'srm-test').replace(/[^a-zA-Z0-9_-]+/g, '-');
      window.SRM.exporter.downloadCSV(safeCsv + '.csv', test.samples);
    } else if (action === 'tcx' && test) {
      var safeTcx = (test.name || 'srm-test').replace(/[^a-zA-Z0-9_-]+/g, '-');
      window.SRM.exporter.downloadTCX(safeTcx + '.tcx', test);
    } else if (action === 'del') {
      await window.SRM.storage.deleteTestRecord(id);
      if (activeDetailTest && activeDetailTest.id === id) {
        el('selectedTestDetail').style.display = 'none';
        activeDetailTest = null;
      }
      await renderTestsList();
    }
  });

  el('detailExportCsvBtn').addEventListener('click', function () {
    if (!activeDetailTest) return;
    var safe = (activeDetailTest.name || 'srm-test').replace(/[^a-zA-Z0-9_-]+/g, '-');
    window.SRM.exporter.downloadCSV(safe + '.csv', activeDetailTest.samples);
  });
  el('detailExportTcxBtn').addEventListener('click', function () {
    if (!activeDetailTest) return;
    var safe = (activeDetailTest.name || 'srm-test').replace(/[^a-zA-Z0-9_-]+/g, '-');
    window.SRM.exporter.downloadTCX(safe + '.tcx', activeDetailTest);
  });
  el('detailPrintBtn').addEventListener('click', function () {
    if (activeDetailTest) window.SRM.exporter.printTestReport(activeDetailTest);
  });
  el('detailCloseBtn').addEventListener('click', function () {
    el('selectedTestDetail').style.display = 'none';
    activeDetailTest = null;
  });

  document.addEventListener('keydown', function (e) {
    var tag = (e.target && e.target.tagName) ? e.target.tagName.toUpperCase() : '';
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    if (e.code === 'Space') {
      e.preventDefault();
      if (state.recording) stopAndSaveRecording();
      else startRecording('Test', 'GENERAL');
    } else if (e.code === 'ArrowUp' && state.mode === 'ERG') {
      e.preventDefault();
      setTargetWatts(state.targetWatts + 10);
    } else if (e.code === 'ArrowDown' && state.mode === 'ERG') {
      e.preventDefault();
      setTargetWatts(state.targetWatts - 10);
    } else if ((e.key === 'm' || e.key === 'M') && state.recording) {
      addMarker();
    } else if ((e.key === 'n' || e.key === 'N') && state.stepActive) {
      advanceStepStage();
    } else if (e.key === 'f' || e.key === 'F') {
      document.body.classList.toggle('rider-mode');
    } else if (e.code === 'Escape' && document.body.classList.contains('rider-mode')) {
      document.body.classList.remove('rider-mode');
    }
  });

  // Crash draft recovery
  async function checkCrashDraft() {
    var draft = await window.SRM.storage.getActiveDraft();
    if (draft && draft.samples && draft.samples.length > 5) {
      el('draftBanner').style.display = 'flex';
      el('draftBannerText').textContent =
        ' "' + (draft.name || 'Uden navn') + '" (' + draft.samples.length + ' målinger fra ' +
        new Date(draft.createdAt).toLocaleString('da-DK') + ')';

      el('recoverDraftBtn').onclick = async function () {
        await window.SRM.storage.saveTestRecord(draft);
        await window.SRM.storage.clearActiveDraft();
        el('draftBanner').style.display = 'none';
        await updateNavTestCount();
        switchView('tests');
      };
      el('discardDraftBtn').onclick = async function () {
        await window.SRM.storage.clearActiveDraft();
        el('draftBanner').style.display = 'none';
      };
    }
  }

  // PWA Service Worker & Install Prompt
  function initPWA() {
    var swRegistration = null;
    var waitingWorker = null;
    var refreshing = false;

    function refreshGearDot() {
      var dot = el('installDot');
      if (!dot) return;
      if (waitingWorker) {
        dot.style.display = 'block';
        dot.classList.add('update-ready');
      } else if (deferredInstallPrompt) {
        dot.style.display = 'block';
        dot.classList.remove('update-ready');
      } else {
        dot.style.display = 'none';
        dot.classList.remove('update-ready');
      }
    }

    function setInstallAvailable(avail) {
      if (el('pwaInstallSection')) el('pwaInstallSection').style.display = avail ? 'flex' : 'none';
      refreshGearDot();
    }

    function showUpdateReady(worker) {
      waitingWorker = worker;
      if (el('updatePwaBtn')) el('updatePwaBtn').style.display = 'inline-block';
      if (el('applyUpdateModalBtn')) el('applyUpdateModalBtn').style.display = 'inline-block';
      if (el('updateStatusMsg')) {
        el('updateStatusMsg').textContent = 'Ny version hentet og klar! Klik for at opdatere.';
        el('updateStatusMsg').style.color = '#f59e0b';
      }
      refreshGearDot();
    }

    function applyWaitingUpdate() {
      if (state.recording) {
        var ok = window.confirm('En optagelse er i gang. Vil du gemme/stoppe optagelsen før opdatering?');
        if (!ok) return;
        stopAndSaveRecording();
      }
      if (waitingWorker) {
        waitingWorker.postMessage({ type: 'SKIP_WAITING' });
      } else {
        window.location.reload();
      }
    }

    if (el('updatePwaBtn')) {
      el('updatePwaBtn').addEventListener('click', applyWaitingUpdate);
    }
    if (el('applyUpdateModalBtn')) {
      el('applyUpdateModalBtn').addEventListener('click', applyWaitingUpdate);
    }

    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
      navigator.serviceWorker.addEventListener('controllerchange', function () {
        if (refreshing) return;
        refreshing = true;
        window.location.reload();
      });

      navigator.serviceWorker.register('./sw.js').then(function (reg) {
        swRegistration = reg;
        if (reg.waiting) {
          showUpdateReady(reg.waiting);
        }
        reg.addEventListener('updatefound', function () {
          var newWorker = reg.installing;
          if (!newWorker) return;
          newWorker.addEventListener('statechange', function () {
            if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
              showUpdateReady(newWorker);
            }
          });
        });
      }).catch(function () {});
    }

    if (el('checkUpdateBtn')) {
      el('checkUpdateBtn').addEventListener('click', async function () {
        var msgEl = el('updateStatusMsg');
        if (!swRegistration) {
          if (msgEl) {
            msgEl.textContent = 'Service Worker kører kun over HTTPS (GitHub Pages) eller localhost.';
            msgEl.style.color = '#94a3b8';
          }
          return;
        }
        if (msgEl) {
          msgEl.textContent = 'Søger efter ny version på serveren...';
          msgEl.style.color = '#94a3b8';
        }
        try {
          await swRegistration.update();
          if (swRegistration.waiting) {
            showUpdateReady(swRegistration.waiting);
          } else if (!swRegistration.installing && msgEl) {
            msgEl.textContent = 'Du kører allerede den nyeste version (v9.2.0).';
            msgEl.style.color = '#4ade80';
          }
        } catch (err) {
          if (msgEl) {
            msgEl.textContent = 'Kunne ikke tjekke opdatering (er du offline?).';
            msgEl.style.color = '#f59e0b';
          }
        }
      });
    }

    window.addEventListener('beforeinstallprompt', function (e) {
      e.preventDefault();
      deferredInstallPrompt = e;
      setInstallAvailable(true);
    });

    if (el('installPwaBtn')) {
      el('installPwaBtn').addEventListener('click', async function () {
        if (!deferredInstallPrompt) return;
        deferredInstallPrompt.prompt();
        await deferredInstallPrompt.userChoice;
        deferredInstallPrompt = null;
        setInstallAvailable(false);
      });
    }

    window.addEventListener('appinstalled', function () {
      deferredInstallPrompt = null;
      setInstallAvailable(false);
    });
  }

  // Init
  window.SRM.storage.loadSettings();
  el('exhaustStopWrap').style.opacity = el('stepPurpose').value === 'MAX' ? '1' : '0.45';
  setStatus(false, 'Klar – ikke forbundet');
  window.SRM.charts.updateTargetAccuracyUI(state);
  refreshTimeCard();
  window.SRM.charts.drawLiveChart(canvas, [], true, state);
  updateNavTestCount();
  checkCrashDraft();
  initPWA();
})();
