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

function createFitWriter() {
  const buf = [];
  const f32View = new DataView(new ArrayBuffer(4));

  function u8(v) {
    buf.push(v & 0xff);
  }
  function u16(v) {
    buf.push(v & 0xff, (v >> 8) & 0xff);
  }
  function u32(v) {
    const n = v >>> 0;
    buf.push(n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff);
  }
  function f32(v) {
    if (v === null || v === undefined || Number.isNaN(v)) {
      u32(0xffffffff);
      return;
    }
    f32View.setFloat32(0, Number(v), true);
    buf.push(f32View.getUint8(0), f32View.getUint8(1), f32View.getUint8(2), f32View.getUint8(3));
  }
  function fixedAscii(str, len) {
    const s = String(str || '');
    for (let i = 0; i < len; i++) {
      if (i < len - 1 && i < s.length) {
        const code = s.charCodeAt(i);
        buf.push(code < 128 ? code : 0x3f);
      } else {
        buf.push(0x00);
      }
    }
  }
  function defMesg(localNum, globalNum, stdFields, devFields) {
    const hasDev = Boolean(devFields && devFields.length > 0);
    u8((hasDev ? 0x60 : 0x40) | (localNum & 0x0f));
    u8(0x00); // reserved
    u8(0x00); // little-endian
    u16(globalNum);
    u8(stdFields.length);
    for (let i = 0; i < stdFields.length; i++) {
      u8(stdFields[i][0]);
      u8(stdFields[i][1]);
      u8(stdFields[i][2]);
    }
    if (hasDev) {
      u8(devFields.length);
      for (let d = 0; d < devFields.length; d++) {
        u8(devFields[d][0]);
        u8(devFields[d][1]);
        u8(devFields[d][2]);
      }
    }
  }
  return {
    buf: buf,
    u8: u8,
    u16: u16,
    u32: u32,
    f32: f32,
    fixedAscii: fixedAscii,
    defMesg: defMesg,
  };
}

function computeSegmentStats(samples, i0, i1, cumDistArr) {
  const t0 = Number(samples[i0].timestamp_ms) || 0;
  const t1 = Number(samples[i1].timestamp_ms) || t0;
  const durS = Math.max(0.2, (t1 - t0) / 1000);
  const distM = Math.max(0, (cumDistArr[i1] || 0) - (i0 > 0 ? cumDistArr[i0 - 1] || 0 : 0));

  let eW = 0;
  let eCad = 0;
  let dtSum = 0;
  let sumW = 0;
  let sumCad = 0;
  let maxW = 0;
  let maxCad = 0;
  let sumHr = 0;
  let cntHr = 0;
  let maxHr = 0;

  for (let i = i0; i <= i1; i++) {
    const s = samples[i];
    const w = Math.max(0, Number(s.watts) || 0);
    const c = Math.max(0, Number(s.cadence_est) || 0);
    const hr = Number(s.hr_bpm) || 0;
    sumW += w;
    sumCad += c;
    if (w > maxW) maxW = w;
    if (c > maxCad) maxCad = c;
    if (hr >= 30 && hr <= 245) {
      sumHr += hr;
      cntHr++;
      if (hr > maxHr) maxHr = hr;
    }
    if (i > i0) {
      const dt = (Number(s.timestamp_ms) - Number(samples[i - 1].timestamp_ms)) / 1000;
      if (dt > 0 && dt <= 5.0) {
        eW += 0.5 * ((Number(samples[i - 1].watts) || 0) + w) * dt;
        eCad += 0.5 * ((Number(samples[i - 1].cadence_est) || 0) + c) * dt;
        dtSum += dt;
      }
    }
  }

  const cnt = i1 - i0 + 1;
  const avgW = dtSum > 0.05 ? eW / dtSum : sumW / cnt;
  const avgCad = dtSum > 0.05 ? eCad / dtSum : sumCad / cnt;
  const kJ = (dtSum > 0.05 ? eW : avgW * durS) / 1000;

  return {
    startFit: toFitTimestamp(t0),
    endFit: toFitTimestamp(t1),
    durS: durS,
    distM: distM,
    kJ: kJ,
    avgW: Math.round(avgW),
    maxW: Math.round(maxW),
    avgCad: Math.round(avgCad),
    maxCad: Math.round(maxCad),
    avgHr: cntHr > 0 ? Math.round(sumHr / cntHr) : 0,
    maxHr: Math.round(maxHr),
  };
}

// fallow-ignore-next-line complexity
export function encodeFITBytes(testObj) {
  const samples = testObj?.samples || [];
  const n = samples.length;
  const fw = createFitWriter();
  const savedCal = testObj?.calibration || {};
  const cal = {
    labelSlopeHzNm: Number(savedCal.labelSlopeHzNm) || 20.82,
    wattScale: Number(savedCal.wattScale) || 1.0,
    cadenceDivisor: Number(savedCal.cadenceDivisor) || 32,
    storedZeroOffsetHz: Number(savedCal.storedZeroOffsetHz) || 0,
    liveZeroOffsetHz: Number(savedCal.liveZeroOffsetHz) || 0,
  };
  const weight = Number(testObj.athleteWeight || testObj.athleteWeightKg) || 75;

  const startMs = Number(samples[0].timestamp_ms) || Number(testObj.createdAt) || Date.now();
  let endMs = Number(samples[n - 1].timestamp_ms) || startMs + 1000;
  if (endMs <= startMs)
    endMs = startMs + Math.max(1000, Math.round((Number(testObj.durationS) || 1) * 1000));
  const startFit = toFitTimestamp(startMs);
  let endFit = toFitTimestamp(endMs);

  // 1. file_id (Global 0, Local 0)
  fw.defMesg(0, 0, [
    [3, 4, 0x8c], // serial_number (uint32z)
    [4, 4, 0x86], // time_created (uint32)
    [1, 2, 0x84], // manufacturer (uint16: 255 = development)
    [2, 2, 0x84], // product (uint16)
    [0, 1, 0x00], // type (enum: 4 = activity)
  ]);
  fw.u8(0);
  fw.u32(914001);
  fw.u32(startFit);
  fw.u16(255);
  fw.u16(1);
  fw.u8(4);

  // 2. developer_data_id (Global 207, Local 1)
  fw.defMesg(1, 207, [
    [1, 16, 0x0d], // application_id (16-byte array)
    [4, 4, 0x86], // application_version (uint32)
    [3, 1, 0x02], // developer_data_index (uint8 = 0)
  ]);
  fw.u8(1);
  fw.fixedAscii('SRM_ERG_LAB_PWA', 16);
  fw.u32(9140);
  fw.u8(0);

  // 3. field_description (Global 206, Local 2)
  fw.defMesg(2, 206, [
    [3, 24, 0x07], // field_name (string)
    [8, 12, 0x07], // units (string)
    [14, 2, 0x84], // native_mesg_num (uint16)
    [0, 1, 0x02], // developer_data_index (uint8)
    [1, 1, 0x02], // field_definition_number (uint8)
    [2, 1, 0x02], // fit_base_type_id (uint8)
  ]);

  const devDefs = [
    { num: 0, type: 0x88, name: 'elapsed_s', units: 's', mesg: 20 },
    { num: 1, type: 0x84, name: 'target_power', units: 'W', mesg: 20 },
    { num: 2, type: 0x84, name: 'brake_0x23', units: 'raw', mesg: 20 },
    { num: 3, type: 0x84, name: 'flywheel_0x13b', units: 'raw', mesg: 20 },
    { num: 10, type: 0x88, name: 'athlete_weight', units: 'kg', mesg: 18 },
    { num: 11, type: 0x88, name: 'srm_slope', units: 'Hz/Nm', mesg: 18 },
    { num: 12, type: 0x84, name: 'zero_offset_live', units: 'Hz', mesg: 18 },
    { num: 13, type: 0x84, name: 'zero_offset_ref', units: 'Hz', mesg: 18 },
  ];
  for (let d = 0; d < devDefs.length; d++) {
    fw.u8(2);
    fw.fixedAscii(devDefs[d].name, 24);
    fw.fixedAscii(devDefs[d].units, 12);
    fw.u16(devDefs[d].mesg);
    fw.u8(0);
    fw.u8(devDefs[d].num);
    fw.u8(devDefs[d].type);
  }

  // 4. event: timer start (Global 21, Local 3)
  fw.defMesg(3, 21, [
    [253, 4, 0x86], // timestamp
    [0, 1, 0x00], // event (0 = timer)
    [1, 1, 0x00], // event_type (0 = start, 4 = stop_all)
  ]);
  fw.u8(3);
  fw.u32(startFit);
  fw.u8(0);
  fw.u8(0);

  // 5. record (Global 20, Local 4)
  fw.defMesg(
    4,
    20,
    [
      [253, 4, 0x86], // timestamp (s)
      [5, 4, 0x86], // distance (scale 100 -> cm)
      [6, 2, 0x84], // speed (scale 1000 -> mm/s)
      [7, 2, 0x84], // power (W)
      [3, 1, 0x02], // heart_rate (bpm)
      [4, 1, 0x02], // cadence (rpm integer)
      [53, 1, 0x02], // fractional_cadence (scale 128 -> rpm)
    ],
    [
      [0, 4, 0], // elapsed_s (float32)
      [1, 2, 0], // target_power (uint16)
      [2, 2, 0], // brake_0x23 (uint16)
      [3, 2, 0], // flywheel_0x13b (uint16)
    ]
  );

  let distMeters = 0;
  const cumDist = new Array(n);
  let lastFitTs = startFit;

  for (let i = 0; i < n; i++) {
    const s = samples[i];
    const curMs = Number(s.timestamp_ms) || startMs + (Number(s.elapsed_s) || 0) * 1000;
    const prevMs = i > 0 ? Number(samples[i - 1].timestamp_ms) || curMs : curMs;
    const dt = i > 0 ? Math.max(0, Math.min(5, (curMs - prevMs) / 1000)) : 0;

    const w = Math.max(0, Math.min(65534, Math.round(Number(s.watts) || 0)));
    const cadFloat = Math.max(0, Math.min(254.99, Number(s.cadence_est) || 0));
    const cadInt = Math.floor(cadFloat);
    const cadFrac = Math.min(127, Math.max(0, Math.round((cadFloat - cadInt) * 128)));
    const hr = Number(s.hr_bpm) || 0;
    const hrByte = hr >= 30 && hr <= 245 ? Math.round(hr) : 0xff;

    const speedMs = w > 0 ? (w / 0.25) ** (1 / 3) : 0;
    distMeters += speedMs * dt;
    cumDist[i] = distMeters;

    let recFitTs = toFitTimestamp(curMs);
    if (recFitTs < lastFitTs) recFitTs = lastFitTs;
    lastFitTs = recFitTs;

    const elapsedExactS = Math.max(0, (curMs - startMs) / 1000);
    const tWatt =
      s.target_watts !== '' &&
      s.target_watts !== null &&
      s.target_watts !== undefined &&
      Number(s.target_watts) > 0
        ? Math.min(65534, Math.round(Number(s.target_watts)))
        : 0xffff;
    const brkVal = Math.max(0, Math.min(65534, Math.round(Number(s.brake_0x23) || 0)));
    const flyVal = Math.max(0, Math.min(65534, Math.round(Number(s.raw_0x13_b_flywheel) || 0)));

    fw.u8(4);
    fw.u32(recFitTs);
    fw.u32(Math.round(distMeters * 100));
    fw.u16(Math.min(65534, Math.round(speedMs * 1000)));
    fw.u16(w);
    fw.u8(hrByte);
    fw.u8(cadInt);
    fw.u8(cadFrac);
    fw.f32(elapsedExactS);
    fw.u16(tWatt);
    fw.u16(brkVal);
    fw.u16(flyVal);
  }

  if (lastFitTs > endFit) endFit = lastFitTs;

  // 6. event: timer stop_all
  fw.u8(3);
  fw.u32(endFit);
  fw.u8(0);
  fw.u8(4);

  // 7. lap (Global 19, Local 5)
  fw.defMesg(5, 19, [
    [253, 4, 0x86], // timestamp
    [2, 4, 0x86], // start_time
    [7, 4, 0x86], // total_elapsed_time (ms)
    [8, 4, 0x86], // total_timer_time (ms)
    [9, 4, 0x86], // total_distance (cm)
    [254, 2, 0x84], // message_index
    [11, 2, 0x84], // total_calories (kcal ~ kJ)
    [19, 2, 0x84], // avg_power (W)
    [20, 2, 0x84], // max_power (W)
    [15, 1, 0x02], // avg_heart_rate (bpm)
    [16, 1, 0x02], // max_heart_rate (bpm)
    [17, 1, 0x02], // avg_cadence (rpm)
    [18, 1, 0x02], // max_cadence (rpm)
    [25, 1, 0x00], // sport (2 = cycling)
    [0, 1, 0x00], // event (9 = lap)
    [1, 1, 0x00], // event_type (1 = stop)
  ]);

  const lapSegs = buildLapSegments(samples);
  for (let l = 0; l < lapSegs.length; l++) {
    const ls = computeSegmentStats(samples, lapSegs[l][0], lapSegs[l][1], cumDist);
    fw.u8(5);
    fw.u32(ls.endFit);
    fw.u32(ls.startFit);
    fw.u32(Math.max(1, Math.round(ls.durS * 1000)));
    fw.u32(Math.max(1, Math.round(ls.durS * 1000)));
    fw.u32(Math.round(ls.distM * 100));
    fw.u16(l);
    fw.u16(Math.min(65534, Math.max(0, Math.round(ls.kJ))));
    fw.u16(Math.min(65534, ls.avgW));
    fw.u16(Math.min(65534, ls.maxW));
    fw.u8(ls.avgHr > 0 ? ls.avgHr : 0xff);
    fw.u8(ls.maxHr > 0 ? ls.maxHr : 0xff);
    fw.u8(Math.min(254, ls.avgCad));
    fw.u8(Math.min(254, ls.maxCad));
    fw.u8(2);
    fw.u8(9);
    fw.u8(1);
  }

  // 8. session (Global 18, Local 6)
  const totStats = computeSegmentStats(samples, 0, n - 1, cumDist);
  const totalDurS = Math.max(totStats.durS, Number(testObj.durationS) || 0.2);

  fw.defMesg(
    6,
    18,
    [
      [253, 4, 0x86], // timestamp
      [2, 4, 0x86], // start_time
      [7, 4, 0x86], // total_elapsed_time (ms)
      [8, 4, 0x86], // total_timer_time (ms)
      [9, 4, 0x86], // total_distance (cm)
      [254, 2, 0x84], // message_index
      [11, 2, 0x84], // total_calories
      [20, 2, 0x84], // avg_power (W)
      [21, 2, 0x84], // max_power (W)
      [25, 2, 0x84], // first_lap_index
      [26, 2, 0x84], // num_laps
      [5, 1, 0x00], // sport (2 = cycling)
      [6, 1, 0x00], // sub_sport (6 = indoor_cycling)
      [16, 1, 0x02], // avg_heart_rate
      [17, 1, 0x02], // max_heart_rate
      [18, 1, 0x02], // avg_cadence
      [19, 1, 0x02], // max_cadence
      [0, 1, 0x00], // event (8 = session)
      [1, 1, 0x00], // event_type (1 = stop)
    ],
    [
      [10, 4, 0], // athlete_weight (kg)
      [11, 4, 0], // srm_slope (Hz/Nm)
      [12, 2, 0], // zero_offset_live (Hz)
      [13, 2, 0], // zero_offset_ref (Hz)
    ]
  );

  fw.u8(6);
  fw.u32(endFit);
  fw.u32(startFit);
  fw.u32(Math.max(1, Math.round(totalDurS * 1000)));
  fw.u32(Math.max(1, Math.round(totalDurS * 1000)));
  fw.u32(Math.round(distMeters * 100));
  fw.u16(0);
  fw.u16(Math.min(65534, Math.max(0, Math.round(totStats.kJ))));
  fw.u16(Math.min(65534, totStats.avgW));
  fw.u16(Math.min(65534, totStats.maxW));
  fw.u16(0);
  fw.u16(lapSegs.length);
  fw.u8(2);
  fw.u8(6);
  fw.u8(totStats.avgHr > 0 ? totStats.avgHr : 0xff);
  fw.u8(totStats.maxHr > 0 ? totStats.maxHr : 0xff);
  fw.u8(Math.min(254, totStats.avgCad));
  fw.u8(Math.min(254, totStats.maxCad));
  fw.u8(8);
  fw.u8(1);
  fw.f32(weight);
  fw.f32(cal.labelSlopeHzNm);
  fw.u16(cal.liveZeroOffsetHz > 0 ? Math.round(cal.liveZeroOffsetHz) : 0xffff);
  fw.u16(cal.storedZeroOffsetHz > 0 ? Math.round(cal.storedZeroOffsetHz) : 0xffff);

  // 9. activity (Global 34, Local 7)
  const tzOffsetSec = new Date(endMs).getTimezoneOffset() * 60;
  const localEndFit = Math.max(0, endFit - tzOffsetSec) >>> 0;

  fw.defMesg(7, 34, [
    [253, 4, 0x86], // timestamp
    [0, 4, 0x86], // total_timer_time (ms)
    [5, 4, 0x86], // local_timestamp
    [1, 2, 0x84], // num_sessions
    [2, 1, 0x00], // type (0 = manual)
    [3, 1, 0x00], // event (26 = activity)
    [4, 1, 0x00], // event_type (1 = stop)
  ]);
  fw.u8(7);
  fw.u32(endFit);
  fw.u32(Math.max(1, Math.round(totalDurS * 1000)));
  fw.u32(localEndFit);
  fw.u16(1);
  fw.u8(0);
  fw.u8(26);
  fw.u8(1);

  // Assemble 14-byte FIT header + data + 2-byte file CRC
  const dataBytes = fw.buf;
  const dataSize = dataBytes.length;
  const out = new Uint8Array(14 + dataSize + 2);

  out[0] = 14; // Header size
  out[1] = 0x20; // Protocol version 2.0
  out[2] = 0x93; // Profile version 21.95 (2195 LE)
  out[3] = 0x08;
  out[4] = dataSize & 0xff;
  out[5] = (dataSize >>> 8) & 0xff;
  out[6] = (dataSize >>> 16) & 0xff;
  out[7] = (dataSize >>> 24) & 0xff;
  out[8] = 0x2e; // '.FIT'
  out[9] = 0x46;
  out[10] = 0x49;
  out[11] = 0x54;

  const hdrCrc = fitCrc16(out, 0, 12);
  out[12] = hdrCrc & 0xff;
  out[13] = (hdrCrc >>> 8) & 0xff;

  for (let b = 0; b < dataSize; b++) {
    out[14 + b] = dataBytes[b];
  }

  const fileCrc = fitCrc16(out, 0, 14 + dataSize);
  out[14 + dataSize] = fileCrc & 0xff;
  out[14 + dataSize + 1] = (fileCrc >>> 8) & 0xff;

  return out;
}
