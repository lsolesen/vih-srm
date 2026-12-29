import { describe, expect, it } from 'vitest';
import {
  buildSrmCommandFrame,
  evaluateSampleQC,
  isValidSrmReplyPacket,
  u16LE,
  validReplyChecksum,
} from '../../src/domain/srmPacketProtocol.js';

describe('srmPacketProtocol – Binær frame, checksum & QC', () => {
  it('dekoder 16-bit little-endian og validerer 10-byte svarpakker', () => {
    expect(u16LE(0x7c, 0x2e)).toBe(11900);
    const frame = buildSrmCommandFrame(0x23, 0xd0, 0x05, 0x00, 0x00);
    expect(frame.length).toBe(9);
    expect(frame[3]).toBe(0x23);

    const pkt = [0x06, 0x04, 0x20, 0x20, 0x13, 160, 0, 0x7c, 0x2e, 0];
    const sum = (pkt[3] + pkt[4] + pkt[5] + pkt[6] + pkt[7] + pkt[8]) & 0xff;
    pkt[9] = (256 - sum) & 0xff;
    expect(validReplyChecksum(pkt)).toBe(true);
    expect(isValidSrmReplyPacket(pkt)).toBe(true);
  });

  it('evaluerer QC-flag for tomgang, zero-offset drift, link-kvalitet og ERG-afvigelse', () => {
    const okRes = evaluateSampleQC(
      {
        cadence_est: 90,
        raw_0x13_a: 160,
        raw_0x13_b_flywheel: 11900,
        comms_ok: true,
        elapsed_s: '45.00',
        mode: 'ERG',
        target_watts: 160,
        watts: 162,
      },
      { storedZo: 455, liveZo: 458, pollOk: 50, pollFail: 0 }
    );
    expect(okRes.severity).toBe('ok');
    expect(okRes.flags).toEqual([]);

    const badRes = evaluateSampleQC(
      {
        cadence_est: 90,
        raw_0x13_a: 230,
        raw_0x13_b_flywheel: 11900,
        comms_ok: false,
        elapsed_s: '60.00',
        mode: 'ERG',
        target_watts: 160,
        watts: 230,
      },
      { storedZo: 455, liveZo: 475, pollOk: 5, pollFail: 10 }
    );
    expect(badRes.severity).toBe('bad');
    expect(badRes.flags).toContain('ZERO_OFFSET_DRIFT(20Hz)');
    expect(badRes.flags).toContain('PACKET_MISS');
    expect(badRes.flags).toContain('LOW_LINK_QUALITY');
    expect(badRes.flags).toContain('ERG_DEVIATION');
  });
});
