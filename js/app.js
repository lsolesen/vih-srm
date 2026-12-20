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
    activeTab: 'ERG',
    loadedWorkout: null,
    workoutActive: false,
    workoutBlockIdx: 0,
    workoutSecInBlock: 0,
    workoutTotalElapsedS: 0,
    workoutTimer: null,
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
    showHr: false,
    peakWatts: 0,
    best5sLive: 0,
    sampleHz: 0,
    hzTimestamps: [],

    recording: false,
    recStartTime: 0,
    lastDraftSaveMs: 0,
    draftFlushedIdx: 0,
    draftChunkSeq: 0,
    _draftSavePromise: null,
    currentTestName: '',
    currentTestType: 'GENERAL',
    samples: [],
    markers: [],
    graphData: [],

    stepActive: false,
    stepPreview: false,
    stageLiveStats: {},
    _lastStageStatMs: 0,
    _lastStageStatW: 0,
    _lastStageStatNum: 0,
    lastCompletedStepStages: false,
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
  var canvas = el('chart');
  var stepCanvas = el('stepCanvas');

  var wakeLockSentinel = null;

  async function syncWakeLock() {
    var shouldHold = Boolean(state.connected || state.recording);
    if (!('wakeLock' in navigator)) return;
    if (shouldHold) {
      if (wakeLockSentinel && !wakeLockSentinel.released) return;
      if (document.visibilityState === 'visible') {
        try {
          wakeLockSentinel = await navigator.wakeLock.request('screen');
        } catch (e) {}
      }
    } else if (wakeLockSentinel) {
      try { await wakeLockSentinel.release(); } catch (e) {}
      wakeLockSentinel = null;
    }
  }

  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && (state.connected || state.recording)) {
      syncWakeLock();
    }
  });

  function setStatus(connected, text) {
    state.connected = connected;
    el('connIdleGroup').style.display = connected ? 'none' : 'inline-flex';
    el('connActiveGroup').style.display = connected ? 'inline-flex' : 'none';
    el('statusDot').className = 'status-dot' + (connected ? ' on' : '');
    el('statusText').textContent = text;
    if (!connected) el('hzBadge').style.display = 'none';
    syncWakeLock();
  }

  function refreshTimeCard() {
    var recElapsed = state.recording ? Math.floor((Date.now() - state.recStartTime) / 1000) : 0;
    var anyProtocolActive = Boolean(state.stepActive || state.workoutActive || state.perfActive);
    if (el('recStopBtn')) {
      el('recStopBtn').disabled = !(state.recording || anyProtocolActive);
    }
    if (el('riderRecBadge')) {
      if (state.recording) {
        el('riderRecBadge').className = 'rider-rec-badge recording';
        el('riderRecBadge').innerHTML = '&#9679; OPTAGER (' + formatTime(recElapsed) + ')';
        if (el('riderRecToggleBtn')) {
          el('riderRecToggleBtn').innerHTML = '&#9632; Stop &amp; Gem';
          el('riderRecToggleBtn').className = 'btn-warn';
        }
      } else if (anyProtocolActive) {
        el('riderRecBadge').className = 'rider-rec-badge idle';
        el('riderRecBadge').innerHTML = '&#9654; PROTOKOL AKTIV (UDEN OPT.)';
        if (el('riderRecToggleBtn')) {
          el('riderRecToggleBtn').innerHTML = '&#9632; Stop Protokol';
          el('riderRecToggleBtn').className = 'btn-warn';
        }
      } else {
        el('riderRecBadge').className = 'rider-rec-badge idle';
        el('riderRecBadge').innerHTML = '&#9679; IKKE OPTAGER';
        if (el('riderRecToggleBtn')) {
          el('riderRecToggleBtn').innerHTML = '&#9679; Start Optagelse';
          el('riderRecToggleBtn').className = 'btn-danger';
        }
      }
    }
    var timeRunning = Boolean(state.recording || state.stepActive || state.workoutActive || state.perfActive || state.sprintActive);
    if (el('addMarkerBtn')) el('addMarkerBtn').disabled = !timeRunning;
    if (el('riderMarkerBtn')) el('riderMarkerBtn').disabled = !timeRunning;

    if (el('stepCadencePill') && !state.workoutActive) {
      el('stepCadencePill').style.display = 'none';
    }
    if (el('mCadSub') && !state.workoutActive) {
      el('mCadSub').classList.remove('has-target-rpm');
    }

    if (state.workoutActive && state.loadedWorkout) {
      var curBlk = state.loadedWorkout.blocks[state.workoutBlockIdx];
      var nextBlk = state.loadedWorkout.blocks[state.workoutBlockIdx + 1] || null;
      var leftBlk = curBlk ? Math.max(0, curBlk.durationSec - state.workoutSecInBlock) : 0;
      el('mTimeLabel').textContent = 'Protokol (' + (state.workoutBlockIdx + 1) + '/' + state.loadedWorkout.blocks.length + ')';
      el('mTime').textContent = formatTime(leftBlk);
      el('mTimeSub').textContent = curBlk ? (curBlk.label + (curBlk.cadence ? (' • Mål: ' + curBlk.cadence + ' RPM') : '')) : '';
      if (el('mCadSub') && curBlk) {
        if (curBlk.cadence) {
          var cadDiff = state.connected && state.cadence > 10 ? (state.cadence - curBlk.cadence) : null;
          var diffStr = cadDiff !== null ? (' (' + (cadDiff > 0 ? '+' : '') + cadDiff + ')') : '';
          el('mCadSub').textContent = 'MÅL: ' + curBlk.cadence + ' RPM' + diffStr;
          el('mCadSub').classList.add('has-target-rpm');
        } else {
          el('mCadSub').textContent = ' ';
          el('mCadSub').classList.remove('has-target-rpm');
        }
      }
      if (el('stepCadencePill')) {
        if (curBlk && curBlk.cadence) {
          var nextRpmTxt = (leftBlk <= 10 && nextBlk && nextBlk.cadence && nextBlk.cadence !== curBlk.cadence)
            ? ('  →  Næste: ' + nextBlk.cadence + ' RPM om ' + leftBlk + 's')
            : '';
          el('stepCadencePill').textContent = 'MÅL-KADENCE: ' + curBlk.cadence + ' RPM' + nextRpmTxt;
          el('stepCadencePill').style.display = 'inline-flex';
        } else {
          el('stepCadencePill').style.display = 'none';
        }
      }
    } else if (state.perfActive) {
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

    function calcBufferTimeWeighted(cutoffMs) {
      var buf = state.rollingBuffer;
      var nBuf = buf.length;
      if (nBuf === 0) return { avg: state.wattsRaw, spanMs: 0, cnt: 0 };
      var startIdx = nBuf - 1;
      while (startIdx > 0 && buf[startIdx - 1].t >= cutoffMs) startIdx--;
      var cnt = nBuf - startIdx;
      if (cnt <= 1) return { avg: buf[nBuf - 1].w, spanMs: 0, cnt: cnt };

      var eSum = 0, dtSum = 0, arithSum = buf[startIdx].w;
      for (var bi = startIdx + 1; bi < nBuf; bi++) {
        var dt = (buf[bi].t - buf[bi - 1].t) / 1000;
        arithSum += buf[bi].w;
        if (dt > 0 && dt <= 3.0) {
          eSum += 0.5 * (buf[bi - 1].w + buf[bi].w) * dt;
          dtSum += dt;
        }
      }
      var avgVal = dtSum > 0.05 ? (eSum / dtSum) : (arithSum / cnt);
      return { avg: avgVal, spanMs: buf[nBuf - 1].t - buf[startIdx].t, cnt: cnt };
    }

    var winSec = Number(el('rollingWindowSelect').value) || 3;
    if (winSec <= 1) {
      state.wattsDisplay = state.wattsRaw;
      el('mWattLabel').textContent = 'Watt (Rå live)';
    } else {
      var rw = calcBufferTimeWeighted(now - winSec * 1000);
      state.wattsDisplay = Math.round(rw.avg);
      el('mWattLabel').textContent = 'Watt (' + winSec + 's gns.)';
    }

    var r5 = calcBufferTimeWeighted(now - 5000);
    if (r5.cnt >= 3 && r5.spanMs >= 4400) {
      var cur5 = Math.round(r5.avg);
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

    updateErgLockButtonUI(false);
    window.SRM.charts.updateTargetAccuracyUI(state);
    refreshTimeCard();

    var isIdle = state.cadence < 1 && state.raw13b === 0;
    if (isIdle) el('rawIdle').textContent = state.raw13a;

    // Opsaml løbende tidsvægtet gennemsnitswatt pr. trin til live visning direkte i trappeprofilen
    var activeStageNum = state.stepActive ? state.stepStage : (state.workoutActive ? (state.workoutBlockIdx + 1) : 0);
    if (activeStageNum > 0) {
      if (!state.stageLiveStats) state.stageLiveStats = {};
      if (!state.stageLiveStats[activeStageNum]) {
        state.stageLiveStats[activeStageNum] = { e: 0, dt: 0, sum: 0, n: 0 };
      }
      var stAcc = state.stageLiveStats[activeStageNum];
      stAcc.sum += wattsFloat;
      stAcc.n += 1;
      if (state._lastStageStatNum === activeStageNum && state._lastStageStatMs > 0) {
        var dtSt = (now - state._lastStageStatMs) / 1000;
        if (dtSt > 0 && dtSt <= 3.5) {
          stAcc.e += 0.5 * (state._lastStageStatW + wattsFloat) * dtSt;
          stAcc.dt += dtSt;
        }
      }
      state._lastStageStatNum = activeStageNum;
      state._lastStageStatMs = now;
      state._lastStageStatW = wattsFloat;
    } else {
      state._lastStageStatNum = 0;
      state._lastStageStatMs = 0;
    }

    var pendingMarker = state._pendingMarkerLabel || '';
    state._pendingMarkerLabel = '';

    var sample = {
      timestamp_ms: now,
      elapsed_s: state.recording ? ((now - state.recStartTime) / 1000).toFixed(2) : '0.00',
      step_elapsed_s: state.stepActive ? state.stepSecElapsedInStage : (state.workoutActive ? state.workoutSecInBlock : ''),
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
      stage: state.stepActive ? state.stepStage : (state.workoutActive ? (state.workoutBlockIdx + 1) : ''),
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
        flushDraftChunk();
      }
    }

    state.graphData.push({
      w: state.wattsDisplay,
      c: state.cadence,
      hr: state.hrBpm || 0,
      t: state.mode === 'ERG' ? state.targetWatts : 0,
      marker: false
    });
    var maxPoints = window.SRM.protocol.isTurboPollingMode(state) ? 260 : 180;
    while (state.graphData.length > maxPoints) state.graphData.shift();
    window.SRM.charts.scheduleLiveChartDraw(canvas, state.graphData, true, state);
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
    var hasBadLink = Boolean(state.qc.recFlags && state.qc.recFlags.LOW_LINK_QUALITY);
    var missCount = 0;
    for (var qi = 0; qi < state.samples.length; qi++) {
      if (state.samples[qi].comms_ok === false) missCount++;
    }
    var missRatio = state.samples.length > 0 ? (missCount / state.samples.length) : 0;
    var qcStatus = (hasBadLink || missRatio > 0.15)
      ? 'FEJL'
      : (state.qc.recWarnings === 0 ? 'OK' : 'ADVARSEL');

    return {
      name: state.currentTestName,
      testType: state.currentTestType,
      athleteWeight: meta.athleteWeight,
      ftpWatts: el('ftpInput') ? (Number(el('ftpInput').value) || 250) : 250,
      calibration: {
        labelSlopeHzNm: el('labelSlope') ? (Number(el('labelSlope').value) || 20.82) : 20.82,
        wattScale: el('wattScale') ? (Number(el('wattScale').value) || 1.0) : 1.0,
        cadenceDivisor: el('cadDiv') ? (Number(el('cadDiv').value) || 32) : 32,
        storedZeroOffsetHz: state.storedZo || 0,
        liveZeroOffsetHz: state.liveZo || 0
      },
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

  function flushDraftChunk() {
    if (!state.recording) return;
    var newSamples = state.samples.slice(state.draftFlushedIdx);
    state.draftFlushedIdx = state.samples.length;
    state.draftChunkSeq = (state.draftChunkSeq || 0) + 1;

    var metaObj = {
      name: state.currentTestName,
      testType: state.currentTestType,
      athleteWeight: Number(el('athleteWeight').value) || 75,
      createdAt: state.recStartTime,
      stepConfig: {
        startW: Number(el('stepStart').value) || 100,
        incW: Number(el('stepInc').value) || 30,
        durS: Number(el('stepDur').value) || 180
      },
      finalStage: state.stepStage,
      finalSecInStage: state.stepSecElapsedInStage,
      markers: state.markers.slice(),
      qcWarnings: state.qc.recWarnings,
      qcFlags: Object.keys(state.qc.recFlags)
    };
    state._draftSavePromise = window.SRM.storage.appendDraftChunk(metaObj, newSamples, state.draftChunkSeq);
  }

  function hidePreviousTestBanner(resetGraph) {
    if (el('liveResultBanner')) el('liveResultBanner').style.display = 'none';
    if (el('liveResultGrid')) el('liveResultGrid').innerHTML = '';
    if (el('liveResultStages')) el('liveResultStages').innerHTML = '';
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
    state.draftFlushedIdx = 0;
    state.draftChunkSeq = 0;
    state._draftSavePromise = window.SRM.storage.clearActiveDraft();
    state.recording = true;
    syncWakeLock();
    state.qc.recWarnings = 0;
    state.qc.recFlags = {};

    el('sampleCount').textContent = '0';
    el('markerCount').textContent = '0';
    updateMarkerButtonsUI('');
    el('qcWarnCount').textContent = '0';
    el('recStartBtn').disabled = true;
    el('recStopBtn').disabled = false;
    el('addMarkerBtn').disabled = false;
    el('exportLiveFitBtn').disabled = true;
    el('exportLiveJsonBtn').disabled = true;
    el('exportLiveCsvBtn').disabled = true;
    el('recStateHint').textContent = '(● Optager: ' + state.currentTestName + ')';
    el('recStateHint').style.color = '#4ade80';
    refreshTimeCard();
  }

  async function stopUserSessionAndSave() {
    // Sikrer at klik på "Stop & Gem" (eller Mellemrum) også stopper en aktiv Trappetest/Protokol, så uret ALDRIG kører videre i baggrunden!
    if (state.stepActive) {
      var finalStage = state.stepStage;
      var finalSec = state.stepSecElapsedInStage;
      var startW = Number(el('stepStart').value) || 100;
      var incW = Number(el('stepInc').value) || 30;
      var durS = Math.max(5, Number(el('stepDur').value) || 180);
      await stopStepTest(false, el('stepPurpose').value === 'MAX');
      if (state.recording) {
        return await stopAndSaveRecording({
          finalStage: finalStage,
          finalSecInStage: finalSec,
          stepConfig: { startW: startW, incW: incW, durS: durS }
        });
      }
      return null;
    }
    if (state.workoutActive) {
      await stopWorkout(false);
      if (state.recording) return await stopAndSaveRecording();
      return null;
    }
    if (state.perfActive) {
      if (state.perfTimer) clearInterval(state.perfTimer);
      state.perfTimer = null;
      state.perfActive = false;
      state.perfLeadInLeft = 0;
      el('abortPerfBtn').disabled = true;
      el('start6sBtn').disabled = false;
      el('startWingateBtn').disabled = false;
      el('start5mBtn').disabled = false;
      var rPerf = state.recording ? await stopAndSaveRecording() : null;
      refreshTimeCard();
      return rPerf;
    }
    if (state.sprintActive) {
      if (state.sprintTimer) clearInterval(state.sprintTimer);
      state.sprintTimer = null;
      state.sprintActive = false;
      el('sprintCountdown').textContent = 'STOPPET';
    }
    var rGen = state.recording ? await stopAndSaveRecording() : null;
    refreshTimeCard();
    return rGen;
  }

  async function stopAndSaveRecording(extraMeta) {
    if (!state.recording) return null;
    state.recording = false;
    syncWakeLock();
    el('recStartBtn').disabled = false;
    el('recStopBtn').disabled = true;
    el('addMarkerBtn').disabled = true;
    el('recStateHint').textContent = '(Gemt under Tests)';
    el('recStateHint').style.color = 'var(--muted)';
    refreshTimeCard();

    if (state._draftSavePromise) {
      try { await state._draftSavePromise; } catch (e) {}
      state._draftSavePromise = null;
    }
    await window.SRM.storage.clearActiveDraft();

    if (state.samples.length > 0) {
      el('exportLiveFitBtn').disabled = false;
      el('exportLiveJsonBtn').disabled = false;
      el('exportLiveCsvBtn').disabled = false;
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
    if (el('liveResultStages')) {
      el('liveResultStages').innerHTML = window.SRM.metrics.renderStagesTableHtml(record.summary.stages);
    }
  }

  var _markerFlashTimer = null;

  function updateMarkerButtonsUI(flashText) {
    var cnt = state.markers.length;
    var normalLabel = cnt > 0 ? ('+ Markør (M) • ' + cnt) : '+ Markør (M)';
    var riderLabel = cnt > 0 ? ('+ Markør (' + cnt + ')') : '+ Markør';
    if (el('addMarkerBtn')) {
      el('addMarkerBtn').textContent = flashText || normalLabel;
      el('addMarkerBtn').classList.toggle('marker-flash', Boolean(flashText));
    }
    if (el('riderMarkerBtn')) {
      el('riderMarkerBtn').textContent = flashText || riderLabel;
      el('riderMarkerBtn').classList.toggle('marker-flash', Boolean(flashText));
    }
  }

  function addMarker(customLabel) {
    var timeRunning = Boolean(state.recording || state.stepActive || state.workoutActive || state.perfActive || state.sprintActive);
    if (!timeRunning) return;

    var elapsedNum = 0;
    if (state.recording) elapsedNum = (Date.now() - state.recStartTime) / 1000;
    else if (state.stepActive) elapsedNum = state.stepTotalElapsedS;
    else if (state.workoutActive) elapsedNum = state.workoutTotalElapsedS;
    else if (state.perfActive) elapsedNum = state.perfElapsedMs / 1000;
    else if (state.sprintActive) elapsedNum = Math.max(0, state.sprintTotalS - state.sprintLeftS);

    var elapsed = elapsedNum.toFixed(1);
    var mNum = state.markers.length + 1;
    var shortLbl = customLabel ? String(customLabel).split('@')[0] : ('M' + mNum);
    var lbl = customLabel || (shortLbl + '@' + elapsed + 's');

    state.markers.push({ elapsed_s: elapsed, label: lbl, watts: state.wattsRaw, stage: state.stepStage || '' });
    if (el('markerCount')) el('markerCount').textContent = state.markers.length;

    // Gem markøren i det seneste sample hvis optagelse kører og data lige er landet, ellers på næste sample
    if (state.recording) {
      if (state.samples.length > 0 && !state.samples[state.samples.length - 1].marker && (Date.now() - state.samples[state.samples.length - 1].timestamp_ms) < 1200) {
        state.samples[state.samples.length - 1].marker = lbl;
      } else {
        state._pendingMarkerLabel = lbl;
      }
    }

    // Tegn straks markøren på live-grafen (uden at vente på næste serielle pakke!)
    if (state.graphData.length > 0 && !state.graphData[state.graphData.length - 1].marker) {
      state.graphData[state.graphData.length - 1].marker = shortLbl;
    } else {
      state.graphData.push({
        w: state.wattsDisplay || 0,
        c: state.cadence || 0,
        hr: state.hrBpm || 0,
        t: state.mode === 'ERG' ? state.targetWatts : 0,
        marker: shortLbl
      });
    }
    window.SRM.charts.drawLiveChart(canvas, state.graphData, true, state);

    // Tydelig visuel kvittering på begge markør-knapper
    if (_markerFlashTimer) clearTimeout(_markerFlashTimer);
    updateMarkerButtonsUI('✓ ' + shortLbl + ' sat');
    _markerFlashTimer = setTimeout(function () {
      updateMarkerButtonsUI('');
    }, 1100);

    playBeep(1100, 90, 'triangle');
  }

  function selectControlTab(tabName) {
    state.activeTab = tabName;
    el('tabErg').classList.toggle('active', tabName === 'ERG');
    el('tabStep').classList.toggle('active', tabName === 'STEP');
    el('tabImport').classList.toggle('active', tabName === 'IMPORT');
    el('tabPerf').classList.toggle('active', tabName === 'PERF');
    el('tabManual').classList.toggle('active', tabName === 'MANUAL');
    el('tabFree').classList.toggle('active', tabName === 'FREE');

    el('panelErg').style.display = tabName === 'ERG' ? 'block' : 'none';
    el('panelStep').style.display = tabName === 'STEP' ? 'block' : 'none';
    el('panelImport').style.display = tabName === 'IMPORT' ? 'block' : 'none';
    el('panelPerf').style.display = tabName === 'PERF' ? 'block' : 'none';
    el('panelManual').style.display = tabName === 'MANUAL' ? 'block' : 'none';
    el('panelFree').style.display = tabName === 'FREE' ? 'block' : 'none';

    if (tabName === 'IMPORT') {
      if (!window.SRM.charts.drawWorkoutProfile(stepCanvas, state)) {
        el('stepVisualWrap').style.display = 'none';
      }
    } else if (tabName === 'STEP') {
      applyMode('ERG', true);
      window.SRM.charts.drawStepStaircase(stepCanvas, state);
    } else {
      applyMode(tabName, true);
    }
  }

  function applyMode(mode, keepTab) {
    state.mode = mode;
    state.modeChanged = true;
    state.brakeIsIdle = true;

    if (!keepTab) {
      state.activeTab = mode;
      el('tabErg').classList.toggle('active', mode === 'ERG');
      el('tabStep').classList.toggle('active', false);
      el('tabImport').classList.toggle('active', false);
      el('tabPerf').classList.toggle('active', mode === 'PERF');
      el('tabManual').classList.toggle('active', mode === 'MANUAL');
      el('tabFree').classList.toggle('active', mode === 'FREE');

      el('panelErg').style.display = mode === 'ERG' ? 'block' : 'none';
      el('panelStep').style.display = 'none';
      el('panelImport').style.display = 'none';
      el('panelPerf').style.display = mode === 'PERF' ? 'block' : 'none';
      el('panelManual').style.display = mode === 'MANUAL' ? 'block' : 'none';
      el('panelFree').style.display = mode === 'FREE' ? 'block' : 'none';
    }

    if (!keepTab && state.workoutActive) stopWorkout(false);
    if (mode !== 'ERG' && state.stepActive) stopStepTest(false, false);
    if (mode !== 'PERF' && state.perfActive) abortPerfProtocol();

    el('mTarget').textContent = mode === 'ERG' ? state.targetWatts : (mode === 'MANUAL' ? ('B' + state.manualBrake) : (mode === 'PERF' ? 'MAX' : 'FRI'));
    el('mStageSub').textContent = mode === 'ERG' ? 'Fast mål' : (mode === 'PERF' ? 'All-Out Protokol' : (mode === 'MANUAL' ? 'Fast bremse' : 'Fri Turbo'));

    window.SRM.charts.updateTargetAccuracyUI(state);
    refreshTimeCard();
    if (!window.SRM.charts.drawWorkoutProfile(stepCanvas, state)) {
      window.SRM.charts.drawStepStaircase(stepCanvas, state);
    }
    window.SRM.charts.drawLiveChart(canvas, state.graphData, true, state);
  }

  var _ergLockFlashTimer = null;

  function updateErgLockButtonUI(justClicked) {
    var btn = el('applyWattBtn');
    var inp = el('manualWatt');
    if (!btn || !inp) return;
    var typedW = Math.max(20, Math.min(1500, Math.round(Number(inp.value) || state.targetWatts)));
    var isFreeErg = (state.mode === 'ERG') && !state.stepActive && !state.workoutActive;
    var isDirty = !isFreeErg || (typedW !== state.targetWatts);

    if (justClicked) {
      if (_ergLockFlashTimer) clearTimeout(_ergLockFlashTimer);
      btn.className = 'btn-success erg-watt-locked erg-lock-flash';
      btn.textContent = '✓ Låst på ' + state.targetWatts + ' W';
      _ergLockFlashTimer = setTimeout(function () {
        btn.classList.remove('erg-lock-flash');
        updateErgLockButtonUI(false);
      }, 900);
      return;
    }

    if (isDirty) {
      btn.className = 'btn-warn';
      btn.textContent = state.stepActive
        ? ('Stop trappe & Lås ' + typedW + ' W')
        : (state.workoutActive ? ('Stop protokol & Lås ' + typedW + ' W') : ('Lås ' + typedW + ' W'));
    } else {
      btn.className = 'btn-success erg-watt-locked';
      btn.textContent = '✓ Låst: ' + state.targetWatts + ' W';
    }
  }

  function lockManualErgWatts(w, customLabel) {
    // Hvis en trappetest eller protokol kører i baggrunden, stoppes den rent (uden auto-nedkøling til 50W), så den ALDRIG overtager målwatt senere!
    if (state.stepActive) {
      stopStepTest(false, false);
    }
    if (state.workoutActive) {
      stopWorkout(false);
    }
    if (state.perfActive) {
      abortPerfProtocol();
    }
    if (state.mode !== 'ERG') {
      applyMode('ERG', true);
    }
    setTargetWatts(w);
    el('mStageSub').textContent = customLabel || ('Fast mål låst (' + state.targetWatts + ' W)');
    updateErgLockButtonUI(true);
    refreshTimeCard();
    if (!window.SRM.charts.drawWorkoutProfile(stepCanvas, state)) {
      window.SRM.charts.drawStepStaircase(stepCanvas, state);
    }
  }

  function setTargetWatts(w) {
    var nextW = Math.max(20, Math.min(1500, Math.round(w)));
    if (nextW !== state.targetWatts) {
      state.ergLockedBrake = 0;
      state.ergAnchorCad = 0;
      state.ergAnchorFly = 0;
      state.ergSteadyCount = 0;
      state._ergCadShiftTicks = 0;
    }
    if (Math.abs(nextW - state.targetWatts) >= 15) {
      // Bevar 75% af lært fin-trim ved normale +30W trappetrin, så næste trin rammer hurtigt
      var keepFrac = Math.abs(nextW - state.targetWatts) <= 45 ? 0.75 : 0.45;
      state.ergITrim = Math.round((state.ergITrim || 0) * keepFrac);
    }
    state.targetWatts = nextW;
    el('manualWatt').value = state.targetWatts;
    if (state.mode === 'ERG') el('mTarget').textContent = state.targetWatts;
    updateErgLockButtonUI(false);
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

    state.lastCompletedStepStages = Boolean(finalStage >= 1 && state.stageLiveStats && Object.keys(state.stageLiveStats).length > 0);
    state.stepStage = 0;
    state.stepSecElapsedInStage = 0;
    state.stepTotalElapsedS = 0;
    state._lastStageStatNum = 0;
    state._lastStageStatMs = 0;

    if (switchToCooldown) {
      setTargetWatts(50);
      el('mStageSub').textContent = 'Nedkøling (50 W)';
      playBeep(520, 400, 'sine');
    } else if (state.mode === 'ERG') {
      el('mStageSub').textContent = 'Fast mål (' + state.targetWatts + ' W)';
    }

    updateErgLockButtonUI(false);
    refreshTimeCard();
    if (state.lastCompletedStepStages && el('stepBannerInfo')) {
      el('stepBannerInfo').textContent = 'Trappetest afsluttet – gennemsnitswatt pr. trin vises i søjlerne herunder';
    }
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
    if (state.workoutActive) stopWorkout(false);
    if (state.perfActive) abortPerfProtocol();
    hidePreviousTestBanner(true);
    if (state.mode !== 'ERG') applyMode('ERG', true);
    var startW = Number(el('stepStart').value) || 100;
    var incW = Number(el('stepInc').value) || 30;
    var durS = Math.max(5, Number(el('stepDur').value) || 180);
    var maxStages = Math.max(2, Number(el('stepCount').value) || 7);
    var isMaxPurpose = el('stepPurpose').value === 'MAX';

    state.stepActive = true;
    state.lastCompletedStepStages = false;
    state.stageLiveStats = {};
    state._lastStageStatNum = 0;
    state._lastStageStatMs = 0;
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
    if (state.workoutActive) stopWorkout(false);
    if (state.stepActive) stopStepTest(false, false);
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


  function loadParsedWorkout(wk) {
    if (!wk || !wk.blocks || wk.blocks.length === 0) {
      window.SRM.utils.showError('Kunne ikke finde nogen gyldige blokke i træningen.');
      return;
    }
    window.SRM.utils.showError('');
    state.loadedWorkout = wk;
    var totS = window.SRM.workout.totalDurationSec(wk);
    el('workoutLoadedInfo').innerHTML =
      '<strong style="color:#4ade80;">Indlæst: ' + escapeHtml(wk.name) + '</strong> (' +
      escapeHtml(wk.format) + ' &bull; ' + wk.blocks.length + ' blokke &bull; ' + formatTime(totS) + ')';
    el('workoutToggleBtn').disabled = false;
    window.SRM.charts.drawWorkoutProfile(stepCanvas, state);
  }

  function applyWorkoutBlock(idx) {
    if (!state.loadedWorkout || !state.loadedWorkout.blocks[idx]) return;
    var blk = state.loadedWorkout.blocks[idx];
    if (blk.mode === 'MANUAL') {
      state.manualBrake = blk.brake || 1500;
      el('manualBrakeSlider').value = state.manualBrake;
      el('manualBrakeVal').textContent = state.manualBrake;
      if (state.mode !== 'MANUAL') applyMode('MANUAL', true);
      else el('mTarget').textContent = 'B' + state.manualBrake;
    } else if (blk.mode === 'FREE') {
      if (state.mode !== 'FREE') applyMode('FREE', true);
    } else {
      if (state.mode !== 'ERG') applyMode('ERG', true);
      setTargetWatts(blk.startW);
    }
    el('mStageSub').textContent = blk.label || ('Blok ' + (idx + 1));
    if (el('mCadSub')) el('mCadSub').textContent = blk.cadence ? ('Mål: ' + blk.cadence + ' RPM') : '\u00a0';
    var totS = window.SRM.workout.totalDurationSec(state.loadedWorkout);
    el('stepBannerInfo').textContent =
      'Tid ' + formatTime(state.workoutTotalElapsedS) + ' / ' + formatTime(totS) +
      ' • Blok ' + (idx + 1) + '/' + state.loadedWorkout.blocks.length + ' (' + blk.label +
      (blk.cadence ? (' • ' + blk.cadence + ' RPM') : '') + ')';
    window.SRM.charts.drawWorkoutProfile(stepCanvas, state);
    refreshTimeCard();
  }

  async function stopWorkout(autoSave) {
    if (state.workoutTimer) clearInterval(state.workoutTimer);
    state.workoutTimer = null;
    state.workoutActive = false;
    el('workoutToggleBtn').textContent = 'Start Protokol';
    el('workoutToggleBtn').className = 'btn-success';
    el('workoutNextBtn').disabled = true;
    state._lastStageStatNum = 0;
    state._lastStageStatMs = 0;
    if (el('mCadSub')) { el('mCadSub').textContent = '\u00a0'; el('mCadSub').classList.remove('has-target-rpm'); }
    if (el('stepCadencePill')) el('stepCadencePill').style.display = 'none';
    updateErgLockButtonUI(false);
    if (autoSave && el('autoRecWorkout').checked && state.recording) {
      await stopAndSaveRecording();
    }
    playBeep(520, 380, 'triangle');
    window.SRM.charts.drawWorkoutProfile(stepCanvas, state);
    refreshTimeCard();
  }

  function advanceWorkoutBlock() {
    if (!state.workoutActive || !state.loadedWorkout) return;
    if (state.workoutBlockIdx + 1 >= state.loadedWorkout.blocks.length) {
      stopWorkout(true);
      return;
    }
    state.workoutBlockIdx++;
    state.workoutSecInBlock = 0;
    playBeep(980, 180, 'sine');
    applyWorkoutBlock(state.workoutBlockIdx);
  }

  function toggleWorkout() {
    if (state.workoutActive) {
      stopWorkout(true);
      return;
    }
    if (!state.loadedWorkout || !state.loadedWorkout.blocks.length) return;
    if (state.stepActive) stopStepTest(false, false);
    if (state.perfActive) abortPerfProtocol();
    hidePreviousTestBanner(true);
    state.workoutActive = true;
    state.lastCompletedStepStages = false;
    state.stageLiveStats = {};
    state._lastStageStatNum = 0;
    state._lastStageStatMs = 0;
    state.workoutBlockIdx = 0;
    state.workoutSecInBlock = 0;
    state.workoutTotalElapsedS = 0;

    if (el('autoRecWorkout').checked && !state.recording) {
      startRecording(state.loadedWorkout.name, 'WORKOUT');
    }

    el('workoutToggleBtn').textContent = 'Stop Protokol';
    el('workoutToggleBtn').className = 'btn-danger';
    el('workoutNextBtn').disabled = false;
    playBeep(880, 180, 'sine');
    applyWorkoutBlock(0);

    state.workoutTimer = setInterval(function () {
      if (!state.workoutActive || !state.loadedWorkout) return;
      state.workoutTotalElapsedS++;
      state.workoutSecInBlock++;
      var blk = state.loadedWorkout.blocks[state.workoutBlockIdx];

      // Linear ramp interpolation for ERG ramp blocks
      if (blk.mode === 'ERG' && blk.startW !== blk.endW && blk.durationSec > 1) {
        var frac = Math.min(1, state.workoutSecInBlock / blk.durationSec);
        setTargetWatts(blk.startW + (blk.endW - blk.startW) * frac);
      }

      var left = blk.durationSec - state.workoutSecInBlock;
      if (left === 10 && blk.durationSec >= 20) playBeep(660, 90, 'sine');
      if (left <= 3 && left > 0) playBeep(740, 80, 'sine');

      if (state.workoutSecInBlock >= blk.durationSec) {
        advanceWorkoutBlock();
        return;
      }
      var totS = window.SRM.workout.totalDurationSec(state.loadedWorkout);
      var leftInBlk = Math.max(0, blk.durationSec - state.workoutSecInBlock);
      el('stepBannerInfo').textContent =
        'Blok ' + (state.workoutBlockIdx + 1) + '/' + state.loadedWorkout.blocks.length +
        ': ' + blk.label + ' (' + formatTime(leftInBlk) + ' tilbage • Total ' +
        formatTime(state.workoutTotalElapsedS) + ' / ' + formatTime(totS) + ')';
      window.SRM.charts.drawWorkoutProfile(stepCanvas, state);
      refreshTimeCard();
    }, 1000);
  }


  function applyAppearanceUI() {
    if (window.SRM.charts.invalidateThemeCache) window.SRM.charts.invalidateThemeCache();
    var theme = document.documentElement.getAttribute('data-theme') || 'dark';
    var skin = document.documentElement.getAttribute('data-skin') || 'lab';
    var brand = (el('brandNameInput') && el('brandNameInput').value.trim()) || 'SRM Lab';

    if (el('brandTitleText')) el('brandTitleText').textContent = brand;
    if (el('themeToggleBtn')) el('themeToggleBtn').innerHTML = theme === 'dark' ? '&#9728;' : '&#9790;';
    if (el('themeDarkBtn')) el('themeDarkBtn').classList.toggle('active', theme === 'dark');
    if (el('themeLightBtn')) el('themeLightBtn').classList.toggle('active', theme === 'light');
    if (el('skinLabBtn')) el('skinLabBtn').classList.toggle('active', skin === 'lab');
    if (el('skinSrmBtn')) el('skinSrmBtn').classList.toggle('active', skin === 'srm');

    var metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      var bgCol = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() || '#0f172a';
      metaTheme.setAttribute('content', bgCol);
    }

    window.SRM.charts.drawLiveChart(canvas, state.graphData, true, state);
    if (!window.SRM.charts.drawWorkoutProfile(stepCanvas, state)) {
      window.SRM.charts.drawStepStaircase(stepCanvas, state);
    }
  }

  function applyShowHrUI() {
    state.showHr = el('showHrToggle') ? el('showHrToggle').checked : false;
    if (el('hrMetricCard')) {
      el('hrMetricCard').style.display = state.showHr ? 'block' : 'none';
    }
    window.SRM.charts.drawLiveChart(canvas, state.graphData, true, state);
  }

  async function renderRecentTests(all) {
    var sec = el('recentTestsSection');
    var listEl = el('recentTestsList');
    if (!sec || !listEl) return;
    if (!all || all.length === 0) {
      sec.style.display = 'none';
      listEl.innerHTML = '';
      return;
    }
    sec.style.display = 'block';
    var top3 = all.slice(0, 3);
    var html = '';
    for (var i = 0; i < top3.length; i++) {
      var t = top3[i];
      html += '<div class="recent-item">' +
        '<div class="recent-item-meta">' +
          '<strong>' + escapeHtml(t.name) + '</strong>' +
          '<span>' + t.durationS + 's &bull; Gns ' + t.avgWatts + ' W &bull; Peak ' + t.peakWatts + ' W</span>' +
        '</div>' +
        '<div class="recent-item-btns">' +
          '<button type="button" data-recent-action="fit" data-id="' + t.id + '">FIT</button>' +
          '<button type="button" data-recent-action="json" data-id="' + t.id + '">JSON</button>' +
          '<button type="button" data-recent-action="csv" data-id="' + t.id + '">CSV</button>' +
        '</div>' +
      '</div>';
    }
    listEl.innerHTML = html;
  }

  async function updateNavTestCount() {
    var all = await window.SRM.storage.getAllTestRecords();
    el('navTestCount').textContent = all.length;
    renderRecentTests(all);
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
          '<button type="button" data-action="fit" data-id="' + t.id + '">FIT</button>' +
          '<button type="button" data-action="json" data-id="' + t.id + '">JSON</button>' +
          '<button type="button" data-action="csv" data-id="' + t.id + '">CSV</button>' +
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

  el('recheckCalBtn').addEventListener('click', function () {
    if (state.connected && !state.simulating) {
      state.calWarnDismissed = false;
      state.pendingCalRecheck = true;
    }
  });
  el('dismissCalWarnBtn').addEventListener('click', function () {
    state.calWarnDismissed = true;
    el('calWarnBanner').style.display = 'none';
  });

  if (el('themeToggleBtn')) {
    el('themeToggleBtn').addEventListener('click', function () {
      var cur = document.documentElement.getAttribute('data-theme') || 'dark';
      document.documentElement.setAttribute('data-theme', cur === 'dark' ? 'light' : 'dark');
      applyAppearanceUI();
      window.SRM.storage.saveSettings();
    });
  }
  if (el('themeDarkBtn')) {
    el('themeDarkBtn').addEventListener('click', function () {
      document.documentElement.setAttribute('data-theme', 'dark');
      applyAppearanceUI();
      window.SRM.storage.saveSettings();
    });
  }
  if (el('themeLightBtn')) {
    el('themeLightBtn').addEventListener('click', function () {
      document.documentElement.setAttribute('data-theme', 'light');
      applyAppearanceUI();
      window.SRM.storage.saveSettings();
    });
  }
  if (el('skinLabBtn')) {
    el('skinLabBtn').addEventListener('click', function () {
      document.documentElement.setAttribute('data-skin', 'lab');
      applyAppearanceUI();
      window.SRM.storage.saveSettings();
    });
  }
  if (el('skinSrmBtn')) {
    el('skinSrmBtn').addEventListener('click', function () {
      document.documentElement.setAttribute('data-skin', 'srm');
      applyAppearanceUI();
      window.SRM.storage.saveSettings();
    });
  }
  if (el('brandNameInput')) {
    el('brandNameInput').addEventListener('input', function () {
      applyAppearanceUI();
    });
  }

  function setRiderMode(enable) {
    document.body.classList.toggle('rider-mode', enable);
    setTimeout(redrawAllVisibleCharts, 30);
    if (enable) {
      var docEl = document.documentElement;
      if (!document.fullscreenElement && docEl) {
        var req = docEl.requestFullscreen || docEl.webkitRequestFullscreen;
        if (req) {
          try {
            var p = req.call(docEl);
            if (p && typeof p.catch === 'function') p.catch(function () {});
          } catch (e) {}
        }
      }
    } else {
      if (document.fullscreenElement || document.webkitFullscreenElement) {
        var exit = document.exitFullscreen || document.webkitExitFullscreen;
        if (exit) {
          try {
            var pe = exit.call(document);
            if (pe && typeof pe.catch === 'function') pe.catch(function () {});
          } catch (e) {}
        }
      }
    }
  }

  function redrawAllVisibleCharts() {
    window.SRM.charts.drawLiveChart(canvas, state.graphData, true, state);
    if (!window.SRM.charts.drawWorkoutProfile(stepCanvas, state)) {
      window.SRM.charts.drawStepStaircase(stepCanvas, state);
    }
    if (activeDetailTest && el('selectedTestDetail') && el('selectedTestDetail').style.display !== 'none') {
      var dSeries = [];
      for (var k = 0; k < activeDetailTest.samples.length; k++) {
        var s = activeDetailTest.samples[k];
        dSeries.push({ w: Number(s.watts) || 0, c: Number(s.cadence_est) || 0, hr: Number(s.hr_bpm) || 0, t: Number(s.target_watts) || 0, marker: s.marker ? String(s.marker).split('@')[0] : '' });
      }
      window.SRM.charts.drawLiveChart(el('detailChart'), dSeries, false, state);
    }
  }

  var _resizeRaf = false;
  window.addEventListener('resize', function () {
    if (_resizeRaf) return;
    _resizeRaf = true;
    var raf = window.requestAnimationFrame || function (cb) { return setTimeout(cb, 16); };
    raf(function () {
      _resizeRaf = false;
      redrawAllVisibleCharts();
    });
  });

  document.addEventListener('fullscreenchange', function () {
    if (!document.fullscreenElement && document.body.classList.contains('rider-mode')) {
      document.body.classList.remove('rider-mode');
    }
    setTimeout(redrawAllVisibleCharts, 40);
  });

  el('riderModeBtn').addEventListener('click', function () {
    setRiderMode(!document.body.classList.contains('rider-mode'));
  });
  el('exitRiderBtn').addEventListener('click', function () {
    setRiderMode(false);
  });
  if (el('riderRecToggleBtn')) {
    el('riderRecToggleBtn').addEventListener('click', function () {
      if (state.recording || state.stepActive || state.workoutActive || state.perfActive) stopUserSessionAndSave();
      else startRecording('Test', 'GENERAL');
    });
  }
  if (el('riderMarkerBtn')) {
    el('riderMarkerBtn').addEventListener('click', function () { addMarker(); });
  }

  el('soundToggleBtn').addEventListener('click', function () {
    var next = !window.SRM.audio.isEnabled();
    window.SRM.audio.setEnabled(next);
    el('soundToggleBtn').innerHTML = next ? '&#128266;' : '&#128263;';
    window.SRM.storage.saveSettings();
    if (next) playBeep(880, 90, 'sine');
  });

  el('athleteWeight').addEventListener('change', window.SRM.storage.saveSettings);
  el('rollingWindowSelect').addEventListener('change', window.SRM.storage.saveSettings);
  if (el('ftpInput')) {
    el('ftpInput').addEventListener('change', window.SRM.storage.saveSettings);
  }
  if (el('showHrToggle')) {
    el('showHrToggle').addEventListener('change', function () {
      applyShowHrUI();
      window.SRM.storage.saveSettings();
    });
  }
  if (el('seeAllTestsLink')) {
    el('seeAllTestsLink').addEventListener('click', function () { switchView('tests'); });
  }
  if (el('recentTestsList')) {
    el('recentTestsList').addEventListener('click', async function (e) {
      var btn = e.target;
      if (!btn || !btn.getAttribute) return;
      var act = btn.getAttribute('data-recent-action');
      if (!act) return;
      var id = Number(btn.getAttribute('data-id'));
      var all = await window.SRM.storage.getAllTestRecords();
      for (var i = 0; i < all.length; i++) {
        if (all[i].id === id) {
          var safe = (all[i].name || 'srm-test').replace(/[^a-zA-Z0-9_-]+/g, '-');
          if (act === 'fit') window.SRM.exporter.downloadFIT(safe + '.fit', all[i]);
          else if (act === 'json') window.SRM.exporter.downloadTestJSON(safe + '.json', all[i]);
          else if (act === 'csv') window.SRM.exporter.downloadCSV(safe + '.csv', all[i].samples);
          break;
        }
      }
    });
  }

  el('tabErg').addEventListener('click', function () { selectControlTab('ERG'); });
  el('tabStep').addEventListener('click', function () { selectControlTab('STEP'); });
  el('tabImport').addEventListener('click', function () { selectControlTab('IMPORT'); });
  el('tabPerf').addEventListener('click', function () { selectControlTab('PERF'); });
  el('tabManual').addEventListener('click', function () { selectControlTab('MANUAL'); });
  el('tabFree').addEventListener('click', function () { selectControlTab('FREE'); });

  el('importWorkoutFileBtn').addEventListener('click', function () { el('importWorkoutFile').click(); });
  el('importWorkoutFile').addEventListener('change', async function (e) {
    if (!e.target.files || !e.target.files[0]) return;
    var f = e.target.files[0];
    try {
      var txt = await f.text();
      el('workoutTextInput').value = txt;
      var wk = window.SRM.workout.parseWorkoutAuto(txt, f.name, Number(el('ftpInput').value) || 250);
      loadParsedWorkout(wk);
    } catch (err) {
      window.SRM.utils.showError('Import-fejl: ' + err.message);
    }
    e.target.value = '';
  });

  el('parseWorkoutTextBtn').addEventListener('click', function () {
    try {
      var wk = window.SRM.workout.parseWorkoutAuto(el('workoutTextInput').value, 'Tekst-protokol', Number(el('ftpInput').value) || 250);
      loadParsedWorkout(wk);
    } catch (err) {
      window.SRM.utils.showError('Parse-fejl: ' + err.message);
    }
  });

  el('loadCalManualBtn').addEventListener('click', function () {
    var p = window.SRM.workout.PRESETS.cal_manual;
    el('workoutTextInput').value = p.text;
    loadParsedWorkout(window.SRM.workout.parseWorkoutAuto(p.text, p.name, Number(el('ftpInput').value) || 250));
  });

  el('loadCalErgBtn').addEventListener('click', function () {
    var p = window.SRM.workout.PRESETS.cal_erg;
    el('workoutTextInput').value = p.text;
    loadParsedWorkout(window.SRM.workout.parseWorkoutAuto(p.text, p.name, Number(el('ftpInput').value) || 250));
  });

  el('workoutToggleBtn').addEventListener('click', toggleWorkout);
  el('workoutNextBtn').addEventListener('click', advanceWorkoutBlock);

  el('perfLoadMode').addEventListener('change', function () {
    el('perfBrakeVal').style.display = el('perfLoadMode').value === 'TORQUE' ? 'inline-block' : 'none';
    state.modeChanged = true;
  });
  el('perfBrakeVal').addEventListener('change', function () { state.modeChanged = true; });

  el('start6sBtn').addEventListener('click', function () { startPerfProtocol('PEAK_6S', 6, '6s Peak Power'); });
  el('startWingateBtn').addEventListener('click', function () { startPerfProtocol('WINGATE_30', 30, '30s Wingate'); });
  el('start5mBtn').addEventListener('click', function () { startPerfProtocol('ALLOUT_5M', 300, '5-min All-Out'); });
  el('abortPerfBtn').addEventListener('click', abortPerfProtocol);
  el('closeLiveResultBtn').addEventListener('click', function () { hidePreviousTestBanner(false); });

  el('applyWattBtn').addEventListener('click', function () {
    lockManualErgWatts(Number(el('manualWatt').value));
  });
  el('manualWatt').addEventListener('input', function () {
    updateErgLockButtonUI(false);
  });
  el('manualWatt').addEventListener('keydown', function (e) {
    if (e.key === 'Enter') {
      e.preventDefault();
      lockManualErgWatts(Number(el('manualWatt').value));
      el('manualWatt').blur();
    }
  });
  el('warmupBtn').addEventListener('click', function () {
    lockManualErgWatts(75, 'Opvarmning låst (75 W)');
  });
  el('cooldownBtn').addEventListener('click', function () {
    lockManualErgWatts(50, 'Nedkøling låst (50 W)');
  });

  var deltaBtns = document.querySelectorAll('.deltaBtn');
  for (var d = 0; d < deltaBtns.length; d++) {
    deltaBtns[d].addEventListener('click', function () {
      lockManualErgWatts(state.targetWatts + Number(this.getAttribute('data-delta')));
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

  function selectSettingsTab(tab) {
    if (el('sTabHardware')) el('sTabHardware').classList.toggle('active', tab === 'hardware');
    if (el('sTabAppearance')) el('sTabAppearance').classList.toggle('active', tab === 'appearance');
    if (el('sTabBackup')) el('sTabBackup').classList.toggle('active', tab === 'backup');
    if (el('sPanelHardware')) el('sPanelHardware').style.display = tab === 'hardware' ? 'block' : 'none';
    if (el('sPanelAppearance')) el('sPanelAppearance').style.display = tab === 'appearance' ? 'block' : 'none';
    if (el('sPanelBackup')) el('sPanelBackup').style.display = tab === 'backup' ? 'block' : 'none';
  }
  if (el('sTabHardware')) el('sTabHardware').addEventListener('click', function () { selectSettingsTab('hardware'); });
  if (el('sTabAppearance')) el('sTabAppearance').addEventListener('click', function () { selectSettingsTab('appearance'); });
  if (el('sTabBackup')) el('sTabBackup').addEventListener('click', function () { selectSettingsTab('backup'); });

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
  el('recStopBtn').addEventListener('click', function () { stopUserSessionAndSave(); });
  el('addMarkerBtn').addEventListener('click', function () { addMarker(); });

  el('exportLiveFitBtn').addEventListener('click', function () {
    var safe = (state.currentTestName || 'srm-test').replace(/[^a-zA-Z0-9_-]+/g, '-');
    window.SRM.exporter.downloadFIT(safe + '.fit', buildTestRecordFromCurrentState());
  });
  el('exportLiveJsonBtn').addEventListener('click', function () {
    var safe = (state.currentTestName || 'srm-test').replace(/[^a-zA-Z0-9_-]+/g, '-');
    window.SRM.exporter.downloadTestJSON(safe + '.json', buildTestRecordFromCurrentState());
  });
  el('exportLiveCsvBtn').addEventListener('click', function () {
    var safe = (state.currentTestName || 'srm-test').replace(/[^a-zA-Z0-9_-]+/g, '-');
    window.SRM.exporter.downloadCSV(safe + '.csv', state.samples);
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
      if (el('detailStagesWrap')) {
        el('detailStagesWrap').innerHTML = window.SRM.metrics.renderStagesTableHtml(sumObj.stages);
      }
      var series = [];
      for (var k = 0; k < test.samples.length; k++) {
        var s = test.samples[k];
        series.push({ w: Number(s.watts) || 0, c: Number(s.cadence_est) || 0, hr: Number(s.hr_bpm) || 0, t: Number(s.target_watts) || 0, marker: s.marker ? String(s.marker).split('@')[0] : '' });
      }
      window.SRM.charts.drawLiveChart(el('detailChart'), series, false, state);
    } else if (action === 'fit' && test) {
      var safeFit = (test.name || 'srm-test').replace(/[^a-zA-Z0-9_-]+/g, '-');
      window.SRM.exporter.downloadFIT(safeFit + '.fit', test);
    } else if (action === 'json' && test) {
      var safeJson = (test.name || 'srm-test').replace(/[^a-zA-Z0-9_-]+/g, '-');
      window.SRM.exporter.downloadTestJSON(safeJson + '.json', test);
    } else if (action === 'csv' && test) {
      var safeCsv = (test.name || 'srm-test').replace(/[^a-zA-Z0-9_-]+/g, '-');
      window.SRM.exporter.downloadCSV(safeCsv + '.csv', test.samples);
    } else if (action === 'del') {
      await window.SRM.storage.deleteTestRecord(id);
      if (activeDetailTest && activeDetailTest.id === id) {
        el('selectedTestDetail').style.display = 'none';
        activeDetailTest = null;
      }
      await renderTestsList();
    }
  });

  el('detailExportFitBtn').addEventListener('click', function () {
    if (!activeDetailTest) return;
    var safe = (activeDetailTest.name || 'srm-test').replace(/[^a-zA-Z0-9_-]+/g, '-');
    window.SRM.exporter.downloadFIT(safe + '.fit', activeDetailTest);
  });
  el('detailExportJsonBtn').addEventListener('click', function () {
    if (!activeDetailTest) return;
    var safe = (activeDetailTest.name || 'srm-test').replace(/[^a-zA-Z0-9_-]+/g, '-');
    window.SRM.exporter.downloadTestJSON(safe + '.json', activeDetailTest);
  });
  el('detailExportCsvBtn').addEventListener('click', function () {
    if (!activeDetailTest) return;
    var safe = (activeDetailTest.name || 'srm-test').replace(/[^a-zA-Z0-9_-]+/g, '-');
    window.SRM.exporter.downloadCSV(safe + '.csv', activeDetailTest.samples);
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
      if (state.recording || state.stepActive || state.workoutActive || state.perfActive) stopUserSessionAndSave();
      else startRecording('Test', 'GENERAL');
    } else if (e.code === 'ArrowUp' && state.mode === 'ERG') {
      e.preventDefault();
      setTargetWatts(state.targetWatts + 10);
    } else if (e.code === 'ArrowDown' && state.mode === 'ERG') {
      e.preventDefault();
      setTargetWatts(state.targetWatts - 10);
    } else if ((e.key === 'm' || e.key === 'M') && (state.recording || state.stepActive || state.workoutActive || state.perfActive || state.sprintActive)) {
      addMarker();
    } else if ((e.key === 'n' || e.key === 'N') && state.stepActive) {
      advanceStepStage();
    } else if (e.key === 'f' || e.key === 'F') {
      setRiderMode(!document.body.classList.contains('rider-mode'));
    } else if (e.code === 'Escape' && document.body.classList.contains('rider-mode')) {
      setRiderMode(false);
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

  // Init
  window.SRM.storage.loadSettings();
  applyAppearanceUI();
  applyShowHrUI();
  el('exhaustStopWrap').style.opacity = el('stepPurpose').value === 'MAX' ? '1' : '0.45';
  setStatus(false, 'Klar – ikke forbundet');
  updateErgLockButtonUI(false);
  window.SRM.charts.updateTargetAccuracyUI(state);
  refreshTimeCard();
  window.SRM.charts.drawLiveChart(canvas, [], true, state);
  updateNavTestCount();
  checkCrashDraft();
  if (window.SRM.pwa && window.SRM.pwa.initPWA) {
    window.SRM.pwa.initPWA({
      appVersion: '9.16.0',
      isRecording: function () { return state.recording; },
      stopAndSave: function () { return stopUserSessionAndSave(); }
    });
  }
})();
