/* OWNER: rules-dev — pure state. No THREE, no DOM, no window. */
(() => {
  const GW = globalThis.GW;
  GW.core = GW.core || {};

  const SAVE_VERSION = 1;

  function freshData() {
    return {
      version: SAVE_VERSION,
      started: false,
      foil: 0,
      chocolatesRecycled: 0,
      cratesOpened: 0,
      nodes: [],
      challenge: 1,
      huntCrates: 0,
      huntGolden: 0,
      elapsedMs: 0,
      sugarRushMsLeft: 0,
    };
  }

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  GW.core.createState = function createState(opts = {}) {
    const mode = opts.mode || "new";
    let data;
    if (mode === "demo") {
      data = clone(GW.TUNING.demo.state);
    } else {
      data = freshData();
    }
    if (opts.data) data = Object.assign(freshData(), clone(opts.data));
    return {
      data,
      mode,
      events: [],
      paused: false,
      ended: false,
      linePaused: false,
      lastSaveAt: 0,
      demoStartedAt: 0,
      goldenAfterMs: mode === "demo" ? GW.TUNING.demo.goldenAfterMs : 0,
      rng: Math.random,
    };
  };

  GW.core.hasNode = function hasNode(stateOrData, id) {
    const data = stateOrData && stateOrData.data ? stateOrData.data : stateOrData;
    return Array.isArray(data.nodes) && data.nodes.indexOf(id) >= 0;
  };

  GW.core.derived = function derived(state) {
    const data = state.data;
    const has = (id) => data.nodes.indexOf(id) >= 0;
    let auto = 0;
    auto += has("t2-conveyor") ? GW.TUNING.autoRates["t2-conveyor"] : 0;
    auto += has("t2-winder") ? GW.TUNING.autoRates["t2-winder"] : 0;
    auto += has("t2-chute") ? GW.TUNING.autoRates["t2-chute"] : 0;
    if (has("t2-pulley")) auto *= GW.TUNING.autoMultipliers["t2-pulley"];
    if (has("t2-secondline")) auto *= GW.TUNING.autoMultipliers["t2-secondline"];
    if (data.sugarRushMsLeft > 0) auto *= GW.TUNING.sugarAutoMult;
    const checkRate = has("t3-magnet") ? GW.TUNING.magnetCheckCratesPerSec : GW.TUNING.checkCratesPerSec;
    return {
      has,
      sugarActive: data.sugarRushMsLeft > 0,
      autoRate: auto,
      checkRate,
      checkAutoCap: checkRate * 3,
      challenge: data.challenge,
      isInspecting: data.challenge === 3 && !state.ended,
      t1Unlocked: data.challenge >= 2,
      t2Unlocked: data.challenge >= 2,
      t3Unlocked: data.challenge >= 3,
      nodeCount: data.nodes.length,
    };
  };

  GW.core.SAVE_VERSION = SAVE_VERSION;
  GW.core.freshData = freshData;
  GW.core.clone = clone;
})();
