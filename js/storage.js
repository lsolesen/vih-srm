(function () {
  window.SRM = window.SRM || {};
  var el = window.SRM.utils.el;

  var DB_NAME = 'SRMErgometerDB';
  var DB_VERSION = 2;
  var STORE_TESTS = 'tests';
  var STORE_DRAFTS = 'drafts';
  var SETTINGS_KEY = 'srm_settings_v8';
  var DRAFT_FALLBACK_KEY = 'srm_active_draft_v8';
  var memoryFallbackTests = [];
  var memoryDraftMeta = null;
  var memoryDraftSamples = [];

  function loadSettings() {
    try {
      var saved = window.SRM.harness.data.readLabSettings();
      if (!saved) return;
      if (saved.baudRate && el('baudRate')) el('baudRate').value = saved.baudRate;
      if (saved.labelSlope && el('labelSlope')) el('labelSlope').value = saved.labelSlope;
      if (saved.wattScale && el('wattScale')) el('wattScale').value = saved.wattScale;
      if (saved.cadDiv && el('cadDiv')) el('cadDiv').value = saved.cadDiv;
      if (saved.hrDiv && el('hrDiv')) el('hrDiv').value = saved.hrDiv;
      if (saved.athleteWeight && el('athleteWeight')) el('athleteWeight').value = saved.athleteWeight;
      if (saved.ftp && el('ftpInput')) el('ftpInput').value = saved.ftp;
      if (saved.rollingWindow && el('rollingWindowSelect')) el('rollingWindowSelect').value = saved.rollingWindow;
      if (saved.showHr !== undefined && el('showHrToggle')) el('showHrToggle').checked = Boolean(saved.showHr);
      if (saved.targetRpmEnabled !== undefined && el('targetRpmToggle')) el('targetRpmToggle').checked = Boolean(saved.targetRpmEnabled);
      if (saved.targetRpm && el('targetRpmInput')) el('targetRpmInput').value = saved.targetRpm;
      if (saved.ergDeadbandPct && el('ergDeadbandSelect')) el('ergDeadbandSelect').value = saved.ergDeadbandPct;
      if (saved.theme) document.documentElement.setAttribute('data-theme', saved.theme);
      if (saved.skin) document.documentElement.setAttribute('data-skin', saved.skin);
      if (saved.brandName && el('brandNameInput')) el('brandNameInput').value = saved.brandName;
      if (saved.perfBrakeValV19 && el('perfBrakeVal')) el('perfBrakeVal').value = saved.perfBrakeValV19;
      if (saved.perf6sBrakeValV19 !== undefined && el('perf6sBrakeVal')) el('perf6sBrakeVal').value = saved.perf6sBrakeValV19;
      if (saved.perfAlloutBrakeVal && el('perfAlloutBrakeVal')) el('perfAlloutBrakeVal').value = saved.perfAlloutBrakeVal;
      if (saved.p6StartMode && el('p6StartMode')) el('p6StartMode').value = saved.p6StartMode;
      if (saved.wgStartMode && el('wgStartMode')) el('wgStartMode').value = saved.wgStartMode;
      if (saved.aoStartMode && el('aoStartMode')) el('aoStartMode').value = saved.aoStartMode;
      if (saved.perfTargetRepsV18 && el('perfTargetReps')) el('perfTargetReps').value = saved.perfTargetRepsV18;
      if (saved.wgTargetReps && el('wgTargetReps')) el('wgTargetReps').value = saved.wgTargetReps;
      if (saved.perfRestSec !== undefined && el('perfRestSec')) el('perfRestSec').value = saved.perfRestSec;
      if (saved.perfTriggerWV19 && el('perfTriggerW')) el('perfTriggerW').value = saved.perfTriggerWV19;
      if (saved.wgTriggerW && el('wgTriggerW')) el('wgTriggerW').value = saved.wgTriggerW;
      if (saved.wgEasyRollIn !== undefined && el('wgEasyRollIn')) el('wgEasyRollIn').checked = Boolean(saved.wgEasyRollIn);
      if (saved.freeBrake !== undefined && el('freeBrakeSlider')) el('freeBrakeSlider').value = saved.freeBrake;
      if (saved.manualBrake !== undefined && el('manualBrakeSlider')) el('manualBrakeSlider').value = saved.manualBrake;
      if (saved.gear12Ratio && el('gear12Ratio')) el('gear12Ratio').value = saved.gear12Ratio;
      if (saved.manualRefGear && el('manualRefGear')) el('manualRefGear').value = saved.manualRefGear;
      if (saved.cockpitSide === 'left' || saved.cockpitSide === 'right') {
        document.body.setAttribute('data-cockpit-side', saved.cockpitSide);
      }
      if (saved.soundEnabled !== undefined) {
        window.SRM.audio.setEnabled(saved.soundEnabled);
        if (el('soundToggleBtn')) {
          el('soundToggleBtn').innerHTML = window.SRM.audio.isEnabled() ? '&#128266;' : '&#128263;';
        }
      }
    } catch (e) {}
  }

  function saveSettings() {
    try {
      window.SRM.harness.data.writeLabSettings({
        baudRate: el('baudRate').value,
        labelSlope: el('labelSlope') ? el('labelSlope').value : '20.82',
        wattScale: el('wattScale').value,
        cadDiv: el('cadDiv').value,
        hrDiv: el('hrDiv') ? el('hrDiv').value : '32',
        athleteWeight: el('athleteWeight').value,
        ftp: el('ftpInput') ? el('ftpInput').value : '250',
        rollingWindow: el('rollingWindowSelect').value,
        showHr: el('showHrToggle') ? el('showHrToggle').checked : false,
        targetRpmEnabled: el('targetRpmToggle') ? el('targetRpmToggle').checked : false,
        targetRpm: el('targetRpmInput') ? el('targetRpmInput').value : '90',
        ergDeadbandPct: el('ergDeadbandSelect') ? el('ergDeadbandSelect').value : '5',
        theme: document.documentElement.getAttribute('data-theme') || 'dark',
        skin: document.documentElement.getAttribute('data-skin') || 'lab',
        brandName: el('brandNameInput') ? el('brandNameInput').value.trim() : 'SRM Lab',
        perfBrakeValV19: el('perfBrakeVal') ? el('perfBrakeVal').value : '3150',
        perf6sBrakeValV19: el('perf6sBrakeVal') ? el('perf6sBrakeVal').value : '2500',
        perfAlloutBrakeVal: el('perfAlloutBrakeVal') ? el('perfAlloutBrakeVal').value : '2350',
        p6StartMode: el('p6StartMode') ? el('p6StartMode').value : 'AUTO_DETECT',
        wgStartMode: el('wgStartMode') ? el('wgStartMode').value : 'AUTO_DETECT',
        aoStartMode: el('aoStartMode') ? el('aoStartMode').value : 'COUNTDOWN_3S',
        perfTargetRepsV18: el('perfTargetReps') ? el('perfTargetReps').value : '2',
        wgTargetReps: el('wgTargetReps') ? el('wgTargetReps').value : '1',
        perfRestSec: el('perfRestSec') ? el('perfRestSec').value : '90',
        perfTriggerWV19: el('perfTriggerW') ? el('perfTriggerW').value : '260',
        wgTriggerW: el('wgTriggerW') ? el('wgTriggerW').value : '260',
        wgEasyRollIn: el('wgEasyRollIn') ? el('wgEasyRollIn').checked : true,
        freeBrake: el('freeBrakeSlider') ? el('freeBrakeSlider').value : '1850',
        manualBrake: el('manualBrakeSlider') ? el('manualBrakeSlider').value : '1500',
        gear12Ratio: el('gear12Ratio') ? el('gear12Ratio').value : '132.25',
        manualRefGear: el('manualRefGear') ? el('manualRefGear').value : 'AUTO',
        cockpitSide: document.body.getAttribute('data-cockpit-side') || 'right',
        soundEnabled: window.SRM.audio.isEnabled()
      });
    } catch (e) {}
  }

  function getData() {
    return window.SRM.harness.data;
  }

  window.SRM.storage = {
    loadSettings: loadSettings,
    saveSettings: saveSettings,
    saveTestRecord: function (rec) { return getData().saveTestRecord(rec); },
    getAllTestRecords: function () { return getData().getAllTestRecords(); },
    deleteTestRecord: function (id) { return getData().deleteTestRecord(id); },
    appendDraftChunk: function (meta, samples, seq) { return getData().appendDraftChunk(meta, samples, seq); },
    saveActiveDraft: function (draft) { return getData().saveActiveDraft(draft); },
    getActiveDraft: function () { return getData().getActiveDraft(); },
    clearActiveDraft: function () { return getData().clearActiveDraft(); }
  };
})();
