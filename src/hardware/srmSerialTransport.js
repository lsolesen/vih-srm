/**
 * @file Web Serial transportlag til SRM High Performance Ergometer (19200 baud).
 * ARKITEKTUR-GRÆNSE (src/hardware/): Ingen DOM-kald. Streams kan injiceres via attachStreams() i tests.
 */

import { buildSrmCommandFrame, validReplyChecksum } from '../domain/srmPacketProtocol.js';

/**
 * @param {number} ms
 * @returns {Promise<void>}
 */
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Opretter en isoleret seriel transport-instans til SRM-ergometeret.
 * @param {{ onError?: (msg: string) => void }} [opts]
 */
export function createSrmSerialTransport(opts = {}) {
  const reportError = opts.onError || (() => {});
  /** @type {any} */
  let port = null;
  /** @type {ReadableStreamDefaultReader<Uint8Array> | null} */
  let reader = null;
  /** @type {WritableStreamDefaultWriter<Uint8Array> | null} */
  let writer = null;
  let keepReading = false;
  /** @type {number[]} */
  let rxBuffer = [];
  /** @type {(() => void) | null} */
  let rxWaitResolver = null;
  /** @type {ReturnType<typeof setTimeout> | null} */
  let rxWaitTimer = null;

  function notifyRxData() {
    if (rxWaitTimer) {
      clearTimeout(rxWaitTimer);
      rxWaitTimer = null;
    }
    if (rxWaitResolver) {
      const fn = rxWaitResolver;
      rxWaitResolver = null;
      fn();
    }
  }

  /**
   * @param {number} ms
   * @returns {Promise<void>}
   */
  function waitForRxOrTimeout(ms) {
    return new Promise((resolve) => {
      if (ms <= 0) {
        resolve();
        return;
      }
      rxWaitResolver = () => resolve();
      rxWaitTimer = setTimeout(() => {
        rxWaitResolver = null;
        rxWaitTimer = null;
        resolve();
      }, ms);
    });
  }

  async function readLoop() {
    try {
      while (keepReading && reader) {
        const res = await reader.read();
        if (res.done) break;
        if (res.value && res.value.length > 0) {
          for (let i = 0; i < res.value.length; i++) rxBuffer.push(res.value[i]);
          if (rxBuffer.length > 256) rxBuffer = rxBuffer.slice(-128);
          notifyRxData();
        }
      }
    } catch (err) {
      if (keepReading) {
        reportError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      notifyRxData();
    }
  }

  /**
   * Tilkobler eksisterende ReadableStream + WritableStream (bruges både af Web Serial og i Vitest-tests).
   * @param {ReadableStream<Uint8Array>} readable
   * @param {WritableStream<Uint8Array>} writable
   */
  function attachStreams(readable, writable) {
    writer = writable.getWriter();
    reader = readable.getReader();
    keepReading = true;
    rxBuffer = [];
    void readLoop();
  }

  /**
   * Åbner Web Serial-porten via browserens port-vælger.
   * @param {number} baudRate
   */
  async function connect(baudRate) {
    const nav = /** @type {any} */ (globalThis.navigator);
    if (!nav?.serial) {
      throw new Error('Web Serial kræver Chrome eller Edge på desktop.');
    }
    port = await nav.serial.requestPort();
    await port.open({ baudRate: baudRate || 19200 });
    attachStreams(port.readable, port.writable);
  }

  /**
   * Lukker reader, writer og seriel port rent.
   */
  async function disconnect() {
    keepReading = false;
    notifyRxData();
    try {
      if (reader) {
        await reader.cancel();
        reader.releaseLock();
      }
    } catch {
      // ignorér lukkefejl
    }
    try {
      if (writer) writer.releaseLock();
    } catch {
      // ignorér lukkefejl
    }
    try {
      if (port) await port.close();
    } catch {
      // ignorér lukkefejl
    }
    reader = null;
    writer = null;
    port = null;
  }

  /**
   * Sender én binær 9-byte frame og venter på gyldig 10-byte svarpakke eller NAK (0x15).
   * @param {Uint8Array} frame
   * @param {number} [timeoutMs]
   * @returns {Promise<{ status: 'ok' | 'nak' | 'timeout' | 'no_writer', pkt: number[] | null }>}
   */
  async function sendCommandOnce(frame, timeoutMs = 220) {
    if (!writer) return { status: 'no_writer', pkt: null };
    rxBuffer = [];
    await writer.write(frame);
    const deadline = Date.now() + timeoutMs;
    while (keepReading && Date.now() < deadline) {
      if (rxBuffer.length >= 1 && rxBuffer[0] === 0x15) {
        return { status: 'nak', pkt: null };
      }
      for (let i = 0; i <= rxBuffer.length - 10; i++) {
        if (
          rxBuffer[i] === 0x06 &&
          rxBuffer[i + 1] === 0x04 &&
          rxBuffer[i + 2] === 0x20 &&
          rxBuffer[i + 3] === 0x20
        ) {
          const pkt = rxBuffer.slice(i, i + 10);
          if (validReplyChecksum(pkt)) return { status: 'ok', pkt };
        }
      }
      const rem = deadline - Date.now();
      if (rem <= 0) break;
      await waitForRxOrTimeout(Math.min(22, rem));
    }
    return { status: 'timeout', pkt: null };
  }

  /**
   * Sender kommando med automatisk 1x retry ved NAK og opdaterer QC-tællere.
   * @param {{ qc: { pollOk: number, pollFail: number } }} state
   * @param {Uint8Array} frame
   * @param {number} [timeoutMs]
   * @param {boolean} [fastMode]
   * @returns {Promise<number[] | null>}
   */
  async function sendCommand(state, frame, timeoutMs = 220, fastMode = false) {
    let res = await sendCommandOnce(frame, timeoutMs);
    if (res.status === 'nak') {
      await sleep(fastMode ? 5 : 12);
      res = await sendCommandOnce(frame, timeoutMs);
    }
    if (res.pkt) state.qc.pollOk++;
    else state.qc.pollFail++;
    return res.pkt;
  }

  /**
   * Sender 0x23/0x24/0x25 bremse-sekvens til SRM-magnetbremsen.
   * @param {{ qc: { pollOk: number, pollFail: number } }} state
   * @param {number} level
   * @param {boolean} active
   */
  async function sendBrake(state, level, active) {
    const clamped = Math.max(0, Math.min(4095, Math.round(level)));
    const val = 0x8000 | clamped;
    await sendCommand(
      state,
      buildSrmCommandFrame(
        0x23,
        val & 0xff,
        (val >> 8) & 0xff,
        active ? 0x26 : 0x00,
        active ? 0x00 : 0x01
      ),
      190,
      false
    );
    await sendCommand(state, buildSrmCommandFrame(0x24, 0x00, 0x00, 0x00, 0x00), 190, false);
    await sendCommand(
      state,
      buildSrmCommandFrame(0x25, 0x00, 0x00, active ? 0xf0 : 0x00, 0x01),
      190,
      false
    );
  }

  /**
   * Sender kun ny bremseværdi ved ændring, force eller 900ms heartbeat.
   * @param {Record<string, any>} state
   * @param {number} level
   * @param {boolean} active
   * @param {boolean} [force]
   * @returns {Promise<boolean>}
   */
  async function sendBrakeSmart(state, level, active, force = false) {
    const clamped = Math.max(0, Math.min(4095, Math.round(level)));
    const actBool = Boolean(active);
    const nowMs = Date.now();
    const changed = clamped !== state._lastSentBrakeLevel || actBool !== state._lastSentBrakeActive;
    const heartbeatDue = nowMs - (state._lastSentBrakeMs || 0) >= 900;
    if (!force && !changed && !heartbeatDue) {
      return false;
    }
    await sendBrake(/** @type {any} */ (state), clamped, actBool);
    state._lastSentBrakeLevel = clamped;
    state._lastSentBrakeActive = actBool;
    state._lastSentBrakeMs = Date.now();
    return true;
  }

  return {
    attachStreams,
    connect,
    disconnect,
    sendCommandOnce,
    sendCommand,
    sendBrake,
    sendBrakeSmart,
    isReading: () => keepReading,
  };
}
