(function () {
  window.SRM = window.SRM || {};
  var el = window.SRM.utils.el;

  function initPWA(opts) {
    var CURRENT_VERSION = (opts && opts.appVersion) || '9.21.0';
    var isRecordingFn = (opts && opts.isRecording) || function () { return false; };
    var stopAndSaveFn = (opts && opts.stopAndSave) || async function () {};

    var swRegistration = null;
    var waitingWorker = null;
    var deferredInstallPrompt = null;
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

    function hideUpdateReady() {
      waitingWorker = null;
      if (el('updatePwaBtn')) el('updatePwaBtn').style.display = 'none';
      if (el('applyUpdateModalBtn')) el('applyUpdateModalBtn').style.display = 'none';
      refreshGearDot();
    }

    function showUpdateReady(worker, versionLabel) {
      waitingWorker = worker;
      if (el('updatePwaBtn')) {
        el('updatePwaBtn').disabled = false;
        el('updatePwaBtn').textContent = '↻ Opdater App';
        el('updatePwaBtn').style.display = 'inline-block';
      }
      if (el('applyUpdateModalBtn')) {
        el('applyUpdateModalBtn').disabled = false;
        el('applyUpdateModalBtn').textContent = '↻ Opdater nu';
        el('applyUpdateModalBtn').style.display = 'inline-block';
      }
      if (el('updateStatusMsg')) {
        var verTxt = versionLabel ? (' (v' + versionLabel + ')') : '';
        el('updateStatusMsg').textContent = 'Ny version' + verTxt + ' hentet og klar! Klik for at opdatere.';
        el('updateStatusMsg').style.color = 'var(--warn)';
      }
      refreshGearDot();
    }

    function getWorkerVersion(worker) {
      return new Promise(function (resolve) {
        if (!worker || typeof MessageChannel === 'undefined') {
          resolve(null);
          return;
        }
        var done = false;
        var channel = new MessageChannel();
        channel.port1.onmessage = function (ev) {
          if (done) return;
          done = true;
          resolve(ev.data && ev.data.version ? String(ev.data.version) : null);
        };
        setTimeout(function () {
          if (done) return;
          done = true;
          resolve(null);
        }, 500);
        try {
          worker.postMessage({ type: 'GET_VERSION' }, [channel.port2]);
        } catch (e) {
          if (!done) { done = true; resolve(null); }
        }
      });
    }

    async function handleWaitingWorker(worker) {
      if (!worker) return;
      var wVer = await getWorkerVersion(worker);
      if (wVer && wVer === CURRENT_VERSION) {
        hideUpdateReady();
        try { worker.postMessage({ type: 'SKIP_WAITING' }); } catch (e) {}
        return;
      }
      showUpdateReady(worker, wVer);
    }

    async function applyWaitingUpdate() {
      if (isRecordingFn()) {
        var ok = window.confirm('En optagelse er i gang. Vil du gemme/stoppe optagelsen før opdatering?');
        if (!ok) return;
        await stopAndSaveFn();
      }
      if (el('updatePwaBtn')) {
        el('updatePwaBtn').disabled = true;
        el('updatePwaBtn').textContent = 'Opdaterer...';
      }
      if (el('applyUpdateModalBtn')) {
        el('applyUpdateModalBtn').disabled = true;
        el('applyUpdateModalBtn').textContent = 'Opdaterer...';
      }

      var targetWorker = (swRegistration && swRegistration.waiting) || waitingWorker;
      if (targetWorker) {
        targetWorker.addEventListener('statechange', function () {
          if (targetWorker.state === 'activated' && !refreshing) {
            refreshing = true;
            window.location.reload();
          }
        });
        try {
          targetWorker.postMessage({ type: 'SKIP_WAITING' });
        } catch (e) {}
      }

      setTimeout(async function () {
        if (refreshing) return;
        refreshing = true;
        try {
          if (window.caches) {
            var keys = await caches.keys();
            await Promise.all(keys.map(function (k) { return caches.delete(k); }));
          }
          if (swRegistration) {
            await swRegistration.unregister();
          }
        } catch (e) {}
        window.location.reload();
      }, 2200);
    }

    if (el('updatePwaBtn')) el('updatePwaBtn').addEventListener('click', applyWaitingUpdate);
    if (el('applyUpdateModalBtn')) el('applyUpdateModalBtn').addEventListener('click', applyWaitingUpdate);

    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
      navigator.serviceWorker.addEventListener('controllerchange', function () {
        if (!waitingWorker || refreshing) return;
        refreshing = true;
        window.location.reload();
      });

      navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then(function (reg) {
        swRegistration = reg;
        if (reg.waiting) handleWaitingWorker(reg.waiting);
        reg.addEventListener('updatefound', function () {
          var newWorker = reg.installing;
          if (!newWorker) return;
          newWorker.addEventListener('statechange', function () {
            if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
              handleWaitingWorker(newWorker);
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
              msgEl.textContent = 'Du kører allerede den nyeste version (v' + CURRENT_VERSION + ').';
              msgEl.style.color = 'var(--cad)';
            }
          } else if (!swRegistration.installing && msgEl) {
            msgEl.textContent = 'Du kører allerede den nyeste version (v' + CURRENT_VERSION + ').';
            msgEl.style.color = 'var(--cad)';
          }
        } catch (err) {
          if (msgEl) {
            msgEl.textContent = 'Kunne ikke tjekke opdatering (er du offline?).';
            msgEl.style.color = 'var(--warn)';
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

  window.SRM.pwa = {
    initPWA: initPWA
  };
})();
