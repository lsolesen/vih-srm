import { describe, expect, it } from 'vitest';
import { buildSrmCommandFrame } from '../../src/domain/srmPacketProtocol.js';
import { createSrmSerialTransport } from '../../src/hardware/srmSerialTransport.js';

/**
 * Bygger en gyldig 10-byte SRM-svarpakke med korrekt toerkomplement-checksum.
 * @param {number} cmd
 * @param {number[]} data4
 * @returns {Uint8Array}
 */
function makeValidReply(cmd, data4) {
  const pkt = [0x06, 0x04, 0x20, 0x20, cmd, data4[0], data4[1], data4[2], data4[3], 0];
  const sum = (pkt[3] + pkt[4] + pkt[5] + pkt[6] + pkt[7] + pkt[8]) & 0xff;
  pkt[9] = (256 - sum) & 0xff;
  return new Uint8Array(pkt);
}

/**
 * Opretter parrede mock ReadableStream/WritableStream til deterministisk seriel-test.
 * @param {(written: Uint8Array, pushRx: (bytes: Uint8Array) => void, callCount: number) => void} onWrite
 */
function createMockSerialPair(onWrite) {
  /** @type {ReadableStreamDefaultController<Uint8Array>} */
  let rxCtrl;
  const readable = new ReadableStream({
    start(controller) {
      rxCtrl = controller;
    },
  });
  let calls = 0;
  const writable = new WritableStream({
    write(chunk) {
      calls++;
      onWrite(chunk, (bytes) => rxCtrl.enqueue(bytes), calls);
    },
  });
  return { readable, writable, getCalls: () => calls };
}

describe('srmSerialTransport – Mock Web Serial streams', () => {
  it('synkroniserer korrekt forbi korrupte støj-bytes og dekoder gyldig 10-byte pakke', async () => {
    const valid = makeValidReply(0x13, [160, 0, 0x7c, 0x2e]);
    const noisy = new Uint8Array([0xff, 0x00, 0xaa, ...valid]);

    const { readable, writable } = createMockSerialPair((_chunk, pushRx) => {
      pushRx(noisy);
    });

    const transport = createSrmSerialTransport();
    transport.attachStreams(readable, writable);

    const state = { qc: { pollOk: 0, pollFail: 0 } };
    const pkt = await transport.sendCommand(
      state,
      buildSrmCommandFrame(0x13, 0, 0, 0, 1),
      150,
      true
    );
    await transport.disconnect();

    expect(pkt).not.toBeNull();
    expect(pkt?.[4]).toBe(0x13);
    expect(pkt?.[5]).toBe(160);
    expect(state.qc.pollOk).toBe(1);
    expect(state.qc.pollFail).toBe(0);
  });

  it('prøver automatisk igen ved 0x15 NAK og lykkes på 2. forsøg', async () => {
    const valid = makeValidReply(0x14, [0x40, 0x0b, 0, 0]);
    const { readable, writable, getCalls } = createMockSerialPair((_chunk, pushRx, call) => {
      if (call === 1) pushRx(new Uint8Array([0x15]));
      else pushRx(valid);
    });

    const transport = createSrmSerialTransport();
    transport.attachStreams(readable, writable);

    const state = { qc: { pollOk: 0, pollFail: 0 } };
    const pkt = await transport.sendCommand(
      state,
      buildSrmCommandFrame(0x14, 0, 0, 0, 0),
      150,
      true
    );
    await transport.disconnect();

    expect(getCalls()).toBe(2);
    expect(pkt?.[4]).toBe(0x14);
    expect(state.qc.pollOk).toBe(1);
  });

  it('throttler identiske bremsekommandoer i sendBrakeSmart', async () => {
    const valid = makeValidReply(0x23, [0, 0, 0, 0]);
    const { readable, writable, getCalls } = createMockSerialPair((_chunk, pushRx) => {
      pushRx(valid);
    });

    const transport = createSrmSerialTransport();
    transport.attachStreams(readable, writable);

    const state = { qc: { pollOk: 0, pollFail: 0 } };
    const sent1 = await transport.sendBrakeSmart(state, 1550, true, false);
    const sent2 = await transport.sendBrakeSmart(state, 1550, true, false);
    await transport.disconnect();

    expect(sent1).toBe(true);
    expect(sent2).toBe(false);
    expect(getCalls()).toBe(3); // 0x23 + 0x24 + 0x25 sendt præcis én gang
  });
});
