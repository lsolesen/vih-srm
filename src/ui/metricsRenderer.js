/**
 * @file HTML-rendering af protokol-resumékort og trin-/sprint-tabeller.
 * ARKITEKTUR-GRÆNSE (src/ui/): Ingen DOM-opslag, ren HTML-strenggenerering med escapeHtml.
 */

import { escapeHtml } from './dom.js';

/** @param {Record<string, any>} summary */
function renderWingateBinsTable(summary) {
  const refPeak = summary.wingatePeak5s || summary.peakWatts || 1;
  let html =
    '<div style="margin-top:0.65rem; overflow-x:auto;">' +
    '<table style="font-size:0.81rem;"><thead><tr>' +
    '<th>5s Interval</th><th>Gns. Effekt</th><th>Relativ</th><th>Maks i 5s</th><th>Kadence</th><th>% af Peak (5s)</th>' +
    '</tr></thead><tbody>';
  for (const bin of summary.timeBins) {
    const pct = Math.min(100, Math.round((bin.avgW / refPeak) * 100));
    html +=
      `<tr><td><strong>${escapeHtml(bin.label)}</strong></td>` +
      `<td><strong style="color:var(--watt);">${bin.avgW} W</strong></td>` +
      `<td>${bin.wkg} W/kg</td><td>${bin.maxW} W</td><td>${bin.avgCad} RPM</td><td>${pct} %</td></tr>`;
  }
  return `${html}</tbody></table></div>`;
}

/**
 * @param {Array<Record<string, any>>} stages
 * @param {number} weight
 */
function renderPerfSprintTable(stages, weight) {
  let bestPeak = 0;
  for (const sp of stages) {
    if ((sp.peakW || 0) > bestPeak) bestPeak = sp.peakW;
  }
  let html =
    '<div style="margin-top:0.65rem; overflow-x:auto;">' +
    '<table style="font-size:0.81rem;"><thead><tr>' +
    '<th>Sprint (Klik for visning)</th><th>Belastning</th><th>Peak Watt</th><th>Sprint Gns. (6s/30s)</th><th>Relativ (Peak / Gns)</th><th>Tid til Peak</th><th>Maks / Gns RPM</th>' +
    '</tr></thead><tbody>';
  for (const sp of stages) {
    const isBest = (sp.peakW || 0) >= bestPeak && bestPeak > 0;
    const pkVal = sp.peakW || sp.avgW;
    const meanSprint = sp.best6sW && sp.durationS <= 10 ? sp.best6sW : sp.avgW;
    const pkWkg = sp.peakWkg !== undefined ? sp.peakWkg : Number((pkVal / weight).toFixed(2));
    const mnWkg = sp.meanWkg !== undefined ? sp.meanWkg : Number((meanSprint / weight).toFixed(2));
    const ttpTxt = sp.timeToPeakS ? `${sp.timeToPeakS} s` : '--';
    const stageStr = escapeHtml(String(sp.stage));
    const bgStyle = isBest ? ' background:rgba(34,197,94,0.10);' : '';
    html +=
      `<tr class="sprint-select-row" data-sprint-stage="${stageStr}" style="cursor:pointer;${bgStyle}" title="Klik for at fokusere grafen på Sprint #${stageStr}">` +
      `<td><strong>Sprint #${stageStr}</strong> (${sp.durationS}s)${isBest ? ' ★' : ''}</td>` +
      `<td>${escapeHtml(sp.targetLabel || 'Fri')}</td>` +
      `<td><strong style="color:var(--warn);">${pkVal} W</strong></td>` +
      `<td><strong style="color:var(--watt);">${meanSprint} W</strong></td>` +
      `<td>${pkWkg} / ${mnWkg} W/kg</td><td>${ttpTxt}</td>` +
      `<td>${sp.maxCad || Math.round(sp.avgCad)} / ${sp.avgCad} RPM</td></tr>`;
  }
  return `${html}</tbody></table></div>`;
}

/** @param {Array<Record<string, any>>} stages */
function renderStepStagesTable(stages) {
  let html =
    '<div style="margin-top:0.65rem; overflow-x:auto;">' +
    '<table style="font-size:0.8rem;"><thead><tr>' +
    '<th>Trin / Blok</th><th>Mål / Bremse</th><th>Gns. Watt</th><th>Stabil fase</th><th>Kadence</th><th>Puls</th>' +
    '</tr></thead><tbody>';
  for (const st of stages) {
    const lbl = st.targetLabel || (st.targetW ? `${st.targetW} W` : '--');
    html +=
      `<tr><td><strong>#${escapeHtml(String(st.stage))}</strong> (${st.durationS}s)</td>` +
      `<td>${escapeHtml(lbl)}</td><td><strong>${st.avgW} W</strong></td>` +
      `<td>${st.steadyW} W</td><td>${st.avgCad} RPM</td>` +
      `<td>${st.avgHr > 0 ? `${st.avgHr} BPM` : '--'}</td></tr>`;
  }
  return `${html}</tbody></table></div>`;
}

/**
 * @param {Array<Record<string, any>> | undefined} stages
 * @param {Record<string, any> | undefined} summary
 */
export function renderStagesTableHtml(stages, summary) {
  if (
    summary &&
    summary.testType === 'WINGATE_30' &&
    summary.timeBins &&
    summary.timeBins.length >= 2 &&
    (!stages || stages.length < 2)
  ) {
    return renderWingateBinsTable(summary);
  }
  if (!stages || stages.length < 2) return '';
  if (stages[0]?.mode === 'PERF') {
    return renderPerfSprintTable(stages, summary?.athleteWeight || 75);
  }
  return renderStepStagesTable(stages);
}

/** @param {Record<string, any> | undefined} summary */
export function renderSummaryCardsHtml(summary) {
  if (!summary) return '';
  /** @type {Array<{ k: string, v: string }>} */
  const items = [];
  if (summary.testType === 'STEP_MAX' && summary.wmax !== undefined) {
    items.push(
      { k: 'Wmax / MAP (Kuipers)', v: `${summary.wmax} W` },
      { k: 'Relativ Wmax', v: `${summary.wmaxWkg} W/kg` },
      { k: 'Est. VO2max (MAP)', v: `${summary.estVo2MaxMlKg} mL/kg/min` },
      { k: 'Peak Watt', v: `${summary.peakWatts} W` }
    );
  } else if (summary.testType === 'WINGATE_30') {
    const dropTxt = summary.powerDropW !== undefined ? ` (−${summary.powerDropW} W)` : '';
    const ratePrefix = summary.fatigueRateWs ? `−${summary.fatigueRateWs} W/s • ` : '';
    items.push(
      { k: 'Peak Power (Max / 5s)', v: `${summary.peakWatts} / ${summary.wingatePeak5s} W` },
      { k: 'Peak Relativ', v: `${summary.peakWkg} W/kg` },
      { k: '30s Mean Power', v: `${summary.meanWatts} W (${summary.meanWkg} W/kg)` },
      { k: 'Min Power (Sidste 5s)', v: `${summary.wingateMin5s} W` },
      { k: 'Fatigue Index', v: `${summary.fatigueIndexPct} %${dropTxt}` },
      { k: 'Udmattelse / Arbejde', v: `${ratePrefix}${summary.totalKj} kJ` }
    );
  } else if (summary.testType === 'PEAK_6S') {
    const mean6W = summary.best6sW > 0 ? summary.best6sW : summary.meanWatts;
    const mean6Wkg = Number((mean6W / (summary.athleteWeight || 75)).toFixed(2));
    items.push(
      { k: 'Bedste Peak Power', v: `${summary.peakWatts} W (${summary.peakWkg} W/kg)` },
      { k: 'Bedste 6s Gns.', v: `${mean6W} W (${mean6Wkg} W/kg)` },
      summary.sprintCount && summary.sprintCount > 1
        ? {
            k: 'Antal Sprinter',
            v: `${summary.sprintCount} stk (Bedst: #${summary.bestSprintNum || 1})`,
          }
        : { k: 'Tid til Peak', v: `${summary.timeToPeakS} sek` },
      { k: 'Maks Kadence', v: `${summary.maxCadence} RPM` }
    );
  } else if (summary.testType === 'ALLOUT_5M') {
    const sign = summary.splitDiffPct > 0 ? '+' : '';
    items.push(
      { k: '5-min Mean Power', v: `${summary.meanWatts} W` },
      { k: '5-min Relativ', v: `${summary.meanWkg} W/kg` },
      {
        k: '1. vs 2. Halvdel',
        v: `${summary.firstHalfW} W → ${summary.secondHalfW} W (${sign}${summary.splitDiffPct}%)`,
      },
      { k: 'Total Arbejde', v: `${summary.totalKj} kJ` }
    );
  } else {
    items.push(
      { k: 'Tidsvægtet Gns.', v: `${summary.meanWatts} W (${summary.meanWkg} W/kg)` },
      { k: 'Peak Effekt (1s / 5s)', v: `${summary.peakWatts} / ${summary.best5sW} W` },
      { k: 'Total Arbejde', v: `${summary.totalKj} kJ` },
      { k: 'Maks Kadence', v: `${summary.maxCadence} RPM` }
    );
  }

  return items
    .map(
      (it) =>
        `<div class="res-item"><div class="k">${escapeHtml(it.k)}</div><div class="v">${escapeHtml(it.v)}</div></div>`
    )
    .join('');
}
