(function () {
  window.SRM = window.SRM || {};
  var el = window.SRM.utils.el;
  var escapeHtml = window.SRM.utils.escapeHtml;
  var showError = window.SRM.utils.showError;

  function downloadCSV(filename, samples) {
    var headers = [
      'timestamp_ms','elapsed_s','step_elapsed_s','mode','target_watts',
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
    var blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  function downloadTCX(filename, testObj) {
    var samples = testObj.samples || [];
    if (!samples.length) return;
    var startIso = new Date(testObj.createdAt || samples[0].timestamp_ms).toISOString();
    var totalSec = testObj.durationS || Number(samples[samples.length - 1].elapsed_s) || 1;
    var avgW = testObj.avgWatts || 0;
    var maxW = testObj.peakWatts || 0;

    var distMeters = 0;
    var tpXml = [];
    for (var i = 0; i < samples.length; i++) {
      var s = samples[i];
      var dt = i > 0 ? Math.max(0, (s.timestamp_ms - samples[i - 1].timestamp_ms) / 1000) : 0;
      var w = Math.max(0, Math.round(Number(s.watts) || 0));
      var cad = Math.max(0, Math.min(254, Math.round(Number(s.cadence_est) || 0)));
      var hr = Number(s.hr_bpm) || 0;
      var speedMs = w > 0 ? Math.pow(w / 0.25, 1 / 3) : 0;
      distMeters += speedMs * dt;
      var tIso = new Date(Number(s.timestamp_ms)).toISOString();

      var hrXml = (hr >= 35 && hr <= 240)
        ? ('<HeartRateBpm><Value>' + Math.round(hr) + '</Value></HeartRateBpm>')
        : '';

      var lines = [
        '          <Trackpoint>',
        '            <Time>' + tIso + '</Time>',
        '            <DistanceMeters>' + distMeters.toFixed(2) + '</DistanceMeters>'
      ];
      if (hrXml) lines.push('            ' + hrXml);
      lines.push(
        '            <Cadence>' + cad + '</Cadence>',
        '            <Extensions>',
        '              <ns3:TPX>',
        '                <ns3:Speed>' + speedMs.toFixed(2) + '</ns3:Speed>',
        '                <ns3:Watts>' + w + '</ns3:Watts>',
        '              </ns3:TPX>',
        '            </Extensions>',
        '          </Trackpoint>'
      );
      tpXml.push(lines.join('\n'));
    }

    var notes = escapeHtml((testObj.name || 'SRM Test') + ' | Type: ' + (testObj.testType || 'GENERAL'));
    if (testObj.summary && testObj.summary.wmax) notes += ' | Wmax: ' + testObj.summary.wmax + ' W';

    var xmlLines = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<TrainingCenterDatabase',
      '  xsi:schemaLocation="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2 http://www.garmin.com/xmlschemas/TrainingCenterDatabasev2.xsd"',
      '  xmlns:ns5="http://www.garmin.com/xmlschemas/ActivityGoals/v1"',
      '  xmlns:ns3="http://www.garmin.com/xmlschemas/ActivityExtension/v2"',
      '  xmlns:ns2="http://www.garmin.com/xmlschemas/UserProfile/v2"',
      '  xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2"',
      '  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">',
      '  <Activities>',
      '    <Activity Sport="Biking">',
      '      <Id>' + startIso + '</Id>',
      '      <Lap StartTime="' + startIso + '">',
      '        <TotalTimeSeconds>' + totalSec + '</TotalTimeSeconds>',
      '        <DistanceMeters>' + distMeters.toFixed(2) + '</DistanceMeters>',
      '        <Calories>' + Math.round((testObj.summary ? testObj.summary.totalKj : (avgW * totalSec / 1000))) + '</Calories>',
      '        <Intensity>Active</Intensity>',
      '        <TriggerMethod>Manual</TriggerMethod>',
      '        <Track>',
      tpXml.join('\n'),
      '        </Track>',
      '        <Extensions>',
      '          <ns3:LX>',
      '            <ns3:AvgWatts>' + avgW + '</ns3:AvgWatts>',
      '            <ns3:MaxWatts>' + maxW + '</ns3:MaxWatts>',
      '          </ns3:LX>',
      '        </Extensions>',
      '      </Lap>',
      '      <Notes>' + notes + '</Notes>',
      '    </Activity>',
      '  </Activities>',
      '</TrainingCenterDatabase>'
    ];
    var xml = xmlLines.join('\n');

    var blob = new Blob([xml], { type: 'application/vnd.garmin.tcx+xml;charset=utf-8;' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  function printTestReport(test) {
    if (!test) return;
    var s = test.summary || window.SRM.metrics.computeProtocolSummary(
      test.samples || [],
      { testType: test.testType, athleteWeight: test.athleteWeight || 75 }
    );
    var cards = window.SRM.metrics.renderSummaryCardsHtml(s).replace(/res-item/g, 'p-box');
    var stagesHtml = '';
    if (s.stages && s.stages.length > 0) {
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
      stagesHtml +
      '<p style="margin-top:1.2rem; font-size:0.78rem; color:#475569;">Hardware: SRM High Performance Ergometer (Mærkat Slope ' + escapeHtml(el('labelSlope') ? el('labelSlope').value : '20.82') + ' Hz/Nm, Watt-faktor ' + escapeHtml(el('wattScale').value) + ').</p>';
    window.print();
  }

  async function exportFullBackupJson() {
    var all = await window.SRM.storage.getAllTestRecords();
    var payload = {
      app: 'SRM Ergometer Lab PWA',
      version: '9.13.0',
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
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'srm-backup-' + new Date().toISOString().slice(0, 10) + '.json';
    a.click();
    URL.revokeObjectURL(url);
    if (el('backupStatusMsg')) {
      el('backupStatusMsg').textContent = 'Backup eksporteret (' + all.length + ' tests).';
    }
  }

  async function importBackupJsonFile(file, onImportedCallback) {
    if (!file) return;
    try {
      var txt = await file.text();
      var parsed = JSON.parse(txt);
      var list = Array.isArray(parsed) ? parsed : (parsed.tests || []);
      var imported = 0;
      var existing = await window.SRM.storage.getAllTestRecords();
      var existingTimestamps = {};
      for (var e = 0; e < existing.length; e++) existingTimestamps[existing[e].createdAt] = true;

      for (var i = 0; i < list.length; i++) {
        if (list[i] && list[i].samples && !existingTimestamps[list[i].createdAt]) {
          await window.SRM.storage.saveTestRecord(list[i]);
          imported++;
        }
      }
      if (el('backupStatusMsg')) {
        el('backupStatusMsg').textContent = 'Importerede ' + imported + ' nye testgange fra backup.';
      }
      if (onImportedCallback) await onImportedCallback();
    } catch (err) {
      showError('Kunne ikke læse backup-fil: ' + err.message);
    }
  }

  window.SRM.exporter = {
    downloadCSV: downloadCSV,
    downloadTCX: downloadTCX,
    printTestReport: printTestReport,
    exportFullBackupJson: exportFullBackupJson,
    importBackupJsonFile: importBackupJsonFile
  };
})();
