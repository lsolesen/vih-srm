/**
 * @file Rene tidsserie-, rullende-effekt- og sprintprofil-beregninger.
 * ARKITEKTUR-GRÆNSE (src/domain/): 100% fri for DOM/window og Firebase.
 */

/**
 * Finder maksimumværdi i en liste ud fra en projektionsfunktion.
 * @template T
 * @param {T[]} arr
 * @param {(item: T) => number} fn
 * @returns {number}
 */
export function maxInList(arr, fn) {
  let m = 0;
  for (let i = 0; i < arr.length; i++) {
    const v = fn(arr[i]);
    if (v > m) m = v;
  }
  return m;
}

export function extractTimeAndWatts(samples) {
  const n = samples ? samples.length : 0;
  const t = new Array(n);
  const w = new Array(n);
  if (n === 0) return { t: t, w: w, E: [], T: [] };

  const t0Ms = Number(samples[0].timestamp_ms) || 0;
  for (let i = 0; i < n; i++) {
    w[i] = Math.max(0, Number(samples[i].watts) || 0);
    let tCur =
      t0Ms > 0 && Number(samples[i].timestamp_ms) > 0
        ? (Number(samples[i].timestamp_ms) - t0Ms) / 1000
        : Number(samples[i].elapsed_s) || 0;
    if (i > 0 && tCur < t[i - 1]) tCur = t[i - 1];
    t[i] = tCur;
  }

  const E = new Array(n);
  const T = new Array(n);
  E[0] = 0;
  T[0] = 0;
  for (let k = 1; k < n; k++) {
    const dt = t[k] - t[k - 1];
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

export function computeTimeWeightedMeanRange(samples, startIdx, endIdx) {
  if (!samples || samples.length === 0) return 0;
  const sIdx = Math.max(0, startIdx || 0);
  const eIdx = Math.min(samples.length - 1, endIdx !== undefined ? endIdx : samples.length - 1);
  if (eIdx < sIdx) return 0;
  if (eIdx === sIdx) return Number(samples[sIdx].watts) || 0;

  let energy = 0;
  let activeDt = 0;
  let sumW = Number(samples[sIdx].watts) || 0;
  let cnt = 1;

  for (let i = sIdx + 1; i <= eIdx; i++) {
    const wPrev = Number(samples[i - 1].watts) || 0;
    const wCur = Number(samples[i].watts) || 0;
    sumW += wCur;
    cnt++;
    let dt = (Number(samples[i].timestamp_ms) - Number(samples[i - 1].timestamp_ms)) / 1000;
    if (!(dt > 0)) {
      dt = (Number(samples[i].elapsed_s) || 0) - (Number(samples[i - 1].elapsed_s) || 0);
    }
    if (dt > 0 && dt <= 5.0) {
      energy += 0.5 * (wPrev + wCur) * dt;
      activeDt += dt;
    }
  }
  return activeDt > 0.05 ? energy / activeDt : sumW / cnt;
}

export function computeRollingWindow(samples, windowSec, findMin, minEndSec, precomputed) {
  if (!samples || samples.length === 0) return 0;
  if (samples.length === 1) return Number(samples[0].watts) || 0;

  const data = precomputed || extractTimeAndWatts(samples);
  const t = data.t;
  const w = data.w;
  const E = data.E;
  const T = data.T;
  const n = t.length;
  const totalSpan = t[n - 1] - t[0];

  if (totalSpan <= windowSec) {
    if (T[n - 1] > 0.05) return E[n - 1] / T[n - 1];
    return computeTimeWeightedMeanRange(samples, 0, n - 1);
  }

  let best = findMin ? Number.POSITIVE_INFINITY : 0;
  let found = false;
  let left = 0;
  const minEnd = minEndSec || 0;

  for (let right = 1; right < n; right++) {
    const tEnd = t[right];
    if (tEnd - t[0] < windowSec) continue;
    if (findMin && (tEnd < minEnd || w[right] <= 0)) continue;

    const tStart = tEnd - windowSec;
    while (left + 1 < right && t[left + 1] <= tStart) {
      left++;
    }

    const segDt = t[left + 1] - t[left];
    let ePartial = 0;
    let tPartial = 0;
    if (segDt > 0 && segDt <= 5.0 && tStart > t[left]) {
      const frac = (tStart - t[left]) / segDt;
      const wStart = w[left] + frac * (w[left + 1] - w[left]);
      tPartial = tStart - t[left];
      ePartial = 0.5 * (w[left] + wStart) * tPartial;
    }

    const eWin = E[right] - E[left] - ePartial;
    const tWin = T[right] - T[left] - tPartial;
    if (tWin >= windowSec * 0.85) {
      const avg = eWin / tWin;
      if (!findMin) {
        if (avg > best) {
          best = avg;
          found = true;
        }
      } else {
        if (avg > 5 && avg < best) {
          best = avg;
          found = true;
        }
      }
    }
  }

  if (!found) {
    return T[n - 1] > 0.05 ? E[n - 1] / T[n - 1] : computeTimeWeightedMeanRange(samples, 0, n - 1);
  }
  return best;
}

export function computeRollingBest(samples, windowSec) {
  return computeRollingWindow(samples, windowSec, false, 0, null);
}

export function computeTotalKj(samples, precomputed) {
  if (!samples || samples.length < 2) return 0;
  const data = precomputed || extractTimeAndWatts(samples);
  return data.E[data.E.length - 1] / 1000;
}

export function filterSprintActiveWindow(subSamples, nominalDurSec) {
  if (!subSamples || subSamples.length === 0) return [];
  const pos = [];
  let maxBrk = 0;
  for (let i = 0; i < subSamples.length; i++) {
    const s = subSamples[i];
    const ses = s.step_elapsed_s;
    const hasSes = ses !== '' && ses !== undefined && ses !== null && !Number.isNaN(Number(ses));
    const tRel = hasSes ? Number(ses) : 0;
    if (hasSes && tRel < -0.05) continue;
    const b = Number(s.brake_0x23) || 0;
    if (b > maxBrk) maxBrk = b;
    pos.push({ s: s, t: tRel, hasSes: hasSes });
  }
  if (pos.length < 3) return subSamples.slice();

  let startIdx = 0;
  if (maxBrk > 1400) {
    const w0 = Number(pos[0].s.watts) || 0;
    const b0 = Number(pos[0].s.brake_0x23) || 0;
    for (let k = 1; k < pos.length; k++) {
      if (pos[k].t > 1.05) break;
      const wk = Number(pos[k].s.watts) || 0;
      if ((b0 <= 1200 || wk >= w0 + 130) && wk > w0 + 80) {
        startIdx = k;
        break;
      }
    }
  }

  let trimmed = pos.slice(startIdx);
  if (trimmed.length < 3) trimmed = pos;

  const nom = nominalDurSec || 0;
  const out = [];
  let peakSeen = 0;
  for (let m = 0; m < trimmed.length; m++) {
    const item = trimmed[m];
    const wm = Number(item.s.watts) || 0;
    if (wm > peakSeen) peakSeen = wm;
    if (nom > 0 && item.hasSes && item.t > nom + 0.05) {
      if (item.t > nom + 1.25) break;
      if (wm < peakSeen * 0.42) break;
    }
    out.push(item.s);
  }
  return out.length >= 3 ? out : trimmed.map((x) => x.s);
}

// fallow-ignore-next-line complexity
export function computeSingleSprintProfile(stageSamples, type, weight) {
  const nomDur = type === 'WINGATE_30' ? 30 : 6;
  let clean = filterSprintActiveWindow(stageSamples, nomDur);
  if (clean.length < 2) clean = stageSamples || [];
  const pre = extractTimeAndWatts(clean);
  const n = clean.length;
  let meanW =
    n > 1 && pre.T[n - 1] > 0.05
      ? pre.E[n - 1] / pre.T[n - 1]
      : computeTimeWeightedMeanRange(clean, 0, n - 1);
  if (type === 'PEAK_6S' && n > 2) {
    const b6 = computeRollingWindow(
      clean,
      Math.min(6.0, Math.max(1.0, pre.T[n - 1])),
      false,
      0,
      pre
    );
    if (b6 > 0) meanW = b6;
  }
  const pkW = Math.round(maxInList(clean, (s) => Number(s.watts) || 0));
  const maxCad = Math.round(maxInList(clean, (s) => Number(s.cadence_est) || 0));
  let pkIdx = 0;
  for (let i = 0; i < n; i++) {
    if ((Number(clean[i].watts) || 0) >= pkW) {
      pkIdx = i;
      break;
    }
  }
  const ttp =
    n > 0
      ? clean[pkIdx].step_elapsed_s !== '' &&
        clean[pkIdx].step_elapsed_s !== undefined &&
        !Number.isNaN(Number(clean[pkIdx].step_elapsed_s))
        ? Math.max(0.05, Number(clean[pkIdx].step_elapsed_s))
        : pre.t[pkIdx]
      : 0;

  const profT0 = n > 0 ? Number(clean[0].timestamp_ms) || 0 : 0;
  const binSec = type === 'WINGATE_30' ? 5 : 1;
  const numBins = 6;
  const bins = [];
  for (let b = 0; b < numBins; b++) {
    const bStart = b * binSec;
    const bEnd = (b + 1) * binSec;
    let bW = 0;
    let bCad = 0;
    let bCnt = 0;
    let bMaxW = 0;
    for (let pi = 0; pi < n; pi++) {
      const ps = clean[pi];
      const relS =
        profT0 > 0 ? (Number(ps.timestamp_ms) - profT0) / 1000 : Number(ps.step_elapsed_s) || 0;
      if (relS >= bStart - 0.04 && (relS < bEnd || (b === numBins - 1 && relS <= bEnd + 1.1))) {
        const pw = Math.max(0, Number(ps.watts) || 0);
        const pc = Math.max(0, Number(ps.cadence_est) || 0);
        bW += pw;
        bCad += pc;
        bCnt++;
        if (pw > bMaxW) bMaxW = pw;
      }
    }
    if (bCnt > 0) {
      const meanBinW = Math.round(bW / bCnt);
      bins.push({
        label: `${bStart}–${bEnd}s`,
        startS: bStart,
        endS: bEnd,
        avgW: meanBinW,
        wkg: Number((meanBinW / weight).toFixed(2)),
        maxW: Math.round(bMaxW),
        avgCad: Math.round(bCad / bCnt),
      });
    }
  }

  const out = {
    meanWatts: Number(meanW.toFixed(1)),
    meanWkg: Number((meanW / weight).toFixed(2)),
    peakWatts: pkW,
    peakWkg: Number((pkW / weight).toFixed(2)),
    timeToPeakS: Number(ttp.toFixed(2)),
    maxCadence: maxCad,
    totalKj: Number(computeTotalKj(clean, pre).toFixed(1)),
    timeBins: bins,
  };

  if (type === 'WINGATE_30' && n > 1) {
    let peak5 = Math.round(computeRollingWindow(clean, 5.0, false, 0, pre)) || pkW;
    const totalSpan = pre.t[n - 1] - pre.t[0];
    const searchAfterSec = Math.max(pre.t[pkIdx] + 3.0, pre.t[0] + totalSpan * 0.4);
    let min5 = computeRollingWindow(clean, 5.0, true, searchAfterSec, pre);
    if (bins.length >= 4) {
      const maxBinW = maxInList(bins, (x) => x.avgW);
      let minBinW = bins[bins.length - 1].avgW;
      for (let mb = Math.floor(bins.length / 2); mb < bins.length; mb++) {
        if (bins[mb].avgW > 0 && bins[mb].avgW < minBinW) minBinW = bins[mb].avgW;
      }
      if (maxBinW > peak5) peak5 = maxBinW;
      if (!(min5 > 0) || min5 > peak5) min5 = minBinW;
    }
    if (!(min5 > 0) || min5 > peak5) min5 = peak5;
    out.wingatePeak5s = Math.round(peak5);
    out.wingateMin5s = Math.round(min5);
    out.powerDropW = Math.max(0, Math.round(peak5 - min5));
    const dropSpanS = Math.max(5, (totalSpan || 30) - Math.min(8, out.timeToPeakS || 2));
    out.fatigueRateWs = Number((out.powerDropW / dropSpanS).toFixed(1));
    out.fatigueIndexPct = peak5 > 0 ? Number((((peak5 - min5) / peak5) * 100).toFixed(1)) : 0;
  }
  return out;
}
