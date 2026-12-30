/**
 * @file Test-arkiv, seneste tests, detaljevisning, A/B-sammenligning og crash-draft gendannelse.
 * ARKITEKTUR-GRÆNSE (src/ui/): UI-rendering og event-binding; data via localTestDb og domæne via protocolSummary.
 */

import {
  clearActiveDraft,
  deleteTestRecord,
  getActiveDraft,
  getAllTestRecords,
  saveTestRecord,
} from '../data/localTestDb.js';
import { computeProtocolSummary } from '../domain/protocolSummary.js';
import { drawComparisonOverlayChart } from './analysisCharts.js';
import { escapeHtml, getCanvas, getEl } from './dom.js';
import { downloadCSV, downloadFIT, downloadTestJSON, printTestReport } from './exportDownloads.js';
import { drawLiveChart } from './liveChart.js';
import { renderStagesTableHtml, renderSummaryCardsHtml } from './metricsRenderer.js';

/**
 * @param {number} v
 * @param {string} unit
 */
function formatDelta(v, unit) {
  return `${v > 0 ? '+' : ''}${v} ${unit}`;
}

/** @param {Record<string, any>} t */
function formatKeyMetric(t) {
  if (!t.summary) return '--';
  if (t.summary.wmax) return `Wmax: ${t.summary.wmax} W (${t.summary.wmaxWkg} W/kg)`;
  if (t.testType === 'WINGATE_30') {
    return `FI: ${t.summary.fatigueIndexPct}% • ${t.summary.peakWkg} W/kg`;
  }
  if (t.testType === 'PEAK_6S') {
    return `6s: ${t.summary.best6sW || t.avgWatts}W • Peak: ${t.peakWatts}W`;
  }
  if (t.testType === 'ALLOUT_5M') {
    return `${t.summary.meanWkg} W/kg • ${t.summary.totalKj} kJ`;
  }
  if (t.summary.meanWkg) return `${t.summary.meanWkg} W/kg`;
  return '--';
}

/**
 * @param {{
 *   state: Record<string, any>,
 *   onRefreshWingateDetail: () => void,
 *   onSwitchToTestsView: () => void
 * }} ctx
 */
export function createArchiveView(ctx) {
  /** @type {Record<string, any> | null} */
  let activeDetailTest = null;
  /** @type {number[]} */
  let compareSelectedIds = [];
  let detailSprintFocusMode = 'BEST';

  /** @param {Array<Record<string, any>>} all */
  function renderRecentTests(all) {
    const sec = getEl('recentTestsSection');
    const listEl = getEl('recentTestsList');
    if (!sec || !listEl) return;
    if (!all || all.length === 0) {
      sec.style.display = 'none';
      listEl.innerHTML = '';
      return;
    }
    sec.style.display = 'block';
    const top3 = all.slice(0, 3);
    const countEl = getEl('recentTestsCount');
    if (countEl) countEl.textContent = String(Math.min(all.length, 3));
    listEl.innerHTML = top3
      .map(
        (t) =>
          `<div class="recent-item"><div class="recent-item-meta"><strong>${escapeHtml(t.name)}</strong><span>${t.durationS}s &bull; Gns ${t.avgWatts} W &bull; Peak ${t.peakWatts} W</span></div><div class="recent-item-btns"><button type="button" data-recent-action="fit" data-id="${t.id}">FIT</button><button type="button" data-recent-action="json" data-id="${t.id}">JSON</button><button type="button" data-recent-action="csv" data-id="${t.id}">CSV</button></div></div>`
      )
      .join('');
  }

  async function updateNavTestCount() {
    const all = await getAllTestRecords();
    const badge = getEl('navTestCount');
    if (badge) badge.textContent = String(all.length);
    renderRecentTests(all);
  }

  /** @param {Array<Record<string, any>>} [allTests] */
  async function renderComparePanel(allTests) {
    const panel = getEl('compareTestsPanel');
    const clearBtn = getEl('clearCompareBtn');
    const hintPill = getEl('compareHintPill');
    if (!panel) return;
    const list = allTests || (await getAllTestRecords());
    /** @type {Array<Record<string, any>>} */
    const picked = [];
    for (const id of compareSelectedIds) {
      const found = list.find((item) => item.id === id);
      if (found) picked.push(found);
    }
    if (clearBtn) clearBtn.style.display = picked.length > 0 ? 'inline-flex' : 'none';
    if (hintPill) {
      hintPill.textContent =
        picked.length === 1
          ? '1 test valgt – vælg 1 test mere i kolonnen "Sml." for overlay-sammenligning'
          : picked.length >= 2
            ? 'Sammenligner 2 valgte tests (A vs. B)'
            : 'Markér 2 tests i "Sml." for direkte overlay-sammenligning';
    }
    if (picked.length < 2) {
      panel.style.display = 'none';
      return;
    }

    const [A, B] = picked;
    panel.style.display = 'block';
    const titleEl = getEl('compareTestsTitle');
    if (titleEl) {
      titleEl.textContent = `Sammenligning: A (${A.name})  vs.  B (${B.name})`;
    }
    const dAvg = (Number(B.avgWatts) || 0) - (Number(A.avgWatts) || 0);
    const dPeak = (Number(B.peakWatts) || 0) - (Number(A.peakWatts) || 0);
    const kjA = A.summary?.totalKj || 0;
    const kjB = B.summary?.totalKj || 0;
    const dKj = Number((kjB - kjA).toFixed(1));
    const grid = getEl('compareDeltaGrid');
    if (grid) {
      grid.innerHTML =
        `<div class="res-item"><div class="k">Gns. Effekt (A → B)</div><div class="v">${A.avgWatts} → ${B.avgWatts} W (${formatDelta(dAvg, 'W')})</div></div>` +
        `<div class="res-item"><div class="k">Peak Effekt (A → B)</div><div class="v">${A.peakWatts} → ${B.peakWatts} W (${formatDelta(dPeak, 'W')})</div></div>` +
        `<div class="res-item"><div class="k">Varighed (A → B)</div><div class="v">${A.durationS}s → ${B.durationS}s</div></div>` +
        `<div class="res-item"><div class="k">Arbejde (A → B)</div><div class="v">${kjA} → ${kjB} kJ (${formatDelta(dKj, 'kJ')})</div></div>`;
    }
    drawComparisonOverlayChart(getCanvas('compareOverlayCanvas'), A, B);
  }

  /**
   * @param {Record<string, any>} test
   * @param {Array<Record<string, any>>} [allTests]
   */
  function openSavedTestDetail(test, allTests) {
    if (!test) return;
    const sumObj =
      test.summary ||
      computeProtocolSummary(test.samples || [], {
        testType: test.testType,
        athleteWeight: test.athleteWeight || 75,
      });
    activeDetailTest = { ...test, summary: sumObj };
    detailSprintFocusMode =
      sumObj.stages?.length > 1 && (test.testType === 'PEAK_6S' || test.testType === 'WINGATE_30')
        ? 'OVERLAY'
        : 'BEST';

    const detailBox = getEl('selectedTestDetail');
    if (detailBox) detailBox.style.display = 'block';
    const detailTitle = getEl('detailTitle');
    if (detailTitle) detailTitle.textContent = test.name;
    const flagsTxt = test.qcFlags?.length ? ` • Flag: ${test.qcFlags.join(', ')}` : '';
    const detailMeta = getEl('detailMeta');
    if (detailMeta) {
      detailMeta.textContent =
        `${new Date(test.createdAt).toLocaleString('da-DK')} • Type: ${test.testType || 'GENERAL'}` +
        ` • Vægt: ${test.athleteWeight || 75} kg • ${test.sampleCount} målinger • QC: ${test.qcStatus}${flagsTxt}`;
    }

    if (allTests && allTests.length > 0) {
      const idx = allTests.findIndex((item) => item.id === test.id);
      const prevBtn = /** @type {HTMLButtonElement | null} */ (getEl('detailPrevBtn'));
      const nextBtn = /** @type {HTMLButtonElement | null} */ (getEl('detailNextBtn'));
      if (prevBtn) prevBtn.disabled = idx <= 0;
      if (nextBtn) nextBtn.disabled = idx === -1 || idx >= allTests.length - 1;
    }

    const metricsGrid = getEl('detailMetricsGrid');
    if (metricsGrid) metricsGrid.innerHTML = renderSummaryCardsHtml(sumObj);

    const wgWrap = getEl('detailWingateWrap');
    const wgCanvas = getCanvas('detailWingateCanvas');
    if (wgWrap && wgCanvas) {
      const isWgOrPeak = test.testType === 'WINGATE_30' || test.testType === 'PEAK_6S';
      wgWrap.style.display = isWgOrPeak ? 'block' : 'none';
      if (isWgOrPeak) {
        const wgTitle = getEl('detailWingateTitle');
        if (wgTitle) {
          wgTitle.textContent =
            test.testType === 'WINGATE_30'
              ? '30s Wingate – Effekt, 5s-Blokke, Kadence & Fatigue Index'
              : '6s Peak Power – Sprint- & Kadenceprofil';
        }
        ctx.onRefreshWingateDetail();
      }
    }

    const stagesWrap = getEl('detailStagesWrap');
    if (stagesWrap) stagesWrap.innerHTML = renderStagesTableHtml(sumObj.stages, sumObj);

    const series = (test.samples || []).map((s) => ({
      w: Number(s.watts) || 0,
      c: Number(s.cadence_est) || 0,
      hr: Number(s.hr_bpm) || 0,
      t: Number(s.target_watts) || 0,
      marker: s.marker ? String(s.marker).split('@')[0] : '',
    }));
    const detailChart = getCanvas('detailChart');
    if (detailChart) drawLiveChart(detailChart, series, false, ctx.state);
  }

  async function renderTestsList() {
    const wrap = getEl('testsTableWrap');
    const tests = await getAllTestRecords();
    const badge = getEl('navTestCount');
    if (badge) badge.textContent = String(tests.length);
    if (!wrap) return;
    if (tests.length === 0) {
      wrap.innerHTML =
        '<div class="empty-state">Ingen gemte testgange endnu. Start en protokol under "Live Test" eller indlæs en JSON-backup.</div>';
      await renderComparePanel([]);
      return;
    }

    const rows = tests
      .map((t) => {
        const dt = new Date(t.createdAt).toLocaleString('da-DK');
        const badgeCls =
          t.qcStatus === 'OK' ? 'badge-ok' : t.qcStatus === 'FEJL' ? 'badge-bad' : 'badge-warn';
        const isCmp = compareSelectedIds.includes(Number(t.id));
        const isActRow = activeDetailTest && activeDetailTest.id === t.id;
        return (
          `<tr class="${isActRow ? 'test-row-active' : ''}">` +
          `<td><input type="checkbox" data-action="cmp" data-id="${t.id}"${isCmp ? ' checked' : ''} title="Vælg op til 2 tests til sammenligning" /></td>` +
          `<td style="cursor:pointer;" data-action="open" data-id="${t.id}"><strong data-action="open" data-id="${t.id}">${escapeHtml(t.name)}</strong></td>` +
          `<td>${escapeHtml(t.testType || 'GENERAL')}</td>` +
          `<td>${escapeHtml(dt)}</td>` +
          `<td>${t.durationS}s</td>` +
          `<td>${t.avgWatts} W / <strong>${t.peakWatts} W</strong></td>` +
          `<td>${escapeHtml(formatKeyMetric(t))}</td>` +
          `<td><span class="badge ${badgeCls}">${t.qcStatus}</span></td>` +
          `<td class="row"><button type="button" data-action="open" data-id="${t.id}">Åbn</button><button type="button" data-action="fit" data-id="${t.id}">FIT</button><button type="button" data-action="json" data-id="${t.id}">JSON</button><button type="button" data-action="csv" data-id="${t.id}">CSV</button><button type="button" class="btn-danger" data-action="del" data-id="${t.id}">Slet</button></td></tr>`
        );
      })
      .join('');

    wrap.innerHTML = `<table><thead><tr><th style="width:42px;">Sml.</th><th>Testnavn (Klik for detaljer)</th><th>Type</th><th>Tidspunkt</th><th>Varighed</th><th>Gns / Peak</th><th>Nøgletal</th><th>QC</th><th>Handlinger</th></tr></thead><tbody>${rows}</tbody></table>`;
    await renderComparePanel(tests);
  }

  /** @param {number} delta */
  async function stepDetailTest(delta) {
    if (!activeDetailTest) return;
    const all = await getAllTestRecords();
    const idx = all.findIndex((item) => item.id === activeDetailTest?.id);
    const nextIdx = idx + delta;
    if (idx !== -1 && nextIdx >= 0 && nextIdx < all.length) {
      openSavedTestDetail(all[nextIdx], all);
      await renderTestsList();
    }
  }

  async function checkCrashDraft() {
    const draft = await getActiveDraft();
    if (!draft?.samples || draft.samples.length <= 5) return;
    const banner = getEl('draftBanner');
    const textEl = getEl('draftBannerText');
    if (banner) banner.style.display = 'flex';
    if (textEl) {
      textEl.textContent = ` "${draft.name || 'Uden navn'}" (${draft.samples.length} målinger fra ${new Date(draft.createdAt).toLocaleString('da-DK')})`;
    }
    const recBtn = getEl('recoverDraftBtn');
    if (recBtn) {
      recBtn.onclick = async () => {
        await saveTestRecord(draft);
        await clearActiveDraft();
        if (banner) banner.style.display = 'none';
        await updateNavTestCount();
        ctx.onSwitchToTestsView();
      };
    }
    const discBtn = getEl('discardDraftBtn');
    if (discBtn) {
      discBtn.onclick = async () => {
        await clearActiveDraft();
        if (banner) banner.style.display = 'none';
      };
    }
  }

  function bindEvents() {
    getEl('testsTableWrap')?.addEventListener('click', async (e) => {
      const btn = /** @type {HTMLElement | null} */ (e.target);
      const action = btn?.getAttribute?.('data-action');
      if (!action) return;
      const id = Number(btn?.getAttribute('data-id'));
      const all = await getAllTestRecords();
      const test = all.find((item) => item.id === id) || null;

      if (action === 'cmp') {
        const pos = compareSelectedIds.indexOf(id);
        if (pos !== -1) compareSelectedIds.splice(pos, 1);
        else {
          if (compareSelectedIds.length >= 2) compareSelectedIds.shift();
          compareSelectedIds.push(id);
        }
        await renderTestsList();
        return;
      }
      if (action === 'open' && test) {
        openSavedTestDetail(test, all);
        await renderTestsList();
      } else if (action === 'fit' && test) {
        const safe = (test.name || 'srm-test').replace(/[^a-zA-Z0-9_-]+/g, '-');
        downloadFIT(`${safe}.fit`, test);
      } else if (action === 'json' && test) {
        const safe = (test.name || 'srm-test').replace(/[^a-zA-Z0-9_-]+/g, '-');
        downloadTestJSON(`${safe}.json`, test);
      } else if (action === 'csv' && test) {
        const safe = (test.name || 'srm-test').replace(/[^a-zA-Z0-9_-]+/g, '-');
        downloadCSV(`${safe}.csv`, test.samples);
      } else if (action === 'del') {
        const cPos = compareSelectedIds.indexOf(id);
        if (cPos !== -1) compareSelectedIds.splice(cPos, 1);
        await deleteTestRecord(id);
        if (activeDetailTest && activeDetailTest.id === id) {
          const detailBox = getEl('selectedTestDetail');
          if (detailBox) detailBox.style.display = 'none';
          activeDetailTest = null;
        }
        await renderTestsList();
      }
    });

    getEl('detailExportFitBtn')?.addEventListener('click', () => {
      if (!activeDetailTest) return;
      const safe = (activeDetailTest.name || 'srm-test').replace(/[^a-zA-Z0-9_-]+/g, '-');
      downloadFIT(`${safe}.fit`, activeDetailTest);
    });
    getEl('detailExportJsonBtn')?.addEventListener('click', () => {
      if (!activeDetailTest) return;
      const safe = (activeDetailTest.name || 'srm-test').replace(/[^a-zA-Z0-9_-]+/g, '-');
      downloadTestJSON(`${safe}.json`, activeDetailTest);
    });
    getEl('detailExportCsvBtn')?.addEventListener('click', () => {
      if (!activeDetailTest) return;
      const safe = (activeDetailTest.name || 'srm-test').replace(/[^a-zA-Z0-9_-]+/g, '-');
      downloadCSV(`${safe}.csv`, activeDetailTest.samples);
    });
    getEl('detailPrintBtn')?.addEventListener('click', () => {
      if (activeDetailTest) printTestReport(activeDetailTest);
    });
    getEl('detailCloseBtn')?.addEventListener('click', () => {
      const detailBox = getEl('selectedTestDetail');
      if (detailBox) detailBox.style.display = 'none';
      activeDetailTest = null;
    });
    getEl('detailPrevBtn')?.addEventListener('click', () => {
      void stepDetailTest(-1);
    });
    getEl('detailNextBtn')?.addEventListener('click', () => {
      void stepDetailTest(1);
    });
    getEl('clearCompareBtn')?.addEventListener('click', () => {
      compareSelectedIds = [];
      void renderTestsList();
    });
    getEl('closeComparePanelBtn')?.addEventListener('click', () => {
      compareSelectedIds = [];
      void renderTestsList();
    });
  }

  return {
    renderRecentTests,
    updateNavTestCount,
    renderComparePanel,
    openSavedTestDetail,
    renderTestsList,
    stepDetailTest,
    checkCrashDraft,
    bindEvents,
    getActiveDetailTest: () => activeDetailTest,
    getDetailSprintFocusMode: () => detailSprintFocusMode,
    /** @param {string} mode */
    setDetailSprintFocusMode: (mode) => {
      detailSprintFocusMode = mode;
    },
  };
}
