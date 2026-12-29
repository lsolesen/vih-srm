(function () {
  window.SRM = window.SRM || {};
  var el = window.SRM.utils.el;
  var escapeHtml = window.SRM.utils.escapeHtml;
  var showError = window.SRM.utils.showError;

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
      version: '9.27.0',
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

  function encodeFITBytes(testObj) {
    var enriched = Object.assign({}, testObj || {}, {
      calibration: getCalibrationSnapshot(testObj),
      athleteWeight: Number(testObj && testObj.athleteWeight) || (el('athleteWeight') ? Number(el('athleteWeight').value) : 75) || 75
    });
    return window.SRM.harness.domain.encodeFITBytes(enriched);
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
      version: '9.27.0',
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
