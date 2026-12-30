/**
 * @file Tastaturgenveje og fri interval-timer for live-cockpittet.
 * ARKITEKTUR-GRÆNSE (src/ui/): Kun DOM event-bindings og timer-UI.
 */

import { playBeep } from './audio.js';
import { formatTime, getEl, getInput } from './dom.js';
import { saveSettingsFromDom } from './settingsDomBridge.js';

/**
 * @param {{
 *   state: Record<string, any>,
 *   hud: any,
 *   recordingMgr: any,
 *   ergMode: any,
 *   stepRunner: any,
 *   manualFree: any,
 *   perfRunner: any,
 *   archiveView: any,
 *   setRiderMode: (enable: boolean) => void,
 *   redrawAllVisibleCharts: () => void
 * }} ctx
 */
export function bindCockpitShortcutsAndTimer(ctx) {
  const {
    state,
    hud,
    recordingMgr,
    ergMode,
    stepRunner,
    manualFree,
    perfRunner,
    archiveView,
    setRiderMode,
    redrawAllVisibleCharts,
  } = ctx;

  getEl('sprintBtn')?.addEventListener('click', () => {
    const sprintBtn = getEl('sprintBtn');
    const sc = getEl('sprintCountdown');
    if (state.sprintActive) {
      clearInterval(state.sprintTimer);
      state.sprintTimer = null;
      state.sprintActive = false;
      if (sprintBtn) {
        sprintBtn.textContent = 'Start Interval-ur';
        sprintBtn.className = 'btn-primary';
      }
      if (sc) sc.textContent = 'Stoppet';
      hud.refreshTimeCard();
      return;
    }
    recordingMgr.hidePreviousTestBanner(false);
    if (state.sprintTimer) clearInterval(state.sprintTimer);
    if (state.recording) {
      state.freeLapStage = (state.freeLapStage || 1) + 1;
      recordingMgr.addMarker(`Int${state.freeLapStage}`);
    }
    const total = Math.max(5, Number(getInput('sprintSecInput')?.value) || 30);
    state.sprintTotalS = total;
    state.sprintLeftS = total;
    state.sprintActive = true;
    if (sprintBtn) {
      sprintBtn.textContent = 'Stop Ur';
      sprintBtn.className = 'btn-danger';
    }
    playBeep(1000, 200, 'square');
    if (sc) sc.textContent = formatTime(state.sprintLeftS);
    hud.refreshTimeCard();
    state.sprintTimer = setInterval(() => {
      state.sprintLeftS -= 1;
      if (state.sprintLeftS > 0) {
        if (state.sprintLeftS <= 3) playBeep(820, 70, 'sine');
        if (sc) sc.textContent = formatTime(state.sprintLeftS);
      } else {
        if (sc) sc.textContent = 'FÆRDIG!';
        state.sprintActive = false;
        if (sprintBtn) {
          sprintBtn.textContent = 'Start Interval-ur';
          sprintBtn.className = 'btn-primary';
        }
        clearInterval(state.sprintTimer);
        state.sprintTimer = null;
        if (state.recording) {
          state.freeLapStage = (state.freeLapStage || 1) + 1;
          recordingMgr.addMarker(`Pause${state.freeLapStage}`);
        }
        playBeep(540, 350, 'triangle');
      }
      hud.refreshTimeCard();
    }, 1000);
  });

  /** @param {KeyboardEvent} e */
  // fallow-ignore-next-line complexity
  function handleKeydown(e) {
    const tag = /** @type {HTMLElement | null} */ (e.target)?.tagName?.toUpperCase() || '';
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    if (e.code === 'Space') {
      e.preventDefault();
      if (state.recording || state.stepActive || state.workoutActive || state.perfActive) {
        void recordingMgr.stopUserSessionAndSave();
      } else {
        recordingMgr.startRecording('Test', 'GENERAL');
      }
    } else if (
      (e.code === 'ArrowUp' || e.code === 'ArrowDown') &&
      (state.mode === 'ERG' ||
        state.mode === 'FREE' ||
        state.mode === 'MANUAL' ||
        (state.mode === 'PERF' && state.currentTestType === 'ALLOUT_5M'))
    ) {
      e.preventDefault();
      const sign = e.code === 'ArrowUp' ? 1 : -1;
      if (state.mode === 'ERG') {
        ergMode.setTargetWatts(state.targetWatts + sign * 10);
      } else if (state.mode === 'FREE') {
        state.freeBrake = Math.max(0, Math.min(4095, (state.freeBrake || 0) + sign * 100));
        manualFree.updateFreeRoadUI();
        saveSettingsFromDom();
      } else if (state.mode === 'PERF') {
        state.perfActiveBrake = Math.max(
          400,
          Math.min(4095, (state.perfActiveBrake || 2350) + sign * 100)
        );
        const aoInp = getInput('perfAlloutBrakeVal');
        if (aoInp) aoInp.value = String(state.perfActiveBrake);
        state.modeChanged = true;
        perfRunner.updatePerfControlsUI();
      } else {
        state.manualBrake = Math.max(0, Math.min(4095, (state.manualBrake || 0) + sign * 100));
        manualFree.updateManualBrakeUI();
        saveSettingsFromDom();
      }
    } else if (e.code === 'ArrowLeft') {
      e.preventDefault();
      hud.adjustUserTargetRpm(-2);
    } else if (e.code === 'ArrowRight') {
      e.preventDefault();
      hud.adjustUserTargetRpm(2);
    } else if (
      (e.key === 'm' || e.key === 'M') &&
      (state.connected ||
        state.recording ||
        state.stepActive ||
        state.workoutActive ||
        state.perfActive ||
        state.sprintActive)
    ) {
      recordingMgr.addMarker();
    } else if ((e.key === 'n' || e.key === 'N') && state.stepActive) {
      stepRunner.advanceStepStage();
    } else if (e.key === 'f' || e.key === 'F') {
      setRiderMode(!document.body.classList.contains('rider-mode'));
    } else if (e.code === 'Escape' && document.body.classList.contains('rider-mode')) {
      setRiderMode(false);
    }
  }

  /** @param {boolean} [forceState] */
  const toggleQcDrawer = (forceState) => {
    const drawer = getEl('qcBody');
    const card = getEl('qcToggleHeader');
    if (!drawer || !card) return;
    const open = typeof forceState === 'boolean' ? forceState : !drawer.classList.contains('open');
    drawer.classList.toggle('open', open);
    card.classList.toggle('qc-open', open);
    card.setAttribute('aria-expanded', open ? 'true' : 'false');
    setTimeout(redrawAllVisibleCharts, 20);
  };
  getEl('qcToggleHeader')?.addEventListener('click', () => toggleQcDrawer());
  getEl('qcToggleHeader')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.code === 'Space') {
      e.preventDefault();
      toggleQcDrawer();
    }
  });
  getEl('closeQcDrawerBtn')?.addEventListener('click', () => toggleQcDrawer(false));

  getEl('swapCockpitBtn')?.addEventListener('click', () => {
    const cur = document.body.getAttribute('data-cockpit-side') || 'right';
    document.body.setAttribute('data-cockpit-side', cur === 'left' ? 'right' : 'left');
    saveSettingsFromDom();
    setTimeout(redrawAllVisibleCharts, 25);
  });

  getEl('liveSprintTabs')?.addEventListener('click', (e) => {
    const v = /** @type {HTMLElement | null} */ (e.target)?.getAttribute?.('data-live-sprint');
    if (!v) return;
    recordingMgr.setLiveSprintFocusMode(v);
    recordingMgr.refreshWingateView('live');
  });
  getEl('liveResultStages')?.addEventListener('click', (e) => {
    const tr = /** @type {HTMLElement | null} */ (e.target)?.closest?.('tr[data-sprint-stage]');
    if (!tr) return;
    recordingMgr.setLiveSprintFocusMode(tr.getAttribute('data-sprint-stage') || 'BEST');
    recordingMgr.refreshWingateView('live');
  });
  getEl('detailSprintTabs')?.addEventListener('click', (e) => {
    const v = /** @type {HTMLElement | null} */ (e.target)?.getAttribute?.('data-detail-sprint');
    if (!v) return;
    archiveView.setDetailSprintFocusMode(v);
    recordingMgr.refreshWingateView('detail');
  });
  getEl('detailStagesWrap')?.addEventListener('click', (e) => {
    const tr = /** @type {HTMLElement | null} */ (e.target)?.closest?.('tr[data-sprint-stage]');
    if (!tr) return;
    archiveView.setDetailSprintFocusMode(tr.getAttribute('data-sprint-stage') || 'BEST');
    recordingMgr.refreshWingateView('detail');
  });

  document.addEventListener('keydown', handleKeydown);
}
