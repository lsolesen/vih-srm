/**
 * @file Optagelsesflow, crash-draft chunks, live-resultatbanner og markør-håndtering.
 * ARKITEKTUR-GRÆNSE (src/ui/): UI-styring og DOM-opdatering; persistens via localTestDb og domæne via protocolSummary.
 */

import { appendDraftChunk, clearActiveDraft, saveTestRecord } from '../data/localTestDb.js';
import { computeProtocolSummary } from '../domain/protocolSummary.js';
import { drawWingateAnalysisChart } from './analysisCharts.js';
import { playBeep } from './audio.js';
import { syncRecordIfTeacherSignedIn } from './cloudArchivePanel.js';
import { escapeHtml, getCanvas, getEl, getInput } from './dom.js';
import { drawLiveChart } from './liveChart.js';
import { renderStagesTableHtml, renderSummaryCardsHtml } from './metricsRenderer.js';

/**
 * @param {Record<string, any> | null} record
 * @param {string} currentMode
 * @param {string} targetAttr
 */
function renderSprintFocusTabsHtml(record, currentMode, targetAttr) {
  if (!record?.samples) return '';
  const stages = record.summary?.stages || [];
  if (stages.length < 2) return '';
  const bestStg = String(record.summary?.bestSprintNum || stages[0].stage || '1');
  const effMode = currentMode === 'BEST' ? bestStg : currentMode;
  let html = `<button type="button" class="sprint-tab-pill${effMode === 'OVERLAY' ? ' active' : ''}" ${targetAttr}="OVERLAY">Overlay (Alle)</button>`;
  for (const st of stages) {
    const sk = String(st.stage);
    const isAct = effMode === sk;
    const star = sk === bestStg ? ' ★' : '';
    html += `<button type="button" class="sprint-tab-pill${isAct ? ' active' : ''}" ${targetAttr}="${escapeHtml(sk)}">Sprint #${escapeHtml(sk)}${star}</button>`;
  }
  return html;
}

/**
 * @param {{
 *   state: Record<string, any>,
 *   canvas: HTMLCanvasElement | null,
 *   syncWakeLock: () => Promise<void> | void,
 *   refreshTimeCard: () => void,
 *   resetLiveSplitAccumulator: (fromLabel: string, prevSummaryText: string) => void,
 *   getCurrentSplitMeanWatts: () => number | null,
 *   stopStepTest: (autoStopRec?: boolean, switchToCooldown?: boolean) => Promise<void> | void,
 *   stopWorkout: (autoSave?: boolean) => Promise<void> | void,
 *   finishPerfProtocol: () => Promise<void> | void,
 *   updateNavTestCount: () => Promise<void> | void,
 *   getActiveDetailTest: () => Record<string, any> | null,
 *   getDetailSprintFocusMode: () => string
 * }} ctx
 */
export function createRecordingManager(ctx) {
  const { state, canvas } = ctx;

  /** @type {Record<string, any> | null} */
  let lastCompletedLiveRecord = null;
  let liveSprintFocusMode = 'BEST';
  /** @type {ReturnType<typeof setTimeout> | null} */
  let markerFlashTimer = null;

  /** @param {Record<string, any>} [extraMeta] */
  function buildTestRecordFromCurrentState(extraMeta) {
    const meta = {
      testType: state.currentTestType,
      athleteWeight: Number(getInput('athleteWeight')?.value) || 75,
      stepConfig: {
        startW: Number(getInput('stepStart')?.value) || 100,
        incW: Number(getInput('stepInc')?.value) || 30,
        durS: Number(getInput('stepDur')?.value) || 180,
      },
      finalStage: state.stepStage,
      finalSecInStage: state.stepSecElapsedInStage,
      ...(extraMeta || {}),
    };

    const summary = computeProtocolSummary(state.samples, meta);
    const durationS =
      state.samples.length > 0
        ? Number(
            (
              (state.samples[state.samples.length - 1].timestamp_ms - state.recStartTime) /
              1000
            ).toFixed(1)
          )
        : 0;
    const hasBadLink = Boolean(state.qc.recFlags?.LOW_LINK_QUALITY);
    let missCount = 0;
    for (const s of state.samples) {
      if (s.comms_ok === false) missCount += 1;
    }
    const missRatio = state.samples.length > 0 ? missCount / state.samples.length : 0;
    const qcStatus =
      hasBadLink || missRatio > 0.15 ? 'FEJL' : state.qc.recWarnings === 0 ? 'OK' : 'ADVARSEL';

    return {
      name: state.currentTestName,
      testType: state.currentTestType,
      athleteWeight: meta.athleteWeight,
      ftpWatts: Number(getInput('ftpInput')?.value) || 250,
      calibration: {
        labelSlopeHzNm: Number(getInput('labelSlope')?.value) || 20.82,
        wattScale: Number(getInput('wattScale')?.value) || 1.0,
        cadenceDivisor: Number(getInput('cadDiv')?.value) || 32,
        storedZeroOffsetHz: state.storedZo || 0,
        liveZeroOffsetHz: state.liveZo || 0,
      },
      createdAt: state.recStartTime,
      durationS,
      avgWatts: Math.round(summary.meanWatts),
      peakWatts: summary.peakWatts,
      sampleCount: state.samples.length,
      markers: state.markers.slice(),
      qcStatus,
      qcWarnings: state.qc.recWarnings,
      qcFlags: Object.keys(state.qc.recFlags),
      summary,
      samples: state.samples,
    };
  }

  function flushDraftChunk() {
    if (!state.recording) return;
    const newSamples = state.samples.slice(state.draftFlushedIdx);
    state.draftFlushedIdx = state.samples.length;
    state.draftChunkSeq = (state.draftChunkSeq || 0) + 1;

    const metaObj = {
      name: state.currentTestName,
      testType: state.currentTestType,
      athleteWeight: Number(getInput('athleteWeight')?.value) || 75,
      createdAt: state.recStartTime,
      stepConfig: {
        startW: Number(getInput('stepStart')?.value) || 100,
        incW: Number(getInput('stepInc')?.value) || 30,
        durS: Number(getInput('stepDur')?.value) || 180,
      },
      finalStage: state.stepStage,
      finalSecInStage: state.stepSecElapsedInStage,
      markers: state.markers.slice(),
      qcWarnings: state.qc.recWarnings,
      qcFlags: Object.keys(state.qc.recFlags),
    };
    state._draftSavePromise = appendDraftChunk(metaObj, newSamples, state.draftChunkSeq);
  }

  /** @param {boolean} [resetGraph] */
  function hidePreviousTestBanner(resetGraph) {
    const banner = getEl('liveResultBanner');
    const grid = getEl('liveResultGrid');
    const stages = getEl('liveResultStages');
    const wgWrap = getEl('liveWingateWrap');
    if (banner) banner.style.display = 'none';
    if (grid) grid.innerHTML = '';
    if (stages) stages.innerHTML = '';
    if (wgWrap) wgWrap.style.display = 'none';
    if (resetGraph) {
      state.graphData = [];
      if (canvas) drawLiveChart(canvas, state.graphData, true, state);
    }
  }

  /** @param {string} flashText */
  function updateMarkerButtonsUI(flashText) {
    const cnt = state.markers.length;
    const normalLabel = cnt > 0 ? `+ Markør (M) • ${cnt}` : '+ Markør (M)';
    const riderLabel = cnt > 0 ? `+ Markør (${cnt})` : '+ Markør';
    const addBtn = getEl('addMarkerBtn');
    const riderBtn = getEl('riderMarkerBtn');
    if (addBtn) {
      addBtn.textContent = flashText || normalLabel;
      addBtn.classList.toggle('marker-flash', Boolean(flashText));
    }
    if (riderBtn) {
      riderBtn.textContent = flashText || riderLabel;
      riderBtn.classList.toggle('marker-flash', Boolean(flashText));
    }
  }

  /** @param {'live' | 'detail'} which */
  function refreshWingateView(which) {
    const isLive = which === 'live';
    const rec = isLive ? lastCompletedLiveRecord : ctx.getActiveDetailTest();
    if (!rec) return;
    const tabsEl = getEl(isLive ? 'liveSprintTabs' : 'detailSprintTabs');
    const canvEl = getCanvas(isLive ? 'liveWingateCanvas' : 'detailWingateCanvas');
    const mode = isLive ? liveSprintFocusMode : ctx.getDetailSprintFocusMode();
    const attr = isLive ? 'data-live-sprint' : 'data-detail-sprint';
    if (tabsEl) tabsEl.innerHTML = renderSprintFocusTabsHtml(rec, mode, attr);
    if (canvEl) drawWingateAnalysisChart(canvEl, rec, false, { stageMode: mode });
  }

  /** @param {Record<string, any>} record */
  function showLiveSummaryBanner(record) {
    if (!record?.summary) return;
    lastCompletedLiveRecord = record;
    liveSprintFocusMode = record.summary.stages?.length > 1 ? 'OVERLAY' : 'BEST';
    const banner = getEl('liveResultBanner');
    const title = getEl('liveResultTitle');
    const grid = getEl('liveResultGrid');
    if (banner) banner.style.display = 'block';
    if (title) title.textContent = `Færdig: ${record.name}`;
    if (grid) grid.innerHTML = renderSummaryCardsHtml(record.summary);

    const wgWrap = getEl('liveWingateWrap');
    const wgCanvas = getCanvas('liveWingateCanvas');
    if (wgWrap && wgCanvas) {
      const showWg = record.testType === 'WINGATE_30' || record.testType === 'PEAK_6S';
      wgWrap.style.display = showWg ? 'block' : 'none';
      if (showWg) {
        const wgTitle = getEl('liveWingateTitle');
        if (wgTitle) {
          wgTitle.textContent =
            record.testType === 'WINGATE_30'
              ? '30s Wingate – Effekt, 5s-Blokke, Kadence & Fatigue Index'
              : '6s Peak Power – Sprint- & Kadenceprofil';
        }
        refreshWingateView('live');
      }
    }
    const stagesEl = getEl('liveResultStages');
    if (stagesEl) {
      stagesEl.innerHTML = renderStagesTableHtml(record.summary.stages, record.summary);
    }
  }

  /**
   * @param {string} [defaultPrefix]
   * @param {string} [testType]
   */
  function startRecording(defaultPrefix, testType) {
    hidePreviousTestBanner(true);
    if (state.recording) {
      if (testType) state.currentTestType = testType;
      return;
    }
    const typed = getInput('testNameInput')?.value.trim() || '';
    const prefix = defaultPrefix || 'Test';
    state.currentTestName = typed || `${prefix} ${new Date().toLocaleString('da-DK')}`;
    state.currentTestType = testType || 'GENERAL';
    state.samples = [];
    state.markers = [];
    ctx.resetLiveSplitAccumulator('Start', '');
    state.freeLapStage = 1;
    state.peakWatts = 0;
    state.best5sLive = 0;

    const mPeak = getEl('mPeak');
    const mPeak5s = getEl('mPeak5sSub');
    if (mPeak) mPeak.textContent = '0';
    if (mPeak5s) mPeak5s.textContent = 'Best 5s: 0 W';

    state.recStartTime = Date.now();
    state.lastDraftSaveMs = Date.now();
    state.draftFlushedIdx = 0;
    state.draftChunkSeq = 0;
    state._draftSavePromise = clearActiveDraft();
    state.recording = true;
    void ctx.syncWakeLock();
    state.qc.recWarnings = 0;
    state.qc.recFlags = {};

    const setTxt = (id, val) => {
      const node = getEl(id);
      if (node) node.textContent = val;
    };
    const setDis = (id, val) => {
      const btn = /** @type {HTMLButtonElement | null} */ (getEl(id));
      if (btn) btn.disabled = val;
    };

    setTxt('sampleCount', '0');
    setTxt('markerCount', '0');
    updateMarkerButtonsUI('');
    setTxt('qcWarnCount', '0');
    setDis('recStartBtn', true);
    setDis('recStopBtn', false);
    setDis('addMarkerBtn', false);
    setDis('exportLiveFitBtn', true);
    setDis('exportLiveJsonBtn', true);
    setDis('exportLiveCsvBtn', true);

    const hint = getEl('recStateHint');
    if (hint) {
      hint.textContent = `(● Optager: ${state.currentTestName})`;
      hint.style.color = 'var(--cad)';
    }
    ctx.refreshTimeCard();
  }

  /** @param {Record<string, any>} [extraMeta] */
  async function stopAndSaveRecording(extraMeta) {
    if (!state.recording) return null;
    state.recording = false;
    void ctx.syncWakeLock();

    const setDis = (id, val) => {
      const btn = /** @type {HTMLButtonElement | null} */ (getEl(id));
      if (btn) btn.disabled = val;
    };
    setDis('recStartBtn', false);
    setDis('recStopBtn', true);
    setDis('addMarkerBtn', !state.connected);

    const hint = getEl('recStateHint');
    if (hint) {
      hint.textContent = '(Gemt under Tests)';
      hint.style.color = 'var(--muted)';
    }
    ctx.refreshTimeCard();

    if (state._draftSavePromise) {
      try {
        await state._draftSavePromise;
      } catch {
        // ignorér
      }
      state._draftSavePromise = null;
    }
    await clearActiveDraft();

    if (state.samples.length > 0) {
      setDis('exportLiveFitBtn', false);
      setDis('exportLiveJsonBtn', false);
      setDis('exportLiveCsvBtn', false);
      const record = buildTestRecordFromCurrentState(extraMeta);
      await saveTestRecord(/** @type {any} */ (record));
      syncRecordIfTeacherSignedIn(/** @type {any} */ (record)).catch(() => {});
      await ctx.updateNavTestCount();
      showLiveSummaryBanner(record);
      return record;
    }
    return null;
  }

  async function stopUserSessionAndSave() {
    if (state.stepActive) {
      const finalStage = state.stepStage;
      const finalSec = state.stepSecElapsedInStage;
      const startW = Number(getInput('stepStart')?.value) || 100;
      const incW = Number(getInput('stepInc')?.value) || 30;
      const durS = Math.max(5, Number(getInput('stepDur')?.value) || 180);
      await ctx.stopStepTest(false, getInput('stepPurpose')?.value === 'MAX');
      if (state.recording) {
        return await stopAndSaveRecording({
          finalStage,
          finalSecInStage: finalSec,
          stepConfig: { startW, incW, durS },
        });
      }
      return null;
    }
    if (state.workoutActive) {
      await ctx.stopWorkout(false);
      if (state.recording) return await stopAndSaveRecording();
      return null;
    }
    if (state.perfActive) {
      await ctx.finishPerfProtocol();
      return null;
    }
    if (state.sprintActive) {
      if (state.sprintTimer) clearInterval(state.sprintTimer);
      state.sprintTimer = null;
      state.sprintActive = false;
      const sc = getEl('sprintCountdown');
      if (sc) sc.textContent = 'STOPPET';
    }
    const rGen = state.recording ? await stopAndSaveRecording() : null;
    ctx.refreshTimeCard();
    return rGen;
  }

  /** @param {string} [customLabel] */
  // fallow-ignore-next-line complexity
  function addMarker(customLabel) {
    const timeRunning = Boolean(
      state.connected ||
        state.recording ||
        state.stepActive ||
        state.workoutActive ||
        state.perfActive ||
        state.sprintActive
    );
    if (!timeRunning) return;

    let elapsedNum = 0;
    if (state.recording) elapsedNum = (Date.now() - state.recStartTime) / 1000;
    else if (state.stepActive) elapsedNum = state.stepTotalElapsedS;
    else if (state.workoutActive) elapsedNum = state.workoutTotalElapsedS;
    else if (state.perfActive) elapsedNum = state.perfElapsedMs / 1000;
    else if (state.sprintActive) elapsedNum = Math.max(0, state.sprintTotalS - state.sprintLeftS);

    const elapsed = elapsedNum.toFixed(1);
    const mNum = state.markers.length + 1;
    const shortLbl = customLabel ? String(customLabel).split('@')[0] : `M${mNum}`;
    const lbl = customLabel || `${shortLbl}@${elapsed}s`;

    const closedSplitAvg = ctx.getCurrentSplitMeanWatts();
    let closedSummary = '';
    if (
      closedSplitAvg !== null &&
      (state.recording || state.markers.length > 0) &&
      state.splitCount >= 2
    ) {
      closedSummary = `${state.splitLabelFrom}→${shortLbl}: ${closedSplitAvg} W`;
    }
    ctx.resetLiveSplitAccumulator(shortLbl, closedSummary);

    state.markers.push({
      elapsed_s: elapsed,
      label: lbl,
      watts: state.wattsRaw,
      splitAvgW: closedSplitAvg,
      stage: state.stepStage || '',
    });
    const mkCount = getEl('markerCount');
    if (mkCount) mkCount.textContent = String(state.markers.length);

    if (state.recording) {
      const lastS = state.samples[state.samples.length - 1];
      if (lastS && !lastS.marker && Date.now() - lastS.timestamp_ms < 1200) {
        lastS.marker = lbl;
      } else {
        state._pendingMarkerLabel = lbl;
      }
    }

    if (state.graphData.length > 0 && !state.graphData[state.graphData.length - 1].marker) {
      state.graphData[state.graphData.length - 1].marker = shortLbl;
    } else {
      state.graphData.push({
        w: state.wattsDisplay || 0,
        c: state.cadence || 0,
        hr: state.hrBpm || 0,
        t: state.mode === 'ERG' ? state.targetWatts : 0,
        marker: shortLbl,
      });
    }
    if (canvas) drawLiveChart(canvas, state.graphData, true, state);

    if (markerFlashTimer) clearTimeout(markerFlashTimer);
    updateMarkerButtonsUI(`✓ ${shortLbl} sat`);
    markerFlashTimer = setTimeout(() => updateMarkerButtonsUI(''), 1100);

    const wattSub = getEl('mWattSub');
    if (closedSummary && wattSub) {
      const curWin = Number(getInput('rollingWindowSelect')?.value) || 3;
      const rPrefix = curWin > 1 ? `Rå: ${state.wattsRaw} W` : `1s: ${state.wattsRaw} W`;
      wattSub.innerHTML = `${escapeHtml(rPrefix)} &bull; <span class="split-avg-tag">${escapeHtml(closedSummary)}</span>`;
    }
    playBeep(1100, 90, 'triangle');
  }

  return {
    buildTestRecordFromCurrentState,
    flushDraftChunk,
    hidePreviousTestBanner,
    startRecording,
    stopUserSessionAndSave,
    stopAndSaveRecording,
    refreshWingateView,
    showLiveSummaryBanner,
    updateMarkerButtonsUI,
    addMarker,
    getLastCompletedLiveRecord: () => lastCompletedLiveRecord,
    getLiveSprintFocusMode: () => liveSprintFocusMode,
    /** @param {string} mode */
    setLiveSprintFocusMode: (mode) => {
      liveSprintFocusMode = mode;
    },
  };
}
