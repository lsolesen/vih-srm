/**
 * @file Rendering af tids-kortet (mTime / mTimeLabel / mTimeSub) og Rider-mode optagelsesbadge.
 * ARKITEKTUR-GRÆNSE (src/ui/): Kun DOM-opdateringer baseret på aktuel lab-state.
 */

import { formatTime, getEl, getInput } from './dom.js';

/**
 * @param {Record<string, any>} state
 * @param {() => void} updateCadenceTargetUI
 */
// fallow-ignore-next-line complexity
export function renderTimeCard(state, updateCadenceTargetUI) {
  const recElapsed = state.recording ? Math.floor((Date.now() - state.recStartTime) / 1000) : 0;
  const anyProtocolActive = Boolean(state.stepActive || state.workoutActive || state.perfActive);
  const recStopBtn = /** @type {HTMLButtonElement | null} */ (getEl('recStopBtn'));
  if (recStopBtn) recStopBtn.disabled = !(state.recording || anyProtocolActive);

  const riderBadge = getEl('riderRecBadge');
  const riderToggle = getEl('riderRecToggleBtn');
  if (riderBadge) {
    if (state.recording) {
      riderBadge.className = 'rider-rec-badge recording';
      riderBadge.textContent = `● OPTAGER (${formatTime(recElapsed)})`;
      if (riderToggle) {
        riderToggle.textContent = '■ Stop & Gem';
        riderToggle.className = 'btn-warn';
      }
    } else if (anyProtocolActive) {
      riderBadge.className = 'rider-rec-badge idle';
      riderBadge.textContent = '▶ PROTOKOL AKTIV (UDEN OPT.)';
      if (riderToggle) {
        riderToggle.textContent = '■ Stop Protokol';
        riderToggle.className = 'btn-warn';
      }
    } else {
      riderBadge.className = 'rider-rec-badge idle';
      riderBadge.textContent = '● IKKE OPTAGER';
      if (riderToggle) {
        riderToggle.textContent = '● Start Optagelse';
        riderToggle.className = 'btn-danger';
      }
    }
  }

  const timeRunning = Boolean(
    state.connected ||
      state.recording ||
      state.stepActive ||
      state.workoutActive ||
      state.perfActive ||
      state.sprintActive
  );
  const addMk = /** @type {HTMLButtonElement | null} */ (getEl('addMarkerBtn'));
  const riderMk = /** @type {HTMLButtonElement | null} */ (getEl('riderMarkerBtn'));
  if (addMk) addMk.disabled = !timeRunning;
  if (riderMk) riderMk.disabled = !timeRunning;

  const cadPill = getEl('stepCadencePill');
  if (cadPill && !state.workoutActive) cadPill.style.display = 'none';
  const mTime = getEl('mTime');
  if (mTime && !state.perfActive) mTime.classList.remove('is-word');
  updateCadenceTargetUI();

  const mTimeLabel = getEl('mTimeLabel');
  const mTimeSub = getEl('mTimeSub');
  const mStageSub = getEl('mStageSub');

  if (state.workoutActive && state.loadedWorkout) {
    const curBlk = state.loadedWorkout.blocks[state.workoutBlockIdx];
    const nextBlk = state.loadedWorkout.blocks[state.workoutBlockIdx + 1] || null;
    const leftBlk = curBlk ? Math.max(0, curBlk.durationSec - state.workoutSecInBlock) : 0;
    if (mTimeLabel) {
      mTimeLabel.textContent = `Protokol (${state.workoutBlockIdx + 1}/${state.loadedWorkout.blocks.length})`;
    }
    if (mTime) mTime.textContent = formatTime(leftBlk);
    if (mTimeSub) {
      mTimeSub.textContent = curBlk
        ? `${curBlk.label}${curBlk.cadence ? ` • Mål: ${curBlk.cadence} RPM` : ''}`
        : '';
    }
    if (cadPill) {
      if (curBlk?.cadence) {
        const nextRpmTxt =
          leftBlk <= 10 && nextBlk?.cadence && nextBlk.cadence !== curBlk.cadence
            ? `  →  Næste: ${nextBlk.cadence} RPM om ${leftBlk}s`
            : '';
        cadPill.textContent = `MÅL-KADENCE: ${curBlk.cadence} RPM${nextRpmTxt}`;
        cadPill.style.display = 'inline-flex';
      } else {
        cadPill.style.display = 'none';
      }
    }
    mTime?.classList.remove('is-word');
  } else if (state.perfActive) {
    let timeIsWord = false;
    const shortType =
      state.currentTestType === 'ALLOUT_5M'
        ? '5m All-Out'
        : state.currentTestType === 'WINGATE_30'
          ? '30s Wingate'
          : '6s Peak';
    const repTag =
      state.perfTargetReps > 1 ? ` (${state.perfCurrentRep}/${state.perfTargetReps})` : '';
    if (state.perfPhase === 'COUNTDOWN') {
      if (mTimeLabel) mTimeLabel.textContent = `${shortType}${repTag}`;
      if (mTime) mTime.textContent = `00:0${Math.max(1, state.perfLeadInLeft)}`;
      if (mTimeSub)
        mTimeSub.textContent = `Gør klar – GO om ${Math.max(1, state.perfLeadInLeft)}s!`;
    } else if (state.perfPhase === 'ARMED') {
      if (mTimeLabel) mTimeLabel.textContent = `${shortType}${repTag}`;
      if (mTime) mTime.textContent = 'KLAR';
      timeIsWord = true;
      if (mTimeSub) mTimeSub.textContent = `Træd an (> ${state.perfTriggerW} W)`;
    } else if (state.perfPhase === 'REST_COOLDOWN') {
      const restLeftS = Math.max(0, Math.ceil(((state.perfRestEndMs || 0) - Date.now()) / 1000));
      const lastPk = state.perfRepPeaks.length
        ? `Peak ${state.perfRepPeaks[state.perfRepPeaks.length - 1]}W • `
        : '';
      if (mTimeLabel) mTimeLabel.textContent = `Pause${repTag}`;
      if (restLeftS > 0) {
        if (mTime) mTime.textContent = formatTime(restLeftS);
        if (mTimeSub) {
          mTimeSub.textContent = `${lastPk}${restLeftS <= 5 ? 'Gør klar til næste!' : 'Rul let i pausen'}`;
        }
      } else {
        if (mTime) mTime.textContent = 'PAUSE';
        timeIsWord = true;
        if (mTimeSub) {
          mTimeSub.textContent = `${lastPk}Sænk < ${Math.round(state.perfTriggerW * 0.68)} W`;
        }
      }
    } else if (state.perfPhase === 'POST_TAIL') {
      if (mTimeLabel) mTimeLabel.textContent = `${shortType}${repTag}`;
      if (mTime) mTime.textContent = 'SLUT';
      timeIsWord = true;
      if (mTimeSub) mTimeSub.textContent = 'Fanger sidste SRM-pakke...';
    } else {
      const leftMs = Math.max(0, state.perfDurationS * 1000 - state.perfElapsedMs);
      const leftDisp =
        state.perfDurationS <= 35
          ? `${(leftMs / 1000).toFixed(1)}s`
          : formatTime(Math.ceil(leftMs / 1000));
      if (mTimeLabel) mTimeLabel.textContent = `${shortType}${repTag}`;
      if (mTime) mTime.textContent = leftDisp;
      if (mTimeSub) {
        mTimeSub.textContent = `Kørt: ${(state.perfElapsedMs / 1000).toFixed(1)}s / ${state.perfDurationS}s`;
      }
    }
    mTime?.classList.toggle('is-word', timeIsWord);
  } else if (state.stepActive) {
    const durS = Math.max(5, Number(getInput('stepDur')?.value) || 180);
    const maxStages = Math.max(2, Number(getInput('stepCount')?.value) || 7);
    const leftInStage = Math.max(0, durS - state.stepSecElapsedInStage);
    const purposeTxt = getInput('stepPurpose')?.value === 'MAX' ? 'MAX' : 'SUBMAX';
    if (mTimeLabel) mTimeLabel.textContent = `Trappe (${purposeTxt})`;
    if (mTime) mTime.textContent = formatTime(state.stepTotalElapsedS);
    if (mTimeSub) {
      mTimeSub.textContent = `Trin ${state.stepStage}/${maxStages} • skift om ${formatTime(leftInStage)}`;
    }
    if (mStageSub) mStageSub.textContent = `${purposeTxt} trin ${state.stepStage}/${maxStages}`;
  } else if (state.sprintActive) {
    if (mTimeLabel) mTimeLabel.textContent = 'Fri Timer';
    if (mTime) mTime.textContent = formatTime(state.sprintLeftS);
    if (mTimeSub) mTimeSub.textContent = `Af ${state.sprintTotalS} sek`;
  } else if (state.recording) {
    if (mTimeLabel) mTimeLabel.textContent = 'Optagetid';
    if (mTime) mTime.textContent = formatTime(recElapsed);
    if (mTimeSub) mTimeSub.textContent = '● Optager + Auto-kladde';
  } else {
    if (mTimeLabel) mTimeLabel.textContent = 'Tid';
    if (mTime) mTime.textContent = '00:00';
    if (mTimeSub) mTimeSub.textContent = 'Klar';
  }
}
