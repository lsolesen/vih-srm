/**
 * @file Fysiologisk protokol-opsummering (Submax/Max-trappe, Wingate, 6s Peak, 5-min All-Out).
 * ARKITEKTUR-GRÆNSE (src/domain/): 100% fri for DOM/window og Firebase.
 */

import {
  computeRollingWindow,
  computeSingleSprintProfile,
  computeTimeWeightedMeanRange,
  computeTotalKj,
  extractTimeAndWatts,
  filterSprintActiveWindow,
  maxInList,
} from './sprintProfile.js';

// fallow-ignore-next-line complexity
function computeStageSummary(samples, athleteWeight) {
  if (!samples || samples.length === 0) return [];
  const weight = Number(athleteWeight) || 75;
  const groups = {};
  const order = [];

  for (let i = 0; i < samples.length; i++) {
    const st = samples[i].stage;
    if (st === undefined || st === null || st === '') continue;
    const key = String(st);
    if (!groups[key]) {
      groups[key] = { stage: st, indices: [] };
      order.push(key);
    }
    groups[key].indices.push(i);
  }

  order.sort((a, b) => (Number(a) || 0) - (Number(b) || 0));
  const stageList = [];

  for (let k = 0; k < order.length; k++) {
    const grp = groups[order[k]];
    const idxs = grp.indices;
    if (!idxs.length) continue;

    const firstS = samples[idxs[0]];
    const lastS = samples[idxs[idxs.length - 1]];
    const mode = lastS.mode || firstS.mode || 'ERG';
    const tW = Number(lastS.target_watts) || Number(firstS.target_watts) || 0;
    let brk = 0;
    for (let bi = 0; bi < idxs.length; bi++) {
      const bCand = Number(samples[idxs[bi]].brake_0x23) || 0;
      if (bCand > brk) brk = bCand;
    }
    if (!brk) brk = Number(lastS.brake_0x23) || Number(firstS.brake_0x23) || 0;

    let targetLabel =
      mode === 'MANUAL' ? `Bremse ${brk}` : mode === 'FREE' ? 'Fri' : tW > 0 ? `${tW} W` : '--';

    const subSamples = new Array(idxs.length);
    let peakRawStage = 0;
    let maxCadStage = 0;
    let ttpStageS = 0;
    let stageT0Ms = 0;
    for (let ss = 0; ss < idxs.length; ss++) {
      const sObj = samples[idxs[ss]];
      subSamples[ss] = sObj;
      const sesVal = sObj.step_elapsed_s;
      if (
        !stageT0Ms &&
        (sesVal === '' || sesVal === undefined || sesVal === null || Number(sesVal) >= -0.02)
      ) {
        stageT0Ms = Number(sObj.timestamp_ms) || 0;
      }
      const sw = Number(sObj.watts) || 0;
      const scad = Number(sObj.cadence_est) || 0;
      if (sw > peakRawStage) {
        peakRawStage = sw;
        if (
          sesVal !== '' &&
          sesVal !== undefined &&
          sesVal !== null &&
          !Number.isNaN(Number(sesVal))
        ) {
          ttpStageS = Math.max(0.05, Number(sesVal));
        } else if (stageT0Ms > 0) {
          ttpStageS = Math.max(0.05, (Number(sObj.timestamp_ms) - stageT0Ms) / 1000);
        }
      }
      if (scad > maxCadStage) maxCadStage = scad;
    }

    const rawSpanS =
      idxs.length > 1
        ? Math.max(0, (Number(lastS.timestamp_ms) - Number(firstS.timestamp_ms)) / 1000)
        : 0;
    const nomDur = mode === 'PERF' ? (rawSpanS <= 12 ? 6 : rawSpanS <= 45 ? 30 : 300) : 0;
    const evalSamples = mode === 'PERF' ? filterSprintActiveWindow(subSamples, nomDur) : subSamples;

    let eW = 0;
    let eCad = 0;
    let eHr = 0;
    let dtAll = 0;
    let dtHr = 0;
    let sumW = 0;
    let sumCad = 0;
    let sumHr = 0;
    let cntHr = 0;

    for (let m = 0; m < evalSamples.length; m++) {
      const cur = evalSamples[m];
      const cw = Number(cur.watts) || 0;
      const cc = Number(cur.cadence_est) || 0;
      const chr = Number(cur.hr_bpm) || 0;
      sumW += cw;
      sumCad += cc;
      if (chr >= 35) {
        sumHr += chr;
        cntHr++;
      }

      if (m > 0) {
        const prev = evalSamples[m - 1];
        let dt = (Number(cur.timestamp_ms) - Number(prev.timestamp_ms)) / 1000;
        if (!(dt > 0)) dt = (Number(cur.elapsed_s) || 0) - (Number(prev.elapsed_s) || 0);
        if (dt > 0 && dt <= 5.0) {
          const pw = Number(prev.watts) || 0;
          const pc = Number(prev.cadence_est) || 0;
          eW += 0.5 * (pw + cw) * dt;
          eCad += 0.5 * (pc + cc) * dt;
          dtAll += dt;

          const phr = Number(prev.hr_bpm) || 0;
          if (chr >= 35 && phr >= 35) {
            eHr += 0.5 * (phr + chr) * dt;
            dtHr += dt;
          }
        }
      }
    }

    const avgW = dtAll > 0.1 ? eW / dtAll : sumW / Math.max(1, evalSamples.length);
    const avgCad = dtAll > 0.1 ? eCad / dtAll : sumCad / Math.max(1, evalSamples.length);
    const avgHr = dtHr > 0.1 ? Math.round(eHr / dtHr) : cntHr > 0 ? Math.round(sumHr / cntHr) : 0;

    const steadyStartPos = Math.floor(evalSamples.length * 0.45);
    const steadyW = Math.round(
      computeTimeWeightedMeanRange(evalSamples, steadyStartPos, evalSamples.length - 1)
    );

    const best1sStage = Math.round(computeRollingWindow(evalSamples, 1.0, false, 0));
    const win6 = Math.min(6.0, Math.max(1.0, dtAll));
    const best6sStage = Math.round(computeRollingWindow(evalSamples, win6, false, 0));
    const best30sStage =
      nomDur === 30
        ? Math.round(
            computeRollingWindow(evalSamples, Math.min(30.0, Math.max(5.0, dtAll)), false, 0)
          )
        : Math.round(avgW);
    if (mode === 'PERF') {
      targetLabel = brk > 0 ? `Fast bremse ${brk}` : 'Fri (Rohloff-gear)';
    }

    const dispDurS =
      mode === 'PERF' && nomDur === 6 && dtAll >= 5.2 && dtAll <= 7.6
        ? 6.0
        : mode === 'PERF' && nomDur === 30 && dtAll >= 28.5 && dtAll <= 32.0
          ? 30.0
          : Number(dtAll.toFixed(1));

    stageList.push({
      stage: grp.stage,
      mode: mode,
      targetW: tW,
      brake: brk,
      targetLabel: targetLabel,
      avgW: nomDur === 30 ? best30sStage : Math.round(avgW),
      steadyW: steadyW,
      peakW: Math.round(peakRawStage),
      peakWkg: Number((peakRawStage / weight).toFixed(2)),
      meanWkg: Number(((nomDur === 6 ? best6sStage : avgW) / weight).toFixed(2)),
      timeToPeakS: Number(ttpStageS.toFixed(2)),
      best1sW: Math.max(best1sStage, Math.round(peakRawStage)),
      best6sW: best6sStage,
      avgCad: Number(avgCad.toFixed(1)),
      maxCad: Math.round(maxCadStage),
      avgHr: avgHr,
      durationS: dispDurS,
      samples: idxs.length,
    });
  }
  return stageList;
}

// fallow-ignore-next-line complexity
export function computeProtocolSummary(samples, meta) {
  const safeSamples = samples || [];
  const weight = Number(meta?.athleteWeight) || 75;
  const type = meta?.testType || 'GENERAL';
  const pre = extractTimeAndWatts(safeSamples);
  const n = safeSamples.length;

  const res = {
    testType: type,
    athleteWeight: weight,
    totalKj: Number(computeTotalKj(safeSamples, pre).toFixed(1)),
    best1sW: Math.round(computeRollingWindow(safeSamples, 1.0, false, 0, pre)),
    best5sW: Math.round(computeRollingWindow(safeSamples, 5.0, false, 0, pre)),
    best6sW: Math.round(computeRollingWindow(safeSamples, 6.0, false, 0, pre)),
    maxCadence: Math.round(maxInList(safeSamples, (s) => Number(s.cadence_est) || 0)),
  };

  let coreSamples = safeSamples;
  if (type === 'PEAK_6S' || type === 'WINGATE_30') {
    const stGroups = {};
    const stKeys = [];
    for (let cs = 0; cs < n; cs++) {
      const sk = String(safeSamples[cs].stage || '1');
      if (!stGroups[sk]) {
        stGroups[sk] = [];
        stKeys.push(sk);
      }
      stGroups[sk].push(safeSamples[cs]);
    }
    const nomD = type === 'WINGATE_30' ? 30 : 6;
    const combinedClean = [];
    let bestSingle6 = 0;
    let bestSingle5 = 0;
    for (let gk0 = 0; gk0 < stKeys.length; gk0++) {
      const cl = filterSprintActiveWindow(stGroups[stKeys[gk0]], nomD);
      for (let ci = 0; ci < cl.length; ci++) combinedClean.push(cl[ci]);
      const clPre = extractTimeAndWatts(cl);
      const cSpan = cl.length > 1 ? clPre.T[cl.length - 1] : 0;
      const b6s = Math.round(
        computeRollingWindow(cl, Math.min(6.0, Math.max(1.0, cSpan)), false, 0, clPre)
      );
      const b5s = Math.round(
        computeRollingWindow(cl, Math.min(5.0, Math.max(1.0, cSpan)), false, 0, clPre)
      );
      if (b6s > bestSingle6) bestSingle6 = b6s;
      if (b5s > bestSingle5) bestSingle5 = b5s;
    }
    if (combinedClean.length >= 3) coreSamples = combinedClean;
    if (bestSingle6 > 0) res.best6sW = bestSingle6;
    if (bestSingle5 > 0) res.best5sW = bestSingle5;
  } else if (type === 'ALLOUT_5M') {
    const filtered5m = [];
    for (let c5 = 0; c5 < n; c5++) {
      const ses5 = safeSamples[c5].step_elapsed_s;
      if (ses5 === '' || ses5 === undefined || ses5 === null || Number(ses5) >= -0.05) {
        filtered5m.push(safeSamples[c5]);
      }
    }
    if (filtered5m.length >= 3) coreSamples = filtered5m;
  }

  const corePre = coreSamples === safeSamples ? pre : extractTimeAndWatts(coreSamples);
  const nCore = coreSamples.length;
  const activeDuration = nCore > 1 ? corePre.T[nCore - 1] : 0;
  const meanW =
    activeDuration > 0.05
      ? corePre.E[nCore - 1] / activeDuration
      : computeTimeWeightedMeanRange(coreSamples, 0, nCore - 1);

  res.meanWatts = Number(meanW.toFixed(1));
  res.meanWkg = Number((meanW / weight).toFixed(2));
  res.peakWatts = Math.round(maxInList(safeSamples, (s) => Number(s.watts) || 0));
  res.peakWkg = Number((res.peakWatts / weight).toFixed(2));

  let peakIdx = 0;
  for (let p = 0; p < n; p++) {
    if (pre.w[p] >= res.peakWatts) {
      peakIdx = p;
      break;
    }
  }
  if (n > 0) {
    const pkSample = safeSamples[peakIdx];
    const pkStepS = Number(pkSample.step_elapsed_s);
    if (
      (type === 'PEAK_6S' || type === 'WINGATE_30') &&
      !Number.isNaN(pkStepS) &&
      pkSample.step_elapsed_s !== ''
    ) {
      res.timeToPeakS = Number(Math.max(0.05, pkStepS).toFixed(2));
    } else {
      const pkStage = pkSample.stage;
      let stStartIdx = 0;
      if (pkStage !== undefined && pkStage !== null && pkStage !== '') {
        for (let si0 = 0; si0 <= peakIdx; si0++) {
          if (String(safeSamples[si0].stage) === String(pkStage)) {
            stStartIdx = si0;
            break;
          }
        }
      }
      res.timeToPeakS = Number(Math.max(0, pre.t[peakIdx] - pre.t[stStartIdx]).toFixed(2));
    }
  } else {
    res.timeToPeakS = 0;
  }

  if (type === 'STEP_MAX' && meta && meta.stepConfig) {
    const sc = meta.stepConfig;
    const lastStage = meta.finalStage || 1;
    const secInLast = meta.finalSecInStage || 0;
    const durS = sc.durS || 180;
    const incW = sc.incW || 30;
    const startW = sc.startW || 100;
    const completedStages = lastStage - 1;
    let wmax;
    if (completedStages <= 0) {
      wmax = startW * (secInLast / durS);
    } else {
      const lastCompletedW = startW + (completedStages - 1) * incW;
      wmax = lastCompletedW + (secInLast / durS) * incW;
    }
    res.wmax = Number(wmax.toFixed(1));
    res.wmaxWkg = Number((wmax / weight).toFixed(2));
    const estVo2L = 0.01141 * wmax + 0.435;
    res.estVo2MaxMlKg = Number(((estVo2L * 1000) / weight).toFixed(1));
  }

  if ((type === 'WINGATE_30' || type === 'PEAK_6S') && n > 1) {
    const stGroups2 = {};
    const stKeys2 = [];
    for (let gi = 0; gi < n; gi++) {
      const sk2 = String(safeSamples[gi].stage || '1');
      if (!stGroups2[sk2]) {
        stGroups2[sk2] = [];
        stKeys2.push(sk2);
      }
      stGroups2[sk2].push(safeSamples[gi]);
    }
    let bestStageRaw = safeSamples;
    let bestStgVal = -1;
    for (let gk = 0; gk < stKeys2.length; gk++) {
      const arrG = stGroups2[stKeys2[gk]];
      const pkG = maxInList(arrG, (x) => Number(x.watts) || 0);
      if (pkG > bestStgVal && arrG.length >= 3) {
        bestStgVal = pkG;
        bestStageRaw = arrG;
      }
    }
    const bestProf = computeSingleSprintProfile(bestStageRaw, type, weight);
    res.timeBins = bestProf.timeBins;
    if (type === 'WINGATE_30') {
      res.meanWatts = bestProf.meanWatts;
      res.meanWkg = bestProf.meanWkg;
      res.wingatePeak5s = bestProf.wingatePeak5s;
      res.wingateMin5s = bestProf.wingateMin5s;
      res.powerDropW = bestProf.powerDropW;
      res.powerDropWkg = Number((bestProf.powerDropW / weight).toFixed(2));
      res.fatigueRateWs = bestProf.fatigueRateWs;
      res.fatigueIndexPct = bestProf.fatigueIndexPct;
    }
  }

  if (type === 'ALLOUT_5M' && n > 1) {
    const midTime = pre.t[0] + (pre.t[n - 1] - pre.t[0]) * 0.5;
    let midIdx = Math.floor(n / 2);
    for (let mi = 0; mi < n; mi++) {
      if (pre.t[mi] >= midTime) {
        midIdx = mi;
        break;
      }
    }
    const h1 = computeTimeWeightedMeanRange(safeSamples, 0, Math.max(0, midIdx));
    const h2 = computeTimeWeightedMeanRange(safeSamples, Math.min(n - 1, midIdx), n - 1);
    res.firstHalfW = Math.round(h1);
    res.secondHalfW = Math.round(h2);
    res.splitDiffPct = h1 > 0 ? Number((((h2 - h1) / h1) * 100).toFixed(1)) : 0;
  }

  res.stages = computeStageSummary(safeSamples, weight);
  if ((type === 'PEAK_6S' || type === 'WINGATE_30') && res.stages && res.stages.length >= 1) {
    res.sprintCount = res.stages.length;
    let bestSprint6s = 0;
    let bestSprintIdx = 1;
    for (let si = 0; si < res.stages.length; si++) {
      const stItem = res.stages[si];
      const candW = type === 'PEAK_6S' ? stItem.best6sW || stItem.avgW : stItem.avgW;
      if (candW > bestSprint6s) {
        bestSprint6s = candW;
        bestSprintIdx = stItem.stage;
      }
    }
    if (type === 'PEAK_6S' && bestSprint6s > 0) {
      res.bestSprintMeanW = bestSprint6s;
      res.bestSprintMeanWkg = Number((bestSprint6s / weight).toFixed(2));
      res.bestSprintNum = bestSprintIdx;
      res.best6sW = bestSprint6s;
    }
  }
  return res;
}
