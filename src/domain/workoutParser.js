/**
 * @file Ren parser til trænings- og testprotokoller (Intervals.icu tekst, .zwo XML, .erg, .mrc).
 * ARKITEKTUR-GRÆNSE (src/domain/): 100% fri for DOM/DOMParser og Firebase.
 */

/**
 * @typedef {Object} WorkoutBlock
 * @property {number} durationSec - Varighed i sekunder (>= 1).
 * @property {'ERG' | 'MANUAL' | 'FREE'} mode - Styrings-tilstand.
 * @property {number} startW - Start-watt i blokken.
 * @property {number} endW - Slut-watt i blokken (lig med startW ved steady-state).
 * @property {number | null} brake - Fast magnetbremse (0..4095) i MANUAL-mode.
 * @property {number | null} cadence - Valgfrit kadence-mål i RPM.
 * @property {string} label - Visningsnavn på blokken.
 */

/**
 * @typedef {Object} ParsedWorkout
 * @property {string} name - Navn på protokollen.
 * @property {string} format - Kildeformat.
 * @property {WorkoutBlock[]} blocks - Tidsordnede blokke.
 */

export const WORKOUT_PRESETS = {
  cal_manual: {
    name: 'Kalibrering: Manuel Bremse (5m30s)',
    text: [
      '# Manuel bremse-kalibrering (5m30s): hold SAMME Rohloff-gear hele vejen',
      '- 60s brake=1200 75rpm "Opstart & lås 75 RPM (B1200)"',
      '- 40s brake=1200 92rpm "Øg roligt til 92 RPM (B1200)"',
      '- 45s brake=1800 92rpm "Hold 92 RPM (B1800)"',
      '- 45s brake=1800 75rpm "Sænk roligt til 75 RPM (B1800)"',
      '- 45s brake=2400 75rpm "Hold 75 RPM (B2400)"',
      '- 45s brake=2400 90rpm "Øg roligt til 90 RPM (B2400)"',
      '- 50s brake=2900 80rpm "Afslut stabilt ved 80 RPM (B2900)"',
    ].join('\n'),
  },
  cal_erg: {
    name: 'Kalibrering: ERG Reference (3m30s)',
    text: [
      '# ERG reference- og kadencetest (3m30s)',
      '- 60s 120W 85rpm "Opstart & stabil 120 W @ 85 RPM"',
      '- 45s 180W 85rpm "Trinskift 180 W @ 85 RPM"',
      '- 40s 180W 72rpm "Sænk roligt til 72 RPM (180 W)"',
      '- 40s 180W 92rpm "Øg roligt til 92 RPM (180 W)"',
      '- 25s 140W 85rpm "Nedregulering 140 W @ 85 RPM"',
    ].join('\n'),
  },
};

/**
 * Parser en tidsangivelse (f.eks. '1m30s', '45s', '1h') til sekunder.
 * @param {string} token
 * @returns {number}
 */
export function parseDurationSec(token) {
  const s = String(token || '')
    .trim()
    .toLowerCase();
  let total = 0;
  const hMatch = s.match(/(\d+(?:\.\d+)?)h/);
  const mMatch = s.match(/(\d+(?:\.\d+)?)m/);
  const sMatch = s.match(/(\d+(?:\.\d+)?)s/);
  if (hMatch) total += Number.parseFloat(hMatch[1]) * 3600;
  if (mMatch) total += Number.parseFloat(mMatch[1]) * 60;
  if (sMatch) total += Number.parseFloat(sMatch[1]);
  if (total === 0 && /^\d+$/.test(s)) total = Number.parseInt(s, 10);
  return Math.max(1, Math.round(total));
}

/**
 * Parser Intervals.icu tekstsyntaks (inkl. `4x` repeats og `brake=1800` udvidelse).
 * @param {string} text
 * @param {number} ftp
 * @param {string} [defaultName]
 * @returns {ParsedWorkout}
 */
export function parseIntervalsText(text, ftp, defaultName = 'Importeret træning') {
  const lines = String(text || '').split(/\r?\n/);
  /** @type {WorkoutBlock[]} */
  const blocks = [];
  let repeatCount = 1;
  /** @type {WorkoutBlock[] | null} */
  let repeatBuffer = null;

  function flushRepeat() {
    if (repeatBuffer && repeatBuffer.length > 0) {
      for (let r = 0; r < repeatCount; r++) {
        for (const item of repeatBuffer) {
          blocks.push({ ...item });
        }
      }
    }
    repeatBuffer = null;
    repeatCount = 1;
  }

  for (const rawLine of lines) {
    const raw = rawLine.trim();
    if (!raw || raw.startsWith('#') || raw.startsWith('//')) {
      if (!raw) flushRepeat();
      continue;
    }

    const repMatch = raw.match(/(\d+)\s*x$/i);
    if (!raw.startsWith('-') && repMatch) {
      flushRepeat();
      repeatCount = Math.max(1, Math.min(50, Number.parseInt(repMatch[1], 10)));
      repeatBuffer = [];
      continue;
    }

    if (!raw.startsWith('-')) {
      flushRepeat();
      continue;
    }

    let line = raw.replace(/^-\s*/, '');
    const labelMatch = line.match(/"([^"]+)"/);
    const customLabel = labelMatch ? labelMatch[1] : '';
    if (labelMatch) line = line.replace(labelMatch[0], '').trim();

    const tokens = line.split(/\s+/);
    let durationSec = 0;
    /** @type {'ERG' | 'MANUAL' | 'FREE'} */
    let mode = 'ERG';
    let startW = 100;
    let endW = 100;
    /** @type {number | null} */
    let brakeVal = null;
    /** @type {number | null} */
    let cadence = null;

    for (const tok of tokens) {
      const low = tok.toLowerCase();
      if (
        !durationSec &&
        /^(?:\d+(?:\.\d+)?h)?(?:\d+(?:\.\d+)?m)?(?:\d+(?:\.\d+)?s)?$/.test(low) &&
        /[hms]/.test(low)
      ) {
        durationSec = parseDurationSec(low);
        continue;
      }
      const brkMatch = low.match(/^(?:brake=|b)(\d{2,4})$/);
      if (brkMatch) {
        mode = 'MANUAL';
        brakeVal = Math.max(0, Math.min(4095, Number.parseInt(brkMatch[1], 10)));
        continue;
      }
      if (low === 'freeride' || low === 'free') {
        mode = 'FREE';
        continue;
      }
      const cadMatch = low.match(/^(\d+)(?:-\d+)?rpm$/);
      if (cadMatch) {
        cadence = Number.parseInt(cadMatch[1], 10);
        continue;
      }
      const rampPct = low.match(/^(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)%$/);
      if (rampPct) {
        startW = Math.round((Number.parseFloat(rampPct[1]) / 100) * ftp);
        endW = Math.round((Number.parseFloat(rampPct[2]) / 100) * ftp);
        continue;
      }
      const steadyPct = low.match(/^(\d+(?:\.\d+)?)%$/);
      if (steadyPct) {
        startW = Math.round((Number.parseFloat(steadyPct[1]) / 100) * ftp);
        endW = startW;
        continue;
      }
      const rampW = low.match(/^(\d+)-(\d+)w$/);
      if (rampW) {
        startW = Number.parseInt(rampW[1], 10);
        endW = Number.parseInt(rampW[2], 10);
        continue;
      }
      const steadyW = low.match(/^(\d+)w$/);
      if (steadyW) {
        startW = Number.parseInt(steadyW[1], 10);
        endW = startW;
      }
    }

    if (durationSec > 0) {
      const defaultLbl =
        mode === 'MANUAL'
          ? `Bremse ${brakeVal}`
          : mode === 'FREE'
            ? 'Fri kørsel'
            : startW === endW
              ? `${startW} W`
              : `${startW}→${endW} W`;
      const blk = {
        durationSec,
        mode,
        startW,
        endW,
        brake: brakeVal,
        cadence,
        label: customLabel || defaultLbl,
      };
      if (repeatBuffer) repeatBuffer.push(blk);
      else blocks.push(blk);
    }
  }
  flushRepeat();

  return { name: defaultName, format: 'Intervals.icu tekst', blocks };
}

/**
 * Udtrækker en XML-attribut uafhængigt af store/små bogstaver (uden brug af DOMParser).
 * @param {string} attrs
 * @param {string} attrName
 * @returns {string | null}
 */
function readXmlAttr(attrs, attrName) {
  const re = new RegExp(`\\b${attrName}\\s*=\\s*["']([^"']*)["']`, 'i');
  const m = attrs.match(re);
  return m ? m[1] : null;
}

/**
 * Parser Zwift / Intervals.icu `.zwo` XML både i Node og Browser.
 * @param {string} xmlText
 * @param {number} ftp
 * @param {string} [defaultName]
 * @returns {ParsedWorkout}
 */
export function parseZWO(xmlText, ftp, defaultName = 'ZWO Træning') {
  const text = String(xmlText || '');
  const workoutMatch = text.match(/<workout\b[^>]*>([\s\S]*?)<\/workout>/i);
  if (!workoutMatch) {
    throw new Error('Ugyldig .zwo-fil (mangler <workout>-tag)');
  }
  const nameMatch = text.match(/<name>([\s\S]*?)<\/name>/i);
  const name = nameMatch?.[1].trim() || defaultName;

  /** @type {WorkoutBlock[]} */
  const blocks = [];
  const tagRegex = /<(SteadyState|Warmup|Cooldown|Ramp|IntervalsT|FreeRide)\b([^>]*?)\/?>/gi;
  let match = tagRegex.exec(workoutMatch[1]);

  while (match !== null) {
    const tag = match[1].toLowerCase();
    const attrs = match[2] || '';
    const cadStr = readXmlAttr(attrs, 'Cadence');
    const cad = cadStr ? Math.round(Number.parseFloat(cadStr)) : null;

    if (tag === 'steadystate') {
      const dur = Math.max(
        1,
        Math.round(Number.parseFloat(readXmlAttr(attrs, 'Duration') || '60'))
      );
      const p = Number.parseFloat(readXmlAttr(attrs, 'Power') || '0.65');
      const w = Math.round(p * ftp);
      blocks.push({
        durationSec: dur,
        mode: 'ERG',
        startW: w,
        endW: w,
        brake: null,
        cadence: cad,
        label: `${w} W`,
      });
    } else if (tag === 'warmup' || tag === 'cooldown' || tag === 'ramp') {
      const dur = Math.max(
        1,
        Math.round(Number.parseFloat(readXmlAttr(attrs, 'Duration') || '300'))
      );
      const w1 = Math.round(Number.parseFloat(readXmlAttr(attrs, 'PowerLow') || '0.5') * ftp);
      const w2 = Math.round(Number.parseFloat(readXmlAttr(attrs, 'PowerHigh') || '0.75') * ftp);
      blocks.push({
        durationSec: dur,
        mode: 'ERG',
        startW: w1,
        endW: w2,
        brake: null,
        cadence: cad,
        label: `${w1}→${w2} W`,
      });
    } else if (tag === 'intervalst') {
      const reps = Math.max(1, Number.parseInt(readXmlAttr(attrs, 'Repeat') || '1', 10));
      const onDur = Math.max(
        1,
        Math.round(Number.parseFloat(readXmlAttr(attrs, 'OnDuration') || '60'))
      );
      const offDur = Math.max(
        1,
        Math.round(Number.parseFloat(readXmlAttr(attrs, 'OffDuration') || '60'))
      );
      const onW = Math.round(Number.parseFloat(readXmlAttr(attrs, 'OnPower') || '1.0') * ftp);
      const offW = Math.round(Number.parseFloat(readXmlAttr(attrs, 'OffPower') || '0.5') * ftp);
      const cadRestStr = readXmlAttr(attrs, 'CadenceResting');
      const cadRest = cadRestStr ? Math.round(Number.parseFloat(cadRestStr)) : null;
      for (let r = 0; r < reps; r++) {
        blocks.push({
          durationSec: onDur,
          mode: 'ERG',
          startW: onW,
          endW: onW,
          brake: null,
          cadence: cad,
          label: `Interval ${r + 1}/${reps} (${onW} W)`,
        });
        blocks.push({
          durationSec: offDur,
          mode: 'ERG',
          startW: offW,
          endW: offW,
          brake: null,
          cadence: cadRest,
          label: `Pause (${offW} W)`,
        });
      }
    } else if (tag === 'freeride') {
      const dur = Math.max(
        1,
        Math.round(Number.parseFloat(readXmlAttr(attrs, 'Duration') || '60'))
      );
      blocks.push({
        durationSec: dur,
        mode: 'FREE',
        startW: 0,
        endW: 0,
        brake: null,
        cadence: cad,
        label: 'Fri kørsel',
      });
    }
    match = tagRegex.exec(workoutMatch[1]);
  }

  return { name, format: 'Zwift / Intervals.icu (.zwo)', blocks };
}

/**
 * Parser `.erg` (absolutte watt) og `.mrc` (% af FTP).
 * @param {string} text
 * @param {number} ftp
 * @param {string} defaultName
 * @param {boolean} isMrc
 * @returns {ParsedWorkout}
 */
export function parseErgMrc(text, ftp, defaultName, isMrc) {
  const lines = String(text || '').split(/\r?\n/);
  let inData = false;
  /** @type {Array<{ sec: number, w: number }>} */
  const points = [];
  let name = defaultName || (isMrc ? 'MRC Træning' : 'ERG Træning');

  for (const rawLine of lines) {
    const l = rawLine.trim();
    if (!l) continue;
    if (/^DESCRIPTION\s*=/i.test(l)) {
      name = l.split('=').slice(1).join('=').trim() || name;
    }
    if (/^\[COURSE DATA\]/i.test(l)) {
      inData = true;
      continue;
    }
    if (/^\[END COURSE DATA\]/i.test(l)) break;
    if (inData) {
      const parts = l.split(/\s+/);
      if (parts.length >= 2) {
        const mins = Number.parseFloat(parts[0]);
        const val = Number.parseFloat(parts[1]);
        if (!Number.isNaN(mins) && !Number.isNaN(val)) {
          const w = isMrc ? Math.round((val / 100) * ftp) : Math.round(val);
          points.push({ sec: Math.round(mins * 60), w });
        }
      }
    }
  }

  /** @type {WorkoutBlock[]} */
  const blocks = [];
  for (let p = 0; p < points.length - 1; p++) {
    const dt = points[p + 1].sec - points[p].sec;
    if (dt > 0) {
      const w1 = points[p].w;
      const w2 = points[p + 1].w;
      blocks.push({
        durationSec: dt,
        mode: 'ERG',
        startW: w1,
        endW: w2,
        brake: null,
        cadence: null,
        label: w1 === w2 ? `${w1} W` : `${w1}→${w2} W`,
      });
    }
  }

  return { name, format: isMrc ? 'MRC (%FTP)' : 'ERG (Watt)', blocks };
}

/**
 * Auto-detekterer og parser `.zwo`, `.mrc`, `.erg` eller Intervals.icu tekst.
 * @param {string} content
 * @param {string} filename
 * @param {number} ftp
 * @returns {ParsedWorkout}
 */
export function parseWorkoutAuto(content, filename, ftp) {
  const safeFtp = Math.max(80, Math.min(600, Number(ftp) || 250));
  const fname = String(filename || '').toLowerCase();
  const cleanName = String(filename || '').replace(/\.[^.]+$/, '') || 'Importeret træning';
  const trimmed = String(content || '').trim();

  if (fname.endsWith('.zwo') || trimmed.startsWith('<')) {
    return parseZWO(trimmed, safeFtp, cleanName);
  }
  if (fname.endsWith('.mrc') || (/\[COURSE DATA\]/i.test(trimmed) && /PERCENT/i.test(trimmed))) {
    return parseErgMrc(trimmed, safeFtp, cleanName, true);
  }
  if (fname.endsWith('.erg') || /\[COURSE DATA\]/i.test(trimmed)) {
    return parseErgMrc(trimmed, safeFtp, cleanName, false);
  }
  return parseIntervalsText(trimmed, safeFtp, cleanName);
}

/**
 * Summerer samlet varighed i sekunder for en protokol.
 * @param {ParsedWorkout | null | undefined} workout
 * @returns {number}
 */
export function totalDurationSec(workout) {
  const blocks = workout?.blocks || [];
  let sum = 0;
  for (const b of blocks) sum += b.durationSec;
  return sum;
}
