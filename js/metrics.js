(function () {
  window.SRM = window.SRM || {};
  var escapeHtml = window.SRM.utils.escapeHtml;

  function getDomain() {
    var d = window.SRM && window.SRM.harness && window.SRM.harness.domain;
    if (!d) throw new Error('SRM domain harness er ikke indlæst endnu.');
    return d;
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
    var weight = (summary && summary.athleteWeight) || 75;
    if (isPerfSeries) {
      var bestPeak = 0;
      for (var bp = 0; bp < stages.length; bp++) {
        if ((stages[bp].peakW || 0) > bestPeak) bestPeak = stages[bp].peakW;
      }
      var sHtml = '<div style="margin-top:0.65rem; overflow-x:auto;">' +
        '<table style="font-size:0.81rem;"><thead><tr>' +
        '<th>Sprint (Klik for visning)</th><th>Belastning</th><th>Peak Watt</th><th>Sprint Gns. (6s/30s)</th><th>Relativ (Peak / Gns)</th><th>Tid til Peak</th><th>Maks / Gns RPM</th>' +
        '</tr></thead><tbody>';
      for (var j = 0; j < stages.length; j++) {
        var sp = stages[j];
        var isBest = (sp.peakW || 0) >= bestPeak && bestPeak > 0;
        var pkVal = sp.peakW || sp.avgW;
        var meanSprint = sp.best6sW && sp.durationS <= 10 ? sp.best6sW : sp.avgW;
        var pkWkg = sp.peakWkg !== undefined ? sp.peakWkg : Number((pkVal / weight).toFixed(2));
        var mnWkg = sp.meanWkg !== undefined ? sp.meanWkg : Number((meanSprint / weight).toFixed(2));
        var ttpTxt = sp.timeToPeakS ? (sp.timeToPeakS + ' s') : '--';
        sHtml += '<tr class="sprint-select-row" data-sprint-stage="' + escapeHtml(String(sp.stage)) + '" style="cursor:pointer;' + (isBest ? ' background:rgba(34,197,94,0.10);' : '') + '" title="Klik for at fokusere grafen på Sprint #' + escapeHtml(String(sp.stage)) + '">' +
          '<td><strong>Sprint #' + escapeHtml(String(sp.stage)) + '</strong> (' + sp.durationS + 's)' + (isBest ? ' &#9733;' : '') + '</td>' +
          '<td>' + escapeHtml(sp.targetLabel || 'Fri') + '</td>' +
          '<td><strong style="color:var(--warn);">' + pkVal + ' W</strong></td>' +
          '<td><strong style="color:var(--watt);">' + meanSprint + ' W</strong></td>' +
          '<td>' + pkWkg + ' / ' + mnWkg + ' W/kg</td>' +
          '<td>' + ttpTxt + '</td>' +
          '<td>' + (sp.maxCad || Math.round(sp.avgCad)) + ' / ' + sp.avgCad + ' RPM</td>' +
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
    filterSprintActiveWindow: function (subSamples, nominalDurSec) {
      return getDomain().filterSprintActiveWindow(subSamples, nominalDurSec);
    },
    computeSingleSprintProfile: function (stageSamples, type, weight) {
      return getDomain().computeSingleSprintProfile(stageSamples, type, weight);
    },
    computeTimeWeightedMeanRange: function (samples, startIdx, endIdx) {
      return getDomain().computeTimeWeightedMeanRange(samples, startIdx, endIdx);
    },
    computeRollingBest: function (samples, windowSec) {
      return getDomain().computeRollingBest(samples, windowSec);
    },
    computeTotalKj: function (samples, precomputed) {
      return getDomain().computeTotalKj(samples, precomputed);
    },
    computeProtocolSummary: function (samples, meta) {
      return getDomain().computeProtocolSummary(samples, meta);
    },
    renderSummaryCardsHtml: renderSummaryCardsHtml,
    renderStagesTableHtml: renderStagesTableHtml
  };
})();
