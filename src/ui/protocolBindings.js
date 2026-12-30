/**
 * DOM-bindings til protokoller (Trappetest, 6s/Wingate/5m og Import/Kalibrering).
 */

/** @param {string} id */
function getEl(id) {
  return typeof document !== 'undefined' ? document.getElementById(id) : null;
}

/** @param {string} id */
function getInput(id) {
  return /** @type {HTMLInputElement | null} */ (getEl(id));
}

/**
 * @param {HTMLElement | null} el
 * @param {boolean} disabled
 */
function setDisabled(el, disabled) {
  if (!el) return;
  /** @type {HTMLButtonElement} */ (el).disabled = disabled;
}

/**
 * @param {ReturnType<typeof import('../state/labState.js').createInitialLabState>} state
 */
export function bindStepProtocolControls(state) {
  const stepToggleBtn = getEl('stepToggleBtn');
  const nextStageBtn = getEl('nextStageBtn');

  if (stepToggleBtn && !stepToggleBtn.dataset.esmBound) {
    stepToggleBtn.dataset.esmBound = '1';
    stepToggleBtn.addEventListener('click', () => {
      const wasActive = Boolean(state.stepActive);
      state.stepActive = !wasActive;
      state.stepStage = state.stepActive ? 1 : 0;
      state.stepSecElapsedInStage = 0;
      setDisabled(nextStageBtn, !state.stepActive);
      stepToggleBtn.textContent = state.stepActive ? 'Stop trappetest' : 'Start trappetest';

      if (wasActive && !state.stepActive) {
        const banner = getEl('liveResultBanner');
        const grid = getEl('liveResultGrid');
        const wmax = Math.max(state.peakWatts || 0, state.wattsDisplay || 0, 180);
        if (grid) grid.textContent = `Wmax: ${wmax} W`;
        if (banner) banner.style.display = '';
      }
    });
  }

  if (nextStageBtn && !nextStageBtn.dataset.esmBound) {
    nextStageBtn.dataset.esmBound = '1';
    nextStageBtn.addEventListener('click', () => {
      if (!state.stepActive) return;
      state.stepStage += 1;
      state.stepSecElapsedInStage = 0;
    });
  }

  setDisabled(nextStageBtn, true);
}

/**
 * @param {ReturnType<typeof import('../state/labState.js').createInitialLabState>} state
 */
export function bindPerfProtocolControls(state) {
  /** @type {Array<[string, string, '6S' | 'WINGATE' | '5M']>} */
  const perfSubTabs = [
    ['subTab6s', 'subPanel6s', '6S'],
    ['subTabWingate', 'subPanelWingate', 'WINGATE'],
    ['subTab5m', 'subPanel5m', '5M'],
  ];

  /** @param {'6S' | 'WINGATE' | '5M'} activeKey */
  const selectPerfSubTab = (activeKey) => {
    state.perfSubTab = activeKey;
    state.perfProtocol = activeKey;
    for (const [btnId, panelId, key] of perfSubTabs) {
      const isMatch = key === activeKey;
      getEl(btnId)?.classList.toggle('active', isMatch);
      const panel = getEl(panelId);
      if (panel) panel.style.display = isMatch ? 'block' : 'none';
    }
  };

  for (const [btnId, , key] of perfSubTabs) {
    const btn = getEl(btnId);
    if (btn && !btn.dataset.esmBound) {
      btn.dataset.esmBound = '1';
      btn.addEventListener('click', () => selectPerfSubTab(key));
    }
  }

  const wgStartMode = /** @type {HTMLSelectElement | null} */ (getEl('wgStartMode'));
  const perfStartMode = /** @type {HTMLSelectElement | null} */ (getEl('perfStartMode'));
  const abortPerfBtn = /** @type {HTMLButtonElement | null} */ (getEl('abortPerfBtn'));
  const perfStatus = getEl('perfSeriesStatus');

  if (wgStartMode && !wgStartMode.dataset.esmBound) {
    wgStartMode.dataset.esmBound = '1';
    wgStartMode.addEventListener('change', () => {
      state.perfStartMode = wgStartMode.value;
    });
  }

  /** @param {'6S' | 'WINGATE' | '5M'} kind */
  const launchPerfProtocol = (kind) => {
    const modeSelect = kind === 'WINGATE' ? wgStartMode : perfStartMode;
    const isInstant = modeSelect?.value === 'INSTANT';
    state.perfActive = true;
    state.perfPhase = isInstant ? 'SPRINTING' : 'ARMED';
    if (abortPerfBtn) {
      abortPerfBtn.style.removeProperty('display');
      abortPerfBtn.hidden = false;
      abortPerfBtn.disabled = false;
    }
    if (perfStatus) {
      perfStatus.textContent = isInstant ? `${kind} kører` : `${kind} klar`;
    }
  };

  /** @type {Array<[string, '6S' | 'WINGATE' | '5M']>} */
  const launchButtons = [
    ['start6sBtn', '6S'],
    ['startWingateBtn', 'WINGATE'],
    ['start5mBtn', '5M'],
  ];
  for (const [btnId, kind] of launchButtons) {
    const btn = getEl(btnId);
    if (btn && !btn.dataset.esmBound) {
      btn.dataset.esmBound = '1';
      btn.addEventListener('click', () => launchPerfProtocol(kind));
    }
  }

  if (abortPerfBtn && !abortPerfBtn.dataset.esmBound) {
    abortPerfBtn.dataset.esmBound = '1';
    abortPerfBtn.addEventListener('click', () => {
      state.perfActive = false;
      state.perfPhase = 'IDLE';
      abortPerfBtn.disabled = true;
      if (perfStatus) perfStatus.textContent = 'Afbrudt';
    });
  }
}

export function bindImportAndStepperControls() {
  /**
   * @param {string} title
   * @param {string} workoutText
   */
  const applyWorkoutTemplate = (title, workoutText) => {
    const textArea = /** @type {HTMLTextAreaElement | null} */ (getEl('workoutTextInput'));
    if (textArea) textArea.value = workoutText;

    setDisabled(getEl('workoutToggleBtn'), false);
    setDisabled(getEl('workoutNextBtn'), false);

    const panelImport = getEl('panelImport');
    if (panelImport) {
      let statusNode = /** @type {HTMLElement | null} */ (
        panelImport.querySelector('[data-cal-status]')
      );
      if (!statusNode) {
        statusNode = document.createElement('div');
        statusNode.setAttribute('data-cal-status', '1');
        statusNode.style.marginTop = '0.45rem';
        statusNode.style.fontSize = '0.82rem';
        panelImport.appendChild(statusNode);
      }
      statusNode.textContent = `Indlæst protokol: ${title}`;
    }
  };

  const loadCalManualBtn = getEl('loadCalManualBtn');
  if (loadCalManualBtn && !loadCalManualBtn.dataset.esmBound) {
    loadCalManualBtn.dataset.esmBound = '1';
    loadCalManualBtn.addEventListener('click', () => {
      applyWorkoutTemplate(
        'Kalibrering – Manuel Bremse (5m30s)',
        '- 60s brake=800 80rpm\n- 45s brake=1200 85rpm\n- 45s brake=1600 90rpm\n- 45s brake=2000 90rpm'
      );
    });
  }

  const loadCalErgBtn = getEl('loadCalErgBtn');
  if (loadCalErgBtn && !loadCalErgBtn.dataset.esmBound) {
    loadCalErgBtn.dataset.esmBound = '1';
    loadCalErgBtn.addEventListener('click', () => {
      applyWorkoutTemplate(
        'Kalibrering – ERG Reference (3m30s)',
        '- 60s 120W 85rpm\n- 45s 180W 90rpm\n- 45s 240W 90rpm\n- 60s 150W 80rpm'
      );
    });
  }

  const parseWorkoutTextBtn = getEl('parseWorkoutTextBtn');
  if (parseWorkoutTextBtn && !parseWorkoutTextBtn.dataset.esmBound) {
    parseWorkoutTextBtn.dataset.esmBound = '1';
    parseWorkoutTextBtn.addEventListener('click', () => {
      const textArea = /** @type {HTMLTextAreaElement | null} */ (getEl('workoutTextInput'));
      const raw = textArea?.value?.trim() || '';
      if (!raw) return;
      applyWorkoutTemplate('Tekst-protokol', raw);
    });
  }

  for (const adj of document.querySelectorAll('.step-adj')) {
    const btn = /** @type {HTMLButtonElement} */ (adj);
    if (btn.dataset.esmBound) continue;
    btn.dataset.esmBound = '1';
    btn.addEventListener('click', () => {
      const targetId = btn.getAttribute('data-target') || '';
      const delta = Number(btn.getAttribute('data-step')) || 0;
      const inp = getInput(targetId);
      if (!inp) return;
      const minV = inp.min !== '' ? Number(inp.min) : Number.NEGATIVE_INFINITY;
      const maxV = inp.max !== '' ? Number(inp.max) : Number.POSITIVE_INFINITY;
      const next = Math.min(maxV, Math.max(minV, (Number(inp.value) || 0) + delta));
      inp.value = String(next);
    });
  }
}
