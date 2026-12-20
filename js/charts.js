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
    var tol = Math.max(8, state.targetWatts * 0.05);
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
      var tol = Math.max(8, state.targetWatts * 0.05);
      var yTop = yForW(state.targetWatts + tol);
      var yBot = yForW(Math.max(0, state.targetWatts - tol));
      var yMid = yForW(state.targetWatts);

      c.fillStyle = 'rgba(74, 222, 128, 0.10)';
      c.fillRect(0, yTop, w, Math.max(2, yBot - yTop));

      c.save();
      c.strokeStyle = pal.targetLine;
      if (c.setLineDash) c.setLineDash([7, 6]);
      c.lineWidth = 1.5;
      c.beginPath(); c.moveTo(0, yMid); c.lineTo(w, yMid); c.stroke();
      c.restore();

      c.fillStyle = pal.text;
      c.fillText('Mål ' + state.targetWatts + ' W', w - 98, Math.max(14, yMid - 6));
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

  window.SRM.charts = {
    invalidateThemeCache: invalidateThemeCache,
    updateTargetAccuracyUI: updateTargetAccuracyUI,
    drawLiveChart: drawLiveChart,
    scheduleLiveChartDraw: scheduleLiveChartDraw,
    drawStepStaircase: drawStepStaircase,
    drawWorkoutProfile: drawWorkoutProfile
  };
})();
