/* OWNER: rules-dev - pure logical state, canonical shape, derived values. */
/* Pure rules: no THREE / DOM / browser globals. Attaches to globalThis.GW. */
(() => {
  const GW = globalThis.GW;
  GW.core = GW.core || {};
  const T = GW.TUNING;

  const SAVE_VERSION = (T.save && T.save.version) || 1;

  // Canonical save/state shape. This is the ONLY list of logical fields:
  // derived values (auto rate, action merges) are computed from `nodes` and are
  // never stored; there is deliberately no Sugar Rush cooldown field.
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
    return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
  }

  function finite(value, fallback) {
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
  }

  function nonNegative(value, fallback) {
    const number = finite(value, fallback);
    return number < 0 ? fallback : number;
  }

  function knownNodeIds() {
    return T.nodes.map((node) => node.id);
  }

  // Rebuild a save into the canonical shape. Unknown fields (including a
  // legacy `sugarCooldown`) are dropped instead of being copied through.
  // Returns null only when the payload is unusable (bad version / not object).
  function normalizeData(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    if (Math.floor(finite(raw.version, -1)) !== SAVE_VERSION) return null;
    const data = freshData();
    data.started = raw.started === true;
    data.foil = Math.max(0, finite(raw.foil, 0));
    data.chocolatesRecycled = Math.max(0, finite(raw.chocolatesRecycled, 0));
    data.cratesOpened = Math.max(0, Math.floor(nonNegative(raw.cratesOpened, 0)));
    if (Array.isArray(raw.nodes)) {
      const known = knownNodeIds();
      data.nodes = [];
      for (const id of raw.nodes) {
        if (typeof id === "string" && known.indexOf(id) >= 0 && data.nodes.indexOf(id) < 0) {
          data.nodes.push(id);
        }
      }
    }
    data.challenge = Math.max(1, Math.min(3, Math.floor(finite(raw.challenge, 1))));
    data.huntCrates = Math.max(0, Math.floor(nonNegative(raw.huntCrates, 0)));
    data.huntGolden = raw.huntGolden === 1 || raw.huntGolden === true ? 1 : 0;
    if (data.challenge < 3) data.huntGolden = 0;
    data.elapsedMs = Math.max(0, Math.floor(nonNegative(raw.elapsedMs, 0)));
    const sugarMs = nonNegative(raw.sugarRushMsLeft, 0);
    data.sugarRushMsLeft = Math.max(0, Math.min(T.sugarRushMs, sugarMs));
    return data;
  }

  function createState(opts) {
    const options = opts || {};
    const mode = options.mode || "new";
    let data;
    if (options.data) {
      data = normalizeData(options.data) || freshData();
    } else if (mode === "demo") {
      data = normalizeData(clone(T.demo && T.demo.state ? T.demo.state : freshData())) || freshData();
    } else {
      data = freshData();
    }
    const state = {
      data,
      mode,
      events: [],
      paused: false,
      ended: false,
      linePaused: false,
      lastSaveAt: 0,
      demoStartedAt: 0,
      demoElapsedMs: 0,
      goldenAfterMs: mode === "demo" && T.demo ? T.demo.goldenAfterMs || 0 : 0,
      goldenNotified: false,
      autoBarRemainder: 0,
      checkCrateRemainder: 0,
      rng: typeof options.rng === "function" ? options.rng : Math.random,
    };
    return state;
  }

  function asData(stateOrData) {
    return stateOrData && stateOrData.data ? stateOrData.data : stateOrData;
  }

  function hasNode(stateOrData, id) {
    const data = asData(stateOrData);
    return !!data && Array.isArray(data.nodes) && data.nodes.indexOf(id) >= 0;
  }

  function getNode(id) {
    for (const node of T.nodes) {
      if (node.id === id) return node;
    }
    return null;
  }

  function getNodes() {
    return T.nodes;
  }

  function minUnlockChallenge(column) {
    let minimum = 3;
    for (const node of T.nodes) {
      if (node.column === column && node.unlockChallenge < minimum) minimum = node.unlockChallenge;
    }
    return minimum;
  }

  // Everything the presentation layer is allowed to know about the tech tree.
  function derived(state) {
    const data = state.data;
    const has = (id) => Array.isArray(data.nodes) && data.nodes.indexOf(id) >= 0;
    const sugarActive = data.sugarRushMsLeft > 0;
    const crateBars = T.crateBars;
    let autoRate = 0;
    for (const id of Object.keys(T.autoRates)) {
      if (has(id)) autoRate += T.autoRates[id];
    }
    for (const id of Object.keys(T.autoMultipliers)) {
      if (has(id)) autoRate *= T.autoMultipliers[id];
    }
    if (sugarActive) autoRate *= T.sugarAutoMult;
    const checkRate = has("t3-magnet") ? T.magnetCheckCratesPerSec : T.checkCratesPerSec;
    const checkAutoCap = checkRate * crateBars;
    const isInspecting = data.challenge === 3 && !state.ended;
    // Inspection mode (challenge 3) caps the line: the crates themselves become
    // the pacing device, so passive foil income is clamped too (GDD section 8.2).
    const autoRateEffective = isInspecting ? Math.min(autoRate, checkAutoCap) : autoRate;
    const glovesActive = has("t1-gloves");
    return {
      has,
      hasNode: has,
      sugarActive,
      autoRate,
      autoRateEffective,
      checkRate,
      checkAutoCap,
      isInspecting,
      cratesPerSecond: autoRateEffective > 0 ? Math.min(autoRateEffective / crateBars, checkRate) : 0,
      challenge: data.challenge,
      t1Unlocked: data.challenge >= minUnlockChallenge("tools"),
      t2Unlocked: data.challenge >= minUnlockChallenge("machines"),
      t3Unlocked: data.challenge >= minUnlockChallenge("detectors"),
      glovesActive,
      actionTimeMult: sugarActive ? 1 / T.sugarActionMult : 1,
      animTimeMult: glovesActive ? T.timings.glovesMult : 1,
      nodeCount: data.nodes.length,
      automationCount: T.challenge2Nodes.filter((id) => has(id)).length,
      crateBars,
    };
  }

  // Effective duration for a base timing in ms: gloves speed animation by 40%,
  // Sugar Rush speeds manual work by 1.6x (both are duration multipliers).
  function actionDuration(state, baseMs) {
    const info = derived(state);
    const base = Math.max(0, finite(baseMs, 0));
    return base * info.animTimeMult * info.actionTimeMult;
  }

  // Purchase/tech-board snapshot for a single node (no mutation).
  function nodeStatus(state, id) {
    const node = getNode(id);
    if (!node) {
      return { id, known: false, owned: false, unlocked: false, affordable: false, available: false, reason: "unknown" };
    }
    const data = state.data;
    const owned = hasNode(state, id);
    const unlocked = data.challenge >= node.unlockChallenge;
    const missingRequirements = node.requires.filter((required) => !hasNode(state, required));
    const affordable = data.foil >= node.cost;
    let reason = "ok";
    if (owned) reason = "owned";
    else if (!unlocked) reason = "locked";
    else if (missingRequirements.length > 0) reason = "requires";
    else if (!affordable) reason = "foil";
    return {
      id,
      known: true,
      column: node.column,
      cost: node.cost,
      unlockChallenge: node.unlockChallenge,
      requires: node.requires.slice(),
      owned,
      unlocked,
      missingRequirements,
      affordable,
      available: reason === "ok",
      reason,
    };
  }

  GW.core.createState = createState;
  GW.core.freshData = freshData;
  GW.core.clone = clone;
  GW.core.normalizeData = normalizeData;
  GW.core.hasNode = hasNode;
  GW.core.getNode = getNode;
  GW.core.getNodes = getNodes;
  GW.core.derived = derived;
  GW.core.actionDuration = actionDuration;
  GW.core.nodeStatus = nodeStatus;
  GW.core.SAVE_VERSION = SAVE_VERSION;
  GW.core.STATE_FIELDS = Object.keys(freshData());
})();
