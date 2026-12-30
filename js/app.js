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
    ergDeadbandPct: 5,
    brakeLevel: 512,
    manualBrake: 1500,
    freeBrake: 1850,
    freeLapStage: 1,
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
    userTargetRpmEnabled: true,
    userTargetRpm: 90,
    splitLabelFrom: 'Start',
    splitEnergyJ: 0,
    splitDtS: 0,
    splitSumW: 0,
    splitCount: 0,
    splitLastMs: 0,
    splitLastW: 0,
    prevSplitText: '',
    prevSplitUntilMs: 0,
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

    perfSubTab: '6S',
    perfActiveBrake: 2500,
    perfEasyRollIn: true,
    perfStartModeActive: 'AUTO_DETECT',
    perfActive: false,
    perfPhase: 'IDLE', // IDLE | COUNTDOWN | ARMED | SPRINTING | REST_COOLDOWN
    perfLeadInLeft: 0,
    perfCountdownEndMs: 0,
    perfLastBeepSec: 0,
    perfDurationS: 0,
    perfElapsedMs: 0,
    perfStartMs: 0,
    perfArmedSinceMs: 0,
    perfCooldownUntilMs: 0,
    perfRestSec: 90,
    perfRestEndMs: 0,
    perfLastRestBeepSec: 0,
    perfTargetReps: 2,
    perfCurrentRep: 1,
    perfTriggerW: 220,
    perfTitlePrefix: '',
    perfPreBuffer: [],
    perfRepPeaks: [],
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
    if (!connected) {
      el('hzBadge').style.display = 'none';
      if (el('qcBadge')) {
        el('qcBadge').className = 'value c-qc-ok';
        el('qcBadge').textContent = 'OK';
      }
      if (el('qcShortText')) el('qcShortText').textContent = 'Afventer forb.';
    }
    syncWakeLock();
  }

  function resetLiveSplitAccumulator(fromLabel, prevSummaryText) {
    state.splitLabelFrom = fromLabel || 'Start';
    state.splitEnergyJ = 0;
    state.splitDtS = 0;
    state.splitSumW = 0;
    state.splitCount = 0;
    state.splitLastMs = 0;
    state.splitLastW = 0;
    if (prevSummaryText) {
      state.prevSplitText = prevSummaryText;
      state.prevSplitUntilMs = Date.now() + 9000;
    } else {
      state.prevSplitText = '';
      state.prevSplitUntilMs = 0;
    }
  }

  function getCurrentSplitMeanWatts() {
    if (state.splitDtS >= 0.4) return Math.round(state.splitEnergyJ / state.splitDtS);
    if (state.splitCount >= 1) return Math.round(state.splitSumW / state.splitCount);
    return null;
  }

  function getEffectiveTargetRpm() {
    if (state.workoutActive && state.loadedWorkout) {
      var curBlk = state.loadedWorkout.blocks[state.workoutBlockIdx];
      if (curBlk && curBlk.cadence) return Number(curBlk.cadence);
    }
    var enabled = el('targetRpmToggle') ? Boolean(el('targetRpmToggle').checked) : state.userTargetRpmEnabled;
    if (!enabled) return 0;
    var val = el('targetRpmInput') ? Number(el('targetRpmInput').value) : state.userTargetRpm;
    return (val >= 40 && val <= 160) ? Math.round(val) : 90;
  }

  function syncTargetRpmTopbarUI() {
    var enabled = el('targetRpmToggle') ? Boolean(el('targetRpmToggle').checked) : true;
    state.userTargetRpmEnabled = enabled;
    if (el('targetRpmInput')) {
      var v = Math.max(40, Math.min(150, Math.round(Number(el('targetRpmInput').value) || 90)));
      state.userTargetRpm = v;
    }
    if (el('targetRpmStepperWrap')) {
      el('targetRpmStepperWrap').classList.toggle('is-off', !enabled);
    }
    updateCadenceTargetUI();
  }

  function adjustUserTargetRpm(delta) {
    if (el('targetRpmToggle') && !el('targetRpmToggle').checked) {
      el('targetRpmToggle').checked = true;
    }
    var cur = el('targetRpmInput') ? (Number(el('targetRpmInput').value) || 90) : (state.userTargetRpm || 90);
    var next = Math.max(40, Math.min(150, Math.round(cur + delta)));
    state.userTargetRpm = next;
    if (el('targetRpmInput')) el('targetRpmInput').value = next;
    syncTargetRpmTopbarUI();
  updateErgDeadbandUI();
    window.SRM.storage.saveSettings();
  }

  function updateCadenceTargetUI() {
    var box = el('cadTargetBox');
    var idleSub = el('mCadIdleSub');
    var lbl = el('mCadSub');
    var needle = el('cadNeedle');
    if (!box || !lbl || !needle) return;

    var tRpm = getEffectiveTargetRpm();
    if (!tRpm || tRpm <= 0) {
      box.style.display = 'none';
      if (idleSub) {
        idleSub.style.display = 'inline';
        idleSub.innerHTML = '&nbsp;';
      }
      return;
    }

    box.style.display = 'flex';
    if (idleSub) idleSub.style.display = 'none';

    var activeCad = state.connected && state.cadence >= 15;
    var diff = activeCad ? (state.cadence - tRpm) : 0;
    var diffTxt = activeCad ? (' (' + (diff > 0 ? '+' : '') + diff + ')') : '';
    lbl.textContent = 'Mål ' + tRpm + diffTxt;

    // Skala: -15 RPM til +15 RPM omkring Mål-RPM (sweetspot ±3 RPM = 20% omkring midten)
    var clamped = Math.max(-15, Math.min(15, diff));
    var pct = 50 + (clamped / 15) * 44;
    needle.style.left = (activeCad ? pct : 50) + '%';

    var absDiff = Math.abs(diff);
    if (!activeCad) {
      needle.style.background = 'var(--muted-strong)';
      lbl.style.color = 'var(--muted)';
    } else if (absDiff <= 3) {
      needle.style.background = 'var(--cad)';
      lbl.style.color = 'var(--cad)';
    } else if (absDiff <= 7) {
      needle.style.background = 'var(--warn)';
      lbl.style.color = 'var(--warn)';
    } else {
      needle.style.background = 'var(--bad)';
      lbl.style.color = 'var(--bad)';
    }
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
    var timeRunning = Boolean(state.connected || state.recording || state.stepActive || state.workoutActive || state.perfActive || state.sprintActive);
    if (el('addMarkerBtn')) el('addMarkerBtn').disabled = !timeRunning;
    if (el('riderMarkerBtn')) el('riderMarkerBtn').disabled = !timeRunning;

    if (el('stepCadencePill') && !state.workoutActive) {
      el('stepCadencePill').style.display = 'none';
    }
    if (el('mTime') && !state.perfActive) {
      el('mTime').classList.remove('is-word');
    }
    updateCadenceTargetUI();

    if (state.workoutActive && state.loadedWorkout) {
      var curBlk = state.loadedWorkout.blocks[state.workoutBlockIdx];
      var nextBlk = state.loadedWorkout.blocks[state.workoutBlockIdx + 1] || null;
      var leftBlk = curBlk ? Math.max(0, curBlk.durationSec - state.workoutSecInBlock) : 0;
      el('mTimeLabel').textContent = 'Protokol (' + (state.workoutBlockIdx + 1) + '/' + state.loadedWorkout.blocks.length + ')';
      el('mTime').textContent = formatTime(leftBlk);
      el('mTimeSub').textContent = curBlk ? (curBlk.label + (curBlk.cadence ? (' • Mål: ' + curBlk.cadence + ' RPM') : '')) : '';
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
      if (el('mTime')) el('mTime').classList.remove('is-word');
    } else if (state.perfActive) {
      var timeIsWord = false;
      var shortType = state.currentTestType === 'ALLOUT_5M'
        ? '5m All-Out'
        : (state.currentTestType === 'WINGATE_30' ? '30s Wingate' : '6s Peak');
      var repTag = state.perfTargetReps > 1 ? (' (' + state.perfCurrentRep + '/' + state.perfTargetReps + ')') : '';
      if (state.perfPhase === 'COUNTDOWN') {
        el('mTimeLabel').textContent = shortType + repTag;
        el('mTime').textContent = '00:0' + Math.max(1, state.perfLeadInLeft);
        el('mTimeSub').textContent = 'Gør klar – GO om ' + Math.max(1, state.perfLeadInLeft) + 's!';
      } else if (state.perfPhase === 'ARMED') {
        el('mTimeLabel').textContent = shortType + repTag;
        el('mTime').textContent = 'KLAR';
        timeIsWord = true;
        el('mTimeSub').textContent = 'Træd an (> ' + state.perfTriggerW + ' W)';
      } else if (state.perfPhase === 'REST_COOLDOWN') {
        var restLeftS = Math.max(0, Math.ceil(((state.perfRestEndMs || 0) - Date.now()) / 1000));
        var lastPk = state.perfRepPeaks.length ? ('Peak ' + state.perfRepPeaks[state.perfRepPeaks.length - 1] + 'W • ') : '';
        el('mTimeLabel').textContent = 'Pause' + repTag;
        if (restLeftS > 0) {
          el('mTime').textContent = formatTime(restLeftS);
          el('mTimeSub').textContent = lastPk + (restLeftS <= 5 ? 'Gør klar til næste!' : 'Rul let i pausen');
        } else {
          el('mTime').textContent = 'PAUSE';
          timeIsWord = true;
          el('mTimeSub').textContent = lastPk + 'Sænk < ' + Math.round(state.perfTriggerW * 0.68) + ' W';
        }
      } else if (state.perfPhase === 'POST_TAIL') {
        el('mTimeLabel').textContent = shortType + repTag;
        el('mTime').textContent = 'SLUT';
        timeIsWord = true;
        el('mTimeSub').textContent = 'Fanger sidste SRM-pakke...';
      } else {
        var leftMs = Math.max(0, state.perfDurationS * 1000 - state.perfElapsedMs);
        var leftDisp = state.perfDurationS <= 35
          ? ((leftMs / 1000).toFixed(1) + 's')
          : formatTime(Math.ceil(leftMs / 1000));
        el('mTimeLabel').textContent = shortType + repTag;
        el('mTime').textContent = leftDisp;
        el('mTimeSub').textContent = 'Kørt: ' + (state.perfElapsedMs / 1000).toFixed(1) + 's / ' + state.perfDurationS + 's';
      }
      if (el('mTime')) el('mTime').classList.toggle('is-word', timeIsWord);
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
    var rawHz = state.hzTimestamps.length > 1
      ? ((state.hzTimestamps.length - 1) / ((now - state.hzTimestamps[0]) / 1000))
      : 0;
    state.sampleHz = Number(rawHz.toFixed(1));
    var hzFormatted = rawHz.toFixed(1).replace('.', ',') + ' Hz';
    el('qcHz').textContent = hzFormatted;
    if (state.connected) {
      el('hzBadge').style.display = 'inline-block';
      el('hzBadge').textContent = hzFormatted;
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

    var userWinSec = Number(el('rollingWindowSelect').value) || 3;
    var forceRawSprint = Boolean(
      state.perfActive &&
      (state.perfPhase === 'SPRINTING' || state.perfPhase === 'POST_TAIL') &&
      (state.currentTestType === 'PEAK_6S' || state.currentTestType === 'WINGATE_30')
    );
    var winSec = forceRawSprint ? 1 : userWinSec;
    if (winSec <= 1) {
      state.wattsDisplay = state.wattsRaw;
      el('mWattLabel').textContent = forceRawSprint ? 'Watt (1s Sprint Live)' : 'Watt (Rå live)';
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

    // Tidsvægtet effekt-gennemsnit mellem markører (eller fra start af optagelse / første markør i fri ERG)
    var splitTrackingActive = Boolean(state.recording || state.markers.length > 0 || state.stepActive || state.workoutActive);
    if (splitTrackingActive && (cadFloat > 5 || wattsFloat > 5 || state.recording)) {
      state.splitSumW += wattsFloat;
      state.splitCount += 1;
      if (state.splitLastMs > 0) {
        var dtSplit = (now - state.splitLastMs) / 1000;
        if (dtSplit > 0 && dtSplit <= 4.0) {
          state.splitEnergyJ += 0.5 * (state.splitLastW + wattsFloat) * dtSplit;
          state.splitDtS += dtSplit;
        }
      }
      state.splitLastMs = now;
      state.splitLastW = wattsFloat;
    } else if (!splitTrackingActive) {
      state.splitLastMs = 0;
    }

    el('mWatt').textContent = state.wattsDisplay;
    var rawPart = winSec > 1 ? ('Rå: ' + state.wattsRaw + ' W') : ('1s: ' + state.wattsRaw + ' W');
    var splitMeanW = splitTrackingActive ? getCurrentSplitMeanWatts() : null;
    if (state.prevSplitText && now < state.prevSplitUntilMs) {
      el('mWattSub').innerHTML = escapeHtml(rawPart) + ' &bull; <span class="split-avg-tag">' + escapeHtml(state.prevSplitText) + '</span>';
    } else if (splitMeanW !== null) {
      var splitTag = (state.markers.length > 0 ? (state.splitLabelFrom + '→nu: ') : 'Snit: ') + splitMeanW + ' W';
      el('mWattSub').innerHTML = escapeHtml(rawPart) + ' &bull; <span class="split-avg-tag">' + escapeHtml(splitTag) + '</span>';
    } else {
      el('mWattSub').textContent = rawPart;
    }
    el('mWkg').textContent = wkgNow;
    el('mWkgSub').textContent = 'Peak: ' + wkgPeak + ' W/kg';
    el('mCad').textContent = state.cadence;
    el('mPeak').textContent = state.peakWatts;
    el('mPeak5sSub').textContent = 'Best 5s: ' + state.best5sLive + ' W';
    el('mBrake').textContent = state.brakeLevel;

    if (state.cadence >= 45 && state.raw13b > 2200) {
      updateLiveGearIndicator();
    }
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
      target_cadence: getEffectiveTargetRpm() || '',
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
      stage: state.stepActive ? state.stepStage : (state.workoutActive ? (state.workoutBlockIdx + 1) : (state.perfActive ? state.perfCurrentRep : (state.mode === 'FREE' && state.freeLapStage > 1 ? state.freeLapStage : ''))),
      marker: pendingMarker
    };

    var qcNow = window.SRM.protocol.evaluateQC(sample, state.qc);
    sample.qc_severity = qcNow.severity;
    sample.qc_flags = qcNow.flags.join('|');

    var totalPolls = state.qc.pollOk + state.qc.pollFail;
    el('qcOkRate').textContent = totalPolls > 0 ? (Math.round(qcNow.okRatio * 100) + '%') : 'Sim';

    var badge = el('qcBadge');
    var okPctTxt = totalPolls > 0 ? (Math.round(qcNow.okRatio * 100) + '% OK') : 'Sim OK';
    if (qcNow.severity === 'bad') {
      badge.className = 'value c-qc-bad';
      badge.textContent = 'FEJL';
      el('qcShortText').textContent = qcNow.flags.join(', ');
    } else if (qcNow.severity === 'warn') {
      badge.className = 'value c-qc-warn';
      badge.textContent = 'OBS';
      el('qcShortText').textContent = qcNow.flags.join(', ');
    } else {
      badge.className = 'value c-qc-ok';
      badge.textContent = 'OK';
      el('qcShortText').textContent = okPctTxt + ' • ' + hzFormatted;
    }

    // Under Sprint/All-Out gemmes sprint-data inkl. -0.8s indrulning + 1.5s efter-buffer (POST_TAIL), så 1 Hz slutpakken aldrig mistes!
    if (state.perfActive && state.perfPhase !== 'SPRINTING' && state.perfPhase !== 'POST_TAIL') {
      state.perfPreBuffer.push(sample);
      while (state.perfPreBuffer.length > 0 && state.perfPreBuffer[0].timestamp_ms < now - 1300) {
        state.perfPreBuffer.shift();
      }
      if (state.perfPhase === 'ARMED' && (now - state.perfArmedSinceMs) >= 350) {
        checkPerfAutoTrigger(wattsFloat, cadFloat, now);
      } else if (state.perfPhase === 'REST_COOLDOWN' && now >= state.perfRestEndMs && now >= state.perfCooldownUntilMs) {
        if (wattsFloat < state.perfTriggerW * 0.68) {
          armNextPerfSprint();
        }
      }
    } else if (state.recording) {
      if (state.perfActive && state.perfRepStartSampleIdx !== undefined) {
        if (state.wattsRaw > (state.perfCurRepPeak || 0)) state.perfCurRepPeak = state.wattsRaw;
      }
      if (qcNow.severity !== 'ok') {
        state.qc.recWarnings++;
        for (var fi = 0; fi < qcNow.flags.length; fi++) state.qc.recFlags[qcNow.flags[fi]] = true;
        el('qcWarnCount').textContent = state.qc.recWarnings;
      }
      if (state.perfActive && state.perfTotalActiveOffsetMs !== undefined) {
        // Kontinuert elapsed_s på tværs af klip, eller reel tid siden første sprint
        sample.elapsed_s = ((now - state.recStartTime) / 1000).toFixed(2);
        sample.step_elapsed_s = Number(((now - state.perfStartMs) / 1000).toFixed(2));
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

  var recordingMgr = window.SRM.createRecordingManager({
    state: state,
    canvas: canvas,
    syncWakeLock: syncWakeLock,
    refreshTimeCard: refreshTimeCard,
    resetLiveSplitAccumulator: resetLiveSplitAccumulator,
    getCurrentSplitMeanWatts: getCurrentSplitMeanWatts,
    stopStepTest: function (a, b) { return stopStepTest(a, b); },
    stopWorkout: function (a) { return stopWorkout(a); },
    finishPerfProtocol: function () { return finishPerfProtocol(); },
    updateNavTestCount: function () { return updateNavTestCount(); },
    getActiveDetailTest: function () { return archiveView.getActiveDetailTest(); },
    getDetailSprintFocusMode: function () { return archiveView.getDetailSprintFocusMode(); }
  });
  var buildTestRecordFromCurrentState = recordingMgr.buildTestRecordFromCurrentState;
  var flushDraftChunk = recordingMgr.flushDraftChunk;
  var hidePreviousTestBanner = recordingMgr.hidePreviousTestBanner;
  var startRecording = recordingMgr.startRecording;
  var stopUserSessionAndSave = recordingMgr.stopUserSessionAndSave;
  var stopAndSaveRecording = recordingMgr.stopAndSaveRecording;
  var refreshWingateView = recordingMgr.refreshWingateView;
  var showLiveSummaryBanner = recordingMgr.showLiveSummaryBanner;
  var updateMarkerButtonsUI = recordingMgr.updateMarkerButtonsUI;
  var addMarker = recordingMgr.addMarker;

  var ergMode = window.SRM.createErgModeControls({
    state: state,
    canvas: canvas,
    stepCanvas: stepCanvas,
    refreshTimeCard: refreshTimeCard,
    stopWorkout: function (a) { return stopWorkout(a); },
    stopStepTest: function (a, b) { return stopStepTest(a, b); },
    abortPerfProtocol: function (s) { return abortPerfProtocol(s); },
    updateManualBrakeUI: function () { return updateManualBrakeUI(); },
    updateFreeRoadUI: function () { return updateFreeRoadUI(); }
  });
  var selectControlTab = ergMode.selectControlTab;
  var applyMode = ergMode.applyMode;
  var updateErgLockButtonUI = ergMode.updateErgLockButtonUI;
  var lockManualErgWatts = ergMode.lockManualErgWatts;
  var updateErgDeadbandUI = ergMode.updateErgDeadbandUI;
  var setTargetWatts = ergMode.setTargetWatts;

  var stepRunner = window.SRM.createStepTestRunner({
    state: state,
    stepCanvas: stepCanvas,
    applyMode: applyMode,
    setTargetWatts: setTargetWatts,
    updateErgLockButtonUI: updateErgLockButtonUI,
    refreshTimeCard: refreshTimeCard,
    stopWorkout: function (autoSave) { return stopWorkout(autoSave); },
    abortPerfProtocol: function (save) { return abortPerfProtocol(save); },
    hidePreviousTestBanner: hidePreviousTestBanner,
    startRecording: startRecording,
    stopAndSaveRecording: stopAndSaveRecording
  });
  var stopStepTest = stepRunner.stopStepTest;
  var advanceStepStage = stepRunner.advanceStepStage;
  var toggleStepTest = stepRunner.toggleStepTest;

  var manualFree = window.SRM.createManualFreeControls({
    state: state,
    onPerfModeGearUpdate: function () { updatePerfControlsUI(); }
  });
  var getDefaultGear12Ratio = manualFree.getDefaultGear12Ratio;
  var estimateRohloffGear = manualFree.estimateRohloffGear;
  var getActiveOrSelectedManualRatio = manualFree.getActiveOrSelectedManualRatio;
  var predictSteadyWatts = manualFree.predictSteadyWatts;
  var solveBrakeForTargetWatts = manualFree.solveBrakeForTargetWatts;
  var updateManualBrakeUI = manualFree.updateManualBrakeUI;
  var updateLiveGearIndicator = manualFree.updateLiveGearIndicator;
  var updateFreePowerPreviewText = manualFree.updateFreePowerPreviewText;
  var updateFreeRoadUI = manualFree.updateFreeRoadUI;

  var perfRunner = window.SRM.createPerfProtocolRunner({
    state: state,
    getDefaultGear12Ratio: getDefaultGear12Ratio,
    estimateRohloffGear: estimateRohloffGear,
    predictSteadyWatts: predictSteadyWatts,
    solveBrakeForTargetWatts: solveBrakeForTargetWatts,
    applyMode: applyMode,
    refreshTimeCard: refreshTimeCard,
    syncWakeLock: syncWakeLock,
    stopWorkout: function (autoSave) { return stopWorkout(autoSave); },
    stopStepTest: stopStepTest,
    hidePreviousTestBanner: hidePreviousTestBanner,
    startRecording: startRecording,
    stopAndSaveRecording: stopAndSaveRecording
  });
  var selectPerfSubTab = perfRunner.selectPerfSubTab;
  var getEffectivePerfBrakeForType = perfRunner.getEffectivePerfBrakeForType;
  var updatePerfControlsUI = perfRunner.updatePerfControlsUI;
  var calcRecommended6sBrake = perfRunner.calcRecommended6sBrake;
  var calcRecommendedWingateBrake = perfRunner.calcRecommendedWingateBrake;
  var calcRecommendedAlloutBrake = perfRunner.calcRecommendedAlloutBrake;
  var setPerfButtonsDisabled = perfRunner.setPerfButtonsDisabled;
  var updatePerfStatusText = perfRunner.updatePerfStatusText;
  var formatPerfRunLabel = perfRunner.formatPerfRunLabel;
  var triggerPerfSprintNow = perfRunner.triggerPerfSprintNow;
  var checkPerfAutoTrigger = perfRunner.checkPerfAutoTrigger;
  var armNextPerfSprint = perfRunner.armNextPerfSprint;
  var beginPerfCountdown = perfRunner.beginPerfCountdown;
  var startPerfProtocol = perfRunner.startPerfProtocol;
  var completeCurrentPerfRep = perfRunner.completeCurrentPerfRep;
  var finishPerfProtocol = perfRunner.finishPerfProtocol;
  var abortPerfProtocol = perfRunner.abortPerfProtocol;

  var workoutRunner = window.SRM.createWorkoutRunner({
    state: state,
    stepCanvas: stepCanvas,
    applyMode: applyMode,
    setTargetWatts: setTargetWatts,
    updateCadenceTargetUI: updateCadenceTargetUI,
    updateErgLockButtonUI: updateErgLockButtonUI,
    refreshTimeCard: refreshTimeCard,
    stopStepTest: stopStepTest,
    abortPerfProtocol: abortPerfProtocol,
    hidePreviousTestBanner: hidePreviousTestBanner,
    startRecording: startRecording,
    stopAndSaveRecording: stopAndSaveRecording
  });
  var loadParsedWorkout = workoutRunner.loadParsedWorkout;
  var applyWorkoutBlock = workoutRunner.applyWorkoutBlock;
  var stopWorkout = workoutRunner.stopWorkout;
  var advanceWorkoutBlock = workoutRunner.advanceWorkoutBlock;
  var toggleWorkout = workoutRunner.toggleWorkout;

  var archiveView = window.SRM.createArchiveView({
    state: state,
    onRefreshWingateDetail: function () { refreshWingateView('detail'); },
    onSwitchToTestsView: function () { switchView('tests'); }
  });

  function applyAppearanceUI() {
    window.SRM.settingsModal.applyAppearanceUI({ state: state, canvas: canvas, stepCanvas: stepCanvas });
  }
  function applyShowHrUI() {
    window.SRM.settingsModal.applyShowHrUI({ state: state, canvas: canvas });
  }
  function updateNavTestCount() { return archiveView.updateNavTestCount(); }
  function renderTestsList() { return archiveView.renderTestsList(); }
  function checkCrashDraft() { return archiveView.checkCrashDraft(); }

  function switchView(view) {
    el('viewLive').style.display = view === 'live' ? '' : 'none';
    el('viewTests').style.display = view === 'tests' ? 'block' : 'none';
    el('navLiveBtn').classList.toggle('active', view === 'live');
    el('navTestsBtn').classList.toggle('active', view === 'tests');
    if (view === 'tests') renderTestsList();
    else setTimeout(redrawAllVisibleCharts, 20);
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
    var _lastLiveRec = recordingMgr.getLastCompletedLiveRecord();
    if (_lastLiveRec && el('liveWingateWrap') && el('liveWingateWrap').style.display !== 'none') {
      window.SRM.charts.drawWingateAnalysisChart(el('liveWingateCanvas'), _lastLiveRec, false, { stageMode: recordingMgr.getLiveSprintFocusMode() });
    }
    var _actDet = archiveView.getActiveDetailTest();
    if (_actDet && el('selectedTestDetail') && el('selectedTestDetail').style.display !== 'none') {
      if (el('detailWingateWrap') && el('detailWingateWrap').style.display !== 'none') {
        window.SRM.charts.drawWingateAnalysisChart(el('detailWingateCanvas'), activeDetailTest, false, { stageMode: detailSprintFocusMode });
      }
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

  if (el('targetRpmToggle')) {
    el('targetRpmToggle').addEventListener('change', function () {
      syncTargetRpmTopbarUI();
      window.SRM.storage.saveSettings();
    });
  }
  if (el('targetRpmInput')) {
    el('targetRpmInput').addEventListener('input', function () {
      updateCadenceTargetUI();
    });
    el('targetRpmInput').addEventListener('change', function () {
      syncTargetRpmTopbarUI();
      window.SRM.storage.saveSettings();
    });
  }
  if (el('rpmMinusBtn')) {
    el('rpmMinusBtn').addEventListener('click', function () { adjustUserTargetRpm(-2); });
  }
  if (el('rpmPlusBtn')) {
    el('rpmPlusBtn').addEventListener('click', function () { adjustUserTargetRpm(2); });
  }

  el('athleteWeight').addEventListener('change', window.SRM.storage.saveSettings);
  el('rollingWindowSelect').addEventListener('change', window.SRM.storage.saveSettings);
  if (el('ftpInput')) {
    el('ftpInput').addEventListener('change', window.SRM.storage.saveSettings);
  }
  if (el('showHrToggle')) {
    el('showHrToggle').addEventListener('change', function () {
      applyShowHrUI();
  syncTargetRpmTopbarUI();
      window.SRM.storage.saveSettings();
    });
  }
  if (el('seeAllTestsLink')) {
    el('seeAllTestsLink').addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      switchView('tests');
    });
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

  if (el('subTab6s')) el('subTab6s').addEventListener('click', function () { selectPerfSubTab('6S'); });
  if (el('subTabWingate')) el('subTabWingate').addEventListener('click', function () { selectPerfSubTab('WINGATE'); });
  if (el('subTab5m')) el('subTab5m').addEventListener('click', function () { selectPerfSubTab('5M'); });

  var stepAdjBtns = document.querySelectorAll('.step-adj');
  for (var sa = 0; sa < stepAdjBtns.length; sa++) {
    stepAdjBtns[sa].addEventListener('click', function () {
      var targetId = this.getAttribute('data-target');
      var stepDelta = Number(this.getAttribute('data-step')) || 0;
      var inp = el(targetId);
      if (!inp) return;
      var minV = inp.min !== '' ? Number(inp.min) : -Infinity;
      var maxV = inp.max !== '' ? Number(inp.max) : Infinity;
      var nextV = Math.max(minV, Math.min(maxV, (Number(inp.value) || 0) + stepDelta));
      inp.value = nextV;
      updatePerfControlsUI();
      window.SRM.storage.saveSettings();
    });
  }

  function bindPresetGroup(sel, inputId) {
    var btns = document.querySelectorAll(sel);
    for (var i = 0; i < btns.length; i++) {
      btns[i].addEventListener('click', function () {
        var v = Number(this.getAttribute('data-val'));
        if (el(inputId)) el(inputId).value = v;
        updatePerfControlsUI();
        window.SRM.storage.saveSettings();
      });
    }
  }
  bindPresetGroup('.p6Preset', 'perf6sBrakeVal');
  bindPresetGroup('.wgPreset', 'perfBrakeVal');
  bindPresetGroup('.aoPreset', 'perfAlloutBrakeVal');

  if (el('calc6sBrakeBtn')) el('calc6sBrakeBtn').addEventListener('click', calcRecommended6sBrake);
  if (el('calcWingateBrakeBtn')) el('calcWingateBrakeBtn').addEventListener('click', calcRecommendedWingateBrake);
  if (el('calcAlloutBrakeBtn')) el('calcAlloutBrakeBtn').addEventListener('click', calcRecommendedAlloutBrake);

  var perfInputsToWatch = [
    'perf6sBrakeVal', 'perfTargetReps', 'perfRestSec', 'p6StartMode', 'perfTriggerW',
    'perfBrakeVal', 'wgStartMode', 'wgTriggerW', 'wgTargetReps', 'wgEasyRollIn',
    'perfAlloutBrakeVal', 'aoStartMode'
  ];
  for (var piw = 0; piw < perfInputsToWatch.length; piw++) {
    var pEl = el(perfInputsToWatch[piw]);
    if (pEl) {
      pEl.addEventListener('input', updatePerfControlsUI);
      pEl.addEventListener('change', function () {
        updatePerfControlsUI();
        window.SRM.storage.saveSettings();
      });
    }
  }

  el('start6sBtn').addEventListener('click', function () { startPerfProtocol('PEAK_6S', 6, '6s Peak Power'); });
  el('startWingateBtn').addEventListener('click', function () { startPerfProtocol('WINGATE_30', 30, '30s Wingate'); });
  el('start5mBtn').addEventListener('click', function () { startPerfProtocol('ALLOUT_5M', 300, '5-min All-Out'); });
  if (el('skipPerfRestBtn')) {
    el('skipPerfRestBtn').addEventListener('click', function () {
      if (!state.perfActive || state.perfPhase !== 'REST_COOLDOWN') return;
      if (state.perfStartModeActive === 'COUNTDOWN_3S') beginPerfCountdown();
      else armNextPerfSprint();
    });
  }
  if (el('finishPerfSeriesBtn')) {
    el('finishPerfSeriesBtn').addEventListener('click', function () { finishPerfProtocol(); });
  }
  el('abortPerfBtn').addEventListener('click', function () { abortPerfProtocol(false); });
  el('closeLiveResultBtn').addEventListener('click', function () { hidePreviousTestBanner(false); });

  if (el('ergDeadbandSelect')) {
    el('ergDeadbandSelect').addEventListener('change', function () {
      updateErgDeadbandUI();
      window.SRM.storage.saveSettings();
    });
  }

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
    updateManualBrakeUI();
  });
  el('manualBrakeSlider').addEventListener('change', function () {
    window.SRM.storage.saveSettings();
  });
  if (el('manualRefGear')) {
    el('manualRefGear').addEventListener('change', function () {
      updateManualBrakeUI();
      window.SRM.storage.saveSettings();
    });
  }
  var presetBtns = document.querySelectorAll('.presetBrakeBtn');
  for (var p = 0; p < presetBtns.length; p++) {
    presetBtns[p].addEventListener('click', function () {
      state.manualBrake = Number(this.getAttribute('data-val'));
      updateManualBrakeUI();
      window.SRM.storage.saveSettings();
    });
  }

  if (el('freeBrakeSlider')) {
    el('freeBrakeSlider').addEventListener('input', function (e) {
      state.freeBrake = Math.max(0, Math.min(4095, Number(e.target.value) || 0));
      updateFreeRoadUI();
    });
    el('freeBrakeSlider').addEventListener('change', function () {
      window.SRM.storage.saveSettings();
    });
  }
  var freeProfBtns = document.querySelectorAll('.freeProfileBtn');
  for (var fp = 0; fp < freeProfBtns.length; fp++) {
    freeProfBtns[fp].addEventListener('click', function () {
      state.freeBrake = Math.max(0, Math.min(4095, Number(this.getAttribute('data-brake')) || 0));
      updateFreeRoadUI();
      window.SRM.storage.saveSettings();
    });
  }
  if (el('calcFreeRoadBrakeBtn')) {
    el('calcFreeRoadBrakeBtn').addEventListener('click', function () {
      var ftpW = Math.max(100, Math.min(600, Number(el('ftpInput') ? el('ftpInput').value : 250) || 250));
      var ratio = state.flyPerCadRatio || getDefaultGear12Ratio();
      state.freeBrake = solveBrakeForTargetWatts(Math.round(ftpW * 0.82), 88, ratio);
      updateFreeRoadUI();
      window.SRM.storage.saveSettings();
    });
  }
  if (el('freeLapBtn')) {
    el('freeLapBtn').addEventListener('click', function () {
      if (!state.recording) {
        startRecording('Fri Træning', 'GENERAL');
      } else {
        state.freeLapStage = (state.freeLapStage || 1) + 1;
        addMarker('Omgang' + state.freeLapStage);
      }
      el('sprintCountdown').textContent = 'Omgang #' + (state.freeLapStage || 1);
    });
  }

  el('sprintBtn').addEventListener('click', function () {
    if (state.sprintActive) {
      clearInterval(state.sprintTimer);
      state.sprintTimer = null;
      state.sprintActive = false;
      el('sprintBtn').textContent = 'Start Interval-ur';
      el('sprintBtn').className = 'btn-primary';
      el('sprintCountdown').textContent = 'Stoppet';
      refreshTimeCard();
      return;
    }
    hidePreviousTestBanner(false);
    if (state.sprintTimer) clearInterval(state.sprintTimer);
    if (state.recording) {
      state.freeLapStage = (state.freeLapStage || 1) + 1;
      addMarker('Int' + state.freeLapStage);
    }
    var total = Math.max(5, Number(el('sprintSecInput').value) || 30);
    state.sprintTotalS = total;
    state.sprintLeftS = total;
    state.sprintActive = true;
    el('sprintBtn').textContent = 'Stop Ur';
    el('sprintBtn').className = 'btn-danger';
    playBeep(1000, 200, 'square');
    el('sprintCountdown').textContent = formatTime(state.sprintLeftS);
    refreshTimeCard();
    state.sprintTimer = setInterval(function () {
      state.sprintLeftS--;
      if (state.sprintLeftS > 0) {
        if (state.sprintLeftS <= 3) playBeep(820, 70, 'sine');
        el('sprintCountdown').textContent = formatTime(state.sprintLeftS);
      } else {
        el('sprintCountdown').textContent = 'FÆRDIG!';
        state.sprintActive = false;
        el('sprintBtn').textContent = 'Start Interval-ur';
        el('sprintBtn').className = 'btn-primary';
        clearInterval(state.sprintTimer);
        state.sprintTimer = null;
        if (state.recording) {
          state.freeLapStage = (state.freeLapStage || 1) + 1;
          addMarker('Pause' + state.freeLapStage);
        }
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

  function toggleQcDrawer(forceState) {
    var drawer = el('qcBody');
    var card = el('qcToggleHeader');
    if (!drawer || !card) return;
    var open = typeof forceState === 'boolean' ? forceState : !drawer.classList.contains('open');
    drawer.classList.toggle('open', open);
    card.classList.toggle('qc-open', open);
    card.setAttribute('aria-expanded', open ? 'true' : 'false');
    setTimeout(redrawAllVisibleCharts, 20);
  }
  el('qcToggleHeader').addEventListener('click', function () { toggleQcDrawer(); });
  el('qcToggleHeader').addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.code === 'Space') {
      e.preventDefault();
      toggleQcDrawer();
    }
  });
  if (el('closeQcDrawerBtn')) {
    el('closeQcDrawerBtn').addEventListener('click', function () { toggleQcDrawer(false); });
  }

  if (typeof ResizeObserver !== 'undefined' && canvas && canvas.parentElement) {
    var chartRo = new ResizeObserver(function () {
      if (_resizeRaf) return;
      _resizeRaf = true;
      var raf = window.requestAnimationFrame || function (cb) { return setTimeout(cb, 16); };
      raf(function () {
        _resizeRaf = false;
        redrawAllVisibleCharts();
      });
    });
    chartRo.observe(canvas.parentElement);
  }

  window.SRM.settingsModal.initSettingsModal({
    state: state,
    canvas: canvas,
    stepCanvas: stepCanvas,
    updateLiveGearIndicator: updateLiveGearIndicator,
    onBackupImported: async function () {
      await updateNavTestCount();
      await renderTestsList();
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

  if (el('exportLiveFitBtn')) el('exportLiveFitBtn').addEventListener('click', function () {
    var safe = (state.currentTestName || 'srm-test').replace(/[^a-zA-Z0-9_-]+/g, '-');
    window.SRM.exporter.downloadFIT(safe + '.fit', buildTestRecordFromCurrentState());
  });
  if (el('exportLiveJsonBtn')) el('exportLiveJsonBtn').addEventListener('click', function () {
    var safe = (state.currentTestName || 'srm-test').replace(/[^a-zA-Z0-9_-]+/g, '-');
    window.SRM.exporter.downloadTestJSON(safe + '.json', buildTestRecordFromCurrentState());
  });
  if (el('exportLiveCsvBtn')) el('exportLiveCsvBtn').addEventListener('click', function () {
    var safe = (state.currentTestName || 'srm-test').replace(/[^a-zA-Z0-9_-]+/g, '-');
    window.SRM.exporter.downloadCSV(safe + '.csv', state.samples);
  });

  archiveView.bindEvents();

  if (el('swapCockpitBtn')) {
    el('swapCockpitBtn').addEventListener('click', function () {
      var cur = document.body.getAttribute('data-cockpit-side') || 'right';
      var next = cur === 'left' ? 'right' : 'left';
      document.body.setAttribute('data-cockpit-side', next);
      window.SRM.storage.saveSettings();
      setTimeout(redrawAllVisibleCharts, 25);
    });
  }

  if (el('liveSprintTabs')) {
    el('liveSprintTabs').addEventListener('click', function (e) {
      var v = e.target && e.target.getAttribute ? e.target.getAttribute('data-live-sprint') : null;
      if (!v) return;
      recordingMgr.setLiveSprintFocusMode(v);
      refreshWingateView('live');
    });
  }
  if (el('liveResultStages')) {
    el('liveResultStages').addEventListener('click', function (e) {
      var tr = e.target && e.target.closest ? e.target.closest('tr[data-sprint-stage]') : null;
      if (!tr) return;
      recordingMgr.setLiveSprintFocusMode(tr.getAttribute('data-sprint-stage') || 'BEST');
      refreshWingateView('live');
    });
  }
  if (el('detailSprintTabs')) {
    el('detailSprintTabs').addEventListener('click', function (e) {
      var v = e.target && e.target.getAttribute ? e.target.getAttribute('data-detail-sprint') : null;
      if (!v) return;
      archiveView.setDetailSprintFocusMode(v);
      refreshWingateView('detail');
    });
  }
  if (el('detailStagesWrap')) {
    el('detailStagesWrap').addEventListener('click', function (e) {
      var tr = e.target && e.target.closest ? e.target.closest('tr[data-sprint-stage]') : null;
      if (!tr) return;
      archiveView.setDetailSprintFocusMode(tr.getAttribute('data-sprint-stage') || 'BEST');
      refreshWingateView('detail');
    });
  }

  document.addEventListener('keydown', function (e) {
    var tag = (e.target && e.target.tagName) ? e.target.tagName.toUpperCase() : '';
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    if (e.code === 'Space') {
      e.preventDefault();
      if (state.recording || state.stepActive || state.workoutActive || state.perfActive) stopUserSessionAndSave();
      else startRecording('Test', 'GENERAL');
    } else if (e.code === 'ArrowUp' && (state.mode === 'ERG' || state.mode === 'FREE' || state.mode === 'MANUAL' || (state.mode === 'PERF' && state.currentTestType === 'ALLOUT_5M'))) {
      e.preventDefault();
      if (state.mode === 'ERG') {
        setTargetWatts(state.targetWatts + 10);
      } else if (state.mode === 'FREE') {
        state.freeBrake = Math.min(4095, (state.freeBrake || 0) + 100);
        updateFreeRoadUI();
        window.SRM.storage.saveSettings();
      } else if (state.mode === 'PERF') {
        state.perfActiveBrake = Math.min(4095, (state.perfActiveBrake || 2350) + 100);
        if (el('perfAlloutBrakeVal')) el('perfAlloutBrakeVal').value = state.perfActiveBrake;
        state.modeChanged = true;
        updatePerfControlsUI();
      } else {
        state.manualBrake = Math.min(4095, (state.manualBrake || 0) + 100);
        updateManualBrakeUI();
        window.SRM.storage.saveSettings();
      }
    } else if (e.code === 'ArrowDown' && (state.mode === 'ERG' || state.mode === 'FREE' || state.mode === 'MANUAL' || (state.mode === 'PERF' && state.currentTestType === 'ALLOUT_5M'))) {
      e.preventDefault();
      if (state.mode === 'ERG') {
        setTargetWatts(state.targetWatts - 10);
      } else if (state.mode === 'FREE') {
        state.freeBrake = Math.max(0, (state.freeBrake || 0) - 100);
        updateFreeRoadUI();
        window.SRM.storage.saveSettings();
      } else if (state.mode === 'PERF') {
        state.perfActiveBrake = Math.max(400, (state.perfActiveBrake || 2350) - 100);
        if (el('perfAlloutBrakeVal')) el('perfAlloutBrakeVal').value = state.perfActiveBrake;
        state.modeChanged = true;
        updatePerfControlsUI();
      } else {
        state.manualBrake = Math.max(0, (state.manualBrake || 0) - 100);
        updateManualBrakeUI();
        window.SRM.storage.saveSettings();
      }
    } else if (e.code === 'ArrowLeft') {
      e.preventDefault();
      adjustUserTargetRpm(-2);
    } else if (e.code === 'ArrowRight') {
      e.preventDefault();
      adjustUserTargetRpm(2);
    } else if ((e.key === 'm' || e.key === 'M') && (state.connected || state.recording || state.stepActive || state.workoutActive || state.perfActive || state.sprintActive)) {
      addMarker();
    } else if ((e.key === 'n' || e.key === 'N') && state.stepActive) {
      advanceStepStage();
    } else if (e.key === 'f' || e.key === 'F') {
      setRiderMode(!document.body.classList.contains('rider-mode'));
    } else if (e.code === 'Escape' && document.body.classList.contains('rider-mode')) {
      setRiderMode(false);
    }
  });

  // Init
  window.SRM.storage.loadSettings();
  applyAppearanceUI();
  applyShowHrUI();
  if (el('freeBrakeSlider')) state.freeBrake = Number(el('freeBrakeSlider').value) || 1850;
  if (el('manualBrakeSlider')) state.manualBrake = Number(el('manualBrakeSlider').value) || 1500;
  updatePerfControlsUI();
  updateFreeRoadUI();
  updateManualBrakeUI();
  updateLiveGearIndicator();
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
      appVersion: '9.27.0',
      isRecording: function () { return state.recording; },
      stopAndSave: function () { return stopUserSessionAndSave(); }
    });
  }
})();
