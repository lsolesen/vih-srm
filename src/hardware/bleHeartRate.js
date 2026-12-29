/**
 * @file Web Bluetooth Heart Rate Service (0x180D) adapter.
 * ARKITEKTUR-GRÆNSE (src/hardware/): Ingen DOM-kald — fejl og status returneres via callbacks.
 */

/**
 * Dekoder en GATT Heart Rate Measurement pakke (8-bit eller 16-bit format).
 * @param {DataView} dataView
 * @returns {number} Puls i BPM.
 */
export function parseHeartRateMeasurement(dataView) {
  const flags = dataView.getUint8(0);
  const is16Bit = (flags & 0x01) !== 0;
  return is16Bit ? dataView.getUint16(1, true) : dataView.getUint8(1);
}

/**
 * Opretter en isoleret BLE-pulsbælte-controller (nem at mocke i tests).
 * @param {{ onError?: (msg: string) => void }} [opts]
 */
export function createBleHeartRateController(opts = {}) {
  const reportError = opts.onError || (() => {});
  /** @type {any} */
  let bleDevice = null;
  /** @type {any} */
  let bleChar = null;
  let latestBleHr = 0;
  let lastBleTimestamp = 0;
  /** @type {((connected: boolean, name: string, bpm: number) => void) | null} */
  let onStateChangeCb = null;

  /** @param {any} event */
  function handleHrNotification(event) {
    try {
      const bpm = parseHeartRateMeasurement(event.target.value);
      if (bpm >= 30 && bpm <= 245) {
        latestBleHr = bpm;
        lastBleTimestamp = Date.now();
        if (onStateChangeCb) {
          onStateChangeCb(true, bleDevice?.name || 'BLE Puls', bpm);
        }
      }
    } catch {
      // ignorér korrupt BLE-pakke
    }
  }

  function handleDisconnected() {
    latestBleHr = 0;
    bleChar = null;
    if (onStateChangeCb) onStateChangeCb(false, '', 0);
  }

  /**
   * Forbinder eller afbryder Bluetooth-pulsbælte.
   * @param {(connected: boolean, name: string, bpm: number) => void} [callback]
   */
  async function toggleBleHr(callback) {
    if (callback) onStateChangeCb = callback;
    reportError('');

    if (bleDevice?.gatt?.connected) {
      try {
        bleDevice.gatt.disconnect();
      } catch {
        // ignorér
      }
      latestBleHr = 0;
      if (onStateChangeCb) onStateChangeCb(false, '', 0);
      return;
    }

    const nav = /** @type {any} */ (globalThis.navigator);
    if (!nav?.bluetooth) {
      reportError(
        'Web Bluetooth understøttes ikke i denne browser. Brug Chrome eller Edge over HTTPS / localhost.'
      );
      return;
    }

    try {
      bleDevice = await nav.bluetooth.requestDevice({
        filters: [{ services: ['heart_rate'] }],
      });
      bleDevice.addEventListener('gattserverdisconnected', handleDisconnected);
      const server = await bleDevice.gatt.connect();
      const service = await server.getPrimaryService('heart_rate');
      bleChar = await service.getCharacteristic('heart_rate_measurement');
      await bleChar.startNotifications();
      bleChar.addEventListener('characteristicvaluechanged', handleHrNotification);
      if (onStateChangeCb) {
        onStateChangeCb(true, bleDevice.name || 'BLE Pulsbælte', latestBleHr);
      }
    } catch (err) {
      const e = /** @type {Error & { name?: string }} */ (err);
      if (e && e.name !== 'NotFoundError') {
        reportError(`Kunne ikke forbinde Bluetooth-pulsbælte: ${e.message}`);
      }
    }
  }

  /** @returns {number} */
  function getActiveHr() {
    if (latestBleHr > 0 && Date.now() - lastBleTimestamp < 8000) {
      return latestBleHr;
    }
    return 0;
  }

  /** @returns {boolean} */
  function isConnected() {
    return Boolean(bleDevice?.gatt?.connected);
  }

  return { toggleBleHr, getActiveHr, isConnected };
}
