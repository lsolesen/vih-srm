import { describe, expect, it } from 'vitest';
import {
  WORKOUT_PRESETS,
  parseWorkoutAuto,
  totalDurationSec,
} from '../../src/domain/workoutParser.js';

describe('workoutParser – Intervals.icu, ZWO, ERG & MRC', () => {
  it('parser indbyggede kalibreringsskabeloner med manuel bremse og kadencemål', () => {
    const wk = parseWorkoutAuto(WORKOUT_PRESETS.cal_manual.text, 'cal.txt', 250);
    expect(wk.blocks.length).toBe(7);
    expect(wk.blocks[0].mode).toBe('MANUAL');
    expect(wk.blocks[0].brake).toBe(1200);
    expect(wk.blocks[0].cadence).toBe(75);
    expect(totalDurationSec(wk)).toBe(330);
  });

  it('parser Zwift .zwo XML uden DOMParser inkl. IntervalsT repeats', () => {
    const zwo = `
      <workout_file>
        <name>VO2 Intervaller</name>
        <workout>
          <Warmup Duration="300" PowerLow="0.50" PowerHigh="0.80" Cadence="85" />
          <IntervalsT Repeat="3" OnDuration="60" OffDuration="60" OnPower="1.20" OffPower="0.50" Cadence="95" />
        </workout>
      </workout_file>`;
    const wk = parseWorkoutAuto(zwo, 'vo2.zwo', 250);
    expect(wk.name).toBe('VO2 Intervaller');
    expect(wk.blocks.length).toBe(7);
    expect(wk.blocks[1].startW).toBe(300);
    expect(wk.blocks[1].cadence).toBe(95);
    expect(totalDurationSec(wk)).toBe(660);
  });
});
