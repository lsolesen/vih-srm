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
      if (saved.rollingWindow && el('rollingWindowSelect')) el('rollingWindowSelect').value = saved.rollingWindow;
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
        rollingWindow: el('rollingWindowSelect').value,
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

  async function getActiveDraft() {
    try {
      var db = await openDB();
      return await new Promise(function (resolve) {
        var tx = db.transaction(STORE_DRAFTS, 'readonly');
        var req = tx.objectStore(STORE_DRAFTS).get('active');
        req.onsuccess = function () { resolve(req.result || null); };
        req.onerror = function () { resolve(null); };
      });
    } catch (e) {
      try {
        var raw = localStorage.getItem(DRAFT_FALLBACK_KEY);
        return raw ? JSON.parse(raw) : null;
      } catch (e2) { return null; }
    }
  }

  async function clearActiveDraft() {
    try { localStorage.removeItem(DRAFT_FALLBACK_KEY); } catch (e) {}
    try {
      var db = await openDB();
      return await new Promise(function (resolve) {
        var tx = db.transaction(STORE_DRAFTS, 'readwrite');
        tx.objectStore(STORE_DRAFTS).delete('active');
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
    saveActiveDraft: saveActiveDraft,
    getActiveDraft: getActiveDraft,
    clearActiveDraft: clearActiveDraft
  };
})();
