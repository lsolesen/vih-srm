/**
 * @file PWA Service Worker-registrering, opdateringsflow og installationsprompt.
 * ARKITEKTUR-GRÆNSE (src/ui/): Browser-PWA-kontroller uden domæne- eller datakald.
 */

import { getEl } from './dom.js';

/** @param {ServiceWorker | null | undefined} worker */
function getWorkerVersion(worker) {
  return new Promise((resolve) => {
    if (!worker || typeof MessageChannel === 'undefined') {
      resolve(null);
      return;
    }
    let done = false;
    const channel = new MessageChannel();
    channel.port1.onmessage = (ev) => {
      if (done) return;
      done = true;
      resolve(ev.data?.version ? String(ev.data.version) : null);
    };
    setTimeout(() => {
      if (done) return;
      done = true;
      resolve(null);
    }, 500);
    try {
      worker.postMessage({ type: 'GET_VERSION' }, [channel.port2]);
    } catch {
      if (!done) {
        done = true;
        resolve(null);
      }
    }
  });
}

/**
 * @param {{
 *   appVersion?: string,
 *   isRecording?: () => boolean,
 *   stopAndSave?: () => Promise<void>
 * }} [opts]
 */
export function initPWA(opts) {
  const CURRENT_VERSION = opts?.appVersion || '9.27.3';
  const isRecordingFn = opts?.isRecording || (() => false);
  const stopAndSaveFn = opts?.stopAndSave || (async () => {});

  /** @type {ServiceWorkerRegistration | null} */
  let swRegistration = null;
  /** @type {ServiceWorker | null} */
  let waitingWorker = null;
  /** @type {any} */
  let deferredInstallPrompt = null;
  let refreshing = false;

  const updateBtn = /** @type {HTMLButtonElement | null} */ (getEl('updatePwaBtn'));
  const modalUpdateBtn = /** @type {HTMLButtonElement | null} */ (getEl('applyUpdateModalBtn'));

  function refreshGearDot() {
    const dot = getEl('installDot');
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

  /** @param {boolean} avail */
  function setInstallAvailable(avail) {
    const sec = getEl('pwaInstallSection');
    if (sec) sec.style.display = avail ? 'flex' : 'none';
    refreshGearDot();
  }

  function hideUpdateReady() {
    waitingWorker = null;
    if (updateBtn) updateBtn.style.display = 'none';
    if (modalUpdateBtn) modalUpdateBtn.style.display = 'none';
    refreshGearDot();
  }

  /**
   * @param {ServiceWorker} worker
   * @param {string | null} versionLabel
   */
  function showUpdateReady(worker, versionLabel) {
    waitingWorker = worker;
    if (updateBtn) {
      updateBtn.disabled = false;
      updateBtn.textContent = '↻ Opdater App';
      updateBtn.style.display = 'inline-block';
    }
    if (modalUpdateBtn) {
      modalUpdateBtn.disabled = false;
      modalUpdateBtn.textContent = '↻ Opdater nu';
      modalUpdateBtn.style.display = 'inline-block';
    }
    const msgEl = getEl('updateStatusMsg');
    if (msgEl) {
      const verTxt = versionLabel ? ` (v${versionLabel})` : '';
      msgEl.textContent = `Ny version${verTxt} hentet og klar! Klik for at opdatere.`;
      msgEl.style.color = 'var(--warn)';
    }
    refreshGearDot();
  }

  /** @param {ServiceWorker | null} worker */
  async function handleWaitingWorker(worker) {
    if (!worker) return;
    const wVer = await getWorkerVersion(worker);
    if (wVer && wVer === CURRENT_VERSION) {
      hideUpdateReady();
      try {
        worker.postMessage({ type: 'SKIP_WAITING' });
      } catch {
        // ignorér
      }
      return;
    }
    showUpdateReady(worker, wVer);
  }

  async function applyWaitingUpdate() {
    if (isRecordingFn()) {
      const ok = window.confirm(
        'En optagelse er i gang. Vil du gemme/stoppe optagelsen før opdatering?'
      );
      if (!ok) return;
      await stopAndSaveFn();
    }
    if (updateBtn) {
      updateBtn.disabled = true;
      updateBtn.textContent = 'Opdaterer...';
    }
    if (modalUpdateBtn) {
      modalUpdateBtn.disabled = true;
      modalUpdateBtn.textContent = 'Opdaterer...';
    }

    const targetWorker = swRegistration?.waiting || waitingWorker;
    if (targetWorker) {
      targetWorker.addEventListener('statechange', () => {
        if (targetWorker.state === 'activated' && !refreshing) {
          refreshing = true;
          window.location.reload();
        }
      });
      try {
        targetWorker.postMessage({ type: 'SKIP_WAITING' });
      } catch {
        // ignorér
      }
    }

    setTimeout(async () => {
      if (refreshing) return;
      refreshing = true;
      try {
        if (window.caches) {
          const keys = await caches.keys();
          await Promise.all(keys.map((k) => caches.delete(k)));
        }
        if (swRegistration) await swRegistration.unregister();
      } catch {
        // ignorér
      }
      window.location.reload();
    }, 2200);
  }

  updateBtn?.addEventListener('click', applyWaitingUpdate);
  modalUpdateBtn?.addEventListener('click', applyWaitingUpdate);

  const isSecureContext =
    location.protocol === 'https:' ||
    location.hostname === 'localhost' ||
    location.hostname === '127.0.0.1';

  if ('serviceWorker' in navigator && isSecureContext) {
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!waitingWorker || refreshing) return;
      refreshing = true;
      window.location.reload();
    });

    navigator.serviceWorker
      .register('./sw.js', { updateViaCache: 'none' })
      .then((reg) => {
        swRegistration = reg;
        if (reg.waiting) void handleWaitingWorker(reg.waiting);
        reg.addEventListener('updatefound', () => {
          const newWorker = reg.installing;
          if (!newWorker) return;
          newWorker.addEventListener('statechange', () => {
            if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
              void handleWaitingWorker(newWorker);
            }
          });
        });
      })
      .catch(() => {});
  }

  getEl('checkUpdateBtn')?.addEventListener('click', async () => {
    const msgEl = getEl('updateStatusMsg');
    if (!swRegistration) {
      if (msgEl) {
        msgEl.textContent = 'Service Worker kører kun over HTTPS (GitHub Pages) eller localhost.';
        msgEl.style.color = 'var(--muted)';
      }
      return;
    }
    if (msgEl) {
      msgEl.textContent = 'Søger efter ny version på serveren...';
      msgEl.style.color = 'var(--muted)';
    }
    try {
      await swRegistration.update();
      if (swRegistration.waiting) {
        await handleWaitingWorker(swRegistration.waiting);
        if (!waitingWorker && msgEl) {
          msgEl.textContent = `Du kører allerede den nyeste version (v${CURRENT_VERSION}).`;
          msgEl.style.color = 'var(--cad)';
        }
      } else if (!swRegistration.installing && msgEl) {
        msgEl.textContent = `Du kører allerede den nyeste version (v${CURRENT_VERSION}).`;
        msgEl.style.color = 'var(--cad)';
      }
    } catch {
      if (msgEl) {
        msgEl.textContent = 'Kunne ikke tjekke opdatering (er du offline?).';
        msgEl.style.color = 'var(--warn)';
      }
    }
  });

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    setInstallAvailable(true);
  });

  getEl('installPwaBtn')?.addEventListener('click', async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    setInstallAvailable(false);
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    setInstallAvailable(false);
  });
}
