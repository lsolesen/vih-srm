/**
 * @file Ren binær FIT Protocol 2.0 CRC/hjælpe-kodning samt CSV-serialisering.
 * ARKITEKTUR-GRÆNSE (src/domain/): Ingen DOM, Blob eller URL.createObjectURL her.
 */

/** @typedef {import('../types.js').ErgometerSample} ErgometerSample */

const FIT_EPOCH_MS = 631065600000; // 1989-12-31T00:00:00Z

const FIT_CRC_TABLE = [
  0x0000, 0xcc01, 0xd801, 0x1400, 0xf001, 0x3c00, 0x2800, 0xe401, 0xa001, 0x6c00, 0x7800, 0xb401,
  0x5000, 0x9c01, 0x8801, 0x4400,
];

/**
 * Beregner Garmin FIT CRC-16 checksum over et byte-interval.
 * @param {Uint8Array | number[]} bytes
 * @param {number} start
 * @param {number} end
 * @returns {number} 16-bit CRC.
 */
export function fitCrc16(bytes, start, end) {
  let crc = 0;
  for (let i = start; i < end; i++) {
    const b = bytes[i] & 0xff;
    let tmp = FIT_CRC_TABLE[crc & 0x0f];
    crc = ((crc >> 4) & 0x0fff) ^ tmp ^ FIT_CRC_TABLE[b & 0x0f];
    tmp = FIT_CRC_TABLE[crc & 0x0f];
    crc = ((crc >> 4) & 0x0fff) ^ tmp ^ FIT_CRC_TABLE[(b >> 4) & 0x0f];
  }
  return crc & 0xffff;
}

/**
 * Konverterer Unix ms til Garmin FIT-sekunder siden 1989-12-31.
 * @param {number} ms
 * @returns {number}
 */
export function toFitTimestamp(ms) {
  return Math.max(0, Math.floor((Number(ms) - FIT_EPOCH_MS) / 1000)) >>> 0;
}

/**
 * Opdeler en sample-liste i [startIdx, endIdx] lap-intervaller ud fra `stage` eller `marker`.
 * @param {Pick<ErgometerSample, 'stage' | 'marker'>[]} samples
 * @returns {Array<[number, number]>}
 */
export function buildLapSegments(samples) {
  const n = samples.length;
  if (n === 0) return [];
  const hasStages = samples.some(
    (s) => s.stage !== undefined && s.stage !== null && s.stage !== ''
  );

  /** @type {Array<[number, number]>} */
  const segments = [];
  let segStart = 0;
  for (let k = 1; k < n; k++) {
    const split = hasStages
      ? String(samples[k].stage || '') !== String(samples[k - 1].stage || '')
      : Boolean(samples[k].marker);
    if (split && k > segStart) {
      segments.push([segStart, k - 1]);
      segStart = k;
    }
  }
  segments.push([segStart, n - 1]);
  return segments;
}

/**
 * Serialiserer rå SRM-samples til CSV-tekst.
 * @param {ErgometerSample[]} samples
 * @returns {string}
 */
export function serializeSamplesToCSV(samples) {
  const headers = [
    'timestamp_ms',
    'elapsed_s',
    'step_elapsed_s',
    'mode',
    'target_watts',
    'target_cadence',
    'watts',
    'watts_rolling',
    'w_per_kg',
    'cadence_est',
    'hr_bpm',
    'raw_0x13_a',
    'raw_0x13_b_flywheel',
    'raw_0x14_a',
    'brake_0x23',
    'comms_ok',
    'qc_severity',
    'qc_flags',
    'stage',
    'marker',
  ];
  const rows = samples.map((s) =>
    headers
      .map((h) => {
        const val = s[/** @type {keyof ErgometerSample} */ (h)];
        return val === undefined || val === null ? '' : String(val).replace(/,/g, ';');
      })
      .join(',')
  );
  return `${headers.join(',')}\n${rows.join('\n')}`;
}
