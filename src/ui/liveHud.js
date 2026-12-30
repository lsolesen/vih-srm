/**
 * @file Live HUD: WakeLock, forbindelsesstatus, split-akkumulator, mål-kadence, tids-kort og onNewMetric-pipeline.
 * ARKITEKTUR-GRÆNSE (src/ui/): DOM-opdatering; QC-regler fra src/domain/ og grafer fra src/ui/.
 */

import { evaluateSampleQC } from '../domain/srmPacketProtocol.js';
import { escapeHtml, getEl, getInput } from './dom.js';
import { scheduleLiveChartDraw, updateTargetAccuracyUI } from './liveChart.js';
import { saveSettingsFromDom } from './settingsDomBridge.js';
import { isTurboPollingMode } from './srmController.js';
import { renderTimeCard } from './timeCardRenderer.js';

/**
 * @param {{
 *   state: Record<string, any>,
 *   canvas: HTMLCanvasElement | null,
 *   getBleHr: () => { getActiveHr: () => number, isConnected: () => boolean },
 *   updateErgDeadbandUI: () => void,
 *   updateErgLockButtonUI: (justClicked: boolean) => void,
 *   updateLiveGearIndicator: () => void,
 *   checkPerfAutoTrigger: (w: number, c: number, now: number) => void,
 *   armNextPerfSprint: () => void,
 *   flushDraftChunk: () => void
 * }} ctx
 */
export function createLiveHud(ctx) {
  const { state, canvas } = ctx;
  /** @type {any} */
  let wakeLockSentinel = null;

  async function syncWakeLock() {
    const shouldHold = Boolean(state.connected || state.recording);
    if (!('wakeLock' in navigator)) return;
    if (shouldHold) {
      if (wakeLockSentinel && !wakeLockSentinel.released) return;
      if (document.visibilityState === 'visible') {
        try {
          wakeLockSentinel = await /** @type {any} */ (navigator).wakeLock.request('screen');
        } catch {
          // ignorér wakeLock-fejl
        }
      }
    } else if (wakeLockSentinel) {
      try {
        await wakeLockSentinel.release();
      } catch {
        // ignorér
      }
      wakeLockSentinel = null;
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && (state.connected || state.recording)) {
      void syncWakeLock();
    }
  });

  /**
   * @param {boolean} connected
   * @param {string} text
   */
  function setStatus(connected, text) {
    state.connected = connected;
    const idleGrp = getEl('connIdleGroup');
    const actGrp = getEl('connActiveGroup');
    const dot = getEl('statusDot');
    const stTxt = getEl('statusText');
    if (idleGrp) idleGrp.style.display = connected ? 'none' : 'inline-flex';
    if (actGrp) actGrp.style.display = connected ? 'inline-flex' : 'none';
    if (dot) dot.className = `status-dot${connected ? ' on' : ''}`;
    if (stTxt) stTxt.textContent = text;
    if (!connected) {
      const hz = getEl('hzBadge');
      if (hz) hz.style.display = 'none';
      const qcB = getEl('qcBadge');
      if (qcB) {
        qcB.className = 'value c-qc-ok';
        qcB.textContent = 'OK';
      }
      const qcS = getEl('qcShortText');
      if (qcS) qcS.textContent = 'Afventer forb.';
    }
    void syncWakeLock();
  }

  /**
   * @param {string} [fromLabel]
   * @param {string} [prevSummaryText]
   */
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
      const curBlk = state.loadedWorkout.blocks[state.workoutBlockIdx];
      if (curBlk?.cadence) return Number(curBlk.cadence);
    }
    const toggle = getInput('targetRpmToggle');
    const enabled = toggle ? Boolean(toggle.checked) : state.userTargetRpmEnabled;
    if (!enabled) return 0;
    const inp = getInput('targetRpmInput');
    const val = inp ? Number(inp.value) : state.userTargetRpm;
    return val >= 40 && val <= 160 ? Math.round(val) : 90;
  }

  function updateCadenceTargetUI() {
    const box = getEl('cadTargetBox');
    const idleSub = getEl('mCadIdleSub');
    const lbl = getEl('mCadSub');
    const needle = getEl('cadNeedle');
    if (!box || !lbl || !needle) return;

    const tRpm = getEffectiveTargetRpm();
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

    const activeCad = state.connected && state.cadence >= 15;
    const diff = activeCad ? state.cadence - tRpm : 0;
    const diffTxt = activeCad ? ` (${diff > 0 ? '+' : ''}${diff})` : '';
    lbl.textContent = `Mål ${tRpm}${diffTxt}`;

    const clamped = Math.max(-15, Math.min(15, diff));
    const pct = 50 + (clamped / 15) * 44;
    needle.style.left = `${activeCad ? pct : 50}%`;

    const absDiff = Math.abs(diff);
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

  function syncTargetRpmTopbarUI() {
    const toggle = getInput('targetRpmToggle');
    const enabled = toggle ? Boolean(toggle.checked) : true;
    state.userTargetRpmEnabled = enabled;
    const inp = getInput('targetRpmInput');
    if (inp) {
      state.userTargetRpm = Math.max(40, Math.min(150, Math.round(Number(inp.value) || 90)));
    }
    getEl('targetRpmStepperWrap')?.classList.toggle('is-off', !enabled);
    updateCadenceTargetUI();
  }

  /** @param {number} delta */
  function adjustUserTargetRpm(delta) {
    const toggle = getInput('targetRpmToggle');
    if (toggle && !toggle.checked) toggle.checked = true;
    const inp = getInput('targetRpmInput');
    const cur = inp ? Number(inp.value) || 90 : state.userTargetRpm || 90;
    const next = Math.max(40, Math.min(150, Math.round(cur + delta)));
    state.userTargetRpm = next;
    if (inp) inp.value = String(next);
    syncTargetRpmTopbarUI();
    ctx.updateErgDeadbandUI();
    saveSettingsFromDom();
  }

  function refreshTimeCard() {
    renderTimeCard(state, updateCadenceTargetUI);
  }

  /** @param {number} cutoffMs */
  function calcBufferTimeWeighted(cutoffMs) {
    const buf = state.rollingBuffer;
    const nBuf = buf.length;
    if (nBuf === 0) return { avg: state.wattsRaw, spanMs: 0, cnt: 0 };
    let startIdx = nBuf - 1;
    while (startIdx > 0 && buf[startIdx - 1].t >= cutoffMs) startIdx -= 1;
    const cnt = nBuf - startIdx;
    if (cnt <= 1) return { avg: buf[nBuf - 1].w, spanMs: 0, cnt };

    let eSum = 0;
    let dtSum = 0;
    let arithSum = buf[startIdx].w;
    for (let bi = startIdx + 1; bi < nBuf; bi++) {
      const dt = (buf[bi].t - buf[bi - 1].t) / 1000;
      arithSum += buf[bi].w;
      if (dt > 0 && dt <= 3.0) {
        eSum += 0.5 * (buf[bi - 1].w + buf[bi].w) * dt;
        dtSum += dt;
      }
    }
    const avgVal = dtSum > 0.05 ? eSum / dtSum : arithSum / cnt;
    return { avg: avgVal, spanMs: buf[nBuf - 1].t - buf[startIdx].t, cnt };
  }

  /**
   * @param {number} wattsFloat
   * @param {number} cadFloat
   * @param {number} rawHrCandidate
   * @param {boolean} commsOk
   */
  // fallow-ignore-next-line complexity
  function onNewMetric(wattsFloat, cadFloat, rawHrCandidate, commsOk) {
    const now = Date.now();

    state.hzTimestamps.push(now);
    while (state.hzTimestamps.length > 0 && state.hzTimestamps[0] < now - 2000) {
      state.hzTimestamps.shift();
    }
    const rawHz =
      state.hzTimestamps.length > 1
        ? (state.hzTimestamps.length - 1) / ((now - state.hzTimestamps[0]) / 1000)
        : 0;
    state.sampleHz = Number(rawHz.toFixed(1));
    const hzFormatted = `${rawHz.toFixed(1).replace('.', ',')} Hz`;
    const qcHz = getEl('qcHz');
    if (qcHz) qcHz.textContent = hzFormatted;
    if (state.connected) {
      const hzBadge = getEl('hzBadge');
      if (hzBadge) {
        hzBadge.style.display = 'inline-block';
        hzBadge.textContent = hzFormatted;
      }
    }

    state.wattsRaw = Math.round(wattsFloat);
    state.cadence = Math.round(cadFloat);
    if (state.wattsRaw > state.peakWatts) state.peakWatts = state.wattsRaw;

    state.rollingBuffer.push({ t: now, w: wattsFloat });
    while (state.rollingBuffer.length > 0 && state.rollingBuffer[0].t < now - 6000) {
      state.rollingBuffer.shift();
    }

    const userWinSec = Number(getInput('rollingWindowSelect')?.value) || 3;
    const forceRawSprint = Boolean(
      state.perfActive &&
        (state.perfPhase === 'SPRINTING' || state.perfPhase === 'POST_TAIL') &&
        (state.currentTestType === 'PEAK_6S' || state.currentTestType === 'WINGATE_30')
    );
    const winSec = forceRawSprint ? 1 : userWinSec;
    const mWattLabel = getEl('mWattLabel');
    if (winSec <= 1) {
      state.wattsDisplay = state.wattsRaw;
      if (mWattLabel) {
        mWattLabel.textContent = forceRawSprint ? 'Watt (1s Sprint Live)' : 'Watt (Rå live)';
      }
    } else {
      const rw = calcBufferTimeWeighted(now - winSec * 1000);
      state.wattsDisplay = Math.round(rw.avg);
      if (mWattLabel) mWattLabel.textContent = `Watt (${winSec}s gns.)`;
    }

    const r5 = calcBufferTimeWeighted(now - 5000);
    if (r5.cnt >= 3 && r5.spanMs >= 4400) {
      const cur5 = Math.round(r5.avg);
      if (cur5 > state.best5sLive) state.best5sLive = cur5;
    }

    const ble = ctx.getBleHr();
    const bleBpm = ble.getActiveHr();
    const bleConn = ble.isConnected();
    const mHr = getEl('mHr');
    const mHrSub = getEl('mHrSub');
    if (bleBpm >= 30 && bleBpm <= 245) {
      state.hrBpm = bleBpm;
      if (mHr) mHr.textContent = String(state.hrBpm);
      if (mHrSub) mHrSub.textContent = 'Bluetooth (BLE)';
    } else if (state.simulating && rawHrCandidate >= 35 && rawHrCandidate <= 240) {
      state.hrBpm = rawHrCandidate;
      if (mHr) mHr.textContent = String(state.hrBpm);
      if (mHrSub) mHrSub.textContent = 'Simuleret puls';
    } else {
      state.hrBpm = 0;
      if (mHr) mHr.textContent = '--';
      if (mHrSub) {
        mHrSub.textContent = bleConn ? 'BLE venter på puls...' : 'Ikke i COM3 (Se PowerControl)';
      }
    }

    const weight = Math.max(30, Number(getInput('athleteWeight')?.value) || 75);
    const wkgNow = (state.wattsDisplay / weight).toFixed(2);
    const wkgPeak = (state.peakWatts / weight).toFixed(2);

    const splitTrackingActive = Boolean(
      state.recording || state.markers.length > 0 || state.stepActive || state.workoutActive
    );
    if (splitTrackingActive && (cadFloat > 5 || wattsFloat > 5 || state.recording)) {
      state.splitSumW += wattsFloat;
      state.splitCount += 1;
      if (state.splitLastMs > 0) {
        const dtSplit = (now - state.splitLastMs) / 1000;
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

    const setTxt = (id, val) => {
      const node = getEl(id);
      if (node) node.textContent = String(val);
    };
    setTxt('mWatt', state.wattsDisplay);
    const rawPart = winSec > 1 ? `Rå: ${state.wattsRaw} W` : `1s: ${state.wattsRaw} W`;
    const splitMeanW = splitTrackingActive ? getCurrentSplitMeanWatts() : null;
    const mWattSub = getEl('mWattSub');
    if (mWattSub) {
      if (state.prevSplitText && now < state.prevSplitUntilMs) {
        mWattSub.innerHTML = `${escapeHtml(rawPart)} &bull; <span class="split-avg-tag">${escapeHtml(state.prevSplitText)}</span>`;
      } else if (splitMeanW !== null) {
        const splitTag = `${state.markers.length > 0 ? `${state.splitLabelFrom}→nu: ` : 'Snit: '}${splitMeanW} W`;
        mWattSub.innerHTML = `${escapeHtml(rawPart)} &bull; <span class="split-avg-tag">${escapeHtml(splitTag)}</span>`;
      } else {
        mWattSub.textContent = rawPart;
      }
    }
    setTxt('mWkg', wkgNow);
    setTxt('mWkgSub', `Peak: ${wkgPeak} W/kg`);
    setTxt('mCad', state.cadence);
    setTxt('mPeak', state.peakWatts);
    setTxt('mPeak5sSub', `Best 5s: ${state.best5sLive} W`);
    setTxt('mBrake', state.brakeLevel);

    if (state.cadence >= 45 && state.raw13b > 2200) ctx.updateLiveGearIndicator();
    setTxt('raw13a', state.raw13a);
    setTxt('raw13b', state.raw13b);
    setTxt('raw14a', state.raw14a);
    setTxt('raw14b', state.raw14bWord || 0);

    ctx.updateErgLockButtonUI(false);
    updateTargetAccuracyUI(state);
    refreshTimeCard();

    if (state.cadence < 1 && state.raw13b === 0) setTxt('rawIdle', state.raw13a);

    const activeStageNum = state.stepActive
      ? state.stepStage
      : state.workoutActive
        ? state.workoutBlockIdx + 1
        : 0;
    if (activeStageNum > 0) {
      if (!state.stageLiveStats) state.stageLiveStats = {};
      if (!state.stageLiveStats[activeStageNum]) {
        state.stageLiveStats[activeStageNum] = { e: 0, dt: 0, sum: 0, n: 0 };
      }
      const stAcc = state.stageLiveStats[activeStageNum];
      stAcc.sum += wattsFloat;
      stAcc.n += 1;
      if (state._lastStageStatNum === activeStageNum && state._lastStageStatMs > 0) {
        const dtSt = (now - state._lastStageStatMs) / 1000;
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

    const pendingMarker = state._pendingMarkerLabel || '';
    state._pendingMarkerLabel = '';

    /** @type {Record<string, any>} */
    const sample = {
      timestamp_ms: now,
      elapsed_s: state.recording ? ((now - state.recStartTime) / 1000).toFixed(2) : '0.00',
      step_elapsed_s: state.stepActive
        ? state.stepSecElapsedInStage
        : state.workoutActive
          ? state.workoutSecInBlock
          : '',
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
      stage: state.stepActive
        ? state.stepStage
        : state.workoutActive
          ? state.workoutBlockIdx + 1
          : state.perfActive
            ? state.perfCurrentRep
            : state.mode === 'FREE' && state.freeLapStage > 1
              ? state.freeLapStage
              : '',
      marker: pendingMarker,
    };

    const qcNow = evaluateSampleQC(/** @type {any} */ (sample), state.qc);
    sample.qc_severity = qcNow.severity;
    sample.qc_flags = qcNow.flags.join('|');

    const totalPolls = state.qc.pollOk + state.qc.pollFail;
    setTxt('qcOkRate', totalPolls > 0 ? `${Math.round(qcNow.okRatio * 100)}%` : 'Sim');

    const badge = getEl('qcBadge');
    const qcShort = getEl('qcShortText');
    const okPctTxt = totalPolls > 0 ? `${Math.round(qcNow.okRatio * 100)}% OK` : 'Sim OK';
    if (badge && qcShort) {
      if (qcNow.severity === 'bad') {
        badge.className = 'value c-qc-bad';
        badge.textContent = 'FEJL';
        qcShort.textContent = qcNow.flags.join(', ');
      } else if (qcNow.severity === 'warn') {
        badge.className = 'value c-qc-warn';
        badge.textContent = 'OBS';
        qcShort.textContent = qcNow.flags.join(', ');
      } else {
        badge.className = 'value c-qc-ok';
        badge.textContent = 'OK';
        qcShort.textContent = `${okPctTxt} • ${hzFormatted}`;
      }
    }

    if (state.perfActive && state.perfPhase !== 'SPRINTING' && state.perfPhase !== 'POST_TAIL') {
      state.perfPreBuffer.push(sample);
      while (state.perfPreBuffer.length > 0 && state.perfPreBuffer[0].timestamp_ms < now - 1300) {
        state.perfPreBuffer.shift();
      }
      if (state.perfPhase === 'ARMED' && now - state.perfArmedSinceMs >= 350) {
        ctx.checkPerfAutoTrigger(wattsFloat, cadFloat, now);
      } else if (
        state.perfPhase === 'REST_COOLDOWN' &&
        now >= state.perfRestEndMs &&
        now >= state.perfCooldownUntilMs &&
        wattsFloat < state.perfTriggerW * 0.68
      ) {
        ctx.armNextPerfSprint();
      }
    } else if (state.recording) {
      if (state.perfActive && state.perfRepStartSampleIdx !== undefined) {
        if (state.wattsRaw > (state.perfCurRepPeak || 0)) state.perfCurRepPeak = state.wattsRaw;
      }
      if (qcNow.severity !== 'ok') {
        state.qc.recWarnings += 1;
        for (const f of qcNow.flags) state.qc.recFlags[f] = true;
        setTxt('qcWarnCount', state.qc.recWarnings);
      }
      if (state.perfActive && state.perfTotalActiveOffsetMs !== undefined) {
        sample.elapsed_s = ((now - state.recStartTime) / 1000).toFixed(2);
        sample.step_elapsed_s = Number(((now - state.perfStartMs) / 1000).toFixed(2));
      }
      state.samples.push(sample);
      setTxt('sampleCount', state.samples.length);

      if (now - state.lastDraftSaveMs >= 4000) {
        state.lastDraftSaveMs = now;
        ctx.flushDraftChunk();
      }
    }

    state.graphData.push({
      w: state.wattsDisplay,
      c: state.cadence,
      hr: state.hrBpm || 0,
      t: state.mode === 'ERG' ? state.targetWatts : 0,
      marker: false,
    });
    const maxPoints = isTurboPollingMode(state) ? 260 : 180;
    while (state.graphData.length > maxPoints) state.graphData.shift();
    if (canvas) scheduleLiveChartDraw(canvas, state.graphData, true, state);
  }

  return {
    syncWakeLock,
    setStatus,
    resetLiveSplitAccumulator,
    getCurrentSplitMeanWatts,
    getEffectiveTargetRpm,
    syncTargetRpmTopbarUI,
    adjustUserTargetRpm,
    updateCadenceTargetUI,
    refreshTimeCard,
    onNewMetric,
  };
}
