(function () {
  window.SRM = window.SRM || {};
  var maxInList = window.SRM.utils.maxInList;
  var escapeHtml = window.SRM.utils.escapeHtml;

  function extractTimeAndWatts(samples) {
    var n = samples ? samples.length : 0;
    var t = new Array(n);
    var w = new Array(n);
    if (n === 0) return { t: t, w: w, E: [], T: [] };

    var t0Ms = Number(samples[0].timestamp_ms) || 0;
    for (var i = 0; i < n; i++) {
      w[i] = Math.max(0, Number(samples[i].watts) || 0);
      var tCur = t0Ms > 0 && Number(samples[i].timestamp_ms) > 0
        ? (Number(samples[i].timestamp_ms) - t0Ms) / 1000
        : (Number(samples[i].elapsed_s) || 0);
      if (i > 0 && tCur < t[i - 1]) tCur = t[i - 1];
      t[i] = tCur;
    }

    var E = new Array(n);
    var T = new Array(n);
    E[0] = 0;
    T[0] = 0;
    for (var k = 1; k < n; k++) {
      var dt = t[k] - t[k - 1];
      if (dt > 0 && dt <= 5.0) {
        E[k] = E[k - 1] + 0.5 * (w[k - 1] + w[k]) * dt;
        T[k] = T[k - 1] + dt;
      } else {
        E[k] = E[k - 1];
        T[k] = T[k - 1];
      }
    }
    return { t: t, w: w, E: E, T: T };
  }

  function computeTimeWeightedMeanRange(samples, startIdx, endIdx) {
    if (!samples || samples.length === 0) return 0;
    var sIdx = Math.max(0, startIdx || 0);
    var eIdx = Math.min(samples.length - 1, endIdx !== undefined ? endIdx : (samples.length - 1));
    if (eIdx < sIdx) return 0;
    if (eIdx === sIdx) return Number(samples[sIdx].watts) || 0;

    var energy = 0;
    var activeDt = 0;
    var sumW = Number(samples[sIdx].watts) || 0;
    var cnt = 1;

    for (var i = sIdx + 1; i <= eIdx; i++) {
      var wPrev = Number(samples[i - 1].watts) || 0;
      var wCur = Number(samples[i].watts) || 0;
      sumW += wCur;
      cnt++;
      var dt = (Number(samples[i].timestamp_ms) - Number(samples[i - 1].timestamp_ms)) / 1000;
      if (!(dt > 0)) {
        dt = (Number(samples[i].elapsed_s) || 0) - (Number(samples[i - 1].elapsed_s) || 0);
      }
      if (dt > 0 && dt <= 5.0) {
        energy += 0.5 * (wPrev + wCur) * dt;
        activeDt += dt;
      }
    }
    return activeDt > 0.05 ? (energy / activeDt) : (sumW / cnt);
  }

  // O(N) tidsvægtet glidende vindue med lineær interpolation ved vinduesgrænsen
  function computeRollingWindow(samples, windowSec, findMin, minEndSec, precomputed) {
    if (!samples || samples.length === 0) return 0;
    if (samples.length === 1) return Number(samples[0].watts) || 0;

    var data = precomputed || extractTimeAndWatts(samples);
    var t = data.t, w = data.w, E = data.E, T = data.T;
    var n = t.length;
    var totalSpan = t[n - 1] - t[0];

    if (totalSpan <= windowSec) {
      if (T[n - 1] > 0.05) return E[n - 1] / T[n - 1];
      return computeTimeWeightedMeanRange(samples, 0, n - 1);
    }

    var best = findMin ? Infinity : 0;
    var found = false;
    var left = 0;
    var minEnd = minEndSec || 0;

    for (var right = 1; right < n; right++) {
      var tEnd = t[right];
      if (tEnd - t[0] < windowSec) continue;
      if (findMin && (tEnd < minEnd || w[right] <= 0)) continue;

      var tStart = tEnd - windowSec;
      while (left + 1 < right && t[left + 1] <= tStart) {
        left++;
      }

      var segDt = t[left + 1] - t[left];
      var ePartial = 0;
      var tPartial = 0;
      if (segDt > 0 && segDt <= 5.0 && tStart > t[left]) {
        var frac = (tStart - t[left]) / segDt;
        var wStart = w[left] + frac * (w[left + 1] - w[left]);
        tPartial = tStart - t[left];
        ePartial = 0.5 * (w[left] + wStart) * tPartial;
      }

      var eWin = (E[right] - E[left]) - ePartial;
      var tWin = (T[right] - T[left]) - tPartial;
      if (tWin >= windowSec * 0.85) {
        var avg = eWin / tWin;
        if (!findMin) {
          if (avg > best) { best = avg; found = true; }
        } else {
          if (avg > 5 && avg < best) { best = avg; found = true; }
        }
      }
    }

    if (!found) {
      return T[n - 1] > 0.05 ? (E[n - 1] / T[n - 1]) : computeTimeWeightedMeanRange(samples, 0, n - 1);
    }
    return best;
  }

  function computeRollingBest(samples, windowSec) {
    return computeRollingWindow(samples, windowSec, false, 0, null);
  }

  function computeTotalKj(samples, precomputed) {
    if (!samples || samples.length < 2) return 0;
    var data = precomputed || extractTimeAndWatts(samples);
    return data.E[data.E.length - 1] / 1000;
  }

  function computeStageSummary(samples) {
    if (!samples || samples.length === 0) return [];
    var groups = {};
    var order = [];

    for (var i = 0; i < samples.length; i++) {
      var st = samples[i].stage;
      if (st === undefined || st === null || st === '') continue;
      var key = String(st);
      if (!groups[key]) {
        groups[key] = { stage: st, indices: [] };
        order.push(key);
      }
      groups[key].indices.push(i);
    }

    order.sort(function (a, b) { return (Number(a) || 0) - (Number(b) || 0); });
    var stageList = [];

    for (var k = 0; k < order.length; k++) {
      var grp = groups[order[k]];
      var idxs = grp.indices;
      if (!idxs.length) continue;

      var firstS = samples[idxs[0]];
      var lastS = samples[idxs[idxs.length - 1]];
      var mode = lastS.mode || firstS.mode || 'ERG';
      var tW = Number(lastS.target_watts) || Number(firstS.target_watts) || 0;
      var brk = Number(lastS.brake_0x23) || Number(firstS.brake_0x23) || 0;
      var targetLabel = mode === 'MANUAL'
        ? ('Bremse ' + brk)
        : (mode === 'FREE' ? 'Fri' : (tW > 0 ? (tW + ' W') : '--'));

      var eW = 0, eCad = 0, eHr = 0, dtAll = 0, dtHr = 0;
      var sumW = 0, sumCad = 0, sumHr = 0, cntHr = 0;

      for (var m = 0; m < idxs.length; m++) {
        var cur = samples[idxs[m]];
        var cw = Number(cur.watts) || 0;
        var cc = Number(cur.cadence_est) || 0;
        var chr = Number(cur.hr_bpm) || 0;
        sumW += cw;
        sumCad += cc;
        if (chr >= 35) { sumHr += chr; cntHr++; }

        if (m > 0) {
          var prev = samples[idxs[m - 1]];
          var dt = (Number(cur.timestamp_ms) - Number(prev.timestamp_ms)) / 1000;
          if (!(dt > 0)) dt = (Number(cur.elapsed_s) || 0) - (Number(prev.elapsed_s) || 0);
          if (dt > 0 && dt <= 5.0) {
            var pw = Number(prev.watts) || 0;
            var pc = Number(prev.cadence_est) || 0;
            eW += 0.5 * (pw + cw) * dt;
            eCad += 0.5 * (pc + cc) * dt;
            dtAll += dt;

            var phr = Number(prev.hr_bpm) || 0;
            if (chr >= 35 && phr >= 35) {
              eHr += 0.5 * (phr + chr) * dt;
              dtHr += dt;
            }
          }
        }
      }

      var avgW = dtAll > 0.1 ? (eW / dtAll) : (sumW / idxs.length);
      var avgCad = dtAll > 0.1 ? (eCad / dtAll) : (sumCad / idxs.length);
      var avgHr = dtHr > 0.1 ? Math.round(eHr / dtHr) : (cntHr > 0 ? Math.round(sumHr / cntHr) : 0);

      var steadyStartPos = Math.floor(idxs.length * 0.45);
      var steadyW = Math.round(computeTimeWeightedMeanRange(samples, idxs[steadyStartPos], idxs[idxs.length - 1]));

      stageList.push({
        stage: grp.stage,
        mode: mode,
        targetW: tW,
        targetLabel: targetLabel,
        avgW: Math.round(avgW),
        steadyW: steadyW,
        avgCad: Number(avgCad.toFixed(1)),
        avgHr: avgHr,
        durationS: Number(dtAll.toFixed(1)),
        samples: idxs.length
      });
    }
    return stageList;
  }

  function computeProtocolSummary(samples, meta) {
    var safeSamples = samples || [];
    var weight = Number(meta && meta.athleteWeight) || 75;
    var type = (meta && meta.testType) || 'GENERAL';
    var pre = extractTimeAndWatts(safeSamples);
    var n = safeSamples.length;

    var res = {
      testType: type,
      athleteWeight: weight,
      totalKj: Number(computeTotalKj(safeSamples, pre).toFixed(1)),
      best1sW: Math.round(computeRollingWindow(safeSamples, 1.0, false, 0, pre)),
      best5sW: Math.round(computeRollingWindow(safeSamples, 5.0, false, 0, pre)),
      best6sW: Math.round(computeRollingWindow(safeSamples, 6.0, false, 0, pre)),
      maxCadence: Math.round(maxInList(safeSamples, function (s) { return Number(s.cadence_est) || 0; }))
    };

    var activeDuration = n > 1 ? pre.T[n - 1] : 0;
    var meanW = activeDuration > 0.05
      ? (pre.E[n - 1] / activeDuration)
      : computeTimeWeightedMeanRange(safeSamples, 0, n - 1);

    res.meanWatts = Number(meanW.toFixed(1));
    res.meanWkg = Number((meanW / weight).toFixed(2));
    res.peakWatts = Math.round(maxInList(safeSamples, function (s) { return Number(s.watts) || 0; }));
    res.peakWkg = Number((res.peakWatts / weight).toFixed(2));

    var peakIdx = 0;
    for (var p = 0; p < n; p++) {
      if (pre.w[p] >= res.peakWatts) { peakIdx = p; break; }
    }
    res.timeToPeakS = n ? Number(pre.t[peakIdx].toFixed(2)) : 0;

    if (type === 'STEP_MAX' && meta && meta.stepConfig) {
      var sc = meta.stepConfig;
      var lastStage = meta.finalStage || 1;
      var secInLast = meta.finalSecInStage || 0;
      var durS = sc.durS || 180;
      var incW = sc.incW || 30;
      var startW = sc.startW || 100;
      var completedStages = lastStage - 1;
      var wmax;
      if (completedStages <= 0) {
        wmax = startW * (secInLast / durS);
      } else {
        var lastCompletedW = startW + (completedStages - 1) * incW;
        wmax = lastCompletedW + (secInLast / durS) * incW;
      }
      res.wmax = Number(wmax.toFixed(1));
      res.wmaxWkg = Number((wmax / weight).toFixed(2));
      var estVo2L = 0.01141 * wmax + 0.435;
      res.estVo2MaxMlKg = Number(((estVo2L * 1000) / weight).toFixed(1));
    }

    if (type === 'WINGATE_30' && n > 1) {
      var peak5 = res.best5sW > 0 ? res.best5sW : res.peakWatts;
      var totalSpan = pre.t[n - 1] - pre.t[0];
      var searchAfterSec = Math.max(pre.t[peakIdx] + 3.0, pre.t[0] + totalSpan * 0.4);
      var min5 = computeRollingWindow(safeSamples, 5.0, true, searchAfterSec, pre);
      if (!(min5 > 0) || min5 > peak5) min5 = peak5;
      res.wingatePeak5s = Math.round(peak5);
      res.wingateMin5s = Math.round(min5);
      res.fatigueIndexPct = peak5 > 0 ? Number((((peak5 - min5) / peak5) * 100).toFixed(1)) : 0;
    }

    if (type === 'ALLOUT_5M' && n > 1) {
      var midTime = pre.t[0] + (pre.t[n - 1] - pre.t[0]) * 0.5;
      var midIdx = Math.floor(n / 2);
      for (var mi = 0; mi < n; mi++) {
        if (pre.t[mi] >= midTime) { midIdx = mi; break; }
      }
      var h1 = computeTimeWeightedMeanRange(safeSamples, 0, Math.max(0, midIdx));
      var h2 = computeTimeWeightedMeanRange(safeSamples, Math.min(n - 1, midIdx), n - 1);
      res.firstHalfW = Math.round(h1);
      res.secondHalfW = Math.round(h2);
      res.splitDiffPct = h1 > 0 ? Number((((h2 - h1) / h1) * 100).toFixed(1)) : 0;
    }

    res.stages = computeStageSummary(safeSamples);
    return res;
  }

  function renderStagesTableHtml(stages) {
    if (!stages || stages.length < 2) return '';
    var html = '<div style="margin-top:0.65rem; overflow-x:auto;">' +
      '<table style="font-size:0.8rem;"><thead><tr>' +
      '<th>Trin / Blok</th><th>Mål / Bremse</th><th>Gns. Watt</th><th>Stabil fase</th><th>Kadence</th><th>Puls</th>' +
      '</tr></thead><tbody>';
    for (var i = 0; i < stages.length; i++) {
      var st = stages[i];
      var lbl = st.targetLabel || (st.targetW ? (st.targetW + ' W') : '--');
      html += '<tr>' +
        '<td><strong>#' + escapeHtml(String(st.stage)) + '</strong> (' + st.durationS + 's)</td>' +
        '<td>' + escapeHtml(lbl) + '</td>' +
        '<td><strong>' + st.avgW + ' W</strong></td>' +
        '<td>' + st.steadyW + ' W</td>' +
        '<td>' + st.avgCad + ' RPM</td>' +
        '<td>' + (st.avgHr > 0 ? (st.avgHr + ' BPM') : '--') + '</td>' +
        '</tr>';
    }
    html += '</tbody></table></div>';
    return html;
  }

  function renderSummaryCardsHtml(summary) {
    if (!summary) return '';
    var items = [];
    if (summary.testType === 'STEP_MAX' && summary.wmax !== undefined) {
      items.push({ k: 'Wmax / MAP (Kuipers)', v: summary.wmax + ' W' });
      items.push({ k: 'Relativ Wmax', v: summary.wmaxWkg + ' W/kg' });
      items.push({ k: 'Est. VO2max (MAP)', v: summary.estVo2MaxMlKg + ' mL/kg/min' });
      items.push({ k: 'Peak Watt', v: summary.peakWatts + ' W' });
    } else if (summary.testType === 'WINGATE_30') {
      items.push({ k: 'Peak Power (1s / 5s)', v: summary.peakWatts + ' / ' + summary.wingatePeak5s + ' W' });
      items.push({ k: 'Peak W/kg', v: summary.peakWkg + ' W/kg' });
      items.push({ k: 'Mean Power (30s)', v: summary.meanWatts + ' W (' + summary.meanWkg + ' W/kg)' });
      items.push({ k: 'Min Power (5s)', v: summary.wingateMin5s + ' W' });
      items.push({ k: 'Fatigue Index', v: summary.fatigueIndexPct + ' %' });
      items.push({ k: 'Tid til Peak / Arbejde', v: summary.timeToPeakS + ' s / ' + summary.totalKj + ' kJ' });
    } else if (summary.testType === 'PEAK_6S') {
      items.push({ k: '1s Peak Power', v: summary.peakWatts + ' W (' + summary.peakWkg + ' W/kg)' });
      items.push({ k: '6s Mean Power', v: summary.meanWatts + ' W (' + summary.meanWkg + ' W/kg)' });
      items.push({ k: 'Tid til Peak', v: summary.timeToPeakS + ' sek' });
      items.push({ k: 'Maks Kadence', v: summary.maxCadence + ' RPM' });
    } else if (summary.testType === 'ALLOUT_5M') {
      items.push({ k: '5-min Mean Power', v: summary.meanWatts + ' W' });
      items.push({ k: '5-min Relativ', v: summary.meanWkg + ' W/kg' });
      items.push({ k: '1. vs 2. Halvdel', v: summary.firstHalfW + ' W → ' + summary.secondHalfW + ' W (' + (summary.splitDiffPct > 0 ? '+' : '') + summary.splitDiffPct + '%)' });
      items.push({ k: 'Total Arbejde', v: summary.totalKj + ' kJ' });
    } else {
      items.push({ k: 'Tidsvægtet Gns.', v: summary.meanWatts + ' W (' + summary.meanWkg + ' W/kg)' });
      items.push({ k: 'Peak Effekt (1s / 5s)', v: summary.peakWatts + ' / ' + summary.best5sW + ' W' });
      items.push({ k: 'Total Arbejde', v: summary.totalKj + ' kJ' });
      items.push({ k: 'Maks Kadence', v: summary.maxCadence + ' RPM' });
    }

    var html = '';
    for (var i = 0; i < items.length; i++) {
      html += '<div class="res-item"><div class="k">' + escapeHtml(items[i].k) + '</div><div class="v">' + escapeHtml(items[i].v) + '</div></div>';
    }
    return html;
  }

  window.SRM.metrics = {
    computeTimeWeightedMeanRange: computeTimeWeightedMeanRange,
    computeRollingBest: computeRollingBest,
    computeTotalKj: computeTotalKj,
    computeProtocolSummary: computeProtocolSummary,
    renderSummaryCardsHtml: renderSummaryCardsHtml,
    renderStagesTableHtml: renderStagesTableHtml
  };
})();
