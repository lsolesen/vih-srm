(function () {
  window.SRM = window.SRM || {};
  var el = window.SRM.utils.el;
  var maxInList = window.SRM.utils.maxInList;
  var formatTime = window.SRM.utils.formatTime;

  var paletteCache = null;
  var rafLivePending = false;
  var latestLiveArgs = null;

  function invalidateThemeCache() {
    paletteCache = null;
  }

  function getPalette() {
    if (paletteCache) return paletteCache;
    var cs = null;
    try { cs = getComputedStyle(document.documentElement); } catch (e) {}
    function pick(name, fb) {
      if (!cs) return fb;
      var v = cs.getPropertyValue(name).trim();
      return v || fb;
    }
    paletteCache = {
      gridLine: pick('--grid-line', '#1e293b'),
      mutedStrong: pick('--muted-strong', '#64748b'),
      muted: pick('--muted', '#94a3b8'),
      targetLine: pick('--target-line', 'rgba(248, 250, 252, 0.75)'),
      text: pick('--text', '#f8fafc'),
      border: pick('--border', '#475569'),
      watt: pick('--watt', '#38bdf8'),
      cad: pick('--cad', '#4ade80'),
      hr: pick('--hr', '#fb7185'),
      warn: pick('--warn', '#f59e0b'),
      bad: pick('--bad', '#ef4444')
    };
    return paletteCache;
  }

  function prepareCanvas(targetCanvas, fallbackW, fallbackH) {
    var c = targetCanvas.getContext('2d');
    var cssW = targetCanvas.clientWidth;
    var cssH = targetCanvas.clientHeight;
    if (cssW > 40 && cssH > 30) {
      var dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      var physW = Math.round(cssW * dpr);
      var physH = Math.round(cssH * dpr);
      if (targetCanvas.width !== physW || targetCanvas.height !== physH) {
        targetCanvas.width = physW;
        targetCanvas.height = physH;
      }
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      return { ctx: c, w: cssW, h: cssH };
    }
    var fw = targetCanvas.width || fallbackW || 1140;
    var fh = targetCanvas.height || fallbackH || 290;
    c.setTransform(1, 0, 0, 1, 0, 0);
    return { ctx: c, w: fw, h: fh };
  }

  function updateTargetAccuracyUI(state) {
    var box = el('targetAccuracyBox');
    if (state.mode !== 'ERG') {
      box.style.display = 'none';
      return;
    }
    box.style.display = 'flex';
    var pal = getPalette();

    var diff = state.wattsDisplay - state.targetWatts;
    var sign = diff > 0 ? '+' : '';
    el('targetDiffText').textContent = state.connected ? (sign + diff + ' W') : '-- W';

    var clamped = Math.max(-40, Math.min(40, diff));
    var pct = 50 + (clamped / 40) * 44;
    var needle = el('targetNeedle');
    needle.style.left = pct + '%';

    var absDiff = Math.abs(diff);
    var dbPct = (state.stepActive || state.workoutActive) ? 3.0 : (Number(state.ergDeadbandPct) || 5.0);
    var tol = Math.max(5, Math.round(state.targetWatts * (dbPct / 100)));
    if (!state.connected || state.cadence < 15) {
      needle.style.background = pal.mutedStrong;
      el('targetDiffText').style.color = pal.muted;
    } else if (absDiff <= tol) {
      needle.style.background = pal.cad;
      el('targetDiffText').style.color = pal.cad;
    } else if (absDiff <= tol * 2.2) {
      needle.style.background = pal.warn;
      el('targetDiffText').style.color = pal.warn;
    } else {
      needle.style.background = pal.bad;
      el('targetDiffText').style.color = pal.bad;
    }
  }

  function drawLiveChart(targetCanvas, series, showTargetBand, state) {
    if (!targetCanvas) return;
    var surf = prepareCanvas(targetCanvas, 1140, 290);
    var c = surf.ctx, w = surf.w, h = surf.h;
    var pal = getPalette();
    c.clearRect(0, 0, w, h);

    var maxSeriesW = maxInList(series || [], function (d) { return Math.max(d.w || 0, d.t || 0); });
    var ergRef = (showTargetBand && state && state.mode === 'ERG') ? state.targetWatts * 1.35 : 0;
    var maxW = Math.max(280, ergRef, maxSeriesW * 1.15);

    function yForW(val) { return h - (val / maxW) * (h - 24) - 12; }

    c.strokeStyle = pal.gridLine;
    c.fillStyle = pal.mutedStrong;
    c.font = '12px system-ui, sans-serif';
    c.lineWidth = 1;
    for (var i = 1; i <= 4; i++) {
      var wVal = Math.round((maxW / 4) * i);
      var y = yForW(wVal);
      c.beginPath(); c.moveTo(0, y); c.lineTo(w, y); c.stroke();
      c.fillText(wVal + ' W', 8, Math.max(14, y - 4));
    }

    if (showTargetBand && state && state.mode === 'ERG' && state.targetWatts > 0) {
      var isLightTheme = document.documentElement.getAttribute('data-theme') === 'light';
      var bandPct = (state.stepActive || state.workoutActive) ? 3.0 : (Number(state.ergDeadbandPct) || 5.0);
      var tol = Math.max(5, Math.round(state.targetWatts * (bandPct / 100)));
      var upperW = state.targetWatts + tol;
      var lowerW = Math.max(0, state.targetWatts - tol);
      var yTop = yForW(upperW);
      var yBot = yForW(lowerW);
      var yMid = yForW(state.targetWatts);
      var bandH = Math.max(4, yBot - yTop);

      // Tydeligt grønt Ro-bånd i både Dark Mode og Light Mode
      c.fillStyle = isLightTheme ? 'rgba(22, 163, 74, 0.17)' : 'rgba(34, 197, 94, 0.22)';
      c.fillRect(0, yTop, w, bandH);

      // Tydelige øvre og nedre kantlinjer på Ro-båndet
      c.save();
      c.strokeStyle = isLightTheme ? 'rgba(22, 163, 74, 0.72)' : 'rgba(74, 222, 128, 0.78)';
      if (c.setLineDash) c.setLineDash([5, 5]);
      c.lineWidth = 1.35;
      c.beginPath();
      c.moveTo(0, yTop); c.lineTo(w, yTop);
      c.moveTo(0, yBot); c.lineTo(w, yBot);
      c.stroke();

      // Højkontrast mål-centerlinje i midten af båndet
      c.strokeStyle = isLightTheme ? 'rgba(15, 23, 42, 0.88)' : 'rgba(248, 250, 252, 0.94)';
      if (c.setLineDash) c.setLineDash([9, 5]);
      c.lineWidth = 2.0;
      c.beginPath();
      c.moveTo(0, yMid); c.lineTo(w, yMid);
      c.stroke();
      c.restore();

      // Kontrast-pille til højre med Mål-Watt og aktivt Ro-bånd (±W / ±%)
      var bandLabel = 'Mål ' + state.targetWatts + ' W (±' + tol + ' W)';
      c.font = '700 11.5px system-ui, sans-serif';
      var lblW = c.measureText(bandLabel).width + 14;
      var lblH = 19;
      var lblX = Math.max(8, w - lblW - 8);
      var lblY = Math.max(4, Math.min(h - lblH - 4, yTop - lblH - 3));
      c.fillStyle = isLightTheme ? 'rgba(255, 255, 255, 0.92)' : 'rgba(15, 23, 42, 0.90)';
      c.fillRect(lblX, lblY, lblW, lblH);
      c.strokeStyle = isLightTheme ? '#16a34a' : '#4ade80';
      c.lineWidth = 1.3;
      c.strokeRect(lblX, lblY, lblW, lblH);
      c.fillStyle = isLightTheme ? '#15803d' : '#86efac';
      c.fillText(bandLabel, lblX + 7, lblY + 13.5);
    }

    if (!series || series.length === 0) return;
    if (series.length === 1) {
      if (series[0].marker) {
        var m0 = typeof series[0].marker === 'string' ? String(series[0].marker).split('@')[0] : 'M1';
        c.strokeStyle = 'rgba(244, 63, 94, 0.9)';
        c.lineWidth = 1.8;
        c.beginPath(); c.moveTo(w - 24, 18); c.lineTo(w - 24, h); c.stroke();
        c.fillStyle = '#e11d48';
        c.fillRect(w - 42, 2, 36, 16);
        c.fillStyle = '#ffffff';
        c.font = 'bold 11px system-ui, sans-serif';
        c.fillText(m0, w - 34, 14);
      }
      return;
    }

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

    c.strokeStyle = pal.watt;
    c.lineWidth = 2.5;
    c.lineJoin = 'round';
    c.beginPath();
    for (var m = 0; m < series.length; m++) {
      var xw = (m / (series.length - 1)) * w;
      var yw = yForW(series[m].w);
      if (m === 0) c.moveTo(xw, yw); else c.lineTo(xw, yw);
    }
    c.stroke();

    c.strokeStyle = pal.cad;
    c.lineWidth = 1.8;
    c.beginPath();
    for (var n = 0; n < series.length; n++) {
      var xc = (n / (series.length - 1)) * w;
      var yc = h - (Math.min(200, series[n].c) / 200) * (h - 24) - 12;
      if (n === 0) c.moveTo(xc, yc); else c.lineTo(xc, yc);
    }
    c.stroke();

    var lastValidHr = 0;
    for (var hi = 0; hi < series.length; hi++) {
      if ((Number(series[hi].hr) || 0) >= 35) lastValidHr = Number(series[hi].hr);
    }
    if (lastValidHr >= 35 && (!showTargetBand || !state || state.showHr)) {
      c.strokeStyle = pal.hr;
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
      c.fillStyle = pal.hr;
      c.fillText('♥ ' + Math.round(lastValidHr) + ' BPM', w - 92, Math.max(28, Math.min(h - 10, lastYh - 6)));
    }

    var markerIdx = 0;
    for (var mk = 0; mk < series.length; mk++) {
      if (series[mk].marker) {
        markerIdx++;
        var xm = series.length > 1 ? (mk / (series.length - 1)) * w : (w - 20);
        c.save();
        c.strokeStyle = 'rgba(244, 63, 94, 0.9)';
        if (c.setLineDash) c.setLineDash([4, 3]);
        c.lineWidth = 1.8;
        c.beginPath(); c.moveTo(xm, 18); c.lineTo(xm, h); c.stroke();
        c.restore();

        var mText = typeof series[mk].marker === 'string'
          ? String(series[mk].marker).split('@')[0]
          : ('M' + markerIdx);
        c.font = 'bold 11px system-ui, sans-serif';
        var tw = c.measureText(mText).width;
        var bw = tw + 10;
        var bx = Math.max(2, Math.min(w - bw - 2, xm - bw / 2));
        c.fillStyle = '#e11d48';
        c.fillRect(bx, 2, bw, 16);
        c.fillStyle = '#ffffff';
        c.fillText(mText, bx + 5, 14);
      }
    }
  }

  function scheduleLiveChartDraw(targetCanvas, series, showTargetBand, state) {
    latestLiveArgs = [targetCanvas, series, showTargetBand, state];
    if (rafLivePending) return;
    rafLivePending = true;
    var raf = window.requestAnimationFrame || function (cb) { return setTimeout(cb, 16); };
    raf(function () {
      rafLivePending = false;
      if (latestLiveArgs) {
        drawLiveChart(latestLiveArgs[0], latestLiveArgs[1], latestLiveArgs[2], latestLiveArgs[3]);
      }
    });
  }

  function getStageLiveMeanW(state, stageNum) {
    var acc = state.stageLiveStats && state.stageLiveStats[stageNum];
    if (!acc) return null;
    if (acc.dt > 0.4) return Math.round(acc.e / acc.dt);
    if (acc.n >= 3) return Math.round(acc.sum / acc.n);
    return null;
  }

  function drawStageAvgPill(c, midX, yCenter, maxWidth, text, borderColor, textColor, isRider) {
    var fontPx = isRider ? 14 : 11.5;
    c.font = '800 ' + fontPx + 'px system-ui, sans-serif';
    var tw = c.measureText(text).width;
    var padH = isRider ? 8 : 6;
    var boxW = Math.min(maxWidth - 4, tw + padH * 2);
    if (boxW < 26) return;
    var boxH = isRider ? 23 : 18;
    var bx = midX - boxW / 2;
    var by = yCenter - boxH / 2;
    c.fillStyle = 'rgba(15, 23, 42, 0.86)';
    c.fillRect(bx, by, boxW, boxH);
    c.strokeStyle = borderColor;
    c.lineWidth = 1.4;
    c.strokeRect(bx, by, boxW, boxH);
    c.fillStyle = textColor;
    c.textAlign = 'center';
    c.fillText(text, midX, by + boxH - (isRider ? 5.5 : 4.5));
  }

  function drawStepStaircase(stepCanvas, state) {
    var wrap = el('stepVisualWrap');
    var hasLastCompletedStep = Boolean(!state.stepActive && state.activeTab === 'STEP' && state.lastCompletedStepStages);
    var show = (state.mode === 'ERG') && (state.stepActive || (state.activeTab === 'STEP' && (state.stepPreview || hasLastCompletedStep)));
    wrap.style.display = show ? 'block' : 'none';
    if (!show || !stepCanvas) return;

    var isRider = document.body.classList.contains('rider-mode');
    var pal = getPalette();
    var startW = Number(el('stepStart').value) || 100;
    var incW = Number(el('stepInc').value) || 30;
    var durS = Math.max(5, Number(el('stepDur').value) || 180);
    var count = Math.max(2, Math.min(20, Math.max(Number(el('stepCount').value) || 7, state.stepStage)));

    var steps = [];
    for (var i = 0; i < count; i++) steps.push(startW + i * incW);
    var maxStepW = maxInList(steps) * 1.18;

    var surf = prepareCanvas(stepCanvas, 1140, isRider ? 168 : 132);
    var c = surf.ctx, w = surf.w, h = surf.h;
    c.clearRect(0, 0, w, h);

    var padX = 10;
    var padBottom = isRider ? 28 : 22;
    var padTop = isRider ? 24 : 20;
    var usableW = w - padX * 2;
    var usableH = Math.max(36, h - padTop - padBottom);
    var colW = usableW / count;

    for (var idx = 0; idx < steps.length; idx++) {
      var wVal = steps[idx];
      var stageNum = idx + 1;
      var barH = Math.max(18, (wVal / maxStepW) * usableH);
      var x = padX + idx * colW + 3;
      var bw = Math.max(8, colW - 6);
      var y = h - padBottom - barH;
      var midX = x + bw / 2;

      var isDone = state.stepActive
        ? (stageNum < state.stepStage)
        : Boolean(hasLastCompletedStep && state.stageLiveStats && state.stageLiveStats[stageNum] && state.stageLiveStats[stageNum].dt >= 3);
      var isCurrent = state.stepActive && stageNum === state.stepStage;

      c.fillStyle = isDone
        ? 'rgba(56, 189, 248, 0.30)'
        : isCurrent
          ? 'rgba(56, 189, 248, 0.18)'
          : 'rgba(100, 116, 139, 0.22)';
      c.fillRect(x, y, bw, barH);

      if (isCurrent) {
        var prog = Math.min(1, state.stepSecElapsedInStage / durS);
        c.fillStyle = 'rgba(34, 197, 94, 0.42)';
        c.fillRect(x, y, bw * prog, barH);
      }

      c.strokeStyle = isCurrent ? pal.cad : (isDone ? pal.watt : pal.border);
      c.lineWidth = isCurrent ? (isRider ? 2.8 : 2.2) : (isDone ? 1.5 : 1);
      c.strokeRect(x, y, bw, barH);

      c.fillStyle = isCurrent ? pal.text : pal.muted;
      var topPx = isRider ? (isCurrent ? 15 : 13) : (isCurrent ? 12.5 : 11);
      c.font = (isCurrent ? '800 ' : '600 ') + topPx + 'px system-ui, sans-serif';
      c.textAlign = 'center';
      c.fillText(wVal + 'W', midX, Math.max(topPx, y - 5));

      // Vis opnået gennemsnitswatt direkte inde i overståede (og aktivt) trin!
      var stageAvg = getStageLiveMeanW(state, stageNum);
      if (isDone && stageAvg !== null && bw >= 42 && barH >= 22) {
        var onTarget = Math.abs(stageAvg - wVal) <= Math.max(4, wVal * 0.035);
        var avgTxt = bw >= (isRider ? 96 : 80) ? ('✓ ' + stageAvg + ' W') : (stageAvg + 'W');
        drawStageAvgPill(
          c,
          midX,
          y + barH / 2,
          bw,
          avgTxt,
          onTarget ? pal.cad : pal.watt,
          onTarget ? '#4ade80' : '#7dd3fc',
          isRider
        );
      } else if (isCurrent && stageAvg !== null && state.stepSecElapsedInStage >= 5 && bw >= 52 && barH >= 26) {
        var liveTxt = bw >= (isRider ? 105 : 88) ? ('Gns ' + stageAvg + ' W') : ('~' + stageAvg + 'W');
        drawStageAvgPill(c, midX, y + barH / 2, bw, liveTxt, pal.cad, '#e2e8f0', isRider);
      }

      c.fillStyle = isCurrent ? pal.cad : pal.mutedStrong;
      var botPx = isRider ? 13 : 10.5;
      c.font = (isCurrent ? '800 ' : '600 ') + botPx + 'px system-ui, sans-serif';
      var botLbl = (isDone && stageAvg !== null && barH < 22) ? ('T' + stageNum + ': ' + stageAvg + 'W') : ('T' + stageNum);
      c.fillText(botLbl, midX, h - (isRider ? 7 : 5));
    }
    c.textAlign = 'left';

    if (!state.stepActive && !hasLastCompletedStep) {
      var totalProtSec = count * durS;
      var purp = el('stepPurpose').value === 'MAX' ? 'Max-trappe (inkl. Wmax)' : 'Submax-trappe';
      el('stepBannerInfo').textContent =
        purp + ': ' + count + ' trin á ' + formatTime(durS) + ' (Total ' + formatTime(totalProtSec) + ' • ' + startW + ' W → ' + steps[steps.length - 1] + ' W)';
    }
  }

  function drawWorkoutProfile(stepCanvas, state) {
    var wrap = el('stepVisualWrap');
    var wk = state.loadedWorkout;
    var show = Boolean(wk && wk.blocks && wk.blocks.length > 0 && (state.workoutActive || state.activeTab === 'IMPORT'));
    if (!show) return false;
    wrap.style.display = 'block';
    if (!stepCanvas) return true;

    var isRider = document.body.classList.contains('rider-mode');
    var pal = getPalette();
    var blocks = wk.blocks;
    var totalSec = window.SRM.workout.totalDurationSec(wk) || 1;
    var maxVal = 150;
    for (var i = 0; i < blocks.length; i++) {
      var b = blocks[i];
      var v = b.mode === 'MANUAL' ? Math.round((b.brake || 1500) / 10) : Math.max(b.startW || 0, b.endW || 0);
      if (v > maxVal) maxVal = v;
    }
    maxVal = maxVal * 1.18;

    var surf = prepareCanvas(stepCanvas, 1140, isRider ? 168 : 132);
    var c = surf.ctx, w = surf.w, h = surf.h;
    c.clearRect(0, 0, w, h);

    var padX = 10;
    var padBottom = isRider ? 34 : 26;
    var padTop = isRider ? 26 : 20;
    var usableW = w - padX * 2;
    var usableH = Math.max(36, h - padTop - padBottom);
    var curX = padX;

    for (var idx = 0; idx < blocks.length; idx++) {
      var blk = blocks[idx];
      var bw = Math.max(8, (blk.durationSec / totalSec) * usableW);
      var v1 = blk.mode === 'MANUAL' ? Math.round((blk.brake || 1500) / 10) : (blk.startW || 0);
      var v2 = blk.mode === 'MANUAL' ? v1 : (blk.endW || v1);
      var h1 = Math.max(14, (v1 / maxVal) * usableH);
      var h2 = Math.max(14, (v2 / maxVal) * usableH);
      var yBase = h - padBottom;
      var y1 = yBase - h1;
      var y2 = yBase - h2;

      var isDone = state.workoutActive && idx < state.workoutBlockIdx;
      var isCurrent = state.workoutActive && idx === state.workoutBlockIdx;
      var isNext = state.workoutActive && idx === state.workoutBlockIdx + 1;

      c.beginPath();
      c.moveTo(curX + 1, yBase);
      c.lineTo(curX + 1, y1);
      c.lineTo(curX + bw - 1, y2);
      c.lineTo(curX + bw - 1, yBase);
      c.closePath();

      c.fillStyle = isDone
        ? 'rgba(56, 189, 248, 0.30)'
        : isCurrent
          ? 'rgba(34, 197, 94, 0.24)'
          : (blk.mode === 'MANUAL' ? 'rgba(245, 158, 11, 0.22)' : 'rgba(100, 116, 139, 0.24)');
      c.fill();

      // Vis live fremdrift inde i den aktive blok
      if (isCurrent && blk.durationSec > 0) {
        var prog = Math.max(0, Math.min(1, (state.workoutSecInBlock || 0) / blk.durationSec));
        var pw = Math.max(0, (bw - 2) * prog);
        if (pw > 1) {
          var yProg = y1 + (y2 - y1) * prog;
          c.beginPath();
          c.moveTo(curX + 1, yBase);
          c.lineTo(curX + 1, y1);
          c.lineTo(curX + 1 + pw, yProg);
          c.lineTo(curX + 1 + pw, yBase);
          c.closePath();
          c.fillStyle = 'rgba(34, 197, 94, 0.44)';
          c.fill();
        }
      }

      c.strokeStyle = isCurrent ? pal.cad : (isDone ? pal.watt : (isNext ? pal.warn : pal.border));
      c.lineWidth = isCurrent ? (isRider ? 3 : 2.4) : (isNext ? 1.6 : 1);
      c.stroke();

      if (bw >= 32) {
        var midX = curX + bw / 2;
        var topY = Math.min(y1, y2);
        c.textAlign = 'center';

        // Øverste label: Watt eller Bremse
        c.fillStyle = isCurrent ? pal.text : pal.muted;
        var topFontPx = isRider ? (isCurrent ? 16 : 13) : (isCurrent ? 13 : 11);
        c.font = (isCurrent ? '800 ' : '600 ') + topFontPx + 'px system-ui, sans-serif';
        var topTxt = blk.mode === 'MANUAL' ? ('B' + blk.brake) : (blk.mode === 'FREE' ? 'FRI' : (blk.startW + 'W'));
        c.fillText(topTxt, midX, Math.max(topFontPx, topY - 6));

        // På overståede blokke vises opnået gennemsnitswatt direkte inde i søjlen
        var blkAvgW = getStageLiveMeanW(state, idx + 1);
        if (isDone && blkAvgW !== null && bw >= 44 && Math.min(h1, h2) >= 24) {
          var blkAvgTxt = bw >= (isRider ? 92 : 76) ? ('✓ ' + blkAvgW + ' W') : (blkAvgW + 'W');
          drawStageAvgPill(c, midX, yBase - Math.min(h1, h2) / 2, bw, blkAvgTxt, pal.watt, '#7dd3fc', isRider);
        }

        // Kadence-mål: Tydeligt både under søjlen og som stort badge inde i den aktive/næste blok
        if (blk.cadence) {
          var cadFontPx = isRider ? (isCurrent ? 18 : 14) : (isCurrent ? 14 : 12);
          c.font = (isCurrent || isNext ? '800 ' : '700 ') + cadFontPx + 'px system-ui, sans-serif';
          var cadTxt = bw >= (isRider ? 76 : 62) ? (blk.cadence + ' RPM') : (blk.cadence + 'r');

          if (isCurrent && bw >= 54 && Math.min(h1, h2) >= (isRider ? 42 : 34)) {
            // Tegn kontrast-pille midt i den aktive søjle så rytteren kan aflæse Mål-RPM på 2 meters afstand
            var pillPadX = isRider ? 10 : 7;
            var pillH = isRider ? 26 : 20;
            var tw = c.measureText(cadTxt).width;
            var pwBox = Math.min(bw - 6, tw + pillPadX * 2);
            var pxBox = midX - pwBox / 2;
            var pyBox = yBase - Math.min(h1, h2) / 2 - pillH / 2;
            c.fillStyle = 'rgba(15, 23, 42, 0.84)';
            c.fillRect(pxBox, pyBox, pwBox, pillH);
            c.strokeStyle = pal.cad;
            c.lineWidth = 1.5;
            c.strokeRect(pxBox, pyBox, pwBox, pillH);
            c.fillStyle = '#4ade80';
            c.fillText(cadTxt, midX, pyBox + pillH - (isRider ? 6 : 5));
          }

          // Også tydelig kadence-linje på bundaksen under alle blokke
          var botFontPx = isRider ? (isCurrent ? 16 : 13) : (isCurrent ? 13 : 11);
          c.font = (isCurrent ? '800 ' : '700 ') + botFontPx + 'px system-ui, sans-serif';
          c.fillStyle = isCurrent ? pal.cad : (isNext ? pal.warn : pal.cad);
          c.fillText(cadTxt, midX, h - (isRider ? 9 : 6));
        }
      }

      curX += bw;
    }
    c.textAlign = 'left';

    if (!state.workoutActive) {
      el('stepBannerInfo').textContent = wk.name + ' (' + wk.format + ' • ' + blocks.length + ' blokke • Total ' + formatTime(totalSec) + ')';
    }
    return true;
  }


  var OVERLAY_COLORS = ['#38bdf8', '#c084fc', '#f59e0b', '#fb7185', '#2dd4bf', '#a3e635'];

  function extractSprintPtsWithLeadIn(grpSamples, nominalDur) {
    if (!grpSamples || grpSamples.length === 0) return [];
    var t0Ms = 0;
    var hasSes = false;
    for (var i = 0; i < grpSamples.length; i++) {
      var ses = grpSamples[i].step_elapsed_s;
      if (ses !== '' && ses !== undefined && ses !== null && !isNaN(Number(ses))) {
        hasSes = true;
        if (Number(ses) >= -0.02) {
          t0Ms = Number(grpSamples[i].timestamp_ms) - Number(ses) * 1000;
          break;
        }
      }
    }
    if (!t0Ms) t0Ms = Number(grpSamples[0].timestamp_ms) || 0;

    var pts = [];
    var peakSeen = 0;
    for (var p = 0; p < grpSamples.length; p++) {
      var sp = grpSamples[p];
      var sesVal = sp.step_elapsed_s;
      var tSec = (hasSes && sesVal !== '' && sesVal !== undefined && !isNaN(Number(sesVal)))
        ? Number(sesVal)
        : (t0Ms > 0 ? ((Number(sp.timestamp_ms) - t0Ms) / 1000) : (Number(sp.elapsed_s) || 0));
      if (tSec < -0.85) continue;
      var pw = Math.max(0, Number(sp.watts) || 0);
      var pc = Math.max(0, Number(sp.cadence_est) || 0);
      if (tSec >= 0 && pw > peakSeen) peakSeen = pw;
      if (nominalDur > 0 && tSec > nominalDur + 0.05) {
        if (tSec > nominalDur + 1.25) break;
        if (peakSeen > 0 && pw < peakSeen * 0.42) break;
      }
      pts.push({ t: tSec, w: pw, c: pc });
    }
    return pts;
  }

  function drawWingateAnalysisChart(targetCanvas, record, forceLight, viewOpts) {
    if (!targetCanvas || !record || !record.samples || record.samples.length < 3) return false;
    var tType = record.testType || (record.summary && record.summary.testType) || '';
    if (tType !== 'WINGATE_30' && tType !== 'PEAK_6S') return false;

    var weight = Number(record.athleteWeight) || 75;
    var summary = record.summary || window.SRM.metrics.computeProtocolSummary(
      record.samples,
      { testType: tType, athleteWeight: weight }
    );

    var allS = record.samples;
    var stGroups = {};
    var stKeys = [];
    for (var i = 0; i < allS.length; i++) {
      var sk = String(allS[i].stage || '1');
      if (!stGroups[sk]) { stGroups[sk] = []; stKeys.push(sk); }
      stGroups[sk].push(allS[i]);
    }
    stKeys.sort(function (a, b) { return (Number(a) || 0) - (Number(b) || 0); });

    var focusMode = (viewOpts && viewOpts.stageMode) ? String(viewOpts.stageMode) : 'BEST';
    var isOverlay = (focusMode === 'OVERLAY' && stKeys.length > 1);

    var bestKey = stKeys[0] || '1';
    var bestPk = -1;
    for (var k = 0; k < stKeys.length; k++) {
      var grpK = stGroups[stKeys[k]];
      var gPk = maxInList(grpK, function (x) { return Number(x.watts) || 0; });
      if (gPk > bestPk && grpK.length >= 3) {
        bestPk = gPk;
        bestKey = stKeys[k];
      }
    }

    var activeKey = (!isOverlay && focusMode !== 'BEST' && stGroups[focusMode]) ? focusMode : bestKey;
    var chosen = stGroups[activeKey] || allS;
    var chosenStageLabel = stKeys.length > 1
      ? (isOverlay ? ' (Overlay)' : (' (Sprint #' + activeKey + (activeKey === bestKey ? ' ★' : '') + ')'))
      : '';

    var stageProf = (window.SRM.metrics.computeSingleSprintProfile && chosen.length >= 3)
      ? window.SRM.metrics.computeSingleSprintProfile(chosen, tType, weight)
      : summary;

    var surf = prepareCanvas(targetCanvas, 1140, 260);
    var c = surf.ctx, w = surf.w, h = surf.h;
    var pal = forceLight ? {
      gridLine: '#e2e8f0',
      mutedStrong: '#475569',
      muted: '#64748b',
      text: '#0f172a',
      border: '#cbd5e1',
      watt: '#0284c7',
      cad: '#16a34a',
      warn: '#d97706',
      bad: '#dc2626'
    } : getPalette();

    c.clearRect(0, 0, w, h);
    if (forceLight) {
      c.fillStyle = '#f8fafc';
      c.fillRect(0, 0, w, h);
    }

    var nominalDur = tType === 'WINGATE_30' ? 30 : 6;
    var seriesList = [];
    var minT = 0;
    var maxT = nominalDur;
    var globalPeakW = 300;
    var maxCad = 100;

    if (isOverlay) {
      for (var ok = 0; ok < stKeys.length; ok++) {
        var oKey = stKeys[ok];
        var oPts = extractSprintPtsWithLeadIn(stGroups[oKey], nominalDur);
        if (oPts.length < 2) continue;
        var oPk = { t: 0, w: 0, c: 0 };
        for (var op = 0; op < oPts.length; op++) {
          if (oPts[op].t < minT) minT = oPts[op].t;
          if (oPts[op].t > maxT) maxT = oPts[op].t;
          if (oPts[op].t >= -0.05 && oPts[op].w > oPk.w) oPk = oPts[op];
          if (oPts[op].w > globalPeakW) globalPeakW = oPts[op].w;
          if (oPts[op].c > maxCad) maxCad = oPts[op].c;
        }
        seriesList.push({ key: oKey, pts: oPts, peak: oPk, color: OVERLAY_COLORS[ok % OVERLAY_COLORS.length] });
      }
    } else {
      var pts = extractSprintPtsWithLeadIn(chosen, nominalDur);
      if (pts.length < 2) return false;
      var peakPt = { t: 0, w: 0, c: 0 };
      for (var p2 = 0; p2 < pts.length; p2++) {
        if (pts[p2].t < minT) minT = pts[p2].t;
        if (pts[p2].t > maxT) maxT = pts[p2].t;
        if (pts[p2].t >= -0.05 && pts[p2].w > peakPt.w) peakPt = pts[p2];
        if (pts[p2].w > globalPeakW) globalPeakW = pts[p2].w;
        if (pts[p2].c > maxCad) maxCad = pts[p2].c;
      }
      seriesList.push({ key: activeKey, pts: pts, peak: peakPt, color: pal.watt });
    }

    if (seriesList.length === 0) return false;
    minT = Math.min(0, Math.max(-0.85, minT));
    maxT = Math.max(nominalDur, Math.min(nominalDur + 1.15, maxT));
    var spanT = Math.max(1, maxT - minT);

    var maxW = Math.max(300, globalPeakW * 1.18);
    var minCadAxis = 40;
    var maxCadAxis = Math.max(150, Math.ceil((maxCad + 12) / 20) * 20);

    var padL = 52, padR = 54, padT = 26, padB = 28;
    var plotW = Math.max(120, w - padL - padR);
    var plotH = Math.max(80, h - padT - padB);

    function xForT(tVal) { return padL + Math.max(0, Math.min(1, (tVal - minT) / spanT)) * plotW; }
    function yForW(wVal) { return padT + plotH - Math.max(0, Math.min(1, wVal / maxW)) * plotH; }
    function yForCad(cVal) {
      var norm = (cVal - minCadAxis) / Math.max(20, maxCadAxis - minCadAxis);
      return padT + plotH - Math.max(0, Math.min(1, norm)) * plotH;
    }

    if (minT < -0.08) {
      var xZero = xForT(0);
      c.fillStyle = forceLight ? 'rgba(100, 116, 139, 0.08)' : 'rgba(148, 163, 184, 0.07)';
      c.fillRect(padL, padT, Math.max(0, xZero - padL), plotH);
      c.save();
      c.strokeStyle = forceLight ? 'rgba(15, 23, 42, 0.35)' : 'rgba(248, 250, 252, 0.35)';
      if (c.setLineDash) c.setLineDash([4, 3]);
      c.beginPath(); c.moveTo(xZero, padT); c.lineTo(xZero, padT + plotH); c.stroke();
      c.restore();
    }

    c.lineWidth = 1;
    c.font = '11px system-ui, sans-serif';
    for (var g = 0; g <= 4; g++) {
      var frac = g / 4;
      var gy = padT + plotH - frac * plotH;
      c.strokeStyle = pal.gridLine;
      c.beginPath(); c.moveTo(padL, gy); c.lineTo(padL + plotW, gy); c.stroke();

      var wLbl = Math.round(maxW * frac) + ' W';
      c.fillStyle = pal.mutedStrong;
      c.textAlign = 'right';
      c.fillText(wLbl, padL - 6, gy + 4);

      var cadLbl = Math.round(minCadAxis + (maxCadAxis - minCadAxis) * frac) + ' rpm';
      c.fillStyle = pal.cad;
      c.textAlign = 'left';
      c.fillText(cadLbl, padL + plotW + 6, gy + 4);
    }

    var stepT = tType === 'WINGATE_30' ? 5 : 1;
    c.textAlign = 'center';
    c.fillStyle = pal.mutedStrong;
    for (var tx = 0; tx <= nominalDur; tx += stepT) {
      var xx = xForT(tx);
      c.strokeStyle = pal.gridLine;
      c.beginPath(); c.moveTo(xx, padT); c.lineTo(xx, padT + plotH); c.stroke();
      c.fillText(tx + 's', xx, h - 8);
    }

    if (!isOverlay && stageProf.timeBins && stageProf.timeBins.length > 0) {
      for (var b = 0; b < stageProf.timeBins.length; b++) {
        var bin = stageProf.timeBins[b];
        var bx0 = xForT(bin.startS) + 2;
        var bx1 = xForT(Math.min(maxT, bin.endS)) - 2;
        var bw = Math.max(6, bx1 - bx0);
        var by = yForW(bin.avgW);
        var bh = (padT + plotH) - by;

        c.fillStyle = forceLight ? 'rgba(2, 132, 199, 0.11)' : 'rgba(56, 189, 248, 0.13)';
        c.fillRect(bx0, by, bw, bh);
        c.strokeStyle = forceLight ? 'rgba(2, 132, 199, 0.32)' : 'rgba(56, 189, 248, 0.28)';
        c.lineWidth = 1;
        c.strokeRect(bx0, by, bw, bh);

        if (bw >= 34 && bh >= 16) {
          c.fillStyle = forceLight ? '#0369a1' : '#7dd3fc';
          c.font = '700 10.5px system-ui, sans-serif';
          c.textAlign = 'center';
          c.fillText(bin.avgW + 'W', bx0 + bw / 2, Math.min(padT + plotH - 4, by + 13));
        }
      }
    }

    var meanVal = stageProf.meanWatts || summary.meanWatts || 0;
    if (!isOverlay && meanVal > 0) {
      var yMean = yForW(meanVal);
      c.save();
      c.strokeStyle = forceLight ? 'rgba(15, 23, 42, 0.55)' : 'rgba(248, 250, 252, 0.55)';
      if (c.setLineDash) c.setLineDash([6, 5]);
      c.lineWidth = 1.4;
      c.beginPath(); c.moveTo(xForT(0), yMean); c.lineTo(padL + plotW, yMean); c.stroke();
      c.restore();

      c.fillStyle = pal.text;
      c.font = '700 10.5px system-ui, sans-serif';
      c.textAlign = 'right';
      c.fillText((tType === 'WINGATE_30' ? '30s Gns: ' : '6s Gns: ') + Math.round(meanVal) + ' W', padL + plotW - 6, Math.max(padT + 12, yMean - 5));
    }

    for (var sIdx = 0; sIdx < seriesList.length; sIdx++) {
      var ser = seriesList[sIdx];
      var sPts = ser.pts;
      if (!isOverlay) {
        var grad = c.createLinearGradient(0, padT, 0, padT + plotH);
        grad.addColorStop(0, forceLight ? 'rgba(2, 132, 199, 0.28)' : 'rgba(56, 189, 248, 0.30)');
        grad.addColorStop(1, 'rgba(56, 189, 248, 0.01)');
        c.beginPath();
        c.moveTo(xForT(sPts[0].t), padT + plotH);
        for (var m = 0; m < sPts.length; m++) c.lineTo(xForT(sPts[m].t), yForW(sPts[m].w));
        c.lineTo(xForT(sPts[sPts.length - 1].t), padT + plotH);
        c.closePath();
        c.fillStyle = grad;
        c.fill();
      }

      c.strokeStyle = ser.color;
      c.lineWidth = isOverlay ? 2.4 : 2.6;
      c.lineJoin = 'round';
      c.beginPath();
      for (var m2 = 0; m2 < sPts.length; m2++) {
        var xw = xForT(sPts[m2].t);
        var yw = yForW(sPts[m2].w);
        if (m2 === 0) c.moveTo(xw, yw); else c.lineTo(xw, yw);
      }
      c.stroke();

      c.save();
      c.strokeStyle = isOverlay ? ser.color : pal.cad;
      if (isOverlay && c.setLineDash) c.setLineDash([4, 4]);
      c.globalAlpha = isOverlay ? 0.65 : 1.0;
      c.lineWidth = isOverlay ? 1.5 : 2.0;
      c.beginPath();
      for (var ci = 0; ci < sPts.length; ci++) {
        var xc = xForT(sPts[ci].t);
        var yc = yForCad(sPts[ci].c);
        if (ci === 0) c.moveTo(xc, yc); else c.lineTo(xc, yc);
      }
      c.stroke();
      c.restore();
    }

    if (!isOverlay && tType === 'WINGATE_30' && stageProf.wingatePeak5s > 0 && stageProf.wingateMin5s > 0) {
      var singlePk = seriesList[0].peak;
      var tPeakSlope = Math.max(1.5, Math.min(8, singlePk.t || 2.5));
      var tEndSlope = Math.max(tPeakSlope + 5, nominalDur - 2.5);
      var xF1 = xForT(tPeakSlope), yF1 = yForW(stageProf.wingatePeak5s);
      var xF2 = xForT(tEndSlope), yF2 = yForW(stageProf.wingateMin5s);

      c.save();
      c.strokeStyle = '#f59e0b';
      if (c.setLineDash) c.setLineDash([7, 4]);
      c.lineWidth = 2.2;
      c.beginPath(); c.moveTo(xF1, yF1); c.lineTo(xF2, yF2); c.stroke();
      c.restore();

      c.fillStyle = '#f59e0b';
      c.beginPath(); c.arc(xF2, yF2, 4.5, 0, Math.PI * 2); c.fill();

      var fiText = 'Fatigue Index: ' + stageProf.fatigueIndexPct + '% (−' + (stageProf.powerDropW || Math.round(stageProf.wingatePeak5s - stageProf.wingateMin5s)) + ' W' +
        (stageProf.fatigueRateWs ? (' • −' + stageProf.fatigueRateWs + ' W/s') : '') + ')';
      c.font = '800 11.5px system-ui, sans-serif';
      var fiW = c.measureText(fiText).width + 16;
      var fiX = Math.min(padL + plotW - fiW - 6, Math.max(padL + 110, (xF1 + xF2) / 2 - fiW / 2));
      var fiY = Math.max(padT + 4, Math.min(padT + plotH - 28, (yF1 + yF2) / 2 - 24));

      c.fillStyle = forceLight ? 'rgba(254, 243, 199, 0.95)' : 'rgba(15, 23, 42, 0.90)';
      c.fillRect(fiX, fiY, fiW, 21);
      c.strokeStyle = '#f59e0b';
      c.lineWidth = 1.4;
      c.strokeRect(fiX, fiY, fiW, 21);
      c.fillStyle = forceLight ? '#b45309' : '#fbbf24';
      c.textAlign = 'center';
      c.fillText(fiText, fiX + fiW / 2, fiY + 14.5);
    }

    if (isOverlay) {
      var legY = padT + 6;
      for (var li = 0; li < seriesList.length; li++) {
        var sItem = seriesList[li];
        var txt = 'Sprint #' + sItem.key + ': Peak ' + Math.round(sItem.peak.w) + ' W @ ' + sItem.peak.t.toFixed(1) + 's (' + Math.round(sItem.peak.c) + ' RPM)';
        c.font = '700 10.5px system-ui, sans-serif';
        var tw = c.measureText(txt).width + 22;
        var lx = padL + plotW - tw - 6;
        c.fillStyle = 'rgba(15, 23, 42, 0.88)';
        c.fillRect(lx, legY, tw, 18);
        c.strokeStyle = sItem.color;
        c.lineWidth = 1.3;
        c.strokeRect(lx, legY, tw, 18);
        c.fillStyle = sItem.color;
        c.fillRect(lx + 5, legY + 5, 8, 8);
        c.fillStyle = '#f8fafc';
        c.textAlign = 'left';
        c.fillText(txt, lx + 17, legY + 13);
        legY += 21;
      }
    } else if (seriesList[0].peak.w > 0) {
      var pk0 = seriesList[0].peak;
      var xPk = xForT(pk0.t);
      var yPk = yForW(pk0.w);
      c.fillStyle = '#fbbf24';
      c.beginPath(); c.arc(xPk, yPk, 5, 0, Math.PI * 2); c.fill();
      c.strokeStyle = '#0f172a';
      c.lineWidth = 1.5;
      c.stroke();

      var pkTxt = 'Peak: ' + Math.round(pk0.w) + ' W @ ' + pk0.t.toFixed(1) + 's (' + Math.round(pk0.c) + ' RPM)' + chosenStageLabel;
      c.font = '800 11px system-ui, sans-serif';
      var pkW = c.measureText(pkTxt).width + 14;
      var pkX = Math.max(padL + 4, Math.min(padL + plotW - pkW - 4, xPk + 8));
      var pkY = Math.max(4, yPk - 22);
      c.fillStyle = 'rgba(15, 23, 42, 0.90)';
      c.fillRect(pkX, pkY, pkW, 19);
      c.strokeStyle = pal.watt;
      c.lineWidth = 1.2;
      c.strokeRect(pkX, pkY, pkW, 19);
      c.fillStyle = '#f8fafc';
      c.textAlign = 'left';
      c.fillText(pkTxt, pkX + 7, pkY + 13.5);
    }

    c.textAlign = 'left';
    return true;
  }

  function drawComparisonOverlayChart(targetCanvas, testA, testB) {
    if (!targetCanvas || !testA || !testB) return false;
    var sA = testA.samples || [];
    var sB = testB.samples || [];
    if (sA.length < 2 && sB.length < 2) return false;

    var surf = prepareCanvas(targetCanvas, 1140, 235);
    var c = surf.ctx, w = surf.w, h = surf.h;
    var pal = getPalette();
    c.clearRect(0, 0, w, h);

    function normSeries(samples) {
      if (!samples || !samples.length) return [];
      var t0 = Number(samples[0].timestamp_ms) || 0;
      var out = [];
      for (var i = 0; i < samples.length; i++) {
        var t = t0 > 0 ? Math.max(0, (Number(samples[i].timestamp_ms) - t0) / 1000) : (Number(samples[i].elapsed_s) || 0);
        out.push({ t: t, w: Math.max(0, Number(samples[i].watts) || 0), c: Math.max(0, Number(samples[i].cadence_est) || 0) });
      }
      return out;
    }

    var pA = normSeries(sA);
    var pB = normSeries(sB);
    var maxT = Math.max(5, pA.length ? pA[pA.length - 1].t : 0, pB.length ? pB[pB.length - 1].t : 0);
    var maxW = Math.max(250,
      maxInList(pA, function (x) { return x.w; }) * 1.15,
      maxInList(pB, function (x) { return x.w; }) * 1.15
    );

    var padL = 50, padR = 20, padT = 24, padB = 26;
    var plotW = Math.max(120, w - padL - padR);
    var plotH = Math.max(80, h - padT - padB);

    function xT(t) { return padL + Math.max(0, Math.min(1, t / maxT)) * plotW; }
    function yW(v) { return padT + plotH - Math.max(0, Math.min(1, v / maxW)) * plotH; }

    c.lineWidth = 1;
    c.font = '11px system-ui, sans-serif';
    for (var g = 0; g <= 4; g++) {
      var frac = g / 4;
      var gy = padT + plotH - frac * plotH;
      c.strokeStyle = pal.gridLine;
      c.beginPath(); c.moveTo(padL, gy); c.lineTo(padL + plotW, gy); c.stroke();
      c.fillStyle = pal.mutedStrong;
      c.textAlign = 'right';
      c.fillText(Math.round(maxW * frac) + ' W', padL - 6, gy + 4);
    }

    c.textAlign = 'center';
    for (var ti = 0; ti <= 5; ti++) {
      var tv = (maxT / 5) * ti;
      var gx = xT(tv);
      c.strokeStyle = pal.gridLine;
      c.beginPath(); c.moveTo(gx, padT); c.lineTo(gx, padT + plotH); c.stroke();
      c.fillStyle = pal.mutedStrong;
      c.fillText(maxT <= 90 ? (tv.toFixed(0) + 's') : formatTime(Math.round(tv)), gx, h - 7);
    }

    function strokePts(pts, col) {
      if (pts.length < 2) return;
      c.strokeStyle = col;
      c.lineWidth = 2.3;
      c.beginPath();
      for (var i = 0; i < pts.length; i++) {
        var xx = xT(pts[i].t), yy = yW(pts[i].w);
        if (i === 0) c.moveTo(xx, yy); else c.lineTo(xx, yy);
      }
      c.stroke();
    }

    strokePts(pA, '#38bdf8');
    strokePts(pB, '#c084fc');

    c.textAlign = 'left';
    c.font = '700 11px system-ui, sans-serif';
    var lblA = '■ A: ' + (testA.name || 'Test A') + ' (Gns ' + testA.avgWatts + 'W / Peak ' + testA.peakWatts + 'W)';
    var lblB = '■ B: ' + (testB.name || 'Test B') + ' (Gns ' + testB.avgWatts + 'W / Peak ' + testB.peakWatts + 'W)';
    c.fillStyle = '#38bdf8';
    c.fillText(lblA, padL + 6, 15);
    var wAtxt = c.measureText(lblA).width;
    c.fillStyle = '#c084fc';
    c.fillText(lblB, Math.min(padL + plotW - 220, padL + 24 + wAtxt), 15);
    return true;
  }

  window.SRM.charts = {
    invalidateThemeCache: invalidateThemeCache,
    updateTargetAccuracyUI: updateTargetAccuracyUI,
    drawLiveChart: drawLiveChart,
    scheduleLiveChartDraw: scheduleLiveChartDraw,
    drawStepStaircase: drawStepStaircase,
    drawWorkoutProfile: drawWorkoutProfile,
    drawWingateAnalysisChart: drawWingateAnalysisChart,
    drawComparisonOverlayChart: drawComparisonOverlayChart
  };
})();
