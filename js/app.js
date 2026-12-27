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
    if (el('liveWingateWrap')) el('liveWingateWrap').style.display = 'none';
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
    resetLiveSplitAccumulator('Start', '');
    state.freeLapStage = 1;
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
    if (el('exportLiveFitBtn')) el('exportLiveFitBtn').disabled = true;
    if (el('exportLiveJsonBtn')) el('exportLiveJsonBtn').disabled = true;
    if (el('exportLiveCsvBtn')) el('exportLiveCsvBtn').disabled = true;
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
      await finishPerfProtocol();
      return null;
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
    el('addMarkerBtn').disabled = !state.connected;
    el('recStateHint').textContent = '(Gemt under Tests)';
    el('recStateHint').style.color = 'var(--muted)';
    refreshTimeCard();

    if (state._draftSavePromise) {
      try { await state._draftSavePromise; } catch (e) {}
      state._draftSavePromise = null;
    }
    await window.SRM.storage.clearActiveDraft();

    if (state.samples.length > 0) {
      if (el('exportLiveFitBtn')) el('exportLiveFitBtn').disabled = false;
      if (el('exportLiveJsonBtn')) el('exportLiveJsonBtn').disabled = false;
      if (el('exportLiveCsvBtn')) el('exportLiveCsvBtn').disabled = false;
      var record = buildTestRecordFromCurrentState(extraMeta);
      await window.SRM.storage.saveTestRecord(record);
      if (window.SRM && window.SRM.harness && window.SRM.harness.ui && window.SRM.harness.ui.syncRecordIfTeacherSignedIn) {
        window.SRM.harness.ui.syncRecordIfTeacherSignedIn(record).catch(function () {});
      }
      await updateNavTestCount();
      showLiveSummaryBanner(record);
      return record;
    }
    return null;
  }

  var lastCompletedLiveRecord = null;
  var liveSprintFocusMode = 'BEST';
  var detailSprintFocusMode = 'BEST';
  var compareSelectedIds = [];

  function renderSprintFocusTabsHtml(record, currentMode, targetAttr) {
    if (!record || !record.samples) return '';
    var stages = (record.summary && record.summary.stages) || [];
    if (stages.length < 2) return '';
    var bestStg = String((record.summary && record.summary.bestSprintNum) || stages[0].stage || '1');
    var effMode = currentMode === 'BEST' ? bestStg : currentMode;
    var html = '<button type="button" class="sprint-tab-pill' + (effMode === 'OVERLAY' ? ' active' : '') + '" ' + targetAttr + '="OVERLAY">Overlay (Alle)</button>';
    for (var i = 0; i < stages.length; i++) {
      var sk = String(stages[i].stage);
      var isAct = effMode === sk;
      var star = sk === bestStg ? ' ★' : '';
      html += '<button type="button" class="sprint-tab-pill' + (isAct ? ' active' : '') + '" ' + targetAttr + '="' + escapeHtml(sk) + '">Sprint #' + escapeHtml(sk) + star + '</button>';
    }
    return html;
  }

  function refreshWingateView(which) {
    var isLive = which === 'live';
    var rec = isLive ? lastCompletedLiveRecord : activeDetailTest;
    if (!rec) return;
    var tabsEl = el(isLive ? 'liveSprintTabs' : 'detailSprintTabs');
    var canvEl = el(isLive ? 'liveWingateCanvas' : 'detailWingateCanvas');
    var mode = isLive ? liveSprintFocusMode : detailSprintFocusMode;
    var attr = isLive ? 'data-live-sprint' : 'data-detail-sprint';
    if (tabsEl) tabsEl.innerHTML = renderSprintFocusTabsHtml(rec, mode, attr);
    if (canvEl) window.SRM.charts.drawWingateAnalysisChart(canvEl, rec, false, { stageMode: mode });
  }

  function showLiveSummaryBanner(record) {
    if (!record || !record.summary) return;
    lastCompletedLiveRecord = record;
    liveSprintFocusMode = (record.summary.stages && record.summary.stages.length > 1) ? 'OVERLAY' : 'BEST';
    el('liveResultBanner').style.display = 'block';
    el('liveResultTitle').textContent = 'Færdig: ' + record.name;
    el('liveResultGrid').innerHTML = window.SRM.metrics.renderSummaryCardsHtml(record.summary);
    if (el('liveWingateWrap') && el('liveWingateCanvas')) {
      var showWg = (record.testType === 'WINGATE_30' || record.testType === 'PEAK_6S');
      el('liveWingateWrap').style.display = showWg ? 'block' : 'none';
      if (showWg) {
        if (el('liveWingateTitle')) {
          el('liveWingateTitle').textContent = record.testType === 'WINGATE_30'
            ? '30s Wingate – Effekt, 5s-Blokke, Kadence & Fatigue Index'
            : '6s Peak Power – Sprint- & Kadenceprofil';
        }
        refreshWingateView('live');
      }
    }
    if (el('liveResultStages')) {
      el('liveResultStages').innerHTML = window.SRM.metrics.renderStagesTableHtml(record.summary.stages, record.summary);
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
    var timeRunning = Boolean(state.connected || state.recording || state.stepActive || state.workoutActive || state.perfActive || state.sprintActive);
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

    var closedSplitAvg = getCurrentSplitMeanWatts();
    var closedSummary = '';
    if (closedSplitAvg !== null && (state.recording || state.markers.length > 0) && state.splitCount >= 2) {
      closedSummary = state.splitLabelFrom + '→' + shortLbl + ': ' + closedSplitAvg + ' W';
    }
    resetLiveSplitAccumulator(shortLbl, closedSummary);

    state.markers.push({ elapsed_s: elapsed, label: lbl, watts: state.wattsRaw, splitAvgW: closedSplitAvg, stage: state.stepStage || '' });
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

    if (closedSummary && el('mWattSub')) {
      var curWin = Number(el('rollingWindowSelect').value) || 3;
      var rPrefix = curWin > 1 ? ('Rå: ' + state.wattsRaw + ' W') : ('1s: ' + state.wattsRaw + ' W');
      el('mWattSub').innerHTML = escapeHtml(rPrefix) + ' &bull; <span class="split-avg-tag">' + escapeHtml(closedSummary) + '</span>';
    }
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

    el('mTarget').textContent = mode === 'ERG'
      ? state.targetWatts
      : (mode === 'MANUAL' ? ('B' + state.manualBrake) : (mode === 'PERF' ? 'MAX' : 'FRI'));
    el('mStageSub').textContent = mode === 'ERG'
      ? ('Fast mål låst (' + state.targetWatts + ' W)')
      : (mode === 'PERF'
        ? 'Sprint / All-Out'
        : (mode === 'MANUAL'
          ? 'Fast bremse'
          : (state.freeBrake > 0 ? ('Vej-bremse B' + state.freeBrake) : 'Kun inerti (B0)')));
    if (mode === 'MANUAL') {
      updateManualBrakeUI();
    }
    if (mode === 'FREE') {
      state.brakeLevel = state.freeBrake;
      el('mBrake').textContent = state.freeBrake;
      el('mBrakeSub').textContent = state.freeBrake > 0 ? ('Fri / Vej-modstand (' + state.freeBrake + ')') : 'Fri (Kun inerti • Turbo)';
      updateFreeRoadUI();
    }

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

  function updateErgDeadbandUI() {
    var pct = el('ergDeadbandSelect') ? (Number(el('ergDeadbandSelect').value) || 5) : (state.ergDeadbandPct || 5);
    state.ergDeadbandPct = Math.max(2, Math.min(12, pct));
    var tolW = Math.max(5, Math.round(state.targetWatts * (state.ergDeadbandPct / 100)));
    if (el('ergDeadbandInfo')) {
      el('ergDeadbandInfo').textContent = 'Ro-zone: ±' + tolW + ' W (' + (state.targetWatts - tolW) + '–' + (state.targetWatts + tolW) + ' W)';
    }
    window.SRM.charts.updateTargetAccuracyUI(state);
    window.SRM.charts.drawLiveChart(canvas, state.graphData, true, state);
  }

  function setTargetWatts(w) {
    var nextW = Math.max(20, Math.min(1500, Math.round(w)));
    var jumpW = Math.abs(nextW - state.targetWatts);
    if (nextW !== state.targetWatts) {
      state.ergLockedBrake = 0;
      state.ergAnchorCad = 0;
      state.ergAnchorFly = 0;
      state.ergSteadyCount = 0;
      state._ergCadShiftTicks = 0;
      state._ergShockTicks = 0;
    }
    if (jumpW >= 12) {
      var keepFrac = jumpW <= 45 ? 0.65 : 0.40;
      state.ergITrim = Math.round((state.ergITrim || 0) * keepFrac);
      if (!state.brakeIsIdle && (state.stepActive || state.workoutActive || jumpW >= 20)) {
        state._ergStepTransitionPending = true;
      }
    }
    state.targetWatts = nextW;
    el('manualWatt').value = state.targetWatts;
    if (state.mode === 'ERG') {
      el('mTarget').textContent = state.targetWatts;
      if (!state.stepActive && !state.workoutActive) {
        el('mStageSub').textContent = 'Fast mål låst (' + state.targetWatts + ' W)';
      }
    }
    updateErgLockButtonUI(false);
    updateErgDeadbandUI();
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

  function getDefaultGear12Ratio() {
    return (window.SRM.protocol && window.SRM.protocol.getGear12RefRatio)
      ? window.SRM.protocol.getGear12RefRatio()
      : 132.25;
  }

  function estimateRohloffGear(ratio) {
    if (!ratio || ratio < 40) return null;
    if (window.SRM.protocol && window.SRM.protocol.estimateRohloffGearFromRatio) {
      return window.SRM.protocol.estimateRohloffGearFromRatio(ratio);
    }
    var g = 12 + Math.log(ratio / 132.25) / Math.log(1.136);
    return Math.max(1, Math.min(14, Math.round(g)));
  }

  function getActiveOrSelectedManualRatio() {
    var sel = el('manualRefGear') ? el('manualRefGear').value : 'AUTO';
    if (sel && sel !== 'AUTO' && window.SRM.protocol && window.SRM.protocol.ratioForRohloffGear) {
      return window.SRM.protocol.ratioForRohloffGear(Number(sel));
    }
    return state.flyPerCadRatio || getDefaultGear12Ratio();
  }

  function predictSteadyWatts(brakeVal, rpm, ratio) {
    var b = Math.max(0, Number(brakeVal) || 0);
    var r = ratio || state.flyPerCadRatio || getDefaultGear12Ratio();
    var fly = rpm * r;
    if (window.SRM.protocol && window.SRM.protocol.predictWattsAtBrakeAndFly) {
      return Math.round(window.SRM.protocol.predictWattsAtBrakeAndFly(b, fly));
    }
    var fNorm = Math.max(0.35, fly / 8000);
    var wMech = 55.079 * Math.pow(fNorm, 1.039);
    if (b <= 423.4) return Math.round(wMech);
    return Math.round(wMech + 99.569 * Math.pow((b - 423.4) / 1750, 1.624) * Math.pow(fNorm, 1.223));
  }

  function solveBrakeForTargetWatts(targetW, rpm, ratio) {
    var r = ratio || state.flyPerCadRatio || getDefaultGear12Ratio();
    var fly = rpm * r;
    if (window.SRM.protocol && window.SRM.protocol.solveFeedforwardBrake) {
      var solved = window.SRM.protocol.solveFeedforwardBrake(targetW, fly);
      return Math.max(480, Math.min(3950, Math.round(solved / 25) * 25));
    }
    return 1500;
  }

  function updateManualBrakeUI() {
    if (el('manualBrakeSlider')) el('manualBrakeSlider').value = state.manualBrake;
    if (el('manualBrakeVal')) el('manualBrakeVal').textContent = state.manualBrake;
    var ratio = getActiveOrSelectedManualRatio();
    var gEst = estimateRohloffGear(ratio) || 12;
    var isLiveMeasured = Boolean(state.flyPerCadRatio && (!el('manualRefGear') || el('manualRefGear').value === 'AUTO'));

    if (el('manualGearBadge')) {
      el('manualGearBadge').textContent = (isLiveMeasured ? 'Live Gear ~' : 'Valgt Gear ~') + gEst + ' (F/RPM ' + Math.round(ratio) + ')';
    }
    if (el('manualPowerPreview')) {
      var w80 = predictSteadyWatts(state.manualBrake, 80, ratio);
      var w90 = predictSteadyWatts(state.manualBrake, 90, ratio);
      el('manualPowerPreview').textContent = 'Gear ~' + gEst + ': ~' + w80 + ' W @ 80 RPM • ~' + w90 + ' W @ 90 RPM';
    }
    var pBtns = document.querySelectorAll('.presetBrakeBtn');
    for (var i = 0; i < pBtns.length; i++) {
      var bVal = Number(pBtns[i].getAttribute('data-val')) || 1500;
      var baseLbl = pBtns[i].getAttribute('data-label') || (bVal <= 1400 ? 'Let' : (bVal <= 2300 ? 'Mellem' : 'Tung'));
      var wEst90 = predictSteadyWatts(bVal, 90, ratio);
      pBtns[i].textContent = baseLbl + ' (~' + wEst90 + ' W @ 90rpm / ' + bVal + ')';
      pBtns[i].classList.toggle('active', bVal === state.manualBrake);
    }
    if (state.mode === 'MANUAL') {
      el('mTarget').textContent = 'B' + state.manualBrake;
      el('mBrake').textContent = state.manualBrake;
      state.modeChanged = true;
    }
  }

  function updateLiveGearIndicator() {
    var ratio = state.flyPerCadRatio || getDefaultGear12Ratio();
    var gEst = estimateRohloffGear(ratio);
    if (el('freeGearEstBadge') && gEst) {
      el('freeGearEstBadge').textContent = (state.flyPerCadRatio ? 'Live Gear ~' : 'Ref Gear ~') + gEst + ' (F/RPM ' + Math.round(ratio) + ')';
    }
    updateManualBrakeUI();
    if (state.mode === 'FREE') {
      updateFreePowerPreviewText();
    }
    if (state.mode === 'PERF') {
      updatePerfControlsUI();
    }
  }

  function updateFreePowerPreviewText() {
    if (!el('freePowerPreview')) return;
    var ratio = state.flyPerCadRatio || getDefaultGear12Ratio();
    var gEst = estimateRohloffGear(ratio) || 12;
    var w85 = predictSteadyWatts(state.freeBrake, 85, ratio);
    var w95 = predictSteadyWatts(state.freeBrake, 95, ratio);
    el('freePowerPreview').textContent = 'Gear ~' + gEst + ': ~' + w85 + ' W @ 85 RPM • ~' + w95 + ' W @ 95 RPM';
  }

  function updateFreeRoadUI() {
    if (el('freeBrakeSlider')) el('freeBrakeSlider').value = state.freeBrake;
    if (el('freeBrakeVal')) el('freeBrakeVal').textContent = state.freeBrake;
    var btns = document.querySelectorAll('.freeProfileBtn');
    for (var i = 0; i < btns.length; i++) {
      var bVal = Number(btns[i].getAttribute('data-brake'));
      btns[i].classList.toggle('active', bVal === state.freeBrake);
    }
    updateFreePowerPreviewText();
    if (state.mode === 'FREE') {
      el('mStageSub').textContent = state.freeBrake > 0 ? ('Vej-bremse B' + state.freeBrake) : 'Kun inerti (B0)';
      el('mBrake').textContent = state.freeBrake;
      state.modeChanged = true;
    }
  }

  function selectPerfSubTab(sub) {
    state.perfSubTab = sub;
    if (el('subTab6s')) el('subTab6s').classList.toggle('active', sub === '6S');
    if (el('subTabWingate')) el('subTabWingate').classList.toggle('active', sub === 'WINGATE');
    if (el('subTab5m')) el('subTab5m').classList.toggle('active', sub === '5M');

    if (el('subPanel6s')) el('subPanel6s').style.display = sub === '6S' ? 'block' : 'none';
    if (el('subPanelWingate')) el('subPanelWingate').style.display = sub === 'WINGATE' ? 'block' : 'none';
    if (el('subPanel5m')) el('subPanel5m').style.display = sub === '5M' ? 'block' : 'none';

    if (!state.perfActive) {
      var previewType = sub === 'WINGATE' ? 'WINGATE_30' : (sub === '5M' ? 'ALLOUT_5M' : 'PEAK_6S');
      state.perfActiveBrake = getEffectivePerfBrakeForType(previewType);
      state.modeChanged = true;
    }
    updatePerfControlsUI();
  }

  function getEffectivePerfBrakeForType(type) {
    if (type === 'WINGATE_30') {
      return Math.max(0, Math.min(4095, Math.round(Number(el('perfBrakeVal') ? el('perfBrakeVal').value : 3150) || 3150)));
    }
    if (type === 'ALLOUT_5M') {
      return Math.max(0, Math.min(4095, Math.round(Number(el('perfAlloutBrakeVal') ? el('perfAlloutBrakeVal').value : 2350) || 2350)));
    }
    var raw6 = el('perf6sBrakeVal') ? Number(el('perf6sBrakeVal').value) : 2500;
    return Math.max(0, Math.min(4095, Math.round(isNaN(raw6) ? 2500 : raw6)));
  }

  function syncPresetHighlight(selector, curVal) {
    var list = document.querySelectorAll(selector);
    for (var i = 0; i < list.length; i++) {
      list[i].classList.toggle('active', Number(list[i].getAttribute('data-val')) === curVal);
    }
  }

  function updatePerfControlsUI() {
    var ratio = state.flyPerCadRatio || getDefaultGear12Ratio();
    var gEst = estimateRohloffGear(ratio) || 12;

    var b6 = getEffectivePerfBrakeForType('PEAK_6S');
    var reps6 = Math.max(1, Math.min(20, Math.round(Number(el('perfTargetReps') ? el('perfTargetReps').value : 2) || 2)));
    syncPresetHighlight('.p6Preset', b6);
    if (el('p6PowerPreview')) {
      var w6_125 = predictSteadyWatts(b6, 125, ratio);
      el('p6PowerPreview').textContent = b6 > 0
        ? ('Gear ~' + gEst + ': ~' + w6_125 + ' W magnet-modstand @ 125 RPM + svinghjulsinerti')
        : 'Kun svinghjulets accelerations-inerti (bremse = 0)';
    }
    if (el('p6TriggerWrap') && el('p6StartMode')) {
      el('p6TriggerWrap').style.display = el('p6StartMode').value === 'AUTO_DETECT' ? 'flex' : 'none';
    }
    if (el('start6sBtn') && !state.perfActive) {
      el('start6sBtn').innerHTML = '&#9889; Klargør 6 sek Peak Test (' + reps6 + (reps6 === 1 ? ' sprint)' : ' sprinter)');
    }

    var bWg = getEffectivePerfBrakeForType('WINGATE_30');
    var repsWg = Math.max(1, Math.min(10, Math.round(Number(el('wgTargetReps') ? el('wgTargetReps').value : 1) || 1)));
    syncPresetHighlight('.wgPreset', bWg);
    if (el('wgPowerPreview')) {
      var wWg125 = predictSteadyWatts(bWg, 125, ratio);
      var wWg90 = predictSteadyWatts(bWg, 90, ratio);
      el('wgPowerPreview').textContent = 'Gear ~' + gEst + ': ~' + wWg125 + ' W @ 125 RPM (start) → ~' + wWg90 + ' W @ 90 RPM (slut)';
    }
    if (el('wgTriggerWrap') && el('wgStartMode')) {
      el('wgTriggerWrap').style.display = el('wgStartMode').value === 'AUTO_DETECT' ? 'flex' : 'none';
    }
    if (el('startWingateBtn') && !state.perfActive) {
      el('startWingateBtn').innerHTML = '&#128293; Klargør 30 sek Wingate (' + (repsWg === 1 ? '1 test' : (repsWg + ' tests')) + ')';
    }

    var bAo = getEffectivePerfBrakeForType('ALLOUT_5M');
    syncPresetHighlight('.aoPreset', bAo);
    if (el('aoPowerPreview')) {
      var wAo85 = predictSteadyWatts(bAo, 85, ratio);
      var wAo92 = predictSteadyWatts(bAo, 92, ratio);
      var wAo100 = predictSteadyWatts(bAo, 100, ratio);
      el('aoPowerPreview').textContent = 'Gear ~' + gEst + ' steady: ~' + wAo85 + ' W (85 RPM) • ~' + wAo92 + ' W (92 RPM) • ~' + wAo100 + ' W (100 RPM)';
    }

    if (!state.perfActive && state.mode === 'PERF') {
      var curSubType = state.perfSubTab === 'WINGATE' ? 'WINGATE_30' : (state.perfSubTab === '5M' ? 'ALLOUT_5M' : 'PEAK_6S');
      state.perfActiveBrake = getEffectivePerfBrakeForType(curSubType);
      state.modeChanged = true;
    }
  }

  function calcRecommended6sBrake() {
    var weightKg = Math.max(35, Math.min(160, Number(el('athleteWeight').value) || 75));
    var recB = Math.round((1300 + weightKg * 16.5) / 50) * 50;
    recB = Math.max(1600, Math.min(3800, recB));
    if (el('perf6sBrakeVal')) el('perf6sBrakeVal').value = recB;
    updatePerfControlsUI();
    window.SRM.storage.saveSettings();
    updatePerfStatusText('6s Sprint-bremse sat til ' + recB + ' (ud fra ' + weightKg + ' kg vægt, så du undgår at spinne ud ved 4–6 sek).', '#d8b4fe');
  }

  function calcRecommendedWingateBrake() {
    var weightKg = Math.max(35, Math.min(160, Number(el('athleteWeight').value) || 75));
    var recB = Math.round((1650 + weightKg * 20) / 50) * 50;
    recB = Math.max(2000, Math.min(3950, recB));
    if (el('perfBrakeVal')) el('perfBrakeVal').value = recB;
    updatePerfControlsUI();
    window.SRM.storage.saveSettings();
    updatePerfStatusText('Wingate-bremse sat til ' + recB + ' (ud fra ' + weightKg + ' kg ryttervægt ~0.075 kp/kg).', '#fbbf24');
  }

  function calcRecommendedAlloutBrake() {
    var ftpW = Math.max(100, Math.min(600, Number(el('ftpInput') ? el('ftpInput').value : 250) || 250));
    var target5mW = Math.round(ftpW * 1.18);
    var ratio = state.flyPerCadRatio || getDefaultGear12Ratio();
    var gEst = estimateRohloffGear(ratio) || 12;
    var recB = solveBrakeForTargetWatts(target5mW, 92, ratio);
    if (el('perfAlloutBrakeVal')) el('perfAlloutBrakeVal').value = recB;
    updatePerfControlsUI();
    window.SRM.storage.saveSettings();
    updatePerfStatusText(
      '5-min All-Out bremse sat til ' + recB + ' (~' + target5mW + ' W ved 92 RPM i gear ~' + gEst + ' – skift frit Rohloff-gear undervejs!).',
      '#38bdf8'
    );
  }

  function setPerfButtonsDisabled(running) {
    el('abortPerfBtn').disabled = !running;
    el('start6sBtn').disabled = running;
    el('startWingateBtn').disabled = running;
    el('start5mBtn').disabled = running;
    if (el('skipPerfRestBtn')) {
      var inRest = running && state.perfPhase === 'REST_COOLDOWN';
      el('skipPerfRestBtn').style.display = inRest ? 'inline-flex' : 'none';
    }
    if (el('finishPerfSeriesBtn')) {
      var canSaveEarly = running && state.perfRepPeaks && state.perfRepPeaks.length >= 1 && state.perfPhase !== 'SPRINTING';
      el('finishPerfSeriesBtn').style.display = canSaveEarly ? 'inline-flex' : 'none';
    }
  }

  function updatePerfStatusText(msg, color) {
    if (!el('perfSeriesStatus')) return;
    el('perfSeriesStatus').textContent = msg;
    el('perfSeriesStatus').style.color = color || 'var(--muted)';
  }

  function formatPerfRunLabel() {
    if (state.perfTargetReps > 1) {
      var unit = state.currentTestType === 'WINGATE_30' ? 'Wingate' : '6s Sprint';
      return unit + ' ' + state.perfCurrentRep + ' af ' + state.perfTargetReps;
    }
    return state.perfTitlePrefix;
  }

  function triggerPerfSprintNow() {
    if (!state.perfActive || state.perfPhase === 'SPRINTING') return;
    var now = Date.now();
    state.perfPhase = 'SPRINTING';
    state.perfLeadInLeft = 0;
    state.perfStartMs = now;
    state.perfElapsedMs = 0;
    state.perfLastBeepSec = 0;
    state.perfCurRepPeak = state.wattsRaw || 0;
    state.modeChanged = true;

    state.brakeLevel = state.perfActiveBrake;
    el('mBrake').textContent = state.perfActiveBrake;

    if (!state.recording) {
      var seriesTitle = state.perfTargetReps > 1
        ? (state.perfTargetReps + 'x ' + state.perfTitlePrefix)
        : state.perfTitlePrefix;
      startRecording(seriesTitle, state.currentTestType);
    }

    state.perfRepStartSampleIdx = state.samples.length;
    var mkPrefix = state.currentTestType === 'WINGATE_30'
      ? (state.perfTargetReps > 1 ? ('Wingate' + state.perfCurrentRep) : 'Wingate')
      : (state.currentTestType === 'ALLOUT_5M' ? 'AllOut5m' : ('Sprint' + state.perfCurrentRep));

    if (state.perfPreBuffer && state.perfPreBuffer.length > 0) {
      var cutoff = now - 850;
      var addedFirst = false;
      for (var bi = 0; bi < state.perfPreBuffer.length; bi++) {
        var ps = state.perfPreBuffer[bi];
        if (ps.timestamp_ms >= cutoff) {
          var copyS = Object.assign({}, ps);
          copyS.stage = state.perfCurrentRep;
          copyS.elapsed_s = ((copyS.timestamp_ms - state.recStartTime) / 1000).toFixed(2);
          copyS.step_elapsed_s = Number(((copyS.timestamp_ms - now) / 1000).toFixed(2));
          if (!addedFirst) {
            copyS.marker = mkPrefix + '@' + Math.max(0, (now - state.recStartTime) / 1000).toFixed(1) + 's';
            addedFirst = true;
          }
          state.samples.push(copyS);
        }
      }
      el('sampleCount').textContent = state.samples.length;
    } else {
      state._pendingMarkerLabel = mkPrefix + '@' + Math.max(0, (now - state.recStartTime) / 1000).toFixed(1) + 's';
    }
    state.perfPreBuffer = [];

    var shortMk = state.currentTestType === 'WINGATE_30' ? ('W' + state.perfCurrentRep) : ('S' + state.perfCurrentRep);
    state.markers.push({
      elapsed_s: Math.max(0, (now - state.recStartTime) / 1000).toFixed(1),
      label: mkPrefix,
      watts: state.wattsRaw,
      stage: state.perfCurrentRep
    });
    if (el('markerCount')) el('markerCount').textContent = state.markers.length;
    if (state.graphData.length > 0) state.graphData[state.graphData.length - 1].marker = shortMk;

    playBeep(1200, 280, 'square');
    setPerfButtonsDisabled(true);
    updatePerfStatusText('⚡ ' + formatPerfRunLabel() + ' IGANG – GIV ALT! (' + state.perfDurationS + ' sek • Bremse ' + state.perfActiveBrake + ')', '#4ade80');
    refreshTimeCard();
  }

  function checkPerfAutoTrigger(wattsFloat, cadFloat, nowMs) {
    if (state.perfPhase !== 'ARMED') return;
    if (nowMs - state.perfArmedSinceMs < 750) return;

    var trigW = state.perfTriggerW || 260;
    var baseW = 0, baseCad = 0, bCnt = 0;
    for (var i = 0; i < state.perfPreBuffer.length; i++) {
      var s = state.perfPreBuffer[i];
      if (nowMs - s.timestamp_ms >= 400) {
        baseW += Number(s.watts) || 0;
        baseCad += Number(s.cadence_est) || 0;
        bCnt++;
      }
    }
    var avgBaseW = bCnt > 0 ? (baseW / bCnt) : wattsFloat;
    var avgBaseCad = bCnt > 0 ? (baseCad / bCnt) : cadFloat;

    var hitThresholdWithSurge = (wattsFloat >= trigW) && (bCnt < 2 || (wattsFloat - avgBaseW) >= 65 || wattsFloat >= trigW * 1.25);
    var hitExplosiveJump = (bCnt >= 3) && (wattsFloat >= Math.max(175, trigW * 0.78)) &&
      ((wattsFloat - avgBaseW) >= 120) && ((cadFloat - avgBaseCad) >= 8);

    if (hitThresholdWithSurge || hitExplosiveJump) {
      triggerPerfSprintNow();
    }
  }

  function armNextPerfSprint() {
    state.perfPhase = 'ARMED';
    state.perfArmedSinceMs = Date.now();
    state.perfRestEndMs = 0;
    state.perfPreBuffer = [];
    state.perfElapsedMs = 0;
    state.modeChanged = true;

    var shownBrake = (state.perfEasyRollIn && state.perfActiveBrake > 1150) ? 1150 : state.perfActiveBrake;
    state.brakeLevel = shownBrake;
    el('mBrake').textContent = shownBrake;

    playBeep(880, 150, 'sine');
    setPerfButtonsDisabled(true);
    var runLbl = formatPerfRunLabel();
    var brkInfo = (state.perfEasyRollIn && state.perfActiveBrake > 1150)
      ? (' • Let indrulning (låser bremse ' + state.perfActiveBrake + ' ved antrit)')
      : (' • Bremse ' + state.perfActiveBrake);
    updatePerfStatusText('🟢 KLAR til ' + runLbl + brkInfo + ' – træd maks an når du er klar (> ' + state.perfTriggerW + ' W)!', '#4ade80');
    refreshTimeCard();
  }

  function beginPerfCountdown() {
    state.perfPhase = 'COUNTDOWN';
    state.perfCountdownEndMs = Date.now() + 3000;
    state.perfLeadInLeft = 3;
    state.perfPreBuffer = [];
    state.modeChanged = true;
    playBeep(700, 130, 'sine');
    setPerfButtonsDisabled(true);
    updatePerfStatusText('⏳ Nedtælling til ' + formatPerfRunLabel() + ': 3...', '#fbbf24');
    refreshTimeCard();
  }

  function startPerfProtocol(type, durationSec, titlePrefix) {
    if (state.workoutActive) stopWorkout(false);
    if (state.stepActive) stopStepTest(false, false);
    if (state.perfActive) abortPerfProtocol(false);

    var reps = 1;
    var restSec = 90;
    var trigW = 260;
    var startMode = 'AUTO_DETECT';
    var easyRollIn = true;

    if (type === 'PEAK_6S') {
      selectPerfSubTab('6S');
      reps = Math.max(1, Math.min(20, Math.round(Number(el('perfTargetReps').value) || 2)));
      restSec = Math.max(0, Math.min(600, Math.round(Number(el('perfRestSec').value) || 0)));
      startMode = el('p6StartMode') ? el('p6StartMode').value : 'AUTO_DETECT';
      trigW = Math.max(100, Math.min(900, Math.round(Number(el('perfTriggerW').value) || 260)));
      easyRollIn = true;
    } else if (type === 'WINGATE_30') {
      selectPerfSubTab('WINGATE');
      reps = Math.max(1, Math.min(10, Math.round(Number(el('wgTargetReps') ? el('wgTargetReps').value : 1) || 1)));
      restSec = 120;
      startMode = el('wgStartMode') ? el('wgStartMode').value : 'AUTO_DETECT';
      trigW = Math.max(120, Math.min(900, Math.round(Number(el('wgTriggerW') ? el('wgTriggerW').value : 260) || 260)));
      easyRollIn = el('wgEasyRollIn') ? Boolean(el('wgEasyRollIn').checked) : true;
    } else {
      selectPerfSubTab('5M');
      reps = 1;
      restSec = 0;
      startMode = el('aoStartMode') ? el('aoStartMode').value : 'COUNTDOWN_3S';
      trigW = 200;
      easyRollIn = false;
    }

    var targetBrk = getEffectivePerfBrakeForType(type);
    state.currentTestType = type;
    state.perfActiveBrake = targetBrk;
    state.perfEasyRollIn = easyRollIn;
    state.perfStartModeActive = startMode;

    applyMode('PERF', true);
    state.modeChanged = true;

    el('mStageSub').textContent = titlePrefix + (targetBrk > 0 ? (' (B' + targetBrk + ')') : ' (B0)');

    state.perfActive = true;
    state.perfDurationS = durationSec;
    state.perfTitlePrefix = titlePrefix;
    state.perfTargetReps = reps;
    state.perfRestSec = restSec;
    state.perfRestEndMs = 0;
    state.perfLastRestBeepSec = 0;
    state.perfCurrentRep = 1;
    state.perfTriggerW = trigW;
    state.perfElapsedMs = 0;
    state.perfPreBuffer = [];
    state.perfRepPeaks = [];
    state.perfCurRepPeak = 0;
    state.perfTotalActiveOffsetMs = 0;

    if (state.recording) {
      state.recording = false;
    }
    hidePreviousTestBanner(true);
    setPerfButtonsDisabled(true);

    if (startMode === 'AUTO_DETECT') {
      armNextPerfSprint();
    } else if (startMode === 'COUNTDOWN_3S') {
      beginPerfCountdown();
    } else {
      triggerPerfSprintNow();
    }

    state.perfTimer = setInterval(function () {
      if (!state.perfActive) return;
      var now = Date.now();

      if (state.perfPhase === 'COUNTDOWN') {
        var remMs = state.perfCountdownEndMs - now;
        if (remMs <= 1200 && state.perfEasyRollIn && state.brakeLevel !== state.perfActiveBrake) {
          state.modeChanged = true;
        }
        if (remMs <= 0) {
          triggerPerfSprintNow();
          return;
        }
        var ceilSec = Math.ceil(remMs / 1000);
        if (ceilSec !== state.perfLeadInLeft) {
          state.perfLeadInLeft = ceilSec;
          playBeep(700, 130, 'sine');
          updatePerfStatusText('⏳ Nedtælling til ' + formatPerfRunLabel() + ': ' + ceilSec + '...', '#fbbf24');
          refreshTimeCard();
        }
        return;
      }

      if (state.perfPhase === 'REST_COOLDOWN') {
        var restRemMs = (state.perfRestEndMs || 0) - now;
        var restRemS = Math.max(0, Math.ceil(restRemMs / 1000));
        if (restRemS === 10 && state.perfLastRestBeepSec !== 10) {
          state.perfLastRestBeepSec = 10;
          playBeep(660, 110, 'sine');
        } else if (restRemS === 5 && state.perfLastRestBeepSec !== 5) {
          state.perfLastRestBeepSec = 5;
          playBeep(740, 110, 'sine');
        }
        if (restRemMs <= 0 && now >= state.perfCooldownUntilMs) {
          if ((state.wattsRaw || 0) < state.perfTriggerW * 0.72) {
            if (state.perfStartModeActive === 'COUNTDOWN_3S' && state.perfRestSec >= 10) {
              beginPerfCountdown();
            } else {
              armNextPerfSprint();
            }
            return;
          }
        }
        refreshTimeCard();
        return;
      }

      if (state.perfPhase === 'SPRINTING') {
        state.perfElapsedMs = now - state.perfStartMs;
        var remSprintS = Math.ceil((state.perfDurationS * 1000 - state.perfElapsedMs) / 1000);
        if (remSprintS <= 3 && remSprintS > 0 && remSprintS !== state.perfLastBeepSec) {
          state.perfLastBeepSec = remSprintS;
          playBeep(840, 75, 'sine');
        }
        refreshTimeCard();

        if (state.perfElapsedMs >= state.perfDurationS * 1000) {
          if (state.currentTestType === 'PEAK_6S' || state.currentTestType === 'WINGATE_30') {
            state.perfPhase = 'POST_TAIL';
            state.perfPostTailEndMs = now + 1450;
            state.modeChanged = true;
            playBeep(620, 220, 'triangle');
            updatePerfStatusText('✓ Tid gået (' + state.perfDurationS + 's) – fanger sidste 1 Hz SRM-krankpakke...', '#38bdf8');
            refreshTimeCard();
          } else {
            completeCurrentPerfRep();
          }
        }
        return;
      }

      if (state.perfPhase === 'POST_TAIL') {
        state.perfElapsedMs = now - state.perfStartMs;
        if (now >= (state.perfPostTailEndMs || now)) {
          completeCurrentPerfRep();
        }
      }
    }, 50);
  }

  async function completeCurrentPerfRep() {
    var finishedPeak = state.perfCurRepPeak || state.peakWatts || 0;
    state.perfRepPeaks.push(finishedPeak);

    if (state.perfCurrentRep < state.perfTargetReps) {
      playBeep(620, 200, 'triangle');
      setTimeout(function () { playBeep(820, 180, 'triangle'); }, 220);

      var doneRep = state.perfCurrentRep;
      state.perfCurrentRep++;
      state.perfPhase = 'REST_COOLDOWN';
      var now = Date.now();
      state.perfCooldownUntilMs = now + 3500;
      state.perfRestEndMs = state.perfRestSec > 0 ? (now + state.perfRestSec * 1000) : (now + 3500);
      state.perfLastRestBeepSec = 0;
      state.perfPreBuffer = [];
      state.modeChanged = true;
      setPerfButtonsDisabled(true);

      var pauseInfo = state.perfRestSec > 0
        ? ('Hvile-timer ' + formatTime(state.perfRestSec) + ' (eller klik "Klar nu")')
        : 'Rul roligt – klargør straks næste sprint';
      updatePerfStatusText(
        '✓ Sprint ' + doneRep + '/' + state.perfTargetReps + ' gemt (Peak ' + finishedPeak + ' W) • ' + pauseInfo,
        '#38bdf8'
      );
      refreshTimeCard();
      return;
    }

    await finishPerfProtocol();
  }

  async function finishPerfProtocol() {
    if (state.perfTimer) clearInterval(state.perfTimer);
    state.perfTimer = null;
    state.perfActive = false;
    state.perfPhase = 'IDLE';
    state.perfLeadInLeft = 0;
    state.perfPreBuffer = [];
    playBeep(540, 450, 'triangle');

    setPerfButtonsDisabled(false);
    updatePerfControlsUI();
    state.modeChanged = true;

    if (state.recording && state.samples.length > 0) {
      if (state.perfRepPeaks.length > 1) {
        state.currentTestName = state.perfRepPeaks.length + 'x ' + state.perfTitlePrefix + ' ' + new Date().toLocaleString('da-DK');
      }
      await stopAndSaveRecording();
      updatePerfStatusText('✓ Serie færdig og gemt (' + Math.max(1, state.perfRepPeaks.length) + ' sprint' + (state.perfRepPeaks.length > 1 ? 'er' : '') + ').', '#4ade80');
    } else {
      updatePerfStatusText('Klar til ny sprint-test.', 'var(--muted)');
    }
    refreshTimeCard();
  }

  function abortPerfProtocol(saveIfCompletedReps) {
    if (state.perfTimer) clearInterval(state.perfTimer);
    state.perfTimer = null;
    var hadCompletedReps = state.perfRepPeaks && state.perfRepPeaks.length > 0;
    state.perfActive = false;
    state.perfPhase = 'IDLE';
    state.perfLeadInLeft = 0;
    state.perfPreBuffer = [];
    setPerfButtonsDisabled(false);
    updatePerfControlsUI();

    if (saveIfCompletedReps && hadCompletedReps && state.recording && state.samples.length > 0) {
      state.currentTestName = state.perfRepPeaks.length + 'x ' + state.perfTitlePrefix + ' ' + new Date().toLocaleString('da-DK');
      stopAndSaveRecording();
      updatePerfStatusText('✓ Afsluttet og gemt ' + state.perfRepPeaks.length + ' gennemført(e) sprint(er).', '#4ade80');
    } else {
      if (state.recording) {
        state.recording = false;
        syncWakeLock();
        el('recStartBtn').disabled = false;
        el('recStopBtn').disabled = true;
        el('recStateHint').textContent = '(Afbrudt)';
        el('recStateHint').style.color = 'var(--muted)';
        window.SRM.storage.clearActiveDraft();
      }
      updatePerfStatusText('Test afbrudt.', 'var(--muted)');
    }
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
    updateCadenceTargetUI();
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
    updateCadenceTargetUI();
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
    if (el('recentTestsCount')) el('recentTestsCount').textContent = Math.min(all.length, 3);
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

  async function renderComparePanel(allTests) {
    var panel = el('compareTestsPanel');
    var clearBtn = el('clearCompareBtn');
    var hintPill = el('compareHintPill');
    if (!panel) return;
    var list = allTests || (await window.SRM.storage.getAllTestRecords());
    var picked = [];
    for (var i = 0; i < compareSelectedIds.length; i++) {
      for (var j = 0; j < list.length; j++) {
        if (list[j].id === compareSelectedIds[i]) { picked.push(list[j]); break; }
      }
    }
    if (clearBtn) clearBtn.style.display = picked.length > 0 ? 'inline-flex' : 'none';
    if (hintPill) {
      hintPill.textContent = picked.length === 1
        ? '1 test valgt – vælg 1 test mere i kolonnen "Sml." for overlay-sammenligning'
        : (picked.length >= 2 ? 'Sammenligner 2 valgte tests (A vs. B)' : 'Markér 2 tests i "Sml." for direkte overlay-sammenligning');
    }
    if (picked.length < 2) {
      panel.style.display = 'none';
      return;
    }
    var A = picked[0], B = picked[1];
    panel.style.display = 'block';
    if (el('compareTestsTitle')) {
      el('compareTestsTitle').textContent = 'Sammenligning: A (' + A.name + ')  vs.  B (' + B.name + ')';
    }
    var dAvg = (Number(B.avgWatts) || 0) - (Number(A.avgWatts) || 0);
    var dPeak = (Number(B.peakWatts) || 0) - (Number(A.peakWatts) || 0);
    var kjA = (A.summary && A.summary.totalKj) || 0;
    var kjB = (B.summary && B.summary.totalKj) || 0;
    var dKj = Number((kjB - kjA).toFixed(1));
    function fmtD(v, unit) { return (v > 0 ? '+' : '') + v + ' ' + unit; }
    if (el('compareDeltaGrid')) {
      el('compareDeltaGrid').innerHTML =
        '<div class="res-item"><div class="k">Gns. Effekt (A → B)</div><div class="v">' + A.avgWatts + ' → ' + B.avgWatts + ' W (' + fmtD(dAvg, 'W') + ')</div></div>' +
        '<div class="res-item"><div class="k">Peak Effekt (A → B)</div><div class="v">' + A.peakWatts + ' → ' + B.peakWatts + ' W (' + fmtD(dPeak, 'W') + ')</div></div>' +
        '<div class="res-item"><div class="k">Varighed (A → B)</div><div class="v">' + A.durationS + 's → ' + B.durationS + 's</div></div>' +
        '<div class="res-item"><div class="k">Arbejde (A → B)</div><div class="v">' + kjA + ' → ' + kjB + ' kJ (' + fmtD(dKj, 'kJ') + ')</div></div>';
    }
    if (el('compareOverlayCanvas') && window.SRM.charts.drawComparisonOverlayChart) {
      window.SRM.charts.drawComparisonOverlayChart(el('compareOverlayCanvas'), A, B);
    }
  }

  function openSavedTestDetail(test, allTests) {
    if (!test) return;
    var sumObj = test.summary || window.SRM.metrics.computeProtocolSummary(
      test.samples || [],
      { testType: test.testType, athleteWeight: test.athleteWeight || 75 }
    );
    activeDetailTest = Object.assign({}, test, { summary: sumObj });
    detailSprintFocusMode = (sumObj.stages && sumObj.stages.length > 1 && (test.testType === 'PEAK_6S' || test.testType === 'WINGATE_30'))
      ? 'OVERLAY'
      : 'BEST';

    el('selectedTestDetail').style.display = 'block';
    el('detailTitle').textContent = test.name;
    var flagsTxt = (test.qcFlags && test.qcFlags.length) ? (' • Flag: ' + test.qcFlags.join(', ')) : '';
    el('detailMeta').textContent =
      new Date(test.createdAt).toLocaleString('da-DK') + ' • Type: ' + (test.testType || 'GENERAL') +
      ' • Vægt: ' + (test.athleteWeight || 75) + ' kg • ' + test.sampleCount + ' målinger • QC: ' + test.qcStatus + flagsTxt;

    if (allTests && allTests.length > 0) {
      var idx = -1;
      for (var ti = 0; ti < allTests.length; ti++) {
        if (allTests[ti].id === test.id) { idx = ti; break; }
      }
      if (el('detailPrevBtn')) el('detailPrevBtn').disabled = idx <= 0;
      if (el('detailNextBtn')) el('detailNextBtn').disabled = (idx === -1 || idx >= allTests.length - 1);
    }

    el('detailMetricsGrid').innerHTML = window.SRM.metrics.renderSummaryCardsHtml(sumObj);
    if (el('detailWingateWrap') && el('detailWingateCanvas')) {
      var isWgOrPeak = (test.testType === 'WINGATE_30' || test.testType === 'PEAK_6S');
      el('detailWingateWrap').style.display = isWgOrPeak ? 'block' : 'none';
      if (isWgOrPeak) {
        if (el('detailWingateTitle')) {
          el('detailWingateTitle').textContent = test.testType === 'WINGATE_30'
            ? '30s Wingate – Effekt, 5s-Blokke, Kadence & Fatigue Index'
            : '6s Peak Power – Sprint- & Kadenceprofil';
        }
        refreshWingateView('detail');
      }
    }
    if (el('detailStagesWrap')) {
      el('detailStagesWrap').innerHTML = window.SRM.metrics.renderStagesTableHtml(sumObj.stages, sumObj);
    }
    var series = [];
    for (var k = 0; k < test.samples.length; k++) {
      var s = test.samples[k];
      series.push({ w: Number(s.watts) || 0, c: Number(s.cadence_est) || 0, hr: Number(s.hr_bpm) || 0, t: Number(s.target_watts) || 0, marker: s.marker ? String(s.marker).split('@')[0] : '' });
    }
    window.SRM.charts.drawLiveChart(el('detailChart'), series, false, state);
  }

  async function renderTestsList() {
    var wrap = el('testsTableWrap');
    var tests = await window.SRM.storage.getAllTestRecords();
    el('navTestCount').textContent = tests.length;
    if (tests.length === 0) {
      wrap.innerHTML = '<div class="empty-state">Ingen gemte testgange endnu. Start en protokol under "Live Test" eller indlæs en JSON-backup.</div>';
      renderComparePanel([]);
      return;
    }

    var html = '<table><thead><tr><th style="width:42px;">Sml.</th><th>Testnavn (Klik for detaljer)</th><th>Type</th><th>Tidspunkt</th><th>Varighed</th><th>Gns / Peak</th><th>Nøgletal</th><th>QC</th><th>Handlinger</th></tr></thead><tbody>';
    for (var i = 0; i < tests.length; i++) {
      var t = tests[i];
      var dt = new Date(t.createdAt).toLocaleString('da-DK');
      var badgeCls = t.qcStatus === 'OK' ? 'badge-ok' : (t.qcStatus === 'FEJL' ? 'badge-bad' : 'badge-warn');
      var isCmp = compareSelectedIds.indexOf(t.id) !== -1;
      var isActRow = activeDetailTest && activeDetailTest.id === t.id;
      var keyMetric = '--';
      if (t.summary) {
        if (t.summary.wmax) keyMetric = 'Wmax: ' + t.summary.wmax + ' W (' + t.summary.wmaxWkg + ' W/kg)';
        else if (t.testType === 'WINGATE_30') keyMetric = 'FI: ' + t.summary.fatigueIndexPct + '% • ' + t.summary.peakWkg + ' W/kg';
        else if (t.testType === 'PEAK_6S') keyMetric = '6s: ' + (t.summary.best6sW || t.avgWatts) + 'W • Peak: ' + t.peakWatts + 'W';
        else if (t.testType === 'ALLOUT_5M') keyMetric = t.summary.meanWkg + ' W/kg • ' + t.summary.totalKj + ' kJ';
        else if (t.summary.meanWkg) keyMetric = t.summary.meanWkg + ' W/kg';
      }
      html += '<tr class="' + (isActRow ? 'test-row-active' : '') + '">' +
        '<td><input type="checkbox" data-action="cmp" data-id="' + t.id + '"' + (isCmp ? ' checked' : '') + ' title="Vælg op til 2 tests til sammenligning" /></td>' +
        '<td style="cursor:pointer;" data-action="open" data-id="' + t.id + '"><strong data-action="open" data-id="' + t.id + '">' + escapeHtml(t.name) + '</strong></td>' +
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
    renderComparePanel(tests);
  }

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
    if (lastCompletedLiveRecord && el('liveWingateWrap') && el('liveWingateWrap').style.display !== 'none') {
      window.SRM.charts.drawWingateAnalysisChart(el('liveWingateCanvas'), lastCompletedLiveRecord, false, { stageMode: liveSprintFocusMode });
    }
    if (activeDetailTest && el('selectedTestDetail') && el('selectedTestDetail').style.display !== 'none') {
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
    updateLiveGearIndicator();
    el('settingsModal').classList.remove('open');
  });
  el('resetSettingsBtn').addEventListener('click', function () {
    el('baudRate').value = '19200';
    if (el('labelSlope')) el('labelSlope').value = '20.82';
    el('wattScale').value = '1.000';
    el('cadDiv').value = '32';
    if (el('hrDiv')) el('hrDiv').value = '32';
    if (el('gear12Ratio')) el('gear12Ratio').value = '132.25';
    updateLiveGearIndicator();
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

    if (action === 'cmp') {
      var pos = compareSelectedIds.indexOf(id);
      if (pos !== -1) {
        compareSelectedIds.splice(pos, 1);
      } else {
        if (compareSelectedIds.length >= 2) compareSelectedIds.shift();
        compareSelectedIds.push(id);
      }
      await renderTestsList();
      return;
    }
    if (action === 'open' && test) {
      openSavedTestDetail(test, all);
      await renderTestsList();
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
      var cPos = compareSelectedIds.indexOf(id);
      if (cPos !== -1) compareSelectedIds.splice(cPos, 1);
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

  if (el('swapCockpitBtn')) {
    el('swapCockpitBtn').addEventListener('click', function () {
      var cur = document.body.getAttribute('data-cockpit-side') || 'right';
      var next = cur === 'left' ? 'right' : 'left';
      document.body.setAttribute('data-cockpit-side', next);
      window.SRM.storage.saveSettings();
      setTimeout(redrawAllVisibleCharts, 25);
    });
  }

  async function stepDetailTest(delta) {
    if (!activeDetailTest) return;
    var all = await window.SRM.storage.getAllTestRecords();
    var idx = -1;
    for (var i = 0; i < all.length; i++) {
      if (all[i].id === activeDetailTest.id) { idx = i; break; }
    }
    var nextIdx = idx + delta;
    if (idx !== -1 && nextIdx >= 0 && nextIdx < all.length) {
      openSavedTestDetail(all[nextIdx], all);
      await renderTestsList();
    }
  }
  if (el('detailPrevBtn')) el('detailPrevBtn').addEventListener('click', function () { stepDetailTest(-1); });
  if (el('detailNextBtn')) el('detailNextBtn').addEventListener('click', function () { stepDetailTest(1); });

  if (el('clearCompareBtn')) {
    el('clearCompareBtn').addEventListener('click', function () {
      compareSelectedIds = [];
      renderTestsList();
    });
  }
  if (el('closeComparePanelBtn')) {
    el('closeComparePanelBtn').addEventListener('click', function () {
      compareSelectedIds = [];
      renderTestsList();
    });
  }

  if (el('liveSprintTabs')) {
    el('liveSprintTabs').addEventListener('click', function (e) {
      var v = e.target && e.target.getAttribute ? e.target.getAttribute('data-live-sprint') : null;
      if (!v) return;
      liveSprintFocusMode = v;
      refreshWingateView('live');
    });
  }
  if (el('liveResultStages')) {
    el('liveResultStages').addEventListener('click', function (e) {
      var tr = e.target && e.target.closest ? e.target.closest('tr[data-sprint-stage]') : null;
      if (!tr) return;
      liveSprintFocusMode = tr.getAttribute('data-sprint-stage') || 'BEST';
      refreshWingateView('live');
    });
  }
  if (el('detailSprintTabs')) {
    el('detailSprintTabs').addEventListener('click', function (e) {
      var v = e.target && e.target.getAttribute ? e.target.getAttribute('data-detail-sprint') : null;
      if (!v) return;
      detailSprintFocusMode = v;
      refreshWingateView('detail');
    });
  }
  if (el('detailStagesWrap')) {
    el('detailStagesWrap').addEventListener('click', function (e) {
      var tr = e.target && e.target.closest ? e.target.closest('tr[data-sprint-stage]') : null;
      if (!tr) return;
      detailSprintFocusMode = tr.getAttribute('data-sprint-stage') || 'BEST';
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
