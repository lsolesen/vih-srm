(function () {
  window.SRM = window.SRM || {};
  var el = window.SRM.utils.el;
  var showError = window.SRM.utils.showError;

  var bleDevice = null;
  var bleChar = null;
  var latestBleHr = 0;
  var lastBleTimestamp = 0;
  var onStateChangeCb = null;

  function parseHeartRate(dataView) {
    var flags = dataView.getUint8(0);
    var is16Bit = (flags & 0x01) !== 0;
    return is16Bit ? dataView.getUint16(1, true) : dataView.getUint8(1);
  }

  function handleHrNotification(event) {
    try {
      var bpm = parseHeartRate(event.target.value);
      if (bpm >= 30 && bpm <= 245) {
        latestBleHr = bpm;
        lastBleTimestamp = Date.now();
        if (onStateChangeCb) onStateChangeCb(true, bleDevice ? (bleDevice.name || 'BLE Puls') : 'BLE Puls', bpm);
      }
    } catch (e) {}
  }

  function handleDisconnected() {
    latestBleHr = 0;
    bleChar = null;
    if (onStateChangeCb) onStateChangeCb(false, '', 0);
  }

  async function toggleBleHr(callback) {
    if (callback) onStateChangeCb = callback;
    showError('');

    if (bleDevice && bleDevice.gatt && bleDevice.gatt.connected) {
      try { bleDevice.gatt.disconnect(); } catch (e) {}
      latestBleHr = 0;
      if (onStateChangeCb) onStateChangeCb(false, '', 0);
      return;
    }

    if (!navigator.bluetooth) {
      showError('Web Bluetooth understøttes ikke i denne browser. Brug Chrome eller Edge over HTTPS / localhost.');
      return;
    }

    try {
      bleDevice = await navigator.bluetooth.requestDevice({
        filters: [{ services: ['heart_rate'] }]
      });
      bleDevice.addEventListener('gattserverdisconnected', handleDisconnected);
      var server = await bleDevice.gatt.connect();
      var service = await server.getPrimaryService('heart_rate');
      bleChar = await service.getCharacteristic('heart_rate_measurement');
      await bleChar.startNotifications();
      bleChar.addEventListener('characteristicvaluechanged', handleHrNotification);
      if (onStateChangeCb) onStateChangeCb(true, bleDevice.name || 'BLE Pulsbælte', latestBleHr);
    } catch (err) {
      if (err && err.name !== 'NotFoundError') {
        showError('Kunne ikke forbinde Bluetooth-pulsbælte: ' + err.message);
      }
    }
  }

  function getActiveHr() {
    if (latestBleHr > 0 && (Date.now() - lastBleTimestamp) < 8000) {
      return latestBleHr;
    }
    return 0;
  }

  function isConnected() {
    return Boolean(bleDevice && bleDevice.gatt && bleDevice.gatt.connected);
  }

  window.SRM.bleHr = {
    toggleBleHr: toggleBleHr,
    getActiveHr: getActiveHr,
    isConnected: isConnected
  };
})();
