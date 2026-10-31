/* OWNER: rules-v073 - pure logical state, canonical save v5 shape, derived
 * values and the v0.7.3 stack / hand / tray / pry state machine.
 *
 * v0.7.3 (contract docs/14) replaces the v0.7.2 tear-pad/press flow with:
 *   - pry progress per crate (4 hits bare-handed, 1 with the Crowbar)
 *   - shared hand slots for boxes and single chocolates ({kind:"box"} /
 *     {kind:"chocolate"}); capacity 1/2/4/6 with Stack I/II/III
 *   - table stacks: 5 fixed slot stacks (poured boxes, 60-bit masks) plus up
 *     to 8 free scattered stacks (slot=-1); wrapped/bare; merge within 0.4 m
 *   - one Recycle Tray (tech node t1-tray) with a saved {x,z} position, a
 *     24-chocolate stack and a conveyor dock at the table's east end
 *   - unwrapHeld (whole held wrapped stack -> tray / hand), conveyor deposit,
 *     tray recycle, eat-from-tray/bare-stack
 *   - 14-node tech tree (C2 minimum 156) and no press / tear pad / tongs.
 *
 * No THREE / DOM / browser globals. Attaches to globalThis.GW.
 *
 * Events emitted (for boot/rig/interaction):
 *   crateOpened, pry, boxTaken, crateEmptied, boxPlaced, boxPoured,
 *   chocolatePicked, trayPicked, chocolatesPlaced, stackEmptied, unwrap,
 *   trayMoved, recycle, deposit, sugarStart, challengeComplete (challenges.js),
 *   goldenSpawn / goldenClaimed (hunt.js / economy.js).
 */
(() => {
  const GW = globalThis.GW;
  GW.core = GW.core || {};
  const T = GW.TUNING || {};

  const SAVE_VERSION = 5;
  const LEGACY_SAVE_VERSIONS = [1, 2, 3, 4];

  const CROWBAR_NODE = "t1-crowbar";
  const TRAY_NODE = "t1-tray";
  const STACK_NODES = ["t1-stack1", "t1-stack2", "t1-stack3"];
  const REMOVED_LEGACY_NODES = ["t1-stack", "t1-tongs", "t1-peeler", "t1-gloves"];
  const LEGACY_NODE_ALIASES = { "t1-stack": "t1-stack1" };

  // docs/14 §2.3: 4 bare-handed pries, 1 with the Crowbar.
  const PRY_NEEDED_BARE = 4;
  const PRY_NEEDED_CROWBAR = 1;

  const CRATE = T.crate || { w: 1.19, h: 0.74, d: 0.49 };
  const PILE_CONFIG = T.pile || {
    crates: 50,
    boxesPerCrate: 8,
    chocolatesPerBox: 60,
    heapLayers: [6, 6, 6, 6, 6, 6, 6, 6, 6, 6],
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

  // --------------------------------------------------------------------- //
  // layout primitives (docs/14 §1.1 fixes the pile; §1.2 the stations)     //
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
  const MAX_SEED = 2147483647;

  const TABLE_CFG = LAYOUT.table || {};
  const FROZEN_BOX_SLOTS = [
    { x: -2.65, z: 0.95 },
    { x: -1.6, z: 0.95 },
    { x: -0.55, z: 0.95 },
    { x: 0.5, z: 0.95 },
    { x: 1.55, z: 0.95 },
  ];
  const BOX_SLOTS = (() => {
    const slots = TABLE_CFG.boxSlots;
    const usable =
      Array.isArray(slots) &&
      slots.length === 5 &&
      slots.every((slot) => slot && Number.isFinite(Number(slot.x)) && Number.isFinite(Number(slot.z)));
    if (!usable) return FROZEN_BOX_SLOTS.map((slot) => ({ x: slot.x, z: slot.z }));
    return slots.slice(0, 5).map((slot) => ({ x: Number(slot.x), z: Number(slot.z) }));
  })();
  const PILE_OFFSET_Z = finiteNumber(TABLE_CFG.pileOffset && TABLE_CFG.pileOffset.z, -0.5);
  const PILE_Z = BOX_SLOTS[0].z + PILE_OFFSET_Z;
  const TRAY_HOME = {
    x: finiteNumber(TABLE_CFG.tray && TABLE_CFG.tray.x, 3.35),
    z: finiteNumber(TABLE_CFG.tray && TABLE_CFG.tray.z, 0.45),
  };
  const TRAY_CAPACITY = clampInt(TABLE_CFG.tray && TABLE_CFG.tray.capacity, 1, 24, 24);
  const TRAY_HALF_W = 1.14 / 2;
  const TRAY_HALF_D = 0.44 / 2;

  const CONVEYOR_CFG = LAYOUT.conveyor || {};
  const DOCK = {
    x: finiteNumber(CONVEYOR_CFG.x, 4.6),
    z: finiteNumber(CONVEYOR_CFG.z, 0.6),
    w: finiteNumber(CONVEYOR_CFG.dock && CONVEYOR_CFG.dock.w, 0.9),
    d: finiteNumber(CONVEYOR_CFG.dock && CONVEYOR_CFG.dock.d, 0.56),
  };

  const TABLE_RECT = (() => {
    const center = TABLE_CFG.center || { x: 0.9, z: 0.6 };
    const length = finiteNumber(TABLE_CFG.length, 8.4);
    const width = finiteNumber(TABLE_CFG.width, 1.6);
    const cx = finiteNumber(center.x, 0.9);
    const cz = finiteNumber(center.z, 0.6);
    return {
      minX: cx - length / 2,
      maxX: cx + length / 2,
      minZ: cz - width / 2,
      maxZ: cz + width / 2,
    };
  })();

  // v0.7.3: shared hand capacity 1 base; tiers end at 2/4/6 (docs/14 §4/§5).
  const HAND_CFG = LAYOUT.hand || {};
  const HAND_BASE = clampInt(HAND_CFG.baseCapacity, 0, 6, 1);
  const STACK_BONUSES = (() => {
    const raw = HAND_CFG.stackBonuses;
    if (!Array.isArray(raw) || raw.length !== 3) return [1, 3, 5];
    return raw.map((value) => Math.max(0, Math.floor(finiteNumber(value, 0))));
  })();
  const HAND_MAX = clampInt(HAND_CFG.capacityMax, Math.max(1, HAND_BASE), 6, 6);

  const STACKS_CFG = LAYOUT.stacks || {};
  const MAX_FREE_STACKS = clampInt(STACKS_CFG.maxFree, 0, 99, 8);
  const MERGE_RADIUS = Math.max(0, finiteNumber(STACKS_CFG.mergeRadius, 0.4));
  const FIXED_STACK_SLOTS = TABLE_SLOTS;

  // Placement policy constants (core-owned; docs/14 gives the table rect, the
  // merge radius and the stations; the avoidance radii keep free stacks and
  // the tray clear of the box stations and the conveyor dock).
  const STACK_INSET = 0.12;
  const FIXED_AVOID_RADIUS = 0.3;
  const STACK_FOOT_HALF_X = 0.32;
  const STACK_FOOT_HALF_Z = 0.16;
  const TRAY_AVOID_PAD_X = 0.06;
  const TRAY_AVOID_PAD_Z = 0.06;
  const DOCK_AVOID_PAD_X = 0.06;
  const DOCK_AVOID_PAD_Z = 0.06;
  const LAYOUT_PAD_LEGACY = { x: -2.6, z: 0.95 };

  // --------------------------------------------------------------------- //
  // heap bit masks: 60 bits (10 layers x 6) as 15 lowercase hex chars.     //
  // bit 0 = LSB of the hex string; picking takes the TOP layers first.     //
  // --------------------------------------------------------------------- //
  const HEAP_LAYERS = heapLayersFromConfig();
  const HEAP_BITS = HEAP_LAYERS.reduce((sum, value) => sum + value, 0) > 0
    ? HEAP_LAYERS.reduce((sum, value) => sum + value, 0)
    : 60;
  const HEAP_HEX_CHARS = Math.ceil(HEAP_BITS / 4);
  const EMPTY_BITS = "0".repeat(HEAP_HEX_CHARS);
  const FULL_BITS = fullBitsText(HEAP_BITS);
  const NIBBLE_POPCOUNT = [0, 1, 1, 2, 1, 2, 2, 3, 1, 2, 2, 3, 2, 3, 3, 4];
  const STACK_CAPACITY = Math.min(clampInt(STACKS_CFG.capacity, 1, 60, 60), HEAP_BITS);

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

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function heapLayersFromConfig() {
    const fallback = [6, 6, 6, 6, 6, 6, 6, 6, 6, 6];
    if (!Array.isArray(PILE_CONFIG.heapLayers) || !PILE_CONFIG.heapLayers.length) return fallback.slice();
    return PILE_CONFIG.heapLayers.map((value) => Math.max(0, Math.floor(finiteNumber(value, 0))));
  }

  function fullBitsText(bits) {
    const chars = new Array(HEAP_HEX_CHARS).fill("0");
    const total = Math.max(0, Math.min(bits, HEAP_BITS));
    for (let bit = 0; bit < total; bit += 1) {
      const hexIndex = HEAP_HEX_CHARS - 1 - Math.floor(bit / 4);
      chars[hexIndex] = (parseInt(chars[hexIndex], 16) | (1 << bit % 4)).toString(16);
    }
    return chars.join("");
  }

  function emptyBitsText() {
    return EMPTY_BITS;
  }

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

  function writeHeapBit(bits, bit, on) {
    const chars = (typeof bits === "string" ? bits : EMPTY_BITS).split("");
    const hexIndex = chars.length - 1 - Math.floor(bit / 4);
    const value = parseInt(chars[hexIndex], 16);
    const next = on ? value | (1 << bit % 4) : value & ~(1 << bit % 4);
    chars[hexIndex] = next.toString(16);
    return chars.join("");
  }

  // Highest still-set bits first (docs/14 §2.4: pick the top layer).
  function topBits(bits, count) {
    const picked = [];
    for (let bit = HEAP_BITS - 1; bit >= 0 && picked.length < count; bit -= 1) {
      if (hasHeapBit(bits, bit)) picked.push(bit);
    }
    return picked;
  }

  // Lowest free bits first: placement fills holes bottom-first, never re-lays-out.
  function freeBits(bits, count) {
    const used = popcountBits(bits);
    if (count > HEAP_BITS - used) return null;
    let remaining = typeof bits === "string" ? bits : EMPTY_BITS;
    const picked = [];
    for (let bit = 0; bit < HEAP_BITS && picked.length < count; bit += 1) {
      if (hasHeapBit(remaining, bit)) continue;
      remaining = writeHeapBit(remaining, bit, true);
      picked.push(bit);
    }
    return { remaining, bits: picked };
  }

  function trimToCapacity(bits) {
    let remaining = typeof bits === "string" ? bits : EMPTY_BITS;
    let count = popcountBits(remaining);
    if (count <= STACK_CAPACITY) return remaining;
    for (let bit = HEAP_BITS - 1; bit >= 0 && count > STACK_CAPACITY; bit -= 1) {
      if (!hasHeapBit(remaining, bit)) continue;
      remaining = writeHeapBit(remaining, bit, false);
      count -= 1;
    }
    return remaining;
  }

  // --------------------------------------------------------------------- //
  // crate pile cells (canonical order: t asc, r asc, c asc)               //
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
      pitchXSign: -1,
      frontX: PILE_X0,
      backX: PILE_X0 - (Math.max(...PILE_CELLS.map((cell) => cell.r)) * CELL_PITCH_X),
      rows: Math.max(...PILE_CELLS.map((cell) => cell.r)) + 1,
      cols: Math.max(...PILE_CELLS.map((cell) => cell.c)) + 1,
      height: Math.max(...PILE_CELLS.map((cell) => cell.t)) + 1,
    };
  }

  function boxSlots() {
    return BOX_SLOTS.map((slot, index) => ({ index, x: slot.x, z: slot.z }));
  }

  function pileZ() {
    return PILE_Z;
  }

  function trayHome() {
    return { x: TRAY_HOME.x, z: TRAY_HOME.z, capacity: TRAY_CAPACITY };
  }

  function conveyorDock() {
    return { x: DOCK.x, z: DOCK.z, w: DOCK.w, d: DOCK.d };
  }

  function tableRect() {
    return { minX: TABLE_RECT.minX, maxX: TABLE_RECT.maxX, minZ: TABLE_RECT.minZ, maxZ: TABLE_RECT.maxZ };
  }

  // --------------------------------------------------------------------- //
  // v5 hand / tray / stack primitives                                     //
  // --------------------------------------------------------------------- //
  function handCapacityOf(data) {
    // docs/14 §4/§5: Stack I/II/III finish at hand capacity 2/4/6. The tuning
    // bonuses are the distance from the base capacity for the best owned tier.
    let capacity = HAND_BASE;
    for (let i = STACK_NODES.length - 1; i >= 0; i -= 1) {
      if (hasNodeIn(data, STACK_NODES[i])) {
        capacity = HAND_BASE + STACK_BONUSES[i];
        break;
      }
    }
    return clampInt(capacity, 1, HAND_MAX, HAND_MAX);
  }

  function trayCapacityOf() {
    return TRAY_CAPACITY;
  }

  function trayUnlocked(data) {
    return hasNodeIn(data, TRAY_NODE);
  }

  function freshPile() {
    const pile = new Array(PILE_LENGTH);
    for (let i = 0; i < PILE_LENGTH; i += 1) pile[i] = BOXES_PER_CRATE;
    return pile;
  }

  function freshTable() {
    return new Array(TABLE_SLOTS).fill(null);
  }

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
      table: freshTable(),
      stacks: [],
      tray: null,
      pry: {},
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

  function normalizeSeed(value, fallback) {
    const number = Math.floor(finiteNumber(value, -1));
    if (number >= 0 && number <= MAX_SEED) return number;
    return fallback === undefined ? 1 : fallback;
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

  // --------------------------------------------------------------------- //
  // v5 sanitizers                                                         //
  // --------------------------------------------------------------------- //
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
    return { chocolates, open: false };
  }

  function sanitizeTable(rawTable) {
    const table = freshTable();
    if (!Array.isArray(rawTable)) return table;
    for (let slot = 0; slot < TABLE_SLOTS; slot += 1) {
      const box = sanitizeBox(rawTable[slot]);
      if (box) table[slot] = { chocolates: box.chocolates, open: false };
    }
    return table;
  }

  function normalizeHandItem(raw) {
    if (!raw || typeof raw !== "object") return null;
    const isChocolate = raw.kind === "chocolate" || (raw.kind !== "box" && raw.chocolates === undefined && raw.wrapped !== undefined);
    if (isChocolate) return { kind: "chocolate", wrapped: raw.wrapped === true };
    const chocolates = clampInt(raw.chocolates, 0, CHOCOLATES_PER_BOX, 0);
    if (chocolates <= 0) return null;
    return { kind: "box", chocolates };
  }

  // Legacy v4 hand entries are bare {chocolates:60}; v5 items carry `kind`.
  function sanitizeHand(rawHand, capacity, options) {
    const opts = options || {};
    const limit = clampInt(opts.limit === undefined ? capacity : opts.limit, 0, 64, capacity);
    const hand = [];
    if (!Array.isArray(rawHand)) return hand;
    for (const rawItem of rawHand) {
      if (hand.length >= limit) break;
      const item = normalizeHandItem(rawItem);
      if (item) hand.push(item);
    }
    return hand;
  }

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
    if (!openCrates.length && rawOpenCrate !== undefined && rawOpenCrate !== null) push(rawOpenCrate);
    return openCrates;
  }

  function sanitizePry(rawPry, data) {
    const pry = {};
    if (!rawPry || typeof rawPry !== "object" || Array.isArray(rawPry)) return pry;
    const open = Array.isArray(data.openCrates) ? data.openCrates : [];
    for (const key of Object.keys(rawPry)) {
      const index = Math.floor(Number(key));
      if (!Number.isInteger(index) || index < 0 || index >= PILE_LENGTH) continue;
      if (!(data.pile[index] > 0)) continue;
      if (open.indexOf(index) >= 0) continue;
      const progress = clampInt(rawPry[key], 1, PRY_NEEDED_BARE - 1, 0);
      if (progress > 0) pry[String(index)] = progress;
    }
    return pry;
  }

  function stackFixedPosition(slot) {
    return { x: BOX_SLOTS[slot].x, z: PILE_Z };
  }

  function makeStackRecord(raw) {
    if (!raw || typeof raw !== "object") return null;
    let slot = Math.floor(Number(raw.slot));
    if (!Number.isInteger(slot)) slot = -1;
    if (slot < -1 || slot >= FIXED_STACK_SLOTS) return null;
    const remaining = trimToCapacity(normalizeBits(raw.remaining));
    if (!remaining || popcountBits(remaining) <= 0) return null;
    let x;
    let z;
    if (slot >= 0) {
      const fixed = stackFixedPosition(slot);
      x = fixed.x;
      z = fixed.z;
    } else {
      x = clamp(finiteNumber(raw.x, TRAY_HOME.x), TABLE_RECT.minX + STACK_INSET, TABLE_RECT.maxX - STACK_INSET);
      z = clamp(finiteNumber(raw.z, TRAY_HOME.z), TABLE_RECT.minZ + STACK_INSET, TABLE_RECT.maxZ - STACK_INSET);
    }
    return {
      slot,
      x,
      z,
      seed: normalizeSeed(raw.seed, ((1000 + popcountBits(remaining) * 7919) % MAX_SEED) | 0),
      remaining,
      wrapped: raw.wrapped === true,
    };
  }

  function sortStacks(data) {
    if (!Array.isArray(data.stacks)) {
      data.stacks = [];
      return data.stacks;
    }
    data.stacks.sort((left, right) => {
      const leftFixed = left.slot >= 0 ? 0 : 1;
      const rightFixed = right.slot >= 0 ? 0 : 1;
      if (leftFixed !== rightFixed) return leftFixed - rightFixed;
      if (leftFixed === 0) return left.slot - right.slot;
      if (left.x !== right.x) return left.x - right.x;
      return left.z - right.z;
    });
    return data.stacks;
  }

  // Fixed stacks whose slot is occupied by a closed box are demoted to free
  // stacks at the same point (conservation: never drop chocolates on load).
  function sanitizeStacks(rawStacks, data, legacyTablePiles) {
    const stacks = [];
    const seenFixed = new Set();
    const source = Array.isArray(rawStacks) ? rawStacks : [];
    for (const raw of source) {
      const record = makeStackRecord(raw);
      if (!record) continue;
      if (record.slot >= 0) {
        if (seenFixed.has(record.slot)) continue;
        if (data.table[record.slot]) {
          stacks.push(Object.assign({}, record, { slot: -1 }));
          continue;
        }
        seenFixed.add(record.slot);
      }
      stacks.push(record);
    }
    // v4 tablePiles -> fixed stacks (wrapped chocolates poured from boxes). A
    // heap that conflicts with a closed box in the same slot is demoted to a
    // free stack at the same point (conservation: never drop chocolates).
    if (Array.isArray(legacyTablePiles)) {
      for (let slot = 0; slot < FIXED_STACK_SLOTS; slot += 1) {
        const raw = legacyTablePiles[slot];
        if (!raw || typeof raw !== "object") continue;
        if (seenFixed.has(slot)) continue;
        const remaining = trimToCapacity(normalizeBits(raw.remaining));
        if (!remaining || popcountBits(remaining) <= 0) continue;
        const fixed = stackFixedPosition(slot);
        const record = {
          slot: data.table[slot] ? -1 : slot,
          x: fixed.x,
          z: fixed.z,
          seed: normalizeSeed(raw.seed, ((1000 + slot * 7919 + popcountBits(remaining) * 104729) % MAX_SEED) | 0),
          remaining,
          wrapped: true,
        };
        stacks.push(record);
        if (!data.table[slot]) seenFixed.add(slot);
      }
    }
    data.stacks = stacks;
    return sortStacks(data);
  }

  // v3 saves stored one OPEN table box as `openTableBox`; v5 turns it into a
  // fixed table stack of the same count.
  function migrateOpenTableBox(data, raw) {
    const requested = Math.floor(Number(raw && raw.openTableBox));
    if (!Number.isInteger(requested) || requested < 0 || requested >= TABLE_SLOTS) return;
    if (!data.table[requested]) return;
    const count = clampInt(data.table[requested].chocolates, 0, HEAP_BITS, 0);
    if (count <= 0) return;
    const fixed = stackFixedPosition(requested);
    data.stacks.push({
      slot: requested,
      x: fixed.x,
      z: fixed.z,
      seed: ((1000 + requested * 7919 + count * 104729) % MAX_SEED) | 0,
      remaining: fullBitsText(count),
      wrapped: true,
    });
    data.table[requested] = null;
  }

  function sanitizeLegacyTearPad(raw, version) {
    // v2 had no tear pad; v3/v4 stored {wrapped, slots}.
    if (version === 2) return [];
    const pad = raw && raw.tearPad;
    let slots = [];
    if (pad && typeof pad === "object" && Array.isArray(pad.slots)) {
      for (const value of pad.slots) {
        const index = Math.floor(Number(value));
        if (!Number.isInteger(index) || index < 0 || index >= 12) continue;
        if (slots.indexOf(index) < 0) slots.push(index);
      }
    } else {
      const wrapped = clampInt(pad && typeof pad === "object" ? pad.wrapped : pad, 0, 12, 0);
      for (let i = 0; i < wrapped; i += 1) slots.push(i);
    }
    return slots.slice(0, 12);
  }

  // The conveyor dock is a valid tray destination even though the tray overhangs
  // the table end there (docs/14 §1.2/§2.4); every other position must keep the
  // whole tray footprint on the tabletop.
  function clampTrayPosition(x, z) {
    const nx = finiteNumber(x, TRAY_HOME.x);
    const nz = finiteNumber(z, TRAY_HOME.z);
    if (pointInDock(nx, nz)) {
      return {
        x: clamp(nx, DOCK.x - DOCK.w / 2, DOCK.x + DOCK.w / 2),
        z: clamp(nz, DOCK.z - DOCK.d / 2, DOCK.z + DOCK.d / 2),
      };
    }
    return {
      x: clamp(nx, TABLE_RECT.minX + TRAY_HALF_W, TABLE_RECT.maxX - TRAY_HALF_W),
      z: clamp(nz, TABLE_RECT.minZ + TRAY_HALF_D, TABLE_RECT.maxZ - TRAY_HALF_D),
    };
  }

  function sanitizeTrayV5(rawTray, unlocked) {
    if (!unlocked) return null;
    let x = TRAY_HOME.x;
    let z = TRAY_HOME.z;
    let count = 0;
    if (rawTray && typeof rawTray === "object") {
      x = finiteNumber(rawTray.x, TRAY_HOME.x);
      z = finiteNumber(rawTray.z, TRAY_HOME.z);
      count = clampInt(rawTray.chocolates, 0, TRAY_CAPACITY, 0);
    } else if (rawTray !== undefined && rawTray !== null) {
      count = clampInt(rawTray, 0, TRAY_CAPACITY, 0);
    }
    const position = clampTrayPosition(x, z);
    return { x: position.x, z: position.z, chocolates: count };
  }

  // v4 -> v5 pad contents become one wrapped free stack at the old pad point.
  function migratePadStack(data, slots, seedBase) {
    const count = slots.length;
    if (count <= 0) return;
    data.stacks.push({
      slot: -1,
      x: LAYOUT_PAD_LEGACY.x,
      z: LAYOUT_PAD_LEGACY.z,
      seed: (((seedBase || 0) + count * 104729 + 7919) % MAX_SEED) | 0,
      remaining: fullBitsText(count),
      wrapped: true,
    });
  }

  // REBUILD A SAVE INTO THE CANONICAL v5 SHAPE. Accepts v1-v4 payloads and
  // migrates them (docs/14 §3): nodes remapped (t1-stack->t1-stack1,
  // tongs/peeler/gloves dropped, t1-tray added), tablePiles->fixed stacks,
  // tearPad.slots->wrapped free stack at (-2.60, 0.95), old tray count->home
  // tray object, old hand boxes->v5 items, fresh pry map.
  function normalizeData(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const version = Math.floor(finiteNumber(raw.version, -1));
    if (version !== SAVE_VERSION && LEGACY_SAVE_VERSIONS.indexOf(version) < 0) return null;
    const legacy = version !== SAVE_VERSION;
    const legacyV1 = version === 1;
    const data = freshData();

    data.started = raw.started === true;
    data.foil = Math.max(0, finiteNumber(raw.foil, 0));
    data.chocolatesRecycled = Math.max(0, finiteNumber(raw.chocolatesRecycled, 0));
    data.cratesOpened = Math.max(0, Math.floor(nonNegative(raw.cratesOpened, 0)));
    data.challenge = clampInt(raw.challenge, 1, 3, 1);
    data.elapsedMs = Math.max(0, Math.floor(nonNegative(raw.elapsedMs, 0)));
    const sugarMs = nonNegative(raw.sugarRushMsLeft, 0);
    data.sugarRushMsLeft = Math.max(0, Math.min(finiteNumber(T.sugarRushMs, 120000), sugarMs));

    // v1 counted crates (1 crate = 3 bars); clamp into the golden guard.
    if (legacyV1) {
      const guard = (T.golden && T.golden.guard) || 660;
      data.huntPieces = Math.min(guard, Math.max(0, Math.floor(nonNegative(raw.huntCrates, 0)) * 3));
    } else {
      data.huntPieces = Math.max(0, Math.floor(nonNegative(raw.huntPieces, 0)));
    }
    data.huntGolden = raw.huntGolden === 1 || raw.huntGolden === true ? 1 : 0;
    if (data.challenge < 3) data.huntGolden = 0;

    // ---- nodes: remap legacy ids, drop removed tools, add the tray --------
    data.nodes = [];
    if (Array.isArray(raw.nodes)) {
      const known = knownNodeIds();
      for (const rawId of raw.nodes) {
        let id = typeof rawId === "string" ? rawId : "";
        if (LEGACY_NODE_ALIASES[id]) id = LEGACY_NODE_ALIASES[id];
        if (REMOVED_LEGACY_NODES.indexOf(id) >= 0) continue;
        if (known.indexOf(id) < 0) continue;
        if (data.nodes.indexOf(id) < 0) data.nodes.push(id);
      }
    }
    if (legacy && data.nodes.indexOf(TRAY_NODE) < 0) data.nodes.push(TRAY_NODE);

    if (legacyV1) {
      // Fresh untouched manual state; economy/hunt and the tray node kept.
      data.tray = sanitizeTrayV5(raw.tray, trayUnlocked(data));
      return data;
    }

    data.pile = sanitizePile(raw.pile);
    data.openCrates = sanitizeOpenCrates(raw.openCrates, raw.openCrate, data.pile);
    data.table = sanitizeTable(raw.table);

    // hand: v5 items, or legacy bare boxes. Legacy saves may exceed the new
    // capacity after tool remapping; keep every item so chocolate is conserved
    // (pick/place still use the derived capacity).
    const capacity = handCapacityOf(data);
    data.hand = sanitizeHand(raw.hand, capacity, { limit: legacy ? 64 : capacity });

    if (legacy) {
      sanitizeStacks([], data, version >= 4 ? raw.tablePiles : null);
      if (version <= 3) migrateOpenTableBox(data, raw);
      migratePadStack(data, sanitizeLegacyTearPad(raw, version), 24680);
      data.tray = sanitizeTrayV5(raw.tray, trayUnlocked(data));
      data.pry = {};
    } else {
      sanitizeStacks(raw.stacks, data, null);
      data.tray = sanitizeTrayV5(raw.tray, trayUnlocked(data));
      data.pry = sanitizePry(raw.pry, data);
    }
    if (!data.tray && trayUnlocked(data)) data.tray = sanitizeTrayV5(null, true);
    sortStacks(data);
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

  // --------------------------------------------------------------------- //
  // hand helpers                                                          //
  // --------------------------------------------------------------------- //
  function ensureHand(data) {
    if (!Array.isArray(data.hand)) data.hand = [];
    return data.hand;
  }

  function handItems(dataOrState) {
    const data = asData(dataOrState);
    return data && Array.isArray(data.hand) ? data.hand.map((item) => Object.assign({}, item)) : [];
  }

  function handItemCount(data) {
    return data && Array.isArray(data.hand) ? data.hand.length : 0;
  }

  function handChocolateState(data) {
    let state = null;
    if (!data || !Array.isArray(data.hand)) return null;
    for (const item of data.hand) {
      if (!item || item.kind !== "chocolate") continue;
      const next = item.wrapped === true ? "wrapped" : "bare";
      if (state === null) state = next;
      else if (state !== next) return "mixed";
    }
    return state;
  }

  function handChocolateItems(data) {
    const result = [];
    if (!data || !Array.isArray(data.hand)) return result;
    for (let i = 0; i < data.hand.length; i += 1) {
      const item = data.hand[i];
      if (item && item.kind === "chocolate") result.push({ index: i, wrapped: item.wrapped === true });
    }
    return result;
  }

  function handBoxItems(data) {
    const result = [];
    if (!data || !Array.isArray(data.hand)) return result;
    for (let i = 0; i < data.hand.length; i += 1) {
      const item = data.hand[i];
      if (item && item.kind === "box") result.push({ index: i, item });
    }
    return result;
  }

  function removeHandAt(data, indices) {
    const sorted = indices.slice().sort((left, right) => right - left);
    for (const index of sorted) {
      if (index >= 0 && index < data.hand.length) data.hand.splice(index, 1);
    }
  }

  function handCapacity(stateOrData) {
    return handCapacityOf(asData(stateOrData));
  }

  // --------------------------------------------------------------------- //
  // stack helpers                                                         //
  // --------------------------------------------------------------------- //
  function stacksOf(data) {
    if (!data) return [];
    if (!Array.isArray(data.stacks)) data.stacks = [];
    return data.stacks;
  }

  function stackAt(data, stackId) {
    const stacks = stacksOf(data);
    const index = Math.floor(Number(stackId));
    if (!Number.isInteger(index) || index < 0 || index >= stacks.length) return null;
    return { stackId: index, stack: stacks[index] };
  }

  function stackBitsOf(stateOrData, stackId) {
    const data = asData(stateOrData);
    const found = stackAt(data, stackId);
    return found ? found.stack.remaining : null;
  }

  function stackCountOf(stateOrData, stackId) {
    const bits = stackBitsOf(stateOrData, stackId);
    return bits ? popcountBits(bits) : 0;
  }

  function stacksList(stateOrData) {
    const data = asData(stateOrData);
    return stacksOf(data).map((stack, index) => ({
      stackId: index,
      slot: stack.slot,
      x: stack.x,
      z: stack.z,
      seed: stack.seed,
      remaining: stack.remaining,
      count: popcountBits(stack.remaining),
      wrapped: stack.wrapped === true,
    }));
  }

  function liveStackCount(data) {
    return stacksOf(data).length;
  }

  function freeStackCount(data) {
    return stacksOf(data).reduce((sum, stack) => sum + (stack.slot < 0 ? 1 : 0), 0);
  }

  function stackChocolatesTotal(data) {
    return stacksOf(data).reduce((sum, stack) => sum + popcountBits(stack.remaining), 0);
  }

  function findMergeStack(data, wrapped, x, z, count, preferredStackId) {
    const stacks = stacksOf(data);
    const preferred = Math.floor(Number(preferredStackId));
    if (Number.isInteger(preferred) && preferred >= 0 && preferred < stacks.length) {
      const record = stacks[preferred];
      if (record.wrapped === wrapped && popcountBits(record.remaining) + count <= STACK_CAPACITY) {
        if (Math.hypot(record.x - x, record.z - z) <= MERGE_RADIUS + 1e-9) return preferred;
      }
    }
    let best = -1;
    let bestDistance = Infinity;
    for (let index = 0; index < stacks.length; index += 1) {
      const record = stacks[index];
      if (record.wrapped !== wrapped) continue;
      if (popcountBits(record.remaining) + count > STACK_CAPACITY) continue;
      const distance = Math.hypot(record.x - x, record.z - z);
      if (distance > MERGE_RADIUS + 1e-9) continue;
      if (distance < bestDistance) {
        best = index;
        bestDistance = distance;
      }
    }
    return best;
  }

  function spotInsideTable(x, z, inset) {
    return (
      x >= TABLE_RECT.minX + inset &&
      x <= TABLE_RECT.maxX - inset &&
      z >= TABLE_RECT.minZ + inset &&
      z <= TABLE_RECT.maxZ - inset
    );
  }

  function pointInDock(x, z) {
    return Math.abs(x - DOCK.x) <= DOCK.w / 2 && Math.abs(z - DOCK.z) <= DOCK.d / 2;
  }

  function overlapsTrayRect(data, x, z, halfX, halfZ) {
    if (!trayUnlocked(data) || !data.tray) return false;
    const padX = halfX + TRAY_AVOID_PAD_X;
    const padZ = halfZ + TRAY_AVOID_PAD_Z;
    return Math.abs(x - data.tray.x) < TRAY_HALF_W + padX && Math.abs(z - data.tray.z) < TRAY_HALF_D + padZ;
  }

  function overlapsDockRect(x, z, halfX, halfZ) {
    const padX = halfX + DOCK_AVOID_PAD_X;
    const padZ = halfZ + DOCK_AVOID_PAD_Z;
    return Math.abs(x - DOCK.x) < DOCK.w / 2 + padX && Math.abs(z - DOCK.z) < DOCK.d / 2 + padZ;
  }

  function nearFixedStation(x, z) {
    for (let slot = 0; slot < FIXED_STACK_SLOTS; slot += 1) {
      const box = BOX_SLOTS[slot];
      if (Math.hypot(x - box.x, z - box.z) < FIXED_AVOID_RADIUS) return true;
      if (Math.hypot(x - box.x, z - PILE_Z) < FIXED_AVOID_RADIUS) return true;
    }
    return false;
  }

  // "" = valid; otherwise one of outOfTable | fixedSlot | trayOverlap |
  // dockOverlap | stateOccupied | spot.
  function stackSpotReason(data, x, z, wrapped) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return "spot";
    if (!spotInsideTable(x, z, STACK_INSET)) return "outOfTable";
    if (nearFixedStation(x, z)) return "fixedSlot";
    if (overlapsTrayRect(data, x, z, STACK_FOOT_HALF_X, STACK_FOOT_HALF_Z)) return "trayOverlap";
    if (overlapsDockRect(x, z, STACK_FOOT_HALF_X, STACK_FOOT_HALF_Z)) return "dockOverlap";
    for (const record of stacksOf(data)) {
      if (record.wrapped === wrapped) continue;
      if (Math.hypot(record.x - x, record.z - z) <= MERGE_RADIUS) return "stateOccupied";
    }
    return "";
  }

  // "" = valid; otherwise spot | outOfTable | boxOverlap | stackOverlap.
  // The conveyor dock is an allowed tray destination. Empty box/pile spot
  // REGIONS are not reserved: the tray may sit over them (docs/14 "drag the
  // tray anywhere on the table"); only an ACTUAL closed box or a live
  // fixed/free stack blocks it, and placing/pouring into an overlapped slot is
  // rejected by placeBox/pourBox instead.
  function traySpotReason(data, x, z) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return "spot";
    if (pointInDock(x, z)) return "";
    if (
      x < TABLE_RECT.minX + TRAY_HALF_W ||
      x > TABLE_RECT.maxX - TRAY_HALF_W ||
      z < TABLE_RECT.minZ + TRAY_HALF_D ||
      z > TABLE_RECT.maxZ - TRAY_HALF_D
    ) {
      return "outOfTable";
    }
    const trayRect = {
      minX: x - TRAY_HALF_W,
      maxX: x + TRAY_HALF_W,
      minZ: z - TRAY_HALF_D,
      maxZ: z + TRAY_HALF_D,
    };
    if (Array.isArray(data.table)) {
      for (let slot = 0; slot < FIXED_STACK_SLOTS; slot += 1) {
        const box = data.table[slot];
        if (!box) continue;
        const center = BOX_SLOTS[slot];
        if (rectsOverlap(trayRect, center.x, center.z, 0.286, 0.111)) return "boxOverlap";
      }
    }
    for (const record of stacksOf(data)) {
      if (rectsOverlap(trayRect, record.x, record.z, STACK_FOOT_HALF_X, STACK_FOOT_HALF_Z)) return "stackOverlap";
    }
    return "";
  }

  function rectsOverlap(rect, x, z, halfX, halfZ) {
    return rect.minX < x + halfX && rect.maxX > x - halfX && rect.minZ < z + halfZ && rect.maxZ > z - halfZ;
  }

  // True when the (unlocked) tray footprint overlaps the objective footprint
  // at (x,z). placeBox/pourBox use this so a tray parked over a slot region
  // cannot silently swallow a box or a poured fixed stack.
  function trayOverlapsFootprint(data, x, z, halfX, halfZ) {
    if (!trayUnlocked(data) || !data.tray || typeof data.tray !== "object") return false;
    const tray = ensureTrayForData(data);
    const trayRect = {
      minX: tray.x - TRAY_HALF_W,
      maxX: tray.x + TRAY_HALF_W,
      minZ: tray.z - TRAY_HALF_D,
      maxZ: tray.z + TRAY_HALF_D,
    };
    return rectsOverlap(trayRect, x, z, halfX, halfZ);
  }

  function ensureTrayForData(data) {
    if (!data) return null;
    if (!trayUnlocked(data)) {
      data.tray = null;
      return null;
    }
    if (!data.tray || typeof data.tray !== "object") {
      data.tray = { x: TRAY_HOME.x, z: TRAY_HOME.z, chocolates: 0 };
    }
    const position = clampTrayPosition(data.tray.x, data.tray.z);
    data.tray.x = position.x;
    data.tray.z = position.z;
    data.tray.chocolates = clampInt(data.tray.chocolates, 0, TRAY_CAPACITY, 0);
    return data.tray;
  }

  function ensureTray(stateOrData) {
    return ensureTrayForData(asData(stateOrData));
  }

  function trayCountOf(data) {
    if (!trayUnlocked(data) || !data.tray || typeof data.tray !== "object") return 0;
    return clampInt(data.tray.chocolates, 0, TRAY_CAPACITY, 0);
  }

  function trayPositionOf(data) {
    if (!trayUnlocked(data) || !data.tray || typeof data.tray !== "object") return null;
    return { x: finiteNumber(data.tray.x, TRAY_HOME.x), z: finiteNumber(data.tray.z, TRAY_HOME.z) };
  }

  function trayDocked(data) {
    const position = trayPositionOf(data);
    return !!position && pointInDock(position.x, position.z);
  }

  // --------------------------------------------------------------------- //
  // pry helpers                                                           //
  // --------------------------------------------------------------------- //
  function pryNeededOf(data) {
    return hasNodeIn(data, CROWBAR_NODE) ? PRY_NEEDED_CROWBAR : PRY_NEEDED_BARE;
  }

  function pryProgressOf(data, crateIndex) {
    if (!data || !data.pry || typeof data.pry !== "object") return 0;
    return clampInt(data.pry[String(crateIndex)], 0, PRY_NEEDED_BARE - 1, 0);
  }

  function clearPry(data, crateIndex) {
    if (!data || !data.pry || typeof data.pry !== "object") return;
    delete data.pry[String(crateIndex)];
  }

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

  function evaluate(state) {
    return typeof GW.core.evaluateChallenges === "function" ? GW.core.evaluateChallenges(state) : [];
  }

  function creditRecycled(data, count) {
    const amount = Math.max(0, Math.floor(finiteNumber(count, 0)));
    if (amount <= 0) return 0;
    data.foil += amount;
    data.chocolatesRecycled += amount;
    return amount;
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

  // --------------------------------------------------------------------- //
  // crate pile operations                                                 //
  // --------------------------------------------------------------------- //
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

  function ensureOpenCrates(data) {
    if (!Array.isArray(data.openCrates)) data.openCrates = [];
    return data.openCrates;
  }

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

  function openCrateRecord(state, i) {
    const data = state.data;
    const list = ensureOpenCrates(data);
    list.push(i);
    markStarted(data);
    clearPry(data, i);
    emit(state, { type: "crateOpened", crate: i, openCrates: list.slice() });
    return { ok: true, index: i, crate: i, boxesLeft: data.pile[i], openCrates: list.slice() };
  }

  // Deprecated force-open helper (immediate open, no pry progress). Kept for
  // old QA helpers; gameplay uses pryCrate (docs/14 §2.3).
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
    return openCrateRecord(state, i);
  }

  // docs/14 §2.3: prying is a per-crate progress counter stored in save v5.
  function pryCrate(stateOrData, crateIndex) {
    const state = asState(stateOrData);
    const data = state.data;
    if (!data || !Array.isArray(data.pile)) return failure("noState");
    if (state.ended) return failure("ended");
    const i = pileIndexOf(crateIndex);
    if (i < 0) return failure("index");
    if (!(data.pile[i] > 0)) return failure("empty");
    if (isCrateOpen(data, i)) return failure("open", { index: i });
    if (!isExposed(data, i)) return failure("notExposed");
    if (!data.pry || typeof data.pry !== "object") data.pry = {};
    const needed = pryNeededOf(data);
    const progress = pryProgressOf(data, i) + 1;
    if (progress >= needed) {
      clearPry(data, i);
      const opened = openCrateRecord(state, i);
      emit(state, { type: "pry", crate: i, progress: needed, needed, opened: true, hits: needed });
      return {
        ok: true,
        opened: true,
        index: i,
        crate: i,
        progress: needed,
        hits: needed,
        needed,
        openCrates: opened.openCrates.slice(),
      };
    }
    data.pry[String(i)] = progress;
    markStarted(data);
    emit(state, { type: "pry", crate: i, progress, needed, opened: false, hits: progress });
    return { ok: true, opened: false, index: i, crate: i, progress, hits: progress, needed, remaining: needed - progress };
  }

  function pryStatus(stateOrData, crateIndex) {
    const data = asData(stateOrData);
    const i = pileIndexOf(crateIndex);
    if (!data || i < 0) {
      return { valid: false, index: -1, exposed: false, open: false, boxes: 0, progress: 0, needed: PRY_NEEDED_BARE, prying: false };
    }
    const exposed = isExposed(data, i);
    const open = isCrateOpen(data, i);
    const boxes = data.pile[i] > 0 ? data.pile[i] : 0;
    const progress = pryProgressOf(data, i);
    const needed = pryNeededOf(data);
    return {
      valid: true,
      index: i,
      crate: i,
      exposed,
      open,
      boxes,
      progress,
      hits: progress,
      needed,
      remaining: Math.max(0, needed - progress),
      prying: !open && exposed && boxes > 0,
    };
  }

  // Takes ONE chocolate box (60 wrapped chocolates) out of an open crate into
  // the shared hand (one slot).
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
    ensureHand(data);
    if (data.hand.length >= capacity) return failure("handFull", { hand: data.hand.length, capacity });
    data.pile[i] -= 1;
    data.hand.push({ kind: "box", chocolates: CHOCOLATES_PER_BOX });
    markStarted(data);
    let crateEmptied = false;
    if (data.pile[i] === 0) {
      crateEmptied = true;
      data.cratesOpened += 1;
      clearPry(data, i);
      const position = list.indexOf(i);
      if (position >= 0) list.splice(position, 1);
    }
    emit(state, {
      type: "boxTaken",
      crate: i,
      chocolates: CHOCOLATES_PER_BOX,
      remaining: data.pile[i],
      crateEmptied,
      hand: data.hand.length,
    });
    if (crateEmptied) emit(state, { type: "crateEmptied", crate: i, openCrates: list.slice() });
    return {
      ok: true,
      box: { kind: "box", chocolates: CHOCOLATES_PER_BOX },
      index: i,
      crate: i,
      remaining: data.pile[i],
      crateEmptied,
      hand: data.hand.length,
      handCount: data.hand.length,
      handCapacity: capacity,
      openCrates: list.slice(),
    };
  }

  function ensureTable(data) {
    if (!Array.isArray(data.table)) data.table = freshTable();
    return data.table;
  }

  function ensureStacks(data) {
    if (!Array.isArray(data.stacks)) data.stacks = [];
    return data.stacks;
  }

  function fixedStackAtSlot(data, slot) {
    const stacks = stacksOf(data);
    for (let index = 0; index < stacks.length; index += 1) {
      if (stacks[index].slot === slot) return { stackId: index, stack: stacks[index] };
    }
    return null;
  }

  function freeSlot(stateOrData) {
    const data = asData(stateOrData);
    if (!data) return null;
    ensureTable(data);
    ensureStacks(data);
    for (let slot = 0; slot < TABLE_SLOTS; slot += 1) {
      if (data.table[slot]) continue;
      if (fixedStackAtSlot(data, slot)) continue;
      return slot;
    }
    return null;
  }

  function placeBox(stateOrData, slot) {
    const state = asState(stateOrData);
    const data = state.data;
    if (!data) return failure("noState");
    if (state.ended) return failure("ended");
    ensureHand(data);
    const boxItems = handBoxItems(data);
    if (!boxItems.length) return failure("handEmpty");
    const target = slotIndexOf(slot);
    if (target < 0) return failure("slot");
    ensureTable(data);
    ensureStacks(data);
    if (data.table[target] || fixedStackAtSlot(data, target)) return failure("occupied", { slot: target });
    // A tray parked over this (empty) box region must not swallow the box.
    if (trayOverlapsFootprint(data, BOX_SLOTS[target].x, BOX_SLOTS[target].z, 0.286, 0.111)) {
      return failure("trayOverlap", { slot: target });
    }
    const boxItem = boxItems[boxItems.length - 1];
    removeHandAt(data, [boxItem.index]);
    data.table[target] = {
      chocolates: clampInt(boxItem.item.chocolates, 1, CHOCOLATES_PER_BOX, CHOCOLATES_PER_BOX),
      open: false,
    };
    markStarted(data);
    emit(state, { type: "boxPlaced", slot: target, chocolates: data.table[target].chocolates });
    return { ok: true, slot: target, box: data.table[target], hand: data.hand.length };
  }

  function stackIndexForSlot(data, slot) {
    const found = fixedStackAtSlot(data, slot);
    return found ? found.stackId : -1;
  }

  function pourBox(stateOrData, slot) {
    const state = asState(stateOrData);
    const data = state.data;
    if (!data) return failure("noState");
    if (state.ended) return failure("ended");
    const target = slotIndexOf(slot);
    if (target < 0) return failure("slot");
    ensureTable(data);
    ensureStacks(data);
    const box = data.table[target];
    if (!box) return failure("empty", { slot: target });
    if (box.open === true) return failure("notClosed", { slot: target });
    if (fixedStackAtSlot(data, target)) return failure("occupied", { slot: target });
    // The tray parked over the box region or the resulting fixed-heap region
    // blocks the pour (the pour would otherwise overlap the tray).
    if (
      trayOverlapsFootprint(data, BOX_SLOTS[target].x, BOX_SLOTS[target].z, 0.286, 0.111) ||
      trayOverlapsFootprint(data, BOX_SLOTS[target].x, PILE_Z, STACK_FOOT_HALF_X, STACK_FOOT_HALF_Z)
    ) {
      return failure("trayOverlap", { slot: target });
    }
    const count = clampInt(box.chocolates, 0, HEAP_BITS, 0);
    data.table[target] = null;
    if (count <= 0) return failure("empty", { slot: target });
    const seed = nextSeed(state);
    const fixed = stackFixedPosition(target);
    data.stacks.push({
      slot: target,
      x: fixed.x,
      z: fixed.z,
      seed,
      remaining: fullBitsText(count),
      wrapped: true,
    });
    sortStacks(data);
    markStarted(data);
    emit(state, { type: "boxPoured", slot: target, count, seed });
    return { ok: true, slot: target, count, seed, stackId: stackIndexForSlot(data, target) };
  }

  // --------------------------------------------------------------------- //
  // hand <-> stack/tray transfers                                         //
  // --------------------------------------------------------------------- //
  function pickChocolate(stateOrData, stackId) {
    const state = asState(stateOrData);
    const data = state.data;
    if (!data) return failure("noState");
    if (state.ended) return failure("ended");
    const found = stackAt(data, stackId);
    if (!found) return failure("stack", { stackId });
    const record = found.stack;
    const available = popcountBits(record.remaining);
    if (available <= 0) return failure("empty", { stackId: found.stackId });
    const capacity = handCapacityOf(data);
    ensureHand(data);
    const free = capacity - data.hand.length;
    if (free <= 0) return failure("handFull", { hand: data.hand.length, capacity });
    const heldState = handChocolateState(data);
    const wanted = record.wrapped === true ? "wrapped" : "bare";
    if (heldState === "mixed") return failure("state", { handState: "mixed" });
    if (heldState && heldState !== wanted) return failure("state", { handState: heldState, stackState: wanted });
    const want = Math.min(free, available);
    const picked = topBits(record.remaining, want);
    let remaining = record.remaining;
    for (const bit of picked) remaining = writeHeapBit(remaining, bit, false);
    record.remaining = remaining;
    const nowCount = popcountBits(remaining);
    for (let i = 0; i < picked.length; i += 1) data.hand.push({ kind: "chocolate", wrapped: record.wrapped === true });
    let emptied = false;
    const emptiedStackId = found.stackId;
    const emptiedSlot = record.slot;
    if (nowCount <= 0) {
      emptied = true;
      data.stacks.splice(found.stackId, 1);
    }
    markStarted(data);
    emit(state, {
      type: "chocolatePicked",
      stackId: found.stackId,
      bits: picked.slice(),
      count: picked.length,
      wrapped: record.wrapped === true,
      hand: data.hand.length,
      emptied,
    });
    if (emptied) emit(state, { type: "stackEmptied", stackId: emptiedStackId, slot: emptiedSlot });
    return {
      ok: true,
      stackId: found.stackId,
      picked: picked.slice(),
      bits: picked.slice(),
      count: picked.length,
      wrapped: record.wrapped === true,
      hand: data.hand.length,
      handCount: data.hand.length,
      capacity,
      emptied,
      remaining: nowCount,
    };
  }

  function pickTrayChocolate(stateOrData) {
    const state = asState(stateOrData);
    const data = state.data;
    if (!data) return failure("noState");
    if (state.ended) return failure("ended");
    if (!trayUnlocked(data)) return failure("locked");
    const tray = ensureTrayForData(data);
    const trayCount = trayCountOf(data);
    if (trayCount <= 0) return failure("trayEmpty", { tray: 0 });
    const capacity = handCapacityOf(data);
    ensureHand(data);
    const free = capacity - data.hand.length;
    if (free <= 0) return failure("handFull", { hand: data.hand.length, capacity });
    const heldState = handChocolateState(data);
    if (heldState === "mixed") return failure("state", { handState: "mixed" });
    if (heldState && heldState !== "bare") return failure("state", { handState: heldState, stackState: "bare" });
    const count = Math.min(free, trayCount);
    tray.chocolates = trayCount - count;
    for (let i = 0; i < count; i += 1) data.hand.push({ kind: "chocolate", wrapped: false });
    markStarted(data);
    emit(state, { type: "trayPicked", count, tray: tray.chocolates, hand: data.hand.length });
    return {
      ok: true,
      count,
      picked: count,
      wrapped: false,
      tray: tray.chocolates,
      trayCount: tray.chocolates,
      hand: data.hand.length,
      handCount: data.hand.length,
      capacity,
    };
  }

  function targetKindOf(target) {
    if (target === null || target === undefined) return "";
    if (typeof target === "string") return target;
    if (typeof target !== "object") return "";
    if (typeof target.kind === "string") return target.kind;
    if (typeof target.type === "string") return target.type;
    if (target.stackId !== undefined) return "stack";
    return "table";
  }

  function parsePlaceTarget(target) {
    if (target === null || target === undefined) return null;
    const kind = targetKindOf(target);
    if (kind === "tray") return { type: "tray" };
    if (kind === "stack") {
      const record = typeof target === "object" ? target : {};
      return {
        type: "stack",
        stackId: Math.floor(Number(record.stackId)),
        x: finiteNumber(record.x, NaN),
        z: finiteNumber(record.z, NaN),
      };
    }
    if (kind === "table") {
      if (typeof target !== "object") return { type: "table", x: NaN, z: NaN };
      return { type: "table", x: finiteNumber(target.x, NaN), z: finiteNumber(target.z, NaN) };
    }
    return null;
  }

  function parseEatSource(source) {
    if (source === null || source === undefined) return { type: "tray" };
    const kind = targetKindOf(source);
    if (kind === "stack") {
      const record = typeof source === "object" ? source : {};
      return { type: "stack", stackId: Math.floor(Number(record.stackId)) };
    }
    if (kind === "tray") return { type: "tray" };
    return null;
  }

  // Whole held chocolate stack -> tray (bare only) / table stack (wrapped or
  // bare). Merges within 0.4 m; otherwise a new free stack (max 8). Never
  // swallows items: any rejection leaves the hand unchanged.
  function placeChocolates(stateOrData, target) {
    const state = asState(stateOrData);
    const data = state.data;
    if (!data) return failure("noState");
    if (state.ended) return failure("ended");
    ensureHand(data);
    const parsed = parsePlaceTarget(target);
    if (!parsed) return failure("target");
    const items = handChocolateItems(data);
    const count = items.length;
    if (count <= 0) return failure("handEmpty");
    const heldState = handChocolateState(data);
    if (heldState === "mixed") return failure("state", { handState: "mixed" });
    const wrapped = heldState === "wrapped";
    const indices = items.map((entry) => entry.index);

    if (parsed.type === "tray") {
      if (!trayUnlocked(data)) return failure("locked");
      if (wrapped) return failure("wrapped", { state: "wrapped" });
      const tray = ensureTrayForData(data);
      const docked = trayDocked(data);
      if (!docked) {
        const free = TRAY_CAPACITY - trayCountOf(data);
        if (count > free) return failure("trayFull", { tray: trayCountOf(data), trayCapacity: TRAY_CAPACITY });
        tray.chocolates = trayCountOf(data) + count;
      }
      removeHandAt(data, indices);
      markStarted(data);
      let completed = [];
      if (docked) {
        creditRecycled(data, count);
        completed = evaluate(state);
      }
      emit(state, {
        type: "chocolatesPlaced",
        target: "tray",
        count,
        wrapped: false,
        tray: trayCountOf(data),
        docked,
        foil: data.foil,
        completed,
      });
      if (docked) {
        emit(state, { type: "recycle", count, gained: count, foil: data.foil, completed, source: "tray-docked" });
        emit(state, { type: "conveyorDeposit", count, gained: count, foil: data.foil, completed, source: "tray-docked" });
      }
      return {
        ok: true,
        target: "tray",
        count,
        placed: count,
        wrapped: false,
        tray: trayCountOf(data),
        trayCount: trayCountOf(data),
        docked,
        foil: data.foil,
        completed,
        hand: data.hand.length,
      };
    }

    // table / existing stack
    let x = parsed.x;
    let z = parsed.z;
    const preferred = parsed.type === "stack" ? parsed.stackId : -1;
    if (preferred >= 0) {
      const found = stackAt(data, preferred);
      if (!found) return failure("stack", { stackId: preferred });
      if (!Number.isFinite(x)) x = found.stack.x;
      if (!Number.isFinite(z)) z = found.stack.z;
    }
    if (!Number.isFinite(x) || !Number.isFinite(z)) return failure("spot");
    const mergeStackId = findMergeStack(data, wrapped, x, z, count, preferred);
    if (mergeStackId >= 0) {
      const record = stacksOf(data)[mergeStackId];
      const filled = freeBits(record.remaining, count);
      if (!filled) return failure("stackFull", { stackId: mergeStackId });
      record.remaining = filled.remaining;
      removeHandAt(data, indices);
      markStarted(data);
      emit(state, {
        type: "chocolatesPlaced",
        target: "stack",
        stackId: mergeStackId,
        x: record.x,
        z: record.z,
        count,
        wrapped,
        merged: true,
        remaining: popcountBits(record.remaining),
        hand: data.hand.length,
      });
      return {
        ok: true,
        target: "stack",
        merged: true,
        stackId: mergeStackId,
        x: record.x,
        z: record.z,
        count,
        wrapped,
        remaining: popcountBits(record.remaining),
        hand: data.hand.length,
      };
    }

    const spotReason = stackSpotReason(data, x, z, wrapped);
    if (spotReason) return failure(spotReason, { x, z });
    if (freeStackCount(data) >= MAX_FREE_STACKS) {
      return failure("stacksFull", { free: freeStackCount(data), max: MAX_FREE_STACKS });
    }
    const filled = freeBits(EMPTY_BITS, count);
    if (!filled) return failure("stackFull", { count });
    const seed = nextSeed(state);
    data.stacks.push({ slot: -1, x, z, seed, remaining: filled.remaining, wrapped });
    sortStacks(data);
    removeHandAt(data, indices);
    markStarted(data);
    const stackId = stackIndexOfFree(data, x, z);
    emit(state, {
      type: "chocolatesPlaced",
      target: "stack",
      stackId,
      x,
      z,
      count,
      wrapped,
      merged: false,
      remaining: count,
      hand: data.hand.length,
    });
    return {
      ok: true,
      target: "stack",
      merged: false,
      stackId,
      x,
      z,
      count,
      wrapped,
      remaining: count,
      hand: data.hand.length,
    };
  }

  function stackIndexOfFree(data, x, z) {
    const stacks = stacksOf(data);
    for (let index = 0; index < stacks.length; index += 1) {
      if (stacks[index].slot < 0 && Math.abs(stacks[index].x - x) < 1e-9 && Math.abs(stacks[index].z - z) < 1e-9) {
        return index;
      }
    }
    return -1;
  }

  function removeChocolateItems(data) {
    ensureHand(data);
    for (let index = data.hand.length - 1; index >= 0; index -= 1) {
      if (data.hand[index] && data.hand[index].kind === "chocolate") data.hand.splice(index, 1);
    }
  }

  function unwrapHeld(stateOrData) {
    const state = asState(stateOrData);
    const data = state.data;
    if (!data) return failure("noState");
    if (state.ended) return failure("ended");
    ensureHand(data);
    const held = handChocolateItems(data);
    if (held.length <= 0) return failure("handEmpty");
    const heldState = handChocolateState(data);
    if (heldState === "mixed") return failure("state", { handState: "mixed" });
    if (heldState !== "wrapped") return failure("notWrapped", { handState: heldState });
    const count = held.length;
    const unlocked = trayUnlocked(data);
    const docked = unlocked && trayDocked(data);
    let target = "hand";
    let placed = false;
    if (unlocked && !docked) {
      ensureTrayForData(data);
      const free = TRAY_CAPACITY - trayCountOf(data);
      if (count > free) return failure("trayFull", { tray: trayCountOf(data), trayCapacity: TRAY_CAPACITY });
      data.tray.chocolates = trayCountOf(data) + count;
      target = "tray";
      placed = true;
    }
    removeChocolateItems(data);
    if (!unlocked) {
      for (let i = 0; i < count; i += 1) data.hand.push({ kind: "chocolate", wrapped: false });
      target = "hand";
      placed = false;
    }
    markStarted(data);
    let completed = [];
    if (docked) {
      creditRecycled(data, count);
      completed = evaluate(state);
      target = "conveyor";
      placed = true;
    }
    const golden = countHunt(state, count);
    emit(state, {
      type: "unwrap",
      source: "held",
      count,
      target,
      tray: trayCountOf(data),
      docked,
      placed,
      golden,
      completed,
    });
    if (docked) {
      emit(state, { type: "recycle", count, gained: count, foil: data.foil, completed, source: "tray-docked" });
      emit(state, { type: "conveyorDeposit", count, gained: count, foil: data.foil, completed, source: "tray-docked" });
    }
    return {
      ok: true,
      count,
      unwrapped: count,
      wrapped: false,
      target,
      placed,
      tray: trayCountOf(data),
      trayCount: trayCountOf(data),
      docked,
      foil: data.foil,
      completed,
      golden,
      hand: data.hand.length,
      handCount: data.hand.length,
    };
  }

  function setTrayPosition(stateOrData, x, z) {
    const state = asState(stateOrData);
    const data = state.data;
    if (!data) return failure("noState");
    if (state.ended) return failure("ended");
    if (!trayUnlocked(data)) return failure("locked");
    const tray = ensureTrayForData(data);
    const nx = finiteNumber(x, NaN);
    const nz = finiteNumber(z, NaN);
    const reason = traySpotReason(data, nx, nz);
    if (reason) return failure(reason, { x: nx, z: nz, current: { x: tray.x, z: tray.z } });
    const wasDocked = trayDocked(data);
    tray.x = nx;
    tray.z = nz;
    markStarted(data);
    const nowDocked = trayDocked(data);
    emit(state, { type: "trayMoved", x: tray.x, z: tray.z, docked: nowDocked });
    if (nowDocked !== wasDocked) emit(state, { type: "trayDocked", docked: nowDocked, x: tray.x, z: tray.z });
    return { ok: true, x: tray.x, z: tray.z, docked: nowDocked, tray: trayCountOf(data) };
  }

  function recycleTray(stateOrData) {
    const state = asState(stateOrData);
    const data = state.data;
    if (!data) return failure("noState");
    if (state.ended) return failure("ended");
    if (!trayUnlocked(data)) return failure("locked");
    ensureTrayForData(data);
    const count = trayCountOf(data);
    if (count <= 0) return failure("trayEmpty", { tray: 0 });
    if (!trayDocked(data)) return failure("notDocked", { x: data.tray.x, z: data.tray.z });
    creditRecycled(data, count);
    data.tray.chocolates = 0;
    markStarted(data);
    const completed = evaluate(state);
    emit(state, {
      type: "recycle",
      count,
      gained: count,
      foil: data.foil,
      completed,
      tray: 0,
      source: "tray",
    });
    return {
      ok: true,
      count,
      gained: count,
      foil: data.foil,
      completed,
      challenge: data.challenge,
      tray: 0,
      trayCount: 0,
      docked: true,
    };
  }

  function depositHeldChocolates(stateOrData) {
    const state = asState(stateOrData);
    const data = state.data;
    if (!data) return failure("noState");
    if (state.ended) return failure("ended");
    ensureHand(data);
    const held = handChocolateItems(data);
    if (held.length <= 0) return failure("handEmpty");
    const heldState = handChocolateState(data);
    if (heldState === "mixed") return failure("state", { handState: "mixed" });
    if (heldState !== "bare") return failure("wrapped", { handState: heldState });
    const count = held.length;
    removeHandAt(data, held.map((entry) => entry.index));
    creditRecycled(data, count);
    markStarted(data);
    const completed = evaluate(state);
    emit(state, {
      type: "recycle",
      count,
      gained: count,
      foil: data.foil,
      completed,
      source: "conveyor",
      tray: trayCountOf(data),
    });
    emit(state, {
      type: "conveyorDeposit",
      count,
      gained: count,
      foil: data.foil,
      completed,
      source: "hand",
      tray: trayCountOf(data),
    });
    return {
      ok: true,
      count,
      gained: count,
      foil: data.foil,
      completed,
      challenge: data.challenge,
      hand: data.hand.length,
      handCount: data.hand.length,
    };
  }

  function eatChocolate(stateOrData, source) {
    const state = asState(stateOrData);
    const data = state.data;
    if (!data) return failure("noState");
    if (state.ended) return failure("ended");
    if (data.sugarRushMsLeft > 0) return failure("sugarActive", { sugarRushMsLeft: data.sugarRushMsLeft });
    const parsed = parseEatSource(source);
    if (!parsed) return failure("source");
    let eatenFrom = "tray";
    let tray = 0;
    if (parsed.type === "stack") {
      const found = stackAt(data, parsed.stackId);
      if (!found) return failure("stack", { stackId: parsed.stackId });
      if (found.stack.wrapped === true) return failure("wrapped");
      const bits = topBits(found.stack.remaining, 1);
      if (!bits.length) return failure("empty", { stackId: found.stackId });
      found.stack.remaining = writeHeapBit(found.stack.remaining, bits[0], false);
      eatenFrom = "stack";
      if (popcountBits(found.stack.remaining) <= 0) {
        data.stacks.splice(found.stackId, 1);
        emit(state, { type: "stackEmptied", stackId: found.stackId, slot: found.stack.slot });
      }
    } else {
      if (!trayUnlocked(data)) return failure("locked");
      ensureTrayForData(data);
      tray = trayCountOf(data);
      if (tray <= 0) return failure("trayEmpty", { tray: 0 });
      data.tray.chocolates = tray - 1;
    }
    data.sugarRushMsLeft = finiteNumber(T.sugarRushMs, 120000);
    markStarted(data);
    emit(state, { type: "sugarStart", durationMs: data.sugarRushMsLeft });
    return {
      ok: true,
      source: eatenFrom,
      durationMs: data.sugarRushMsLeft,
      sugarRushMsLeft: data.sugarRushMsLeft,
      tray: trayCountOf(data),
      trayCount: trayCountOf(data),
    };
  }

  // Legacy generic FOIL credit (kept for compatibility).
  function recycle(stateOrData, countOrOptions, maybeOptions) {
    const state = asState(stateOrData);
    const data = state.data;
    if (!data) return failure("noState");
    if (state.ended) return failure("ended");
    let count = countOrOptions;
    let options = maybeOptions;
    if (countOrOptions && typeof countOrOptions === "object") {
      options = countOrOptions;
      count = options.count;
    }
    void options;
    const amount = Math.floor(Number(count));
    if (!Number.isFinite(amount) || amount <= 0) return failure("count");
    creditRecycled(data, amount);
    markStarted(data);
    const completed = evaluate(state);
    emit(state, { type: "recycle", count: amount, crates: 0, totalFoil: data.foil, completed });
    return {
      ok: true,
      count: amount,
      crates: 0,
      completed,
      foil: data.foil,
      challenge: data.challenge,
    };
  }

  // --------------------------------------------------------------------- //
  // derived values                                                        //
  // --------------------------------------------------------------------- //
  function derived(state) {
    const data = state && state.data ? state.data : state;
    if (!data) return {};
    const has = (id) => hasNodeIn(data, id);
    const sugarActive = data.sugarRushMsLeft > 0;
    let autoRate = 0;
    for (const id of Object.keys(T.autoRates || {})) {
      if (has(id)) autoRate += T.autoRates[id];
    }
    for (const id of Object.keys(T.autoMultipliers || {})) {
      if (has(id)) autoRate *= T.autoMultipliers[id];
    }
    if (sugarActive) autoRate *= T.sugarAutoMult;
    const checkRate = has("t3-magnet") ? T.magnetCheckPiecesPerSec : T.checkPiecesPerSec;
    const isInspecting = data.challenge === 3 && !(state && state.ended);
    const autoRateEffective = isInspecting ? Math.min(autoRate, checkRate) : autoRate;

    const capacity = handCapacityOf(data);
    const handCount = handItemCount(data);
    const stacks = stacksOf(data);
    const piles = data.pile || [];
    let pileRemainingBoxes = 0;
    let pileRemainingCrates = 0;
    for (let i = 0; i < piles.length; i += 1) {
      const boxes = Math.max(0, Math.floor(finiteNumber(piles[i], 0)));
      pileRemainingBoxes += boxes;
      if (boxes > 0) pileRemainingCrates += 1;
    }
    let tableCount = 0;
    if (Array.isArray(data.table)) for (const box of data.table) if (box) tableCount += 1;
    const openCrates = Array.isArray(data.openCrates) ? data.openCrates.slice() : [];
    const traysUnlocked = trayUnlocked(data);
    const trayCount = trayCountOf(data);
    const trayPosition = trayPositionOf(data);
    const trayIsDocked = trayDocked(data);
    let canPry = false;
    for (let i = 0; i < piles.length; i += 1) {
      if (piles[i] > 0 && !isCrateOpen(data, i) && isExposed(data, i)) {
        canPry = true;
        break;
      }
    }
    return {
      has,
      hasNode: has,
      sugarActive,
      autoRate,
      autoRateEffective,
      checkRate,
      checkAutoCap: checkRate,
      isInspecting,
      challenge: data.challenge,
      t1Unlocked: data.challenge >= minUnlockChallenge("tools"),
      t2Unlocked: data.challenge >= minUnlockChallenge("machines"),
      t3Unlocked: data.challenge >= minUnlockChallenge("detectors"),
      actionTimeMult: sugarActive ? 1 / T.sugarActionMult : 1,
      nodeCount: data.nodes.length,
      automationCount: (T.challenge2Nodes || []).filter((id) => has(id)).length,
      handCapacity: capacity,
      handCount,
      handFree: Math.max(0, capacity - handCount),
      handBoxes: handBoxItems(data).length,
      handChocolates: handChocolateItems(data).length,
      handChocolateState: handChocolateState(data),
      handItems: handItems(data),
      trayUnlocked: traysUnlocked,
      trayCount,
      trayCapacity: TRAY_CAPACITY,
      trayPosition,
      trayDocked: trayIsDocked,
      stackCount: stacks.length,
      stackChocolates: stackChocolatesTotal(data),
      freeStackCount: freeStackCount(data),
      maxFreeStacks: MAX_FREE_STACKS,
      tableCount,
      canPry,
      crowbar: has(CROWBAR_NODE),
      pryNeeded: pryNeededOf(data),
      openCrates,
      openCrateCount: openCrates.length,
      pileRemainingBoxes,
      pileRemainingChocolates: pileRemainingBoxes * CHOCOLATES_PER_BOX,
      pileRemainingCrates,
    };
  }

  function actionDuration(state, baseMs) {
    const info = derived(state);
    const base = Math.max(0, finiteNumber(baseMs, 0));
    return base * info.actionTimeMult;
  }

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

  function totalChocolates(stateOrData) {
    const data = asData(stateOrData);
    if (!data) return 0;
    let total = 0;
    if (Array.isArray(data.pile)) {
      for (const boxes of data.pile) total += Math.max(0, Math.floor(finiteNumber(boxes, 0))) * CHOCOLATES_PER_BOX;
    }
    if (Array.isArray(data.hand)) {
      for (const item of data.hand) {
        if (!item) continue;
        if (item.kind === "box") total += Math.max(0, finiteNumber(item.chocolates, 0));
        else if (item.kind === "chocolate") total += 1;
      }
    }
    if (Array.isArray(data.table)) {
      for (const box of data.table) if (box) total += Math.max(0, finiteNumber(box.chocolates, 0));
    }
    total += stackChocolatesTotal(data);
    total += trayCountOf(data);
    return total;
  }

  // --------------------------------------------------------------------- //
  // exports                                                               //
  // --------------------------------------------------------------------- //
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
  GW.core.trayCount = (stateOrData) => trayCountOf(asData(stateOrData));
  GW.core.ensureTray = ensureTray;
  GW.core.SAVE_VERSION = SAVE_VERSION;
  GW.core.STATE_FIELDS = Object.keys(freshData());
  GW.core.HAND_STACK_NODES = STACK_NODES.slice();
  GW.core.TRAY_NODE = TRAY_NODE;
  GW.core.CROWBAR_NODE = CROWBAR_NODE;
  GW.core.PRY_NEEDED_BARE = PRY_NEEDED_BARE;
  GW.core.PRY_NEEDED_CROWBAR = PRY_NEEDED_CROWBAR;

  // top-level v0.7.3 API names (docs/14 §4)
  GW.core.pryCrate = pryCrate;
  GW.core.pryStatus = pryStatus;
  GW.core.pickChocolate = pickChocolate;
  GW.core.pickTrayChocolate = pickTrayChocolate;
  GW.core.placeChocolates = placeChocolates;
  GW.core.unwrapHeld = unwrapHeld;
  GW.core.setTrayPosition = setTrayPosition;
  GW.core.recycleTray = recycleTray;
  GW.core.depositHeldChocolates = depositHeldChocolates;
  GW.core.eatChocolate = eatChocolate;
  GW.core.takeBox = takeBox;
  GW.core.placeBox = placeBox;
  GW.core.pourBox = pourBox;
  GW.core.recycle = recycle;
  GW.core.freeSlot = freeSlot;
  GW.core.openCrate = openCrate;
  GW.core.cells = cells;
  GW.core.cellCenter = cellCenter;
  GW.core.pileLayout = pileLayout;
  GW.core.isExposed = isExposed;
  GW.core.exposedIndices = exposedIndices;
  GW.core.openCrates = openCrates;
  GW.core.isCrateOpen = isCrateOpen;
  GW.core.totalChocolates = totalChocolates;
  GW.core.boxSlots = boxSlots;
  GW.core.pileZ = pileZ;
  GW.core.trayHome = trayHome;
  GW.core.conveyorDock = conveyorDock;
  GW.core.tableRect = tableRect;

  // namespaced helpers (docs/14 §4)
  GW.core.hand = {
    capacity: handCapacity,
    items: handItems,
    count: (stateOrData) => handItemCount(asData(stateOrData)),
    free: (stateOrData) => {
      const data = asData(stateOrData);
      return Math.max(0, handCapacityOf(data) - handItemCount(data));
    },
    chocolateState: (stateOrData) => handChocolateState(asData(stateOrData)),
    chocolateCount: (stateOrData) => handChocolateItems(asData(stateOrData)).length,
    boxCount: (stateOrData) => handBoxItems(asData(stateOrData)).length,
  };
  GW.core.stacks = {
    list: stacksList,
    stackCount: stackCountOf,
    stackBits: stackBitsOf,
    capacity: STACK_CAPACITY,
    maxFree: MAX_FREE_STACKS,
    mergeRadius: MERGE_RADIUS,
    fixedSlots: FIXED_STACK_SLOTS,
    heapBits: HEAP_BITS,
    popcount: popcountBits,
    hasBit: hasHeapBit,
    emptyBits: emptyBitsText,
    fullBits: fullBitsText,
  };
  GW.core.tray = {
    unlocked: (stateOrData) => trayUnlocked(asData(stateOrData)),
    count: (stateOrData) => trayCountOf(asData(stateOrData)),
    trayCount: (stateOrData) => trayCountOf(asData(stateOrData)),
    capacity: TRAY_CAPACITY,
    position: (stateOrData) => trayPositionOf(asData(stateOrData)),
    isDocked: (stateOrData) => trayDocked(asData(stateOrData)),
  };

  // legacy GW.core.pile namespace kept for compatible world/QA callers.
  GW.core.pile = {
    cells,
    cellCenter,
    pileLayout,
    isExposed,
    exposedIndices,
    openCrates,
    isCrateOpen,
    openCrate,
    pryCrate,
    pryStatus,
    takeBox,
    freeSlot,
    placeBox,
    pourBox,
    recycle,
    totalChocolates,
    pickChocolate,
    pickTrayChocolate,
    placeChocolates,
    unwrapHeld,
    setTrayPosition,
    recycleTray,
    depositHeldChocolates,
    eatChocolate,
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
    stackCapacity: STACK_CAPACITY,
    maxFreeStacks: MAX_FREE_STACKS,
    mergeRadius: MERGE_RADIUS,
    fixedStackSlots: FIXED_STACK_SLOTS,
    trayCapacity: TRAY_CAPACITY,
    handCapacity,
    boxSlots,
    pileZ,
    trayHome,
    conveyorDock,
    trayCount: (stateOrData) => trayCountOf(asData(stateOrData)),
    stackCount: stackCountOf,
    stackBits: stackBitsOf,
  };
})();
