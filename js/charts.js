(function () {
  window.SRM = window.SRM || {};
  var el = window.SRM.utils.el;
  var maxInList = window.SRM.utils.maxInList;
  var formatTime = window.SRM.utils.formatTime;

  function updateTargetAccuracyUI(state) {
    var box = el('targetAccuracyBox');
    if (state.mode !== 'ERG') {
      box.style.display = 'none';
      return;
    }
    box.style.display = 'flex';

    var diff = state.wattsDisplay - state.targetWatts;
    var sign = diff > 0 ? '+' : '';
    el('targetDiffText').textContent = state.connected ? (sign + diff + ' W') : '-- W';

    var clamped = Math.max(-40, Math.min(40, diff));
    var pct = 50 + (clamped / 40) * 44;
    var needle = el('targetNeedle');
    needle.style.left = pct + '%';

    var absDiff = Math.abs(diff);
    var tol = Math.max(8, state.targetWatts * 0.05);
    if (!state.connected || state.cadence < 15) {
      needle.style.background = '#64748b';
      el('targetDiffText').style.color = '#94a3b8';
    } else if (absDiff <= tol) {
      needle.style.background = '#4ade80';
      el('targetDiffText').style.color = '#4ade80';
    } else if (absDiff <= tol * 2.2) {
      needle.style.background = '#f59e0b';
      el('targetDiffText').style.color = '#f59e0b';
    } else {
      needle.style.background = '#ef4444';
      el('targetDiffText').style.color = '#ef4444';
    }
  }

  function drawLiveChart(targetCanvas, series, showTargetBand, state) {
    if (!targetCanvas) return;
    var c = targetCanvas.getContext('2d');
    var w = targetCanvas.width, h = targetCanvas.height;
    c.clearRect(0, 0, w, h);

    var maxSeriesW = maxInList(series || [], function (d) { return Math.max(d.w || 0, d.t || 0); });
    var ergRef = (showTargetBand && state && state.mode === 'ERG') ? state.targetWatts * 1.35 : 0;
    var maxW = Math.max(280, ergRef, maxSeriesW * 1.15);

    function yForW(val) { return h - (val / maxW) * (h - 24) - 12; }

    c.strokeStyle = '#1e293b';
    c.fillStyle = '#64748b';
    c.font = '12px system-ui, sans-serif';
    c.lineWidth = 1;
    for (var i = 1; i <= 4; i++) {
      var wVal = Math.round((maxW / 4) * i);
      var y = yForW(wVal);
      c.beginPath(); c.moveTo(0, y); c.lineTo(w, y); c.stroke();
      c.fillText(wVal + ' W', 8, Math.max(14, y - 4));
    }

    if (showTargetBand && state && state.mode === 'ERG' && state.targetWatts > 0) {
      var tol = Math.max(8, state.targetWatts * 0.05);
      var yTop = yForW(state.targetWatts + tol);
      var yBot = yForW(Math.max(0, state.targetWatts - tol));
      var yMid = yForW(state.targetWatts);

      c.fillStyle = 'rgba(74, 222, 128, 0.10)';
      c.fillRect(0, yTop, w, Math.max(2, yBot - yTop));

      c.save();
      c.strokeStyle = 'rgba(248, 250, 252, 0.75)';
      if (c.setLineDash) c.setLineDash([7, 6]);
      c.lineWidth = 1.5;
      c.beginPath(); c.moveTo(0, yMid); c.lineTo(w, yMid); c.stroke();
      c.restore();

      c.fillStyle = '#e2e8f0';
      c.fillText('Mål ' + state.targetWatts + ' W', w - 98, Math.max(14, yMid - 6));
    }

    if (!series || series.length < 2) return;

    var hasTargetHistory = false;
    for (var k = 0; k < series.length; k++) {
      if (series[k].t > 0) { hasTargetHistory = true; break; }
    }
    if (hasTargetHistory) {
      c.save();
      c.strokeStyle = 'rgba(245, 158, 11, 0.55)';
      if (c.setLineDash) c.setLineDash([4, 4]);
      c.lineWidth = 1.5;
      c.beginPath();
      for (var j = 0; j < series.length; j++) {
        var xt = (j / (series.length - 1)) * w;
        var yt = yForW(series[j].t || 0);
        if (j === 0) c.moveTo(xt, yt); else c.lineTo(xt, yt);
      }
      c.stroke();
      c.restore();
    }

    // Watt-kurve
    c.strokeStyle = '#38bdf8';
    c.lineWidth = 2.6;
    c.beginPath();
    for (var m = 0; m < series.length; m++) {
      var xw = (m / (series.length - 1)) * w;
      var yw = yForW(series[m].w);
      if (m === 0) c.moveTo(xw, yw); else c.lineTo(xw, yw);
    }
    c.stroke();

    // Kadence-kurve
    c.strokeStyle = '#4ade80';
    c.lineWidth = 1.8;
    c.beginPath();
    for (var n = 0; n < series.length; n++) {
      var xc = (n / (series.length - 1)) * w;
      var yc = h - (Math.min(200, series[n].c) / 200) * (h - 24) - 12;
      if (n === 0) c.moveTo(xc, yc); else c.lineTo(xc, yc);
    }
    c.stroke();

    // Puls-kurve (Rød #fb7185, skala 40-220 BPM)
    var lastValidHr = 0;
    for (var hi = 0; hi < series.length; hi++) {
      if ((Number(series[hi].hr) || 0) >= 35) lastValidHr = Number(series[hi].hr);
    }
    if (lastValidHr >= 35) {
      c.strokeStyle = '#fb7185';
      c.lineWidth = 2.1;
      c.beginPath();
      var startedHr = false;
      var lastYh = 20;
      for (var hIdx = 0; hIdx < series.length; hIdx++) {
        var hrVal = Number(series[hIdx].hr) || 0;
        if (hrVal < 35) continue;
        var xh = (hIdx / (series.length - 1)) * w;
        var normHr = Math.max(0, Math.min(1, (hrVal - 40) / 180));
        var yh = h - normHr * (h - 24) - 12;
        lastYh = yh;
        if (!startedHr) { c.moveTo(xh, yh); startedHr = true; }
        else { c.lineTo(xh, yh); }
      }
      c.stroke();
      c.fillStyle = '#fb7185';
      c.fillText('♥ ' + Math.round(lastValidHr) + ' BPM', w - 92, Math.max(28, Math.min(h - 10, lastYh - 6)));
    }

    // Markør-streger
    for (var mk = 0; mk < series.length; mk++) {
      if (series[mk].marker) {
        var xm = (mk / (series.length - 1)) * w;
        c.strokeStyle = 'rgba(244, 63, 94, 0.85)';
        c.lineWidth = 1.5;
        c.beginPath(); c.moveTo(xm, 0); c.lineTo(xm, h); c.stroke();
      }
    }
  }

  function drawStepStaircase(stepCanvas, state) {
    var wrap = el('stepVisualWrap');
    var show = (state.mode === 'ERG') && (state.stepActive || state.stepPreview);
    wrap.style.display = show ? 'block' : 'none';
    if (!show || !stepCanvas) return;

    var startW = Number(el('stepStart').value) || 100;
    var incW = Number(el('stepInc').value) || 30;
    var durS = Math.max(5, Number(el('stepDur').value) || 180);
    var count = Math.max(2, Math.min(20, Math.max(Number(el('stepCount').value) || 7, state.stepStage)));

    var steps = [];
    for (var i = 0; i < count; i++) steps.push(startW + i * incW);
    var maxStepW = maxInList(steps) * 1.15;

    var c = stepCanvas.getContext('2d');
    var w = stepCanvas.width, h = stepCanvas.height;
    c.clearRect(0, 0, w, h);

    var padX = 10, padBottom = 18, padTop = 18;
    var usableW = w - padX * 2;
    var usableH = h - padTop - padBottom;
    var colW = usableW / count;

    for (var idx = 0; idx < steps.length; idx++) {
      var wVal = steps[idx];
      var stageNum = idx + 1;
      var barH = Math.max(10, (wVal / maxStepW) * usableH);
      var x = padX + idx * colW + 3;
      var bw = Math.max(8, colW - 6);
      var y = h - padBottom - barH;

      var isDone = state.stepActive && stageNum < state.stepStage;
      var isCurrent = state.stepActive && stageNum === state.stepStage;

      c.fillStyle = isDone
        ? 'rgba(56, 189, 248, 0.32)'
        : isCurrent
          ? 'rgba(56, 189, 248, 0.20)'
          : 'rgba(51, 65, 85, 0.45)';
      c.fillRect(x, y, bw, barH);

      if (isCurrent) {
        var prog = Math.min(1, state.stepSecElapsedInStage / durS);
        c.fillStyle = 'rgba(74, 222, 128, 0.45)';
        c.fillRect(x, y, bw * prog, barH);
      }

      c.strokeStyle = isCurrent ? '#4ade80' : (isDone ? '#38bdf8' : '#475569');
      c.lineWidth = isCurrent ? 2 : 1;
      c.strokeRect(x, y, bw, barH);

      c.fillStyle = isCurrent ? '#f8fafc' : '#94a3b8';
      c.font = isCurrent ? 'bold 12px system-ui, sans-serif' : '11px system-ui, sans-serif';
      c.textAlign = 'center';
      c.fillText(wVal + 'W', x + bw / 2, Math.max(12, y - 4));

      c.fillStyle = '#64748b';
      c.font = '10px system-ui, sans-serif';
      c.fillText('T' + stageNum, x + bw / 2, h - 4);
    }
    c.textAlign = 'left';

    if (!state.stepActive) {
      var totalProtSec = count * durS;
      var purp = el('stepPurpose').value === 'MAX' ? 'Max-trappe (inkl. Wmax)' : 'Submax-trappe';
      el('stepBannerInfo').textContent =
        purp + ': ' + count + ' trin á ' + formatTime(durS) + ' (Total ' + formatTime(totalProtSec) + ' • ' + startW + ' W → ' + steps[steps.length - 1] + ' W)';
    }
  }

  window.SRM.charts = {
    updateTargetAccuracyUI: updateTargetAccuracyUI,
    drawLiveChart: drawLiveChart,
    drawStepStaircase: drawStepStaircase
  };
})();
