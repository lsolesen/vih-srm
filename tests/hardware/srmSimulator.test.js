import { afterEach, describe, expect, it, vi } from 'vitest';
import { startSrmSimulator } from '../../src/hardware/srmSimulator.js';
import { createInitialLabState } from '../../src/state/labState.js';

describe('srmSimulator.js', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('starter simulator, opdaterer kalibrering/status og leverer ERG- og PERF-ticks', () => {
    vi.useFakeTimers();
    const state = createInitialLabState();
    state.mode = 'ERG';
    state.targetWatts = 200;

    const setStatus = vi.fn();
    const updateCalibrationUI = vi.fn();
    const onMetric = vi.fn();

    startSrmSimulator(state, {
      getGear12RefRatio: () => 132.25,
      setStatus,
      updateCalibrationUI,
      onMetric,
    });

    expect(state.simulating).toBe(true);
    expect(setStatus).toHaveBeenCalledWith(true, 'Simulator');
    expect(updateCalibrationUI).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(600);
    expect(onMetric.mock.calls.length).toBeGreaterThanOrEqual(2);
    const [ergWatts, ergCad, , commsOk] = onMetric.mock.calls[0];
    expect(ergWatts).toBeGreaterThan(150);
    expect(ergCad).toBeGreaterThan(70);
    expect(commsOk).toBe(true);

    // Skift til Wingate sprint og tjek turbo-tick
    state.mode = 'PERF';
    state.currentTestType = 'WINGATE_30';
    state.perfActive = true;
    state.perfPhase = 'SPRINTING';
    state.perfElapsedMs = 2500;
    onMetric.mockClear();

    vi.advanceTimersByTime(300);
    expect(onMetric.mock.calls.length).toBeGreaterThanOrEqual(1);
    expect(onMetric.mock.calls[0][0]).toBeGreaterThan(400);

    // Stop simulatoren pænt
    state.simulating = false;
    onMetric.mockClear();
    vi.advanceTimersByTime(1000);
    expect(onMetric).not.toHaveBeenCalled();
  });
});
