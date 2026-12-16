(function () {
  window.SRM = window.SRM || {};
  var maxInList = window.SRM.utils.maxInList;
  var escapeHtml = window.SRM.utils.escapeHtml;

  function computeRollingBest(samples, windowSec) {
    if (!samples || samples.length === 0) return 0;
    var best = 0;
    for (var i = 0; i < samples.length; i++) {
      var tEnd = Number(samples[i].elapsed_s) || 0;
      var tStart = tEnd - windowSec;
      var sum = 0, cnt = 0;
      for (var j = i; j >= 0; j--) {
        var tj = Number(samples[j].elapsed_s) || 0;
        if (tj < tStart) break;
        sum += Number(samples[j].watts) || 0;
        cnt++;
      }
      if (cnt > 0) {
        var avg = sum / cnt;
        if (avg > best) best = avg;
      }
    }
    return best;
  }

  function computeTotalKj(samples) {
    if (!samples || samples.length < 2) return 0;
    var joules = 0;
    for (var i = 1; i < samples.length; i++) {
      var dt = (Number(samples[i].timestamp_ms) - Number(samples[i - 1].timestamp_ms)) / 1000;
      if (dt > 0 && dt < 5) {
        joules += ((Number(samples[i].watts) + Number(samples[i - 1].watts)) * 0.5) * dt;
      }
    }
    return joules / 1000;
  }

  function computeProtocolSummary(samples, meta) {
    var weight = Number(meta.athleteWeight) || 75;
    var type = meta.testType || 'GENERAL';
    var res = {
      testType: type,
      athleteWeight: weight,
      totalKj: Number(computeTotalKj(samples).toFixed(1)),
      best1sW: Math.round(computeRollingBest(samples, 1.0)),
      best5sW: Math.round(computeRollingBest(samples, 5.0)),
      best6sW: Math.round(computeRollingBest(samples, 6.0)),
      maxCadence: Math.round(maxInList(samples, function (s) { return Number(s.cadence_est) || 0; }))
    };

    var sumW = 0;
    for (var i = 0; i < samples.length; i++) sumW += Number(samples[i].watts) || 0;
    var meanW = samples.length > 0 ? (sumW / samples.length) : 0;
    res.meanWatts = Number(meanW.toFixed(1));
    res.meanWkg = Number((meanW / weight).toFixed(2));
    res.peakWatts = Math.round(maxInList(samples, function (s) { return Number(s.watts) || 0; }));
    res.peakWkg = Number((res.peakWatts / weight).toFixed(2));

    var t0 = samples.length ? Number(samples[0].timestamp_ms) : 0;
    var peakIdx = 0;
    for (var p = 0; p < samples.length; p++) {
      if ((Number(samples[p].watts) || 0) >= res.peakWatts) { peakIdx = p; break; }
    }
    res.timeToPeakS = samples.length ? Number(((Number(samples[peakIdx].timestamp_ms) - t0) / 1000).toFixed(2)) : 0;

    // 1) MAX TRAPPETEST: Kuipers Wmax (MAP)
    if (type === 'STEP_MAX' && meta.stepConfig) {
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

    // 2) 30s WINGATE
    if (type === 'WINGATE_30') {
      var peak5 = res.best5sW > 0 ? res.best5sW : res.peakWatts;
      var min5 = peak5;
      for (var k = Math.max(peakIdx + 1, Math.floor(samples.length * 0.4)); k < samples.length; k++) {
        var te = Number(samples[k].elapsed_s) || 0;
        var ts = te - 5.0;
        var s5 = 0, c5 = 0;
        for (var m = k; m >= 0; m--) {
          if ((Number(samples[m].elapsed_s) || 0) < ts) break;
          s5 += Number(samples[m].watts) || 0;
          c5++;
        }
        if (c5 >= 2) {
          var a5 = s5 / c5;
          if (a5 > 0 && a5 < min5) min5 = a5;
        }
      }
      res.wingatePeak5s = Math.round(peak5);
      res.wingateMin5s = Math.round(min5);
      res.fatigueIndexPct = peak5 > 0 ? Number((((peak5 - min5) / peak5) * 100).toFixed(1)) : 0;
    }

    // 3) 5-MIN ALL-OUT
    if (type === 'ALLOUT_5M') {
      var mid = Math.floor(samples.length / 2);
      var s1 = 0, s2 = 0;
      for (var a = 0; a < mid; a++) s1 += Number(samples[a].watts) || 0;
      for (var b = mid; b < samples.length; b++) s2 += Number(samples[b].watts) || 0;
      var h1 = mid > 0 ? s1 / mid : 0;
      var h2 = (samples.length - mid) > 0 ? s2 / (samples.length - mid) : 0;
      res.firstHalfW = Math.round(h1);
      res.secondHalfW = Math.round(h2);
      res.splitDiffPct = h1 > 0 ? Number((((h2 - h1) / h1) * 100).toFixed(1)) : 0;
    }

    // Trin-oversigt
    var stageMap = {};
    for (var si = 0; si < samples.length; si++) {
      var st = samples[si].stage;
      if (st) {
        if (!stageMap[st]) stageMap[st] = { stage: st, target: samples[si].target_watts, sumW: 0, sumC: 0, sumHr: 0, hrCnt: 0, n: 0 };
        stageMap[st].sumW += Number(samples[si].watts) || 0;
        stageMap[st].sumC += Number(samples[si].cadence_est) || 0;
        if (samples[si].hr_bpm > 0) { stageMap[st].sumHr += Number(samples[si].hr_bpm); stageMap[st].hrCnt++; }
        stageMap[st].n++;
      }
    }
    var stageList = [];
    var stKeys = Object.keys(stageMap).sort(function (x, y) { return Number(x) - Number(y); });
    for (var sk = 0; sk < stKeys.length; sk++) {
      var item = stageMap[stKeys[sk]];
      stageList.push({
        stage: item.stage,
        targetW: item.target,
        avgW: Math.round(item.sumW / item.n),
        avgCad: Math.round(item.sumC / item.n),
        avgHr: item.hrCnt > 0 ? Math.round(item.sumHr / item.hrCnt) : 0,
        samples: item.n
      });
    }
    res.stages = stageList;
    return res;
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
      items.push({ k: 'Gns. Effekt', v: summary.meanWatts + ' W (' + summary.meanWkg + ' W/kg)' });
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
    computeRollingBest: computeRollingBest,
    computeTotalKj: computeTotalKj,
    computeProtocolSummary: computeProtocolSummary,
    renderSummaryCardsHtml: renderSummaryCardsHtml
  };
})();
