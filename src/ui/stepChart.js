/**
 * @file Canvas-grafer for trappetest (`drawStepStaircase`) og importerede workouts (`drawWorkoutProfile`).
 * ARKITEKTUR-GRÆNSE (src/ui/): Kun canvas-tegning og DOM-læsning.
 */

import { maxInList } from '../domain/sprintProfile.js';
import { totalDurationSec } from '../domain/workoutParser.js';
import { getPalette, prepareCanvas } from './chartCanvas.js';
import { formatTime, getEl, getInput } from './dom.js';

/**
 * @param {Record<string, any>} state
 * @param {number} stageNum
 */
function getStageLiveMeanW(state, stageNum) {
  const acc = state.stageLiveStats?.[stageNum];
  if (!acc) return null;
  if (acc.dt > 0.4) return Math.round(acc.e / acc.dt);
  if (acc.n >= 3) return Math.round(acc.sum / acc.n);
  return null;
}

/**
 * @param {CanvasRenderingContext2D} c
 * @param {number} midX
 * @param {number} yCenter
 * @param {number} maxWidth
 * @param {string} text
 * @param {string} borderColor
 * @param {string} textColor
 * @param {boolean} isRider
 */
function drawStageAvgPill(c, midX, yCenter, maxWidth, text, borderColor, textColor, isRider) {
  const fontPx = isRider ? 14 : 11.5;
  c.font = `800 ${fontPx}px system-ui, sans-serif`;
  const tw = c.measureText(text).width;
  const padH = isRider ? 8 : 6;
  const boxW = Math.min(maxWidth - 4, tw + padH * 2);
  if (boxW < 26) return;
  const boxH = isRider ? 23 : 18;
  const bx = midX - boxW / 2;
  const by = yCenter - boxH / 2;
  c.fillStyle = 'rgba(15, 23, 42, 0.86)';
  c.fillRect(bx, by, boxW, boxH);
  c.strokeStyle = borderColor;
  c.lineWidth = 1.4;
  c.strokeRect(bx, by, boxW, boxH);
  c.fillStyle = textColor;
  c.textAlign = 'center';
  c.fillText(text, midX, by + boxH - (isRider ? 5.5 : 4.5));
}

/**
 * @param {HTMLCanvasElement | null} stepCanvas
 * @param {Record<string, any>} state
 */
// fallow-ignore-next-line complexity
export function drawStepStaircase(stepCanvas, state) {
  const wrap = getEl('stepVisualWrap');
  if (!wrap) return;
  const hasLastCompletedStep = Boolean(
    !state.stepActive && state.activeTab === 'STEP' && state.lastCompletedStepStages
  );
  const show =
    state.mode === 'ERG' &&
    (state.stepActive ||
      (state.activeTab === 'STEP' && (state.stepPreview || hasLastCompletedStep)));
  wrap.style.display = show ? 'block' : 'none';
  if (!show || !stepCanvas) return;

  const isRider = document.body.classList.contains('rider-mode');
  const pal = getPalette();
  const startW = Number(getInput('stepStart')?.value) || 100;
  const incW = Number(getInput('stepInc')?.value) || 30;
  const durS = Math.max(5, Number(getInput('stepDur')?.value) || 180);
  const count = Math.max(
    2,
    Math.min(20, Math.max(Number(getInput('stepCount')?.value) || 7, Number(state.stepStage) || 1))
  );

  /** @type {number[]} */
  const steps = [];
  for (let i = 0; i < count; i++) steps.push(startW + i * incW);
  const maxStepW = maxInList(steps, (v) => v) * 1.18;

  const surf = prepareCanvas(stepCanvas, 1140, isRider ? 168 : 132);
  if (!surf) return;
  const { ctx: c, w, h } = surf;
  c.clearRect(0, 0, w, h);

  const padX = 10;
  const padBottom = isRider ? 28 : 22;
  const padTop = isRider ? 24 : 20;
  const usableW = w - padX * 2;
  const usableH = Math.max(36, h - padTop - padBottom);
  const colW = usableW / count;

  for (let idx = 0; idx < steps.length; idx++) {
    const wVal = steps[idx];
    const stageNum = idx + 1;
    const barH = Math.max(18, (wVal / maxStepW) * usableH);
    const x = padX + idx * colW + 3;
    const bw = Math.max(8, colW - 6);
    const y = h - padBottom - barH;
    const midX = x + bw / 2;

    const isDone = state.stepActive
      ? stageNum < state.stepStage
      : Boolean(hasLastCompletedStep && (state.stageLiveStats?.[stageNum]?.dt || 0) >= 3);
    const isCurrent = Boolean(state.stepActive && stageNum === state.stepStage);

    c.fillStyle = isDone
      ? 'rgba(56, 189, 248, 0.30)'
      : isCurrent
        ? 'rgba(56, 189, 248, 0.18)'
        : 'rgba(100, 116, 139, 0.22)';
    c.fillRect(x, y, bw, barH);

    if (isCurrent) {
      const prog = Math.min(1, (Number(state.stepSecElapsedInStage) || 0) / durS);
      c.fillStyle = 'rgba(34, 197, 94, 0.42)';
      c.fillRect(x, y, bw * prog, barH);
    }

    c.strokeStyle = isCurrent ? pal.cad : isDone ? pal.watt : pal.border;
    c.lineWidth = isCurrent ? (isRider ? 2.8 : 2.2) : isDone ? 1.5 : 1;
    c.strokeRect(x, y, bw, barH);

    c.fillStyle = isCurrent ? pal.text : pal.muted;
    const topPx = isRider ? (isCurrent ? 15 : 13) : isCurrent ? 12.5 : 11;
    c.font = `${isCurrent ? '800 ' : '600 '}${topPx}px system-ui, sans-serif`;
    c.textAlign = 'center';
    c.fillText(`${wVal}W`, midX, Math.max(topPx, y - 5));

    const stageAvg = getStageLiveMeanW(state, stageNum);
    if (isDone && stageAvg !== null && bw >= 42 && barH >= 22) {
      const onTarget = Math.abs(stageAvg - wVal) <= Math.max(4, wVal * 0.035);
      const avgTxt = bw >= (isRider ? 96 : 80) ? `✓ ${stageAvg} W` : `${stageAvg}W`;
      drawStageAvgPill(
        c,
        midX,
        y + barH / 2,
        bw,
        avgTxt,
        onTarget ? pal.cad : pal.watt,
        onTarget ? 'rgb(74, 222, 128)' : 'rgb(125, 211, 252)',
        isRider
      );
    } else if (
      isCurrent &&
      stageAvg !== null &&
      (Number(state.stepSecElapsedInStage) || 0) >= 5 &&
      bw >= 52 &&
      barH >= 26
    ) {
      const liveTxt = bw >= (isRider ? 105 : 88) ? `Gns ${stageAvg} W` : `~${stageAvg}W`;
      drawStageAvgPill(c, midX, y + barH / 2, bw, liveTxt, pal.cad, 'rgb(226, 232, 240)', isRider);
    }

    c.fillStyle = isCurrent ? pal.cad : pal.mutedStrong;
    const botPx = isRider ? 13 : 10.5;
    c.font = `${isCurrent ? '800 ' : '600 '}${botPx}px system-ui, sans-serif`;
    const botLbl =
      isDone && stageAvg !== null && barH < 22 ? `T${stageNum}: ${stageAvg}W` : `T${stageNum}`;
    c.fillText(botLbl, midX, h - (isRider ? 7 : 5));
  }
  c.textAlign = 'left';

  if (!state.stepActive && !hasLastCompletedStep) {
    const totalProtSec = count * durS;
    const purp =
      getInput('stepPurpose')?.value === 'MAX' ? 'Max-trappe (inkl. Wmax)' : 'Submax-trappe';
    const banner = getEl('stepBannerInfo');
    if (banner) {
      banner.textContent = `${purp}: ${count} trin á ${formatTime(durS)} (Total ${formatTime(totalProtSec)} • ${startW} W → ${steps[steps.length - 1]} W)`;
    }
  }
}

/**
 * @param {HTMLCanvasElement | null} stepCanvas
 * @param {Record<string, any>} state
 */
// fallow-ignore-next-line complexity
export function drawWorkoutProfile(stepCanvas, state) {
  const wrap = getEl('stepVisualWrap');
  const wk = state.loadedWorkout;
  const show = Boolean(
    wk?.blocks?.length > 0 && (state.workoutActive || state.activeTab === 'IMPORT')
  );
  if (!show) return false;
  if (wrap) wrap.style.display = 'block';
  if (!stepCanvas) return true;

  const isRider = document.body.classList.contains('rider-mode');
  const pal = getPalette();
  const blocks = wk.blocks;
  const totalSec = totalDurationSec(wk) || 1;
  let maxVal = 150;
  for (const b of blocks) {
    const v =
      b.mode === 'MANUAL'
        ? Math.round((b.brake || 1500) / 10)
        : Math.max(b.startW || 0, b.endW || 0);
    if (v > maxVal) maxVal = v;
  }
  maxVal *= 1.18;

  const surf = prepareCanvas(stepCanvas, 1140, isRider ? 168 : 132);
  if (!surf) return true;
  const { ctx: c, w, h } = surf;
  c.clearRect(0, 0, w, h);

  const padX = 10;
  const padBottom = isRider ? 34 : 26;
  const padTop = isRider ? 26 : 20;
  const usableW = w - padX * 2;
  const usableH = Math.max(36, h - padTop - padBottom);
  let curX = padX;

  for (let idx = 0; idx < blocks.length; idx++) {
    const blk = blocks[idx];
    const bw = Math.max(8, (blk.durationSec / totalSec) * usableW);
    const v1 = blk.mode === 'MANUAL' ? Math.round((blk.brake || 1500) / 10) : blk.startW || 0;
    const v2 = blk.mode === 'MANUAL' ? v1 : blk.endW || v1;
    const h1 = Math.max(14, (v1 / maxVal) * usableH);
    const h2 = Math.max(14, (v2 / maxVal) * usableH);
    const yBase = h - padBottom;
    const y1 = yBase - h1;
    const y2 = yBase - h2;

    const isDone = Boolean(state.workoutActive && idx < state.workoutBlockIdx);
    const isCurrent = Boolean(state.workoutActive && idx === state.workoutBlockIdx);
    const isNext = Boolean(state.workoutActive && idx === state.workoutBlockIdx + 1);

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
        : blk.mode === 'MANUAL'
          ? 'rgba(245, 158, 11, 0.22)'
          : 'rgba(100, 116, 139, 0.24)';
    c.fill();

    if (isCurrent && blk.durationSec > 0) {
      const prog = Math.max(0, Math.min(1, (state.workoutSecInBlock || 0) / blk.durationSec));
      const pw = Math.max(0, (bw - 2) * prog);
      if (pw > 1) {
        const yProg = y1 + (y2 - y1) * prog;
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

    c.strokeStyle = isCurrent ? pal.cad : isDone ? pal.watt : isNext ? pal.warn : pal.border;
    c.lineWidth = isCurrent ? (isRider ? 3 : 2.4) : isNext ? 1.6 : 1;
    c.stroke();

    if (bw >= 32) {
      const midX = curX + bw / 2;
      const topY = Math.min(y1, y2);
      c.textAlign = 'center';

      c.fillStyle = isCurrent ? pal.text : pal.muted;
      const topFontPx = isRider ? (isCurrent ? 16 : 13) : isCurrent ? 13 : 11;
      c.font = `${isCurrent ? '800 ' : '600 '}${topFontPx}px system-ui, sans-serif`;
      const topTxt =
        blk.mode === 'MANUAL' ? `B${blk.brake}` : blk.mode === 'FREE' ? 'FRI' : `${blk.startW}W`;
      c.fillText(topTxt, midX, Math.max(topFontPx, topY - 6));

      const blkAvgW = getStageLiveMeanW(state, idx + 1);
      if (isDone && blkAvgW !== null && bw >= 44 && Math.min(h1, h2) >= 24) {
        const blkAvgTxt = bw >= (isRider ? 92 : 76) ? `✓ ${blkAvgW} W` : `${blkAvgW}W`;
        drawStageAvgPill(
          c,
          midX,
          yBase - Math.min(h1, h2) / 2,
          bw,
          blkAvgTxt,
          pal.watt,
          'rgb(125, 211, 252)',
          isRider
        );
      }

      if (blk.cadence) {
        const cadFontPx = isRider ? (isCurrent ? 18 : 14) : isCurrent ? 14 : 12;
        c.font = `${isCurrent || isNext ? '800 ' : '700 '}${cadFontPx}px system-ui, sans-serif`;
        const cadTxt = bw >= (isRider ? 76 : 62) ? `${blk.cadence} RPM` : `${blk.cadence}r`;

        if (isCurrent && bw >= 54 && Math.min(h1, h2) >= (isRider ? 42 : 34)) {
          const pillPadX = isRider ? 10 : 7;
          const pillH = isRider ? 26 : 20;
          const tw = c.measureText(cadTxt).width;
          const pwBox = Math.min(bw - 6, tw + pillPadX * 2);
          const pxBox = midX - pwBox / 2;
          const pyBox = yBase - Math.min(h1, h2) / 2 - pillH / 2;
          c.fillStyle = 'rgba(15, 23, 42, 0.84)';
          c.fillRect(pxBox, pyBox, pwBox, pillH);
          c.strokeStyle = pal.cad;
          c.lineWidth = 1.5;
          c.strokeRect(pxBox, pyBox, pwBox, pillH);
          c.fillStyle = 'rgb(74, 222, 128)';
          c.fillText(cadTxt, midX, pyBox + pillH - (isRider ? 6 : 5));
        }

        const botFontPx = isRider ? (isCurrent ? 16 : 13) : isCurrent ? 13 : 11;
        c.font = `${isCurrent ? '800 ' : '700 '}${botFontPx}px system-ui, sans-serif`;
        c.fillStyle = isCurrent ? pal.cad : isNext ? pal.warn : pal.cad;
        c.fillText(cadTxt, midX, h - (isRider ? 9 : 6));
      }
    }

    curX += bw;
  }
  c.textAlign = 'left';

  if (!state.workoutActive) {
    const banner = getEl('stepBannerInfo');
    if (banner) {
      banner.textContent = `${wk.name} (${wk.format} • ${blocks.length} blokke • Total ${formatTime(totalSec)})`;
    }
  }
  return true;
}
