/* OWNER: rules-dev - pure logical state, canonical shape, derived values and
 * the v0.7.2 chocolate-pile / pour / table-heap / tear-pad / tray state machine. */
/* Pure rules: no THREE / DOM / browser globals. Attaches to globalThis.GW. */
(() => {
  const GW = globalThis.GW;
  GW.core = GW.core || {};
  const T = GW.TUNING;

  const SAVE_VERSION = 4;
  const LEGACY_SAVE_VERSIONS = [1, 2, 3];
  const BOX_STACK_NODE = "t1-stack";
  const TONGS_NODE = "t1-tongs";
  const PEELER_NODE = "t1-peeler";

  const CRATE = T.crate || { w: 1.19, h: 0.74, d: 0.49 };
  const PILE_CONFIG = T.pile || {
    crates: 50,
    boxesPerCrate: 8,
    chocolatesPerBox: 60,
    heapLayers: [12, 11, 10, 9, 8, 6, 4],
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
  const PAD_CAPACITY = padCapacityFromConfig();

  // --------------------------------------------------------------------- //
  // v0.7.2 layout (contract docs/12 section 1)                             //
  // The crate pile is laid out from tuning: canonical order t asc, r asc,  //
  // c asc. r = 0 is the EAST/room-facing front row; each further row (r+1) //
  // sits one (crate + gap) pitch to the WEST (x decreases). Cell (t,r,c)    //
  // centre = origin + r * (-pitchX) + t * pitchY + c * pitchZ.             //
  // No hard-coded scene coordinates are allowed here (contract 2.2).       //
  // --------------------------------------------------------------------- //
  const LAYOUT = T.layout || {};
  const PILE_LAYOUT = LAYOUT.pile || {};
  const PILE_ORIGIN = PILE_LAYOUT.origin || { x: -5.505, z: -3.0 };
  const PILE_GAP = Math.max(0, finiteNumber(PILE_LAYOUT.gap, 0.01));
  const PILE_X0 = finiteNumber(PILE_ORIGIN.x, -5.505);
  const PILE_Z0 = finiteNumber(PILE_ORIGIN.z, -3.0);
  const PILE_Y0 = CRATE.h / 2;
  const CELL_PITCH_X = CRATE.d + PILE_GAP;
  const CELL_PITCH_Z = CRATE.w + PILE_GAP;
  const CELL_PITCH_Y = CRATE.h + PILE_GAP;

  // The table heap holds CHOCOLATES_PER_BOX chocolates in deterministic heap
  // slots. Layer sizes come from tuning.pile.heapLayers; 60 bits are stored as
  // 15 lowercase hex characters (15 x 4 = 60). Bit i = heap slot i is present,
  // bit 0 = least significant bit of the hex string (contract 1.3 / 2.1).
  const HEAP_LAYERS = heapLayersFromConfig();
  const HEAP_BITS = HEAP_LAYERS.reduce((sum, value) => sum + value, 0) > 0
    ? HEAP_LAYERS.reduce((sum, value) => sum + value, 0)
    : CHOCOLATES_PER_BOX;
  const HEAP_HEX_CHARS = Math.ceil(HEAP_BITS / 4);
  const EMPTY_BITS = "0".repeat(HEAP_HEX_CHARS);
  const FULL_BITS = fullBitsText(HEAP_BITS);
  const NIBBLE_POPCOUNT = [0, 1, 1, 2, 1, 2, 2, 3, 1, 2, 2, 3, 2, 3, 3, 4];
  const MAX_SEED = 2147483647;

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

  function padCapacityFromConfig() {
    const layout = T.layout || {};
    const pad = layout.pad || {};
    return clampInt(pad.capacity, 1, 999, 12);
  }

  function heapLayersFromConfig() {
    const fallback = [12, 11, 10, 9, 8, 6, 4];
    if (!Array.isArray(PILE_CONFIG.heapLayers) || !PILE_CONFIG.heapLayers.length) return fallback.slice();
    return PILE_CONFIG.heapLayers.map((value) => Math.max(0, Math.floor(finiteNumber(value, 0))));
  }

  // --------------------------------------------------------------------- //
  // 60-bit heap bitmasks (15 lowercase hex chars)                          //
  //   bit i set <=> heap slot i still holds a chocolate.                   //
  //   bit 0 is the least significant bit of the hex number (last char).    //
  // --------------------------------------------------------------------- //
  function fullBitsText(bits) {
    const chars = new Array(HEAP_HEX_CHARS).fill("0");
    const total = Math.max(0, Math.min(bits, HEAP_BITS));
    for (let bit = 0; bit < total; bit += 1) {
      const hexIndex = HEAP_HEX_CHARS - 1 - Math.floor(bit / 4);
      const value = parseInt(chars[hexIndex], 16) | (1 << bit % 4);
      chars[hexIndex] = value.toString(16);
    }
    return chars.join("");
  }

  function emptyBitsText() {
    return EMPTY_BITS;
  }

  // Accepts legacy/invalid inputs: trims, lowercases, right-aligns, drops the
  // high overflow and masks the top nibble when HEAP_BITS is not a multiple of 4.
  function normalizeBits(raw) {
    if (typeof raw !== "string") return null;
    let text = raw.trim().toLowerCase();
    if (!/^[0-9a-f]+$/.test(text)) return null;
    if (text.length > HEAP_HEX_CHARS) text = text.slice(text.length - HEAP_HEX_CHARS);
    text = text.padStart(HEAP_HEX_CHARS, "0");
    const topRemainder = HEAP_BITS % 4;
    if (topRemainder !== 0) {
      const mask = (1 << topRemainder) - 1;
      const chars = text.split("");
      chars[0] = (parseInt(chars[0], 16) & mask).toString(16);
      text = chars.join("");
    }
    return text;
  }

  function popcountBits(bits) {
    if (typeof bits !== "string" || !bits) return 0;
    let total = 0;
    for (let i = 0; i < bits.length; i += 1) {
      const value = parseInt(bits[i], 16);
      total += Number.isFinite(value) ? NIBBLE_POPCOUNT[value] : 0;
    }
    return total;
  }

  function hasHeapBit(bits, bit) {
    if (typeof bits !== "string" || !Number.isInteger(bit) || bit < 0 || bit >= HEAP_BITS) return false;
    const hexIndex = bits.length - 1 - Math.floor(bit / 4);
    if (hexIndex < 0 || hexIndex >= bits.length) return false;
    const value = parseInt(bits[hexIndex], 16);
    return ((value >> bit % 4) & 1) === 1;
  }

  // Returns a NEW bit string with `bit` set (on=true) or cleared (on=false).
  function writeHeapBit(bits, bit, on) {
    const chars = (typeof bits === "string" ? bits : EMPTY_BITS).split("");
    const hexIndex = chars.length - 1 - Math.floor(bit / 4);
    const value = parseInt(chars[hexIndex], 16);
    const next = on ? value | (1 << bit % 4) : value & ~(1 << bit % 4);
    chars[hexIndex] = next.toString(16);
    return chars.join("");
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

  // Neighbour lookups that define "exposed" (contract 2.2): pile[index] > 0 and
  // no crate above it (t+1) and no crate in front of it (r-1).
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
      // r = 0 is the front (east) row; rows recede west as r grows.
      x: PILE_X0 - Number(target.r) * CELL_PITCH_X,
      y: PILE_Y0 + t * CELL_PITCH_Y,
      z: PILE_Z0 + Number(target.c) * CELL_PITCH_Z,
    };
  }

  function pileLayout() {
    return {
      origin: { x: PILE_X0, z: PILE_Z0 },
      gap: PILE_GAP,
      pitch: { x: CELL_PITCH_X, z: CELL_PITCH_Z, y: CELL_PITCH_Y },
      // r increases away from the room (west); r = 0 is the front/east row.
      pitchXSign: -1,
      frontX: PILE_X0,
      backX: PILE_X0 - (Math.max(...PILE_CELLS.map((cell) => cell.r)) * CELL_PITCH_X),
      rows: Math.max(...PILE_CELLS.map((cell) => cell.r)) + 1,
      cols: Math.max(...PILE_CELLS.map((cell) => cell.c)) + 1,
      height: Math.max(...PILE_CELLS.map((cell) => cell.t)) + 1,
    };
  }

  // --------------------------------------------------------------------- //
  // Canonical save/state shape (v4)                                        //
  // --------------------------------------------------------------------- //
  function freshPile() {
    const pile = new Array(PILE_LENGTH);
    for (let i = 0; i < PILE_LENGTH; i += 1) pile[i] = BOXES_PER_CRATE;
    return pile;
  }

  function freshTablePiles() {
    return new Array(TABLE_SLOTS).fill(null);
  }

  function seededPile(count, seed, slot) {
    const bits = Math.max(0, Math.min(HEAP_BITS, Math.floor(finiteNumber(count, 0))));
    const fallbackSeed = ((1000 + Math.max(0, slot | 0) * 7919 + bits * 104729) % MAX_SEED) | 0;
    return { seed: normalizeSeed(seed, fallbackSeed), remaining: bits > 0 ? fullBitsText(bits) : emptyBitsText() };
  }

  function normalizeSeed(value, fallback) {
    const number = Math.floor(finiteNumber(value, -1));
    if (number >= 0 && number <= MAX_SEED) return number;
    return fallback === undefined ? 1 : fallback;
  }

  // The ONLY list of logical save fields. Derived values (auto rate, action
  // merges, hand/pad/tray capacities, pile totals) are computed - never stored.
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
      openCrates: [],
      hand: [],
      table: [null, null, null, null, null],
      tablePiles: freshTablePiles(),
      tearPad: { wrapped: 0, slots: [] },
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
    return hasNodeIn(data, BOX_STACK_NODE) ? STACK_HAND_CAPACITY : BASE_HAND_CAPACITY;
  }

  function trayCapacityOf() {
    return TRAY_CAPACITY;
  }

  function padCapacityOf() {
    return PAD_CAPACITY;
  }

  function trayCountOf(data) {
    if (!data || !data.tray) return 0;
    const raw = typeof data.tray === "object" ? data.tray.chocolates : data.tray;
    return clampInt(raw, 0, TRAY_CAPACITY, 0);
  }

  function padSlotsOf(data) {
    if (!data || !data.tearPad) return [];
    const pad = data.tearPad;
    if (Array.isArray(pad.slots)) {
      const slots = [];
      for (const value of pad.slots) {
        const index = Math.floor(Number(value));
        if (!Number.isInteger(index) || index < 0 || index >= PAD_CAPACITY) continue;
        if (slots.indexOf(index) < 0) slots.push(index);
      }
      slots.sort((left, right) => left - right);
      return slots.slice(0, PAD_CAPACITY);
    }
    const wrapped = clampInt(typeof pad === "object" ? pad.wrapped : pad, 0, PAD_CAPACITY, 0);
    const slots = [];
    for (let i = 0; i < wrapped; i += 1) slots.push(i);
    return slots;
  }

  function padCountOf(data) {
    return padSlotsOf(data).length;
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

  // v4: the table only ever holds CLOSED chocolate boxes (open boxes are poured
  // into a table heap by pourBox). Any legacy `open` flag is cleared.
  function sanitizeTable(rawTable) {
    const table = new Array(TABLE_SLOTS).fill(null);
    if (!Array.isArray(rawTable)) return table;
    for (let slot = 0; slot < TABLE_SLOTS; slot += 1) {
      const box = sanitizeBox(rawTable[slot]);
      if (box) table[slot] = { chocolates: box.chocolates, open: false };
    }
    return table;
  }

  function sanitizeTablePiles(rawPiles, table) {
    const piles = freshTablePiles();
    if (!Array.isArray(rawPiles)) return piles;
    for (let slot = 0; slot < TABLE_SLOTS; slot += 1) {
      if (table[slot]) continue; // a closed box in the slot wins over a stale heap
      const raw = rawPiles[slot];
      if (!raw || typeof raw !== "object") continue;
      const remaining = normalizeBits(raw.remaining);
      if (!remaining) continue;
      const count = popcountBits(remaining);
      if (count <= 0) continue;
      const seed = normalizeSeed(raw.seed, seededPile(count, undefined, slot).seed);
      piles[slot] = { seed, remaining };
    }
    return piles;
  }

  function sanitizeTray(rawTray) {
    const raw = rawTray && typeof rawTray === "object" ? rawTray.chocolates : rawTray;
    return { chocolates: clampInt(raw, 0, TRAY_CAPACITY, 0) };
  }

  // v4 tear pad: 12 slots; `wrapped` is the compatibility count (= slots.length).
  // Legacy v3 payloads only have `wrapped: n` -> slots [0..n-1] (contract 2.3).
  function sanitizeTearPad(rawPad) {
    let slots = [];
    if (rawPad && typeof rawPad === "object" && Array.isArray(rawPad.slots)) {
      slots = padSlotsOf({ tearPad: rawPad });
    } else {
      const wrapped = clampInt(rawPad && typeof rawPad === "object" ? rawPad.wrapped : rawPad, 0, PAD_CAPACITY, 0);
      for (let i = 0; i < wrapped; i += 1) slots.push(i);
    }
    return { wrapped: slots.length, slots };
  }

  // v0.7.1: multiple crates may be open at once. Accepts the array form, the v2
  // single `openCrate` field, and silently drops indices that are invalid or
  // point at an emptied crate (order = open order, duplicates removed).
  function sanitizeOpenCrates(rawOpenCrates, rawOpenCrate, pile) {
    const openCrates = [];
    const push = (value) => {
      const index = Number(value);
      if (!Number.isInteger(index) || index < 0 || index >= PILE_LENGTH) return;
      if (!(pile[index] > 0)) return;
      if (openCrates.indexOf(index) >= 0) return;
      openCrates.push(index);
    };
    if (Array.isArray(rawOpenCrates)) {
      for (const value of rawOpenCrates) push(value);
    } else if (rawOpenCrates !== undefined && rawOpenCrates !== null && rawOpenCrates !== "") {
      push(rawOpenCrates);
    }
    if (!openCrates.length && rawOpenCrate !== undefined && rawOpenCrate !== null) {
      push(rawOpenCrate);
    }
    return openCrates;
  }

  function requestedOpenTableSlot(raw) {
    const requested = Math.floor(Number(raw && raw.openTableBox));
    if (Number.isInteger(requested) && requested >= 0 && requested < TABLE_SLOTS) return requested;
    return -1;
  }

  // Rebuild a save into the canonical v4 shape. Accepts v1/v2/v3 payloads and
  // migrates them (docs/12 section 2.3):
  //   v1 -> fresh manual state (economy/hunt preserved);
  //   v2 -> openCrate -> openCrates[], tray already bare;
  //   v3 -> open table box (openTableBox) becomes a full table heap; the tear
  //         pad {wrapped:n} becomes {wrapped:n, slots:[0..n-1]}.
  // Returns null only when the payload is unusable (not an object / bad version).
  function normalizeData(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const version = Math.floor(finiteNumber(raw.version, -1));
    if (version !== SAVE_VERSION && LEGACY_SAVE_VERSIONS.indexOf(version) < 0) return null;
    const legacyV1 = version === 1;
    const legacy = version < SAVE_VERSION;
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
    if (legacyV1) {
      // v1 counted crates; 1 crate was 3 bars/chocolates. Clamp into the guard.
      data.huntPieces = Math.min(guard, Math.max(0, Math.floor(nonNegative(raw.huntCrates, 0)) * 3));
    } else {
      data.huntPieces = Math.max(0, Math.floor(nonNegative(raw.huntPieces, 0)));
    }
    data.huntGolden = raw.huntGolden === 1 || raw.huntGolden === true ? 1 : 0;
    if (data.challenge < 3) data.huntGolden = 0;

    if (legacyV1) {
      // Fresh untouched pile; no manual work in progress. Any pending golden is
      // preserved above and re-announced once by economy.tick (goldenNotified).
      return data;
    }

    data.pile = sanitizePile(raw.pile);
    data.hand = sanitizeHand(raw.hand, handCapacityOf(data));
    data.table = sanitizeTable(raw.table);
    data.tablePiles = legacy ? freshTablePiles() : sanitizeTablePiles(raw.tablePiles, data.table);
    data.openCrates = sanitizeOpenCrates(raw.openCrates, raw.openCrate, data.pile);
    data.tearPad = legacy ? sanitizeLegacyTearPad(raw, version) : sanitizeTearPad(raw.tearPad);
    data.tray = sanitizeTray(raw.tray);

    if (legacy) {
      // v2/v3 -> v4: the one open TABLE box becomes a table heap of the same
      // count (deterministic seed); every other table box stays a closed box.
      const openSlot = requestedOpenTableSlot(raw);
      if (openSlot >= 0 && data.table[openSlot]) {
        data.tablePiles[openSlot] = seededPile(data.table[openSlot].chocolates, undefined, openSlot);
        data.table[openSlot] = null;
      }
    }
    return data;
  }

  // v2 saves have no tear pad at all; v3 has {wrapped:n} (contract 2.3).
  function sanitizeLegacyTearPad(raw, version) {
    if (version === 2) return { wrapped: 0, slots: [] };
    return sanitizeTearPad(raw && raw.tearPad);
  }

  function createState(opts) {
    const options = opts || {};
    const mode = options.mode || "new";
    let data;
    if (options.data) {
      data = normalizeData(options.data) || freshData();
    } else if (mode === "demo") {
      // T.demo.state is the frozen fixture; clone before normalising so the
      // DEMO slot can never be mutated by play (docs/12 section 2.3).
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

  function tablePileOf(data, slot) {
    if (!data || !Array.isArray(data.tablePiles)) return null;
    const target = Number(slot);
    if (!Number.isInteger(target) || target < 0 || target >= TABLE_SLOTS) return null;
    const pile = data.tablePiles[target];
    if (!pile || typeof pile !== "object") return null;
    const remaining = normalizeBits(pile.remaining);
    if (!remaining) return null;
    return { slot: target, pile, remaining, count: popcountBits(remaining) };
  }

  function tablePileCounts(data) {
    const counts = new Array(TABLE_SLOTS).fill(0);
    if (!data || !Array.isArray(data.tablePiles)) return counts;
    for (let slot = 0; slot < TABLE_SLOTS; slot += 1) {
      const pile = tablePileOf(data, slot);
      if (pile) counts[slot] = pile.count;
    }
    return counts;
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
    const canStack = has(BOX_STACK_NODE);
    const tongsMerge = has(TONGS_NODE);
    const peelerMerge = has(PEELER_NODE);
    const handCapacity = canStack ? STACK_HAND_CAPACITY : BASE_HAND_CAPACITY;
    const openCrates = Array.isArray(data.openCrates) ? data.openCrates.slice() : [];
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
    // v0.7.2 table heaps: per-slot counts, the sum, and the number of live heaps.
    const piles = tablePileCounts(data);
    let pileCount = 0;
    let totalPiles = 0;
    for (const count of piles) {
      pileCount += count;
      if (count > 0) totalPiles += 1;
    }
    const padSlots = padSlotsOf(data);
    const takeSize = peelerMerge ? 6 : 1;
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
      padCapacity: PAD_CAPACITY,
      canStack,
      tongsMerge,
      peelerMerge,
      takeSize,
      handCount,
      handFree: Math.max(0, handCapacity - handCount),
      tableCount,
      trayCount: trayCountOf(data),
      padCount: padSlots.length,
      padSlots,
      piles,
      pileCount,
      totalPiles,
      openCrates,
      openCrateCount: openCrates.length,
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
  // GW.core.pile - manual pile/pour/heap/pad/tray operations               //
  // (docs/12 section 2.2). All functions accept a full state (preferred:    //
  // events are emitted) or a bare state.data object.                        //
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

  function ensurePad(data) {
    let pad = data.tearPad;
    if (!pad || typeof pad !== "object") pad = data.tearPad = { wrapped: 0, slots: [] };
    if (!Array.isArray(pad.slots)) {
      const wrapped = clampInt(pad.wrapped, 0, PAD_CAPACITY, 0);
      pad.slots = [];
      for (let i = 0; i < wrapped; i += 1) pad.slots.push(i);
    }
    pad.wrapped = pad.slots.length;
    return pad;
  }

  function ensureTable(data) {
    if (!Array.isArray(data.table)) {
      data.table = new Array(TABLE_SLOTS).fill(null);
    }
    return data.table;
  }

  function ensureTablePiles(data) {
    if (!Array.isArray(data.tablePiles)) data.tablePiles = freshTablePiles();
    while (data.tablePiles.length < TABLE_SLOTS) data.tablePiles.push(null);
    return data.tablePiles;
  }

  function ensureOpenCrates(data) {
    if (!Array.isArray(data.openCrates)) data.openCrates = [];
    return data.openCrates;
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

  function padSlotIndexOf(value) {
    if (value === null || value === undefined || value === "" || typeof value === "boolean") return -1;
    const index = Math.floor(Number(value));
    if (!Number.isInteger(index) || index < 0 || index >= PAD_CAPACITY) return -1;
    return index;
  }

  function bitIndexOf(value) {
    if (value === null || value === undefined || value === "" || typeof value === "boolean") return -1;
    const index = Math.floor(Number(value));
    if (!Number.isInteger(index) || index < 0 || index >= HEAP_BITS) return -1;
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

  // --- multi-open crates (v0.7.1, docs/10 section 3.1) ------------------- //
  function openCrates(stateOrData) {
    const data = asData(stateOrData);
    return data && Array.isArray(data.openCrates) ? data.openCrates.slice() : [];
  }

  function isCrateOpen(stateOrData, index) {
    const data = asData(stateOrData);
    if (!data || !Array.isArray(data.openCrates)) return false;
    const i = pileIndexOf(index);
    if (i < 0) return false;
    return data.openCrates.indexOf(i) >= 0;
  }

  // Appends to openCrates (append/dedupe, never overwrites); requires the crate
  // to be exposed and non-empty. Multiple crates may be open simultaneously.
  function openCrate(stateOrData, index) {
    const state = asState(stateOrData);
    const data = state.data;
    if (!data || !Array.isArray(data.pile)) return failure("noState");
    if (state.ended) return failure("ended");
    const i = pileIndexOf(index);
    if (i < 0) return failure("index");
    if (!(data.pile[i] > 0)) return failure("empty");
    const list = ensureOpenCrates(data);
    if (list.indexOf(i) >= 0) return { ok: true, index: i, crate: i, alreadyOpen: true, openCrates: list.slice() };
    if (!isExposed(data, i)) return failure("notExposed");
    list.push(i);
    markStarted(data);
    emit(state, { type: "crateOpened", crate: i, openCrates: list.slice() });
    return { ok: true, index: i, crate: i, boxesLeft: data.pile[i], openCrates: list.slice() };
  }

  // Takes ONE chocolate box (60 WRAPPED chocolates) out of an open crate. The
  // last box of a crate increments cratesOpened, removes the crate index from
  // openCrates and emits crateEmptied (contract 2.2 + docs/10 section 3.1).
  function takeBox(stateOrData, crateIndex) {
    const state = asState(stateOrData);
    const data = state.data;
    if (!data || !Array.isArray(data.pile)) return failure("noState");
    if (state.ended) return failure("ended");
    const i = pileIndexOf(crateIndex);
    if (i < 0) return failure("index");
    const list = ensureOpenCrates(data);
    if (list.indexOf(i) < 0) return failure("notOpen");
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
      const position = list.indexOf(i);
      if (position >= 0) list.splice(position, 1);
    }
    emit(state, {
      type: "boxTaken",
      crate: i,
      chocolates: box.chocolates,
      remaining: data.pile[i],
      crateEmptied,
      hand: data.hand.length,
    });
    if (crateEmptied) emit(state, { type: "crateEmptied", crate: i, openCrates: list.slice() });
    return {
      ok: true,
      box,
      index: i,
      crate: i,
      remaining: data.pile[i],
      crateEmptied,
      hand: data.hand.length,
      handCapacity: capacity,
      openCrates: list.slice(),
    };
  }

  // First table slot that holds neither a closed box nor a live table heap.
  function freeSlot(stateOrData) {
    const data = asData(stateOrData);
    if (!data) return null;
    const table = ensureTable(data);
    const piles = ensureTablePiles(data);
    for (let slot = 0; slot < TABLE_SLOTS; slot += 1) {
      const pile = tablePileOf({ tablePiles: piles }, slot);
      if (!table[slot] && !(pile && pile.count > 0)) return slot;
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
    const table = ensureTable(data);
    const piles = ensureTablePiles(data);
    const pile = tablePileOf({ tablePiles: piles }, target);
    if (table[target] || (pile && pile.count > 0)) return failure("occupied", { slot: target });
    // Drop any stale empty pile record (its empty-box visual is rig-side only).
    if (piles[target]) piles[target] = null;
    const box = data.hand.pop();
    table[target] = { chocolates: clampInt(box && box.chocolates, 0, CHOCOLATES_PER_BOX, 0), open: false };
    markStarted(data);
    emit(state, { type: "boxPlaced", slot: target, chocolates: table[target].chocolates });
    return { ok: true, slot: target, box: table[target], hand: data.hand.length };
  }

  // v0.7.2: right-click a CLOSED table box -> pour its chocolates into a table
  // heap (60 bits). Same-frame core settlement; the rig plays the 1.4 s pour
  // and only that slot's heap is undraggable while pouring (contract 2.2 / 3.3).
  function pourBox(stateOrData, slot) {
    const state = asState(stateOrData);
    const data = state.data;
    if (!data || !Array.isArray(data.table)) return failure("noState");
    if (state.ended) return failure("ended");
    const target = slotIndexOf(slot);
    if (target < 0) return failure("slot");
    const table = ensureTable(data);
    const box = table[target];
    if (!box) return failure("empty", { slot: target });
    if (box.open === true) return failure("notClosed", { slot: target });
    const count = clampInt(box.chocolates, 0, HEAP_BITS, 0);
    table[target] = null;
    if (count <= 0) return failure("empty", { slot: target });
    const piles = ensureTablePiles(data);
    const seed = nextSeed(state);
    piles[target] = { seed, remaining: fullBitsText(count) };
    markStarted(data);
    emit(state, { type: "boxPoured", slot: target, count, seed });
    return { ok: true, slot: target, count, seed, pile: piles[target] };
  }

  function nextSeed(state) {
    const rng = state && typeof state.rng === "function" ? state.rng : Math.random;
    let roll = 0;
    try {
      roll = Number(rng());
    } catch (error) {
      roll = 0;
    }
    if (!Number.isFinite(roll)) roll = 0;
    return Math.floor(Math.abs(roll) * MAX_SEED) % MAX_SEED;
  }

  // Drag-pick up to n chocolates from a table heap. `bit` is the hit heap slot
  // (0..59); picked[0] is that bit, then other still-set bits in ascending
  // index order. n = 1 (base / Tongs) or 6 (Peeler). Picking never counts hunt.
  function pickPile(stateOrData, slot, bit, n) {
    const state = asState(stateOrData);
    const data = state.data;
    if (!data || !Array.isArray(data.tablePiles)) return failure("noState");
    if (state.ended) return failure("ended");
    const target = slotIndexOf(slot);
    if (target < 0) return failure("slot");
    const info = tablePileOf(data, target);
    if (!info || info.count <= 0) return failure("empty", { slot: target });
    const bitIndex = bitIndexOf(bit);
    if (bitIndex < 0) return failure("bit", { slot: target, bit });
    if (!hasHeapBit(info.remaining, bitIndex)) return failure("emptyBit", { slot: target, bit: bitIndex });
    const want = Math.floor(Number(n));
    if (!Number.isFinite(want) || want <= 0) return failure("count");
    const picked = [bitIndex];
    let remaining = writeHeapBit(info.remaining, bitIndex, false);
    for (let candidate = 0; candidate < HEAP_BITS && picked.length < want; candidate += 1) {
      if (candidate === bitIndex) continue;
      if (!hasHeapBit(remaining, candidate)) continue;
      remaining = writeHeapBit(remaining, candidate, false);
      picked.push(candidate);
    }
    info.pile.remaining = remaining;
    const remainingCount = popcountBits(remaining);
    markStarted(data);
    emit(state, {
      type: "pilePicked",
      slot: target,
      bits: picked.slice(),
      count: picked.length,
      remaining: remainingCount,
    });
    const emptied = remainingCount <= 0;
    if (emptied) emit(state, { type: "pileEmptied", slot: target });
    return {
      ok: true,
      slot: target,
      picked,
      n: picked.length,
      count: picked.length,
      remaining: remainingCount,
      emptied,
    };
  }

  // Drag cancel: put picked heap bits back (idempotent-safe). The table heap is
  // kept as a zero-bit record after its last chocolate is picked so a cancelled
  // drag can always return it; freeSlot/normalisation treat it as free.
  function returnPile(stateOrData, slot, bits) {
    const state = asState(stateOrData);
    const data = state.data;
    if (!data || !Array.isArray(data.tablePiles)) return failure("noState");
    if (state.ended) return failure("ended");
    const target = slotIndexOf(slot);
    if (target < 0) return failure("slot");
    const info = tablePileOf(data, target);
    if (!info) return failure("empty", { slot: target });
    if (!Array.isArray(bits) || bits.length === 0) return failure("bits", { slot: target });
    const restored = [];
    let remaining = info.remaining;
    for (const value of bits) {
      const bitIndex = bitIndexOf(value);
      if (bitIndex < 0) continue;
      if (hasHeapBit(remaining, bitIndex)) continue;
      remaining = writeHeapBit(remaining, bitIndex, true);
      restored.push(bitIndex);
    }
    info.pile.remaining = remaining;
    if (restored.length > 0) {
      markStarted(data);
      emit(state, { type: "pileReturned", slot: target, bits: restored.slice(), count: restored.length });
    }
    return { ok: true, slot: target, count: restored.length, bits: restored, remaining: popcountBits(remaining) };
  }

  // Drop picked heap chocolates on the tear pad: first free 3x4 pad slot(s).
  // Pad chocolates stay WRAPPED until unwrapFromPad. Failure leaves state alone.
  function placePickedOnPad(stateOrData, bits) {
    const state = asState(stateOrData);
    const data = state.data;
    if (!data) return failure("noState");
    if (state.ended) return failure("ended");
    if (!Array.isArray(bits) || bits.length === 0) return failure("count");
    const count = bits.length;
    for (const value of bits) {
      if (bitIndexOf(value) < 0) return failure("bits");
    }
    const pad = ensurePad(data);
    const current = padSlotsOf(data);
    const free = [];
    for (let slot = 0; slot < PAD_CAPACITY && free.length < count; slot += 1) {
      if (current.indexOf(slot) < 0) free.push(slot);
    }
    if (free.length < count) {
      return failure("padFull", { pad: current.length, padCapacity: PAD_CAPACITY });
    }
    for (let i = 0; i < count; i += 1) pad.slots.push(free[i]);
    pad.slots.sort((left, right) => left - right);
    pad.wrapped = pad.slots.length;
    markStarted(data);
    emit(state, { type: "padPlaced", count, slots: pad.slots.slice() });
    return { ok: true, pad: pad.slots.length, slots: pad.slots.slice(), count };
  }

  function countHunt(state, pieces) {
    const data = state && state.data;
    if (!data || data.challenge !== 3 || data.huntGolden) return false;
    if (typeof GW.core.huntTick !== "function") return false;
    const total = Math.max(0, Math.floor(finiteNumber(pieces, 0)));
    let golden = false;
    for (let i = 0; i < total; i += 1) {
      if (GW.core.huntTick(state, 1)) golden = true;
      if (data.huntGolden) break;
    }
    return golden;
  }

  // Drag-drop on the tray with Tongs/Peeler: every picked chocolate arrives BARE
  // (auto-unwrapped) and counts one golden-wrapper hunt unit per piece.
  function unwrapPickedToTray(stateOrData, bits) {
    const state = asState(stateOrData);
    const data = state.data;
    if (!data) return failure("noState");
    if (state.ended) return failure("ended");
    if (!Array.isArray(bits) || bits.length === 0) return failure("count");
    for (const value of bits) {
      if (bitIndexOf(value) < 0) return failure("bits");
    }
    const count = bits.length;
    const tray = ensureTray(data);
    const currentTray = trayCountOf(data);
    const free = TRAY_CAPACITY - currentTray;
    if (free < count) return failure("trayFull", { tray: currentTray, trayCapacity: TRAY_CAPACITY });
    tray.chocolates = currentTray + count;
    markStarted(data);
    const golden = countHunt(state, count);
    emit(state, { type: "unwrap", source: "drag", count, tray: tray.chocolates, golden });
    return {
      ok: true,
      unwrapped: count,
      count,
      tray: tray.chocolates,
      trayCapacity: TRAY_CAPACITY,
      golden,
    };
  }

  // Base flow: left-click one WRAPPED chocolate on the pad -> 1 BARE chocolate
  // in the tray (tray capacity 24). The only manual action that counts hunt in
  // the base flow; hunt still counts per piece for Tongs/Peeler drags.
  function unwrapFromPad(stateOrData, padSlot) {
    const state = asState(stateOrData);
    const data = state.data;
    if (!data) return failure("noState");
    if (state.ended) return failure("ended");
    const target = padSlotIndexOf(padSlot);
    if (target < 0) return failure("slot");
    const pad = ensurePad(data);
    const position = pad.slots.indexOf(target);
    if (position < 0) return failure("empty", { padSlot: target });
    const tray = ensureTray(data);
    const currentTray = trayCountOf(data);
    if (currentTray >= TRAY_CAPACITY) {
      return failure("trayFull", { tray: currentTray, trayCapacity: TRAY_CAPACITY });
    }
    pad.slots.splice(position, 1);
    pad.wrapped = pad.slots.length;
    tray.chocolates = currentTray + 1;
    markStarted(data);
    const golden = countHunt(state, 1);
    emit(state, {
      type: "unwrap",
      source: "pad",
      padSlot: target,
      count: 1,
      pad: pad.slots.length,
      tray: tray.chocolates,
      golden,
    });
    return {
      ok: true,
      padSlot: target,
      unwrapped: 1,
      count: 1,
      tray: tray.chocolates,
      trayCapacity: TRAY_CAPACITY,
      pad: pad.slots.length,
      padCapacity: PAD_CAPACITY,
      golden,
    };
  }

  function padCount(stateOrData) {
    return padCountOf(asData(stateOrData));
  }

  function trayCount(stateOrData) {
    return trayCountOf(asData(stateOrData));
  }

  function pileBits(stateOrData, slot) {
    const data = asData(stateOrData);
    const info = tablePileOf(data, slot);
    return info ? info.remaining : emptyBitsText();
  }

  function pileCount(stateOrData, slot) {
    const data = asData(stateOrData);
    const info = tablePileOf(data, slot);
    return info ? info.count : 0;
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
    total += derivedTablePileTotal(data);
    total += padSlotsOf(data).length;
    total += trayCountOf(data);
    return total;
  }

  function derivedTablePileTotal(data) {
    if (!data || !Array.isArray(data.tablePiles)) return 0;
    let total = 0;
    for (let slot = 0; slot < TABLE_SLOTS; slot += 1) {
      const info = tablePileOf(data, slot);
      if (info) total += info.count;
    }
    return total;
  }

  // Manual tray (BARE chocolates only) -> press: +FOIL per chocolate and
  // chocolatesRecycled (challenge 1). Wrapped chocolates on the pad are not
  // pressed (contract 2.2); hunt was already counted at unwrap time.
  function recycleTray(stateOrData) {
    const state = asState(stateOrData);
    const data = state.data;
    if (!data) return failure("noState");
    if (state.ended) return failure("ended");
    const tray = ensureTray(data);
    const count = trayCountOf(data);
    if (count <= 0) {
      return failure("trayEmpty", { count: 0, pad: padCountOf(data) });
    }
    tray.chocolates = 0;
    data.foil += count;
    data.chocolatesRecycled += count;
    markStarted(data);
    const completed =
      typeof GW.core.evaluateChallenges === "function" ? GW.core.evaluateChallenges(state) : [];
    emit(state, {
      type: "recycle",
      count,
      gained: count,
      foil: data.foil,
      completed,
      pad: padCountOf(data),
    });
    return {
      ok: true,
      count,
      gained: count,
      foil: data.foil,
      completed,
      challenge: data.challenge,
      pad: padCountOf(data),
    };
  }

  // Eat one BARE chocolate from the tray: Sugar Rush 120 s; the chocolate is not
  // recycled (no FOIL). Wrapped chocolates on the pad cannot be eaten.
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

  // Chocolates dragged per gesture: the Peeler picks a whole 3x2 layer (6) in
  // one drag; base/Tongs pick 1 (contract 2.2).
  function takeSize(stateOrData) {
    const data = asData(stateOrData);
    return hasNodeIn(data, PEELER_NODE) ? 6 : 1;
  }

  function tongsMerge(stateOrData) {
    return hasNodeIn(asData(stateOrData), TONGS_NODE);
  }

  function peelerMerge(stateOrData) {
    return hasNodeIn(asData(stateOrData), PEELER_NODE);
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
  GW.core.padCount = padCount;
  GW.core.SAVE_VERSION = SAVE_VERSION;
  GW.core.STATE_FIELDS = Object.keys(freshData());
  GW.core.pile = {
    cells,
    cellCenter,
    pileLayout,
    isExposed,
    exposedIndices,
    openCrates,
    isCrateOpen,
    openCrate,
    takeBox,
    freeSlot,
    placeBox,
    pourBox,
    pickPile,
    returnPile,
    placePickedOnPad,
    unwrapPickedToTray,
    unwrapFromPad,
    padCount,
    trayCount,
    trayCapacity: TRAY_CAPACITY,
    padCapacity: PAD_CAPACITY,
    recycleTray,
    eatFromTray,
    totalChocolates,
    pileBits,
    pileCount,
    handCapacity,
    takeSize,
    tongsMerge,
    peelerMerge,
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
    heapLayers: HEAP_LAYERS.slice(),
    heapBits: HEAP_BITS,
    emptyBits: emptyBitsText,
    fullBits: fullBitsText,
    popcount: popcountBits,
    hasBit: hasHeapBit,
  };
})();
