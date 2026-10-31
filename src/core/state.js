/* OWNER: rules-dev - pure logical state, canonical shape, derived values and
 * the v0.7 chocolate-pile / hand / table / tray manual state machine. */
/* Pure rules: no THREE / DOM / browser globals. Attaches to globalThis.GW. */
(() => {
  const GW = globalThis.GW;
  GW.core = GW.core || {};
  const T = GW.TUNING;

  const SAVE_VERSION = 2;
  const LEGACY_SAVE_VERSION = 1;

  const CRATE = T.crate || { w: 0.84, h: 0.56, d: 0.62 };
  const PILE_CONFIG = T.pile || {
    crates: 50,
    boxesPerCrate: 8,
    chocolatesPerBox: 60,
    tiers: [
      { rows: [0, 3], cols: [0, 5] },
      { rows: [1, 3], cols: [0, 4] },
      { rows: [2, 3], cols: [0, 3] },
      { rows: [3, 3], cols: [0, 2] },
    ],
  };
  const BOXES_PER_CRATE = Math.max(0, Math.floor(finiteNumber(PILE_CONFIG.boxesPerCrate, 8)));
  const CHOCOLATES_PER_BOX = Math.max(0, Math.floor(finiteNumber(PILE_CONFIG.chocolatesPerBox, 60)));
  const TABLE_SLOTS = 5;
  const BASE_HAND_CAPACITY = handCapacityFromConfig(false);
  const STACK_HAND_CAPACITY = handCapacityFromConfig(true);
  const TRAY_CAPACITY = trayCapacityFromConfig();

  // Fixed scene coordinates from the frozen v0.7 interface contract (section 1.1).
  // The world layer may recompute these from tuning; core keeps them only for
  // data/picking parity (cellCenter) and never touches THREE.
  const PILE_X0 = -4.6;
  const PILE_Z0 = -2.1;
  const PILE_Y0 = CRATE.h / 2;

  function finiteNumber(value, fallback) {
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
  }

  function nonNegative(value, fallback) {
    const number = finiteNumber(value, fallback);
    return number < 0 ? fallback : number;
  }

  function clampInt(value, min, max, fallback) {
    const number = Math.floor(finiteNumber(value, fallback));
    if (!Number.isFinite(number)) return fallback;
    return Math.max(min, Math.min(max, number));
  }

  function handCapacityFromConfig(stacked) {
    const layout = T.layout || {};
    const hand = layout.hand || {};
    return clampInt(stacked ? hand.stackCapacity : hand.baseCapacity, 1, 99, stacked ? 3 : 1);
  }

  function trayCapacityFromConfig() {
    const layout = T.layout || {};
    const tray = layout.tray || {};
    return clampInt(tray.capacity, 1, 999, 24);
  }

  // --------------------------------------------------------------------- //
  // Crate pile cells (canonical order: t asc, r asc, c asc - contract 1.1)  //
  // --------------------------------------------------------------------- //
  function buildPileCells() {
    const cells = [];
    const tiers = Array.isArray(PILE_CONFIG.tiers) ? PILE_CONFIG.tiers : [];
    for (let t = 0; t < tiers.length; t += 1) {
      const tier = tiers[t] || {};
      const rows = Array.isArray(tier.rows) ? tier.rows : [0, 0];
      const cols = Array.isArray(tier.cols) ? tier.cols : [0, 0];
      for (let r = Math.floor(rows[0]); r <= Math.floor(rows[1]); r += 1) {
        for (let c = Math.floor(cols[0]); c <= Math.floor(cols[1]); c += 1) {
          cells.push({ i: cells.length, t, r, c });
        }
      }
    }
    return cells;
  }

  const PILE_CELLS = buildPileCells();
  const PILE_LENGTH = PILE_CELLS.length;
  const CELL_LOOKUP = new Map();
  for (const cell of PILE_CELLS) CELL_LOOKUP.set(`${cell.t},${cell.r},${cell.c}`, cell.i);

  function lookupCell(t, r, c) {
    const found = CELL_LOOKUP.get(`${t},${r},${c}`);
    return found === undefined ? -1 : found;
  }

  // Neighbour lookups that define "exposed" (contract 2.2):
  // pile[index] > 0 and no crate above it (t+1) and no crate in front of it (r-1).
  const ABOVE_INDEX = PILE_CELLS.map((cell) => lookupCell(cell.t + 1, cell.r, cell.c));
  const FRONT_INDEX = PILE_CELLS.map((cell) => lookupCell(cell.t, cell.r - 1, cell.c));

  function cells() {
    return PILE_CELLS.map((cell) => ({ i: cell.i, t: cell.t, r: cell.r, c: cell.c }));
  }

  function cellCenter(cell) {
    const target = typeof cell === "number" ? PILE_CELLS[clampInt(cell, 0, PILE_LENGTH - 1, 0)] : cell;
    if (!target || !Number.isFinite(Number(target.r)) || !Number.isFinite(Number(target.c))) return null;
    const t = Number(target.t) || 0;
    return {
      x: PILE_X0 - Number(target.r) * CRATE.d,
      y: PILE_Y0 + t * CRATE.h,
      z: PILE_Z0 + Number(target.c) * CRATE.w,
    };
  }

  // --------------------------------------------------------------------- //
  // Canonical save/state shape                                              //
  // --------------------------------------------------------------------- //
  function freshPile() {
    const pile = new Array(PILE_LENGTH);
    for (let i = 0; i < PILE_LENGTH; i += 1) pile[i] = BOXES_PER_CRATE;
    return pile;
  }

  // The ONLY list of logical save fields. Derived values (auto rate, action
  // merges, hand/tray capacities, pile totals) are computed - never stored.
  function freshData() {
    return {
      version: SAVE_VERSION,
      started: false,
      foil: 0,
      chocolatesRecycled: 0,
      cratesOpened: 0,
      nodes: [],
      challenge: 1,
      huntPieces: 0,
      huntGolden: 0,
      elapsedMs: 0,
      sugarRushMsLeft: 0,
      pile: freshPile(),
      openCrate: -1,
      hand: [],
      table: [null, null, null, null, null],
      openTableBox: -1,
      tray: { chocolates: 0 },
    };
  }

  function clone(value) {
    return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
  }

  function knownNodeIds() {
    return T.nodes.map((node) => node.id);
  }

  function hasNodeIn(data, id) {
    return !!data && Array.isArray(data.nodes) && data.nodes.indexOf(id) >= 0;
  }

  function handCapacityOf(data) {
    return hasNodeIn(data, "t1-stack") ? STACK_HAND_CAPACITY : BASE_HAND_CAPACITY;
  }

  function trayCapacityOf() {
    return TRAY_CAPACITY;
  }

  function trayCountOf(data) {
    if (!data || !data.tray) return 0;
    const raw = typeof data.tray === "object" ? data.tray.chocolates : data.tray;
    return clampInt(raw, 0, TRAY_CAPACITY, 0);
  }

  function sanitizePile(rawPile) {
    const pile = new Array(PILE_LENGTH);
    for (let i = 0; i < PILE_LENGTH; i += 1) {
      if (Array.isArray(rawPile) && i < rawPile.length && rawPile[i] !== null && rawPile[i] !== undefined) {
        pile[i] = clampInt(rawPile[i], 0, BOXES_PER_CRATE, BOXES_PER_CRATE);
      } else {
        pile[i] = BOXES_PER_CRATE;
      }
    }
    return pile;
  }

  function sanitizeBox(rawBox) {
    if (!rawBox || typeof rawBox !== "object") return null;
    const chocolates = clampInt(rawBox.chocolates, 0, CHOCOLATES_PER_BOX, 0);
    if (chocolates <= 0) return null;
    return { chocolates, open: rawBox.open === true };
  }

  function sanitizeHand(rawHand, capacity) {
    const hand = [];
    if (!Array.isArray(rawHand)) return hand;
    for (const rawBox of rawHand) {
      if (hand.length >= capacity) break;
      const box = sanitizeBox(rawBox);
      if (box) hand.push({ chocolates: box.chocolates });
    }
    return hand;
  }

  function sanitizeTable(rawTable) {
    const table = new Array(TABLE_SLOTS).fill(null);
    if (!Array.isArray(rawTable)) return table;
    for (let slot = 0; slot < TABLE_SLOTS; slot += 1) {
      table[slot] = sanitizeBox(rawTable[slot]);
    }
    return table;
  }

  function sanitizeOpenTableBox(rawSlot, table) {
    let openSlot = -1;
    const requested = Number(rawSlot);
    if (Number.isInteger(requested) && requested >= 0 && requested < TABLE_SLOTS && table[requested]) {
      openSlot = requested;
    } else {
      for (let slot = 0; slot < TABLE_SLOTS; slot += 1) {
        if (table[slot] && table[slot].open) {
          openSlot = slot;
          break;
        }
      }
    }
    for (let slot = 0; slot < TABLE_SLOTS; slot += 1) {
      if (table[slot]) table[slot].open = slot === openSlot;
    }
    return openSlot;
  }

  function sanitizeTray(rawTray) {
    const raw = rawTray && typeof rawTray === "object" ? rawTray.chocolates : rawTray;
    return { chocolates: clampInt(raw, 0, TRAY_CAPACITY, 0) };
  }

  function sanitizeOpenCrate(rawIndex, pile) {
    const index = Number(rawIndex);
    if (!Number.isInteger(index) || index < 0 || index >= PILE_LENGTH) return -1;
    if (!(pile[index] > 0)) return -1;
    return index;
  }

  // Rebuild a save into the canonical v2 shape.
  // Accepts legacy v1 (migrates per docs/09 section 2.3) and v2 payloads.
  // Returns null only when the payload is unusable (not an object / unknown version).
  function normalizeData(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const version = Math.floor(finiteNumber(raw.version, -1));
    if (version !== SAVE_VERSION && version !== LEGACY_SAVE_VERSION) return null;
    const legacy = version === LEGACY_SAVE_VERSION;
    const data = freshData();

    data.started = raw.started === true;
    data.foil = Math.max(0, finiteNumber(raw.foil, 0));
    data.chocolatesRecycled = Math.max(0, finiteNumber(raw.chocolatesRecycled, 0));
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
    data.challenge = clampInt(raw.challenge, 1, 3, 1);
    data.elapsedMs = Math.max(0, Math.floor(nonNegative(raw.elapsedMs, 0)));
    const sugarMs = nonNegative(raw.sugarRushMsLeft, 0);
    data.sugarRushMsLeft = Math.max(0, Math.min(T.sugarRushMs, sugarMs));

    const guard = (T.golden && T.golden.guard) || 660;
    if (legacy) {
      // v1 counted crates; 1 crate was 3 bars/chocolates. Clamp into the v2 guard.
      data.huntPieces = Math.min(guard, Math.max(0, Math.floor(nonNegative(raw.huntCrates, 0)) * 3));
    } else {
      data.huntPieces = Math.max(0, Math.floor(nonNegative(raw.huntPieces, 0)));
    }
    data.huntGolden = raw.huntGolden === 1 || raw.huntGolden === true ? 1 : 0;
    if (data.challenge < 3) data.huntGolden = 0;

    if (legacy) {
      // Fresh, untouched pile; no manual work in progress. Any pending golden is
      // preserved above and re-announced once by economy.tick (goldenNotified).
      data.pile = freshPile();
      data.openCrate = -1;
      data.hand = [];
      data.table = [null, null, null, null, null];
      data.openTableBox = -1;
      data.tray = { chocolates: 0 };
    } else {
      data.pile = sanitizePile(raw.pile);
      data.hand = sanitizeHand(raw.hand, handCapacityOf(data));
      data.table = sanitizeTable(raw.table);
      data.openTableBox = sanitizeOpenTableBox(raw.openTableBox, data.table);
      data.tray = sanitizeTray(raw.tray);
      data.openCrate = sanitizeOpenCrate(raw.openCrate, data.pile);
    }
    return data;
  }

  function createState(opts) {
    const options = opts || {};
    const mode = options.mode || "new";
    let data;
    if (options.data) {
      data = normalizeData(options.data) || freshData();
    } else if (mode === "demo") {
      // T.demo.state is the frozen fixture; clone before normalising so the
      // DEMO slot can never be mutated by play (docs/09 section 2.2 / 6).
      data = normalizeData(clone(T.demo && T.demo.state ? T.demo.state : freshData())) || freshData();
    } else {
      data = freshData();
    }
    return {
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
      checkPieceRemainder: 0,
      rng: typeof options.rng === "function" ? options.rng : Math.random,
    };
  }

  function asData(stateOrData) {
    return stateOrData && stateOrData.data ? stateOrData.data : stateOrData;
  }

  function asState(stateOrData) {
    if (stateOrData && typeof stateOrData === "object" && stateOrData.data && typeof stateOrData.data === "object") {
      return stateOrData;
    }
    return { data: stateOrData, events: [], ended: false, mode: "raw", paused: false };
  }

  function hasNode(stateOrData, id) {
    return hasNodeIn(asData(stateOrData), id);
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

  // Everything the presentation layer is allowed to know about the world state.
  function derived(state) {
    const data = state.data;
    const has = (id) => hasNodeIn(data, id);
    const sugarActive = data.sugarRushMsLeft > 0;
    let autoRate = 0;
    for (const id of Object.keys(T.autoRates)) {
      if (has(id)) autoRate += T.autoRates[id];
    }
    for (const id of Object.keys(T.autoMultipliers)) {
      if (has(id)) autoRate *= T.autoMultipliers[id];
    }
    if (sugarActive) autoRate *= T.sugarAutoMult;
    // Inspection mode (challenge 3) caps the automatic line in chocolates/second
    // (contract 1.3: 6 pieces/s, 10.5 with the Foil Magnet).
    const checkRate = has("t3-magnet") ? T.magnetCheckPiecesPerSec : T.checkPiecesPerSec;
    const checkAutoCap = checkRate;
    const isInspecting = data.challenge === 3 && !state.ended;
    const autoRateEffective = isInspecting ? Math.min(autoRate, checkAutoCap) : autoRate;
    const glovesActive = has("t1-gloves");
    const canStack = has("t1-stack");
    const handCapacity = canStack ? STACK_HAND_CAPACITY : BASE_HAND_CAPACITY;
    const pile = Array.isArray(data.pile) ? data.pile : [];
    let pileRemainingBoxes = 0;
    let pileRemainingCrates = 0;
    for (let i = 0; i < pile.length; i += 1) {
      const boxes = Math.max(0, Math.floor(finiteNumber(pile[i], 0)));
      pileRemainingBoxes += boxes;
      if (boxes > 0) pileRemainingCrates += 1;
    }
    const handCount = Array.isArray(data.hand) ? data.hand.length : 0;
    let tableCount = 0;
    if (Array.isArray(data.table)) {
      for (const slot of data.table) if (slot) tableCount += 1;
    }
    const takeSize = has("t1-peeler") ? 6 : has("t1-tongs") ? 2 : 1;
    return {
      has,
      hasNode: has,
      sugarActive,
      autoRate,
      autoRateEffective,
      checkRate,
      checkAutoCap,
      isInspecting,
      challenge: data.challenge,
      t1Unlocked: data.challenge >= minUnlockChallenge("tools"),
      t2Unlocked: data.challenge >= minUnlockChallenge("machines"),
      t3Unlocked: data.challenge >= minUnlockChallenge("detectors"),
      glovesActive,
      actionTimeMult: sugarActive ? 1 / T.sugarActionMult : 1,
      animTimeMult: glovesActive ? T.timings.glovesMult : 1,
      nodeCount: data.nodes.length,
      automationCount: T.challenge2Nodes.filter((id) => has(id)).length,
      handCapacity,
      trayCapacity: TRAY_CAPACITY,
      canStack,
      takeSize,
      handCount,
      handFree: Math.max(0, handCapacity - handCount),
      tableCount,
      trayCount: trayCountOf(data),
      openCrate: data.openCrate,
      openTableBox: data.openTableBox,
      pileRemainingBoxes,
      pileRemainingChocolates: pileRemainingBoxes * CHOCOLATES_PER_BOX,
      pileRemainingCrates,
    };
  }

  // Effective duration for a base timing in ms: gloves speed animations by 40%,
  // Sugar Rush speeds manual work by 1.6x (both are duration multipliers).
  function actionDuration(state, baseMs) {
    const info = derived(state);
    const base = Math.max(0, finiteNumber(baseMs, 0));
    return base * info.animTimeMult * info.actionTimeMult;
  }

  // Purchase/tech-board snapshot for a single node (no mutation).
  function nodeStatus(state, id) {
    const node = getNode(id);
    if (!node) {
      return { id, known: false, owned: false, unlocked: false, affordable: false, available: false, reason: "unknown" };
    }
    const data = asData(state);
    const owned = hasNodeIn(data, id);
    const unlocked = data.challenge >= node.unlockChallenge;
    const missingRequirements = node.requires.filter((required) => !hasNodeIn(data, required));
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

  // --------------------------------------------------------------------- //
  // GW.core.pile - manual pile/hand/table/tray operations (contract 2.2)    //
  // All functions accept a full state (preferred: events are emitted) or a   //
  // bare state.data object (events are dropped). Never touches THREE/DOM.   //
  // --------------------------------------------------------------------- //
  function failure(reason, extra) {
    const result = { ok: false, reason };
    if (extra) for (const key of Object.keys(extra)) result[key] = extra[key];
    return result;
  }

  function eventList(state) {
    if (!Array.isArray(state.events)) state.events = [];
    return state.events;
  }

  function emit(state, event) {
    eventList(state).push(event);
  }

  function markStarted(data) {
    if (data && !data.started) data.started = true;
  }

  function ensureTray(data) {
    if (!data.tray || typeof data.tray !== "object") data.tray = { chocolates: 0 };
    return data.tray;
  }

  function ensureTable(data) {
    if (!Array.isArray(data.table)) {
      data.table = new Array(TABLE_SLOTS).fill(null);
    }
    return data.table;
  }

  function pileIndexOf(value) {
    if (value === null || value === undefined || value === "" || typeof value === "boolean") return -1;
    const index = Math.floor(Number(value));
    if (!Number.isInteger(index) || index < 0 || index >= PILE_LENGTH) return -1;
    return index;
  }

  function slotIndexOf(value) {
    if (value === null || value === undefined || value === "" || typeof value === "boolean") return -1;
    const index = Math.floor(Number(value));
    if (!Number.isInteger(index) || index < 0 || index >= TABLE_SLOTS) return -1;
    return index;
  }

  function isExposed(stateOrData, index) {
    const data = asData(stateOrData);
    if (!data || !Array.isArray(data.pile)) return false;
    const i = pileIndexOf(index);
    if (i < 0) return false;
    if (!(data.pile[i] > 0)) return false;
    const above = ABOVE_INDEX[i];
    if (above >= 0 && data.pile[above] > 0) return false;
    const front = FRONT_INDEX[i];
    if (front >= 0 && data.pile[front] > 0) return false;
    return true;
  }

  function exposedIndices(stateOrData) {
    const result = [];
    for (let i = 0; i < PILE_LENGTH; i += 1) {
      if (isExposed(stateOrData, i)) result.push(i);
    }
    return result;
  }

  function openCrate(stateOrData, index) {
    const state = asState(stateOrData);
    const data = state.data;
    if (!data || !Array.isArray(data.pile)) return failure("noState");
    if (state.ended) return failure("ended");
    const i = pileIndexOf(index);
    if (i < 0) return failure("index");
    if (!(data.pile[i] > 0)) return failure("empty");
    if (!isExposed(data, i)) return failure("notExposed");
    data.openCrate = i;
    markStarted(data);
    emit(state, { type: "crateOpened", crate: i });
    return { ok: true, index: i, crate: i, boxesLeft: data.pile[i] };
  }

  // Takes ONE chocolate box out of the currently open crate (right click on a
  // crate-box, contract section 4). The last box of a crate increments
  // cratesOpened and emits crateEmptied (contract 1.3/2.2).
  function takeBox(stateOrData, crateIndex) {
    const state = asState(stateOrData);
    const data = state.data;
    if (!data || !Array.isArray(data.pile)) return failure("noState");
    if (state.ended) return failure("ended");
    const i = pileIndexOf(crateIndex);
    if (i < 0) return failure("index");
    if (data.openCrate !== i) return failure("notOpen");
    if (!(data.pile[i] > 0)) return failure("empty");
    const capacity = handCapacityOf(data);
    if (!Array.isArray(data.hand)) data.hand = [];
    if (data.hand.length >= capacity) return failure("handFull", { hand: data.hand.length, capacity });
    data.pile[i] -= 1;
    const box = { chocolates: CHOCOLATES_PER_BOX };
    data.hand.push(box);
    markStarted(data);
    let crateEmptied = false;
    if (data.pile[i] === 0) {
      crateEmptied = true;
      data.cratesOpened += 1;
      if (data.openCrate === i) data.openCrate = -1;
    }
    emit(state, {
      type: "boxTaken",
      crate: i,
      chocolates: box.chocolates,
      remaining: data.pile[i],
      crateEmptied,
      hand: data.hand.length,
    });
    if (crateEmptied) emit(state, { type: "crateEmptied", crate: i });
    return {
      ok: true,
      box,
      index: i,
      crate: i,
      remaining: data.pile[i],
      crateEmptied,
      hand: data.hand.length,
      handCapacity: capacity,
    };
  }

  function freeSlot(stateOrData) {
    const data = asData(stateOrData);
    if (!data || !Array.isArray(data.table)) return 0;
    for (let slot = 0; slot < TABLE_SLOTS; slot += 1) {
      if (!data.table[slot]) return slot;
    }
    return null;
  }

  function placeBox(stateOrData, slot) {
    const state = asState(stateOrData);
    const data = state.data;
    if (!data || !Array.isArray(data.table)) return failure("noState");
    if (state.ended) return failure("ended");
    if (!Array.isArray(data.hand) || data.hand.length === 0) return failure("handEmpty");
    const target = slotIndexOf(slot);
    if (target < 0) return failure("slot");
    if (data.table[target]) return failure("occupied", { slot: target });
    const box = data.hand.pop();
    data.table[target] = { chocolates: box.chocolates, open: false };
    markStarted(data);
    emit(state, { type: "boxPlaced", slot: target, chocolates: box.chocolates });
    return { ok: true, slot: target, box: data.table[target], hand: data.hand.length };
  }

  function pickupBox(stateOrData, slot) {
    const state = asState(stateOrData);
    const data = state.data;
    if (!data || !Array.isArray(data.table)) return failure("noState");
    if (state.ended) return failure("ended");
    const target = slotIndexOf(slot);
    if (target < 0) return failure("slot");
    const box = data.table[target];
    if (!box) return failure("empty", { slot: target });
    const capacity = handCapacityOf(data);
    if (!Array.isArray(data.hand)) data.hand = [];
    if (data.hand.length >= capacity) return failure("handFull", { hand: data.hand.length, capacity });
    if (data.openTableBox === target) data.openTableBox = -1;
    box.open = false;
    data.table[target] = null;
    data.hand.push({ chocolates: box.chocolates });
    markStarted(data);
    emit(state, { type: "boxPicked", slot: target, chocolates: box.chocolates });
    return { ok: true, slot: target, box: data.hand[data.hand.length - 1], hand: data.hand.length };
  }

  // Opening a chocolate box closes the previously open one (one open at a time).
  function openBox(stateOrData, slot) {
    const state = asState(stateOrData);
    const data = state.data;
    if (!data || !Array.isArray(data.table)) return failure("noState");
    if (state.ended) return failure("ended");
    const target = slotIndexOf(slot);
    if (target < 0) return failure("slot");
    const box = data.table[target];
    if (!box) return failure("empty", { slot: target });
    if (!(box.chocolates > 0)) return failure("empty", { slot: target });
    if (data.openTableBox >= 0 && data.openTableBox !== target && data.table[data.openTableBox]) {
      data.table[data.openTableBox].open = false;
    }
    data.openTableBox = target;
    box.open = true;
    markStarted(data);
    emit(state, { type: "boxOpened", slot: target, chocolates: box.chocolates });
    return { ok: true, slot: target, chocolates: box.chocolates };
  }

  // Takes up to n chocolates from the open table box into the tray. Hunt pieces
  // are counted here (once per chocolate, contract 1.3/2.2); tray recycling
  // never counts them again.
  function takeChocolates(stateOrData, slot, n) {
    const state = asState(stateOrData);
    const data = state.data;
    if (!data || !Array.isArray(data.table)) return failure("noState");
    if (state.ended) return failure("ended");
    const target = slotIndexOf(slot);
    if (target < 0) return failure("slot");
    const box = data.table[target];
    if (!box) return failure("empty", { slot: target });
    if (data.openTableBox !== target) return failure("notOpen", { slot: target });
    const want = Math.floor(Number(n));
    if (!Number.isFinite(want) || want <= 0) return failure("count");
    const tray = ensureTray(data);
    const current = trayCountOf(data);
    const free = TRAY_CAPACITY - current;
    if (free <= 0) return failure("trayFull", { tray: TRAY_CAPACITY, trayCapacity: TRAY_CAPACITY });
    const taken = Math.min(want, box.chocolates, free);
    if (taken <= 0) return failure("trayFull", { trayCapacity: TRAY_CAPACITY });
    box.chocolates -= taken;
    tray.chocolates = current + taken;
    markStarted(data);
    const empty = box.chocolates <= 0;
    if (empty) {
      data.table[target] = null;
      if (data.openTableBox === target) data.openTableBox = -1;
    }
    let golden = false;
    if (data.challenge === 3 && !data.huntGolden && typeof GW.core.huntTick === "function") {
      golden = !!GW.core.huntTick(state, taken);
    }
    // No soft-lock: an empty world must still deliver the golden wrapper.
    if (!golden && data.challenge === 3 && !data.huntGolden && typeof GW.core.spawnGolden === "function") {
      if (totalChocolates(data) <= 0) golden = !!GW.core.spawnGolden(state);
    }
    emit(state, { type: "chocolatesTaken", slot: target, count: taken, empty });
    if (empty) emit(state, { type: "tableBoxEmptied", slot: target });
    return {
      ok: true,
      taken,
      empty,
      reason: null,
      slot: target,
      tray: tray.chocolates,
      trayCapacity: TRAY_CAPACITY,
      boxLeft: empty ? 0 : box.chocolates,
      golden,
    };
  }

  function trayCount(stateOrData) {
    return trayCountOf(asData(stateOrData));
  }

  function totalChocolates(stateOrData) {
    const data = asData(stateOrData);
    if (!data) return 0;
    let total = 0;
    if (Array.isArray(data.pile)) {
      for (const boxes of data.pile) total += Math.max(0, Math.floor(finiteNumber(boxes, 0))) * CHOCOLATES_PER_BOX;
    }
    if (Array.isArray(data.hand)) {
      for (const box of data.hand) total += Math.max(0, finiteNumber(box && box.chocolates, 0));
    }
    if (Array.isArray(data.table)) {
      for (const box of data.table) if (box) total += Math.max(0, finiteNumber(box.chocolates, 0));
    }
    total += trayCountOf(data);
    return total;
  }

  // Manual tray -> press: +1 FOIL per chocolate, counts for challenge 1, and
  // (contract 1.3) does NOT count hunt pieces - they were counted when taken.
  function recycleTray(stateOrData) {
    const state = asState(stateOrData);
    const data = state.data;
    if (!data) return failure("noState");
    if (state.ended) return failure("ended");
    const tray = ensureTray(data);
    const count = trayCountOf(data);
    if (count <= 0) return failure("trayEmpty", { count: 0 });
    tray.chocolates = 0;
    data.foil += count;
    data.chocolatesRecycled += count;
    markStarted(data);
    const completed =
      typeof GW.core.evaluateChallenges === "function" ? GW.core.evaluateChallenges(state) : [];
    emit(state, { type: "recycle", count, gained: count, foil: data.foil, completed });
    return {
      ok: true,
      count,
      gained: count,
      foil: data.foil,
      completed,
      challenge: data.challenge,
    };
  }

  // Eat one chocolate from the tray: Sugar Rush 120 s; the chocolate is not
  // recycled (no FOIL). Eating while the rush is active is rejected.
  function eatFromTray(stateOrData) {
    const state = asState(stateOrData);
    const data = state.data;
    if (!data) return failure("noState");
    if (state.ended) return failure("ended");
    if (data.sugarRushMsLeft > 0) return failure("sugarActive", { sugarRushMsLeft: data.sugarRushMsLeft });
    const tray = ensureTray(data);
    const count = trayCountOf(data);
    if (count <= 0) return failure("trayEmpty", { count: 0 });
    tray.chocolates = count - 1;
    data.sugarRushMsLeft = T.sugarRushMs;
    markStarted(data);
    emit(state, { type: "sugarStart", durationMs: T.sugarRushMs });
    return {
      ok: true,
      durationMs: T.sugarRushMs,
      tray: tray.chocolates,
      sugarRushMsLeft: data.sugarRushMsLeft,
    };
  }

  function handCapacity(stateOrData) {
    return handCapacityOf(asData(stateOrData));
  }

  function takeSize(stateOrData) {
    const data = asData(stateOrData);
    return hasNodeIn(data, "t1-peeler") ? 6 : hasNodeIn(data, "t1-tongs") ? 2 : 1;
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
  GW.core.handCapacity = handCapacity;
  GW.core.trayCount = trayCount;
  GW.core.SAVE_VERSION = SAVE_VERSION;
  GW.core.STATE_FIELDS = Object.keys(freshData());
  GW.core.pile = {
    cells,
    cellCenter,
    isExposed,
    exposedIndices,
    openCrate,
    takeBox,
    freeSlot,
    placeBox,
    pickupBox,
    openBox,
    takeChocolates,
    trayCount,
    recycleTray,
    eatFromTray,
    totalChocolates,
    handCapacity,
    takeSize,
    spawnGolden(state) {
      return typeof GW.core.spawnGolden === "function" ? !!GW.core.spawnGolden(state) : false;
    },
    claimGolden(state) {
      return typeof GW.core.claimGolden === "function"
        ? GW.core.claimGolden(state)
        : { ok: false, reason: "unavailable" };
    },
    pileSize: PILE_LENGTH,
    tableSlots: TABLE_SLOTS,
    boxesPerCrate: BOXES_PER_CRATE,
    chocolatesPerBox: CHOCOLATES_PER_BOX,
    trayCapacity: TRAY_CAPACITY,
  };
})();
