/**
 * @file Ren binær SRM-pakkekodning, checksum-validering og QC-evaluering.
 * ARKITEKTUR-GRÆNSE (src/domain/): 100% fri for DOM/window og Firebase.
 */

/** @typedef {import('../types.js').QcSeverity} QcSeverity */

/**
 * Læser et 16-bit unsigned little-endian heltal fra to bytes.
 * @param {number} lo
 * @param {number} hi
 * @returns {number}
 */
export function u16LE(lo, hi) {
  return (lo & 0xff) | ((hi & 0xff) << 8);
}

/**
 * Bygger en 9-byte binær SRM-kommandoframe inkl. toerkomplement-checksum.
 * @param {number} cmd - SRM kommando-byte (f.eks. 0x13, 0x14, 0x23).
 * @param {number} [d0]
 * @param {number} [d1]
 * @param {number} [d2]
 * @param {number} [d3]
 * @returns {Uint8Array}
 */
export function buildSrmCommandFrame(cmd, d0 = 0, d1 = 0, d2 = 0, d3 = 0) {
  const b0 = d0 & 0xff;
  const b1 = d1 & 0xff;
  const b2 = d2 & 0xff;
  const b3 = d3 & 0xff;
  const sum = (0x20 + (cmd & 0xff) + b0 + b1 + b2 + b3) & 0xff;
  const cs = (256 - sum) & 0xff;
  return new Uint8Array([0x04, 0x30, 0x20, cmd & 0xff, b0, b1, b2, b3, cs]);
}

/**
 * Validerer checksum-byten (byte 9) på en 10-byte SRM-svarpakke.
 * @param {ArrayLike<number>} pkt
 * @returns {boolean}
 */
export function validReplyChecksum(pkt) {
  if (!pkt || pkt.length < 10) return false;
  const sum = (pkt[3] + pkt[4] + pkt[5] + pkt[6] + pkt[7] + pkt[8]) & 0xff;
  return ((256 - sum) & 0xff) === pkt[9];
}

/**
 * Validerer både 4-byte header (0x06 0x04 0x20 0x20) og checksum på en 10-byte SRM-svarpakke.
 * @param {ArrayLike<number>} pkt
 * @returns {boolean}
 */
export function isValidSrmReplyPacket(pkt) {
  if (!pkt || pkt.length < 10) return false;
  if (pkt[0] !== 0x06 || pkt[1] !== 0x04 || pkt[2] !== 0x20 || pkt[3] !== 0x20) return false;
  return validReplyChecksum(pkt);
}

/**
 * Evaluerer datakvalitet (QC) for et enkelt sample ud fra kalibrering, link-kvalitet og ERG-afvigelse.
 * @param {Object} sample
 * @param {number} sample.cadence_est
 * @param {number} sample.raw_0x13_a
 * @param {number} sample.raw_0x13_b_flywheel
 * @param {boolean} [sample.comms_ok]
 * @param {string | number} [sample.elapsed_s]
 * @param {string | number} [sample.step_elapsed_s]
 * @param {string} [sample.mode]
 * @param {number | string} [sample.target_watts]
 * @param {number} [sample.watts]
 * @param {Object} stats
 * @param {number} stats.storedZo
 * @param {number} stats.liveZo
 * @param {number} stats.pollOk
 * @param {number} stats.pollFail
 * @returns {{ severity: QcSeverity, flags: string[], okRatio: number }}
 */
export function evaluateSampleQC(sample, stats) {
  /** @type {string[]} */
  const flags = [];
  /** @type {QcSeverity} */
  let severity = 'ok';

  const isIdle = sample.cadence_est < 1 && sample.raw_0x13_b_flywheel === 0;
  if (isIdle && sample.raw_0x13_a > 5) {
    flags.push('IDLE_NONZERO');
    severity = 'warn';
  }

  if (stats.storedZo > 0 && stats.liveZo > 0 && Math.abs(stats.liveZo - stats.storedZo) >= 12) {
    flags.push(`ZERO_OFFSET_DRIFT(${stats.liveZo - stats.storedZo}Hz)`);
    if (severity === 'ok') severity = 'warn';
  }

  const totalPolls = stats.pollOk + stats.pollFail;
  const okRatio = totalPolls > 0 ? stats.pollOk / totalPolls : 1;
  if (sample.comms_ok === false) {
    flags.push('PACKET_MISS');
    if (severity === 'ok') severity = 'warn';
  }
  if (totalPolls >= 10 && okRatio < 0.75) {
    flags.push('LOW_LINK_QUALITY');
    severity = 'bad';
  }

  const recElapsedS = Number(sample.elapsed_s) || 0;
  const stepElapsedNum =
    sample.step_elapsed_s !== '' &&
    sample.step_elapsed_s !== undefined &&
    sample.step_elapsed_s !== null
      ? Number(sample.step_elapsed_s)
      : 999;
  const inStartupOrStepGrace =
    (recElapsedS >= 0 && recElapsedS < 20) || (stepElapsedNum >= 0 && stepElapsedNum < 12);
  const targetW = Number(sample.target_watts) || 0;

  if (sample.mode === 'ERG' && !inStartupOrStepGrace && sample.cadence_est >= 58 && targetW > 0) {
    const diff = Math.abs((Number(sample.watts) || 0) - targetW);
    if (diff > Math.max(35, targetW * 0.25)) {
      flags.push('ERG_DEVIATION');
      if (severity === 'ok') severity = 'warn';
    }
  }

  return { severity, flags, okRatio };
}
