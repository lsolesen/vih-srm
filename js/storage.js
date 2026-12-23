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
      var raw = localStorage.getItem(SETTINGS_KEY) || localStorage.getItem('srm_settings_v7');
      if (!raw) return;
      var saved = JSON.parse(raw);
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
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({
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
      }));
    } catch (e) {}
  }

  function openDB() {
    return new Promise(function (resolve, reject) {
      if (!window.indexedDB) {
        reject(new Error('IndexedDB ikke tilgængelig'));
        return;
      }
      try {
        var req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = function (e) {
          var db = e.target.result;
          if (!db.objectStoreNames.contains(STORE_TESTS)) {
            var store = db.createObjectStore(STORE_TESTS, { keyPath: 'id', autoIncrement: true });
            store.createIndex('createdAt', 'createdAt', { unique: false });
          }
          if (!db.objectStoreNames.contains(STORE_DRAFTS)) {
            db.createObjectStore(STORE_DRAFTS, { keyPath: 'draftKey' });
          }
        };
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = function () { reject(req.error || new Error('Kunne ikke åbne IndexedDB')); };
      } catch (err) {
        reject(err);
      }
    });
  }

  async function saveTestRecord(record) {
    try {
      var db = await openDB();
      return await new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE_TESTS, 'readwrite');
        var copy = Object.assign({}, record);
        delete copy.id;
        var req = tx.objectStore(STORE_TESTS).add(copy);
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = function () { reject(req.error); };
      });
    } catch (e) {
      record.id = Date.now() + Math.floor(Math.random() * 1000);
      memoryFallbackTests.unshift(record);
      return record.id;
    }
  }

  async function getAllTestRecords() {
    try {
      var db = await openDB();
      return await new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE_TESTS, 'readonly');
        var req = tx.objectStore(STORE_TESTS).getAll();
        req.onsuccess = function () {
          var list = req.result || [];
          list.sort(function (a, b) { return b.createdAt - a.createdAt; });
          resolve(list);
        };
        req.onerror = function () { reject(req.error); };
      });
    } catch (e) {
      return memoryFallbackTests.slice();
    }
  }

  async function deleteTestRecord(id) {
    try {
      var db = await openDB();
      return await new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE_TESTS, 'readwrite');
        var req = tx.objectStore(STORE_TESTS).delete(id);
        req.onsuccess = function () { resolve(); };
        req.onerror = function () { reject(req.error); };
      });
    } catch (e) {
      memoryFallbackTests = memoryFallbackTests.filter(function (t) { return t.id !== id; });
    }
  }

  function padSeq(num) {
    var s = String(num);
    while (s.length < 6) s = '0' + s;
    return s;
  }

  async function appendDraftChunk(metaObj, newSamples, chunkSeq) {
    var metaCopy = Object.assign({}, metaObj, { draftKey: 'meta', isChunked: true, updatedAt: Date.now() });
    try {
      var db = await openDB();
      return await new Promise(function (resolve) {
        var tx = db.transaction(STORE_DRAFTS, 'readwrite');
        var store = tx.objectStore(STORE_DRAFTS);
        store.put(metaCopy);
        if (newSamples && newSamples.length > 0) {
          store.put({
            draftKey: 'chunk_' + padSeq(chunkSeq),
            seq: chunkSeq,
            samples: newSamples
          });
        }
        tx.oncomplete = function () { resolve(); };
        tx.onerror = function () { resolve(); };
      });
    } catch (e) {
      memoryDraftMeta = metaCopy;
      if (newSamples && newSamples.length > 0) {
        for (var i = 0; i < newSamples.length; i++) memoryDraftSamples.push(newSamples[i]);
      }
      if (memoryDraftSamples.length <= 3500) {
        try {
          localStorage.setItem(DRAFT_FALLBACK_KEY, JSON.stringify(Object.assign({}, metaCopy, { samples: memoryDraftSamples })));
        } catch (e2) {}
      }
    }
  }

  async function saveActiveDraft(draftObj) {
    try {
      var db = await openDB();
      return await new Promise(function (resolve) {
        var tx = db.transaction(STORE_DRAFTS, 'readwrite');
        draftObj.draftKey = 'active';
        tx.objectStore(STORE_DRAFTS).put(draftObj);
        tx.oncomplete = function () { resolve(); };
        tx.onerror = function () { resolve(); };
      });
    } catch (e) {
      try { localStorage.setItem(DRAFT_FALLBACK_KEY, JSON.stringify(draftObj)); } catch (e2) {}
    }
  }

  function assembleRecoveredDraft(meta, samples) {
    if (!meta || !samples || samples.length === 0) return null;
    var summary = window.SRM.metrics && window.SRM.metrics.computeProtocolSummary
      ? window.SRM.metrics.computeProtocolSummary(samples, {
          testType: meta.testType,
          athleteWeight: meta.athleteWeight || 75,
          stepConfig: meta.stepConfig,
          finalStage: meta.finalStage,
          finalSecInStage: meta.finalSecInStage
        })
      : null;
    var durationS = Number(((samples[samples.length - 1].timestamp_ms - (meta.createdAt || samples[0].timestamp_ms)) / 1000).toFixed(1));
    var warnCnt = Number(meta.qcWarnings) || 0;
    return {
      name: meta.name || 'Gendannet test',
      testType: meta.testType || 'GENERAL',
      athleteWeight: meta.athleteWeight || 75,
      createdAt: meta.createdAt || samples[0].timestamp_ms,
      durationS: Math.max(0, durationS),
      avgWatts: summary ? Math.round(summary.meanWatts) : 0,
      peakWatts: summary ? summary.peakWatts : 0,
      sampleCount: samples.length,
      markers: meta.markers || [],
      qcStatus: warnCnt === 0 ? 'OK' : (warnCnt > 15 ? 'FEJL' : 'ADVARSEL'),
      qcWarnings: warnCnt,
      qcFlags: meta.qcFlags || [],
      summary: summary,
      samples: samples
    };
  }

  async function getActiveDraft() {
    try {
      var db = await openDB();
      var rows = await new Promise(function (resolve) {
        var tx = db.transaction(STORE_DRAFTS, 'readonly');
        var req = tx.objectStore(STORE_DRAFTS).getAll();
        req.onsuccess = function () { resolve(req.result || []); };
        req.onerror = function () { resolve([]); };
      });

      if (!rows || rows.length === 0) return null;

      var legacyActive = null;
      var meta = null;
      var chunks = [];

      for (var i = 0; i < rows.length; i++) {
        var r = rows[i];
        if (!r || !r.draftKey) continue;
        if (r.draftKey === 'active') legacyActive = r;
        else if (r.draftKey === 'meta') meta = r;
        else if (String(r.draftKey).indexOf('chunk_') === 0) chunks.push(r);
      }

      if (meta && chunks.length > 0) {
        chunks.sort(function (a, b) { return (a.seq || 0) - (b.seq || 0); });
        var allSamples = [];
        for (var c = 0; c < chunks.length; c++) {
          var cs = chunks[c].samples || [];
          for (var s = 0; s < cs.length; s++) allSamples.push(cs[s]);
        }
        return assembleRecoveredDraft(meta, allSamples);
      }

      return legacyActive || null;
    } catch (e) {
      try {
        var raw = localStorage.getItem(DRAFT_FALLBACK_KEY);
        if (!raw) return null;
        var parsed = JSON.parse(raw);
        if (parsed && parsed.isChunked && parsed.samples) {
          return assembleRecoveredDraft(parsed, parsed.samples);
        }
        return parsed;
      } catch (e2) { return null; }
    }
  }

  async function clearActiveDraft() {
    memoryDraftMeta = null;
    memoryDraftSamples = [];
    try { localStorage.removeItem(DRAFT_FALLBACK_KEY); } catch (e) {}
    try {
      var db = await openDB();
      return await new Promise(function (resolve) {
        var tx = db.transaction(STORE_DRAFTS, 'readwrite');
        tx.objectStore(STORE_DRAFTS).clear();
        tx.oncomplete = function () { resolve(); };
        tx.onerror = function () { resolve(); };
      });
    } catch (e) {}
  }

  window.SRM.storage = {
    loadSettings: loadSettings,
    saveSettings: saveSettings,
    saveTestRecord: saveTestRecord,
    getAllTestRecords: getAllTestRecords,
    deleteTestRecord: deleteTestRecord,
    appendDraftChunk: appendDraftChunk,
    saveActiveDraft: saveActiveDraft,
    getActiveDraft: getActiveDraft,
    clearActiveDraft: clearActiveDraft
  };
})();
