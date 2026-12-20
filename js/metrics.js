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

      var subSamples = new Array(idxs.length);
      var peakRawStage = 0;
      var maxCadStage = 0;
      for (var ss = 0; ss < idxs.length; ss++) {
        var sObj = samples[idxs[ss]];
        subSamples[ss] = sObj;
        var sw = Number(sObj.watts) || 0;
        var scad = Number(sObj.cadence_est) || 0;
        if (sw > peakRawStage) peakRawStage = sw;
        if (scad > maxCadStage) maxCadStage = scad;
      }
      // Hvis pre-buffer (<0s) er gemt før antrit, regnes selve sprintens 6s/30s snit fra step_elapsed_s >= 0
      var activeSprintSamples = [];
      for (var as = 0; as < subSamples.length; as++) {
        var ses = subSamples[as].step_elapsed_s;
        if (ses === '' || ses === undefined || ses === null || Number(ses) >= -0.05) {
          activeSprintSamples.push(subSamples[as]);
        }
      }
      if (activeSprintSamples.length >= 3 && mode === 'PERF') {
        avgW = computeTimeWeightedMeanRange(activeSprintSamples, 0, activeSprintSamples.length - 1);
        var dtAct = (Number(activeSprintSamples[activeSprintSamples.length - 1].timestamp_ms) - Number(activeSprintSamples[0].timestamp_ms)) / 1000;
        if (dtAct > 0.5) dtAll = dtAct;
      }
      var evalArr = (activeSprintSamples.length >= 3 && mode === 'PERF') ? activeSprintSamples : subSamples;
      var best1sStage = Math.round(computeRollingWindow(evalArr, 1.0, false, 0));
      var best6sStage = Math.round(computeRollingWindow(evalArr, Math.min(6.0, Math.max(1.0, dtAll)), false, 0));
      if (mode === 'PERF') {
        targetLabel = brk > 0 ? ('Fast bremse ' + brk) : 'Fri (Rohloff-gear)';
      }

      stageList.push({
        stage: grp.stage,
        mode: mode,
        targetW: tW,
        brake: brk,
        targetLabel: targetLabel,
        avgW: Math.round(avgW),
        steadyW: steadyW,
        peakW: Math.round(peakRawStage),
        best1sW: Math.max(best1sStage, Math.round(peakRawStage)),
        best6sW: best6sStage,
        avgCad: Number(avgCad.toFixed(1)),
        maxCad: Math.round(maxCadStage),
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

    var coreSamples = safeSamples;
    if (type === 'PEAK_6S' || type === 'WINGATE_30' || type === 'ALLOUT_5M') {
      var filteredCore = [];
      for (var cs = 0; cs < n; cs++) {
        var cSes = safeSamples[cs].step_elapsed_s;
        if (cSes === '' || cSes === undefined || cSes === null || Number(cSes) >= -0.05) {
          filteredCore.push(safeSamples[cs]);
        }
      }
      if (filteredCore.length >= 3) coreSamples = filteredCore;
    }
    var corePre = (coreSamples === safeSamples) ? pre : extractTimeAndWatts(coreSamples);
    var nCore = coreSamples.length;
    var activeDuration = nCore > 1 ? corePre.T[nCore - 1] : 0;
    var meanW = activeDuration > 0.05
      ? (corePre.E[nCore - 1] / activeDuration)
      : computeTimeWeightedMeanRange(coreSamples, 0, nCore - 1);

    res.meanWatts = Number(meanW.toFixed(1));
    res.meanWkg = Number((meanW / weight).toFixed(2));
    res.peakWatts = Math.round(maxInList(safeSamples, function (s) { return Number(s.watts) || 0; }));
    res.peakWkg = Number((res.peakWatts / weight).toFixed(2));

    var peakIdx = 0;
    for (var p = 0; p < n; p++) {
      if (pre.w[p] >= res.peakWatts) { peakIdx = p; break; }
    }
    if (n > 0) {
      var pkSample = safeSamples[peakIdx];
      var pkStepS = Number(pkSample.step_elapsed_s);
      if ((type === 'PEAK_6S' || type === 'WINGATE_30') && !isNaN(pkStepS) && pkSample.step_elapsed_s !== '') {
        res.timeToPeakS = Number(Math.max(0.05, pkStepS).toFixed(2));
      } else {
        var pkStage = pkSample.stage;
        var stStartIdx = 0;
        if (pkStage !== undefined && pkStage !== null && pkStage !== '') {
          for (var si0 = 0; si0 <= peakIdx; si0++) {
            if (String(safeSamples[si0].stage) === String(pkStage)) { stStartIdx = si0; break; }
          }
        }
        res.timeToPeakS = Number(Math.max(0, pre.t[peakIdx] - pre.t[stStartIdx]).toFixed(2));
      }
    } else {
      res.timeToPeakS = 0;
    }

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

    if ((type === 'WINGATE_30' || type === 'PEAK_6S') && nCore > 1) {
      var profSamples = coreSamples;
      var bestStgVal = -1;
      var stGroups = {};
      var stKeys = [];
      for (var gi = 0; gi < nCore; gi++) {
        var sk = String(coreSamples[gi].stage || '1');
        if (!stGroups[sk]) { stGroups[sk] = []; stKeys.push(sk); }
        stGroups[sk].push(coreSamples[gi]);
      }
      if (stKeys.length > 1) {
        for (var gk = 0; gk < stKeys.length; gk++) {
          var arrG = stGroups[stKeys[gk]];
          var pkG = maxInList(arrG, function (x) { return Number(x.watts) || 0; });
          if (pkG > bestStgVal && arrG.length >= 3) {
            bestStgVal = pkG;
            profSamples = arrG;
          }
        }
      }
      var profT0 = Number(profSamples[0].timestamp_ms) || 0;
      var binSec = type === 'WINGATE_30' ? 5 : 1;
      var numBins = 6;
      var bins = [];
      for (var b = 0; b < numBins; b++) {
        var bStart = b * binSec;
        var bEnd = (b + 1) * binSec;
        var bW = 0, bCad = 0, bCnt = 0, bMaxW = 0;
        for (var pi = 0; pi < profSamples.length; pi++) {
          var ps = profSamples[pi];
          var relS = profT0 > 0 ? ((Number(ps.timestamp_ms) - profT0) / 1000) : (Number(ps.step_elapsed_s) || 0);
          if (relS >= bStart - 0.04 && (relS < bEnd || (b === numBins - 1 && relS <= bEnd + 0.6))) {
            var pw = Math.max(0, Number(ps.watts) || 0);
            var pc = Math.max(0, Number(ps.cadence_est) || 0);
            bW += pw;
            bCad += pc;
            bCnt++;
            if (pw > bMaxW) bMaxW = pw;
          }
        }
        if (bCnt > 0) {
          var meanBinW = Math.round(bW / bCnt);
          bins.push({
            label: bStart + '–' + bEnd + 's',
            startS: bStart,
            endS: bEnd,
            avgW: meanBinW,
            wkg: Number((meanBinW / weight).toFixed(2)),
            maxW: Math.round(bMaxW),
            avgCad: Math.round(bCad / bCnt)
          });
        }
      }
      res.timeBins = bins;
    }

    if (type === 'WINGATE_30' && nCore > 1) {
      var peak5 = Math.round(computeRollingWindow(coreSamples, 5.0, false, 0, corePre)) || res.peakWatts;
      var corePeakIdx = 0;
      for (var cp = 0; cp < nCore; cp++) {
        if (corePre.w[cp] >= res.peakWatts) { corePeakIdx = cp; break; }
      }
      var totalSpan = corePre.t[nCore - 1] - corePre.t[0];
      var searchAfterSec = Math.max(corePre.t[corePeakIdx] + 3.0, corePre.t[0] + totalSpan * 0.4);
      var min5 = computeRollingWindow(coreSamples, 5.0, true, searchAfterSec, corePre);
      if (res.timeBins && res.timeBins.length >= 4) {
        var maxBinW = maxInList(res.timeBins, function (b) { return b.avgW; });
        var minBinW = res.timeBins[res.timeBins.length - 1].avgW;
        for (var mb = Math.floor(res.timeBins.length / 2); mb < res.timeBins.length; mb++) {
          if (res.timeBins[mb].avgW > 0 && res.timeBins[mb].avgW < minBinW) minBinW = res.timeBins[mb].avgW;
        }
        if (maxBinW > peak5) peak5 = maxBinW;
        if (!(min5 > 0) || min5 > peak5) min5 = minBinW;
      }
      if (!(min5 > 0) || min5 > peak5) min5 = peak5;
      res.wingatePeak5s = Math.round(peak5);
      res.wingateMin5s = Math.round(min5);
      res.powerDropW = Math.max(0, Math.round(peak5 - min5));
      res.powerDropWkg = Number((res.powerDropW / weight).toFixed(2));
      var dropSpanS = Math.max(5, (totalSpan || 30) - Math.min(8, res.timeToPeakS || 2));
      res.fatigueRateWs = Number((res.powerDropW / dropSpanS).toFixed(1));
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
    if ((type === 'PEAK_6S' || type === 'WINGATE_30') && res.stages && res.stages.length >= 1) {
      res.sprintCount = res.stages.length;
      var bestSprint6s = 0;
      var bestSprintIdx = 1;
      for (var si = 0; si < res.stages.length; si++) {
        var stItem = res.stages[si];
        var candW = type === 'PEAK_6S' ? (stItem.best6sW || stItem.avgW) : stItem.avgW;
        if (candW > bestSprint6s) {
          bestSprint6s = candW;
          bestSprintIdx = stItem.stage;
        }
      }
      if (type === 'PEAK_6S' && bestSprint6s > 0) {
        res.bestSprintMeanW = bestSprint6s;
        res.bestSprintMeanWkg = Number((bestSprint6s / weight).toFixed(2));
        res.bestSprintNum = bestSprintIdx;
      }
    }
    return res;
  }

  function renderStagesTableHtml(stages, summary) {
    if (summary && summary.testType === 'WINGATE_30' && summary.timeBins && summary.timeBins.length >= 2 && (!stages || stages.length < 2)) {
      var refPeak = summary.wingatePeak5s || summary.peakWatts || 1;
      var wHtml = '<div style="margin-top:0.65rem; overflow-x:auto;">' +
        '<table style="font-size:0.81rem;"><thead><tr>' +
        '<th>5s Interval</th><th>Gns. Effekt</th><th>Relativ</th><th>Maks i 5s</th><th>Kadence</th><th>% af Peak (5s)</th>' +
        '</tr></thead><tbody>';
      for (var wb = 0; wb < summary.timeBins.length; wb++) {
        var bin = summary.timeBins[wb];
        var pct = Math.min(100, Math.round((bin.avgW / refPeak) * 100));
        wHtml += '<tr>' +
          '<td><strong>' + escapeHtml(bin.label) + '</strong></td>' +
          '<td><strong style="color:var(--watt);">' + bin.avgW + ' W</strong></td>' +
          '<td>' + bin.wkg + ' W/kg</td>' +
          '<td>' + bin.maxW + ' W</td>' +
          '<td>' + bin.avgCad + ' RPM</td>' +
          '<td>' + pct + ' %</td>' +
          '</tr>';
      }
      wHtml += '</tbody></table></div>';
      return wHtml;
    }
    if (!stages || stages.length < 2) return '';
    var isPerfSeries = stages[0] && stages[0].mode === 'PERF';
    if (isPerfSeries) {
      var bestPeak = 0;
      for (var bp = 0; bp < stages.length; bp++) {
        if ((stages[bp].peakW || 0) > bestPeak) bestPeak = stages[bp].peakW;
      }
      var sHtml = '<div style="margin-top:0.65rem; overflow-x:auto;">' +
        '<table style="font-size:0.82rem;"><thead><tr>' +
        '<th>Sprint</th><th>Belastning</th><th>Peak Watt</th><th>Sprint Gns. (6s/30s)</th><th>Maks / Gns RPM</th><th>Puls</th>' +
        '</tr></thead><tbody>';
      for (var j = 0; j < stages.length; j++) {
        var sp = stages[j];
        var isBest = (sp.peakW || 0) >= bestPeak && bestPeak > 0;
        var meanSprint = sp.best6sW && sp.durationS <= 10 ? sp.best6sW : sp.avgW;
        sHtml += '<tr' + (isBest ? ' style="background:rgba(34,197,94,0.10);"' : '') + '>' +
          '<td><strong>Sprint #' + escapeHtml(String(sp.stage)) + '</strong> (' + sp.durationS + 's)' + (isBest ? ' &#9733;' : '') + '</td>' +
          '<td>' + escapeHtml(sp.targetLabel || 'Fri') + '</td>' +
          '<td><strong style="color:var(--peak);">' + (sp.peakW || sp.avgW) + ' W</strong></td>' +
          '<td><strong>' + meanSprint + ' W</strong></td>' +
          '<td>' + (sp.maxCad || Math.round(sp.avgCad)) + ' / ' + sp.avgCad + ' RPM</td>' +
          '<td>' + (sp.avgHr > 0 ? (sp.avgHr + ' BPM') : '--') + '</td>' +
          '</tr>';
      }
      sHtml += '</tbody></table></div>';
      return sHtml;
    }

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
      var dropTxt = summary.powerDropW !== undefined ? (' (−' + summary.powerDropW + ' W)') : '';
      items.push({ k: 'Peak Power (Max / 5s)', v: summary.peakWatts + ' / ' + summary.wingatePeak5s + ' W' });
      items.push({ k: 'Peak Relativ', v: summary.peakWkg + ' W/kg' });
      items.push({ k: '30s Mean Power', v: summary.meanWatts + ' W (' + summary.meanWkg + ' W/kg)' });
      items.push({ k: 'Min Power (Sidste 5s)', v: summary.wingateMin5s + ' W' });
      items.push({ k: 'Fatigue Index', v: summary.fatigueIndexPct + ' %' + dropTxt });
      items.push({ k: 'Udmattelse / Arbejde', v: (summary.fatigueRateWs ? ('−' + summary.fatigueRateWs + ' W/s • ') : '') + summary.totalKj + ' kJ' });
    } else if (summary.testType === 'PEAK_6S') {
      var mean6W = summary.best6sW > 0 ? summary.best6sW : summary.meanWatts;
      var mean6Wkg = Number((mean6W / (summary.athleteWeight || 75)).toFixed(2));
      items.push({ k: 'Bedste Peak Power', v: summary.peakWatts + ' W (' + summary.peakWkg + ' W/kg)' });
      items.push({ k: 'Bedste 6s Gns.', v: mean6W + ' W (' + mean6Wkg + ' W/kg)' });
      if (summary.sprintCount && summary.sprintCount > 1) {
        items.push({ k: 'Antal Sprinter', v: summary.sprintCount + ' stk (Bedst: #' + (summary.bestSprintNum || 1) + ')' });
      } else {
        items.push({ k: 'Tid til Peak', v: summary.timeToPeakS + ' sek' });
      }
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
