/**
 * @file Central, typet tilstandsfabrik for SRM Ergometer Lab.
 * ARKITEKTUR-GRÆNSE (src/state/): Ren tilstandsdefinition uden DOM eller Firebase.
 */

/** @typedef {import('../types.js').ErgometerMode} ErgometerMode */
/** @typedef {import('../types.js').ErgometerSample} ErgometerSample */
/** @typedef {import('../types.js').TestMarker} TestMarker */
/** @typedef {import('../types.js').TestProtocolType} TestProtocolType */

/**
 * Opretter en frisk, fuldt typet laboratorie-tilstand.
 */
export function createInitialLabState() {
  return {
    connected: false,
    simulating: false,
    /** @type {ErgometerMode} */
    mode: 'ERG',
    activeTab: 'ERG',
    /** @type {any} */
    loadedWorkout: null,
    workoutActive: false,
    workoutBlockIdx: 0,
    workoutSecInBlock: 0,
    workoutTotalElapsedS: 0,
    /** @type {ReturnType<typeof setInterval> | null} */
    workoutTimer: null,
    modeChanged: false,
    brakeIsIdle: true,
    targetWatts: 120,
    ergDeadbandPct: 5,
    brakeLevel: 512,
    manualBrake: 1500,
    freeBrake: 1850,
    freeLapStage: 1,
    raw13a: 0,
    raw13b: 0,
    raw14a: 0,
    raw14b: 0,
    storedZo: 0,
    liveZo: 0,
    reg2f: 0,
    reg31: 0,
    calWarnDismissed: false,
    wattsRaw: 0,
    wattsDisplay: 0,
    /** @type {Array<{ ms: number, w: number }>} */
    rollingBuffer: [],
    cadence: 0,
    userTargetRpmEnabled: true,
    userTargetRpm: 90,
    splitLabelFrom: 'Start',
    splitEnergyJ: 0,
    splitDtS: 0,
    splitSumW: 0,
    splitCount: 0,
    splitLastMs: 0,
    splitLastW: 0,
    prevSplitText: '',
    prevSplitUntilMs: 0,
    hrBpm: 0,
    showHr: false,
    peakWatts: 0,
    best5sLive: 0,
    sampleHz: 0,
    /** @type {number[]} */
    hzTimestamps: [],

    recording: false,
    recStartTime: 0,
    lastDraftSaveMs: 0,
    draftFlushedIdx: 0,
    draftChunkSeq: 0,
    /** @type {Promise<void> | null} */
    _draftSavePromise: null,
    currentTestName: '',
    /** @type {TestProtocolType} */
    currentTestType: 'GENERAL',
    /** @type {ErgometerSample[]} */
    samples: [],
    /** @type {TestMarker[]} */
    markers: [],
    /** @type {Array<Record<string, any>>} */
    graphData: [],

    stepActive: false,
    stepPreview: false,
    /** @type {Record<string, any>} */
    stageLiveStats: {},
    _lastStageStatMs: 0,
    _lastStageStatW: 0,
    _lastStageStatNum: 0,
    lastCompletedStepStages: false,
    stepTotalElapsedS: 0,
    stepStage: 0,
    stepSecElapsedInStage: 0,
    lowCadenceSec: 0,
    /** @type {ReturnType<typeof setInterval> | null} */
    stepTimer: null,

    perfSubTab: '6S',
    perfActiveBrake: 2500,
    perfEasyRollIn: true,
    perfStartModeActive: 'AUTO_DETECT',
    perfActive: false,
    /** @type {'IDLE' | 'COUNTDOWN' | 'ARMED' | 'SPRINTING' | 'REST_COOLDOWN' | 'POST_TAIL'} */
    perfPhase: 'IDLE',
    perfLeadInLeft: 0,
    perfCountdownEndMs: 0,
    perfLastBeepSec: 0,
    perfDurationS: 0,
    perfElapsedMs: 0,
    perfStartMs: 0,
    perfArmedSinceMs: 0,

    qc: {
      storedZo: 0,
      liveZo: 0,
      pollOk: 0,
      pollFail: 0,
      recWarnings: 0,
      /** @type {Record<string, boolean>} */
      recFlags: {},
    },
  };
}
