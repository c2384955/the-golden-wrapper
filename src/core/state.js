/* OWNER: core-rules (rules) - pure logical state, canonical save v6 shape,
 * derived values and the v0.7.4 hand / table / stack / tray / automation
 * primitives.
 *
 * v0.7.4 (contract docs/16) replaces the v0.7.3 machine economy with:
 *   - 2 FOIL per chocolate: manual unwrap +1 (+2 with Double Wrapper) and
 *     export to the short-belt window +1; counters manualUnwrapped /
 *     chocolatesUnwrapped / chocolatesExported / cratesCleared.
 *   - real-inventory magic automation primitives (autoTakeBoxToTable,
 *     autoUnwrapPiece, autoExportPiece, exportTray) so automation.js commits
 *     one piece at a time against the same objects the player uses. There is
 *     no passive production, no hunt and no tray dock any more.
 *   - one golden wrapper (data.golden, owned by core/golden.js through the
 *     frozen hooks below) marked inside a real container; revealed golden
 *     counts as one extra chocolate until it is claimed.
 *   - short belt / window primitives: conveyorBelt(), conveyorPour(),
 *     workTriangle(), detectorSpot(), goldenSpot(); the tray may move on the
 *     table only, draggging it onto the short belt is a one-shot exportTray().
 *   - save v6 with 21 fields and v1-v5 migration (node remap, refunds, old C3
 *     mapping, tray-home repair, legacy counters).
 *
 * No THREE / DOM / browser globals. Attaches to globalThis.GW.
 *
 * v0.7.6 (contract docs/19 §4/§5.2): TRAY_CAPACITY 72 (6x4x3 visual, old v1-v6
 * saves keep their tray count) and autoDepositHeldBare(), the no-FOIL transfer
 * of every bare hand chocolate into an unlocked tray with room (golden bare
 * pieces are refused; wrapped pieces stay in hand). Crate dimensions are read
 * from tuning (1.20 x 0.82 x 0.50) for the pile layout, save v6 is unchanged
 * and every earlier API keeps its semantics.
 *
 * v0.7.7 (contract docs/20 §2.1/§2.3): the automatic line pours a normal closed
 * table box into a real fixed wrapped heap (the manual pourBox primitive) and
 * then unwraps that heap with autoUnwrapStackPiece(): the invisible-player flow
 * no longer opens a box to show its 60 unwrapped chocolates. The new primitive
 * is wrapped-only, refuses a goldenBit heap (only the player reveals the golden
 * wrapper), reports the heap-top world point in its autoUnwrapPiece event and
 * keeps the old accounting/conservation. The old box-based autoUnwrapPiece stays
 * exported for tolerant readers/tests but the line does not call it.
 *
 * Events emitted (for boot/rig/interaction/HUD; automation.js adds
 * autoPryDone/autoBoxPlaced/autoPaused/automationStarted and golden.js adds the
 * golden events):
 *   crateOpened, pry, boxTaken, crateEmptied, boxPlaced, boxPoured,
 *   tableBoxTaken, chocolatePicked, trayPicked, chocolatesPlaced,
 *   stackEmptied, unwrap, export, trayPour, autoUnwrapPiece,
 *   autoExportPiece, freeTaste, sugarStart, trayMoved.
 */
(() => {
  const GW = globalThis.GW;
  GW.core = GW.core || {};
  const T = GW.TUNING || {};

  const SAVE_VERSION = 6;
  const LEGACY_SAVE_VERSIONS = [1, 2, 3, 4, 5];

  const CROWBAR_NODE = "t1-crowbar";
  const TRAY_NODE = "t1-tray";
  const STACK_NODES = ["t1-stack1", "t1-stack2", "t1-stack3"];
  const AUTO_NODES = (() => {
    const raw = T.challenge2Nodes;
    const fallback = ["t2-auto-pry", "t2-auto-unwrap", "t2-auto-export"];
    if (!Array.isArray(raw) || raw.length !== 3) return fallback;
    return raw.map((id) => String(id));
  })();
  const DETECTOR_NODE = "t3-detector";
  const DOUBLE_NODE = "t2-double";
  const FREE_TASTE_NODE = "t2-free-taste";

  // Legacy v5 node map (docs/16 §8). Removed T1 tools were already dropped in
  // v0.7.3; the old machine chain maps one-to-one onto the magic line.
  const LEGACY_NODE_ALIASES = {
    "t1-stack": "t1-stack1",
    "t2-conveyor": "t2-auto-pry",
    "t2-winder": "t2-auto-unwrap",
    "t2-chute": "t2-auto-export",
  };
  const REMOVED_LEGACY_NODES = ["t1-tongs", "t1-peeler", "t1-gloves"];
  // Removed v5 machines: full FOIL refund (51 + 77 = 128, docs/16 §12.7).
  const LEGACY_REFUND_NODES = { "t2-pulley": 51, "t2-secondline": 77 };
  // Removed v5 detectors: owning any grants t3-detector and refunds the
  // remainder over the frozen detector cost (docs/16 §8).
  const LEGACY_DETECTOR_NODES = {
    "t3-magnet": 60,
    "t3-ratchet": 100,
    "t3-xray": 150,
    "t3-goldentongs": 240,
  };

  // docs/16 §3: 4 bare-handed pries, 1 with the Crowbar (unchanged from v0.7.3).
  const PRY_NEEDED_BARE = 4;
  const PRY_NEEDED_CROWBAR = 1;

  const CRATE = T.crate || { w: 1.20, h: 0.82, d: 0.50 };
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
  // layout primitives (docs/16 §2)                                         //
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
  const TABLE_TOP_Y = finiteNumber(TABLE_CFG.topY, 0.95);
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
  // v0.7.6 (docs/19 §4): tray capacity 72 (6x4x3); an old v1-v6 save with a
  // smaller count (<=24) keeps that count. Never above the frozen 72.
  const TRAY_CAPACITY = clampInt(TABLE_CFG.tray && TABLE_CFG.tray.capacity, 1, 72, 72);
  const TRAY_HALF_W = 1.14 / 2;
  const TRAY_HALF_D = 0.44 / 2;

  const CONVEYOR_CFG = LAYOUT.conveyor || {};
  const BELT_CFG = CONVEYOR_CFG.belt || {};
  const POUR_CFG = CONVEYOR_CFG.pour || {};
  const BELT = {
    minX: finiteNumber(BELT_CFG.minX, 6.3),
    maxX: finiteNumber(BELT_CFG.maxX, 7.5),
    width: finiteNumber(BELT_CFG.width, 0.56),
    topY: finiteNumber(BELT_CFG.topY, 0.98),
    z: finiteNumber(POUR_CFG.z, 0.6),
  };
  const POUR = {
    x: finiteNumber(POUR_CFG.x, 6.9),
    z: finiteNumber(POUR_CFG.z, 0.6),
  };
  const WORK_TRIANGLE = {
    x: finiteNumber(LAYOUT.workTriangle && LAYOUT.workTriangle.x, 1.8),
    z: finiteNumber(LAYOUT.workTriangle && LAYOUT.workTriangle.z, -0.5),
  };
  const DETECTOR_SPOT = {
    x: finiteNumber(LAYOUT.detector && LAYOUT.detector.x, 2.65),
    z: finiteNumber(LAYOUT.detector && LAYOUT.detector.z, 0.15),
  };
  const GOLDEN_SPOT = {
    x: finiteNumber(LAYOUT.goldenSpot && LAYOUT.goldenSpot.x, 2.0),
    z: finiteNumber(LAYOUT.goldenSpot && LAYOUT.goldenSpot.z, 0.2),
  };

  const TABLE_RECT = (() => {
    const center = TABLE_CFG.center || { x: 0.4, z: 0.6 };
    const length = finiteNumber(TABLE_CFG.length, 7.4);
    const width = finiteNumber(TABLE_CFG.width, 1.6);
    const cx = finiteNumber(center.x, 0.4);
    const cz = finiteNumber(center.z, 0.6);
    return {
      minX: cx - length / 2,
      maxX: cx + length / 2,
      minZ: cz - width / 2,
      maxZ: cz + width / 2,
    };
  })();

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

  const STACK_INSET = 0.12;
  const FIXED_AVOID_RADIUS = 0.3;
  const STACK_FOOT_HALF_X = 0.32;
  const STACK_FOOT_HALF_Z = 0.16;
  const TRAY_AVOID_PAD_X = 0.06;
  const TRAY_AVOID_PAD_Z = 0.06;
  const BOX_FOOT_HALF_X = 0.286;
  const BOX_FOOT_HALF_Z = 0.111;
  const LAYOUT_PAD_LEGACY = { x: -2.6, z: 0.95 };
  const NEW_GOLDEN_Y = TABLE_TOP_Y + 0.05;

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

  function topBits(bits, count) {
    const picked = [];
    for (let bit = HEAP_BITS - 1; bit >= 0 && picked.length < count; bit -= 1) {
      if (hasHeapBit(bits, bit)) picked.push(bit);
    }
    return picked;
  }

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

  // --------------------------------------------------------------------- //
  // layout helpers                                                        //
  // --------------------------------------------------------------------- //
  function boxSlots() {
    return BOX_SLOTS.map((slot, index) => ({ index, x: slot.x, z: slot.z }));
  }

  function pileZ() {
    return PILE_Z;
  }

  function trayHome() {
    return { x: TRAY_HOME.x, z: TRAY_HOME.z, capacity: TRAY_CAPACITY };
  }

  function tableRect() {
    return { minX: TABLE_RECT.minX, maxX: TABLE_RECT.maxX, minZ: TABLE_RECT.minZ, maxZ: TABLE_RECT.maxZ };
  }

  function conveyorBelt() {
    return { minX: BELT.minX, maxX: BELT.maxX, width: BELT.width, topY: BELT.topY, z: BELT.z };
  }

  function conveyorPour() {
    return { x: POUR.x, z: POUR.z };
  }

  function workTriangle() {
    return { x: WORK_TRIANGLE.x, z: WORK_TRIANGLE.z };
  }

  function detectorSpot() {
    return { x: DETECTOR_SPOT.x, z: DETECTOR_SPOT.z };
  }

  function goldenSpot() {
    return { x: GOLDEN_SPOT.x, z: GOLDEN_SPOT.z };
  }

  // --------------------------------------------------------------------- //
  // hand / tray / stack primitives                                        //
  // --------------------------------------------------------------------- //
  function handCapacityOf(data) {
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
      manualUnwrapped: 0,
      chocolatesUnwrapped: 0,
      chocolatesExported: 0,
      cratesOpened: 0,
      cratesCleared: 0,
      nodes: [],
      challenge: 1,
      elapsedMs: 0,
      sugarRushMsLeft: 0,
      pile: freshPile(),
      openCrates: [],
      hand: [],
      table: freshTable(),
      stacks: [],
      tray: null,
      pry: {},
      golden: null,
      automation: { jobs: [], reservations: [] },
    };
  }

  function clone(value) {
    return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
  }

  function knownNodeIds() {
    return (T.nodes || []).map((node) => node.id);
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
  // v6 sanitizers                                                         //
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
    return {
      chocolates,
      open: false,
      auto: rawBox.auto === true,
      golden: rawBox.golden === true,
    };
  }

  function sanitizeTable(rawTable) {
    const table = freshTable();
    if (!Array.isArray(rawTable)) return table;
    for (let slot = 0; slot < TABLE_SLOTS; slot += 1) {
      const box = sanitizeBox(rawTable[slot]);
      if (box) table[slot] = box;
    }
    return table;
  }

  function normalizeHandItem(raw) {
    if (!raw || typeof raw !== "object") return null;
    const isChocolate = raw.kind === "chocolate" || (raw.kind !== "box" && raw.chocolates === undefined && raw.wrapped !== undefined);
    if (isChocolate) {
      const item = { kind: "chocolate", wrapped: raw.wrapped === true };
      if (raw.golden === true) item.golden = true;
      return item;
    }
    const chocolates = clampInt(raw.chocolates, 0, CHOCOLATES_PER_BOX, 0);
    if (chocolates <= 0) return null;
    return { kind: "box", chocolates, auto: raw.auto === true, golden: raw.golden === true };
  }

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
    const record = {
      slot,
      x,
      z,
      seed: normalizeSeed(raw.seed, ((1000 + popcountBits(remaining) * 7919) % MAX_SEED) | 0),
      remaining,
      wrapped: raw.wrapped === true,
      auto: raw.auto === true,
    };
    const goldenBit = Math.floor(Number(raw.goldenBit));
    if (Number.isInteger(goldenBit) && goldenBit >= 0 && goldenBit < HEAP_BITS) record.goldenBit = goldenBit;
    return record;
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
          auto: false,
        };
        stacks.push(record);
        if (!data.table[slot]) seenFixed.add(slot);
      }
    }
    data.stacks = stacks;
    return sortStacks(data);
  }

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
      auto: false,
    });
    data.table[requested] = null;
  }

  function sanitizeLegacyTearPad(raw, version) {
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
      auto: false,
    });
  }

  // v0.7.4: the tray never docks; only the whole footprint on the table counts.
  function trayWholeOnTable(x, z) {
    return (
      x >= TABLE_RECT.minX + TRAY_HALF_W - 1e-9 &&
      x <= TABLE_RECT.maxX - TRAY_HALF_W + 1e-9 &&
      z >= TABLE_RECT.minZ + TRAY_HALF_D - 1e-9 &&
      z <= TABLE_RECT.maxZ - TRAY_HALF_D + 1e-9
    );
  }

  function clampTrayTablePosition(x, z) {
    return {
      x: clamp(finiteNumber(x, TRAY_HOME.x), TABLE_RECT.minX + TRAY_HALF_W, TABLE_RECT.maxX - TRAY_HALF_W),
      z: clamp(finiteNumber(z, TRAY_HOME.z), TABLE_RECT.minZ + TRAY_HALF_D, TABLE_RECT.maxZ - TRAY_HALF_D),
    };
  }

  function sanitizeTray(rawTray, unlocked, legacy) {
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
    if (!trayWholeOnTable(x, z)) {
      if (legacy) {
        // docs/16 §8: an old dock position (4.60,0.60) or anything off the
        // new 7.4 m table returns home; the count is kept.
        x = TRAY_HOME.x;
        z = TRAY_HOME.z;
      } else {
        const position = clampTrayTablePosition(x, z);
        x = position.x;
        z = position.z;
      }
    }
    return { x, z, chocolates: count };
  }

  // --------------------------------------------------------------------- //
  // legacy node migration / refunds (docs/16 §8)                          //
  // --------------------------------------------------------------------- //
  function detectorCost() {
    const node = getNode(DETECTOR_NODE);
    return node && Number.isFinite(Number(node.cost)) ? Number(node.cost) : 80;
  }

  function normalizeNodes(rawNodes, version, data) {
    const source = Array.isArray(rawNodes) ? rawNodes : [];
    const known = knownNodeIds();
    const out = [];
    const add = (id) => {
      if (known.indexOf(id) >= 0 && out.indexOf(id) < 0) out.push(id);
    };
    const legacy = version !== SAVE_VERSION;
    let refund = 0;
    let oldDetectorCost = 0;
    let oldDetectorOwned = false;
    for (const rawId of source) {
      const id = typeof rawId === "string" ? rawId : "";
      if (!id) continue;
      if (legacy && Object.prototype.hasOwnProperty.call(LEGACY_DETECTOR_NODES, id)) {
        oldDetectorOwned = true;
        oldDetectorCost += LEGACY_DETECTOR_NODES[id];
        continue;
      }
      if (legacy && Object.prototype.hasOwnProperty.call(LEGACY_REFUND_NODES, id)) {
        refund += LEGACY_REFUND_NODES[id];
        continue;
      }
      const mapped = LEGACY_NODE_ALIASES[id] || id;
      if (REMOVED_LEGACY_NODES.indexOf(mapped) >= 0) continue;
      add(mapped);
    }
    if (legacy) {
      if (version <= 4) add(TRAY_NODE);
      if (oldDetectorOwned) {
        add(DETECTOR_NODE);
        const cost = detectorCost();
        if (oldDetectorCost > cost) refund += oldDetectorCost - cost;
      } else if (data.challenge >= 3) {
        // A migrated challenge 3 must keep the detector route available.
        add(DETECTOR_NODE);
      }
    }
    return { nodes: out, refund: clampInt(refund, 0, 100000, 0) };
  }

  function migrateLegacyMeta(data, raw, version) {
    const recycled = Math.max(0, Math.floor(finiteNumber(raw.chocolatesRecycled, 0)));
    data.manualUnwrapped = data.challenge >= 2 ? 15 : Math.min(15, recycled);
    data.chocolatesUnwrapped = Math.max(data.manualUnwrapped, recycled);
    data.chocolatesExported = recycled;
    let emptyCrates = 0;
    for (const boxes of data.pile) if (boxes <= 0) emptyCrates += 1;
    data.cratesCleared = Math.max(data.cratesOpened, emptyCrates);
    void version;
  }

  function legacyGoldenRaw(raw, data, version) {
    const challenge = clampInt(raw.challenge, 1, 3, 1);
    if (challenge !== 3) return null;
    const hunted = raw.huntGolden === 1 || raw.huntGolden === true || raw.huntGolden === "1";
    const spot = goldenSpot();
    if (hunted) {
      // docs/16 §8: an old spawned wrapper stays revealed at the safe point.
      return {
        mode: "detector",
        state: "revealed",
        source: "migration",
        x: spot.x,
        y: NEW_GOLDEN_Y,
        z: spot.z,
      };
    }
    // docs/16 §8: otherwise the migrated shift gets the detector and waits for
    // the next crate open (normalize/ensureDetector may refine this).
    return { mode: "detector", state: "pending", source: "migration" };
  }

  function fallbackGolden(rawGolden, data, legacy) {
    if (!rawGolden || typeof rawGolden !== "object") return null;
    const state = typeof rawGolden.state === "string" ? rawGolden.state : "";
    if (["pending", "hidden", "revealed", "claimed"].indexOf(state) < 0) return null;
    const mode = rawGolden.mode === "lastBox" ? "lastBox" : "detector";
    const out = {
      mode,
      state,
      source: typeof rawGolden.source === "string" ? rawGolden.source : legacy ? "migration" : "fallback",
    };
    if (state === "revealed" || state === "claimed") {
      const spot = goldenSpot();
      out.x = finiteNumber(rawGolden.x, spot.x);
      out.y = finiteNumber(rawGolden.y, NEW_GOLDEN_Y);
      out.z = finiteNumber(rawGolden.z, spot.z);
    } else {
      const crate = Math.floor(Number(rawGolden.crate));
      if (Number.isInteger(crate) && crate >= 0 && crate < PILE_LENGTH) out.crate = crate;
      const boxIndex = Math.floor(Number(rawGolden.boxIndex));
      if (Number.isInteger(boxIndex) && boxIndex >= 0 && boxIndex < BOXES_PER_CRATE) out.boxIndex = boxIndex;
      const slot = Math.floor(Number(rawGolden.slot));
      if (Number.isInteger(slot) && slot >= 0 && slot < TABLE_SLOTS) out.slot = slot;
      const stackId = Math.floor(Number(rawGolden.stackId));
      if (Number.isInteger(stackId) && stackId >= 0) out.stackId = stackId;
      const bit = Math.floor(Number(rawGolden.bit));
      if (Number.isInteger(bit) && bit >= 0 && bit < HEAP_BITS) out.bit = bit;
    }
    void data;
    return out;
  }

  // The golden module owns marker writes; state.js only normalizes the field and
  // falls back to the docs/16 §8 mapping when the module is absent.
  function normalizeGoldenField(rawGolden, data, legacy) {
    const goldenCore = GW.core.golden;
    if (goldenCore && typeof goldenCore.normalize === "function") {
      try {
        const result = goldenCore.normalize(rawGolden, data, legacy);
        if (result !== undefined) return result && typeof result === "object" ? result : null;
      } catch (error) {
        // A broken golden hook must never make a save unloadable.
      }
    }
    return fallbackGolden(rawGolden, data, legacy);
  }

  // A migrated challenge-3 detector route should mark an already-open crate
  // immediately (docs/16 §7 "买后立即在已开封板条箱…标金") instead of waiting
  // for the next crate open. The golden module owns the marker; this only runs
  // during legacy save normalization and its migration events are transient.
  function refineLegacyGolden(data) {
    if (!data || !data.golden || typeof data.golden !== "object") return;
    if (data.golden.state !== "pending" || data.golden.mode !== "detector") return;
    if (!hasNodeIn(data, DETECTOR_NODE)) return;
    if (!Array.isArray(data.openCrates) || data.openCrates.length === 0) return;
    let hasBoxes = false;
    for (const crate of data.openCrates) {
      if (Array.isArray(data.pile) && data.pile[crate] > 0) {
        hasBoxes = true;
        break;
      }
    }
    if (!hasBoxes) return;
    const goldenCore = GW.core.golden;
    if (!goldenCore || typeof goldenCore.ensureDetector !== "function") return;
    try {
      goldenCore.ensureDetector({ data, events: [], mode: "raw", paused: false, ended: false });
    } catch (error) {
      // Marker refinement is best effort; the pending golden stays valid.
    }
  }

  function normalizeAutomationField(rawAutomation) {
    const automation = GW.core.automation;
    if (automation && typeof automation.normalize === "function") {
      try {
        const result = automation.normalize(rawAutomation);
        if (result !== undefined) {
          return result && typeof result === "object" ? result : { jobs: [], reservations: [] };
        }
      } catch (error) {
        // Fall through to the empty canonical shape.
      }
    }
    return { jobs: [], reservations: [] };
  }

  // REBUILD A SAVE INTO THE CANONICAL v6 SHAPE. Accepts v1-v5 payloads and
  // migrates them (docs/16 §8): nodes remapped/refunded, old C3 -> golden
  // (revealed or pending detector), counters from chocolatesRecycled, old tray
  // at the dock/off-table -> home, table/stacks gain auto:false, pry kept.
  function normalizeData(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const version = Math.floor(finiteNumber(raw.version, -1));
    if (version !== SAVE_VERSION && LEGACY_SAVE_VERSIONS.indexOf(version) < 0) return null;
    const legacy = version !== SAVE_VERSION;
    const data = freshData();

    data.started = raw.started === true;
    data.foil = Math.max(0, finiteNumber(raw.foil, 0));
    data.cratesOpened = Math.max(0, Math.floor(nonNegative(raw.cratesOpened, 0)));
    data.challenge = clampInt(raw.challenge, 1, 3, 1);
    data.elapsedMs = Math.max(0, Math.floor(nonNegative(raw.elapsedMs, 0)));
    const sugarMs = nonNegative(raw.sugarRushMsLeft, 0);
    data.sugarRushMsLeft = Math.max(0, Math.min(finiteNumber(T.sugarRushMs, 120000), sugarMs));

    const nodeInfo = normalizeNodes(raw.nodes, version, data);
    data.nodes = nodeInfo.nodes;
    if (nodeInfo.refund > 0) data.foil += nodeInfo.refund;

    if (version === 1) {
      // docs/14: v1 saves get a fresh untouched manual state; economy counters
      // and the tray node survive.
      data.tray = sanitizeTray(raw.tray, trayUnlocked(data), true);
      data.golden = normalizeGoldenField(legacyGoldenRaw(raw, data, version), data, true);
      refineLegacyGolden(data);
      data.automation = normalizeAutomationField(raw.automation);
      return data;
    }

    data.pile = sanitizePile(raw.pile);
    data.openCrates = sanitizeOpenCrates(raw.openCrates, raw.openCrate, data.pile);
    data.table = sanitizeTable(raw.table);

    const capacity = handCapacityOf(data);
    data.hand = sanitizeHand(raw.hand, capacity, { limit: legacy ? 64 : capacity });

    if (legacy) {
      if (version === 5) {
        // v5 already has canonical stacks; preserve their records (and any
        // existing auto/golden markers) and keep the per-crate pry progress.
        sanitizeStacks(raw.stacks, data, null);
        data.pry = sanitizePry(raw.pry, data);
      } else {
        sanitizeStacks([], data, version >= 4 ? raw.tablePiles : null);
        if (version <= 3) migrateOpenTableBox(data, raw);
        migratePadStack(data, sanitizeLegacyTearPad(raw, version), 24680);
        data.pry = {};
      }
      data.tray = sanitizeTray(raw.tray, trayUnlocked(data), true);
      migrateLegacyMeta(data, raw, version);
    } else {
      sanitizeStacks(raw.stacks, data, null);
      data.tray = sanitizeTray(raw.tray, trayUnlocked(data), false);
      data.pry = sanitizePry(raw.pry, data);
      data.manualUnwrapped = Math.max(0, Math.floor(nonNegative(raw.manualUnwrapped, 0)));
      data.chocolatesUnwrapped = Math.max(0, Math.floor(nonNegative(raw.chocolatesUnwrapped, 0)));
      data.chocolatesExported = Math.max(0, Math.floor(nonNegative(raw.chocolatesExported, 0)));
      data.cratesCleared = Math.max(data.cratesOpened, Math.floor(nonNegative(raw.cratesCleared, 0)));
    }
    if (!data.tray && trayUnlocked(data)) data.tray = sanitizeTray(null, true, false);
    sortStacks(data);

    const goldenRaw = legacy
      ? legacyGoldenRaw(raw, data, version)
      : raw.golden && typeof raw.golden === "object"
        ? raw.golden
        : null;
    data.golden = normalizeGoldenField(goldenRaw, data, legacy);
    if (legacy) refineLegacyGolden(data);
    data.automation = normalizeAutomationField(raw.automation);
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
      lastSaveAt: 0,
      demoStartedAt: 0,
      demoElapsedMs: 0,
      goldenAfterMs: mode === "demo" && T.demo ? T.demo.goldenAfterMs || 0 : 0,
      rng: typeof options.rng === "function" ? options.rng : Math.random,
    };
    const automation = GW.core.automation;
    if (automation && typeof automation.reset === "function") {
      try {
        automation.reset(state);
      } catch (error) {
        // Runtime automation state is optional for pure rules consumers.
      }
    }
    return state;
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
    for (const node of T.nodes || []) {
      if (node.id === id) return node;
    }
    return null;
  }

  function getNodes() {
    return T.nodes;
  }

  function minUnlockChallenge(column) {
    let minimum = 3;
    for (const node of T.nodes || []) {
      if (node.column === column && node.unlockChallenge < minimum) minimum = node.unlockChallenge;
    }
    return minimum;
  }

  // --------------------------------------------------------------------- //
  // frozen cross-module hooks (docs/16 §9.1). Missing hooks are safe no-ops  //
  // so state.js stays independently loadable and testable.                 //
  // --------------------------------------------------------------------- //
  function goldenHook(name) {
    const golden = GW.core.golden;
    if (!golden || typeof golden[name] !== "function") return undefined;
    const args = Array.prototype.slice.call(arguments, 1);
    try {
      return golden[name].apply(null, args);
    } catch (error) {
      return undefined;
    }
  }

  function emit(state, event) {
    if (!Array.isArray(state.events)) state.events = [];
    state.events.push(event);
  }

  function markStarted(data) {
    if (data && !data.started) data.started = true;
  }

  function evaluate(state) {
    return typeof GW.core.evaluateChallenges === "function" ? GW.core.evaluateChallenges(state) : [];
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
      if (item && item.kind === "chocolate") result.push({ index: i, wrapped: item.wrapped === true, golden: item.golden === true });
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

  function removeChocolateItems(data) {
    ensureHand(data);
    for (let index = data.hand.length - 1; index >= 0; index -= 1) {
      if (data.hand[index] && data.hand[index].kind === "chocolate") data.hand.splice(index, 1);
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
      auto: stack.auto === true,
      goldenBit: Number.isInteger(stack.goldenBit) ? stack.goldenBit : null,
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

  function stackIndexOfFree(data, x, z) {
    const stacks = stacksOf(data);
    for (let index = 0; index < stacks.length; index += 1) {
      if (stacks[index].slot < 0 && Math.abs(stacks[index].x - x) < 1e-9 && Math.abs(stacks[index].z - z) < 1e-9) {
        return index;
      }
    }
    return -1;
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

  function rectsOverlap(rect, x, z, halfX, halfZ) {
    return rect.minX < x + halfX && rect.maxX > x - halfX && rect.minZ < z + halfZ && rect.maxZ > z - halfZ;
  }

  function overlapsTrayRect(data, x, z, halfX, halfZ) {
    if (!trayUnlocked(data) || !data.tray) return false;
    const padX = halfX + TRAY_AVOID_PAD_X;
    const padZ = halfZ + TRAY_AVOID_PAD_Z;
    return Math.abs(x - data.tray.x) < TRAY_HALF_W + padX && Math.abs(z - data.tray.z) < TRAY_HALF_D + padZ;
  }

  function nearFixedStation(x, z) {
    for (let slot = 0; slot < FIXED_STACK_SLOTS; slot += 1) {
      const box = BOX_SLOTS[slot];
      if (Math.hypot(x - box.x, z - box.z) < FIXED_AVOID_RADIUS) return true;
      if (Math.hypot(x - box.x, z - PILE_Z) < FIXED_AVOID_RADIUS) return true;
    }
    return false;
  }

  // "" = valid; otherwise outOfTable | fixedSlot | trayOverlap | stateOccupied | spot.
  function stackSpotReason(data, x, z, wrapped) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return "spot";
    if (!spotInsideTable(x, z, STACK_INSET)) return "outOfTable";
    if (nearFixedStation(x, z)) return "fixedSlot";
    if (overlapsTrayRect(data, x, z, STACK_FOOT_HALF_X, STACK_FOOT_HALF_Z)) return "trayOverlap";
    for (const record of stacksOf(data)) {
      if (record.wrapped === wrapped) continue;
      if (Math.hypot(record.x - x, record.z - z) <= MERGE_RADIUS) return "stateOccupied";
    }
    return "";
  }

  function traySpotReason(data, x, z) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return "spot";
    if (!trayWholeOnTable(x, z)) return "outOfTable";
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
        if (rectsOverlap(trayRect, center.x, center.z, BOX_FOOT_HALF_X, BOX_FOOT_HALF_Z)) return "boxOverlap";
      }
    }
    for (const record of stacksOf(data)) {
      if (rectsOverlap(trayRect, record.x, record.z, STACK_FOOT_HALF_X, STACK_FOOT_HALF_Z)) return "stackOverlap";
    }
    return "";
  }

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
    const position = clampTrayTablePosition(data.tray.x, data.tray.z);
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
    goldenHook("onCrateOpened", state, i);
    return { ok: true, index: i, crate: i, boxesLeft: data.pile[i], openCrates: list.slice() };
  }

  // Deprecated force-open helper (immediate open, no pry progress). Gameplay
  // uses pryCrate; kept for QA helpers.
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

  function boxesRemainingInWorld(stateOrData) {
    const data = asData(stateOrData);
    if (!data) return 0;
    let total = 0;
    if (Array.isArray(data.pile)) {
      for (const boxes of data.pile) total += Math.max(0, Math.floor(finiteNumber(boxes, 0)));
    }
    if (Array.isArray(data.hand)) {
      for (const item of data.hand) if (item && item.kind === "box") total += 1;
    }
    if (Array.isArray(data.table)) {
      for (const box of data.table) if (box) total += 1;
    }
    return total;
  }

  // Takes ONE chocolate box out of an open crate into the shared hand.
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
    const isLastBox = boxesRemainingInWorld(state) === 1;
    data.pile[i] -= 1;
    const boxRecord = { kind: "box", chocolates: CHOCOLATES_PER_BOX, auto: false, golden: false };
    data.hand.push(boxRecord);
    markStarted(data);
    goldenHook("onTakeBox", state, i, data.pile[i], boxRecord, isLastBox);
    let crateEmptied = false;
    if (data.pile[i] === 0) {
      crateEmptied = true;
      data.cratesOpened += 1;
      data.cratesCleared += 1;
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
      box: boxRecord,
      index: i,
      crate: i,
      remaining: data.pile[i],
      crateEmptied,
      golden: boxRecord.golden === true,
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

  // v0.7.7 (docs/20 §2.1): the heap unwrap writes BARE free stacks at the
  // ORIGINAL table-box slot point. A box must never be placed on top of one;
  // a free stack whose footprint overlaps the slot occupies it for placement.
  function bareStackAtBoxSlot(data, slot) {
    const box = BOX_SLOTS[slot];
    if (!box) return false;
    const stacks = stacksOf(data);
    for (let index = 0; index < stacks.length; index += 1) {
      const record = stacks[index];
      if (!record || Number(record.slot) >= 0) continue;
      const dx = Math.abs(finiteNumber(record.x, 1e9) - box.x);
      const dz = Math.abs(finiteNumber(record.z, 1e9) - box.z);
      if (dx <= BOX_FOOT_HALF_X + STACK_FOOT_HALF_X && dz <= BOX_FOOT_HALF_Z + STACK_FOOT_HALF_Z) return true;
    }
    return false;
  }

  function freeSlot(stateOrData) {
    const data = asData(stateOrData);
    if (!data) return null;
    ensureTable(data);
    ensureStacks(data);
    for (let slot = 0; slot < TABLE_SLOTS; slot += 1) {
      if (data.table[slot]) continue;
      if (fixedStackAtSlot(data, slot)) continue;
      if (bareStackAtBoxSlot(data, slot)) continue;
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
    if (data.table[target] || fixedStackAtSlot(data, target) || bareStackAtBoxSlot(data, target)) {
      return failure("occupied", { slot: target });
    }
    if (trayOverlapsFootprint(data, BOX_SLOTS[target].x, BOX_SLOTS[target].z, BOX_FOOT_HALF_X, BOX_FOOT_HALF_Z)) {
      return failure("trayOverlap", { slot: target });
    }
    const found = boxItems[boxItems.length - 1];
    removeHandAt(data, [found.index]);
    const tableBox = {
      chocolates: clampInt(found.item.chocolates, 1, CHOCOLATES_PER_BOX, CHOCOLATES_PER_BOX),
      open: false,
      auto: found.item.auto === true,
      golden: found.item.golden === true,
    };
    data.table[target] = tableBox;
    markStarted(data);
    goldenHook("onPlaceBox", state, target, tableBox);
    emit(state, { type: "boxPlaced", slot: target, chocolates: tableBox.chocolates, auto: tableBox.auto, golden: tableBox.golden });
    return { ok: true, slot: target, box: tableBox, golden: tableBox.golden, hand: data.hand.length };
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
    if (
      trayOverlapsFootprint(data, BOX_SLOTS[target].x, BOX_SLOTS[target].z, BOX_FOOT_HALF_X, BOX_FOOT_HALF_Z) ||
      trayOverlapsFootprint(data, BOX_SLOTS[target].x, PILE_Z, STACK_FOOT_HALF_X, STACK_FOOT_HALF_Z)
    ) {
      return failure("trayOverlap", { slot: target });
    }
    const count = clampInt(box.chocolates, 0, HEAP_BITS, 0);
    data.table[target] = null;
    if (count <= 0) return failure("empty", { slot: target });
    const seed = nextSeed(state);
    const fixed = stackFixedPosition(target);
    const stack = {
      slot: target,
      x: fixed.x,
      z: fixed.z,
      seed,
      remaining: fullBitsText(count),
      wrapped: true,
      auto: box.auto === true,
    };
    data.stacks.push(stack);
    sortStacks(data);
    const stackId = stackIndexForSlot(data, target);
    markStarted(data);
    goldenHook("onPourBox", state, target, stack, count);
    emit(state, { type: "boxPoured", slot: target, count, seed, auto: stack.auto });
    return {
      ok: true,
      slot: target,
      count,
      seed,
      stackId,
      auto: stack.auto,
      golden: Number.isInteger(stack.goldenBit),
    };
  }

  // Right-click a closed table box: take it back into the hand (docs/16 §3).
  function takeTableBox(stateOrData, slot) {
    const state = asState(stateOrData);
    const data = state.data;
    if (!data) return failure("noState");
    if (state.ended) return failure("ended");
    const target = slotIndexOf(slot);
    if (target < 0) return failure("slot");
    ensureTable(data);
    const box = data.table[target];
    if (!box) return failure("empty", { slot: target });
    const capacity = handCapacityOf(data);
    ensureHand(data);
    if (data.hand.length >= capacity) return failure("handFull", { hand: data.hand.length, capacity });
    // Preserve the frozen container markers when copying the record.
    const handItem = {
      kind: "box",
      chocolates: clampInt(box.chocolates, 0, CHOCOLATES_PER_BOX, CHOCOLATES_PER_BOX),
      auto: box.auto === true,
      golden: box.golden === true,
    };
    data.table[target] = null;
    data.hand.push(handItem);
    markStarted(data);
    goldenHook("onTakeTableBox", state, target, handItem);
    emit(state, {
      type: "tableBoxTaken",
      slot: target,
      chocolates: handItem.chocolates,
      golden: handItem.golden,
      hand: data.hand.length,
    });
    return {
      ok: true,
      slot: target,
      box: handItem,
      golden: handItem.golden,
      hand: data.hand.length,
      handCount: data.hand.length,
      handCapacity: capacity,
    };
  }

  // --------------------------------------------------------------------- //
  // magic automation primitives (docs/16 §6/§9.1). automation.js calls     //
  // these one piece at a time; each call is an atomic committed step.      //
  // --------------------------------------------------------------------- //
  function autoTakeBoxToTable(stateOrData, crateIndex, slotArg) {
    const state = asState(stateOrData);
    const data = state.data;
    if (!data || !Array.isArray(data.pile)) return failure("noState");
    if (state.ended) return failure("ended");
    const i = pileIndexOf(crateIndex);
    if (i < 0) return failure("noCrate");
    if (!(data.pile[i] > 0)) return failure("empty", { crate: i });
    ensureTable(data);
    ensureStacks(data);
    const list = ensureOpenCrates(data);
    let opened = false;
    if (list.indexOf(i) < 0) {
      if (!isExposed(data, i)) return failure("notExposed", { crate: i });
      list.push(i);
      opened = true;
      // Frozen golden hook: detector pending assignment needs every crate open,
      // including the ones the magic line opens (docs/16 §7/§9.1).
      goldenHook("onCrateOpened", state, i);
    }
    let target;
    if (slotArg === undefined || slotArg === null) {
      target = -1;
      for (let slot = 0; slot < TABLE_SLOTS; slot += 1) {
        if (data.table[slot]) continue;
        if (fixedStackAtSlot(data, slot)) continue;
        if (bareStackAtBoxSlot(data, slot)) continue;
        if (trayOverlapsFootprint(data, BOX_SLOTS[slot].x, BOX_SLOTS[slot].z, BOX_FOOT_HALF_X, BOX_FOOT_HALF_Z)) continue;
        target = slot;
        break;
      }
      if (target < 0) return failure("tableFull");
    } else {
      target = slotIndexOf(slotArg);
      if (target < 0) return failure("noSlot", { slot: slotArg });
      if (data.table[target] || fixedStackAtSlot(data, target) || bareStackAtBoxSlot(data, target)) {
        return failure("occupied", { slot: target });
      }
      if (trayOverlapsFootprint(data, BOX_SLOTS[target].x, BOX_SLOTS[target].z, BOX_FOOT_HALF_X, BOX_FOOT_HALF_Z)) {
        return failure("occupied", { slot: target });
      }
    }
    const isLastBox = boxesRemainingInWorld(state) === 1;
    data.pile[i] -= 1;
    const boxRecord = { chocolates: CHOCOLATES_PER_BOX, open: false, auto: true, golden: false };
    data.table[target] = boxRecord;
    let crateCleared = false;
    if (data.pile[i] === 0) {
      crateCleared = true;
      data.cratesCleared += 1;
      clearPry(data, i);
      const position = list.indexOf(i);
      if (position >= 0) list.splice(position, 1);
    }
    markStarted(data);
    if (opened) emit(state, { type: "crateOpened", crate: i, openCrates: list.slice(), auto: true });
    goldenHook("onTakeBox", state, i, data.pile[i], boxRecord, isLastBox);
    if (crateCleared) emit(state, { type: "crateEmptied", crate: i, openCrates: list.slice(), auto: true });
    return {
      ok: true,
      slot: target,
      crate: i,
      chocolates: boxRecord.chocolates,
      boxesLeft: data.pile[i],
      opened,
      crateCleared,
      golden: boxRecord.golden === true,
    };
  }

  // Where should an auto-unwrapped bare piece go? docs/16 §6.1 / Lead freeze:
  // existing bare free stack within 0.4 m -> new bare free stack at the pour
  // point if a free stack slot exists -> tray -> outputFull.
  function findBareOutputTarget(data, slot) {
    const x = BOX_SLOTS[slot].x;
    const z = PILE_Z;
    const stacks = stacksOf(data);
    let best = -1;
    let bestDistance = Infinity;
    for (let index = 0; index < stacks.length; index += 1) {
      const record = stacks[index];
      if (record.slot >= 0) continue;
      if (record.wrapped === true) continue;
      if (popcountBits(record.remaining) >= STACK_CAPACITY) continue;
      const distance = Math.hypot(record.x - x, record.z - z);
      if (distance <= MERGE_RADIUS + 1e-9 && distance < bestDistance) {
        best = index;
        bestDistance = distance;
      }
    }
    if (best >= 0) return { kind: "stack", stackId: best, existing: true };
    if (freeStackCount(data) < MAX_FREE_STACKS) {
      let blocked = !spotInsideTable(x, z, STACK_INSET);
      if (!blocked && trayOverlapsFootprint(data, x, z, STACK_FOOT_HALF_X, STACK_FOOT_HALF_Z)) blocked = true;
      if (!blocked) {
        for (const record of stacks) {
          if (Math.hypot(record.x - x, record.z - z) <= MERGE_RADIUS) {
            blocked = true;
            break;
          }
        }
      }
      if (!blocked) return { kind: "stack", existing: false, x, z };
    }
    if (trayUnlocked(data)) {
      ensureTrayForData(data);
      if (trayCountOf(data) < TRAY_CAPACITY) return { kind: "tray" };
    }
    return null;
  }

  // --------------------------------------------------------------------- //
  // v0.7.7 heap unwrap helpers (docs/20 §2.1/§2.3)                        //
  // --------------------------------------------------------------------- //
  // Output position: a fixed poured heap (slot 0..4) feeds a bare stack at the
  // ORIGINAL table-box slot position; a free heap feeds its own position.
  function stackOutputSpot(record) {
    const slot = Math.floor(finiteNumber(record && record.slot, -1));
    if (slot >= 0 && slot < TABLE_SLOTS) return { x: BOX_SLOTS[slot].x, z: BOX_SLOTS[slot].z, slot };
    return {
      x: finiteNumber(record && record.x, TRAY_HOME.x),
      z: finiteNumber(record && record.z, TRAY_HOME.z),
      slot: -1,
    };
  }

  // World point of the heap top for the rig carrier (pile.js geometry: 3x2
  // pieces per layer, one wrapped-chocolate height + 2 mm per layer above the
  // table top, +0.03 pad as frozen in docs/20 §2.3).
  const HEAP_PER_LAYER = Math.max(1, Math.floor(finiteNumber(HEAP_LAYERS[0], 6)));
  const HEAP_PIECE_H = (() => {
    const cfg = T.wrappedChocolate || {};
    return Math.max(0.001, finiteNumber(cfg.h, 0.034));
  })();
  const HEAP_STEP_Y = HEAP_PIECE_H + 0.002;
  const HEAP_TOP_PAD = 0.03;

  function heapTopPosition(record) {
    const count = Math.max(1, popcountBits(record && record.remaining));
    const layers = Math.max(1, Math.ceil(count / HEAP_PER_LAYER));
    return {
      x: finiteNumber(record && record.x, TRAY_HOME.x),
      y: TABLE_TOP_Y + layers * HEAP_STEP_Y + HEAP_TOP_PAD,
      z: finiteNumber(record && record.z, TRAY_HOME.z),
    };
  }

  // docs/20 §2.1 output priority: merge a bare free stack within MERGE_RADIUS ->
  // new bare free stack at the output spot (free-stack count, table rect, tray
  // and box-slot occupancy allowing) -> tray (unlocked + space) -> null.
  function findStackOutputTarget(data, spot, fixedSlot) {
    const x = spot.x;
    const z = spot.z;
    const stacks = stacksOf(data);
    let best = -1;
    let bestDistance = Infinity;
    for (let index = 0; index < stacks.length; index += 1) {
      const record = stacks[index];
      if (record.slot >= 0) continue;
      if (record.wrapped === true) continue;
      if (popcountBits(record.remaining) >= STACK_CAPACITY) continue;
      const distance = Math.hypot(record.x - x, record.z - z);
      if (distance <= MERGE_RADIUS + 1e-9 && distance < bestDistance) {
        best = index;
        bestDistance = distance;
      }
    }
    if (best >= 0) return { kind: "stack", stackId: best, existing: true };
    // The poured box left its slot, but a player may have parked a closed box
    // back there while the heap unwraps; keep that point clear in that case.
    const slotOccupied = fixedSlot >= 0 && Array.isArray(data.table) && !!data.table[fixedSlot];
    if (!slotOccupied && freeStackCount(data) < MAX_FREE_STACKS) {
      let blocked = !spotInsideTable(x, z, STACK_INSET);
      if (!blocked && trayOverlapsFootprint(data, x, z, STACK_FOOT_HALF_X, STACK_FOOT_HALF_Z)) blocked = true;
      if (!blocked) {
        for (const record of stacks) {
          if (Math.hypot(record.x - x, record.z - z) <= MERGE_RADIUS) {
            blocked = true;
            break;
          }
        }
      }
      if (!blocked) return { kind: "stack", existing: false, x, z };
    }
    if (trayUnlocked(data)) {
      ensureTrayForData(data);
      if (trayCountOf(data) < TRAY_CAPACITY) return { kind: "tray" };
    }
    return null;
  }

  // v0.7.7 (docs/20 §2.1): unwrap ONE piece from a real wrapped heap (the
  // automatic line poured a normal table box first). Wrapped-only; a goldenBit
  // heap is refused because only the player's own manual unwrap may reveal the
  // golden wrapper. Success commits the same transaction as the old box-based
  // autoUnwrapPiece: +1 FOIL, +1 chocolatesUnwrapped, no manual counter change,
  // totalChocolates conserved; a missing output target fails with ZERO mutation.
  function autoUnwrapStackPiece(stateOrData, stackId) {
    const state = asState(stateOrData);
    const data = state.data;
    if (!data) return failure("noState");
    if (state.ended) return failure("ended");
    ensureStacks(data);
    const found = stackAt(data, stackId);
    if (!found) return failure("stack", { stackId });
    const record = found.stack;
    if (record.wrapped !== true) return failure("notWrapped", { stackId: found.stackId });
    const count = popcountBits(record.remaining);
    if (count <= 0) return failure("empty", { stackId: found.stackId });
    if (Number.isInteger(record.goldenBit)) return failure("golden", { stackId: found.stackId });
    const spot = stackOutputSpot(record);
    const destination = findStackOutputTarget(data, spot, spot.slot);
    if (!destination) return failure("outputFull", { slot: spot.slot, stackId: found.stackId });
    // Snapshot the heap top BEFORE the mutation: the event source for the rig.
    const from = heapTopPosition(record);
    let output;
    if (destination.kind === "tray") {
      ensureTrayForData(data);
      data.tray.chocolates = trayCountOf(data) + 1;
      output = { kind: "tray" };
    } else if (destination.existing) {
      const target = stacksOf(data)[destination.stackId];
      const filled = freeBits(target.remaining, 1);
      if (!filled) return failure("outputFull", { slot: spot.slot, stackId: found.stackId });
      target.remaining = filled.remaining;
      output = { kind: "stack", stackId: destination.stackId };
    } else {
      data.stacks.push({
        slot: -1,
        x: destination.x,
        z: destination.z,
        seed: nextSeed(state),
        remaining: fullBitsText(1),
        wrapped: false,
        auto: true,
      });
      sortStacks(data);
      output = { kind: "stack", stackId: stackIndexOfFree(data, destination.x, destination.z) };
    }
    const bits = topBits(record.remaining, 1);
    record.remaining = writeHeapBit(record.remaining, bits[0], false);
    const remaining = count - 1;
    const emptied = remaining <= 0;
    if (emptied) {
      data.stacks.splice(found.stackId, 1);
      // Keep the reported output address stable across the splice.
      if (typeof output.stackId === "number" && output.stackId > found.stackId) output.stackId -= 1;
    }
    data.foil += 1;
    data.chocolatesUnwrapped += 1;
    markStarted(data);
    // docs/20 §2.1: NO onUnwrapHeld hook here — the golden wrapper is only ever
    // revealed by the player's own manual unwrap.
    emit(state, {
      type: "autoUnwrapPiece",
      slot: spot.slot,
      stackId: found.stackId,
      from,
      remaining,
      output,
      foil: 1,
      completed: emptied,
    });
    const completedChallenges = evaluate(state);
    return {
      ok: true,
      stackId: found.stackId,
      slot: spot.slot,
      remaining,
      output,
      foil: 1,
      emptied,
      totalFoil: data.foil,
      completedChallenges,
    };
  }

  function autoUnwrapPiece(stateOrData, slot) {
    const state = asState(stateOrData);
    const data = state.data;
    if (!data) return failure("noState");
    if (state.ended) return failure("ended");
    const target = slotIndexOf(slot);
    if (target < 0) return failure("slot");
    ensureTable(data);
    ensureStacks(data);
    const box = data.table[target];
    if (!box || !(box.chocolates > 0)) return failure("empty", { slot: target });
    // Golden protection: golden.js owns the marker; automation must pause.
    if (box.golden === true) return failure("golden", { slot: target });
    const destination = findBareOutputTarget(data, target);
    if (!destination) return failure("outputFull", { slot: target });
    let output;
    if (destination.kind === "tray") {
      ensureTrayForData(data);
      data.tray.chocolates = trayCountOf(data) + 1;
      output = { kind: "tray" };
    } else if (destination.existing) {
      const record = stacksOf(data)[destination.stackId];
      const filled = freeBits(record.remaining, 1);
      if (!filled) return failure("outputFull", { slot: target });
      record.remaining = filled.remaining;
      output = { kind: "stack", stackId: destination.stackId };
    } else {
      data.stacks.push({
        slot: -1,
        x: destination.x,
        z: destination.z,
        seed: nextSeed(state),
        remaining: fullBitsText(1),
        wrapped: false,
        auto: true,
      });
      sortStacks(data);
      output = { kind: "stack", stackId: stackIndexOfFree(data, destination.x, destination.z) };
    }
    box.chocolates -= 1;
    const remaining = box.chocolates;
    const completed = remaining <= 0;
    if (completed) data.table[target] = null;
    data.foil += 1;
    data.chocolatesUnwrapped += 1;
    markStarted(data);
    emit(state, { type: "autoUnwrapPiece", slot: target, remaining, output, foil: 1, completed });
    const completedChallenges = evaluate(state);
    return {
      ok: true,
      slot: target,
      remaining,
      output,
      foil: 1,
      totalFoil: data.foil,
      completed,
      completedChallenges,
    };
  }

  function autoExportPiece(stateOrData, source) {
    const state = asState(stateOrData);
    const data = state.data;
    if (!data) return failure("noState");
    if (state.ended) return failure("ended");
    const kind = typeof source === "string" ? source : source && typeof source.kind === "string" ? source.kind : "";
    let exportedFrom;
    let remaining = 0;
    if (kind === "tray") {
      if (!trayUnlocked(data)) return failure("locked");
      ensureTrayForData(data);
      const count = trayCountOf(data);
      if (count <= 0) return failure("empty", { source: "tray" });
      data.tray.chocolates = count - 1;
      remaining = data.tray.chocolates;
      exportedFrom = { kind: "tray" };
    } else if (kind === "stack") {
      const stackId = Math.floor(Number(source && source.stackId));
      const found = stackAt(data, stackId);
      if (!found) return failure("source", { stackId: source && source.stackId });
      const record = found.stack;
      if (record.wrapped === true) return failure("wrapped", { stackId: found.stackId });
      if (Number.isInteger(record.goldenBit)) return failure("golden", { stackId: found.stackId });
      const bits = topBits(record.remaining, 1);
      if (!bits.length) return failure("empty", { stackId: found.stackId });
      record.remaining = writeHeapBit(record.remaining, bits[0], false);
      remaining = popcountBits(record.remaining);
      const stableId = found.stackId;
      if (remaining <= 0) data.stacks.splice(stableId, 1);
      exportedFrom = { kind: "stack", stackId: stableId, bit: bits[0] };
    } else {
      return failure("source");
    }
    data.foil += 1;
    data.chocolatesExported += 1;
    markStarted(data);
    emit(state, { type: "autoExportPiece", source: exportedFrom, foil: 1, remaining });
    const completed = evaluate(state);
    return {
      ok: true,
      source: exportedFrom,
      foil: 1,
      totalFoil: data.foil,
      remaining,
      emptied: remaining <= 0,
      completed,
    };
  }

  // One-shot tray export (drag the tray onto the short belt / window, docs/16 §3).
  function exportTray(stateOrData) {
    const state = asState(stateOrData);
    const data = state.data;
    if (!data) return failure("noState");
    if (state.ended) return failure("ended");
    if (!trayUnlocked(data)) return failure("locked");
    ensureTrayForData(data);
    const count = trayCountOf(data);
    if (count <= 0) return failure("trayEmpty", { tray: 0 });
    data.tray.chocolates = 0;
    data.foil += count;
    data.chocolatesExported += count;
    markStarted(data);
    const completed = evaluate(state);
    emit(state, { type: "trayPour", count, foil: data.foil, completed });
    return {
      ok: true,
      count,
      foil: data.foil,
      exported: count,
      tray: 0,
      trayCount: 0,
      completed,
    };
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
    markStarted(data);
    // Frozen hook order: hand items are already appended and the stack record is
    // still addressable here, so golden.js can map the goldenBit to the new hand
    // item before an emptied stack is spliced out of the list.
    goldenHook("onPick", state, found.stackId, picked);
    if (nowCount <= 0) {
      emptied = true;
      data.stacks.splice(found.stackId, 1);
    }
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
    const count = trayCountOf(data);
    if (count <= 0) return failure("trayEmpty", { tray: 0 });
    const capacity = handCapacityOf(data);
    ensureHand(data);
    const free = capacity - data.hand.length;
    if (free <= 0) return failure("handFull", { hand: data.hand.length, capacity });
    const heldState = handChocolateState(data);
    if (heldState === "mixed") return failure("state", { handState: "mixed" });
    if (heldState && heldState !== "bare") return failure("state", { handState: heldState, stackState: "bare" });
    const want = Math.min(free, count);
    tray.chocolates = count - want;
    for (let i = 0; i < want; i += 1) data.hand.push({ kind: "chocolate", wrapped: false });
    markStarted(data);
    emit(state, { type: "trayPicked", count: want, tray: tray.chocolates, hand: data.hand.length });
    return {
      ok: true,
      count: want,
      picked: want,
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
    // Capture the moved items before any splice so golden.js can see which
    // hand chocolate carried the golden marker (documented 4th hook arg).
    const heldItems = indices.map((index) => data.hand[index]);

    if (parsed.type === "tray") {
      if (!trayUnlocked(data)) return failure("locked");
      if (wrapped) return failure("wrapped", { state: "wrapped" });
      const tray = ensureTrayForData(data);
      const free = TRAY_CAPACITY - trayCountOf(data);
      if (count > free) return failure("trayFull", { tray: trayCountOf(data), trayCapacity: TRAY_CAPACITY });
      tray.chocolates = trayCountOf(data) + count;
      removeHandAt(data, indices);
      markStarted(data);
      goldenHook("onPlaceChocolates", state, parsed, tray, []);
      const completed = evaluate(state);
      emit(state, {
        type: "chocolatesPlaced",
        target: "tray",
        count,
        wrapped: false,
        tray: trayCountOf(data),
        foil: data.foil,
        completed,
        hand: data.hand.length,
      });
      return {
        ok: true,
        target: "tray",
        count,
        placed: count,
        wrapped: false,
        tray: trayCountOf(data),
        trayCount: trayCountOf(data),
        foil: data.foil,
        completed,
        hand: data.hand.length,
      };
    }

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
      goldenHook("onPlaceChocolates", state, parsed, record, heldItems);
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
    const record = { slot: -1, x, z, seed, remaining: filled.remaining, wrapped, auto: false };
    data.stacks.push(record);
    sortStacks(data);
    removeHandAt(data, indices);
    markStarted(data);
    const stackId = stackIndexOfFree(data, x, z);
    goldenHook("onPlaceChocolates", state, parsed, record);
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

  // v0.7.6 (docs/19 §5.2): bare chocolates already in hand fly into the tray
  // automatically when it is unlocked and has room. This is a pure transfer:
  // no FOIL gain, no manualUnwrapped/chocolatesUnwrapped/chocolatesExported
  // change and totalChocolates is conserved. A bare golden wrapper is refused
  // (golden.js owns its reveal); wrapped pieces are not bare and stay in hand.
  // A mixed hand moves every bare piece and keeps anything else.
  function autoDepositHeldBare(stateOrData) {
    const state = asState(stateOrData);
    const data = state.data;
    if (!data) return failure("noState");
    if (state.ended) return failure("ended");
    if (!trayUnlocked(data)) return failure("locked");
    ensureHand(data);
    const bare = handChocolateItems(data).filter((entry) => entry.wrapped === false);
    if (bare.length <= 0) return failure("handEmpty");
    const bareItems = bare.map((entry) => data.hand[entry.index]);
    if (bareItems.some((item) => item && item.golden === true)) return failure("golden");
    const tray = ensureTrayForData(data);
    const trayCount = trayCountOf(data);
    const free = TRAY_CAPACITY - trayCount;
    if (bare.length > free) {
      return failure("trayFull", { tray: trayCount, trayCapacity: TRAY_CAPACITY, count: bare.length });
    }
    tray.chocolates = trayCount + bare.length;
    removeHandAt(data, bare.map((entry) => entry.index));
    markStarted(data);
    goldenHook("onPlaceChocolates", state, { type: "tray" }, tray, bareItems);
    emit(state, {
      type: "chocolatesPlaced",
      target: "tray",
      auto: true,
      count: bare.length,
      tray: trayCountOf(data),
      hand: data.hand.length,
    });
    return {
      ok: true,
      moved: bare.length,
      tray: trayCountOf(data),
      hand: data.hand.length,
      trayCount: trayCountOf(data),
      handCount: data.hand.length,
      trayCapacity: TRAY_CAPACITY,
    };
  }

  // --------------------------------------------------------------------- //
  // manual unwrap (2 FOIL economy, docs/16 §4)                            //
  // --------------------------------------------------------------------- //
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
    const heldItems = held.map((entry) => data.hand[entry.index]);
    const count = held.length;
    const goldenItems = heldItems.filter((item) => item && item.golden === true).length;
    const normalCount = count - goldenItems;
    const perPiece = hasNodeIn(data, DOUBLE_NODE) ? 2 : 1;
    const foilGain = count * perPiece;
    const unlocked = trayUnlocked(data);
    let target = unlocked ? "tray" : "hand";
    if (unlocked) {
      ensureTrayForData(data);
      const free = TRAY_CAPACITY - trayCountOf(data);
      if (normalCount > free) return failure("trayFull", { tray: trayCountOf(data), trayCapacity: TRAY_CAPACITY, count });
      data.tray.chocolates = trayCountOf(data) + normalCount;
    }
    removeChocolateItems(data);
    if (!unlocked) {
      for (let i = 0; i < normalCount; i += 1) data.hand.push({ kind: "chocolate", wrapped: false });
    }
    data.foil += foilGain;
    data.manualUnwrapped += count;
    data.chocolatesUnwrapped += count;
    markStarted(data);
    // Frozen hook order: after removal and after the normal pieces are placed;
    // golden.js reveals the golden item itself and never touches the hand.
    goldenHook("onUnwrapHeld", state, heldItems);
    const golden = goldenItems > 0;
    const completed = evaluate(state);
    const placed = unlocked && normalCount > 0;
    emit(state, {
      type: "unwrap",
      source: "held",
      count,
      target,
      tray: trayCountOf(data),
      placed,
      foil: data.foil,
      foilGain,
      golden,
      completed,
    });
    return {
      ok: true,
      count,
      unwrapped: count,
      normalCount,
      goldenCount: goldenItems,
      wrapped: false,
      target,
      placed,
      tray: trayCountOf(data),
      trayCount: trayCountOf(data),
      foil: data.foil,
      foilGain,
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
    tray.x = nx;
    tray.z = nz;
    markStarted(data);
    emit(state, { type: "trayMoved", x: tray.x, z: tray.z });
    return { ok: true, x: tray.x, z: tray.z, tray: trayCountOf(data) };
  }

  // Right-click the short belt / window with bare chocolates in hand: +1 FOIL
  // each, chocolatesExported += n (docs/16 §3/§4). No dock state any more.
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
    data.foil += count;
    data.chocolatesExported += count;
    markStarted(data);
    const completed = evaluate(state);
    emit(state, {
      type: "export",
      count,
      foil: data.foil,
      source: "hand",
      completed,
      tray: trayCountOf(data),
    });
    return {
      ok: true,
      count,
      foil: data.foil,
      exported: count,
      completed,
      tray: trayCountOf(data),
      trayCount: trayCountOf(data),
      hand: data.hand.length,
      handCount: data.hand.length,
    };
  }

  // Manual eat (docs/16 §4): with t2-free-taste it always works for +0.5 FOIL
  // and refreshes Sugar Rush to 120 s; without it the v0.7.3 sugar rule holds.
  function eatChocolate(stateOrData, source) {
    const state = asState(stateOrData);
    const data = state.data;
    if (!data) return failure("noState");
    if (state.ended) return failure("ended");
    const freeTaste = hasNodeIn(data, FREE_TASTE_NODE);
    if (!freeTaste && data.sugarRushMsLeft > 0) return failure("sugarActive", { sugarRushMsLeft: data.sugarRushMsLeft });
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
    const refreshed = data.sugarRushMsLeft > 0;
    data.sugarRushMsLeft = finiteNumber(T.sugarRushMs, 120000);
    const foilGain = freeTaste ? 0.5 : 0;
    if (foilGain > 0) data.foil += foilGain;
    markStarted(data);
    emit(state, {
      type: "sugarStart",
      durationMs: data.sugarRushMsLeft,
      refreshed,
      freeTaste,
      foil: foilGain,
    });
    if (freeTaste) emit(state, { type: "freeTaste", foil: foilGain });
    return {
      ok: true,
      source: eatenFrom,
      durationMs: data.sugarRushMsLeft,
      sugarRushMsLeft: data.sugarRushMsLeft,
      refreshed,
      freeTaste,
      foil: foilGain,
      tray: trayCountOf(data),
      trayCount: trayCountOf(data),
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
    const openCratesList = Array.isArray(data.openCrates) ? data.openCrates.slice() : [];
    const traysUnlocked = trayUnlocked(data);
    const trayCount = trayCountOf(data);
    const trayPosition = trayPositionOf(data);
    let canPry = false;
    for (let i = 0; i < piles.length; i += 1) {
      if (piles[i] > 0 && !isCrateOpen(data, i) && isExposed(data, i)) {
        canPry = true;
        break;
      }
    }
    const golden = data.golden && typeof data.golden === "object" ? data.golden : null;
    const autoNodesOwned = AUTO_NODES.filter((id) => has(id));
    return {
      has,
      hasNode: has,
      sugarActive,
      isInspecting: data.challenge === 3 && !(state && state.ended),
      challenge: data.challenge,
      t1Unlocked: data.challenge >= minUnlockChallenge("tools"),
      t2Unlocked: data.challenge >= minUnlockChallenge("machines"),
      t3Unlocked: data.challenge >= minUnlockChallenge("detectors"),
      actionTimeMult: sugarActive ? 1 / finiteNumber(T.sugarActionMult, 1.6) : 1,
      nodeCount: Array.isArray(data.nodes) ? data.nodes.length : 0,
      automationCount: autoNodesOwned.length,
      autoNodesOwned,
      manualUnwrapped: Math.max(0, finiteNumber(data.manualUnwrapped, 0)),
      chocolatesUnwrapped: Math.max(0, finiteNumber(data.chocolatesUnwrapped, 0)),
      chocolatesExported: Math.max(0, finiteNumber(data.chocolatesExported, 0)),
      cratesCleared: Math.max(0, finiteNumber(data.cratesCleared, 0)),
      cratesOpened: Math.max(0, finiteNumber(data.cratesOpened, 0)),
      goldenState: golden ? golden.state : null,
      goldenMode: golden ? golden.mode : null,
      goldenRevealed: !!golden && golden.state === "revealed",
      detectorOwned: has(DETECTOR_NODE),
      doubleWrapper: has(DOUBLE_NODE),
      freeTaste: has(FREE_TASTE_NODE),
      automation: data.automation && typeof data.automation === "object"
        ? data.automation
        : { jobs: [], reservations: [] },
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
      stackCount: stacks.length,
      stackChocolates: stackChocolatesTotal(data),
      freeStackCount: freeStackCount(data),
      maxFreeStacks: MAX_FREE_STACKS,
      tableCount,
      canPry,
      crowbar: has(CROWBAR_NODE),
      pryNeeded: pryNeededOf(data),
      openCrates: openCratesList,
      openCrateCount: openCratesList.length,
      pileRemainingBoxes,
      pileRemainingChocolates: pileRemainingBoxes * CHOCOLATES_PER_BOX,
      pileRemainingCrates,
      boxesRemaining: boxesRemainingInWorld(data),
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
    // A revealed golden wrapper is one owned chocolate until it is claimed;
    // a hidden one is already counted inside its container marker.
    if (data.golden && typeof data.golden === "object" && data.golden.state === "revealed") total += 1;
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
  GW.core.AUTO_NODES = AUTO_NODES.slice();
  GW.core.TRAY_NODE = TRAY_NODE;
  GW.core.CROWBAR_NODE = CROWBAR_NODE;
  GW.core.DETECTOR_NODE = DETECTOR_NODE;
  GW.core.DOUBLE_NODE = DOUBLE_NODE;
  GW.core.FREE_TASTE_NODE = FREE_TASTE_NODE;
  GW.core.PRY_NEEDED_BARE = PRY_NEEDED_BARE;
  GW.core.PRY_NEEDED_CROWBAR = PRY_NEEDED_CROWBAR;

  // v0.7.4 rules API (docs/16 §9.1)
  GW.core.takeTableBox = takeTableBox;
  GW.core.autoTakeBoxToTable = autoTakeBoxToTable;
  GW.core.autoUnwrapPiece = autoUnwrapPiece;
  GW.core.autoUnwrapStackPiece = autoUnwrapStackPiece;
  GW.core.autoExportPiece = autoExportPiece;
  GW.core.exportTray = exportTray;
  GW.core.boxesRemainingInWorld = boxesRemainingInWorld;
  GW.core.pryCrate = pryCrate;
  GW.core.pryStatus = pryStatus;
  GW.core.pickChocolate = pickChocolate;
  GW.core.pickTrayChocolate = pickTrayChocolate;
  GW.core.placeChocolates = placeChocolates;
  GW.core.autoDepositHeldBare = autoDepositHeldBare;
  GW.core.unwrapHeld = unwrapHeld;
  GW.core.setTrayPosition = setTrayPosition;
  GW.core.depositHeldChocolates = depositHeldChocolates;
  GW.core.eatChocolate = eatChocolate;
  GW.core.takeBox = takeBox;
  GW.core.placeBox = placeBox;
  GW.core.pourBox = pourBox;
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
  GW.core.tableRect = tableRect;
  GW.core.conveyorBelt = conveyorBelt;
  GW.core.conveyorPour = conveyorPour;
  GW.core.workTriangle = workTriangle;
  GW.core.detectorSpot = detectorSpot;
  GW.core.goldenSpot = goldenSpot;

  // namespaced helpers (kept for world/QA callers)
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
  };

  // legacy GW.core.pile namespace kept for world/QA callers.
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
    takeTableBox,
    autoTakeBoxToTable,
    autoUnwrapPiece,
    autoUnwrapStackPiece,
    autoExportPiece,
    exportTray,
    boxesRemainingInWorld,
    totalChocolates,
    pickChocolate,
    pickTrayChocolate,
    placeChocolates,
    autoDepositHeldBare,
    unwrapHeld,
    setTrayPosition,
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
    tableRect,
    conveyorBelt,
    conveyorPour,
    workTriangle,
    detectorSpot,
    goldenSpot,
    trayCount: (stateOrData) => trayCountOf(asData(stateOrData)),
    stackCount: stackCountOf,
    stackBits: stackBitsOf,
  };

  void FULL_BITS;
})();
