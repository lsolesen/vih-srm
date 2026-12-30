/**
 * @file Canvas-grafer til Wingate/6s-analyse (`drawWingateAnalysisChart`) og sammenligning (`drawComparisonOverlayChart`).
 * ARKITEKTUR-GRÆNSE (src/ui/): Kun canvas-tegning, domæneberegninger importeres fra src/domain/.
 */

import { computeProtocolSummary } from '../domain/protocolSummary.js';
import { computeSingleSprintProfile, maxInList } from '../domain/sprintProfile.js';
import { getPalette, prepareCanvas } from './chartCanvas.js';
import { formatTime } from './dom.js';

const OVERLAY_COLORS = [
  'rgb(56, 189, 248)',
  'rgb(192, 132, 252)',
  'rgb(245, 158, 11)',
  'rgb(251, 113, 133)',
  'rgb(45, 212, 191)',
  'rgb(163, 230, 53)',
];

const LIGHT_PALETTE = {
  gridLine: 'rgb(226, 232, 240)',
  mutedStrong: 'rgb(71, 85, 105)',
  muted: 'rgb(100, 116, 139)',
  text: 'rgb(15, 23, 42)',
  border: 'rgb(203, 213, 225)',
  watt: 'rgb(2, 132, 199)',
  cad: 'rgb(22, 163, 74)',
  warn: 'rgb(217, 119, 6)',
  bad: 'rgb(220, 38, 38)',
};

/**
 * @param {Array<Record<string, any>>} grpSamples
 * @param {number} nominalDur
 */
function extractSprintPtsWithLeadIn(grpSamples, nominalDur) {
  if (!grpSamples || grpSamples.length === 0) return [];
  let t0Ms = 0;
  let hasSes = false;
  for (const s of grpSamples) {
    const ses = s.step_elapsed_s;
    if (ses !== '' && ses !== undefined && ses !== null && !Number.isNaN(Number(ses))) {
      hasSes = true;
      if (Number(ses) >= -0.02) {
        t0Ms = Number(s.timestamp_ms) - Number(ses) * 1000;
        break;
      }
    }
  }
  if (!t0Ms) t0Ms = Number(grpSamples[0].timestamp_ms) || 0;

  /** @type {Array<{ t: number, w: number, c: number }>} */
  const pts = [];
  let peakSeen = 0;
  for (const sp of grpSamples) {
    const sesVal = sp.step_elapsed_s;
    const tSec =
      hasSes && sesVal !== '' && sesVal !== undefined && !Number.isNaN(Number(sesVal))
        ? Number(sesVal)
        : t0Ms > 0
          ? (Number(sp.timestamp_ms) - t0Ms) / 1000
          : Number(sp.elapsed_s) || 0;
    if (tSec < -0.85) continue;
    const pw = Math.max(0, Number(sp.watts) || 0);
    const pc = Math.max(0, Number(sp.cadence_est) || 0);
    if (tSec >= 0 && pw > peakSeen) peakSeen = pw;
    if (nominalDur > 0 && tSec > nominalDur + 0.05) {
      if (tSec > nominalDur + 1.25) break;
      if (peakSeen > 0 && pw < peakSeen * 0.42) break;
    }
    pts.push({ t: tSec, w: pw, c: pc });
  }
  return pts;
}

/**
 * @param {HTMLCanvasElement | null} targetCanvas
 * @param {Record<string, any> | null} record
 * @param {boolean} [forceLight]
 * @param {{ stageMode?: string }} [viewOpts]
 */
// fallow-ignore-next-line complexity
export function drawWingateAnalysisChart(targetCanvas, record, forceLight, viewOpts) {
  if (!targetCanvas || !record?.samples || record.samples.length < 3) return false;
  const tType = record.testType || record.summary?.testType || '';
  if (tType !== 'WINGATE_30' && tType !== 'PEAK_6S') return false;

  const weight = Number(record.athleteWeight) || 75;
  const summary =
    record.summary ||
    computeProtocolSummary(record.samples, { testType: tType, athleteWeight: weight });

  const allS = record.samples;
  /** @type {Record<string, Array<Record<string, any>>>} */
  const stGroups = {};
  /** @type {string[]} */
  const stKeys = [];
  for (const s of allS) {
    const sk = String(s.stage || '1');
    if (!stGroups[sk]) {
      stGroups[sk] = [];
      stKeys.push(sk);
    }
    stGroups[sk].push(s);
  }
  stKeys.sort((a, b) => (Number(a) || 0) - (Number(b) || 0));

  const focusMode = viewOpts?.stageMode ? String(viewOpts.stageMode) : 'BEST';
  const isOverlay = focusMode === 'OVERLAY' && stKeys.length > 1;

  let bestKey = stKeys[0] || '1';
  let bestPk = -1;
  for (const k of stKeys) {
    const grpK = stGroups[k];
    const gPk = maxInList(grpK, (x) => Number(x.watts) || 0);
    if (gPk > bestPk && grpK.length >= 3) {
      bestPk = gPk;
      bestKey = k;
    }
  }

  const activeKey = !isOverlay && focusMode !== 'BEST' && stGroups[focusMode] ? focusMode : bestKey;
  const chosen = stGroups[activeKey] || allS;
  const chosenStageLabel =
    stKeys.length > 1
      ? isOverlay
        ? ' (Overlay)'
        : ` (Sprint #${activeKey}${activeKey === bestKey ? ' ★' : ''})`
      : '';

  const stageProf =
    chosen.length >= 3 ? computeSingleSprintProfile(chosen, tType, weight) : summary;

  const surf = prepareCanvas(targetCanvas, 1140, 260);
  if (!surf) return false;
  const { ctx: c, w, h } = surf;
  const pal = forceLight ? LIGHT_PALETTE : getPalette();

  c.clearRect(0, 0, w, h);
  if (forceLight) {
    c.fillStyle = 'rgb(248, 250, 252)';
    c.fillRect(0, 0, w, h);
  }

  const nominalDur = tType === 'WINGATE_30' ? 30 : 6;
  /** @type {Array<{ key: string, pts: Array<{ t: number, w: number, c: number }>, peak: { t: number, w: number, c: number }, color: string }>} */
  const seriesList = [];
  let minT = 0;
  let maxT = nominalDur;
  let globalPeakW = 300;
  let maxCad = 100;

  const keysToPlot = isOverlay ? stKeys : [activeKey];
  for (let idx = 0; idx < keysToPlot.length; idx++) {
    const k = keysToPlot[idx];
    const pts = extractSprintPtsWithLeadIn(isOverlay ? stGroups[k] : chosen, nominalDur);
    if (pts.length < 2) continue;
    let pk = { t: 0, w: 0, c: 0 };
    for (const pt of pts) {
      if (pt.t < minT) minT = pt.t;
      if (pt.t > maxT) maxT = pt.t;
      if (pt.t >= -0.05 && pt.w > pk.w) pk = pt;
      if (pt.w > globalPeakW) globalPeakW = pt.w;
      if (pt.c > maxCad) maxCad = pt.c;
    }
    seriesList.push({
      key: k,
      pts,
      peak: pk,
      color: isOverlay ? OVERLAY_COLORS[idx % OVERLAY_COLORS.length] : pal.watt,
    });
  }

  if (seriesList.length === 0) return false;
  minT = Math.min(0, Math.max(-0.85, minT));
  maxT = Math.max(nominalDur, Math.min(nominalDur + 1.15, maxT));
  const spanT = Math.max(1, maxT - minT);

  const maxW = Math.max(300, globalPeakW * 1.18);
  const minCadAxis = 40;
  const maxCadAxis = Math.max(150, Math.ceil((maxCad + 12) / 20) * 20);

  const padL = 52;
  const padR = 54;
  const padT = 26;
  const padB = 28;
  const plotW = Math.max(120, w - padL - padR);
  const plotH = Math.max(80, h - padT - padB);

  /** @param {number} tVal */
  const xForT = (tVal) => padL + Math.max(0, Math.min(1, (tVal - minT) / spanT)) * plotW;
  /** @param {number} wVal */
  const yForW = (wVal) => padT + plotH - Math.max(0, Math.min(1, wVal / maxW)) * plotH;
  /** @param {number} cVal */
  const yForCad = (cVal) => {
    const norm = (cVal - minCadAxis) / Math.max(20, maxCadAxis - minCadAxis);
    return padT + plotH - Math.max(0, Math.min(1, norm)) * plotH;
  };

  if (minT < -0.08) {
    const xZero = xForT(0);
    c.fillStyle = forceLight ? 'rgba(100, 116, 139, 0.08)' : 'rgba(148, 163, 184, 0.07)';
    c.fillRect(padL, padT, Math.max(0, xZero - padL), plotH);
    c.save();
    c.strokeStyle = forceLight ? 'rgba(15, 23, 42, 0.35)' : 'rgba(248, 250, 252, 0.35)';
    if (c.setLineDash) c.setLineDash([4, 3]);
    c.beginPath();
    c.moveTo(xZero, padT);
    c.lineTo(xZero, padT + plotH);
    c.stroke();
    c.restore();
  }

  c.lineWidth = 1;
  c.font = '11px system-ui, sans-serif';
  for (let g = 0; g <= 4; g++) {
    const frac = g / 4;
    const gy = padT + plotH - frac * plotH;
    c.strokeStyle = pal.gridLine;
    c.beginPath();
    c.moveTo(padL, gy);
    c.lineTo(padL + plotW, gy);
    c.stroke();

    c.fillStyle = pal.mutedStrong;
    c.textAlign = 'right';
    c.fillText(`${Math.round(maxW * frac)} W`, padL - 6, gy + 4);

    c.fillStyle = pal.cad;
    c.textAlign = 'left';
    c.fillText(
      `${Math.round(minCadAxis + (maxCadAxis - minCadAxis) * frac)} rpm`,
      padL + plotW + 6,
      gy + 4
    );
  }

  const stepT = tType === 'WINGATE_30' ? 5 : 1;
  c.textAlign = 'center';
  c.fillStyle = pal.mutedStrong;
  for (let tx = 0; tx <= nominalDur; tx += stepT) {
    const xx = xForT(tx);
    c.strokeStyle = pal.gridLine;
    c.beginPath();
    c.moveTo(xx, padT);
    c.lineTo(xx, padT + plotH);
    c.stroke();
    c.fillText(`${tx}s`, xx, h - 8);
  }

  if (!isOverlay && stageProf.timeBins?.length > 0) {
    for (const bin of stageProf.timeBins) {
      const bx0 = xForT(bin.startS) + 2;
      const bx1 = xForT(Math.min(maxT, bin.endS)) - 2;
      const bw = Math.max(6, bx1 - bx0);
      const by = yForW(bin.avgW);
      const bh = padT + plotH - by;

      c.fillStyle = forceLight ? 'rgba(2, 132, 199, 0.11)' : 'rgba(56, 189, 248, 0.13)';
      c.fillRect(bx0, by, bw, bh);
      c.strokeStyle = forceLight ? 'rgba(2, 132, 199, 0.32)' : 'rgba(56, 189, 248, 0.28)';
      c.lineWidth = 1;
      c.strokeRect(bx0, by, bw, bh);

      if (bw >= 34 && bh >= 16) {
        c.fillStyle = forceLight ? 'rgb(3, 105, 161)' : 'rgb(125, 211, 252)';
        c.font = '700 10.5px system-ui, sans-serif';
        c.textAlign = 'center';
        c.fillText(`${bin.avgW}W`, bx0 + bw / 2, Math.min(padT + plotH - 4, by + 13));
      }
    }
  }

  const meanVal = stageProf.meanWatts || summary.meanWatts || 0;
  if (!isOverlay && meanVal > 0) {
    const yMean = yForW(meanVal);
    c.save();
    c.strokeStyle = forceLight ? 'rgba(15, 23, 42, 0.55)' : 'rgba(248, 250, 252, 0.55)';
    if (c.setLineDash) c.setLineDash([6, 5]);
    c.lineWidth = 1.4;
    c.beginPath();
    c.moveTo(xForT(0), yMean);
    c.lineTo(padL + plotW, yMean);
    c.stroke();
    c.restore();

    c.fillStyle = pal.text;
    c.font = '700 10.5px system-ui, sans-serif';
    c.textAlign = 'right';
    const meanLabel = tType === 'WINGATE_30' ? '30s Gns: ' : '6s Gns: ';
    c.fillText(
      `${meanLabel}${Math.round(meanVal)} W`,
      padL + plotW - 6,
      Math.max(padT + 12, yMean - 5)
    );
  }

  for (const ser of seriesList) {
    const sPts = ser.pts;
    if (!isOverlay) {
      const grad = c.createLinearGradient(0, padT, 0, padT + plotH);
      grad.addColorStop(0, forceLight ? 'rgba(2, 132, 199, 0.28)' : 'rgba(56, 189, 248, 0.30)');
      grad.addColorStop(1, 'rgba(56, 189, 248, 0.01)');
      c.beginPath();
      c.moveTo(xForT(sPts[0].t), padT + plotH);
      for (const pt of sPts) c.lineTo(xForT(pt.t), yForW(pt.w));
      c.lineTo(xForT(sPts[sPts.length - 1].t), padT + plotH);
      c.closePath();
      c.fillStyle = grad;
      c.fill();
    }

    c.strokeStyle = ser.color;
    c.lineWidth = isOverlay ? 2.4 : 2.6;
    c.lineJoin = 'round';
    c.beginPath();
    for (let m2 = 0; m2 < sPts.length; m2++) {
      const xw = xForT(sPts[m2].t);
      const yw = yForW(sPts[m2].w);
      if (m2 === 0) c.moveTo(xw, yw);
      else c.lineTo(xw, yw);
    }
    c.stroke();

    c.save();
    c.strokeStyle = isOverlay ? ser.color : pal.cad;
    if (isOverlay && c.setLineDash) c.setLineDash([4, 4]);
    c.globalAlpha = isOverlay ? 0.65 : 1.0;
    c.lineWidth = isOverlay ? 1.5 : 2.0;
    c.beginPath();
    for (let ci = 0; ci < sPts.length; ci++) {
      const xc = xForT(sPts[ci].t);
      const yc = yForCad(sPts[ci].c);
      if (ci === 0) c.moveTo(xc, yc);
      else c.lineTo(xc, yc);
    }
    c.stroke();
    c.restore();
  }

  if (
    !isOverlay &&
    tType === 'WINGATE_30' &&
    stageProf.wingatePeak5s > 0 &&
    stageProf.wingateMin5s > 0
  ) {
    const singlePk = seriesList[0].peak;
    const tPeakSlope = Math.max(1.5, Math.min(8, singlePk.t || 2.5));
    const tEndSlope = Math.max(tPeakSlope + 5, nominalDur - 2.5);
    const xF1 = xForT(tPeakSlope);
    const yF1 = yForW(stageProf.wingatePeak5s);
    const xF2 = xForT(tEndSlope);
    const yF2 = yForW(stageProf.wingateMin5s);

    c.save();
    c.strokeStyle = 'rgb(245, 158, 11)';
    if (c.setLineDash) c.setLineDash([7, 4]);
    c.lineWidth = 2.2;
    c.beginPath();
    c.moveTo(xF1, yF1);
    c.lineTo(xF2, yF2);
    c.stroke();
    c.restore();

    c.fillStyle = 'rgb(245, 158, 11)';
    c.beginPath();
    c.arc(xF2, yF2, 4.5, 0, Math.PI * 2);
    c.fill();

    const dropW =
      stageProf.powerDropW || Math.round(stageProf.wingatePeak5s - stageProf.wingateMin5s);
    const rateTxt = stageProf.fatigueRateWs ? ` • −${stageProf.fatigueRateWs} W/s` : '';
    const fiText = `Fatigue Index: ${stageProf.fatigueIndexPct}% (−${dropW} W${rateTxt})`;
    c.font = '800 11.5px system-ui, sans-serif';
    const fiW = c.measureText(fiText).width + 16;
    const fiX = Math.min(padL + plotW - fiW - 6, Math.max(padL + 110, (xF1 + xF2) / 2 - fiW / 2));
    const fiY = Math.max(padT + 4, Math.min(padT + plotH - 28, (yF1 + yF2) / 2 - 24));

    c.fillStyle = forceLight ? 'rgba(254, 243, 199, 0.95)' : 'rgba(15, 23, 42, 0.90)';
    c.fillRect(fiX, fiY, fiW, 21);
    c.strokeStyle = 'rgb(245, 158, 11)';
    c.lineWidth = 1.4;
    c.strokeRect(fiX, fiY, fiW, 21);
    c.fillStyle = forceLight ? 'rgb(180, 83, 9)' : 'rgb(251, 191, 36)';
    c.textAlign = 'center';
    c.fillText(fiText, fiX + fiW / 2, fiY + 14.5);
  }

  if (isOverlay) {
    let legY = padT + 6;
    for (const sItem of seriesList) {
      const txt = `Sprint #${sItem.key}: Peak ${Math.round(sItem.peak.w)} W @ ${sItem.peak.t.toFixed(1)}s (${Math.round(sItem.peak.c)} RPM)`;
      c.font = '700 10.5px system-ui, sans-serif';
      const tw = c.measureText(txt).width + 22;
      const lx = padL + plotW - tw - 6;
      c.fillStyle = 'rgba(15, 23, 42, 0.88)';
      c.fillRect(lx, legY, tw, 18);
      c.strokeStyle = sItem.color;
      c.lineWidth = 1.3;
      c.strokeRect(lx, legY, tw, 18);
      c.fillStyle = sItem.color;
      c.fillRect(lx + 5, legY + 5, 8, 8);
      c.fillStyle = 'rgb(248, 250, 252)';
      c.textAlign = 'left';
      c.fillText(txt, lx + 17, legY + 13);
      legY += 21;
    }
  } else if (seriesList[0].peak.w > 0) {
    const pk0 = seriesList[0].peak;
    const xPk = xForT(pk0.t);
    const yPk = yForW(pk0.w);
    c.fillStyle = 'rgb(251, 191, 36)';
    c.beginPath();
    c.arc(xPk, yPk, 5, 0, Math.PI * 2);
    c.fill();
    c.strokeStyle = 'rgb(15, 23, 42)';
    c.lineWidth = 1.5;
    c.stroke();

    const pkTxt = `Peak: ${Math.round(pk0.w)} W @ ${pk0.t.toFixed(1)}s (${Math.round(pk0.c)} RPM)${chosenStageLabel}`;
    c.font = '800 11px system-ui, sans-serif';
    const pkW = c.measureText(pkTxt).width + 14;
    const pkX = Math.max(padL + 4, Math.min(padL + plotW - pkW - 4, xPk + 8));
    const pkY = Math.max(4, yPk - 22);
    c.fillStyle = 'rgba(15, 23, 42, 0.90)';
    c.fillRect(pkX, pkY, pkW, 19);
    c.strokeStyle = pal.watt;
    c.lineWidth = 1.2;
    c.strokeRect(pkX, pkY, pkW, 19);
    c.fillStyle = 'rgb(248, 250, 252)';
    c.textAlign = 'left';
    c.fillText(pkTxt, pkX + 7, pkY + 13.5);
  }

  c.textAlign = 'left';
  return true;
}

/** @param {Array<Record<string, any>>} samples */
function normalizeCompareSeries(samples) {
  if (!samples || !samples.length) return [];
  const t0 = Number(samples[0].timestamp_ms) || 0;
  return samples.map((s) => ({
    t: t0 > 0 ? Math.max(0, (Number(s.timestamp_ms) - t0) / 1000) : Number(s.elapsed_s) || 0,
    w: Math.max(0, Number(s.watts) || 0),
    c: Math.max(0, Number(s.cadence_est) || 0),
  }));
}

/**
 * @param {HTMLCanvasElement | null} targetCanvas
 * @param {Record<string, any> | null} testA
 * @param {Record<string, any> | null} testB
 */
export function drawComparisonOverlayChart(targetCanvas, testA, testB) {
  if (!targetCanvas || !testA || !testB) return false;
  const sA = testA.samples || [];
  const sB = testB.samples || [];
  if (sA.length < 2 && sB.length < 2) return false;

  const surf = prepareCanvas(targetCanvas, 1140, 235);
  if (!surf) return false;
  const { ctx: c, w, h } = surf;
  const pal = getPalette();
  c.clearRect(0, 0, w, h);

  const pA = normalizeCompareSeries(sA);
  const pB = normalizeCompareSeries(sB);
  const maxT = Math.max(
    5,
    pA.length ? pA[pA.length - 1].t : 0,
    pB.length ? pB[pB.length - 1].t : 0
  );
  const maxW = Math.max(250, maxInList(pA, (x) => x.w) * 1.15, maxInList(pB, (x) => x.w) * 1.15);

  const padL = 50;
  const padR = 20;
  const padT = 24;
  const padB = 26;
  const plotW = Math.max(120, w - padL - padR);
  const plotH = Math.max(80, h - padT - padB);

  /** @param {number} t */
  const xT = (t) => padL + Math.max(0, Math.min(1, t / maxT)) * plotW;
  /** @param {number} v */
  const yW = (v) => padT + plotH - Math.max(0, Math.min(1, v / maxW)) * plotH;

  c.lineWidth = 1;
  c.font = '11px system-ui, sans-serif';
  for (let g = 0; g <= 4; g++) {
    const frac = g / 4;
    const gy = padT + plotH - frac * plotH;
    c.strokeStyle = pal.gridLine;
    c.beginPath();
    c.moveTo(padL, gy);
    c.lineTo(padL + plotW, gy);
    c.stroke();
    c.fillStyle = pal.mutedStrong;
    c.textAlign = 'right';
    c.fillText(`${Math.round(maxW * frac)} W`, padL - 6, gy + 4);
  }

  c.textAlign = 'center';
  for (let ti = 0; ti <= 5; ti++) {
    const tv = (maxT / 5) * ti;
    const gx = xT(tv);
    c.strokeStyle = pal.gridLine;
    c.beginPath();
    c.moveTo(gx, padT);
    c.lineTo(gx, padT + plotH);
    c.stroke();
    c.fillStyle = pal.mutedStrong;
    c.fillText(maxT <= 90 ? `${tv.toFixed(0)}s` : formatTime(Math.round(tv)), gx, h - 7);
  }

  /**
   * @param {Array<{ t: number, w: number }>} pts
   * @param {string} col
   */
  const strokePts = (pts, col) => {
    if (pts.length < 2) return;
    c.strokeStyle = col;
    c.lineWidth = 2.3;
    c.beginPath();
    for (let i = 0; i < pts.length; i++) {
      const xx = xT(pts[i].t);
      const yy = yW(pts[i].w);
      if (i === 0) c.moveTo(xx, yy);
      else c.lineTo(xx, yy);
    }
    c.stroke();
  };

  strokePts(pA, 'rgb(56, 189, 248)');
  strokePts(pB, 'rgb(192, 132, 252)');

  c.textAlign = 'left';
  c.font = '700 11px system-ui, sans-serif';
  const lblA = `■ A: ${testA.name || 'Test A'} (Gns ${testA.avgWatts}W / Peak ${testA.peakWatts}W)`;
  const lblB = `■ B: ${testB.name || 'Test B'} (Gns ${testB.avgWatts}W / Peak ${testB.peakWatts}W)`;
  c.fillStyle = 'rgb(56, 189, 248)';
  c.fillText(lblA, padL + 6, 15);
  const wAtxt = c.measureText(lblA).width;
  c.fillStyle = 'rgb(192, 132, 252)';
  c.fillText(lblB, Math.min(padL + plotW - 220, padL + 24 + wAtxt), 15);
  return true;
}
