(function () {
  window.SRM = window.SRM || {};
  var soundEnabled = true;
  var audioCtx = null;

  function isEnabled() {
    return soundEnabled;
  }

  function setEnabled(val) {
    soundEnabled = Boolean(val);
  }

  function playBeep(freq, durationMs, type) {
    if (!soundEnabled) return;
    try {
      var Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      if (!audioCtx) audioCtx = new Ctx();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      var osc = audioCtx.createOscillator();
      var gain = audioCtx.createGain();
      osc.type = type || 'sine';
      osc.frequency.value = freq || 880;
      gain.gain.setValueAtTime(0.14, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + (durationMs || 120) / 1000);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start();
      osc.stop(audioCtx.currentTime + (durationMs || 120) / 1000);
    } catch (e) {}
  }

  window.SRM.audio = {
    isEnabled: isEnabled,
    setEnabled: setEnabled,
    playBeep: playBeep
  };
})();
