(function () {
  window.SRM = window.SRM || {};
  var el = window.SRM.utils.el;
  var escapeHtml = window.SRM.utils.escapeHtml;
  var showError = window.SRM.utils.showError;

  var FIT_EPOCH_MS = 631065600000; // 1989-12-31T00:00:00Z
  var FIT_CRC_TABLE = [
    0x0000, 0xCC01, 0xD801, 0x1400, 0xF001, 0x3C00, 0x2800, 0xE401,
    0xA001, 0x6C00, 0x7800, 0xB401, 0x5000, 0x9C01, 0x8801, 0x4400
  ];

  function triggerBlobDownload(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  function getCalibrationSnapshot(testObj) {
    var savedCal = (testObj && testObj.calibration) || {};
    return {
      labelSlopeHzNm: Number(savedCal.labelSlopeHzNm) || (el('labelSlope') ? Number(el('labelSlope').value) : 20.82) || 20.82,
      wattScale: Number(savedCal.wattScale) || (el('wattScale') ? Number(el('wattScale').value) : 1.0) || 1.0,
      cadenceDivisor: Number(savedCal.cadenceDivisor) || (el('cadDiv') ? Number(el('cadDiv').value) : 32) || 32,
      storedZeroOffsetHz: Number(savedCal.storedZeroOffsetHz) || 0,
      liveZeroOffsetHz: Number(savedCal.liveZeroOffsetHz) || 0
    };
  }

  function downloadCSV(filename, samples) {
    if (window.SRM && window.SRM.harness && window.SRM.harness.domain && window.SRM.harness.domain.serializeSamplesToCSV) {
      var csvFast = window.SRM.harness.domain.serializeSamplesToCSV(samples);
      triggerBlobDownload(new Blob([csvFast], { type: 'text/csv;charset=utf-8;' }), filename);
      return;
    }
    var headers = [
      'timestamp_ms','elapsed_s','step_elapsed_s','mode','target_watts', 'target_cadence',
      'watts','watts_rolling','w_per_kg','cadence_est','hr_bpm',
      'raw_0x13_a','raw_0x13_b_flywheel','raw_0x14_a','brake_0x23',
      'comms_ok','qc_severity','qc_flags','stage','marker'
    ];
    var rows = [];
    for (var i = 0; i < samples.length; i++) {
      var s = samples[i];
      var cols = [];
      for (var h = 0; h < headers.length; h++) {
        var val = s[headers[h]];
        cols.push(val === undefined || val === null ? '' : String(val).replace(/,/g, ';'));
      }
      rows.push(cols.join(','));
    }
    var csv = headers.join(',') + '\n' + rows.join('\n');
    triggerBlobDownload(new Blob([csv], { type: 'text/csv;charset=utf-8;' }), filename);
  }

  function downloadTestJSON(filename, testObj) {
    if (!testObj || !testObj.samples || !testObj.samples.length) return;
    var weight = Number(testObj.athleteWeight) || (el('athleteWeight') ? Number(el('athleteWeight').value) : 75) || 75;
    var ftp = Number(testObj.ftpWatts) || (el('ftpInput') ? Number(el('ftpInput').value) : 250) || 250;
    var summary = testObj.summary || window.SRM.metrics.computeProtocolSummary(
      testObj.samples,
      { testType: testObj.testType, athleteWeight: weight }
    );

    var payload = {
      schema: 'srm-ergometer-lab-test/v1',
      app: 'SRM Ergometer Lab PWA',
      version: '9.26.1',
      exportedAt: new Date().toISOString(),
      calibration: getCalibrationSnapshot(testObj),
      test: {
        id: testObj.id || null,
        name: testObj.name || 'SRM Test',
        testType: testObj.testType || 'GENERAL',
        createdAt: testObj.createdAt || testObj.samples[0].timestamp_ms,
        createdAtIso: new Date(testObj.createdAt || testObj.samples[0].timestamp_ms).toISOString(),
        athleteWeight: weight,
        athleteWeightKg: weight,
        ftpWatts: ftp,
        durationS: testObj.durationS || Number(testObj.samples[testObj.samples.length - 1].elapsed_s) || 0,
        sampleCount: testObj.samples.length,
        avgWatts: testObj.avgWatts !== undefined ? testObj.avgWatts : Math.round(summary.meanWatts || 0),
        peakWatts: testObj.peakWatts !== undefined ? testObj.peakWatts : Math.round(summary.peakWatts || 0),
        qcStatus: testObj.qcStatus || 'OK',
        qcWarnings: testObj.qcWarnings || 0,
        qcFlags: testObj.qcFlags || [],
        markers: testObj.markers || [],
        summary: summary,
        samples: testObj.samples
      }
    };

    var blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8;' });
    triggerBlobDownload(blob, filename);
  }

  function fitCrc16(bytes, start, end) {
    var crc = 0;
    for (var i = start; i < end; i++) {
      var b = bytes[i] & 0xFF;
      var tmp = FIT_CRC_TABLE[crc & 0x0F];
      crc = ((crc >> 4) & 0x0FFF) ^ tmp ^ FIT_CRC_TABLE[b & 0x0F];
      tmp = FIT_CRC_TABLE[crc & 0x0F];
      crc = ((crc >> 4) & 0x0FFF) ^ tmp ^ FIT_CRC_TABLE[(b >> 4) & 0x0F];
    }
    return crc & 0xFFFF;
  }

  function createFitWriter() {
    var buf = [];
    var f32View = new DataView(new ArrayBuffer(4));

    function u8(v) { buf.push(v & 0xFF); }
    function u16(v) { buf.push(v & 0xFF, (v >> 8) & 0xFF); }
    function u32(v) {
      var n = v >>> 0;
      buf.push(n & 0xFF, (n >>> 8) & 0xFF, (n >>> 16) & 0xFF, (n >>> 24) & 0xFF);
    }
    function f32(v) {
      if (v === null || v === undefined || isNaN(v)) {
        u32(0xFFFFFFFF);
        return;
      }
      f32View.setFloat32(0, Number(v), true);
      buf.push(f32View.getUint8(0), f32View.getUint8(1), f32View.getUint8(2), f32View.getUint8(3));
    }
    function fixedAscii(str, len) {
      var s = String(str || '');
      for (var i = 0; i < len; i++) {
        if (i < len - 1 && i < s.length) {
          var code = s.charCodeAt(i);
          buf.push(code < 128 ? code : 0x3F);
        } else {
          buf.push(0x00);
        }
      }
    }
    function defMesg(localNum, globalNum, stdFields, devFields) {
      var hasDev = Boolean(devFields && devFields.length > 0);
      u8((hasDev ? 0x60 : 0x40) | (localNum & 0x0F));
      u8(0x00); // reserved
      u8(0x00); // little-endian
      u16(globalNum);
      u8(stdFields.length);
      for (var i = 0; i < stdFields.length; i++) {
        u8(stdFields[i][0]);
        u8(stdFields[i][1]);
        u8(stdFields[i][2]);
      }
      if (hasDev) {
        u8(devFields.length);
        for (var d = 0; d < devFields.length; d++) {
          u8(devFields[d][0]);
          u8(devFields[d][1]);
          u8(devFields[d][2]);
        }
      }
    }
    return { buf: buf, u8: u8, u16: u16, u32: u32, f32: f32, fixedAscii: fixedAscii, defMesg: defMesg };
  }

  function toFitTimestamp(ms) {
    return Math.max(0, Math.floor((Number(ms) - FIT_EPOCH_MS) / 1000)) >>> 0;
  }

  function buildLapSegments(samples) {
    var n = samples.length;
    if (n === 0) return [];
    var hasStages = false;
    for (var i = 0; i < n; i++) {
      if (samples[i].stage !== undefined && samples[i].stage !== null && samples[i].stage !== '') {
        hasStages = true;
        break;
      }
    }

    var segments = [];
    var segStart = 0;
    for (var k = 1; k < n; k++) {
      var split = false;
      if (hasStages) {
        if (String(samples[k].stage || '') !== String(samples[k - 1].stage || '')) split = true;
      } else if (samples[k].marker) {
        split = true;
      }
      if (split && k > segStart) {
        segments.push([segStart, k - 1]);
        segStart = k;
      }
    }
    segments.push([segStart, n - 1]);
    return segments;
  }

  function computeSegmentStats(samples, i0, i1, cumDistArr) {
    var t0 = Number(samples[i0].timestamp_ms) || 0;
    var t1 = Number(samples[i1].timestamp_ms) || t0;
    var durS = Math.max(0.2, (t1 - t0) / 1000);
    var distM = Math.max(0, (cumDistArr[i1] || 0) - (i0 > 0 ? (cumDistArr[i0 - 1] || 0) : 0));

    var eW = 0, eCad = 0, dtSum = 0;
    var sumW = 0, sumCad = 0, maxW = 0, maxCad = 0;
    var sumHr = 0, cntHr = 0, maxHr = 0;

    for (var i = i0; i <= i1; i++) {
      var s = samples[i];
      var w = Math.max(0, Number(s.watts) || 0);
      var c = Math.max(0, Number(s.cadence_est) || 0);
      var hr = Number(s.hr_bpm) || 0;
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
        var dt = (Number(s.timestamp_ms) - Number(samples[i - 1].timestamp_ms)) / 1000;
        if (dt > 0 && dt <= 5.0) {
          eW += 0.5 * ((Number(samples[i - 1].watts) || 0) + w) * dt;
          eCad += 0.5 * ((Number(samples[i - 1].cadence_est) || 0) + c) * dt;
          dtSum += dt;
        }
      }
    }

    var cnt = i1 - i0 + 1;
    var avgW = dtSum > 0.05 ? (eW / dtSum) : (sumW / cnt);
    var avgCad = dtSum > 0.05 ? (eCad / dtSum) : (sumCad / cnt);
    var kJ = (dtSum > 0.05 ? eW : (avgW * durS)) / 1000;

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
      maxHr: Math.round(maxHr)
    };
  }

  function encodeFITBytes(testObj) {
    var samples = (testObj && testObj.samples) || [];
    var n = samples.length;
    var fw = createFitWriter();
    var cal = getCalibrationSnapshot(testObj);
    var weight = Number(testObj.athleteWeight) || (el('athleteWeight') ? Number(el('athleteWeight').value) : 75) || 75;

    var startMs = Number(samples[0].timestamp_ms) || Number(testObj.createdAt) || Date.now();
    var endMs = Number(samples[n - 1].timestamp_ms) || (startMs + 1000);
    if (endMs <= startMs) endMs = startMs + Math.max(1000, Math.round((Number(testObj.durationS) || 1) * 1000));
    var startFit = toFitTimestamp(startMs);
    var endFit = toFitTimestamp(endMs);

    // 1. file_id (Global 0, Local 0)
    fw.defMesg(0, 0, [
      [3, 4, 0x8C], // serial_number (uint32z)
      [4, 4, 0x86], // time_created (uint32)
      [1, 2, 0x84], // manufacturer (uint16: 255 = development)
      [2, 2, 0x84], // product (uint16)
      [0, 1, 0x00]  // type (enum: 4 = activity)
    ]);
    fw.u8(0);
    fw.u32(914001);
    fw.u32(startFit);
    fw.u16(255);
    fw.u16(1);
    fw.u8(4);

    // 2. developer_data_id (Global 207, Local 1)
    fw.defMesg(1, 207, [
      [1, 16, 0x0D], // application_id (16-byte array)
      [4, 4, 0x86],  // application_version (uint32)
      [3, 1, 0x02]   // developer_data_index (uint8 = 0)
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
      [0, 1, 0x02],  // developer_data_index (uint8)
      [1, 1, 0x02],  // field_definition_number (uint8)
      [2, 1, 0x02]   // fit_base_type_id (uint8)
    ]);

    var devDefs = [
      { num: 0, type: 0x88, name: 'elapsed_s', units: 's', mesg: 20 },
      { num: 1, type: 0x84, name: 'target_power', units: 'W', mesg: 20 },
      { num: 2, type: 0x84, name: 'brake_0x23', units: 'raw', mesg: 20 },
      { num: 3, type: 0x84, name: 'flywheel_0x13b', units: 'raw', mesg: 20 },
      { num: 10, type: 0x88, name: 'athlete_weight', units: 'kg', mesg: 18 },
      { num: 11, type: 0x88, name: 'srm_slope', units: 'Hz/Nm', mesg: 18 },
      { num: 12, type: 0x84, name: 'zero_offset_live', units: 'Hz', mesg: 18 },
      { num: 13, type: 0x84, name: 'zero_offset_ref', units: 'Hz', mesg: 18 }
    ];
    for (var d = 0; d < devDefs.length; d++) {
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
      [0, 1, 0x00],   // event (0 = timer)
      [1, 1, 0x00]    // event_type (0 = start, 4 = stop_all)
    ]);
    fw.u8(3);
    fw.u32(startFit);
    fw.u8(0);
    fw.u8(0);

    // 5. record (Global 20, Local 4)
    fw.defMesg(4, 20, [
      [253, 4, 0x86], // timestamp (s)
      [5, 4, 0x86],   // distance (scale 100 -> cm)
      [6, 2, 0x84],   // speed (scale 1000 -> mm/s)
      [7, 2, 0x84],   // power (W)
      [3, 1, 0x02],   // heart_rate (bpm)
      [4, 1, 0x02],   // cadence (rpm integer)
      [53, 1, 0x02]   // fractional_cadence (scale 128 -> rpm)
    ], [
      [0, 4, 0],      // elapsed_s (float32)
      [1, 2, 0],      // target_power (uint16)
      [2, 2, 0],      // brake_0x23 (uint16)
      [3, 2, 0]       // flywheel_0x13b (uint16)
    ]);

    var distMeters = 0;
    var cumDist = new Array(n);
    var lastFitTs = startFit;

    for (var i = 0; i < n; i++) {
      var s = samples[i];
      var curMs = Number(s.timestamp_ms) || (startMs + (Number(s.elapsed_s) || 0) * 1000);
      var prevMs = i > 0 ? (Number(samples[i - 1].timestamp_ms) || curMs) : curMs;
      var dt = i > 0 ? Math.max(0, Math.min(5, (curMs - prevMs) / 1000)) : 0;

      var w = Math.max(0, Math.min(65534, Math.round(Number(s.watts) || 0)));
      var cadFloat = Math.max(0, Math.min(254.99, Number(s.cadence_est) || 0));
      var cadInt = Math.floor(cadFloat);
      var cadFrac = Math.min(127, Math.max(0, Math.round((cadFloat - cadInt) * 128)));
      var hr = Number(s.hr_bpm) || 0;
      var hrByte = (hr >= 30 && hr <= 245) ? Math.round(hr) : 0xFF;

      var speedMs = w > 0 ? Math.pow(w / 0.25, 1 / 3) : 0;
      distMeters += speedMs * dt;
      cumDist[i] = distMeters;

      var recFitTs = toFitTimestamp(curMs);
      if (recFitTs < lastFitTs) recFitTs = lastFitTs;
      lastFitTs = recFitTs;

      var elapsedExactS = Math.max(0, (curMs - startMs) / 1000);
      var tWatt = (s.target_watts !== '' && s.target_watts !== null && s.target_watts !== undefined && Number(s.target_watts) > 0)
        ? Math.min(65534, Math.round(Number(s.target_watts)))
        : 0xFFFF;
      var brkVal = Math.max(0, Math.min(65534, Math.round(Number(s.brake_0x23) || 0)));
      var flyVal = Math.max(0, Math.min(65534, Math.round(Number(s.raw_0x13_b_flywheel) || 0)));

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
      [2, 4, 0x86],   // start_time
      [7, 4, 0x86],   // total_elapsed_time (ms)
      [8, 4, 0x86],   // total_timer_time (ms)
      [9, 4, 0x86],   // total_distance (cm)
      [254, 2, 0x84], // message_index
      [11, 2, 0x84],  // total_calories (kcal ~ kJ)
      [19, 2, 0x84],  // avg_power (W)
      [20, 2, 0x84],  // max_power (W)
      [15, 1, 0x02],  // avg_heart_rate (bpm)
      [16, 1, 0x02],  // max_heart_rate (bpm)
      [17, 1, 0x02],  // avg_cadence (rpm)
      [18, 1, 0x02],  // max_cadence (rpm)
      [25, 1, 0x00],  // sport (2 = cycling)
      [0, 1, 0x00],   // event (9 = lap)
      [1, 1, 0x00]    // event_type (1 = stop)
    ]);

    var lapSegs = buildLapSegments(samples);
    for (var l = 0; l < lapSegs.length; l++) {
      var ls = computeSegmentStats(samples, lapSegs[l][0], lapSegs[l][1], cumDist);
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
      fw.u8(ls.avgHr > 0 ? ls.avgHr : 0xFF);
      fw.u8(ls.maxHr > 0 ? ls.maxHr : 0xFF);
      fw.u8(Math.min(254, ls.avgCad));
      fw.u8(Math.min(254, ls.maxCad));
      fw.u8(2);
      fw.u8(9);
      fw.u8(1);
    }

    // 8. session (Global 18, Local 6)
    var totStats = computeSegmentStats(samples, 0, n - 1, cumDist);
    var totalDurS = Math.max(totStats.durS, Number(testObj.durationS) || 0.2);

    fw.defMesg(6, 18, [
      [253, 4, 0x86], // timestamp
      [2, 4, 0x86],   // start_time
      [7, 4, 0x86],   // total_elapsed_time (ms)
      [8, 4, 0x86],   // total_timer_time (ms)
      [9, 4, 0x86],   // total_distance (cm)
      [254, 2, 0x84], // message_index
      [11, 2, 0x84],  // total_calories
      [20, 2, 0x84],  // avg_power (W)
      [21, 2, 0x84],  // max_power (W)
      [25, 2, 0x84],  // first_lap_index
      [26, 2, 0x84],  // num_laps
      [5, 1, 0x00],   // sport (2 = cycling)
      [6, 1, 0x00],   // sub_sport (6 = indoor_cycling)
      [16, 1, 0x02],  // avg_heart_rate
      [17, 1, 0x02],  // max_heart_rate
      [18, 1, 0x02],  // avg_cadence
      [19, 1, 0x02],  // max_cadence
      [0, 1, 0x00],   // event (8 = session)
      [1, 1, 0x00]    // event_type (1 = stop)
    ], [
      [10, 4, 0],     // athlete_weight (kg)
      [11, 4, 0],     // srm_slope (Hz/Nm)
      [12, 2, 0],     // zero_offset_live (Hz)
      [13, 2, 0]      // zero_offset_ref (Hz)
    ]);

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
    fw.u8(totStats.avgHr > 0 ? totStats.avgHr : 0xFF);
    fw.u8(totStats.maxHr > 0 ? totStats.maxHr : 0xFF);
    fw.u8(Math.min(254, totStats.avgCad));
    fw.u8(Math.min(254, totStats.maxCad));
    fw.u8(8);
    fw.u8(1);
    fw.f32(weight);
    fw.f32(cal.labelSlopeHzNm);
    fw.u16(cal.liveZeroOffsetHz > 0 ? Math.round(cal.liveZeroOffsetHz) : 0xFFFF);
    fw.u16(cal.storedZeroOffsetHz > 0 ? Math.round(cal.storedZeroOffsetHz) : 0xFFFF);

    // 9. activity (Global 34, Local 7)
    var tzOffsetSec = new Date(endMs).getTimezoneOffset() * 60;
    var localEndFit = Math.max(0, endFit - tzOffsetSec) >>> 0;

    fw.defMesg(7, 34, [
      [253, 4, 0x86], // timestamp
      [0, 4, 0x86],   // total_timer_time (ms)
      [5, 4, 0x86],   // local_timestamp
      [1, 2, 0x84],   // num_sessions
      [2, 1, 0x00],   // type (0 = manual)
      [3, 1, 0x00],   // event (26 = activity)
      [4, 1, 0x00]    // event_type (1 = stop)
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
    var dataBytes = fw.buf;
    var dataSize = dataBytes.length;
    var out = new Uint8Array(14 + dataSize + 2);

    out[0] = 14;   // Header size
    out[1] = 0x20; // Protocol version 2.0
    out[2] = 0x93; // Profile version 21.95 (2195 LE)
    out[3] = 0x08;
    out[4] = dataSize & 0xFF;
    out[5] = (dataSize >>> 8) & 0xFF;
    out[6] = (dataSize >>> 16) & 0xFF;
    out[7] = (dataSize >>> 24) & 0xFF;
    out[8] = 0x2E; // '.FIT'
    out[9] = 0x46;
    out[10] = 0x49;
    out[11] = 0x54;

    var hdrCrc = fitCrc16(out, 0, 12);
    out[12] = hdrCrc & 0xFF;
    out[13] = (hdrCrc >>> 8) & 0xFF;

    for (var b = 0; b < dataSize; b++) {
      out[14 + b] = dataBytes[b];
    }

    var fileCrc = fitCrc16(out, 0, 14 + dataSize);
    out[14 + dataSize] = fileCrc & 0xFF;
    out[14 + dataSize + 1] = (fileCrc >>> 8) & 0xFF;

    return out;
  }

  function downloadFIT(filename, testObj) {
    var samples = (testObj && testObj.samples) || [];
    if (!samples.length) return;
    var fitBytes = encodeFITBytes(testObj);
    triggerBlobDownload(new Blob([fitBytes], { type: 'application/octet-stream' }), filename);
  }

  function printTestReport(test) {
    if (!test) return;
    var s = test.summary || window.SRM.metrics.computeProtocolSummary(
      test.samples || [],
      { testType: test.testType, athleteWeight: test.athleteWeight || 75 }
    );
    var cards = window.SRM.metrics.renderSummaryCardsHtml(s).replace(/res-item/g, 'p-box');
    var wingateImgHtml = '';
    if ((test.testType === 'WINGATE_30' || test.testType === 'PEAK_6S') && window.SRM.charts && window.SRM.charts.drawWingateAnalysisChart) {
      try {
        var offC = document.createElement('canvas');
        offC.width = 1100;
        offC.height = 280;
        var okChart = window.SRM.charts.drawWingateAnalysisChart(offC, Object.assign({}, test, { summary: s }), true);
        if (okChart) {
          wingateImgHtml = '<div style="margin:0.8rem 0;"><h3 style="margin:0 0 0.35rem; font-size:0.95rem;">' +
            (test.testType === 'WINGATE_30' ? 'Wingate 30s Effekt- &amp; Udmattelsesprofil' : '6s Peak Sprint-profil') +
            '</h3><img src="' + offC.toDataURL('image/png') + '" style="width:100%; border:1px solid #cbd5e1; border-radius:6px;" /></div>';
        }
      } catch (e) {}
    }

    var stagesHtml = window.SRM.metrics.renderStagesTableHtml(s.stages, s);
    if (!stagesHtml && s.stages && s.stages.length > 0) {
      stagesHtml = '<h3>Trin- &amp; Blok-oversigt</h3><table><thead><tr><th>Trin / Blok</th><th>Mål / Bremse</th><th>Tidsvægtet Gns (W)</th><th>Stabil slutfase (W)</th><th>Kadence (RPM)</th><th>Puls (BPM)</th></tr></thead><tbody>';
      for (var i = 0; i < s.stages.length; i++) {
        var st = s.stages[i];
        var tLbl = st.targetLabel || (st.targetW ? (st.targetW + ' W') : '--');
        var stSteady = st.steadyW !== undefined ? (st.steadyW + ' W') : '--';
        stagesHtml += '<tr><td>Trin ' + escapeHtml(String(st.stage)) + '</td><td>' + escapeHtml(tLbl) + '</td><td>' + st.avgW + ' W</td><td>' + stSteady + '</td><td>' + st.avgCad + ' RPM</td><td>' + (st.avgHr || '--') + '</td></tr>';
      }
      stagesHtml += '</tbody></table>';
    }

    el('printArea').innerHTML =
      '<h1>SRM Ergometer – Laboratorierapport</h1>' +
      '<p><strong>Test:</strong> ' + escapeHtml(test.name) + ' &bull; <strong>Dato:</strong> ' + escapeHtml(new Date(test.createdAt).toLocaleString('da-DK')) +
      ' &bull; <strong>Vægt:</strong> ' + (test.athleteWeight || 75) + ' kg &bull; <strong>Varighed:</strong> ' + test.durationS + ' sek &bull; <strong>QC:</strong> ' + test.qcStatus + '</p>' +
      '<div class="p-grid">' + cards + '</div>' +
      wingateImgHtml +
      stagesHtml +
      '<p style="margin-top:1.2rem; font-size:0.78rem; color:#475569;">Hardware: SRM High Performance Ergometer (Mærkat Slope ' + escapeHtml(el('labelSlope') ? el('labelSlope').value : '20.82') + ' Hz/Nm, Watt-faktor ' + escapeHtml(el('wattScale').value) + ').</p>';
    window.print();
  }

  async function exportFullBackupJson() {
    var all = await window.SRM.storage.getAllTestRecords();
    var payload = {
      app: 'SRM Ergometer Lab PWA',
      version: '9.26.1',
      exportedAt: new Date().toISOString(),
      settings: {
        baudRate: el('baudRate').value,
        labelSlope: el('labelSlope') ? el('labelSlope').value : '20.82',
        wattScale: el('wattScale').value,
        cadDiv: el('cadDiv').value,
        hrDiv: el('hrDiv') ? el('hrDiv').value : '32',
        athleteWeight: el('athleteWeight').value,
        ftp: el('ftpInput') ? el('ftpInput').value : '250'
      },
      testCount: all.length,
      tests: all
    };
    var blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8;' });
    triggerBlobDownload(blob, 'srm-backup-' + new Date().toISOString().slice(0, 10) + '.json');
    if (el('backupStatusMsg')) {
      el('backupStatusMsg').textContent = 'Backup eksporteret (' + all.length + ' tests).';
    }
  }

  async function importBackupJsonFile(file, onImportedCallback) {
    if (!file) return;
    try {
      var txt = await file.text();
      var parsed = JSON.parse(txt);
      var list = Array.isArray(parsed)
        ? parsed
        : (parsed.tests ? parsed.tests : (parsed.test ? [parsed.test] : []));
      var imported = 0;
      var existing = await window.SRM.storage.getAllTestRecords();
      var existingTimestamps = {};
      for (var e = 0; e < existing.length; e++) existingTimestamps[existing[e].createdAt] = true;

      for (var i = 0; i < list.length; i++) {
        if (list[i] && list[i].samples && !existingTimestamps[list[i].createdAt]) {
          if (parsed.calibration && !list[i].calibration) {
            list[i].calibration = parsed.calibration;
          }
          await window.SRM.storage.saveTestRecord(list[i]);
          imported++;
        }
      }
      if (el('backupStatusMsg')) {
        el('backupStatusMsg').textContent = 'Importerede ' + imported + ' nye testgange fra JSON.';
      }
      if (onImportedCallback) await onImportedCallback();
    } catch (err) {
      showError('Kunne ikke læse JSON-fil: ' + err.message);
    }
  }

  window.SRM.exporter = {
    downloadCSV: downloadCSV,
    downloadFIT: downloadFIT,
    downloadTestJSON: downloadTestJSON,
    encodeFITBytes: encodeFITBytes,
    printTestReport: printTestReport,
    exportFullBackupJson: exportFullBackupJson,
    importBackupJsonFile: importBackupJsonFile
  };
})();
