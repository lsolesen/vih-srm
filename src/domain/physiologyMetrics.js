/**
 * @file Rene fysiologiske og protokol-matematiske beregninger (Kuipers Wmax, Wingate FI, Trapez-energi, SRM Checksum).
 * ARKITEKTUR-GRÆNSE (src/domain/): 100% fri for DOM og Firebase.
 */

/** @typedef {import('../types.js').ErgometerSample} ErgometerSample */
/** @typedef {import('../types.js').StepTestConfig} StepTestConfig */

/**
 * Beregner Kuipers Wmax (Maximal Aerobic Power) og ACSM estimeret VO2max fra en Max-trappetest.
 * Formel: Wmax = W_sidst_fuldført + (sek_i_ufuldendt_trin / trin_varighed) * trin_stigning
 * @param {StepTestConfig} stepConfig - Trappetest-opsætning.
 * @param {number} finalStage - Sidste påbegyndte trin (1..N).
 * @param {number} finalSecInStage - Antal gennemførte sekunder på det sidste trin.
 * @param {number} athleteWeightKg - Rytterens vægt i kg.
 * @returns {{ wmax: number, wmaxWkg: number, estVo2MaxMlKg: number }}
 */
export function computeKuipersWmax(stepConfig, finalStage, finalSecInStage, athleteWeightKg) {
  const startW = Number(stepConfig.startW) || 100;
  const incW = Number(stepConfig.incW) || 30;
  const durS = Math.max(1, Number(stepConfig.durS) || 180);
  const weight = Math.max(30, Number(athleteWeightKg) || 75);
  const lastStage = Math.max(1, Math.floor(Number(finalStage) || 1));
  const secInLast = Math.max(0, Math.min(durS, Number(finalSecInStage) || 0));

  const completedStages = lastStage - 1;
  let wmax = 0;
  if (completedStages <= 0) {
    wmax = startW * (secInLast / durS);
  } else {
    const lastCompletedW = startW + (completedStages - 1) * incW;
    wmax = lastCompletedW + (secInLast / durS) * incW;
  }

  const estVo2Liters = 0.01141 * wmax + 0.435;
  return {
    wmax: Number(wmax.toFixed(1)),
    wmaxWkg: Number((wmax / weight).toFixed(2)),
    estVo2MaxMlKg: Number(((estVo2Liters * 1000) / weight).toFixed(1)),
  };
}

/**
 * Beregner Wingate 30s Fatigue Index (%) og effektfald (W og W/s).
 * @param {number} peak5sWatts - Højeste 5-sekunders gennemsnitseffekt (W).
 * @param {number} min5sWatts - Laveste 5-sekunders effekt i slutningen af testen (W).
 * @param {number} athleteWeightKg - Ryttervægt i kg.
 * @param {number} [dropDurationSec] - Tidsafstand fra peak til slut (sekunder, typisk ~25s).
 * @returns {{ powerDropW: number, powerDropWkg: number, fatigueIndexPct: number, fatigueRateWs: number }}
 */
export function computeWingateFatigue(
  peak5sWatts,
  min5sWatts,
  athleteWeightKg,
  dropDurationSec = 25
) {
  const pk = Math.max(0, Number(peak5sWatts) || 0);
  const mn = Math.max(0, Math.min(pk, Number(min5sWatts) || 0));
  const weight = Math.max(30, Number(athleteWeightKg) || 75);
  const span = Math.max(5, Number(dropDurationSec) || 25);

  const dropW = Math.max(0, Math.round(pk - mn));
  const fiPct = pk > 0 ? Number((((pk - mn) / pk) * 100).toFixed(1)) : 0;
  return {
    powerDropW: dropW,
    powerDropWkg: Number((dropW / weight).toFixed(2)),
    fatigueIndexPct: fiPct,
    fatigueRateWs: Number((dropW / span).toFixed(1)),
  };
}

/**
 * Trapez-integreret tidsvægtet gennemsnitseffekt (W) og arbejde (kJ) henover en tidsserie.
 * Ignorerer huller > 5.0 sek (f.eks. pauser mellem sprinter).
 * @param {Pick<ErgometerSample, 'timestamp_ms' | 'watts'>[]} samples - Tidsordnede målinger.
 * @returns {{ meanWatts: number, totalKj: number, activeDurationS: number }}
 */
export function computeTimeWeightedPower(samples) {
  if (!samples || samples.length === 0) {
    return { meanWatts: 0, totalKj: 0, activeDurationS: 0 };
  }
  if (samples.length === 1) {
    const w0 = Math.max(0, Number(samples[0].watts) || 0);
    return { meanWatts: Number(w0.toFixed(1)), totalKj: 0, activeDurationS: 0 };
  }

  let energyJ = 0;
  let activeDt = 0;
  let sumW = Math.max(0, Number(samples[0].watts) || 0);

  for (let i = 1; i < samples.length; i++) {
    const wPrev = Math.max(0, Number(samples[i - 1].watts) || 0);
    const wCur = Math.max(0, Number(samples[i].watts) || 0);
    sumW += wCur;
    const dt = (Number(samples[i].timestamp_ms) - Number(samples[i - 1].timestamp_ms)) / 1000;
    if (dt > 0 && dt <= 5.0) {
      energyJ += 0.5 * (wPrev + wCur) * dt;
      activeDt += dt;
    }
  }

  const meanW = activeDt > 0.05 ? energyJ / activeDt : sumW / samples.length;
  return {
    meanWatts: Number(meanW.toFixed(1)),
    totalKj: Number((energyJ / 1000).toFixed(1)),
    activeDurationS: Number(activeDt.toFixed(2)),
  };
}

/**
 * Bygger en 9-byte binær SRM-kommandoframe inkl. toerkomplement-checksum.
 * @param {number} cmd - SRM kommando-byte (f.eks. 0x13, 0x14, 0x23).
 * @param {number} [d0] - Databyte 0.
 * @param {number} [d1] - Databyte 1.
 * @param {number} [d2] - Databyte 2.
 * @param {number} [d3] - Databyte 3.
 * @returns {Uint8Array} 9-byte seriel kommando.
 */
export function buildSrmCommandFrame(cmd, d0 = 0, d1 = 0, d2 = 0, d3 = 0) {
  const b0 = d0 & 0xff;
  const b1 = d1 & 0xff;
  const b2 = d2 & 0xff;
  const b3 = d3 & 0xff;
  const sum = (0x20 + (cmd & 0xff) + b0 + b1 + b2 + b3) & 0xff;
  const cs = (256 - sum) & 0xff;
  return new Uint8Array([0x04, 0x30, 0x20, cmd & 0xff, b0, b1, b2, b3, cs]);
}

/**
 * Validerer checksum på en 10-byte SRM-svarpakke (`0x06 0x04 0x20 0x20 ...`).
 * @param {ArrayLike<number>} pkt - 10-byte svarpakke fra COM-port.
 * @returns {boolean} True hvis pakken har gyldig header og checksum.
 */
export function isValidSrmReplyPacket(pkt) {
  if (!pkt || pkt.length < 10) return false;
  if (pkt[0] !== 0x06 || pkt[1] !== 0x04 || pkt[2] !== 0x20 || pkt[3] !== 0x20) return false;
  const sum = (pkt[3] + pkt[4] + pkt[5] + pkt[6] + pkt[7] + pkt[8]) & 0xff;
  return ((256 - sum) & 0xff) === pkt[9];
}
