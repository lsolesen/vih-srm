/**
 * Live-graf (watt, mål-watt, grønt Ro-bånd, kadence, puls og markører)
 * samt target-accuracy nål i cockpit-headeren.
 */

/** @typedef {{ w: number, c: number, t?: number, hr?: number, marker?: string | boolean }} LiveChartPoint */

/** @type {Record<string, string> | null} */
let paletteCache = null;
let rafLivePending = false;
/** @type {[HTMLCanvasElement | null, LiveChartPoint[], boolean, Record<string, any>] | null} */
let latestLiveArgs = null;

/** @param {string} id */
function getEl(id) {
  return typeof document !== 'undefined' ? document.getElementById(id) : null;
}

export function invalidateThemeCache() {
  paletteCache = null;
}

function getPalette() {
  if (paletteCache) return paletteCache;
  let cs = null;
  try {
    cs = typeof document !== 'undefined' ? getComputedStyle(document.documentElement) : null;
  } catch {
    cs = null;
  }
  /**
   * @param {string} name
   * @param {string} fb
   */
  const pick = (name, fb) => {
    if (!cs) return fb;
    const v = cs.getPropertyValue(name).trim();
    return v || fb;
  };
  paletteCache = {
    gridLine: pick('--grid-line', 'rgb(30, 41, 59)'),
    mutedStrong: pick('--muted-strong', 'rgb(100, 116, 139)'),
    muted: pick('--muted', 'rgb(148, 163, 184)'),
    targetLine: pick('--target-line', 'rgba(248, 250, 252, 0.75)'),
    text: pick('--text', 'rgb(248, 250, 252)'),
    border: pick('--border', 'rgb(71, 85, 105)'),
    watt: pick('--watt', 'rgb(56, 189, 248)'),
    cad: pick('--cad', 'rgb(74, 222, 128)'),
    hr: pick('--hr', 'rgb(251, 113, 133)'),
    warn: pick('--warn', 'rgb(245, 158, 11)'),
    bad: pick('--bad', 'rgb(239, 68, 68)'),
  };
  return paletteCache;
}

/**
 * @param {HTMLCanvasElement} targetCanvas
 * @param {number} fallbackW
 * @param {number} fallbackH
 */
function prepareCanvas(targetCanvas, fallbackW, fallbackH) {
  const ctx = targetCanvas.getContext('2d');
  if (!ctx) return null;
  const cssW = targetCanvas.clientWidth;
  const cssH = targetCanvas.clientHeight;
  if (cssW > 40 && cssH > 30) {
    const dpr = Math.min((typeof window !== 'undefined' ? window.devicePixelRatio : 1) || 1, 2.5);
    const physW = Math.round(cssW * dpr);
    const physH = Math.round(cssH * dpr);
    if (targetCanvas.width !== physW || targetCanvas.height !== physH) {
      targetCanvas.width = physW;
      targetCanvas.height = physH;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w: cssW, h: cssH };
  }
  const fw = targetCanvas.width || fallbackW || 1140;
  const fh = targetCanvas.height || fallbackH || 290;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  return { ctx, w: fw, h: fh };
}

/**
 * @param {Record<string, any>} state
 */
export function updateTargetAccuracyUI(state) {
  const box = getEl('targetAccuracyBox');
  if (!box) return;
  if (state.mode !== 'ERG') {
    box.style.display = 'none';
    return;
  }
  box.style.display = 'flex';
  const pal = getPalette();

  const targetW = Number(state.targetWatts) || 0;
  const diff = (Number(state.wattsDisplay) || 0) - targetW;
  const sign = diff > 0 ? '+' : '';
  const diffEl = getEl('targetDiffText');
  if (diffEl) diffEl.textContent = state.connected ? `${sign}${diff} W` : '-- W';

  const clamped = Math.max(-40, Math.min(40, diff));
  const pct = 50 + (clamped / 40) * 44;
  const needle = getEl('targetNeedle');
  if (needle) needle.style.left = `${pct}%`;

  const absDiff = Math.abs(diff);
  const dbPct = state.stepActive || state.workoutActive ? 3.0 : Number(state.ergDeadbandPct) || 5.0;
  const tol = Math.max(5, Math.round(targetW * (dbPct / 100)));

  let color = pal.bad;
  if (!state.connected || (Number(state.cadence) || 0) < 15) {
    color = pal.mutedStrong;
  } else if (absDiff <= tol) {
    color = pal.cad;
  } else if (absDiff <= tol * 2.2) {
    color = pal.warn;
  }

  if (needle) needle.style.background = color;
  if (diffEl) {
    diffEl.style.color = !state.connected || (Number(state.cadence) || 0) < 15 ? pal.muted : color;
  }
}

/**
 * @param {CanvasRenderingContext2D} c
 * @param {number} w
 * @param {number} maxW
 * @param {(val: number) => number} yForW
 * @param {Record<string, string>} pal
 */
function drawGrid(c, w, maxW, yForW, pal) {
  c.strokeStyle = pal.gridLine;
  c.fillStyle = pal.mutedStrong;
  c.font = '12px system-ui, sans-serif';
  c.lineWidth = 1;
  for (let i = 1; i <= 4; i++) {
    const wVal = Math.round((maxW / 4) * i);
    const y = yForW(wVal);
    c.beginPath();
    c.moveTo(0, y);
    c.lineTo(w, y);
    c.stroke();
    c.fillText(`${wVal} W`, 8, Math.max(14, y - 4));
  }
}

/**
 * @param {CanvasRenderingContext2D} c
 * @param {number} w
 * @param {number} h
 * @param {(val: number) => number} yForW
 * @param {Record<string, any>} state
 */
function drawErgTargetBand(c, w, h, yForW, state) {
  const targetW = Number(state.targetWatts) || 0;
  if (state.mode !== 'ERG' || targetW <= 0) return;

  const isLightTheme =
    typeof document !== 'undefined' &&
    document.documentElement.getAttribute('data-theme') === 'light';
  const bandPct =
    state.stepActive || state.workoutActive ? 3.0 : Number(state.ergDeadbandPct) || 5.0;
  const tol = Math.max(5, Math.round(targetW * (bandPct / 100)));
  const yTop = yForW(targetW + tol);
  const yBot = yForW(Math.max(0, targetW - tol));
  const yMid = yForW(targetW);
  const bandH = Math.max(4, yBot - yTop);

  c.fillStyle = isLightTheme ? 'rgba(22, 163, 74, 0.17)' : 'rgba(34, 197, 94, 0.22)';
  c.fillRect(0, yTop, w, bandH);

  c.save();
  c.strokeStyle = isLightTheme ? 'rgba(22, 163, 74, 0.72)' : 'rgba(74, 222, 128, 0.78)';
  if (c.setLineDash) c.setLineDash([5, 5]);
  c.lineWidth = 1.35;
  c.beginPath();
  c.moveTo(0, yTop);
  c.lineTo(w, yTop);
  c.moveTo(0, yBot);
  c.lineTo(w, yBot);
  c.stroke();

  c.strokeStyle = isLightTheme ? 'rgba(15, 23, 42, 0.88)' : 'rgba(248, 250, 252, 0.94)';
  if (c.setLineDash) c.setLineDash([9, 5]);
  c.lineWidth = 2.0;
  c.beginPath();
  c.moveTo(0, yMid);
  c.lineTo(w, yMid);
  c.stroke();
  c.restore();

  const bandLabel = `Mål ${targetW} W (±${tol} W)`;
  c.font = '700 11.5px system-ui, sans-serif';
  const lblW = c.measureText(bandLabel).width + 14;
  const lblH = 19;
  const lblX = Math.max(8, w - lblW - 8);
  const lblY = Math.max(4, Math.min(h - lblH - 4, yTop - lblH - 3));
  c.fillStyle = isLightTheme ? 'rgba(255, 255, 255, 0.92)' : 'rgba(15, 23, 42, 0.90)';
  c.fillRect(lblX, lblY, lblW, lblH);
  c.strokeStyle = isLightTheme ? 'rgb(22, 163, 74)' : 'rgb(74, 222, 128)';
  c.lineWidth = 1.3;
  c.strokeRect(lblX, lblY, lblW, lblH);
  c.fillStyle = isLightTheme ? 'rgb(21, 128, 61)' : 'rgb(134, 239, 172)';
  c.fillText(bandLabel, lblX + 7, lblY + 13.5);
}

/**
 * @param {CanvasRenderingContext2D} c
 * @param {LiveChartPoint[]} series
 * @param {number} w
 * @param {number} h
 * @param {(val: number) => number} yForW
 * @param {Record<string, string>} pal
 */
function drawPowerAndCadence(c, series, w, h, yForW, pal) {
  const denom = Math.max(1, series.length - 1);

  if (series.some((pt) => (pt.t || 0) > 0)) {
    c.save();
    c.strokeStyle = 'rgba(245, 158, 11, 0.55)';
    if (c.setLineDash) c.setLineDash([4, 4]);
    c.lineWidth = 1.5;
    c.beginPath();
    for (let j = 0; j < series.length; j++) {
      const xt = (j / denom) * w;
      const yt = yForW(series[j].t || 0);
      if (j === 0) c.moveTo(xt, yt);
      else c.lineTo(xt, yt);
    }
    c.stroke();
    c.restore();
  }

  c.strokeStyle = pal.watt;
  c.lineWidth = 2.5;
  c.lineJoin = 'round';
  c.beginPath();
  for (let m = 0; m < series.length; m++) {
    const xw = (m / denom) * w;
    const yw = yForW(series[m].w);
    if (m === 0) c.moveTo(xw, yw);
    else c.lineTo(xw, yw);
  }
  c.stroke();

  c.strokeStyle = pal.cad;
  c.lineWidth = 1.8;
  c.beginPath();
  for (let n = 0; n < series.length; n++) {
    const xc = (n / denom) * w;
    const yc = h - (Math.min(200, series[n].c) / 200) * (h - 24) - 12;
    if (n === 0) c.moveTo(xc, yc);
    else c.lineTo(xc, yc);
  }
  c.stroke();
}

/**
 * @param {CanvasRenderingContext2D} c
 * @param {LiveChartPoint[]} series
 * @param {number} w
 * @param {number} h
 * @param {boolean} showTargetBand
 * @param {Record<string, any>} state
 * @param {Record<string, string>} pal
 */
function drawHrSeries(c, series, w, h, showTargetBand, state, pal) {
  let lastValidHr = 0;
  for (const pt of series) {
    if ((Number(pt.hr) || 0) >= 35) lastValidHr = Number(pt.hr);
  }
  if (lastValidHr < 35 || (showTargetBand && state && !state.showHr)) return;

  const denom = Math.max(1, series.length - 1);
  c.strokeStyle = pal.hr;
  c.lineWidth = 2.1;
  c.beginPath();
  let started = false;
  let lastYh = 20;
  for (let i = 0; i < series.length; i++) {
    const hrVal = Number(series[i].hr) || 0;
    if (hrVal < 35) continue;
    const xh = (i / denom) * w;
    const normHr = Math.max(0, Math.min(1, (hrVal - 40) / 180));
    const yh = h - normHr * (h - 24) - 12;
    lastYh = yh;
    if (!started) {
      c.moveTo(xh, yh);
      started = true;
    } else {
      c.lineTo(xh, yh);
    }
  }
  c.stroke();
  c.fillStyle = pal.hr;
  c.fillText(
    `♥ ${Math.round(lastValidHr)} BPM`,
    w - 92,
    Math.max(28, Math.min(h - 10, lastYh - 6))
  );
}

/**
 * @param {CanvasRenderingContext2D} c
 * @param {LiveChartPoint[]} series
 * @param {number} w
 * @param {number} h
 */
function drawMarkers(c, series, w, h) {
  let markerIdx = 0;
  const denom = Math.max(1, series.length - 1);
  for (let i = 0; i < series.length; i++) {
    const mk = series[i].marker;
    if (!mk) continue;
    markerIdx += 1;
    const xm = series.length > 1 ? (i / denom) * w : w - 20;
    c.save();
    c.strokeStyle = 'rgba(244, 63, 94, 0.9)';
    if (c.setLineDash) c.setLineDash([4, 3]);
    c.lineWidth = 1.8;
    c.beginPath();
    c.moveTo(xm, 18);
    c.lineTo(xm, h);
    c.stroke();
    c.restore();

    const mText = typeof mk === 'string' ? mk.split('@')[0] : `M${markerIdx}`;
    c.font = 'bold 11px system-ui, sans-serif';
    const bw = c.measureText(mText).width + 10;
    const bx = Math.max(2, Math.min(w - bw - 2, xm - bw / 2));
    c.fillStyle = 'rgb(225, 29, 72)';
    c.fillRect(bx, 2, bw, 16);
    c.fillStyle = 'rgb(255, 255, 255)';
    c.fillText(mText, bx + 5, 14);
  }
}

/**
 * @param {HTMLCanvasElement | null} targetCanvas
 * @param {LiveChartPoint[]} series
 * @param {boolean} showTargetBand
 * @param {Record<string, any>} state
 */
export function drawLiveChart(targetCanvas, series, showTargetBand, state) {
  if (!targetCanvas) return;
  const surf = prepareCanvas(targetCanvas, 1140, 290);
  if (!surf) return;
  const { ctx: c, w, h } = surf;
  const pal = getPalette();
  c.clearRect(0, 0, w, h);

  let maxSeriesW = 0;
  for (const d of series || []) {
    const v = Math.max(Number(d.w) || 0, Number(d.t) || 0);
    if (v > maxSeriesW) maxSeriesW = v;
  }
  const ergRef =
    showTargetBand && state?.mode === 'ERG' ? (Number(state.targetWatts) || 0) * 1.35 : 0;
  const maxW = Math.max(280, ergRef, maxSeriesW * 1.15);

  /** @param {number} val */
  const yForW = (val) => h - (val / maxW) * (h - 24) - 12;

  drawGrid(c, w, maxW, yForW, pal);
  if (showTargetBand && state) drawErgTargetBand(c, w, h, yForW, state);
  if (!series || series.length === 0) return;

  if (series.length === 1) {
    drawMarkers(c, series, w, h);
    return;
  }

  drawPowerAndCadence(c, series, w, h, yForW, pal);
  drawHrSeries(c, series, w, h, showTargetBand, state, pal);
  drawMarkers(c, series, w, h);
}

/**
 * @param {HTMLCanvasElement | null} targetCanvas
 * @param {LiveChartPoint[]} series
 * @param {boolean} showTargetBand
 * @param {Record<string, any>} state
 */
export function scheduleLiveChartDraw(targetCanvas, series, showTargetBand, state) {
  latestLiveArgs = [targetCanvas, series, showTargetBand, state];
  if (rafLivePending) return;
  rafLivePending = true;
  const raf =
    (typeof window !== 'undefined' && window.requestAnimationFrame) || ((cb) => setTimeout(cb, 16));
  raf(() => {
    rafLivePending = false;
    if (latestLiveArgs) {
      drawLiveChart(latestLiveArgs[0], latestLiveArgs[1], latestLiveArgs[2], latestLiveArgs[3]);
    }
  });
}
