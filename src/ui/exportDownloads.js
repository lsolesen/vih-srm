/**
 * @file Browser-eksport af CSV, FIT, JSON, print-rapport og fuld JSON-backup.
 * ARKITEKTUR-GRÆNSE (src/ui/): Delegerer FIT/CSV/summary-logik til src/domain/ og DB til src/data/.
 */

import { getAllTestRecords, saveTestRecord } from '../data/localTestDb.js';
import { encodeFITBytes as encodeFitDomain, serializeSamplesToCSV } from '../domain/fitEncoder.js';
import { computeProtocolSummary } from '../domain/protocolSummary.js';
import { escapeHtml, getEl, getInput, showError } from './dom.js';
import { renderStagesTableHtml, renderSummaryCardsHtml } from './metricsRenderer.js';

/**
 * @param {Blob} blob
 * @param {string} filename
 */
function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** @param {Record<string, any> | undefined} testObj */
function getCalibrationSnapshot(testObj) {
  const savedCal = testObj?.calibration || {};
  const labelSlope = getInput('labelSlope');
  const wattScale = getInput('wattScale');
  const cadDiv = getInput('cadDiv');
  return {
    labelSlopeHzNm: Number(savedCal.labelSlopeHzNm) || Number(labelSlope?.value) || 20.82,
    wattScale: Number(savedCal.wattScale) || Number(wattScale?.value) || 1.0,
    cadenceDivisor: Number(savedCal.cadenceDivisor) || Number(cadDiv?.value) || 32,
    storedZeroOffsetHz: Number(savedCal.storedZeroOffsetHz) || 0,
    liveZeroOffsetHz: Number(savedCal.liveZeroOffsetHz) || 0,
  };
}

/**
 * @param {string} filename
 * @param {Array<Record<string, any>>} samples
 */
export function downloadCSV(filename, samples) {
  const csv = serializeSamplesToCSV(/** @type {any} */ (samples));
  triggerBlobDownload(new Blob([csv], { type: 'text/csv;charset=utf-8;' }), filename);
}

/**
 * @param {string} filename
 * @param {Record<string, any>} testObj
 */
export function downloadTestJSON(filename, testObj) {
  if (!testObj?.samples?.length) return;
  const weight = Number(testObj.athleteWeight) || Number(getInput('athleteWeight')?.value) || 75;
  const ftp = Number(testObj.ftpWatts) || Number(getInput('ftpInput')?.value) || 250;
  const summary =
    testObj.summary ||
    computeProtocolSummary(testObj.samples, { testType: testObj.testType, athleteWeight: weight });
  const createdAt = testObj.createdAt || testObj.samples[0].timestamp_ms;

  const payload = {
    schema: 'srm-ergometer-lab-test/v1',
    app: 'SRM Ergometer Lab PWA',
    version: '9.27.1',
    exportedAt: new Date().toISOString(),
    calibration: getCalibrationSnapshot(testObj),
    test: {
      id: testObj.id || null,
      name: testObj.name || 'SRM Test',
      testType: testObj.testType || 'GENERAL',
      createdAt,
      createdAtIso: new Date(createdAt).toISOString(),
      athleteWeight: weight,
      athleteWeightKg: weight,
      ftpWatts: ftp,
      durationS:
        testObj.durationS || Number(testObj.samples[testObj.samples.length - 1].elapsed_s) || 0,
      sampleCount: testObj.samples.length,
      avgWatts:
        testObj.avgWatts !== undefined ? testObj.avgWatts : Math.round(summary.meanWatts || 0),
      peakWatts:
        testObj.peakWatts !== undefined ? testObj.peakWatts : Math.round(summary.peakWatts || 0),
      qcStatus: testObj.qcStatus || 'OK',
      qcWarnings: testObj.qcWarnings || 0,
      qcFlags: testObj.qcFlags || [],
      markers: testObj.markers || [],
      summary,
      samples: testObj.samples,
    },
  };

  triggerBlobDownload(
    new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8;' }),
    filename
  );
}

/** @param {Record<string, any>} testObj */
export function encodeFITBytesWithDom(testObj) {
  const enriched = {
    ...(testObj || {}),
    calibration: getCalibrationSnapshot(testObj),
    athleteWeight: Number(testObj?.athleteWeight) || Number(getInput('athleteWeight')?.value) || 75,
  };
  return encodeFitDomain(/** @type {any} */ (enriched));
}

/**
 * @param {string} filename
 * @param {Record<string, any>} testObj
 */
export function downloadFIT(filename, testObj) {
  if (!testObj?.samples?.length) return;
  const fitBytes = encodeFITBytesWithDom(testObj);
  triggerBlobDownload(new Blob([fitBytes], { type: 'application/octet-stream' }), filename);
}

/**
 * @param {Record<string, any>} test
 * @param {Record<string, any>} summary
 */
function buildWingatePrintImgHtml(test, summary) {
  if (test.testType !== 'WINGATE_30' && test.testType !== 'PEAK_6S') return '';
  const win = /** @type {Window & { SRM?: any }} */ (window);
  const drawFn = win.SRM?.charts?.drawWingateAnalysisChart;
  if (!drawFn) return '';
  try {
    const offC = document.createElement('canvas');
    offC.width = 1100;
    offC.height = 280;
    const okChart = drawFn(offC, { ...test, summary }, true);
    if (!okChart) return '';
    const title =
      test.testType === 'WINGATE_30'
        ? 'Wingate 30s Effekt- &amp; Udmattelsesprofil'
        : '6s Peak Sprint-profil';
    return (
      `<div style="margin:0.8rem 0;"><h3 style="margin:0 0 0.35rem; font-size:0.95rem;">${title}</h3>` +
      `<img src="${offC.toDataURL('image/png')}" style="width:100%; border:1px solid rgb(203, 213, 225); border-radius:6px;" /></div>`
    );
  } catch {
    return '';
  }
}

/** @param {Record<string, any>} test */
export function printTestReport(test) {
  if (!test) return;
  const s =
    test.summary ||
    computeProtocolSummary(test.samples || [], {
      testType: test.testType,
      athleteWeight: test.athleteWeight || 75,
    });
  const cards = renderSummaryCardsHtml(s).replace(/res-item/g, 'p-box');
  const wingateImgHtml = buildWingatePrintImgHtml(test, s);

  let stagesHtml = renderStagesTableHtml(s.stages, s);
  if (!stagesHtml && s.stages?.length > 0) {
    const rows = s.stages
      .map((st) => {
        const tLbl = st.targetLabel || (st.targetW ? `${st.targetW} W` : '--');
        const stSteady = st.steadyW !== undefined ? `${st.steadyW} W` : '--';
        return `<tr><td>Trin ${escapeHtml(String(st.stage))}</td><td>${escapeHtml(tLbl)}</td><td>${st.avgW} W</td><td>${stSteady}</td><td>${st.avgCad} RPM</td><td>${st.avgHr || '--'}</td></tr>`;
      })
      .join('');
    stagesHtml = `<h3>Trin- &amp; Blok-oversigt</h3><table><thead><tr><th>Trin / Blok</th><th>Mål / Bremse</th><th>Tidsvægtet Gns (W)</th><th>Stabil slutfase (W)</th><th>Kadence (RPM)</th><th>Puls (BPM)</th></tr></thead><tbody>${rows}</tbody></table>`;
  }

  const printArea = getEl('printArea');
  if (!printArea) return;
  const slopeVal = escapeHtml(getInput('labelSlope')?.value || '20.82');
  const scaleVal = escapeHtml(getInput('wattScale')?.value || '1.0');
  printArea.innerHTML = `<h1>SRM Ergometer – Laboratorierapport</h1><p><strong>Test:</strong> ${escapeHtml(test.name)} &bull; <strong>Dato:</strong> ${escapeHtml(new Date(test.createdAt).toLocaleString('da-DK'))} &bull; <strong>Vægt:</strong> ${test.athleteWeight || 75} kg &bull; <strong>Varighed:</strong> ${test.durationS} sek &bull; <strong>QC:</strong> ${test.qcStatus}</p><div class="p-grid">${cards}</div>${wingateImgHtml}${stagesHtml}<p style="margin-top:1.2rem; font-size:0.78rem; color:rgb(71, 85, 105);">Hardware: SRM High Performance Ergometer (Mærkat Slope ${slopeVal} Hz/Nm, Watt-faktor ${scaleVal}).</p>`;
  window.print();
}

export async function exportFullBackupJson() {
  const all = await getAllTestRecords();
  const payload = {
    app: 'SRM Ergometer Lab PWA',
    version: '9.27.1',
    exportedAt: new Date().toISOString(),
    settings: {
      baudRate: getInput('baudRate')?.value || '9600',
      labelSlope: getInput('labelSlope')?.value || '20.82',
      wattScale: getInput('wattScale')?.value || '1.0',
      cadDiv: getInput('cadDiv')?.value || '32',
      hrDiv: getInput('hrDiv')?.value || '32',
      athleteWeight: getInput('athleteWeight')?.value || '75',
      ftp: getInput('ftpInput')?.value || '250',
    },
    testCount: all.length,
    tests: all,
  };
  triggerBlobDownload(
    new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8;' }),
    `srm-backup-${new Date().toISOString().slice(0, 10)}.json`
  );
  const statusEl = getEl('backupStatusMsg');
  if (statusEl) statusEl.textContent = `Backup eksporteret (${all.length} tests).`;
}

/**
 * @param {File | null | undefined} file
 * @param {() => Promise<void> | void} [onImportedCallback]
 */
export async function importBackupJsonFile(file, onImportedCallback) {
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    const list = Array.isArray(parsed)
      ? parsed
      : parsed.tests
        ? parsed.tests
        : parsed.test
          ? [parsed.test]
          : [];
    let imported = 0;
    const existing = await getAllTestRecords();
    const existingTs = new Set(existing.map((r) => r.createdAt));

    for (const item of list) {
      if (item?.samples && !existingTs.has(item.createdAt)) {
        if (parsed.calibration && !item.calibration) item.calibration = parsed.calibration;
        await saveTestRecord(item);
        imported += 1;
      }
    }
    const statusEl = getEl('backupStatusMsg');
    if (statusEl) statusEl.textContent = `Importerede ${imported} nye testgange fra JSON.`;
    if (onImportedCallback) await onImportedCallback();
  } catch (err) {
    showError(`Kunne ikke læse JSON-fil: ${err instanceof Error ? err.message : String(err)}`);
  }
}
