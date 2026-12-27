(function () {
  window.SRM = window.SRM || {};

  // Built-in calibration workouts (Intervals.icu-compatible syntax + brake=XXXX lab extension)
  // Lange trin + 60s startblok så både rytter og tungt svinghjul når 100% steady-state på hvert punkt
  var PRESETS = {
    cal_manual: {
      name: 'Kalibrering: Manuel Bremse (5m30s)',
      text: [
        '# Manuel bremse-kalibrering (5m30s): hold SAMME Rohloff-gear hele vejen',
        '# Første trin er 60s så du kan starte roligt op og ramme 75 RPM uden stress',
        '- 60s brake=1200 75rpm "Opstart & lås 75 RPM (B1200)"',
        '- 40s brake=1200 92rpm "Øg roligt til 92 RPM (B1200)"',
        '- 45s brake=1800 92rpm "Hold 92 RPM (B1800)"',
        '- 45s brake=1800 75rpm "Sænk roligt til 75 RPM (B1800)"',
        '- 45s brake=2400 75rpm "Hold 75 RPM (B2400)"',
        '- 45s brake=2400 90rpm "Øg roligt til 90 RPM (B2400)"',
        '- 50s brake=2900 80rpm "Afslut stabilt ved 80 RPM (B2900)"'
      ].join('\n')
    },
    cal_erg: {
      name: 'Kalibrering: ERG Reference (3m30s)',
      text: [
        '# ERG reference- og kadencetest (3m30s): tester blød opstart, trinskift og kadenceskift',
        '- 60s 120W 85rpm "Opstart & stabil 120 W @ 85 RPM"',
        '- 45s 180W 85rpm "Trinskift 180 W @ 85 RPM"',
        '- 40s 180W 72rpm "Sænk roligt til 72 RPM (180 W)"',
        '- 40s 180W 92rpm "Øg roligt til 92 RPM (180 W)"',
        '- 25s 140W 85rpm "Nedregulering 140 W @ 85 RPM"'
      ].join('\n')
    }
  };

  function parseDurationSec(token) {
    var s = String(token || '').trim().toLowerCase();
    var total = 0;
    var mMatch = s.match(/(\d+(?:\.\d+)?)m/);
    var sMatch = s.match(/(\d+(?:\.\d+)?)s/);
    var hMatch = s.match(/(\d+(?:\.\d+)?)h/);
    if (hMatch) total += parseFloat(hMatch[1]) * 3600;
    if (mMatch) total += parseFloat(mMatch[1]) * 60;
    if (sMatch) total += parseFloat(sMatch[1]);
    if (total === 0 && /^\d+$/.test(s)) total = parseInt(s, 10);
    return Math.max(1, Math.round(total));
  }

  function parseIntervalsText(text, ftp, defaultName) {
    var lines = String(text || '').split(/\r?\n/);
    var blocks = [];
    var repeatCount = 1;
    var repeatBuffer = null;

    function flushRepeat() {
      if (repeatBuffer && repeatBuffer.length > 0) {
        for (var r = 0; r < repeatCount; r++) {
          for (var i = 0; i < repeatBuffer.length; i++) {
            blocks.push(Object.assign({}, repeatBuffer[i]));
          }
        }
      }
      repeatBuffer = null;
      repeatCount = 1;
    }

    for (var i = 0; i < lines.length; i++) {
      var raw = lines[i].trim();
      if (!raw || raw.startsWith('#') || raw.startsWith('//')) {
        if (!raw) flushRepeat();
        continue;
      }

      // Section header with repeat e.g. "Main set 4x" or "3x"
      var repMatch = raw.match(/(\d+)\s*x$/i);
      if (!raw.startsWith('-') && repMatch) {
        flushRepeat();
        repeatCount = Math.max(1, Math.min(50, parseInt(repMatch[1], 10)));
        repeatBuffer = [];
        continue;
      }

      if (!raw.startsWith('-')) {
        flushRepeat();
        continue;
      }

      var line = raw.replace(/^-\s*/, '');
      var labelMatch = line.match(/"([^"]+)"/);
      var label = labelMatch ? labelMatch[1] : '';
      if (labelMatch) line = line.replace(labelMatch[0], '').trim();

      var tokens = line.split(/\s+/);
      var durationSec = 0;
      var mode = 'ERG';
      var startW = 100;
      var endW = 100;
      var brakeVal = null;
      var cadence = null;

      for (var t = 0; t < tokens.length; t++) {
        var tok = tokens[t];
        var low = tok.toLowerCase();

        // Duration: e.g. 10m, 30s, 1m30s, 1h
        if (!durationSec && /^(?:\d+(?:\.\d+)?h)?(?:\d+(?:\.\d+)?m)?(?:\d+(?:\.\d+)?s)?$/.test(low) && /[hms]/.test(low)) {
          durationSec = parseDurationSec(low);
          continue;
        }

        // Lab Manual Brake extension: brake=1200 or B1200
        var brkMatch = low.match(/^(?:brake=|b)(\d{2,4})$/);
        if (brkMatch) {
          mode = 'MANUAL';
          brakeVal = Math.max(0, Math.min(4095, parseInt(brkMatch[1], 10)));
          continue;
        }

        // Free ride
        if (low === 'freeride' || low === 'free') {
          mode = 'FREE';
          continue;
        }

        // Cadence: e.g. 85rpm or 80-90rpm
        var cadMatch = low.match(/^(\d+)(?:-\d+)?rpm$/);
        if (cadMatch) {
          cadence = parseInt(cadMatch[1], 10);
          continue;
        }

        // Ramp in % FTP: e.g. 50-75%
        var rampPct = low.match(/^(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)%$/);
        if (rampPct) {
          startW = Math.round((parseFloat(rampPct[1]) / 100) * ftp);
          endW = Math.round((parseFloat(rampPct[2]) / 100) * ftp);
          continue;
        }

        // Steady in % FTP: e.g. 85%
        var steadyPct = low.match(/^(\d+(?:\.\d+)?)%$/);
        if (steadyPct) {
          startW = Math.round((parseFloat(steadyPct[1]) / 100) * ftp);
          endW = startW;
          continue;
        }

        // Ramp in Watts: e.g. 100-200W
        var rampW = low.match(/^(\d+)-(\d+)w$/);
        if (rampW) {
          startW = parseInt(rampW[1], 10);
          endW = parseInt(rampW[2], 10);
          continue;
        }

        // Steady in Watts: e.g. 180W
        var steadyW = low.match(/^(\d+)w$/);
        if (steadyW) {
          startW = parseInt(steadyW[1], 10);
          endW = startW;
          continue;
        }
      }

      if (durationSec > 0) {
        var blk = {
          durationSec: durationSec,
          mode: mode,
          startW: startW,
          endW: endW,
          brake: brakeVal,
          cadence: cadence,
          label: label || (mode === 'MANUAL' ? ('Bremse ' + brakeVal) : (mode === 'FREE' ? 'Fri kørsel' : (startW === endW ? (startW + ' W') : (startW + '→' + endW + ' W'))))
        };
        if (repeatBuffer) repeatBuffer.push(blk);
        else blocks.push(blk);
      }
    }
    flushRepeat();

    return {
      name: defaultName || 'Importeret træning',
      format: 'Intervals.icu tekst',
      blocks: blocks
    };
  }

  function parseZWO(xmlText, ftp, defaultName) {
    var parser = new DOMParser();
    var doc = parser.parseFromString(xmlText, 'text/xml');
    var nameEl = doc.querySelector('workout_file > name');
    var name = (nameEl && nameEl.textContent.trim()) || defaultName || 'ZWO Træning';
    var workoutEl = doc.querySelector('workout');
    var blocks = [];

    if (!workoutEl) {
      throw new Error('Ugyldig .zwo-fil (mangler <workout>-tag)');
    }

    var children = workoutEl.children;
    for (var i = 0; i < children.length; i++) {
      var node = children[i];
      var tag = node.tagName.toLowerCase();
      var cadAttr = node.getAttribute('Cadence') || node.getAttribute('cadence');
      var cad = cadAttr ? Math.round(parseFloat(cadAttr)) : null;

      if (tag === 'steadystate') {
        var dur = Math.max(1, Math.round(parseFloat(node.getAttribute('Duration') || '60')));
        var p = parseFloat(node.getAttribute('Power') || '0.65');
        var w = Math.round(p * ftp);
        blocks.push({ durationSec: dur, mode: 'ERG', startW: w, endW: w, brake: null, cadence: cad, label: w + ' W' });
      } else if (tag === 'warmup' || tag === 'cooldown' || tag === 'ramp') {
        var rDur = Math.max(1, Math.round(parseFloat(node.getAttribute('Duration') || '300')));
        var pLow = parseFloat(node.getAttribute('PowerLow') || '0.5');
        var pHigh = parseFloat(node.getAttribute('PowerHigh') || '0.75');
        var w1 = Math.round(pLow * ftp);
        var w2 = Math.round(pHigh * ftp);
        blocks.push({ durationSec: rDur, mode: 'ERG', startW: w1, endW: w2, brake: null, cadence: cad, label: w1 + '→' + w2 + ' W' });
      } else if (tag === 'intervalst') {
        var reps = Math.max(1, parseInt(node.getAttribute('Repeat') || '1', 10));
        var onDur = Math.max(1, Math.round(parseFloat(node.getAttribute('OnDuration') || '60')));
        var offDur = Math.max(1, Math.round(parseFloat(node.getAttribute('OffDuration') || '60')));
        var onW = Math.round(parseFloat(node.getAttribute('OnPower') || '1.0') * ftp);
        var offW = Math.round(parseFloat(node.getAttribute('OffPower') || '0.5') * ftp);
        var cadRestAttr = node.getAttribute('CadenceResting');
        var cadRest = cadRestAttr ? Math.round(parseFloat(cadRestAttr)) : null;
        for (var r = 0; r < reps; r++) {
          blocks.push({ durationSec: onDur, mode: 'ERG', startW: onW, endW: onW, brake: null, cadence: cad, label: 'Interval ' + (r + 1) + '/' + reps + ' (' + onW + ' W)' });
          blocks.push({ durationSec: offDur, mode: 'ERG', startW: offW, endW: offW, brake: null, cadence: cadRest, label: 'Pause (' + offW + ' W)' });
        }
      } else if (tag === 'freeride') {
        var fDur = Math.max(1, Math.round(parseFloat(node.getAttribute('Duration') || '60')));
        blocks.push({ durationSec: fDur, mode: 'FREE', startW: 0, endW: 0, brake: null, cadence: cad, label: 'Fri kørsel' });
      }
    }

    return { name: name, format: 'Zwift / Intervals.icu (.zwo)', blocks: blocks };
  }

  function parseErgMrc(text, ftp, defaultName, isMrc) {
    var lines = String(text || '').split(/\r?\n/);
    var inData = false;
    var points = [];
    var name = defaultName || (isMrc ? 'MRC Træning' : 'ERG Træning');

    for (var i = 0; i < lines.length; i++) {
      var l = lines[i].trim();
      if (!l) continue;
      if (/^DESCRIPTION\s*=/i.test(l)) {
        name = l.split('=').slice(1).join('=').trim() || name;
      }
      if (/^\[COURSE DATA\]/i.test(l)) { inData = true; continue; }
      if (/^\[END COURSE DATA\]/i.test(l)) { inData = false; break; }
      if (inData) {
        var parts = l.split(/\s+/);
        if (parts.length >= 2) {
          var mins = parseFloat(parts[0]);
          var val = parseFloat(parts[1]);
          if (!isNaN(mins) && !isNaN(val)) {
            var w = isMrc ? Math.round((val / 100) * ftp) : Math.round(val);
            points.push({ sec: Math.round(mins * 60), w: w });
          }
        }
      }
    }

    var blocks = [];
    for (var p = 0; p < points.length - 1; p++) {
      var dt = points[p + 1].sec - points[p].sec;
      if (dt > 0) {
        var w1 = points[p].w;
        var w2 = points[p + 1].w;
        blocks.push({
          durationSec: dt,
          mode: 'ERG',
          startW: w1,
          endW: w2,
          brake: null,
          cadence: null,
          label: w1 === w2 ? (w1 + ' W') : (w1 + '→' + w2 + ' W')
        });
      }
    }

    return { name: name, format: isMrc ? 'MRC (%FTP)' : 'ERG (Watt)', blocks: blocks };
  }

  function parseWorkoutAuto(content, filename, ftp) {
    if (window.SRM && window.SRM.harness && window.SRM.harness.domain && window.SRM.harness.domain.parseWorkoutAuto) {
      return window.SRM.harness.domain.parseWorkoutAuto(content, filename, ftp);
    }
    var safeFtp = Math.max(80, Math.min(600, Number(ftp) || 250));
    var fname = String(filename || '').toLowerCase();
    var cleanName = String(filename || '').replace(/\.[^.]+$/, '') || 'Importeret træning';
    var trimmed = String(content || '').trim();

    if (fname.endsWith('.zwo') || trimmed.startsWith('<')) {
      return parseZWO(trimmed, safeFtp, cleanName);
    }
    if (fname.endsWith('.mrc') || (/\[COURSE DATA\]/i.test(trimmed) && /PERCENT/i.test(trimmed))) {
      return parseErgMrc(trimmed, safeFtp, cleanName, true);
    }
    if (fname.endsWith('.erg') || /\[COURSE DATA\]/i.test(trimmed)) {
      return parseErgMrc(trimmed, safeFtp, cleanName, false);
    }
    return parseIntervalsText(trimmed, safeFtp, cleanName);
  }

  function totalDurationSec(workout) {
    var sum = 0;
    var blocks = (workout && workout.blocks) || [];
    for (var i = 0; i < blocks.length; i++) sum += blocks[i].durationSec;
    return sum;
  }

  window.SRM.workout = {
    PRESETS: PRESETS,
    parseWorkoutAuto: parseWorkoutAuto,
    totalDurationSec: totalDurationSec
  };
})();
