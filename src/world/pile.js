/* OWNER: world-rig-dev — v0.7.2 manual rig (docs/12 §3.1–§3.3, §6.2).
 *
 * Everything the player manually works on is built here, instanced and state
 * driven (no 24,000 meshes, no physics engine, no external assets):
 *   - 50 closed crates in ONE InstancedMesh + a label InstancedMesh, at the
 *     frozen v0.7.2 sizes (crate 1.19 x 0.74 x 0.49, pitch x .50 / z 1.20 /
 *     y .75); t0,r0,c0 is the FRONT/EAST (room-facing) row centre (-5.505, .37,
 *     -3.0) and rows recede west as r grows (core.pile.cellCenter is
 *     authoritative once it exists) with per-crate AABB colliders and the
 *     0.8 s empty-crate ghost fade;
 *   - ONE open-shell InstancedMesh (<=50, dark inner lining + cut edges) that
 *     PARTICIPATES IN RAYCAST as userData.type="occluder"/occluder="shell"
 *     (the v0.7.2 pick-occlusion fix), ONE open-crate chocolate-box
 *     InstancedMesh (<=400, boxFromOpenInstance) and a pooled side-panel toss;
 *   - 5 closed table chocolate-box groups (body+lid, real 0.572 x 0.35 x 0.222)
 *     at the frozen slots z = 0.95; right-click pour animation (body tips -75°
 *     about its front bottom edge, lid opens, 60 chocolates in 6 waves of 10
 *     over 1.4 s from the box mouth to the deterministic heap); afterwards the
 *     empty body slides behind the pile as an occluder("empty-box") and fades
 *     0.8 s after that heap empties (no instant refresh, no layer refill);
 *   - ONE tabletop pile InstancedMesh (cap 300): 60 deterministic heap slots per
 *     pile, layers [12,11,10,9,8,6,4], seeded jitter/rotation that only depends
 *     on (seed, bit) -> adding/removing one bit never re-lays-out the rest;
 *     hidden instances are parked at y=-80 scale .001; pileFromInstance(id);
 *   - ONE tear-pad InstancedMesh (12 wrapped chocolates, real sizes, 3x4 in the
 *     0.60 x 0.45 pad; padSlotFromInstance(id); setPadSlots(slots)) with the
 *     restored 640 ms tear/peel choreography from M1–M3 (lift/tilt 0–120,
 *     2 foil scraps + fx.burst("foil",8–10) 100–220, bare chocolate emerges
 *     220–520, tray landing 520–640; Tongs 620 / Peeler 760 with 6 pieces
 *     staggered 55 ms; 6-instance foilBright scrap pool + shared bare/fly pools;
 *     NO instant material swap);
 *   - ONE tray InstancedMesh (24 bare chocolates, 6x4 in the 1.14 x 0.44 tray;
 *     setTrayCount(n) is count-based, stable, no reshuffle/refresh glitch);
 *   - ONE held-chocolate InstancedMesh (<=6, camera lower area, never
 *     raycastable) for the right-click drag; drop arcs to pad/tray, cancel arcs
 *     back to the source pile bit (no teleporting/refresh);
 *   - hand-held chocolateBox InstancedMesh (<=3, real size), press, golden
 *     wrapper, highlight box, ghost fade, pool panels.
 *
 * The rig only animates: it never mutates game rules. `update(dt,state,events)`
 * re-derives every visible object from `state.data` (save v4) so loading, DEMO,
 * automation and the manual flow all show the same continuous world.
 *
 * Public API (docs/12 §3.1–§3.3; confirmed with interaction-dev 2026-10-31):
 *   init(scene), reset(state), update(dt, state, events), isBuilt()
 *   getInteractables()
 *   crateIndexFromInstance(id), crateIndexFromOpenInstance(id),
 *   isCrateExposed(index), exposedIndices(), getCrateCell(index)
 *   openCrate(index), closeCrate([index]), fadeEmptyCrate(index)
 *   takeBoxVisual(crateIndex, boxIndex), tossPanelsForOpen(index), updatePanels(dt)
 *   boxFromOpenInstance(id)
 *   syncTable(state), pourBox(slot[, seed]), isSlotPouring(slot),
 *   getPourState(slot), pourBoxVisual(slot) / pourTableBox(slot) [aliases],
 *   placeBoxVisual(slot), pickupBoxVisual(_slot)  [legacy no-op]
 *   openTableBox(_slot), takeChocolateVisual(_slot,_n), fadeEmptyTableBox(_slot)
 *     (v0.7.1 no-ops kept tolerant only)
 *   pileFromInstance(id), setPileBits(slot, bits, seed),
 *   setTablePile(slot, bits, seed) [alias], getPileState(slot)
 *   setPadSlots(slots), setPadCount(n), getPadState(),
 *   padSlotFromInstance(id), getTearPadObject(), getTearPadPosition()
 *   unwrapFromPadVisual({padSlot, trayCount, golden})
 *   autoUnwrapVisual({count, tool, trayCount, golden})
 *   beginChocolateDrag({slot, bits, count}) -> null (rig owns the held visual)
 *   dropChocolate({slot, bits, count, target, padSlots, tool, trayCount})
 *   returnChocolate({slot, bits})
 *   getHeldChocolateState()
 *   setTrayCount(n), eatFromTrayVisual(), pressTray([onStrike]), getPressStrikeMs()
 *   getPressZone(), getPressObject(), getTrayObject(), getTrayPosition(),
 *   getTableObject(), getCrateObject(), getCratePosition(), getPressPosition()
 *   spawnGolden(state), getGoldenState(), getGolden(), clearGolden(),
 *   getGoldenPosition(), goldenBurst()
 *   getRigState(), setActionSpeed(mult), getActionDuration(name), isBusy()
 *   autoPressStamp() (cosmetic auto-chute beat; never blocks actions)
 *   setHighlight(object, on, instanceId), clearHighlights(),
 *   setCrateHighlight/i, setTableBoxHighlight, setChocolateHighlight,
 *   setTrayHighlight, setPressHighlight, setGoldenHighlight, setDragState
 *   instance getters: openShellMesh/openBoxesMesh/pileMesh/padMesh/trayMesh
 */
(() => {
  const GW = window.GW;
  GW.world = GW.world || {};
  const MAT = GW.world.materials || {};
  const T = (GW.TUNING && GW.TUNING) || {};
  const LAYOUT = T.layout || {};

  /* ------------------------------------------------------------------ *
   * v0.7.2 frozen sizes / layout (docs/12 §1.1–§3.3) with tuning v4 winning
   * only once the rules layer really carries the new numbers.
   * ------------------------------------------------------------------ */

  const TUNING_V072 = !!(
    (T.save && Number(T.save.version) >= 4) ||
    Number(T.version) >= 4 ||
    (LAYOUT.pile && LAYOUT.pile.origin) ||
    (LAYOUT.room && Number(LAYOUT.room.width) >= 15)
  );

  function isNum(value) {
    return typeof value === "number" && isFinite(value);
  }

  function tunedNumber(source, key, fallback) {
    if (!TUNING_V072 || !source || !isNum(source[key])) return fallback;
    return source[key];
  }

  function tunedSpot(source, fallback) {
    if (TUNING_V072 && source && isNum(source.x) && isNum(source.z)) return { x: source.x, z: source.z };
    return { x: fallback.x, z: fallback.z };
  }

  /* Frozen v0.7.2 physical sizes. The v4 tuning file is authoritative once it
   * lands; the sanity floors stop a stale v3 tuning (crate .84, box .38,
   * chocolate .11) from leaking into the v0.7.2 rig. */
  const CRATE = (() => {
    const source = TUNING_V072 && T.crate && isNum(T.crate.w) && T.crate.w >= 1.0 ? T.crate : null;
    return {
      w: source ? source.w : 1.19,
      h: source && isNum(source.h) ? source.h : 0.74,
      d: source && isNum(source.d) ? source.d : 0.49,
    };
  })();
  const BOX = (() => {
    const source = TUNING_V072 && T.chocolateBox && isNum(T.chocolateBox.w) && T.chocolateBox.w >= 0.5 ? T.chocolateBox : null;
    return {
      w: source ? source.w : 0.572,
      h: source && isNum(source.h) ? source.h : 0.35,
      d: source && isNum(source.d) ? source.d : 0.222,
    };
  })();
  const CHOCO = (() => {
    const source = TUNING_V072 && T.chocolate && isNum(T.chocolate.w) && T.chocolate.w >= 0.15 ? T.chocolate : null;
    return {
      w: source ? source.w : 0.18,
      h: source && isNum(source.h) ? source.h : 0.032,
      d: source && isNum(source.d) ? source.d : 0.095,
    };
  })();
  /* Wrapped chocolate = bare + 1 mm per edge (docs/12 §1.1). */
  const WRAP = { w: CHOCO.w + 0.002, h: CHOCO.h + 0.002, d: CHOCO.d + 0.002 };

  const PILE_CFG = T.pile || {};
  const PILE_CRATES = Math.max(1, Math.floor(isNum(PILE_CFG.crates) ? PILE_CFG.crates : 50));
  const BOXES_PER_CRATE = Math.max(1, Math.floor(isNum(PILE_CFG.boxesPerCrate) ? PILE_CFG.boxesPerCrate : 8));
  const CHOCO_PER_BOX = Math.max(1, Math.floor(isNum(PILE_CFG.chocolatesPerBox) ? PILE_CFG.chocolatesPerBox : 60));
  const FALLBACK_TIERS = [
    { rows: [0, 3], cols: [0, 5] },
    { rows: [1, 3], cols: [0, 4] },
    { rows: [2, 3], cols: [0, 3] },
    { rows: [3, 3], cols: [0, 2] },
  ];
  const PILE_TIERS =
    Array.isArray(PILE_CFG.tiers) && PILE_CFG.tiers.length
      ? PILE_CFG.tiers.map((tier) => ({
          rows: Array.isArray(tier.rows) ? tier.rows : [0, 0],
          cols: Array.isArray(tier.cols) ? tier.cols : [0, 0],
        }))
      : FALLBACK_TIERS;
  const ROWS_MAX = PILE_TIERS.reduce((max, tier) => Math.max(max, Math.floor(tier.rows[1]) || 0), 0);
  const COLS_MAX = PILE_TIERS.reduce((max, tier) => Math.max(max, Math.floor(tier.cols[1]) || 0), 0);

  const PILE_GAP = tunedNumber(LAYOUT.pile, "gap", 0.01);
  const PITCH = { x: CRATE.d + PILE_GAP, y: CRATE.h + PILE_GAP, z: CRATE.w + PILE_GAP };
  const PILE_ORIGIN = (() => {
    const origin = LAYOUT.pile && TUNING_V072 ? LAYOUT.pile.origin : null;
    /* origin.x is the r=0 (front/east, room-facing) row centre; rows recede
     * west (-x) as r grows (docs/03 §4.2, core cellCenter v0.7.2). */
    if (origin && isNum(origin.x) && isNum(origin.z)) return { x: origin.x, y: CRATE.h / 2, z: origin.z };
    return { x: -5.505, y: CRATE.h / 2, z: -3.0 };
  })();

  const TABLE_CFG = LAYOUT.table || {};
  const CONTRACT_SLOTS = [
    { x: 0.35, z: 0.95 },
    { x: 1.4, z: 0.95 },
    { x: 2.45, z: 0.95 },
    { x: 3.5, z: 0.95 },
    { x: 4.55, z: 0.95 },
  ];
  const TABLE_SLOTS = (() => {
    const slots = TABLE_CFG.boxSlots;
    const usable = TUNING_V072 && Array.isArray(slots) && slots.length === 5 && slots[0] && Number(slots[0].z) >= 0.8;
    if (!usable) return CONTRACT_SLOTS.map((slot) => ({ x: slot.x, z: slot.z }));
    return slots.slice(0, 5).map((slot, index) => ({
      x: isNum(slot.x) ? slot.x : CONTRACT_SLOTS[index].x,
      z: isNum(slot.z) ? slot.z : CONTRACT_SLOTS[index].z,
    }));
  })();
  const PILE_OFFSET_Z = (() => {
    const offset = TABLE_CFG.pileOffset;
    return TUNING_V072 && offset && isNum(offset.z) ? offset.z : -0.5;
  })();
  const TEAR_PAD_SPOT = tunedSpot(TABLE_CFG.tearPad, { x: -2.6, z: 0.95 });
  const TRAY_SPOT = tunedSpot(TABLE_CFG.tray, { x: -1.75, z: 0.45 });
  const PRESS_SPOT = tunedSpot(TABLE_CFG.press, { x: -0.55, z: 0.6 });

  /* tear pad / tray / table-box real sizes (docs/12 §1.3) */
  const PAD = { w: 0.6, h: 0.018, d: 0.45 };
  const PAD_COLS = 3;
  const PAD_ROWS = 4;
  const PAD_CAP = Math.max(1, Math.min(12, Math.floor(tunedNumber(LAYOUT.pad, "capacity", 12))));
  const PAD_COL_STEP = WRAP.w + 0.008;
  const PAD_ROW_STEP = WRAP.d + 0.008;
  const TRAY = { w: 1.14, h: 0.075, d: 0.44 };
  const TRAY_CAP = Math.max(1, Math.min(24, Math.floor(tunedNumber(LAYOUT.tray, "capacity", 24))));
  const TRAY_COLS = 6;
  const TRAY_ROWS = 4;
  const TRAY_COL_STEP = TRAY.w / TRAY_COLS;
  const TRAY_ROW_STEP = 0.1;
  const HEAP_LAYERS =
    Array.isArray(PILE_CFG.heapLayers) && PILE_CFG.heapLayers.length
      ? PILE_CFG.heapLayers.map((value) => Math.max(0, Math.floor(Number(value) || 0)))
      : [12, 11, 10, 9, 8, 6, 4];
  const HEAP_BITS_TOTAL = HEAP_LAYERS.reduce((sum, value) => sum + value, 0) || CHOCO_PER_BOX;
  const PILE_HEAP = { layers: HEAP_LAYERS, perPile: HEAP_BITS_TOTAL };
  const PILE_HEAP_CAP = 300;

  const OPEN_SHELL_CAP = 50;
  const OPEN_BOX_CAP = 400;
  const PANEL_POOL = 6;
  const PANEL_TOSS_MS = 1200;
  const PANEL_FADE_MS = 400;
  const HELD_BOX_CAP = 3;
  const HELD_CHOCO_CAP = 6;
  const FOIL_SCRAP_CAP = 6;
  const BARE_FLY_CAP = 6;
  const WRAPPED_FLY_CAP = 6;

  const GHOST_MS = 800;
  const EMPTY_BOX_FADE_MS = 800;
  const POUR_REST_SLIDE = 0.48;
  const PRESS_SLIDE_MS = 350;
  const PRESS_PISTON_MS = 180;
  const PRESS_RETURN_MS = 220;
  const TRAY_RETURN_MS = 420;
  const PRESS_STRIKE_MS = PRESS_SLIDE_MS + PRESS_PISTON_MS;
  /* The visual return trip is squeezed so the whole press equals timings.pressMs
   * (the interaction layer clears its own press settle at that same time).
   * Kept as a function: TIMINGS is initialised further down. */
  function pressReturnDurations() {
    const overrun = Math.max(120, TIMINGS.press - PRESS_SLIDE_MS - PRESS_PISTON_MS);
    const pistonMs = (overrun * PRESS_RETURN_MS) / (PRESS_RETURN_MS + TRAY_RETURN_MS);
    return { pistonMs, trayMs: overrun - pistonMs };
  }
  const PISTON_TRAVEL = 0.17;
  const FOOD_TRAY_Y = 0.058;

  function timing(key, fallback) {
    const source = T.timings || {};
    return TUNING_V072 && isNum(source[key]) ? source[key] : fallback;
  }

  const TIMINGS = {
    pryPanel: timing("pryPanelMs", 1200),
    pour: timing("pourMs", 1400),
    takeBox: timing("takeBoxMs", 600),
    placeBox: timing("placeBoxMs", 600),
    dropArc: timing("dropArcMs", 180),
    unwrap: timing("unwrapMs", 640),
    tongsMerge: timing("tongsMergeMs", 620),
    peelerMerge: timing("peelerMergeMs", 760),
    press: timing("pressMs", 1050),
    eat: timing("eatMs", 500),
    buy: timing("buyMs", 375),
  };

  const ACTION_KEYS = {
    pry: "pryPanel",
    pryPanel: "pryPanel",
    pryAndTake: "pryPanel",
    pour: "pour",
    pourBox: "pour",
    openBox: "pour",
    takeBox: "takeBox",
    placeBox: "placeBox",
    dropArc: "dropArc",
    drop: "dropArc",
    unwrap: "unwrap",
    unwrapFromPad: "unwrap",
    takeWrapped: "unwrap",
    tongs: "tongsMerge",
    tongsMerge: "tongsMerge",
    peeler: "peelerMerge",
    peelerMerge: "peelerMerge",
    press: "press",
    eat: "eat",
    buy: "buy",
  };

  /* ------------------------------------------------------------------ *
   * tolerant helpers (materials / tuning are owned by other layers)
   * ------------------------------------------------------------------ */

  const FALLBACK_COLORS = {
    wood: 0x6b3f24,
    woodDark: 0x4a2c18,
    crateLabel: 0xe8dcc0,
    chocolateBox: 0xd8cfbc,
    wrappedChocolate: 0xcfd6e4,
    chocolate: 0x3a1d10,
    felt: 0x2e4a3a,
    boxLiner: 0x8d7a5e,
    steel: 0x8b9099,
    steelDark: 0x3c3f44,
    hazard: 0xb7a13a,
    paper: 0xefe6d2,
    brass: 0xb98a48,
    interior: 0x100c09,
    foilBright: 0xe8edf3,
    foil: 0xc8cfd9,
    shadow: 0x000000,
    glow: 0xffd76a,
    goldWrapper: 0xd8b04a,
    gold: 0xffd76a,
    table: 0x5b3a22,
  };
  const materialCache = Object.create(null);

  function materialOf(name) {
    if (materialCache[name]) return materialCache[name];
    let material = null;
    if (MAT && typeof MAT.get === "function") {
      try {
        material = MAT.get(name);
      } catch (error) {
        material = null;
      }
    }
    if (!material) material = new THREE.MeshBasicMaterial({ color: FALLBACK_COLORS[name] === undefined ? 0x888888 : FALLBACK_COLORS[name] });
    materialCache[name] = material;
    return material;
  }

  function clonedMaterial(name, params) {
    let material = null;
    if (MAT && typeof MAT.clone === "function") {
      try {
        material = MAT.clone(name, params || {});
      } catch (error) {
        material = null;
      }
    }
    if (!material) {
      material = new THREE.MeshLambertMaterial({
        color: FALLBACK_COLORS[name] === undefined ? 0x888888 : FALLBACK_COLORS[name],
        transparent: true,
      });
    }
    if (params) {
      if (isNum(params.opacity)) material.opacity = params.opacity;
      if (params.transparent !== undefined) material.transparent = !!params.transparent;
      if (params.depthWrite !== undefined) material.depthWrite = !!params.depthWrite;
    }
    return material;
  }

  function geoBox(w, h, d) {
    if (MAT && typeof MAT.box === "function") {
      try {
        return MAT.box(w, h, d);
      } catch (error) {
        /* fall through */
      }
    }
    return new THREE.BoxGeometry(w, h, d);
  }

  function geoPlane(w, h) {
    if (MAT && typeof MAT.plane === "function") {
      try {
        return MAT.plane(w, h);
      } catch (error) {
        /* fall through */
      }
    }
    return new THREE.PlaneGeometry(w, h);
  }

  function geoCylinder(top, bottom, height, segments) {
    if (MAT && typeof MAT.cylinder === "function") {
      try {
        return MAT.cylinder(top, bottom, height, segments);
      } catch (error) {
        /* fall through */
      }
    }
    return new THREE.CylinderGeometry(top, bottom, height, segments);
  }

  function repeatedTexture(name, u, v) {
    if (MAT && typeof MAT.repeated === "function") {
      try {
        return MAT.repeated(name, u, v);
      } catch (error) {
        return null;
      }
    }
    return null;
  }

  function textureOf(name) {
    if (MAT && typeof MAT.texture === "function") {
      try {
        return MAT.texture(name);
      } catch (error) {
        return null;
      }
    }
    return null;
  }

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function tableTop() {
    return isNum(GW.world.tableTopY) ? GW.world.tableTopY : 0.95;
  }

  function toInt(value, fallback) {
    const number = Math.floor(Number(value));
    return isFinite(number) ? number : fallback;
  }

  function safeCorePile() {
    const core = GW.core && GW.core.pile;
    return core && typeof core === "object" ? core : null;
  }

  function coreCall(name, args, fallback) {
    const pileApi = safeCorePile();
    if (!pileApi || typeof pileApi[name] !== "function") return fallback;
    try {
      const result = pileApi[name].apply(pileApi, args || []);
      return result === undefined ? fallback : result;
    } catch (error) {
      return fallback;
    }
  }

  /* ------------------------------------------------------------------ *
   * small math / easing
   * ------------------------------------------------------------------ */

  const EASE = {
    linear: (k) => k,
    outCubic: (k) => 1 - Math.pow(1 - k, 3),
    inCubic: (k) => k * k * k,
    inQuad: (k) => k * k,
    inOutQuad: (k) => (k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2),
    outBack: (k) => 1 + 2.70158 * Math.pow(k - 1, 3) + 1.70158 * Math.pow(k - 1, 2),
    smooth: (k) => k * k * (3 - 2 * k),
  };

  function lerp(a, b, k) {
    return a + (b - a) * k;
  }

  /* Deterministic per-(seed, bit, salt) noise: the heap layout must depend only
   * on the saved seed and the bit index, never on which other bits are present. */
  function seededUnit(seed, bit, salt) {
    let x = (seed >>> 0) ^ Math.imul(bit + 1, 0x9e3779b9) ^ Math.imul(salt + 1, 0x85ebca6b);
    x ^= x >>> 16;
    x = Math.imul(x, 0x7feb352d);
    x ^= x >>> 15;
    x = Math.imul(x, 0x846ca68b);
    x ^= x >>> 16;
    return (x >>> 0) / 4294967296;
  }

  /* ------------------------------------------------------------------ *
   * module state
   * ------------------------------------------------------------------ */

  let built = false;
  let scene = null;
  let elapsed = 0;

  let stateRef = null;
  let data = null;

  /* crate pile ------------------------------------------------------------------ */
  let cells = [];
  let centers = [];
  let aboveOf = [];
  let frontOf = [];
  let pile = new Array(PILE_CRATES).fill(BOXES_PER_CRATE);
  let prevPile = pile.slice();
  let openCrates = [];
  let openCrateSet = Object.create(null);
  let openCrateIndex = -1;
  let panelTossed = Object.create(null);
  let crateDirty = true;
  let visibleCrates = 0;

  /* hand / table ---------------------------------------------------------------- */
  let handCount = 0;
  let tableData = [null, null, null, null, null];
  let tableBoxes = [];
  let placingSlots = Object.create(null);

  /* table piles ---------------------------------------------------------------- */
  let pileData = [null, null, null, null, null];
  let heapLayouts = [null, null, null, null, null];
  let pouring = Object.create(null);
  let pourStates = Object.create(null);
  let pileDirty = true;
  let pileInstances = 0;

  /* tear pad / tray ------------------------------------------------------------- */
  let padSlots = [];
  let padSlotsPrev = [];
  let padSlotSet = Object.create(null);
  let padIncoming = Object.create(null);
  let padAnimating = Object.create(null);
  let padInstances = 0;
  let trayTarget = 0;
  let trayPending = 0;
  let trayInstances = 0;
  let trayDragging = false;

  /* held chocolate drag --------------------------------------------------------- */
  let dragInfo = null; // {slot, bits, count, active}

  /* gold / misc --------------------------------------------------------------- */
  let challenge = 1;
  let huntGolden = 0;
  let nodes = [];
  let actionSpeed = 1;

  /* runtime visual objects ------------------------------------------------------ */
  let crateMesh = null;
  let crateLabelMesh = null;
  let pileShadow = null;
  let openShellMesh = null;
  let openShellMap = [];
  let openShellInstances = 0;
  let openBoxesMesh = null;
  let openBoxCrateList = [];
  let openBoxIndexList = [];
  let openBoxInstances = 0;
  let openVisualDirty = true;
  let panels = [];
  let panelActiveCount = 0;

  let pileMesh = null;
  let padMesh = null;
  let tearPadGroup = null;
  let tearPadBase = null;
  let padSurface = null;

  let trayGroup = null;
  let trayBase = null;
  let trayChocoMesh = null;

  let heldGroup = null;
  let heldMesh = null;
  let heldChocoGroup = null;
  let heldChocoMesh = null;

  let wrappedFlyMesh = null;
  let bareFlyMesh = null;
  let foilScrapMesh = null;
  let flyPools = {};

  let pressGroup = null;
  let pressPiston = null;
  let pressHitObjects = [];
  let trayHitObjects = [];
  let pressState = "idle";
  let trayState = "idle";
  let autoStampLeft = 0;

  let golden = null;
  let goldenGlow = null;
  let goldenHalo = null;
  let goldenBaseY = 0;
  let scaledGolden = 1;

  let highlightBox = null;
  let highlightTargetKey = "";

  let ghostMesh = null;
  let ghostMaterial = null;
  let ghostBoxMaterial = null;

  const crateFades = [];
  const crateFadeByIndex = Object.create(null);
  let emptyBoxFadeAge = [0, 0, 0, 0, 0];
  let emptyBoxFadeDone = [false, false, false, false, false];
  let emptyBoxMatHomes = [];

  const tweens = [];
  const scraps = [];

  const dummy = new THREE.Object3D();
  const tmpStart = new THREE.Vector3();
  const tmpEnd = new THREE.Vector3();
  const tmpVec = new THREE.Vector3();
  const qStart = new THREE.Quaternion();
  const qEnd = new THREE.Quaternion();
  const axisX = new THREE.Vector3(1, 0, 0);

  /* ------------------------------------------------------------------ *
   * cells — order from core, world positions re-derived for the frozen
   * v0.7.2 heap (or taken from core.cellCenter once that carries v4).
   * ------------------------------------------------------------------ */

  function fallbackCells() {
    const out = [];
    for (let t = 0; t < PILE_TIERS.length; t += 1) {
      const tier = PILE_TIERS[t];
      for (let r = Math.floor(tier.rows[0]); r <= Math.floor(tier.rows[1]); r += 1) {
        for (let c = Math.floor(tier.cols[0]); c <= Math.floor(tier.cols[1]); c += 1) {
          out.push({ i: out.length, t, r, c });
        }
      }
    }
    return out;
  }

  /* Fallback world position (only used before GW.core.pile.cellCenter exists):
   * r=0 is the front/east (room-facing) row so exposed crates face the player;
   * rows recede west (-x) as r grows, c grows +z, t grows +y. */
  function fallbackCenter(cell) {
    return {
      x: PILE_ORIGIN.x - cell.r * PITCH.x,
      y: PILE_ORIGIN.y + cell.t * PITCH.y,
      z: PILE_ORIGIN.z + cell.c * PITCH.z,
    };
  }

  function buildCells() {
    let list = null;
    const coreCells = coreCall("cells", [], null);
    if (Array.isArray(coreCells) && coreCells.length === PILE_CRATES) list = coreCells;
    if (!Array.isArray(list) || list.length !== PILE_CRATES) list = fallbackCells();
    cells = list.map((cell, index) => ({
      i: toInt(cell.i, index),
      t: toInt(cell.t, 0),
      r: toInt(cell.r, 0),
      c: toInt(cell.c, 0),
    }));
    const lookup = new Map();
    for (const cell of cells) lookup.set(cell.t + "," + cell.r + "," + cell.c, cell.i);
    aboveOf = new Array(cells.length);
    frontOf = new Array(cells.length);
    centers = new Array(cells.length);
    for (let i = 0; i < cells.length; i += 1) {
      const cell = cells[i];
      const above = lookup.get(cell.t + 1 + "," + cell.r + "," + cell.c);
      const front = lookup.get(cell.t + "," + (cell.r - 1) + "," + cell.c);
      aboveOf[i] = above === undefined ? -1 : above;
      frontOf[i] = front === undefined ? -1 : front;
      let center = null;
      const coreCenter = coreCall("cellCenter", [cell], null);
      if (coreCenter && isNum(coreCenter.x) && isNum(coreCenter.y) && isNum(coreCenter.z)) {
        center = { x: coreCenter.x, y: coreCenter.y, z: coreCenter.z };
      } else {
        center = fallbackCenter(cell);
      }
      centers[i] = center;
    }
  }

  function isCrateExposed(index) {
    if (!Number.isInteger(index) || index < 0 || index >= cells.length) return false;
    if (!(pile[index] > 0)) return false;
    const coreExposed = coreCall("isExposed", [data, index], null);
    if (typeof coreExposed === "boolean") return coreExposed;
    const above = aboveOf[index];
    const front = frontOf[index];
    if (above >= 0 && pile[above] > 0) return false;
    if (front >= 0 && pile[front] > 0) return false;
    return true;
  }

  function exposedIndices() {
    const out = [];
    for (let i = 0; i < cells.length; i += 1) if (isCrateExposed(i)) out.push(i);
    return out;
  }

  function getCrateCell(index) {
    if (!Number.isInteger(index) || index < 0 || index >= cells.length) return null;
    const cell = cells[index];
    const center = centers[index];
    return {
      i: index,
      t: cell.t,
      r: cell.r,
      c: cell.c,
      x: center.x,
      y: center.y,
      z: center.z,
      exposed: isCrateExposed(index),
      boxesLeft: pile[index] || 0,
    };
  }

  function crateIndexFromInstance(instanceId) {
    if (!Number.isInteger(instanceId) || instanceId < 0 || instanceId >= cells.length) return -1;
    return cells[instanceId] ? cells[instanceId].i : instanceId;
  }

  function crateIndexFromOpenInstance(instanceId) {
    if (!Number.isInteger(instanceId) || instanceId < 0 || instanceId >= openShellMap.length) return -1;
    return Number.isInteger(openShellMap[instanceId]) ? openShellMap[instanceId] : -1;
  }

  function isCrateOpen(index) {
    return !!openCrateSet[index];
  }

  /* ------------------------------------------------------------------ *
   * state sync
   * ------------------------------------------------------------------ */

  function freshPile() {
    return new Array(cells.length).fill(BOXES_PER_CRATE);
  }

  function bitsToHex(bits) {
    const count = Math.max(1, Math.ceil(PILE_HEAP.perPile / 4));
    const nybbles = new Array(count).fill(0);
    for (const bit of bits || []) {
      if (!Number.isInteger(bit) || bit < 0 || bit >= PILE_HEAP.perPile) continue;
      const index = Math.floor(bit / 4);
      nybbles[index] |= 1 << bit % 4;
    }
    let text = "";
    for (const nybble of nybbles) text += nybble.toString(16);
    return text;
  }

  /* Tolerant bit normalisation: array of set indices | hex string (same packing
   * as bitsToHex / core save: bit i => nybble floor(i/4), shift i%4) | number. */
  function normalizeBits(raw, count) {
    const out = [];
    if (raw === null || raw === undefined) return out;
    if (Array.isArray(raw)) {
      for (const value of raw) {
        const bit = toInt(value, -1);
        if (bit >= 0 && bit < count && out.indexOf(bit) < 0) out.push(bit);
      }
      out.sort((a, b) => a - b);
      return out;
    }
    if (typeof raw === "string") {
      const text = raw.replace(/[^0-9a-fA-F]/g, "");
      for (let i = 0; i < count; i += 1) {
        const nybbleIndex = Math.floor(i / 4);
        const char = text[text.length - 1 - nybbleIndex];
        if (char === undefined) continue;
        const value = parseInt(char, 16);
        if (((value >> i % 4) & 1) === 1) out.push(i);
      }
      return out;
    }
    if (isNum(raw)) {
      for (let i = 0; i < count; i += 1) {
        if (Math.floor(raw / Math.pow(2, i)) % 2 === 1) out.push(i);
      }
      return out;
    }
    return out;
  }

  function parsePileEntry(entry, slot) {
    if (!entry || typeof entry !== "object") return null;
    const seed = isNum(entry.seed) ? Math.floor(entry.seed) : (slot + 1) * 7919;
    let bits = null;
    const coreBits = coreCall("pileBits", [data, slot], null);
    if (Array.isArray(coreBits)) bits = normalizeBits(coreBits, PILE_HEAP.perPile);
    if (!bits || (!bits.length && entry.remaining === undefined)) {
      bits = normalizeBits(entry.remaining, PILE_HEAP.perPile);
    }
    if (!bits.length && entry.remaining === undefined) {
      /* tolerant: a saved pile entry without a bitmap means "full" */
      for (let i = 0; i < PILE_HEAP.perPile; i += 1) bits.push(i);
    }
    return { seed, bits, count: bits.length };
  }

  function bitsSignature(bits) {
    return bits.length ? bits.join(",") : "-";
  }

  function readState(state) {
    if (!state || !state.data) return false;
    stateRef = state;
    data = state.data;

    const nextPile = Array.isArray(data.pile) ? data.pile : null;
    if (nextPile && nextPile.length === cells.length) {
      for (let i = 0; i < cells.length; i += 1) {
        pile[i] = Math.max(0, Math.floor(Number(nextPile[i]) || 0));
      }
    }

    const nextOpen = [];
    const rawOpen = Array.isArray(data.openCrates)
      ? data.openCrates
      : Number.isInteger(data.openCrate) && data.openCrate >= 0
        ? [data.openCrate]
        : [];
    for (const value of rawOpen) {
      const index = Math.floor(Number(value));
      if (Number.isInteger(index) && index >= 0 && index < cells.length && nextOpen.indexOf(index) < 0) {
        nextOpen.push(index);
      }
    }
    let openChanged = nextOpen.length !== openCrates.length;
    if (!openChanged) {
      for (let i = 0; i < nextOpen.length; i += 1) {
        if (nextOpen[i] !== openCrates[i]) {
          openChanged = true;
          break;
        }
      }
    }
    if (openChanged) {
      crateDirty = true;
      openVisualDirty = true;
    }
    openCrates = nextOpen;
    openCrateSet = Object.create(null);
    for (const index of openCrates) openCrateSet[index] = true;
    openCrateIndex = openCrates.length ? openCrates[openCrates.length - 1] : -1;

    /* table boxes: v4 keeps only closed boxes here (tablePiles is the pour). */
    for (let slot = 0; slot < 5; slot += 1) {
      const entry = Array.isArray(data.table) ? data.table[slot] : null;
      tableData[slot] =
        entry && typeof entry === "object"
          ? { chocolates: Math.max(0, Math.floor(Number(entry.chocolates) || 0)), open: !!entry.open }
          : null;
    }
    /* tabletop piles (save v4) with a tolerant v3 fallback so partial builds
     * still show something instead of crashing. */
    const tablePiles = Array.isArray(data.tablePiles) ? data.tablePiles : null;
    for (let slot = 0; slot < 5; slot += 1) {
      let nextPileEntry = tablePiles ? tablePiles[slot] : null;
      if (!nextPileEntry && !tablePiles && tableData[slot] && tableData[slot].open) {
        /* v3 transitional: an open table box used to hold chocolates */
        const count = clamp(tableData[slot].chocolates, 0, PILE_HEAP.perPile);
        const bits = [];
        for (let i = 0; i < count; i += 1) bits.push(i);
        nextPileEntry = { seed: 1013 + slot * 7919, bits, count };
      }
      if (nextPileEntry && nextPileEntry.bits && Array.isArray(nextPileEntry.bits)) {
        pileData[slot] = nextPileEntry;
      } else {
        pileData[slot] = parsePileEntry(nextPileEntry, slot);
      }
      if (pileData[slot]) {
        if (!heapLayouts[slot] || heapLayouts[slot].seed !== pileData[slot].seed) {
          heapLayouts[slot] = buildHeapLayout(pileData[slot].seed);
        }
      }
    }

    /* tear pad: slots array (v4) or the legacy wrapped count */
    const pad = data.tearPad;
    let slots = null;
    if (pad && typeof pad === "object" && Array.isArray(pad.slots)) slots = pad.slots;
    if (!slots) {
      const count = pad && typeof pad === "object" ? Math.max(0, Math.floor(Number(pad.wrapped) || 0)) : 0;
      slots = [];
      for (let i = 0; i < count; i += 1) slots.push(i);
    }
    const nextSlots = [];
    for (const value of slots) {
      const slot = Math.floor(Number(value));
      if (slot >= 0 && slot < PAD_CAP && nextSlots.indexOf(slot) < 0) nextSlots.push(slot);
    }
    nextSlots.sort((a, b) => a - b);
    padSlotsPrev = padSlots.slice();
    padSlots = nextSlots;
    rebuildPadSet();

    handCount = Array.isArray(data.hand) ? data.hand.length : 0;
    trayTarget =
      data.tray && typeof data.tray === "object" ? clamp(Math.floor(Number(data.tray.chocolates) || 0), 0, TRAY_CAP) : 0;
    /* every tray chocolate that disappears from the save releases its hole */
    for (const key of Object.keys(trayHoles)) {
      if (Number(key) >= trayTarget) delete trayHoles[key];
    }
    trayTargetPrev = trayTarget;
    challenge = Number(data.challenge) || 1;
    huntGolden = data.huntGolden === 1 ? 1 : 0;
    nodes = Array.isArray(data.nodes) ? data.nodes : [];
    return true;
  }

  function rebuildPadSet() {
    padSlotSet = Object.create(null);
    for (const slot of padSlots) padSlotSet[slot] = true;
  }

  function applyDefaults() {
    pile = freshPile();
    prevPile = pile.slice();
    openCrates = [];
    openCrateSet = Object.create(null);
    openCrateIndex = -1;
    panelTossed = Object.create(null);
    data = null;
    stateRef = null;
    tableData = [null, null, null, null, null];
    placingSlots = Object.create(null);
    pileData = [null, null, null, null, null];
    heapLayouts = [null, null, null, null, null];
    pouring = Object.create(null);
    pourStates = Object.create(null);
    padSlots = [];
    padSlotsPrev = [];
    padSlotSet = Object.create(null);
    padIncoming = Object.create(null);
    padAnimating = Object.create(null);
    trayTarget = 0;
    trayPending = 0;
    trayTargetPrev = 0;
    clearTrayHoles();
    for (const key of Object.keys(pendingPileBits)) delete pendingPileBits[key];
    dragInfo = null;
    challenge = 1;
    huntGolden = 0;
    nodes = [];
    emptyBoxFadeAge = [0, 0, 0, 0, 0];
    emptyBoxFadeDone = [false, false, false, false, false];
  }

  /* ------------------------------------------------------------------ *
   * tweens (rig-local, never rule-visible)
   * ------------------------------------------------------------------ */

  function tween(durationMs, onUpdate, onDone, easeName, waitMs) {
    const item = {
      elapsed: 0,
      wait: Math.max(0, waitMs || 0),
      duration: Math.max(1, durationMs || 1),
      onUpdate,
      onDone,
      ease: EASE[easeName] || EASE.outCubic,
      cancelled: false,
    };
    tweens.push(item);
    return item;
  }

  function cancelTweens() {
    for (const item of tweens) item.cancelled = true;
    tweens.length = 0;
    pressState = "idle";
    trayState = "idle";
  }

  function isBusy() {
    return tweens.length > 0;
  }

  function scaled(ms) {
    return Math.max(60, (isNum(ms) ? ms : 400) * actionSpeed);
  }

  function getActionDuration(name) {
    /* Deliberately RAW (unscaled): interaction applies gloves / Sugar Rush once. */
    const key = ACTION_KEYS[name] || name;
    return isNum(TIMINGS[key]) ? TIMINGS[key] : 400;
  }

  function setActionSpeed(mult) {
    const value = isNum(mult) && mult > 0 ? mult : 1;
    actionSpeed = clamp(value, 0.25, 1.5);
    return actionSpeed;
  }

  /* ------------------------------------------------------------------ *
   * build: closed crates + labels + pile shadow + colliders
   * ------------------------------------------------------------------ */

  function instanceMatrixForCrate(index) {
    const center = centers[index];
    dummy.position.set(center.x, center.y, center.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    crateMesh.setMatrixAt(index, dummy.matrix);
    /* 0.20 x 0.12 label on the +x (room-facing / open) face, 3 mm proud */
    dummy.position.set(center.x + CRATE.d / 2 + 0.003, center.y, center.z);
    dummy.rotation.set(0, Math.PI / 2, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    crateLabelMesh.setMatrixAt(index, dummy.matrix);
  }

  function hideCrateInstance(index) {
    dummy.position.set(0, -80, 0);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(0.001, 0.001, 0.001);
    dummy.updateMatrix();
    crateMesh.setMatrixAt(index, dummy.matrix);
    crateLabelMesh.setMatrixAt(index, dummy.matrix);
  }

  function flushCrateInstances() {
    visibleCrates = 0;
    for (let i = 0; i < cells.length; i += 1) {
      /* reopened/empty crates keep hidden closed instances: an opened shell and
       * the empty-crate ghost replace them and persist across save/load. */
      if (pile[i] > 0 && !crateFadeByIndex[i] && !openCrateSet[i]) {
        instanceMatrixForCrate(i);
        visibleCrates += 1;
      } else {
        hideCrateInstance(i);
      }
    }
    crateMesh.instanceMatrix.needsUpdate = true;
    crateLabelMesh.instanceMatrix.needsUpdate = true;
    crateDirty = false;
  }

  function addCrateCollider(index) {
    const colliders = GW.world.colliders;
    if (!Array.isArray(colliders) || !centers[index]) return;
    if (!colliders.__crateColliders) colliders.__crateColliders = Object.create(null);
    if (colliders.__crateColliders[index]) return;
    const center = centers[index];
    const collider = {
      kind: "crate",
      crateIndex: index,
      minX: center.x - CRATE.d / 2,
      maxX: center.x + CRATE.d / 2,
      minZ: center.z - CRATE.w / 2,
      maxZ: center.z + CRATE.w / 2,
    };
    colliders.push(collider);
    colliders.__crateColliders[index] = collider;
  }

  function removeCrateCollider(index) {
    const colliders = GW.world.colliders;
    if (!Array.isArray(colliders) || !colliders.__crateColliders) return;
    const collider = colliders.__crateColliders[index];
    if (!collider) return;
    const at = colliders.indexOf(collider);
    if (at >= 0) colliders.splice(at, 1);
    delete colliders.__crateColliders[index];
  }

  function buildCrateColliders() {
    const colliders = GW.world.colliders;
    if (!Array.isArray(colliders)) return;
    for (let i = colliders.length - 1; i >= 0; i -= 1) {
      if (colliders[i] && colliders[i].kind === "crate") colliders.splice(i, 1);
    }
    if (colliders.__crateColliders) colliders.__crateColliders = Object.create(null);
    for (let i = 0; i < cells.length; i += 1) {
      if (pile[i] > 0 && !crateFades.some((fade) => fade.index === i)) addCrateCollider(i);
    }
  }

  function buildCrates() {
    crateMesh = new THREE.InstancedMesh(geoBox(CRATE.d, CRATE.h, CRATE.w), materialOf("wood"), cells.length);
    crateMesh.name = "cratePile";
    crateMesh.userData.type = "crate-pile";
    crateMesh.frustumCulled = false;
    crateLabelMesh = new THREE.InstancedMesh(geoPlane(0.2, 0.12), materialOf("crateLabel"), cells.length);
    crateLabelMesh.name = "crateLabels";
    crateLabelMesh.frustumCulled = false;
    crateLabelMesh.raycast = () => {};
    const color = new THREE.Color();
    for (let i = 0; i < cells.length; i += 1) {
      const shade = 0.84 + ((i * 37) % 17) / 100;
      color.setRGB(shade, shade * 0.94, shade * 0.86);
      crateMesh.setColorAt(i, color);
      hideCrateInstance(i);
    }
    crateMesh.instanceMatrix.needsUpdate = true;
    crateLabelMesh.instanceMatrix.needsUpdate = true;
    if (crateMesh.instanceColor) crateMesh.instanceColor.needsUpdate = true;
    scene.add(crateMesh);
    scene.add(crateLabelMesh);

    const shadowMaterial = clonedMaterial("shadow", { opacity: 0.5, transparent: true, depthWrite: false });
    pileShadow = new THREE.Mesh(geoPlane(1, 1), shadowMaterial);
    pileShadow.rotation.x = -Math.PI / 2;
    pileShadow.scale.set(CRATE.d + 0.3, COLS_MAX * PITCH.z + 0.4, 1);
    pileShadow.position.set(
      PILE_ORIGIN.x - (ROWS_MAX / 2) * PITCH.x,
      0.005,
      PILE_ORIGIN.z + (COLS_MAX / 2) * PITCH.z
    );
    pileShadow.renderOrder = 2;
    pileShadow.raycast = () => {};
    scene.add(pileShadow);
  }

  /* ------------------------------------------------------------------ *
   * build: multi-open crate visuals (docs/12 §3.1)
   *   1 closed-crate InstancedMesh (above, hidden while open),
   *   1 open-shell InstancedMesh (<=50, boards + dark inner lining + cut edge)
   *     that DOES participate in raycast as occluder "shell",
   *   1 InstancedMesh of every open crate's chocolate boxes (<=400).
   * ------------------------------------------------------------------ */

  function addQuad(target, a, b, c, d, normal, color) {
    const verts = [a, b, c, a, c, d];
    const uvs = [
      [0, 0],
      [0, 1],
      [1, 1],
      [0, 0],
      [1, 1],
      [1, 0],
    ];
    for (let i = 0; i < 6; i += 1) {
      target.positions.push(verts[i][0], verts[i][1], verts[i][2]);
      target.normals.push(normal[0], normal[1], normal[2]);
      target.uvs.push(uvs[i][0], uvs[i][1]);
      target.colors.push(color[0], color[1], color[2]);
    }
  }

  function addBoxSides(target, x0, y0, z0, x1, y1, z1, color) {
    /* six inward/outward quads for a closed box volume (used for the liner). */
    addQuad(target, [x0, y0, z1], [x1, y0, z1], [x1, y0, z0], [x0, y0, z0], [0, 1, 0], color);
    addQuad(target, [x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], [0, -1, 0], color);
    addQuad(target, [x0, y0, z0], [x0, y1, z0], [x0, y1, z1], [x0, y0, z1], [1, 0, 0], color);
    addQuad(target, [x1, y0, z1], [x1, y1, z1], [x1, y1, z0], [x1, y0, z0], [-1, 0, 0], color);
    addQuad(target, [x0, y0, z1], [x0, y1, z1], [x1, y1, z1], [x1, y0, z1], [0, 0, -1], color);
    addQuad(target, [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z0], [0, 0, 1], color);
  }

  function buildOpenShellGeometry() {
    const hx = CRATE.d / 2;
    const hy = CRATE.h / 2;
    const hz = CRATE.w / 2;
    const t = 0.03;
    const wood = [1, 1, 1];
    const dark = [0.16, 0.12, 0.09];
    const cut = [0.78, 0.65, 0.5];
    const target = { positions: [], normals: [], uvs: [], colors: [] };
    /* outer boards, no +x face: that is the pried-open front */
    addQuad(target, [-hx, -hy, -hz], [hx, -hy, -hz], [hx, -hy, hz], [-hx, -hy, hz], [0, -1, 0], wood);
    addQuad(target, [-hx, hy, hz], [hx, hy, hz], [hx, hy, -hz], [-hx, hy, -hz], [0, 1, 0], wood);
    addQuad(target, [-hx, -hy, hz], [-hx, hy, hz], [-hx, hy, -hz], [-hx, -hy, -hz], [-1, 0, 0], wood);
    addQuad(target, [-hx, -hy, -hz], [-hx, hy, -hz], [hx, hy, -hz], [hx, -hy, -hz], [0, 0, -1], wood);
    addQuad(target, [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz], [-hx, -hy, hz], [0, 0, 1], wood);
    /* dark inner lining faces (normals point into the cavity) */
    addQuad(target, [-hx + t, -hy + t, hz - t], [hx - t, -hy + t, hz - t], [hx - t, -hy + t, -hz + t], [-hx + t, -hy + t, -hz + t], [0, 1, 0], dark);
    addQuad(target, [-hx + t, hy - t, -hz + t], [hx - t, hy - t, -hz + t], [hx - t, hy - t, hz - t], [-hx + t, hy - t, hz - t], [0, -1, 0], dark);
    addQuad(target, [-hx + t, -hy + t, -hz + t], [-hx + t, hy - t, -hz + t], [-hx + t, hy - t, hz - t], [-hx + t, -hy + t, hz - t], [1, 0, 0], dark);
    addQuad(target, [hx - t, -hy + t, -hz + t], [hx - t, hy - t, -hz + t], [hx - t, hy - t, hz - t], [hx - t, -hy + t, hz - t], [-1, 0, 0], dark);
    /* thin cut edges around the open front (the box was pried open) */
    addQuad(target, [hx, hy, -hz], [hx, hy, hz], [hx, hy - t, hz], [hx, hy - t, -hz], [1, 0, 0], cut);
    addQuad(target, [hx, -hy + t, hz], [hx, -hy + t, -hz], [hx, -hy, -hz], [hx, -hy, hz], [1, 0, 0], cut);
    addQuad(target, [hx, -hy + t, -hz], [hx, hy - t, -hz], [hx, hy, -hz], [hx, -hy, -hz], [1, 0, 0], cut);
    addQuad(target, [hx, -hy, hz], [hx, hy, hz], [hx, hy - t, hz], [hx, -hy + t, hz], [1, 0, 0], cut);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(target.positions, 3));
    geometry.setAttribute("normal", new THREE.Float32BufferAttribute(target.normals, 3));
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(target.uvs, 2));
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(target.colors, 3));
    return geometry;
  }

  function openBoxLocalPosition(boxIndex, out) {
    /* 8 chocolate boxes as 2x2x2 inside the crate; boxIndex = layer*4 + bx*2 + bz */
    const layer = boxIndex >= 4 ? 1 : 0;
    const rem = boxIndex % 4;
    const bx = rem >= 2 ? 1 : 0;
    const bz = rem % 2;
    out.set(
      (bx === 0 ? -1 : 1) * (BOX.d / 2 + 0.0025),
      -CRATE.h / 2 + 0.03 + BOX.h / 2 + layer * (BOX.h + 0.005),
      (bz === 0 ? -1 : 1) * (BOX.w / 2 + 0.0025)
    );
    return out;
  }

  function hideInstancedSlot(mesh, index) {
    dummy.position.set(0, -80, 0);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(0.001, 0.001, 0.001);
    dummy.updateMatrix();
    mesh.setMatrixAt(index, dummy.matrix);
  }

  function buildOpenVisuals() {
    const shellGeometry = buildOpenShellGeometry();
    const shellMap = repeatedTexture("wood", 1, 1);
    const shellMaterial = shellMap
      ? new THREE.MeshLambertMaterial({ map: shellMap, vertexColors: true })
      : new THREE.MeshLambertMaterial({ vertexColors: true });
    openShellMesh = new THREE.InstancedMesh(shellGeometry, shellMaterial, OPEN_SHELL_CAP);
    openShellMesh.name = "openCrateShells";
    openShellMesh.userData.type = "occluder";
    openShellMesh.userData.occluder = "shell";
    openShellMesh.frustumCulled = false;
    openShellMesh.visible = false;
    openShellMesh.count = 0;
    /* RAYCAST STAYS ENABLED on purpose (docs/12 §5): the shell's back/side/top
     * walls are the pick-occlusion that stops inner crates stealing the hit. */
    scene.add(openShellMesh);

    openBoxesMesh = new THREE.InstancedMesh(geoBox(BOX.d, BOX.h, BOX.w), materialOf("chocolateBox"), OPEN_BOX_CAP);
    openBoxesMesh.name = "openCrateBoxes";
    openBoxesMesh.userData.type = "crate-box";
    openBoxesMesh.userData.instancedOpenBoxes = true;
    openBoxesMesh.frustumCulled = false;
    openBoxesMesh.visible = false;
    openBoxesMesh.count = 0;
    const color = new THREE.Color();
    for (let i = 0; i < OPEN_BOX_CAP; i += 1) {
      const shade = 0.88 + ((i * 29) % 13) / 100;
      color.setRGB(shade, shade * 0.96, shade * 0.9);
      openBoxesMesh.setColorAt(i, color);
      hideInstancedSlot(openBoxesMesh, i);
    }
    openBoxesMesh.instanceMatrix.needsUpdate = true;
    if (openBoxesMesh.instanceColor) openBoxesMesh.instanceColor.needsUpdate = true;
    scene.add(openBoxesMesh);

    /* pooled side panels: scripted ballistic toss + fade, never a physics engine */
    panels = [];
    const panelGeometry = geoBox(0.03, CRATE.h - 0.06, CRATE.w - 0.04);
    for (let i = 0; i < PANEL_POOL; i += 1) {
      const material = clonedMaterial("woodDark", { transparent: true, opacity: 1, depthWrite: false });
      const mesh = new THREE.Mesh(panelGeometry, material);
      mesh.name = "tossPanel" + i;
      mesh.visible = false;
      mesh.raycast = () => {};
      mesh.renderOrder = 3;
      scene.add(mesh);
      panels.push({
        mesh,
        material,
        active: false,
        age: 0,
        velocity: new THREE.Vector3(),
        spin: new THREE.Vector3(),
      });
    }
  }

  function syncOpenVisuals() {
    if (!openShellMesh || !openBoxesMesh) return;
    let shellCount = 0;
    openShellMap = [];
    for (const index of openCrates) {
      if (!(pile[index] > 0) || crateFadeByIndex[index]) continue;
      if (shellCount >= OPEN_SHELL_CAP) break;
      const center = centers[index];
      dummy.position.set(center.x, center.y, center.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      openShellMesh.setMatrixAt(shellCount, dummy.matrix);
      openShellMap[shellCount] = index;
      shellCount += 1;
    }
    for (let i = shellCount; i < OPEN_SHELL_CAP; i += 1) hideInstancedSlot(openShellMesh, i);
    openShellMesh.count = shellCount;
    openShellMesh.visible = shellCount > 0;
    openShellMesh.instanceMatrix.needsUpdate = true;
    openShellInstances = shellCount;

    let boxCount = 0;
    openBoxCrateList = [];
    openBoxIndexList = [];
    for (const index of openCrates) {
      const boxesLeft = clamp(pile[index] || 0, 0, BOXES_PER_CRATE);
      if (boxesLeft <= 0) continue;
      const center = centers[index];
      for (let boxIndex = 0; boxIndex < boxesLeft && boxCount < OPEN_BOX_CAP; boxIndex += 1) {
        openBoxLocalPosition(boxIndex, tmpVec);
        dummy.position.set(center.x + tmpVec.x, center.y + tmpVec.y, center.z + tmpVec.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        openBoxesMesh.setMatrixAt(boxCount, dummy.matrix);
        openBoxCrateList[boxCount] = index;
        openBoxIndexList[boxCount] = boxIndex;
        boxCount += 1;
      }
    }
    for (let i = boxCount; i < OPEN_BOX_CAP; i += 1) hideInstancedSlot(openBoxesMesh, i);
    openBoxesMesh.count = boxCount;
    openBoxesMesh.visible = boxCount > 0;
    openBoxesMesh.instanceMatrix.needsUpdate = true;
    openBoxInstances = boxCount;
    openVisualDirty = false;
  }

  function boxFromOpenInstance(instanceId) {
    if (!Number.isInteger(instanceId) || instanceId < 0 || instanceId >= openBoxCrateList.length) return null;
    const crateIndex = openBoxCrateList[instanceId];
    const boxIndex = openBoxIndexList[instanceId];
    if (!Number.isInteger(crateIndex) || !Number.isInteger(boxIndex)) return null;
    return { crateIndex, boxIndex };
  }

  /* Toss one pooled side panel for a crate that just opened. Scripted ballistic
   * arc + rotation, then fade and recycle (no physics engine). */
  function tossPanelsForOpen(index) {
    if (!built || !Number.isInteger(index) || index < 0 || index >= cells.length) return false;
    if (!(pile[index] > 0)) return false;
    if (!panels.length) return false;
    let panel = null;
    for (const entry of panels) {
      if (!entry.active) {
        panel = entry;
        break;
      }
    }
    if (!panel) {
      panel = panels[0];
      let age = -1;
      for (const entry of panels) {
        if (entry.active && entry.age > age) {
          age = entry.age;
          panel = entry;
        }
      }
    }
    if (!panel) return false;
    const center = centers[index];
    panel.active = true;
    panel.age = 0;
    panel.mesh.visible = true;
    panel.mesh.position.set(center.x + CRATE.d / 2 + 0.03, center.y + 0.02, center.z);
    panel.mesh.rotation.set(0, 0, 0);
    panel.velocity.set(1.2 + Math.random() * 0.9, 1.4 + Math.random() * 0.9, (Math.random() - 0.5) * 0.8);
    panel.spin.set((Math.random() - 0.5) * 7, (Math.random() - 0.5) * 11, (Math.random() - 0.5) * 7);
    panel.material.opacity = 1;
    return true;
  }

  function updatePanels(dt) {
    if (!panels.length) return;
    const tossSeconds = PANEL_TOSS_MS / 1000;
    const fadeSeconds = PANEL_FADE_MS / 1000;
    let active = 0;
    for (const panel of panels) {
      if (!panel.active) continue;
      active += 1;
      panel.age += dt;
      const mesh = panel.mesh;
      if (mesh.position.y > 0.032) {
        panel.velocity.y -= 9.8 * dt;
        mesh.position.addScaledVector(panel.velocity, dt);
        mesh.rotation.x += panel.spin.x * dt;
        mesh.rotation.y += panel.spin.y * dt;
        mesh.rotation.z += panel.spin.z * dt;
        if (mesh.position.y <= 0.032) {
          mesh.position.y = 0.032;
          panel.velocity.y = Math.abs(panel.velocity.y) * 0.26;
          panel.velocity.x *= 0.45;
          panel.velocity.z *= 0.45;
          panel.spin.multiplyScalar(0.35);
        }
      } else {
        panel.velocity.y -= 9.8 * dt;
        panel.velocity.multiplyScalar(Math.max(0, 1 - dt * 5));
        mesh.position.addScaledVector(panel.velocity, dt);
        if (mesh.position.y < 0.032) {
          mesh.position.y = 0.032;
          panel.velocity.y = 0;
          panel.velocity.x *= 0.8;
          panel.velocity.z *= 0.8;
        }
        mesh.rotation.x += panel.spin.x * dt * 0.2;
        mesh.rotation.z += panel.spin.z * dt * 0.2;
      }
      if (panel.age > tossSeconds) {
        panel.material.opacity = Math.max(0, 1 - (panel.age - tossSeconds) / fadeSeconds);
        panel.material.transparent = true;
      }
      if (panel.age >= tossSeconds + fadeSeconds) {
        panel.active = false;
        panel.mesh.visible = false;
        panel.material.opacity = 1;
      }
    }
    panelActiveCount = active;
  }

  /* pending returns/additions hidden from their instance until they land */
  const pendingPileBits = Object.create(null);

  /* ------------------------------------------------------------------ *
   * build: 5 closed table chocolate boxes (body + lid, real size)
   * ------------------------------------------------------------------ */

  const BOX_LID_H = 0.028;

  function closedBodyPose(slot, outPos) {
    outPos.set(TABLE_SLOTS[slot].x, tableTop() + BOX.h / 2 + 0.001, TABLE_SLOTS[slot].z);
    return outPos;
  }

  function closedLidPose(slot, outPos) {
    outPos.set(TABLE_SLOTS[slot].x, tableTop() + BOX.h + BOX_LID_H / 2 + 0.001, TABLE_SLOTS[slot].z);
    return outPos;
  }

  /* Body tipping about the front (player-side) bottom edge; the mouth ends up
   * just above table height, so the 60 chocolates pour forward onto the heap. */
  function pourBodyPose(slot, tilt, slide, outPos, outQuat) {
    const cos = Math.cos(tilt);
    const sin = Math.sin(tilt);
    const ry = (BOX.h / 2) * cos - (BOX.d / 2) * sin;
    const rz = (BOX.h / 2) * sin + (BOX.d / 2) * cos;
    outPos.set(TABLE_SLOTS[slot].x, tableTop() + ry, TABLE_SLOTS[slot].z - BOX.d / 2 + rz + slide);
    outQuat.setFromAxisAngle(axisX, tilt);
  }

  function pourLidPose(slot, tilt, lidOpen, slide, outPos, outQuat) {
    const cos = Math.cos(tilt);
    const sin = Math.sin(tilt);
    const hingeY = tableTop() + BOX.h * cos - BOX.d * sin;
    const hingeZ = TABLE_SLOTS[slot].z - BOX.d / 2 + BOX.h * sin + BOX.d * cos + slide;
    const total = tilt + lidOpen;
    const c = Math.cos(total);
    const s = Math.sin(total);
    outPos.set(TABLE_SLOTS[slot].x, hingeY + 0.014 * c + (BOX.d / 2) * s, hingeZ + 0.014 * s - (BOX.d / 2) * c);
    outQuat.setFromAxisAngle(axisX, total);
  }

  function emptyBodyPose(slot, outPos, outQuat) {
    outPos.set(
      TABLE_SLOTS[slot].x,
      tableTop() + BOX.d / 2,
      TABLE_SLOTS[slot].z + POUR_REST_SLIDE - (BOX.d + BOX.h) / 2
    );
    outQuat.setFromAxisAngle(axisX, Math.PI / 2);
  }

  function setBoxType(slot, type) {
    const box = tableBoxes[slot];
    if (!box) return;
    box.body.userData.type = type;
    box.lid.userData.type = type;
    if (type === "occluder") {
      box.body.userData.occluder = "empty-box";
      box.lid.userData.occluder = "empty-box";
    } else {
      delete box.body.userData.occluder;
      delete box.lid.userData.occluder;
    }
  }

  function setClosedBox(slot) {
    const box = tableBoxes[slot];
    if (!box) return;
    closedBodyPose(slot, box.body.position);
    box.body.quaternion.set(0, 0, 0, 1);
    box.body.scale.set(1, 1, 1);
    closedLidPose(slot, box.lid.position);
    box.lid.quaternion.set(0, 0, 0, 1);
    box.lid.scale.set(1, 1, 1);
    box.body.visible = true;
    box.lid.visible = true;
    box.bodyMat.opacity = 1;
    box.bodyMat.transparent = false;
    box.bodyMat.depthWrite = true;
    box.mode = "closed";
    setBoxType(slot, "table-box");
  }

  function setEmptyBox(slot) {
    const box = tableBoxes[slot];
    if (!box) return;
    emptyBodyPose(slot, box.body.position, box.body.quaternion);
    box.body.scale.set(1, 1, 1);
    box.body.visible = true;
    box.lid.visible = false;
    box.mode = "empty";
    setBoxType(slot, "occluder");
  }

  function hideTableBox(slot) {
    const box = tableBoxes[slot];
    if (!box) return;
    box.body.visible = false;
    box.lid.visible = false;
    box.mode = "hidden";
  }

  function buildTableBoxes() {
    tableBoxes = [];
    emptyBoxMatHomes = [];
    for (let slot = 0; slot < 5; slot += 1) {
      const material = clonedMaterial("chocolateBox", { transparent: true, opacity: 1, depthWrite: true });
      const body = new THREE.Mesh(geoBox(BOX.w, BOX.h, BOX.d), material);
      body.name = "tableBoxBody" + slot;
      body.userData.type = "table-box";
      body.userData.slot = slot;
      body.visible = false;
      scene.add(body);
      const lid = new THREE.Mesh(geoBox(BOX.w, BOX_LID_H, BOX.d), material);
      lid.name = "tableBoxLid" + slot;
      lid.userData.type = "table-box";
      lid.userData.slot = slot;
      lid.visible = false;
      scene.add(lid);
      tableBoxes.push({
        slot,
        body,
        lid,
        bodyMat: material,
        mode: "hidden",
      });
      emptyBoxMatHomes.push({ transparent: material.transparent, depthWrite: material.depthWrite });
    }
  }

  function syncTableBoxes(dt) {
    for (let slot = 0; slot < 5; slot += 1) {
      const box = tableBoxes[slot];
      if (!box) continue;
      if (pouring[slot] || placingSlots[slot]) continue;
      const entry = tableData[slot];
      const heapEntry = pileData[slot];
      if (entry) {
        if (box.mode !== "closed") setClosedBox(slot);
        emptyBoxFadeAge[slot] = 0;
        emptyBoxFadeDone[slot] = false;
      } else if (heapEntry) {
        if (box.mode !== "empty" && box.mode !== "fading") setEmptyBox(slot);
        /* 0.8 s fade once that heap has been emptied (never on first pour) */
        if (heapEntry.count <= 0) {
          if (!emptyBoxFadeDone[slot]) {
            emptyBoxFadeAge[slot] += dt;
            const k = clamp(emptyBoxFadeAge[slot] / (EMPTY_BOX_FADE_MS / 1000), 0, 1);
            box.body.visible = k < 1;
            box.bodyMat.transparent = true;
            box.bodyMat.depthWrite = false;
            box.bodyMat.opacity = 1 - k;
            box.mode = "fading";
            if (k >= 1) {
              emptyBoxFadeDone[slot] = true;
              box.mode = "hidden";
              box.bodyMat.opacity = 1;
              box.bodyMat.transparent = false;
              box.bodyMat.depthWrite = true;
            }
          } else {
            box.body.visible = false;
          }
        } else {
          emptyBoxFadeAge[slot] = 0;
          emptyBoxFadeDone[slot] = false;
          if (box.bodyMat.opacity !== 1) {
            box.bodyMat.opacity = 1;
            box.bodyMat.transparent = false;
            box.bodyMat.depthWrite = true;
          }
          box.body.visible = true;
          if (box.mode === "fading" || box.mode === "hidden") {
            setEmptyBox(slot);
            box.mode = "empty";
          }
        }
      } else {
        hideTableBox(slot);
        emptyBoxFadeAge[slot] = 0;
        emptyBoxFadeDone[slot] = false;
      }
    }
  }

  /* ------------------------------------------------------------------ *
   * build: tabletop heaps — ONE InstancedMesh (cap 300), 60 deterministic
   * heap slots per pile, remove/add a bit without re-laying-out the rest.
   * ------------------------------------------------------------------ */

  const HEAP_GRIDS = [
    [4, 3], // 12
    [4, 3], // 11 (one corner missing)
    [4, 3], // 10 (two removed)
    [3, 3], // 9
    [4, 2], // 8
    [3, 2], // 6
    [2, 2], // 4
  ];
  const HEAP_STEP_X = WRAP.w + 0.006;
  const HEAP_STEP_Z = WRAP.d + 0.006;
  const HEAP_STEP_Y = WRAP.h + 0.002;

  function buildHeapLayout(seed) {
    const entries = new Array(PILE_HEAP.perPile);
    let bit = 0;
    for (let layer = 0; layer < PILE_HEAP.layers.length; layer += 1) {
      const count = PILE_HEAP.layers[layer];
      const grid = HEAP_GRIDS[layer] || [1, 1];
      const cols = grid[0];
      for (let j = 0; j < count && bit < PILE_HEAP.perPile; j += 1) {
        const col = j % cols;
        const row = Math.floor(j / cols);
        const jitterX = (seededUnit(seed, bit, 1) - 0.5) * 0.014;
        const jitterZ = (seededUnit(seed, bit, 2) - 0.5) * 0.014;
        const rot = (seededUnit(seed, bit, 3) - 0.5) * 0.16;
        entries[bit] = {
          x: (col - (cols - 1) / 2) * HEAP_STEP_X + jitterX,
          y: WRAP.h / 2 + layer * HEAP_STEP_Y + 0.001,
          z: (row - (count > cols ? Math.floor((count - 1) / cols) / 2 : 0)) * HEAP_STEP_Z + jitterZ,
          rot,
        };
        bit += 1;
      }
    }
    for (let i = bit; i < PILE_HEAP.perPile; i += 1) entries[i] = { x: 0, y: WRAP.h / 2, z: 0, rot: 0 };
    return { seed, seedValue: seed, entries };
  }

  function heapEntryOf(slot, bit) {
    const layout = heapLayouts[slot];
    if (!layout || !layout.entries[bit]) return null;
    return layout.entries[bit];
  }

  function heapWorldPosition(slot, bit, out) {
    const entry = heapEntryOf(slot, bit);
    const layout = entry || { x: 0, y: WRAP.h / 2, z: 0 };
    out.set(
      TABLE_SLOTS[slot].x + layout.x,
      tableTop() + layout.y,
      TABLE_SLOTS[slot].z + PILE_OFFSET_Z + layout.z
    );
    return out;
  }

  function buildPiles() {
    pileMesh = new THREE.InstancedMesh(geoBox(WRAP.w, WRAP.h, WRAP.d), materialOf("wrappedChocolate"), PILE_HEAP_CAP);
    pileMesh.name = "tablePiles";
    pileMesh.userData.type = "pile-chocolate";
    pileMesh.frustumCulled = false;
    for (let i = 0; i < PILE_HEAP_CAP; i += 1) hideInstancedSlot(pileMesh, i);
    pileMesh.instanceMatrix.needsUpdate = true;
    scene.add(pileMesh);
    pileInstances = 0;
    pileDirty = true;
  }

  function pileFromInstance(instanceId) {
    if (!Number.isInteger(instanceId) || instanceId < 0 || instanceId >= PILE_HEAP_CAP) return null;
    const slot = Math.floor(instanceId / PILE_HEAP.perPile);
    if (slot < 0 || slot >= 5) return null;
    return { slot, bit: instanceId % PILE_HEAP.perPile };
  }

  function syncPiles() {
    if (!pileMesh) return;
    let shown = 0;
    for (let slot = 0; slot < 5; slot += 1) {
      if (pouring[slot]) continue; // the pour animation owns these instances
      const heapEntry = pileData[slot];
      const bitsPresent = heapEntry ? heapEntry.bits : null;
      for (let bit = 0; bit < PILE_HEAP.perPile; bit += 1) {
        const instance = slot * PILE_HEAP.perPile + bit;
        const available =
          !!bitsPresent &&
          bitsPresent.indexOf(bit) >= 0 &&
          !pendingPileBits[instance];
        if (!available) {
          hideInstancedSlot(pileMesh, instance);
          continue;
        }
        const entry = heapEntryOf(slot, bit);
        if (!entry) {
          hideInstancedSlot(pileMesh, instance);
          continue;
        }
        dummy.position.set(
          TABLE_SLOTS[slot].x + entry.x,
          tableTop() + entry.y,
          TABLE_SLOTS[slot].z + PILE_OFFSET_Z + entry.z
        );
        dummy.rotation.set(0, entry.rot, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        pileMesh.setMatrixAt(instance, dummy.matrix);
        shown += 1;
      }
    }
    pileMesh.instanceMatrix.needsUpdate = true;
    pileMesh.visible = shown > 0;
    pileInstances = shown;
    pileDirty = false;
  }

  function setPileBits(slot, bits, seed) {
    if (!built || !Number.isInteger(slot) || slot < 0 || slot >= 5) return false;
    const normalized = normalizeBits(bits, PILE_HEAP.perPile);
    const nextSeed = isNum(seed) ? Math.floor(seed) : pileData[slot] ? pileData[slot].seed : (slot + 1) * 7919;
    if (!heapLayouts[slot] || heapLayouts[slot].seed !== nextSeed) heapLayouts[slot] = buildHeapLayout(nextSeed);
    pileData[slot] = { seed: nextSeed, bits: normalized, count: normalized.length };
    pouring[slot] = false;
    delete pourStates[slot];
    pileDirty = true;
    syncPiles();
    return true;
  }

  function getPileState(slot) {
    if (!Number.isInteger(slot) || slot < 0 || slot >= 5) return null;
    const entry = pileData[slot];
    if (!entry) return { slot, present: false, count: 0, seed: 0, bits: [] };
    return { slot, present: true, count: entry.count, seed: entry.seed, bits: entry.bits.slice() };
  }

  function isSlotPouring(slot) {
    return !!pouring[slot];
  }

  function getPourState(slot) {
    if (!Number.isInteger(slot) || slot < 0 || slot >= 5) return null;
    const entry = pourStates[slot];
    if (!entry || !pouring[slot]) return { slot, pouring: false, progress: 0, duration: 0 };
    const progress = clamp((entry.age * 1000) / Math.max(1, entry.duration), 0, 1);
    return { slot, pouring: true, progress, duration: entry.duration, seed: entry.seed };
  }

  /* ------------------------------------------------------------------ *
   * build: tear pad — real 0.60 x 0.45 pad + ONE InstancedMesh of wrapped
   * chocolates (3x4, real size, raycast target per pad slot)
   * ------------------------------------------------------------------ */

  function padSlotPosition(slot, out) {
    const col = slot % PAD_COLS;
    const row = Math.floor(slot / PAD_COLS);
    out.set(
      TEAR_PAD_SPOT.x + (col - (PAD_COLS - 1) / 2) * PAD_COL_STEP,
      tableTop() + PAD.h + WRAP.h / 2 + 0.002,
      TEAR_PAD_SPOT.z + (row - (PAD_ROWS - 1) / 2) * PAD_ROW_STEP
    );
    return out;
  }

  function buildTearPad() {
    tearPadGroup = new THREE.Group();
    tearPadGroup.name = "tearPad";
    tearPadGroup.position.set(TEAR_PAD_SPOT.x, tableTop(), TEAR_PAD_SPOT.z);
    tearPadGroup.userData.type = "tear-pad";

    tearPadBase = new THREE.Mesh(geoBox(PAD.w, PAD.h, PAD.d), materialOf("felt"));
    tearPadBase.position.y = PAD.h / 2;
    tearPadBase.userData.type = "tear-pad";
    tearPadBase.userData.id = "tear-pad";
    tearPadGroup.add(tearPadBase);

    padSurface = new THREE.Mesh(geoBox(PAD.w - 0.06, 0.006, PAD.d - 0.06), materialOf("boxLiner"));
    padSurface.position.y = PAD.h + 0.004;
    padSurface.userData.type = "tear-pad";
    padSurface.raycast = () => {};
    tearPadGroup.add(padSurface);

    /* low stitched rim so the pad reads as a work tray */
    const rim = new THREE.InstancedMesh(geoBox(1, 1, 1), materialOf("felt"), 4);
    const rimSpecs = [
      { x: 0, z: PAD.d / 2 - 0.012, sx: PAD.w, sz: 0.024, sy: 0.045 },
      { x: 0, z: -PAD.d / 2 + 0.012, sx: PAD.w, sz: 0.024, sy: 0.045 },
      { x: PAD.w / 2 - 0.012, z: 0, sx: 0.024, sz: PAD.d, sy: 0.045 },
      { x: -PAD.w / 2 + 0.012, z: 0, sx: 0.024, sz: PAD.d, sy: 0.045 },
    ];
    for (let i = 0; i < rimSpecs.length; i += 1) {
      const spec = rimSpecs[i];
      dummy.position.set(spec.x, 0.028, spec.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(spec.sx, spec.sy, spec.sz);
      dummy.updateMatrix();
      rim.setMatrixAt(i, dummy.matrix);
    }
    rim.instanceMatrix.needsUpdate = true;
    rim.raycast = () => {};
    rim.userData.type = "tear-pad";
    tearPadGroup.add(rim);
    scene.add(tearPadGroup);

    padMesh = new THREE.InstancedMesh(geoBox(WRAP.w, WRAP.h, WRAP.d), materialOf("wrappedChocolate"), PAD_CAP);
    padMesh.name = "tearPadChocolates";
    padMesh.userData.type = "wrapped-chocolate";
    padMesh.frustumCulled = false;
    for (let i = 0; i < PAD_CAP; i += 1) hideInstancedSlot(padMesh, i);
    padMesh.instanceMatrix.needsUpdate = true;
    scene.add(padMesh);
  }

  function padSlotFromInstance(instanceId) {
    if (!Number.isInteger(instanceId) || instanceId < 0 || instanceId >= PAD_CAP) return -1;
    if (!padSlotSet[instanceId]) return -1;
    if (padIncoming[instanceId] || padAnimating[instanceId]) return -1;
    return instanceId;
  }

  function syncPad() {
    if (!padMesh) return;
    let shown = 0;
    for (let i = 0; i < PAD_CAP; i += 1) {
      const visible = !!padSlotSet[i] && !padIncoming[i] && !padAnimating[i];
      if (!visible) {
        hideInstancedSlot(padMesh, i);
        continue;
      }
      padSlotPosition(i, tmpVec);
      dummy.position.copy(tmpVec);
      dummy.rotation.set(0, (i % 2 === 0 ? 1 : -1) * 0.06, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      padMesh.setMatrixAt(i, dummy.matrix);
      shown += 1;
    }
    padMesh.instanceMatrix.needsUpdate = true;
    padMesh.visible = shown > 0;
    padInstances = shown;
  }

  function setPadSlots(slots) {
    if (!built) return false;
    const next = [];
    if (Array.isArray(slots)) {
      for (const value of slots) {
        const slot = Math.floor(Number(value));
        if (slot >= 0 && slot < PAD_CAP && next.indexOf(slot) < 0) next.push(slot);
      }
    } else {
      const count = clamp(Math.floor(Number(slots) || 0), 0, PAD_CAP);
      for (let i = 0; i < count; i += 1) next.push(i);
    }
    next.sort((a, b) => a - b);
    /* keep slots that are still animating in the visual model (no pop) */
    padSlots = next;
    rebuildPadSet();
    syncPad();
    return true;
  }

  function setPadCount(n) {
    const count = clamp(Math.floor(Number(n) || 0), 0, PAD_CAP);
    const slots = [];
    for (let i = 0; i < count; i += 1) slots.push(i);
    return setPadSlots(slots);
  }

  function getPadState() {
    return { slots: padSlots.slice(), wrapped: padSlots.length, capacity: PAD_CAP, visible: padInstances };
  }

  function getTearPadObject() {
    return tearPadGroup;
  }

  function getTearPadPosition() {
    if (!tearPadGroup) return null;
    return { x: tearPadGroup.position.x, y: tearPadGroup.position.y, z: tearPadGroup.position.z };
  }

  /* ------------------------------------------------------------------ *
   * build: tray + 24 bare chocolates (6x4 in the real 1.14 x 0.44 tray)
   * ------------------------------------------------------------------ */

  function trayLocalPosition(index, out) {
    const col = index % TRAY_COLS;
    const row = Math.floor(index / TRAY_COLS);
    out.set((col - (TRAY_COLS - 1) / 2) * TRAY_COL_STEP, FOOD_TRAY_Y, (row - (TRAY_ROWS - 1) / 2) * TRAY_ROW_STEP);
    return out;
  }

  function trayWorldPosition(index, out) {
    trayLocalPosition(index, out);
    out.x += trayGroup.position.x;
    out.y += trayGroup.position.y;
    out.z += trayGroup.position.z;
    return out;
  }

  function buildTray() {
    trayGroup = new THREE.Group();
    trayGroup.name = "tray";
    trayGroup.position.set(TRAY_SPOT.x, tableTop(), TRAY_SPOT.z);
    trayGroup.userData.type = "tray";
    trayGroup.userData.draggable = false;

    trayBase = new THREE.Mesh(geoBox(TRAY.w, 0.035, TRAY.d), materialOf("steel"));
    trayBase.position.y = 0.0175;
    trayGroup.add(trayBase);

    const liner = new THREE.Mesh(geoBox(TRAY.w - 0.06, 0.008, TRAY.d - 0.06), materialOf("interior"));
    liner.position.y = 0.039;
    trayGroup.add(liner);

    const rim = new THREE.InstancedMesh(geoBox(1, 1, 1), materialOf("steel"), 4);
    const rimSpecs = [
      { x: 0, z: TRAY.d / 2 - 0.01, sx: TRAY.w, sz: 0.02 },
      { x: 0, z: -TRAY.d / 2 + 0.01, sx: TRAY.w, sz: 0.02 },
      { x: TRAY.w / 2 - 0.01, z: 0, sx: 0.02, sz: TRAY.d },
      { x: -TRAY.w / 2 + 0.01, z: 0, sx: 0.02, sz: TRAY.d },
    ];
    for (let i = 0; i < rimSpecs.length; i += 1) {
      const spec = rimSpecs[i];
      dummy.position.set(spec.x, 0.0575, spec.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(spec.sx, 0.035, spec.sz);
      dummy.updateMatrix();
      rim.setMatrixAt(i, dummy.matrix);
    }
    rim.instanceMatrix.needsUpdate = true;
    rim.raycast = () => {};
    trayGroup.add(rim);

    trayHitObjects = [trayBase, liner, rim];
    for (const mesh of trayHitObjects) {
      mesh.userData.type = "tray";
      mesh.userData.id = "tray";
    }
    scene.add(trayGroup);

    trayChocoMesh = new THREE.InstancedMesh(geoBox(CHOCO.w, CHOCO.h, CHOCO.d), materialOf("chocolate"), TRAY_CAP);
    trayChocoMesh.name = "trayChocolates";
    trayChocoMesh.frustumCulled = false;
    trayChocoMesh.raycast = () => {};
    for (let i = 0; i < TRAY_CAP; i += 1) hideInstancedSlot(trayChocoMesh, i);
    trayChocoMesh.instanceMatrix.needsUpdate = true;
    scene.add(trayChocoMesh);
  }

  function visibleTrayCount() {
    return clamp(trayTarget - trayPending, 0, TRAY_CAP);
  }

  function syncTray() {
    if (!trayChocoMesh) return;
    const shown = visibleTrayCount();
    for (let i = 0; i < TRAY_CAP; i += 1) {
      if (i >= shown) {
        hideInstancedSlot(trayChocoMesh, i);
        continue;
      }
      trayLocalPosition(i, tmpVec);
      dummy.position.copy(tmpVec);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      trayChocoMesh.setMatrixAt(i, dummy.matrix);
    }
    trayChocoMesh.instanceMatrix.needsUpdate = true;
    trayChocoMesh.visible = shown > 0;
    trayChocoMesh.position.set(trayGroup.position.x, trayGroup.position.y, trayGroup.position.z);
    trayChocoMesh.rotation.set(0, 0, 0);
    trayInstances = shown;
  }

  function setTrayCount(n) {
    if (!built) return false;
    trayTarget = clamp(Math.floor(Number(n) || 0), 0, TRAY_CAP);
    if (trayPending > trayTarget) trayPending = trayTarget;
    syncTray();
    return true;
  }

  /* ------------------------------------------------------------------ *
   * build: held chocolate boxes (camera lower area, real size, 0-3)
   * ------------------------------------------------------------------ */

  let heldScale = 1;
  let heldBobPhase = 0;

  function heldCameraOffset(out, count) {
    out.set(-0.34, -0.28 - Math.max(0, count - 1) * 0.05, -0.62);
    return out;
  }

  function buildHeldBoxes() {
    heldGroup = new THREE.Group();
    heldGroup.name = "heldBoxes";
    heldGroup.visible = false;
    heldMesh = new THREE.InstancedMesh(geoBox(BOX.w, BOX.h, BOX.d), materialOf("chocolateBox"), HELD_BOX_CAP);
    heldMesh.name = "heldBoxesMesh";
    heldMesh.frustumCulled = false;
    heldMesh.raycast = () => {};
    for (let i = 0; i < HELD_BOX_CAP; i += 1) {
      dummy.position.set((i % 2 === 0 ? 1 : -1) * 0.012, -i * (BOX.h + 0.008), i * 0.008);
      dummy.rotation.set(0, (i - 1) * 0.05, i % 2 === 0 ? 0.02 : -0.02);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      heldMesh.setMatrixAt(i, dummy.matrix);
    }
    heldMesh.instanceMatrix.needsUpdate = true;
    heldMesh.count = 0;
    heldGroup.add(heldMesh);
    scene.add(heldGroup);
  }

  function setHandCount(n) {
    handCount = clamp(Math.floor(Number(n) || 0), 0, HELD_BOX_CAP);
    if (heldMesh) heldMesh.count = handCount;
    if (heldGroup) heldGroup.visible = handCount > 0;
    return true;
  }

  function updateHeldBoxes(dt) {
    if (!heldGroup || !heldMesh) return;
    const camera = GW.world.camera;
    const count = clamp(handCount, 0, HELD_BOX_CAP);
    heldMesh.count = count;
    heldGroup.visible = count > 0;
    if (!camera || count <= 0) return;
    heldBobPhase += dt;
    heldScale += (1 - heldScale) * Math.min(1, dt * 10);
    const bob = Math.sin(heldBobPhase * 2.1) * 0.006;
    camera.updateMatrixWorld();
    heldCameraOffset(tmpVec, count);
    tmpVec.y += bob;
    heldGroup.position.copy(camera.position).add(tmpVec.applyQuaternion(camera.quaternion));
    heldGroup.quaternion.copy(camera.quaternion);
    heldGroup.scale.setScalar(heldScale);
    for (let i = 0; i < HELD_BOX_CAP; i += 1) {
      dummy.position.set((i % 2 === 0 ? 1 : -1) * 0.012, -i * (BOX.h + 0.008), i * 0.008);
      dummy.rotation.set(0, (i - 1) * 0.05, i % 2 === 0 ? 0.02 : -0.02);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      heldMesh.setMatrixAt(i, dummy.matrix);
    }
    heldMesh.instanceMatrix.needsUpdate = true;
  }

  function handScaleIn() {
    heldScale = 0.55;
    const container = heldGroup;
    if (!container) return;
    tween(scaled(TIMINGS.takeBox), (k) => {
      heldScale = 0.55 + 0.45 * k;
    }, null, "outCubic");
  }

  function getHeldState() {
    return {
      count: handCount,
      visible: !!(heldGroup && heldGroup.visible && handCount > 0),
      capacity: isNum(T.hand && T.hand.stackCapacity) ? T.hand.stackCapacity : 3,
      baseCapacity: isNum(T.hand && T.hand.baseCapacity) ? T.hand.baseCapacity : 1,
    };
  }

  /* ------------------------------------------------------------------ *
   * build: held-chocolate drag visual (camera lower area, never raycast)
   * ------------------------------------------------------------------ */

  function heldChocoOffset(out) {
    out.set(-0.1, -0.24, -0.46);
    return out;
  }

  function heldChocoLocal(index, out) {
    const col = index % 3;
    const row = Math.floor(index / 3);
    out.set((col - 1) * 0.2, -row * 0.055 - 0.015, row * 0.022);
    return out;
  }

  function buildHeldChocolate() {
    heldChocoGroup = new THREE.Group();
    heldChocoGroup.name = "heldChocolate";
    heldChocoGroup.visible = false;
    heldChocoMesh = new THREE.InstancedMesh(geoBox(WRAP.w, WRAP.h, WRAP.d), materialOf("wrappedChocolate"), HELD_CHOCO_CAP);
    heldChocoMesh.name = "heldChocolateMesh";
    heldChocoMesh.frustumCulled = false;
    heldChocoMesh.raycast = () => {};
    heldChocoMesh.count = 0;
    heldChocoGroup.add(heldChocoMesh);
    scene.add(heldChocoGroup);
  }

  function heldChocoWorldPosition(index, out) {
    const camera = GW.world.camera;
    if (!camera) {
      out.set(0, tableTop(), 0);
      return out;
    }
    camera.updateMatrixWorld();
    heldChocoOffset(tmpVec);
    heldChocoLocal(index, tmpStart);
    out.copy(tmpVec).add(tmpStart);
    out.applyQuaternion(camera.quaternion);
    out.add(camera.position);
    return out;
  }

  function updateHeldChocolate(dt) {
    if (!heldChocoGroup || !heldChocoMesh) return;
    const active = !!(dragInfo && dragInfo.active);
    const count = active ? clamp(dragInfo.count, 1, HELD_CHOCO_CAP) : 0;
    heldChocoMesh.count = count;
    heldChocoGroup.visible = count > 0;
    if (!active || count <= 0) return;
    const camera = GW.world.camera;
    if (!camera) {
      heldChocoGroup.visible = false;
      return;
    }
    heldBobPhase += dt;
    camera.updateMatrixWorld();
    /* 0-120 ms pickup: the held chocolates rise 6 cm and tilt into the carry pose */
    const pickupMs = Math.max(1, scaled(120));
    const pickup = EASE.outCubic(clamp(((elapsed - (dragInfo.beganAt || 0)) * 1000) / pickupMs, 0, 1));
    heldChocoOffset(tmpVec);
    tmpVec.y += Math.sin(heldBobPhase * 2.4) * 0.004 - (1 - pickup) * 0.06;
    heldChocoGroup.position.copy(camera.position).add(tmpVec.applyQuaternion(camera.quaternion));
    heldChocoGroup.quaternion.copy(camera.quaternion);
    for (let i = 0; i < count; i += 1) {
      heldChocoLocal(i, tmpVec);
      dummy.position.copy(tmpVec);
      dummy.rotation.set(
        (1 - pickup) * 0.5,
        (i % 3 - 1) * 0.05,
        ((i % 2 === 0 ? 1 : -1) * 0.04 + (1 - pickup) * 0.4)
      );
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      heldChocoMesh.setMatrixAt(i, dummy.matrix);
    }
    heldChocoMesh.instanceMatrix.needsUpdate = true;
  }

  /* ------------------------------------------------------------------ *
   * pooled flying chocolates / foil scraps (no per-flight meshes)
   * ------------------------------------------------------------------ */

  function createFlyPool(name, geometry, material, cap) {
    const mesh = new THREE.InstancedMesh(geometry, material, cap);
    mesh.name = name;
    mesh.frustumCulled = false;
    mesh.raycast = () => {};
    mesh.visible = false;
    for (let i = 0; i < cap; i += 1) hideInstancedSlot(mesh, i);
    mesh.instanceMatrix.needsUpdate = true;
    scene.add(mesh);
    const items = [];
    for (let i = 0; i < cap; i += 1) items.push({ active: false, pos: new THREE.Vector3(), quat: new THREE.Quaternion() });
    const pool = { name, mesh, items, cap, active: 0 };
    flyPools[name] = pool;
    return pool;
  }

  function acquireFlyPool(pool) {
    if (!pool) return -1;
    for (let i = 0; i < pool.cap; i += 1) {
      if (!pool.items[i].active) {
        pool.items[i].active = true;
        pool.active += 1;
        pool.mesh.visible = true;
        return i;
      }
    }
    return -1;
  }

  function releaseFlyPool(pool, index) {
    if (!pool || index < 0 || index >= pool.cap) return;
    const item = pool.items[index];
    if (!item.active) return;
    item.active = false;
    pool.active = Math.max(0, pool.active - 1);
    hideInstancedSlot(pool.mesh, index);
    pool.mesh.setMatrixAt(index, dummy.matrix);
    pool.mesh.instanceMatrix.needsUpdate = true;
    if (pool.active === 0) pool.mesh.visible = false;
  }

  function writeFlyPool(pool, index, position, quat, scale) {
    if (!pool || index < 0) return;
    dummy.position.copy(position);
    if (quat) dummy.quaternion.copy(quat);
    else dummy.quaternion.set(0, 0, 0, 1);
    const value = isNum(scale) ? scale : 1;
    dummy.scale.set(value, value, value);
    dummy.updateMatrix();
    pool.mesh.setMatrixAt(index, dummy.matrix);
    pool.mesh.instanceMatrix.needsUpdate = true;
    pool.mesh.visible = true;
  }

  function buildFlyPools() {
    flyPools = {};
    wrappedFlyMesh = null;
    bareFlyMesh = null;
    createFlyPool("wrappedFly", geoBox(WRAP.w, WRAP.h, WRAP.d), materialOf("wrappedChocolate"), WRAPPED_FLY_CAP);
    createFlyPool("bareFly", geoBox(CHOCO.w, CHOCO.h, CHOCO.d), materialOf("chocolate"), BARE_FLY_CAP);
    wrappedFlyMesh = flyPools.wrappedFly.mesh;
    bareFlyMesh = flyPools.bareFly.mesh;

    foilScrapMesh = new THREE.InstancedMesh(
      geoPlane(1, 0.55),
      clonedMaterial("foilBright", { transparent: true, opacity: 0.95, depthWrite: false, side: THREE.DoubleSide }),
      FOIL_SCRAP_CAP
    );
    foilScrapMesh.name = "foilScraps";
    foilScrapMesh.frustumCulled = false;
    foilScrapMesh.raycast = () => {};
    foilScrapMesh.visible = false;
    for (let i = 0; i < FOIL_SCRAP_CAP; i += 1) hideInstancedSlot(foilScrapMesh, i);
    foilScrapMesh.instanceMatrix.needsUpdate = true;
    scene.add(foilScrapMesh);
    scraps.length = 0;
    for (let i = 0; i < FOIL_SCRAP_CAP; i += 1) {
      scraps.push({
        active: false,
        age: 0,
        life: 0.7,
        position: new THREE.Vector3(),
        velocity: new THREE.Vector3(),
        rotation: new THREE.Euler(),
        spin: new THREE.Vector3(),
        scale: 0.05,
      });
    }
  }

  function spawnFoilScraps(position, seed) {
    if (!foilScrapMesh) return;
    let spawned = 0;
    for (let h = 0; h < 2; h += 1) {
      let item = null;
      for (const candidate of scraps) {
        if (!candidate.active) {
          item = candidate;
          break;
        }
      }
      if (!item) break;
      item.active = true;
      item.age = 0;
      item.life = 0.55 + seededUnit(seed, h, 21) * 0.25;
      item.position.copy(position);
      item.position.x += (h === 0 ? -1 : 1) * 0.04;
      item.position.y += 0.012;
      item.velocity.set(
        (h === 0 ? -1 : 1) * (0.4 + seededUnit(seed, h, 22) * 0.2),
        0.8 + seededUnit(seed, h, 23) * 0.35,
        (seededUnit(seed, h, 24) - 0.5) * 0.5
      );
      item.rotation.set(
        seededUnit(seed, h, 25) * Math.PI,
        seededUnit(seed, h, 26) * Math.PI,
        seededUnit(seed, h, 27) * Math.PI
      );
      item.spin.set(
        (seededUnit(seed, h, 28) - 0.5) * 9,
        (seededUnit(seed, h, 29) - 0.5) * 9,
        (seededUnit(seed, h, 30) - 0.5) * 9
      );
      item.scale = 0.045 + seededUnit(seed, h, 31) * 0.02;
      spawned += 1;
    }
    foilScrapMesh.visible = true;
    return spawned;
  }

  function updateScraps(dt) {
    if (!foilScrapMesh) return;
    let any = false;
    for (let i = 0; i < scraps.length; i += 1) {
      const item = scraps[i];
      if (!item.active) {
        hideInstancedSlot(foilScrapMesh, i);
        continue;
      }
      any = true;
      item.age += dt;
      if (item.age >= item.life) {
        item.active = false;
        hideInstancedSlot(foilScrapMesh, i);
        continue;
      }
      item.velocity.y -= 2.6 * dt;
      item.velocity.multiplyScalar(Math.max(0, 1 - dt * 1.4));
      item.position.addScaledVector(item.velocity, dt);
      if (item.position.y < tableTop() && item.velocity.y < 0) {
        item.position.y = tableTop();
        item.velocity.y *= -0.25;
        item.velocity.x *= 0.6;
        item.velocity.z *= 0.6;
      }
      item.rotation.x += item.spin.x * dt;
      item.rotation.y += item.spin.y * dt;
      item.rotation.z += item.spin.z * dt;
      const fade = Math.max(0, 1 - item.age / item.life);
      const scale = item.age > item.life * 0.8 ? item.scale * 0.001 : item.scale * (0.6 + fade * 0.4);
      dummy.position.copy(item.position);
      dummy.rotation.copy(item.rotation);
      dummy.scale.set(scale, scale, scale);
      dummy.updateMatrix();
      foilScrapMesh.setMatrixAt(i, dummy.matrix);
    }
    foilScrapMesh.instanceMatrix.needsUpdate = true;
    foilScrapMesh.visible = any;
  }

  /* ------------------------------------------------------------------ *
   * build: press
   * ------------------------------------------------------------------ */

  function buildPress() {
    const top = tableTop();
    pressGroup = new THREE.Group();
    pressGroup.name = "press";
    pressGroup.position.set(PRESS_SPOT.x, top, PRESS_SPOT.z);
    pressGroup.userData.type = "press";

    const addPart = (geometry, material, x, y, z, rx, ry, rz) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(x, y, z);
      if (rx || ry || rz) mesh.rotation.set(rx || 0, ry || 0, rz || 0);
      mesh.userData.type = "press";
      pressGroup.add(mesh);
      pressHitObjects.push(mesh);
      return mesh;
    };

    addPart(geoBox(0.7, 0.07, 0.56), materialOf("steelDark"), 0, 0.035, 0);
    addPart(geoBox(0.16, 0.82, 0.5), materialOf("steelDark"), 0.24, 0.48, 0);
    addPart(geoBox(0.7, 0.16, 0.52), materialOf("steelDark"), -0.05, 0.9, 0);
    addPart(geoCylinder(0.045, 0.055, 0.5, 10), materialOf("steelDark"), 0.24, 1.18, 0.14);
    const rails = new THREE.InstancedMesh(geoBox(1, 1, 1), materialOf("steel"), 2);
    for (let i = 0; i < 2; i += 1) {
      dummy.position.set(-0.06, 0.36, i === 0 ? -0.24 : 0.24);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(0.055, 0.52, 0.055);
      dummy.updateMatrix();
      rails.setMatrixAt(i, dummy.matrix);
    }
    rails.instanceMatrix.needsUpdate = true;
    rails.userData.type = "press";
    pressGroup.add(rails);
    pressHitObjects.push(rails);

    const gauge = addPart(geoCylinder(0.085, 0.085, 0.03, 16), materialOf("paper"), 0.24, 0.64, -0.265, Math.PI / 2);
    gauge.rotation.x = Math.PI / 2;
    const needle = addPart(geoBox(0.008, 0.062, 0.008), materialOf("brass"), 0.24, 0.655, -0.284);
    needle.rotation.z = 0.5;
    const hazard = addPart(geoPlane(0.5, 0.055), materialOf("hazard"), -0.05, 0.045, -0.285);
    hazard.rotation.y = Math.PI;

    pressPiston = new THREE.Group();
    pressPiston.position.set(-0.16, 0, 0);
    const rod = new THREE.Mesh(geoCylinder(0.045, 0.045, 0.3, 10), materialOf("steel"));
    rod.position.y = 0.72;
    rod.userData.type = "press";
    pressPiston.add(rod);
    pressHitObjects.push(rod);
    const pistonHead = new THREE.Mesh(geoBox(0.36, 0.09, 0.34), materialOf("hazard"));
    pistonHead.position.y = 0.55;
    pistonHead.userData.type = "press";
    pressPiston.add(pistonHead);
    pressHitObjects.push(pistonHead);
    pressGroup.add(pressPiston);

    scene.add(pressGroup);
  }

  /* ------------------------------------------------------------------ *
   * build: golden wrapper + highlight + ghost
   * ------------------------------------------------------------------ */

  function goldenSafePosition() {
    return { x: TRAY_SPOT.x, y: tableTop() + 0.085, z: TRAY_SPOT.z };
  }

  function buildGolden() {
    golden = new THREE.Mesh(geoBox(CHOCO.w * 1.12, CHOCO.h * 1.7, CHOCO.d * 1.12), materialOf("goldWrapper"));
    golden.name = "goldenWrapper";
    golden.visible = false;
    golden.userData.type = "golden";
    golden.userData.id = "golden";
    golden.userData.index = 0;
    const glowTexture = textureOf("glow");
    goldenGlow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTexture,
        color: 0xffd76a,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        opacity: 0.8,
      })
    );
    goldenGlow.scale.set(0.42, 0.42, 1);
    golden.add(goldenGlow);
    goldenHalo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTexture,
        color: 0xffb84a,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        opacity: 0.1,
      })
    );
    goldenHalo.scale.set(0.9, 0.9, 1);
    golden.add(goldenHalo);
    scene.add(golden);
  }

  function buildHighlight() {
    let edges = null;
    let outlineMaterial = null;
    if (MAT && typeof MAT.unitBoxEdges === "function" && typeof MAT.outlineMaterial === "function") {
      try {
        edges = MAT.unitBoxEdges();
        outlineMaterial = MAT.outlineMaterial();
      } catch (error) {
        edges = null;
        outlineMaterial = null;
      }
    }
    if (!edges) edges = new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1));
    if (!outlineMaterial) {
      outlineMaterial = new THREE.LineBasicMaterial({ color: 0xffe4b0, transparent: true, opacity: 0.85 });
    }
    highlightBox = new THREE.LineSegments(edges, outlineMaterial);
    highlightBox.visible = false;
    highlightBox.renderOrder = 6;
    highlightBox.raycast = () => {};
    scene.add(highlightBox);
  }

  function buildGhost() {
    ghostMaterial = clonedMaterial("wood", { transparent: true, opacity: 1, depthWrite: false });
    ghostBoxMaterial = clonedMaterial("chocolateBox", { transparent: true, opacity: 1, depthWrite: false });
    ghostMesh = new THREE.Mesh(geoBox(1, 1, 1), ghostMaterial);
    ghostMesh.visible = false;
    ghostMesh.renderOrder = 4;
    ghostMesh.raycast = () => {};
    scene.add(ghostMesh);
  }

  /* ------------------------------------------------------------------ *
   * shared state helpers
   * ------------------------------------------------------------------ */

  function refreshFromState() {
    if (stateRef) readState(stateRef);
  }

  function fxBurst(kind, position, count, groundY) {
    const fx = GW.world.fx;
    if (!fx || typeof fx.burst !== "function" || !position) return false;
    try {
      return fx.burst(kind, position, count, groundY);
    } catch (error) {
      return false;
    }
  }

  function tabletTopPoint(x, z, out) {
    out.set(x, tableTop() + 0.05, z);
    return out;
  }

  /* ------------------------------------------------------------------ *
   * tray holes: state counts update on click; the matching instance stays
   * hidden until its landing animation finishes (no instant refresh).
   * ------------------------------------------------------------------ */

  const trayHoles = Object.create(null);

  function visibleTrayCount() {
    const target = clamp(trayTarget, 0, TRAY_CAP);
    let shown = 0;
    for (let i = 0; i < target; i += 1) if (!trayHoles[i]) shown += 1;
    return shown;
  }

  function claimTrayIndex() {
    const target = clamp(trayTarget, 0, TRAY_CAP);
    for (let i = 0; i < target; i += 1) {
      if (!trayHoles[i]) {
        trayHoles[i] = true;
        syncTray();
        return i;
      }
    }
    const fallback = clamp(target, 0, TRAY_CAP - 1);
    trayHoles[fallback] = true;
    syncTray();
    return fallback;
  }

  function releaseTrayIndex(index) {
    if (index === undefined || index === null) return;
    delete trayHoles[index];
    syncTray();
  }

  function clearTrayHoles() {
    for (const key of Object.keys(trayHoles)) delete trayHoles[key];
  }

  /* ------------------------------------------------------------------ *
   * pour: body tips -75°, lid opens, 60 chocolates in 6 waves of 10 over
   * 1.4 s from the box mouth onto the deterministic heap; then the empty
   * body lies behind the pile as an occluder("empty-box").
   * ------------------------------------------------------------------ */

  const POUR_TILT_F = 350 / 1400;
  const POUR_LID_F = 450 / 1400;
  const POUR_REST_F = 1100 / 1400;
  const POUR_WAVE_START_F = 200 / 1400;
  const POUR_WAVE_GAP_F = 160 / 1400;
  const POUR_FLIGHT_F = 380 / 1400;
  const POUR_TILT = (-75 * Math.PI) / 180;
  const POUR_LID_OPEN = (115 * Math.PI) / 180;

  function pourStartPosition(slot, bit, seed, out) {
    out.set(
      TABLE_SLOTS[slot].x + (seededUnit(seed, bit, 11) - 0.5) * 0.46,
      tableTop() + 0.14 + seededUnit(seed, bit, 12) * 0.18,
      TABLE_SLOTS[slot].z - 0.3 - seededUnit(seed, bit, 13) * 0.06
    );
    return out;
  }

  function pourBox(slot, seed) {
    if (!built || !Number.isInteger(slot) || slot < 0 || slot >= 5) return false;
    refreshFromState();
    if (pouring[slot]) return false;
    const heapEntry = pileData[slot];
    if (!heapEntry || !heapEntry.bits.length) return false;
    const box = tableBoxes[slot];
    if (!box) return false;
    const useSeed = isNum(seed) ? Math.floor(seed) : heapEntry.seed;
    if (!heapLayouts[slot] || heapLayouts[slot].seed !== useSeed) heapLayouts[slot] = buildHeapLayout(useSeed);
    pouring[slot] = true;
    pourStates[slot] = {
      slot,
      seed: useSeed,
      bits: heapEntry.bits.slice(),
      age: 0,
      duration: scaled(TIMINGS.pour),
      waveBurst: [false, false, false, false, false, false],
    };
    box.mode = "pouring";
    box.body.visible = true;
    box.lid.visible = true;
    box.body.scale.set(1, 1, 1);
    box.lid.scale.set(1, 1, 1);
    box.bodyMat.opacity = 1;
    box.bodyMat.transparent = false;
    box.bodyMat.depthWrite = true;
    pouring[slot] = true;
    fxBurst(
      "woodchips",
      new THREE.Vector3(TABLE_SLOTS[slot].x, tableTop() + 0.08, TABLE_SLOTS[slot].z),
      6,
      tableTop()
    );
    return true;
  }

  function updatePourBoxes(dt) {
    for (const key of Object.keys(pourStates)) {
      const state = pourStates[key];
      const slot = state.slot;
      const box = tableBoxes[slot];
      if (!box || !state) {
        delete pourStates[key];
        pouring[slot] = false;
        continue;
      }
      state.age += dt;
      const f = clamp((state.age * 1000) / Math.max(1, state.duration), 0, 1);
      const restK = EASE.smooth(clamp((f - POUR_REST_F) / (1 - POUR_REST_F), 0, 1));
      const tiltBase = POUR_TILT * EASE.outCubic(clamp(f / POUR_TILT_F, 0, 1));
      const tilt = lerp(tiltBase, -Math.PI / 2, restK);
      const slide = POUR_REST_SLIDE * restK;
      const lidOpen = POUR_LID_OPEN * EASE.outCubic(clamp(f / POUR_LID_F, 0, 1));

      pourBodyPose(slot, tilt, slide, tmpStart, qStart);
      box.body.position.copy(tmpStart);
      box.body.quaternion.copy(qStart);
      if (restK >= 1) {
        box.lid.visible = false;
      } else {
        pourLidPose(slot, tilt, lidOpen, slide, tmpStart, qStart);
        box.lid.position.copy(tmpStart);
        box.lid.quaternion.copy(qStart);
        box.bodyMat.opacity = 1;
      }

      /* 60 chocolates in 6 waves of 10 from the box mouth to the heap slot */
      for (let i = 0; i < state.bits.length; i += 1) {
        const bit = state.bits[i];
        const wave = Math.floor(bit / 10);
        const within = bit % 10;
        const launchF = POUR_WAVE_START_F + wave * POUR_WAVE_GAP_F + within * (14 / 1400);
        if (f < launchF) {
          hideInstancedSlot(pileMesh, slot * PILE_HEAP.perPile + bit);
          continue;
        }
        const progress = clamp((f - launchF) / POUR_FLIGHT_F, 0, 1);
        heapWorldPosition(slot, bit, tmpEnd);
        pourStartPosition(slot, bit, state.seed, tmpStart);
        if (progress >= 1) {
          dummy.position.copy(tmpEnd);
          dummy.rotation.set(0, heapEntryOf(slot, bit).rot, 0);
        } else {
          const fall = EASE.inQuad(progress);
          dummy.position.set(
            lerp(tmpStart.x, tmpEnd.x, progress),
            lerp(tmpStart.y, tmpEnd.y, fall) + Math.sin(Math.PI * progress) * 0.12,
            lerp(tmpStart.z, tmpEnd.z, progress)
          );
          dummy.rotation.set(0, heapEntryOf(slot, bit).rot + (1 - progress) * 2.2, 0);
        }
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        pileMesh.setMatrixAt(slot * PILE_HEAP.perPile + bit, dummy.matrix);
      }
      pileMesh.instanceMatrix.needsUpdate = true;
      pileMesh.visible = true;

      /* foil/wood flour puffs once per wave start */
      for (let wave = 0; wave < 6; wave += 1) {
        const startF = POUR_WAVE_START_F + wave * POUR_WAVE_GAP_F;
        if (!state.waveBurst[wave] && f >= startF) {
          state.waveBurst[wave] = true;
          fxBurst(
            "foil",
            new THREE.Vector3(
              TABLE_SLOTS[slot].x + (seededUnit(state.seed, wave, 41) - 0.5) * 0.3,
              tableTop() + 0.16,
              TABLE_SLOTS[slot].z - 0.32
            ),
            4,
            tableTop()
          );
        }
      }

      if (f >= 1) {
        delete pourStates[key];
        pouring[slot] = false;
        emptyBodyPose(slot, box.body.position, box.body.quaternion);
        box.body.scale.set(1, 1, 1);
        box.lid.visible = false;
        box.bodyMat.opacity = 1;
        box.bodyMat.transparent = false;
        box.bodyMat.depthWrite = true;
        box.mode = "empty";
        setBoxType(slot, "occluder");
        emptyBoxFadeAge[slot] = 0;
        emptyBoxFadeDone[slot] = false;
        pileDirty = true;
        syncPiles();
      }
    }
  }

  /* ------------------------------------------------------------------ *
   * tear / peel — restored M1–M3 choreography (docs/12 §3.3)
   * ------------------------------------------------------------------ */

  function unwrapFromPadVisual(options) {
    if (!built) return false;
    refreshFromState();
    const opts = options || {};
    const padSlot = toInt(opts.padSlot, -1);
    if (padSlot < 0 || padSlot >= PAD_CAP) return false;
    if (padAnimating[padSlot]) return false;
    padSlotPosition(padSlot, tmpStart);
    const origin = tmpStart.clone();
    padAnimating[padSlot] = true;
    syncPad();

    const wrappedPool = flyPools.wrappedFly;
    const barePool = flyPools.bareFly;
    const wrappedIndex = acquireFlyPool(wrappedPool);
    const bareIndex = acquireFlyPool(barePool);
    const landingIndex = claimTrayIndex();
    const seed = padSlot * 37 + 11;

    const liftPos = new THREE.Vector3();
    const emergePos = new THREE.Vector3();
    const landingPos = new THREE.Vector3();
    trayWorldPosition(landingIndex, landingPos);
    const liftHeight = 0.07;
    const unwrapMs = TIMINGS.unwrap;
    const K_LIFT = 120 / unwrapMs;
    const K_FOIL = 220 / unwrapMs;
    const K_EMERGE = 520 / unwrapMs;
    let scrapsDone = false;
    let wrappedReleased = false;

    const releaseWrapped = () => {
      if (wrappedReleased) return;
      wrappedReleased = true;
      releaseFlyPool(wrappedPool, wrappedIndex);
    };

    tween(
      scaled(unwrapMs),
      (eased, k) => {
        if (k <= K_LIFT) {
          const f = EASE.outCubic(k / K_LIFT);
          liftPos.set(origin.x, origin.y + liftHeight * f, origin.z);
          qStart.setFromAxisAngle(axisX, 0.28 * f);
          writeFlyPool(wrappedPool, wrappedIndex, liftPos, qStart, 1);
        } else if (k <= K_FOIL) {
          const f = (k - K_LIFT) / (K_FOIL - K_LIFT);
          liftPos.set(origin.x + 0.015 * f, origin.y + liftHeight + 0.02 * f, origin.z - 0.01 * f);
          qStart.setFromAxisAngle(axisX, 0.28 + 0.9 * f);
          writeFlyPool(wrappedPool, wrappedIndex, liftPos, qStart, 1 - 0.35 * f);
          if (!scrapsDone) {
            scrapsDone = true;
            spawnFoilScraps(liftPos, seed);
            fxBurst("foil", liftPos, 8 + Math.round(seededUnit(seed, 1, 51) * 2), tableTop());
            fxBurst("sparkle", liftPos, 4, tableTop());
          }
        } else if (k <= K_EMERGE) {
          releaseWrapped();
          const f = (k - K_FOIL) / (K_EMERGE - K_FOIL);
          emergePos.set(
            liftPos.x + 0.025 * Math.sin(f * Math.PI * 1.5),
            lerp(origin.y + liftHeight + 0.02, origin.y + 0.02, f * f),
            liftPos.z - 0.035 * f
          );
          qStart.setFromAxisAngle(axisX, 0.15 * Math.sin(f * Math.PI * 2));
          writeFlyPool(barePool, bareIndex, emergePos, qStart, 1);
        } else {
          releaseWrapped();
          const f = (k - K_EMERGE) / (1 - K_EMERGE);
          const arc = Math.sin(Math.PI * clamp(f, 0, 1)) * 0.03;
          tmpVec.lerpVectors(emergePos, landingPos, EASE.inOutQuad(f));
          tmpVec.y += arc;
          qStart.setFromAxisAngle(axisX, 0.1 * (1 - f));
          writeFlyPool(barePool, bareIndex, tmpVec, qStart, 1);
        }
      },
      () => {
        releaseWrapped();
        releaseFlyPool(barePool, bareIndex);
        delete padAnimating[padSlot];
        releaseTrayIndex(landingIndex);
        syncPad();
      },
      "linear"
    );
    return true;
  }

  /* Tongs (1 piece, 620 ms) / Peeler (6 pieces, 760 ms, staggered 55 ms):
   * the wrapped chocolate is carried to the tray and unwraps mid-flight. */
  function autoUnwrapFlights(sources, tool) {
    const count = clamp(sources.length, 1, HELD_CHOCO_CAP);
    const mergeMs = tool === "peeler" ? TIMINGS.peelerMerge : TIMINGS.tongsMerge;
    const stagger = tool === "peeler" ? 55 : 0;
    const wrappedPool = flyPools.wrappedFly;
    const barePool = flyPools.bareFly;
    for (let i = 0; i < count; i += 1) {
      const wrappedIndex = acquireFlyPool(wrappedPool);
      const bareIndex = acquireFlyPool(barePool);
      const landingIndex = claimTrayIndex();
      const landingPos = new THREE.Vector3();
      trayWorldPosition(landingIndex, landingPos);
      const source = sources[i];
      const flightMs = Math.max(140, scaled(mergeMs - i * Math.max(0, stagger)));
      const seed = 97 + i * 13;
      const mid = new THREE.Vector3();
      let foilDone = false;
      let wrappedReleased = false;
      const releaseWrapped = () => {
        if (wrappedReleased) return;
        wrappedReleased = true;
        releaseFlyPool(wrappedPool, wrappedIndex);
      };
      tween(
        flightMs,
        (eased, k) => {
          if (k < 0.45) {
            tmpVec.lerpVectors(source, landingPos, EASE.inOutQuad(k / 0.45));
            tmpVec.y += Math.sin(Math.PI * (k / 0.45)) * 0.05;
            qStart.setFromAxisAngle(axisX, 0.2 * Math.sin(k * Math.PI * 2));
            writeFlyPool(wrappedPool, wrappedIndex, tmpVec, qStart, 1);
          } else {
            releaseWrapped();
            if (!foilDone) {
              foilDone = true;
              mid.copy(source).lerp(landingPos, 0.5);
              spawnFoilScraps(mid, seed);
              fxBurst("foil", mid, 8, tableTop());
              if (tool === "peeler") fxBurst("glint", mid, 3, tableTop());
              else fxBurst("sparkle", mid, 7, tableTop());
            }
            const f = (k - 0.45) / 0.55;
            tmpVec.lerpVectors(mid, landingPos, EASE.outCubic(f));
            tmpVec.y += Math.sin(Math.PI * f) * 0.02;
            writeFlyPool(barePool, bareIndex, tmpVec, null, 1);
          }
        },
        () => {
          releaseWrapped();
          releaseFlyPool(barePool, bareIndex);
          releaseTrayIndex(landingIndex);
        },
        "linear",
        i * stagger
      );
    }
  }

  function autoUnwrapVisual(options) {
    if (!built) return false;
    refreshFromState();
    const opts = options || {};
    const tool = opts.tool === "peeler" ? "peeler" : "tongs";
    const count = clamp(toInt(opts.count, tool === "peeler" ? 6 : 1), 1, HELD_CHOCO_CAP);
    const sources = [];
    for (let i = 0; i < count; i += 1) sources.push(heldChocoWorldPosition(i, new THREE.Vector3()));
    if (dragInfo && dragInfo.active) {
      dragInfo.active = false;
      updateHeldChocolate(0);
      syncPiles();
    }
    autoUnwrapFlights(sources, tool);
    return true;
  }

  /* ------------------------------------------------------------------ *
   * right-click chocolate drag (rig owns the camera-relative held visual)
   * ------------------------------------------------------------------ */

  function beginChocolateDrag(options) {
    if (!built) return null;
    refreshFromState();
    const opts = options || {};
    const slot = toInt(opts.slot, -1);
    let bits = Array.isArray(opts.bits) ? opts.bits.map((value) => toInt(value, -1)).filter((bit) => bit >= 0) : [];
    let count = clamp(toInt(opts.count, bits.length || 1), 1, HELD_CHOCO_CAP);
    if (bits.length > count) bits = bits.slice(0, count);
    dragInfo = { active: true, slot, bits, count, beganAt: elapsed };
    updateHeldChocolate(0);
    return null;
  }

  function getHeldChocolateState() {
    if (!dragInfo || !dragInfo.active) return { count: 0, visible: false, active: false, slot: -1, bits: [] };
    return {
      count: dragInfo.count,
      visible: !!(heldChocoGroup && heldChocoGroup.visible),
      active: true,
      slot: dragInfo.slot,
      bits: dragInfo.bits.slice(0, dragInfo.count),
    };
  }

  function takeDragSources(count) {
    const sources = [];
    for (let i = 0; i < count; i += 1) sources.push(heldChocoWorldPosition(i, new THREE.Vector3()));
    return sources;
  }

  function animateDropToTargets(sources, targets, options) {
    const wrappedPool = flyPools.wrappedFly;
    const count = Math.min(sources.length, targets.length);
    const arcMs = scaled(TIMINGS.dropArc);
    const onLand = (options && options.onLand) || null;
    for (let i = 0; i < count; i += 1) {
      const wrappedIndex = acquireFlyPool(wrappedPool);
      const source = sources[i];
      const target = targets[i];
      tween(
        arcMs,
        (eased, k) => {
          tmpVec.lerpVectors(source, target, EASE.outCubic(k));
          tmpVec.y += Math.sin(Math.PI * k) * 0.05 + (k > 0.85 ? -Math.sin(((k - 0.85) / 0.15) * Math.PI) * 0.008 : 0);
          writeFlyPool(wrappedPool, wrappedIndex, tmpVec, null, 1);
        },
        () => {
          releaseFlyPool(wrappedPool, wrappedIndex);
          if (onLand) onLand(i);
        },
        "linear"
      );
    }
  }

  function dropToPad(info, count, options) {
    refreshFromState();
    const opts = options || {};
    let targets = Array.isArray(opts.padSlots) ? opts.padSlots.map((value) => toInt(value, -1)).filter((slot) => slot >= 0 && slot < PAD_CAP) : null;
    if (!targets || !targets.length) {
      const added = padSlots.filter((slot) => padSlotsPrev.indexOf(slot) < 0);
      targets = added.length ? added : padSlots.slice(-count);
    }
    targets = targets.slice(0, count);
    if (!targets.length) return false;
    const sources = takeDragSources(count);
    for (const slot of targets) padIncoming[slot] = true;
    syncPad();
    const positions = targets.map((slot) => padSlotPosition(slot, new THREE.Vector3()));
    animateDropToTargets(sources, positions, {
      onLand: (i) => {
        const slot = targets[i];
        if (slot !== undefined) {
          delete padIncoming[slot];
          syncPad();
        }
      },
    });
    return true;
  }

  function animateDropReturn(info, count) {
    if (!Number.isInteger(info.slot) || info.slot < 0 || info.slot >= 5) return false;
    const sources = takeDragSources(count);
    const bits = info.bits.slice(0, count);
    const targets = [];
    for (let i = 0; i < bits.length; i += 1) {
      const instance = info.slot * PILE_HEAP.perPile + bits[i];
      pendingPileBits[instance] = true;
      targets.push(heapWorldPosition(info.slot, bits[i], new THREE.Vector3()));
    }
    syncPiles();
    animateDropToTargets(sources, targets, {
      onLand: (i) => {
        if (i < bits.length) delete pendingPileBits[info.slot * PILE_HEAP.perPile + bits[i]];
        syncPiles();
      },
    });
    return true;
  }

  function dropChocolate(options) {
    if (!built) return false;
    const opts = options || {};
    const info = dragInfo;
    if (!info || !info.active) return false;
    refreshFromState();
    const count = clamp(toInt(opts.count, info.count), 1, HELD_CHOCO_CAP);
    const target = opts.target === "pad" || opts.target === "tray" ? opts.target : "return";
    let handled = false;
    dragInfo.active = false;
    updateHeldChocolate(0);
    if (target === "pad") {
      handled = dropToPad(info, count, opts);
    } else if (target === "tray") {
      const tool = opts.tool === "peeler" ? "peeler" : opts.tool === "tongs" ? "tongs" : null;
      if (tool) {
        autoUnwrapFlights(takeDragSources(count), tool);
        handled = true;
      } else {
        handled = animateDropReturn(info, count);
      }
    } else {
      handled = animateDropReturn(info, count);
    }
    dragInfo = null;
    return handled;
  }

  function returnChocolate(options) {
    const opts = options || {};
    return dropChocolate({
      slot: opts.slot !== undefined ? opts.slot : dragInfo ? dragInfo.slot : -1,
      bits: opts.bits || (dragInfo ? dragInfo.bits : []),
      count: opts.count || (dragInfo ? dragInfo.count : 1),
      target: "return",
    });
  }

  /* ------------------------------------------------------------------ *
   * tray: eat + press
   * ------------------------------------------------------------------ */

  let trayTargetPrev = 0;

  function eatFromTrayVisual(options) {
    if (!built) return false;
    refreshFromState();
    const visible = visibleTrayCount();
    if (visible <= 0) return false;
    const index = visible - 1;
    const barePool = flyPools.bareFly;
    const bareIndex = acquireFlyPool(barePool);
    const from = trayWorldPosition(index, new THREE.Vector3());
    const camera = GW.world.camera;
    const to = new THREE.Vector3(from.x, from.y + 0.1, from.z);
    if (camera) {
      camera.updateMatrixWorld();
      tmpVec.set(0, -0.06, -0.18).applyQuaternion(camera.quaternion);
      to.copy(camera.position).add(tmpVec);
    }
    fxBurst("sparkle", from, 5, tableTop());
    const eatMs = scaled(TIMINGS.eat);
    tween(
      eatMs,
      (eased, k) => {
        tmpVec.lerpVectors(from, to, EASE.inOutQuad(k));
        tmpVec.y += Math.sin(Math.PI * k) * 0.08;
        qStart.setFromAxisAngle(axisX, k * 1.4);
        writeFlyPool(barePool, bareIndex, tmpVec, qStart, 1 - k * 0.75);
      },
      () => {
        releaseFlyPool(barePool, bareIndex);
      },
      "linear"
    );
    return true;
  }

  function getPressZone() {
    const world = GW.world || {};
    if (world.pressZone) return world.pressZone;
    if (world.zones && world.zones.press) return world.zones.press;
    return { minX: PRESS_SPOT.x - 0.4, maxX: PRESS_SPOT.x + 0.32, minZ: PRESS_SPOT.z - 0.34, maxZ: PRESS_SPOT.z + 0.34 };
  }

  function getPressStrikeMs() {
    return PRESS_STRIKE_MS;
  }

  function pressPistonStrike(onStrike) {
    pressState = "striking";
    const returnDurations = pressReturnDurations();
    tween(
      scaled(PRESS_PISTON_MS),
      (k) => {
        if (pressPiston) pressPiston.position.y = -PISTON_TRAVEL * k;
      },
      () => {
        pressState = "struck";
        if (GW.world.fx) {
          const point = new THREE.Vector3(PRESS_SPOT.x - 0.16, tableTop() + 0.14, PRESS_SPOT.z);
          fxBurst("glint", point, 14, tableTop());
          fxBurst("foil", point, 8, tableTop());
        }
        trayTarget = 0;
        clearTrayHoles();
        syncTray();
        if (typeof onStrike === "function") {
          try {
            onStrike();
          } catch (error) {
            /* a core failure must never break the visual return trip */
          }
        }
        tween(
          scaled(returnDurations.pistonMs),
          (k) => {
            if (pressPiston) pressPiston.position.y = -PISTON_TRAVEL * (1 - k);
          },
          () => {
            if (pressPiston) pressPiston.position.y = 0;
            pressState = "returning";
            if (!trayGroup) {
              pressState = "idle";
              trayState = "idle";
              return;
            }
            const from = trayGroup.position.clone();
            const to = new THREE.Vector3(TRAY_SPOT.x, tableTop(), TRAY_SPOT.z);
            trayState = "returning";
            tween(
              scaled(returnDurations.trayMs),
              (k) => {
                trayGroup.position.lerpVectors(from, to, k);
                syncTray();
              },
              () => {
                trayGroup.position.copy(to);
                syncTray();
                trayState = "idle";
                pressState = "idle";
              },
              "inOutQuad"
            );
          },
          "outCubic"
        );
      },
      "inCubic"
    );
  }

  function pressTray(onStrike) {
    if (!built || pressState !== "idle" || !trayGroup) return false;
    if (!Number.isInteger(toInt(getPressStrikeMs(), 0))) return false;
    pressState = "pressing";
    trayState = "pressing";
    const from = trayGroup.position.clone();
    const to = new THREE.Vector3(PRESS_SPOT.x - 0.16, tableTop(), PRESS_SPOT.z);
    tween(
      scaled(PRESS_SLIDE_MS),
      (k) => {
        trayGroup.position.lerpVectors(from, to, k);
        syncTray();
      },
      () => {
        pressPistonStrike(typeof onStrike === "function" ? onStrike : null);
      },
      "inOutQuad"
    );
    return true;
  }

  function autoPressStamp() {
    if (!pressPiston || pressState !== "idle" || autoStampLeft > 0) return false;
    autoStampLeft = 0.28;
    return true;
  }

  function updateAutoStamp(dt) {
    if (autoStampLeft <= 0) return;
    autoStampLeft = Math.max(0, autoStampLeft - dt);
    const k = 1 - autoStampLeft / 0.28;
    const bump = Math.sin(Math.PI * clamp(k, 0, 1));
    if (pressState === "idle" && pressPiston) pressPiston.position.y = -PISTON_TRAVEL * 0.6 * bump;
  }

  /* ------------------------------------------------------------------ *
   * crate actions (docs/12 §3.1 / §4)
   * ------------------------------------------------------------------ */

  function addOpenCrateVisual(index) {
    if (openCrateSet[index]) return false;
    openCrates.push(index);
    openCrateSet[index] = true;
    openCrateIndex = index;
    crateDirty = true;
    openVisualDirty = true;
    return true;
  }

  function openCrate(index) {
    if (!built) return false;
    refreshFromState();
    if (!Number.isInteger(index) || index < 0 || index >= cells.length) return false;
    if (!(pile[index] > 0)) return false;
    if (!openCrateSet[index]) addOpenCrateVisual(index);
    openCrateIndex = index;
    if (!panelTossed[index]) {
      panelTossed[index] = true;
      tossPanelsForOpen(index);
    }
    const center = centers[index];
    fxBurst(
      "woodchips",
      new THREE.Vector3(center.x + CRATE.d / 2, center.y + CRATE.h / 2, center.z),
      12,
      0.02
    );
    syncOpenVisuals();
    return true;
  }

  /* No close action in v0.7.2 (pried panels are gone for good); kept as a
   * tolerant no-op so stale builds cannot crash. */
  function closeCrate(index) {
    refreshFromState();
    if (!openCrates.length) return false;
    let removed = false;
    if (Number.isInteger(index)) {
      if (openCrateSet[index]) {
        openCrates = openCrates.filter((value) => value !== index);
        delete openCrateSet[index];
        delete panelTossed[index];
        removed = true;
      }
    } else {
      openCrates = [];
      openCrateSet = Object.create(null);
      removed = true;
    }
    if (removed) {
      openCrateIndex = openCrates.length ? openCrates[openCrates.length - 1] : -1;
      crateDirty = true;
      openVisualDirty = true;
      syncOpenVisuals();
    }
    return removed;
  }

  function takeBoxVisual(crateIndex, boxIndex) {
    if (!built) return false;
    refreshFromState();
    if (!Number.isInteger(crateIndex) || crateIndex < 0 || crateIndex >= cells.length) return false;
    if (!openCrateSet[crateIndex]) return false;
    const remaining = pile[crateIndex] || 0;
    let localBox = Number.isInteger(boxIndex) && boxIndex >= 0 ? boxIndex : remaining;
    localBox = clamp(localBox, 0, BOXES_PER_CRATE - 1);
    const center = centers[crateIndex];
    openBoxLocalPosition(localBox, tmpVec);
    fxBurst("sparkle", new THREE.Vector3(center.x + tmpVec.x, center.y + tmpVec.y, center.z + tmpVec.z), 4, 0.02);
    if (remaining <= 0) fadeEmptyCrate(crateIndex);
    openVisualDirty = true;
    syncOpenVisuals();
    if (handCount > 0) handScaleIn();
    return true;
  }

  function fadeEmptyCrate(index) {
    if (!built) return false;
    refreshFromState();
    if (!Number.isInteger(index) || index < 0 || index >= cells.length) return false;
    if (crateFadeByIndex[index]) return false;
    if (pile[index] > 0) return false;
    crateFadeByIndex[index] = true;
    crateFades.push({ index, age: 0 });
    crateDirty = true;
    openVisualDirty = true;
    delete panelTossed[index];
    const center = centers[index];
    fxBurst("woodchips", new THREE.Vector3(center.x, center.y, center.z), 16, 0.02);
    return true;
  }

  function syncTable(state) {
    if (state) readState(state);
    else refreshFromState();
    syncTableBoxes(0);
    syncPiles();
    syncPad();
    syncTray();
    setHandCount(handCount);
    return true;
  }

  /* v0.7.1 compatibility no-ops (table boxes are pour-only in v0.7.2) */
  function openTableBox() {
    return false;
  }

  function takeChocolateVisual() {
    return false;
  }

  function fadeEmptyTableBox() {
    return false;
  }

  function pickupBoxVisual() {
    return false;
  }

  function placeBoxVisual(slot) {
    if (!built || !Number.isInteger(slot) || slot < 0 || slot >= 5) return false;
    refreshFromState();
    const box = tableBoxes[slot];
    if (!box) return false;
    if (!tableData[slot]) return false;
    if (box.mode === "closed") return true;
    placingSlots[slot] = true;
    const camera = GW.world.camera;
    const start = new THREE.Vector3(TABLE_SLOTS[slot].x, tableTop() + BOX.h / 2, TABLE_SLOTS[slot].z);
    if (camera) {
      camera.updateMatrixWorld();
      heldCameraOffset(tmpVec, handCount);
      start.copy(camera.position).add(tmpVec.applyQuaternion(camera.quaternion));
    }
    const bodyEnd = closedBodyPose(slot, new THREE.Vector3());
    const lidEnd = closedLidPose(slot, new THREE.Vector3());
    const bodyStart = start.clone();
    const lidStart = start.clone();
    lidStart.y += BOX.h * 0.6;
    box.body.visible = true;
    box.lid.visible = true;
    box.bodyMat.opacity = 1;
    box.bodyMat.transparent = false;
    box.body.quaternion.set(0, 0, 0, 1);
    box.lid.quaternion.set(0, 0, 0, 1);
    box.mode = "placing";
    setBoxType(slot, "table-box");
    tween(
      scaled(TIMINGS.placeBox),
      (eased, k) => {
        box.body.position.lerpVectors(bodyStart, bodyEnd, EASE.outCubic(k));
        box.body.position.y += Math.sin(Math.PI * k) * 0.08;
        box.lid.position.lerpVectors(lidStart, lidEnd, EASE.outCubic(k));
        const scale = 0.6 + 0.4 * k;
        box.body.scale.set(scale, scale, scale);
        box.lid.scale.set(scale, scale, scale);
      },
      () => {
        delete placingSlots[slot];
        setClosedBox(slot);
        fxBurst("sparkle", new THREE.Vector3(TABLE_SLOTS[slot].x, tableTop() + 0.1, TABLE_SLOTS[slot].z), 4, tableTop());
      },
      "outCubic"
    );
    return true;
  }

  /* ------------------------------------------------------------------ *
   * golden wrapper
   * ------------------------------------------------------------------ */

  function spawnGolden(state) {
    if (!built || !golden) return false;
    if (state) readState(state);
    if (golden.visible) return false;
    const position = goldenSafePosition();
    golden.position.set(position.x, position.y, position.z);
    goldenBaseY = position.y;
    golden.rotation.set(0, 0, 0);
    golden.scale.setScalar(1);
    golden.visible = true;
    if (GW.world.fx) {
      if (typeof GW.world.fx.goldenBeam === "function") {
        try {
          GW.world.fx.goldenBeam(golden.position);
        } catch (error) {
          /* fx may still be initialising */
        }
      }
      fxBurst("goldRise", golden.position, 8, tableTop());
    }
    return true;
  }

  function getGolden() {
    return golden;
  }

  function getGoldenState() {
    return {
      visible: !!(golden && golden.visible),
      active: !!(golden && golden.visible && huntGolden === 1),
      inspecting: challenge === 3,
      position: getGoldenPosition(),
    };
  }

  function getGoldenPosition() {
    if (!golden || !golden.visible) return null;
    return { x: golden.position.x, y: golden.position.y, z: golden.position.z };
  }

  function clearGolden() {
    if (!golden) return;
    golden.visible = false;
    golden.position.set(0, -5, 0);
    golden.scale.setScalar(1);
    goldenBaseY = 0;
    if (GW.world.fx && typeof GW.world.fx.clearGolden === "function") {
      try {
        GW.world.fx.clearGolden();
      } catch (error) {
        /* fx not ready */
      }
    }
  }

  function goldenBurst() {
    if (!built || !golden) return false;
    const safe = goldenSafePosition();
    const position = golden.visible ? golden.position.clone() : new THREE.Vector3(safe.x, safe.y, safe.z);
    if (GW.world.fx && typeof GW.world.fx.goldenBurst === "function") {
      try {
        GW.world.fx.goldenBurst(position);
      } catch (error) {
        /* fx not ready */
      }
    }
    clearGolden();
    return true;
  }

  function updateGolden(dt) {
    if (!golden || !golden.visible) return;
    const pulse = 0.5 + 0.5 * Math.sin(elapsed * 2.6);
    golden.rotation.y += dt * 1.1;
    golden.position.y = goldenBaseY + Math.sin(elapsed * 2.2) * 0.02;
    golden.scale.setScalar(scaledGolden * (1 + pulse * 0.06));
    if (goldenGlow) {
      goldenGlow.material.opacity = 0.32 + pulse * 0.24;
      const glowScale = 0.36 + pulse * 0.16;
      goldenGlow.scale.set(glowScale, glowScale, 1);
    }
    if (goldenHalo) {
      goldenHalo.material.opacity = 0.06 + pulse * 0.1;
      const haloScale = 0.8 + pulse * 0.3;
      goldenHalo.scale.set(haloScale, haloScale, 1);
    }
  }

  function syncGoldenFromState() {
    if (!golden) return;
    if (huntGolden === 1 && !golden.visible) spawnGolden(null);
    else if (huntGolden !== 1 && golden.visible) clearGolden();
  }

  /* ------------------------------------------------------------------ *
   * highlight box (one reusable mesh)
   * ------------------------------------------------------------------ */

  function setHighlightBox(center, size) {
    if (!highlightBox) return;
    if (!center || !size) {
      highlightBox.visible = false;
      return;
    }
    highlightBox.visible = true;
    highlightBox.position.set(center.x, center.y, center.z);
    highlightBox.scale.set(size.x, size.y, size.z);
  }

  function clearHighlights() {
    highlightTargetKey = "";
    setHighlightBox(null);
    return true;
  }

  function crateCenterOf(index, out) {
    const center = centers[index];
    if (!center) return null;
    out.set(center.x, center.y, center.z);
    return out;
  }

  function highlightInstanceId(object, instanceId) {
    if (Number.isInteger(instanceId)) return instanceId;
    if (Number.isInteger(object.__instanceId)) return object.__instanceId;
    if (Number.isInteger(object.userData && object.userData.instanceId)) return object.userData.instanceId;
    return -1;
  }

  function setHighlight(object, on, instanceId) {
    if (!on) {
      clearHighlights();
      return true;
    }
    if (!object) return false;
    const userData = object.userData || {};
    const type = userData.type || "";
    let handled = true;
    if (type === "crate-pile") {
      const index = crateIndexFromInstance(highlightInstanceId(object, instanceId));
      const center = crateCenterOf(index, new THREE.Vector3());
      if (!center) return false;
      highlightTargetKey = "crate:" + index;
      setHighlightBox(center, { x: CRATE.d + 0.06, y: CRATE.h + 0.06, z: CRATE.w + 0.06 });
    } else if (type === "crate-box") {
      let center = null;
      const mapping = Number.isInteger(instanceId) ? boxFromOpenInstance(instanceId) : null;
      if (mapping) {
        const crateCenter = centers[mapping.crateIndex];
        if (crateCenter) {
          openBoxLocalPosition(mapping.boxIndex, tmpVec);
          center = { x: crateCenter.x + tmpVec.x, y: crateCenter.y + tmpVec.y, z: crateCenter.z + tmpVec.z };
        }
      }
      if (!center) {
        object.getWorldPosition(tmpVec);
        center = { x: tmpVec.x, y: tmpVec.y, z: tmpVec.z };
      }
      highlightTargetKey = "crate-box:" + (mapping ? mapping.crateIndex + ":" + mapping.boxIndex : instanceId);
      setHighlightBox(center, { x: BOX.d + 0.04, y: BOX.h + 0.04, z: BOX.w + 0.04 });
    } else if (type === "table-box") {
      const slot = toInt(userData.slot, -1);
      if (slot < 0) return false;
      highlightTargetKey = "table-box:" + slot;
      const body = tableBoxes[slot] ? tableBoxes[slot].body : null;
      if (body && body.visible) setHighlightBox(body.position, { x: BOX.w + 0.05, y: BOX.h + 0.05, z: BOX.d + 0.05 });
      else setHighlightBox({ x: TABLE_SLOTS[slot].x, y: tableTop() + BOX.h / 2, z: TABLE_SLOTS[slot].z }, { x: BOX.w + 0.05, y: BOX.h + 0.05, z: BOX.d + 0.05 });
    } else if (type === "pile-chocolate") {
      const mapping = Number.isInteger(instanceId) ? pileFromInstance(instanceId) : null;
      if (!mapping) return false;
      const entry = heapEntryOf(mapping.slot, mapping.bit);
      if (!entry) return false;
      highlightTargetKey = "pile:" + mapping.slot + ":" + mapping.bit;
      setHighlightBox(
        {
          x: TABLE_SLOTS[mapping.slot].x + entry.x,
          y: tableTop() + entry.y,
          z: TABLE_SLOTS[mapping.slot].z + PILE_OFFSET_Z + entry.z,
        },
        { x: WRAP.w * 1.5, y: WRAP.h * 4, z: WRAP.d * 1.5 }
      );
    } else if (type === "wrapped-chocolate") {
      const slot = Number.isInteger(instanceId) ? padSlotFromInstance(instanceId) : -1;
      if (slot < 0) return false;
      highlightTargetKey = "pad:" + slot;
      const point = padSlotPosition(slot, new THREE.Vector3());
      setHighlightBox(point, { x: WRAP.w * 1.5, y: WRAP.h * 4, z: WRAP.d * 1.5 });
    } else if (type === "tear-pad") {
      highlightTargetKey = "tear-pad";
      setHighlightBox(
        { x: TEAR_PAD_SPOT.x, y: tableTop() + PAD.h + 0.03, z: TEAR_PAD_SPOT.z },
        { x: PAD.w + 0.08, y: 0.16, z: PAD.d + 0.08 }
      );
    } else if (type === "tray") {
      highlightTargetKey = "tray";
      setHighlightBox(
        { x: trayGroup.position.x, y: tableTop() + 0.08, z: trayGroup.position.z },
        { x: TRAY.w + 0.08, y: 0.2, z: TRAY.d + 0.08 }
      );
    } else if (type === "press") {
      highlightTargetKey = "press";
      setHighlightBox({ x: PRESS_SPOT.x, y: tableTop() + 0.5, z: PRESS_SPOT.z }, { x: 0.8, y: 1.04, z: 0.64 });
    } else if (type === "golden") {
      if (!golden || !golden.visible) return false;
      highlightTargetKey = "golden";
      setHighlightBox(golden.position, { x: 0.32, y: 0.16, z: 0.22 });
    } else {
      /* occluders / table / boards carry no highlight */
      handled = false;
    }
    return handled;
  }

  function setCrateHighlight(index, on) {
    if (!on) {
      clearHighlights();
      return true;
    }
    const center = crateCenterOf(index, new THREE.Vector3());
    if (!center) return false;
    highlightTargetKey = "crate:" + index;
    setHighlightBox(center, { x: CRATE.d + 0.06, y: CRATE.h + 0.06, z: CRATE.w + 0.06 });
    return true;
  }

  function setTableBoxHighlight(slot, on) {
    if (!on) {
      clearHighlights();
      return true;
    }
    if (!Number.isInteger(slot) || slot < 0 || slot >= 5) return false;
    return setHighlight(tableBoxes[slot] ? tableBoxes[slot].body : null, true, -1);
  }

  function setChocolateHighlight() {
    return false;
  }

  function setTrayHighlight(on) {
    if (!on) {
      clearHighlights();
      return true;
    }
    if (!trayGroup) return false;
    highlightTargetKey = "tray";
    setHighlightBox(
      { x: trayGroup.position.x, y: tableTop() + 0.08, z: trayGroup.position.z },
      { x: TRAY.w + 0.08, y: 0.2, z: TRAY.d + 0.08 }
    );
    return true;
  }

  function setPressHighlight(on) {
    if (!on) {
      clearHighlights();
      return true;
    }
    highlightTargetKey = "press";
    setHighlightBox({ x: PRESS_SPOT.x, y: tableTop() + 0.5, z: PRESS_SPOT.z }, { x: 0.8, y: 1.04, z: 0.64 });
    return true;
  }

  function setGoldenHighlight(on) {
    if (!on) {
      clearHighlights();
      return true;
    }
    if (!golden || !golden.visible) return false;
    highlightTargetKey = "golden";
    setHighlightBox(golden.position, { x: 0.32, y: 0.16, z: 0.22 });
    return true;
  }

  function setDragState(object, dragging) {
    if (!built) return false;
    if (object === trayGroup || (object && object.userData && object.userData.type === "tray")) {
      trayDragging = !!dragging;
      if (dragging) setTrayHighlight(true);
      else clearHighlights();
      return true;
    }
    return false;
  }

  function updateHighlight() {
    if (!highlightBox || !highlightBox.visible) return;
    const material = highlightBox.material;
    if (material && typeof material.opacity === "number") {
      material.transparent = true;
      material.opacity = 0.55 + 0.32 * Math.sin(elapsed * 7.5);
      if (!material.needsUpdate && material.opacity === undefined) material.needsUpdate = true;
    }
  }

  /* ------------------------------------------------------------------ *
   * interactables (docs/12 §3.2)
   * ------------------------------------------------------------------ */

  function getInteractables() {
    if (!built) return [];
    const list = [];
    if (crateMesh) list.push(crateMesh);
    /* the open shell participates as a raycast occluder (pick fix) */
    if (openShellMesh && openShellInstances > 0) list.push(openShellMesh);
    if (openBoxesMesh && openBoxInstances > 0) list.push(openBoxesMesh);
    for (let slot = 0; slot < 5; slot += 1) {
      const box = tableBoxes[slot];
      if (!box || !box.body.visible) continue;
      if (box.mode === "placing") continue;
      list.push(box.body);
      if (box.lid.visible) list.push(box.lid);
    }
    if (pileMesh && pileInstances > 0) list.push(pileMesh);
    if (tearPadBase) list.push(tearPadBase);
    if (padMesh && padInstances > 0) list.push(padMesh);
    if (trayGroup) {
      for (const mesh of trayHitObjects) list.push(mesh);
    }
    if (pressGroup) {
      for (const mesh of pressHitObjects) list.push(mesh);
    }
    if (golden && golden.visible) list.push(golden);
    const table = GW.world.refs ? GW.world.refs.table : null;
    if (table) list.push(table);
    return list;
  }

  /* ------------------------------------------------------------------ *
   * QA state (docs/12 §3.2 additions)
   * ------------------------------------------------------------------ */

  function getRigState() {
    const exposed = exposedIndices();
    const table = [];
    for (let slot = 0; slot < 5; slot += 1) {
      const entry = tableData[slot];
      const heapEntry = pileData[slot];
      if (entry) table.push({ slot, chocolates: entry.chocolates, open: false });
      else if (heapEntry) table.push({ slot, chocolates: 0, open: false, poured: true, pileCount: heapEntry.count });
      else table.push({ slot, chocolates: 0, open: false, empty: true });
    }
    const piles = [];
    const pouringList = [];
    for (let slot = 0; slot < 5; slot += 1) {
      const heapEntry = pileData[slot];
      if (heapEntry) piles.push({ slot, count: heapEntry.count, seed: heapEntry.seed });
      if (pouring[slot]) pouringList.push(slot);
    }
    let emptyBoxVisible = 0;
    for (let slot = 0; slot < 5; slot += 1) {
      const box = tableBoxes[slot];
      if (box && box.body.visible && (box.mode === "empty" || box.mode === "fading" || box.mode === "pouring")) {
        emptyBoxVisible += 1;
      }
    }
    const held = getHeldState();
    const heldChocolate = getHeldChocolateState();
    const tableMesh = GW.world.refs ? GW.world.refs.table : null;
    const foilActive = scraps.reduce((sum, item) => sum + (item.active ? 1 : 0), 0);
    return {
      /* legacy v0.7.1 fields kept for QA readers */
      openCrates: openCrates.slice(),
      openCrateCount: openCrates.length,
      openCrate: openCrateIndex,
      openShellInstances,
      openBoxInstances,
      openShellCap: OPEN_SHELL_CAP,
      openBoxCap: OPEN_BOX_CAP,
      instancedCrateMeshes: 1,
      exposed,
      exposedCount: exposed.length,
      handCount,
      held,
      heldVisual: held,
      table,
      openTableBox: -1,
      layer: -1,
      padCount: padSlots.length,
      pad: { wrapped: padSlots.length, capacity: PAD_CAP },
      padSlots: padSlots.slice(),
      padVisible: padInstances,
      padCapacity: PAD_CAP,
      tray: { chocolates: trayTarget, capacity: TRAY_CAP },
      trayCount: trayTarget,
      trayCapacity: TRAY_CAP,
      trayVisible: trayInstances,
      golden: getGoldenState(),
      visibleCrates,
      closedCrateInstances: Math.max(0, visibleCrates - openShellInstances),
      cells: cells.length,
      pileRemainingBoxes: pile.reduce((sum, value) => sum + value, 0),
      challenge,
      huntGolden,
      busy: isBusy(),
      actionSpeed,
      pressState,
      trayState,
      trayDragging,
      panels: { active: panelActiveCount, total: panels.length },
      panelPool: PANEL_POOL,
      crateFades: crateFades.length,
      boxFades: 0,
      nodes: nodes.slice(),
      /* v0.7.2 additions */
      piles,
      totalPiles: piles.reduce((sum, entry) => sum + entry.count, 0),
      pouring: pouringList,
      heldChocolate,
      pileInstances,
      occluders: {
        shell: openShellInstances,
        emptyBox: emptyBoxVisible,
        table: tableMesh ? 1 : 0,
      },
      instances: {
        closedCrates: visibleCrates,
        openShells: openShellInstances,
        openBoxes: openBoxInstances,
        piles: pileInstances,
        pad: padInstances,
        tray: trayInstances,
        heldChocolate: heldChocolate.count,
        heldBoxes: handCount,
        foilScraps: foilActive,
      },
      instanceCaps: {
        closedCrates: cells.length,
        openShells: OPEN_SHELL_CAP,
        openBoxes: OPEN_BOX_CAP,
        piles: PILE_HEAP_CAP,
        pad: PAD_CAP,
        tray: TRAY_CAP,
        heldChocolate: HELD_CHOCO_CAP,
        heldBoxes: HELD_BOX_CAP,
      },
      caps: {
        openShell: OPEN_SHELL_CAP,
        openBox: OPEN_BOX_CAP,
        pile: PILE_HEAP_CAP,
        pad: PAD_CAP,
        tray: TRAY_CAP,
        held: HELD_CHOCO_CAP,
      },
    };
  }

  /* ------------------------------------------------------------------ *
   * per-frame fades / updates
   * ------------------------------------------------------------------ */

  function detectPileChanges() {
    for (let i = 0; i < cells.length; i += 1) {
      const before = prevPile[i] || 0;
      const now = pile[i] || 0;
      if (before > 0 && now <= 0) {
        fadeEmptyCrate(i);
      } else if (before !== now) {
        crateDirty = true;
      }
      prevPile[i] = now;
    }
  }

  function updateCrateFades(dt) {
    for (let i = crateFades.length - 1; i >= 0; i -= 1) {
      const fade = crateFades[i];
      fade.age += dt;
      if (fade.age < GHOST_MS / 1000) continue;
      crateFades.splice(i, 1);
      crateFadeByIndex[fade.index] = false;
      removeCrateCollider(fade.index);
      crateDirty = true;
    }
    const active = crateFades[0] || null;
    if (active && ghostMesh) {
      const center = centers[active.index];
      const k = clamp(active.age / (GHOST_MS / 1000), 0, 1);
      ghostMesh.visible = true;
      ghostMesh.material = ghostMaterial;
      ghostMesh.position.set(center.x, center.y, center.z);
      ghostMesh.scale.set(CRATE.d, CRATE.h, CRATE.w);
      ghostMaterial.opacity = 1 - k;
      ghostMaterial.transparent = true;
    } else if (ghostMesh) {
      ghostMesh.visible = false;
    }
  }

  function updateTweens(delta) {
    for (let i = tweens.length - 1; i >= 0; i -= 1) {
      const item = tweens[i];
      if (item.cancelled) {
        tweens.splice(i, 1);
        continue;
      }
      if (item.wait > 0) {
        item.wait -= delta * 1000;
        if (item.wait > 0) continue;
      }
      item.elapsed += delta * 1000;
      const k = clamp(item.elapsed / item.duration, 0, 1);
      if (item.onUpdate) {
        try {
          item.onUpdate(item.ease(k), k);
        } catch (error) {
          item.cancelled = true;
        }
      }
      if (k >= 1 || item.cancelled) {
        tweens.splice(i, 1);
        if (!item.cancelled && item.onDone) {
          try {
            item.onDone();
          } catch (error) {
            /* a visual completion must never stop the frame loop */
          }
        }
      }
    }
  }

  function update(dt, state, events) {
    if (!built) return;
    const delta = clamp(dt || 0, 0, 0.1);
    elapsed += delta;
    if (state) readState(state);
    detectPileChanges();
    if (crateDirty) flushCrateInstances();
    updateTweens(delta);
    updateCrateFades(delta);
    updatePanels(delta);
    updatePourBoxes(delta);
    updateScraps(delta);
    updateAutoStamp(delta);
    updateGolden(delta);
    updateHighlight(delta);
    updateHeldBoxes(delta);
    updateHeldChocolate(delta);
    if (openVisualDirty) syncOpenVisuals();
    syncTableBoxes(delta);
    syncPiles();
    syncPad();
    if (trayGroup) {
      const baseY = tableTop() + (trayDragging ? 0.022 : 0);
      trayGroup.position.y += (baseY - trayGroup.position.y) * Math.min(1, delta * 14);
    }
    syncTray();
    syncGoldenFromState();
  }

  /* ------------------------------------------------------------------ *
   * reset / init
   * ------------------------------------------------------------------ */

  function releaseAllFlyPools() {
    for (const name of Object.keys(flyPools)) {
      const pool = flyPools[name];
      if (!pool) continue;
      for (let i = 0; i < pool.cap; i += 1) {
        pool.items[i].active = false;
        hideInstancedSlot(pool.mesh, i);
      }
      pool.mesh.instanceMatrix.needsUpdate = true;
      pool.mesh.visible = false;
      pool.active = 0;
    }
  }

  function resetVisuals() {
    cancelTweens();
    crateFades.length = 0;
    for (const key of Object.keys(crateFadeByIndex)) delete crateFadeByIndex[key];
    autoStampLeft = 0;
    pressState = "idle";
    trayState = "idle";
    if (pressPiston) pressPiston.position.y = 0;
    if (openShellMesh) {
      openShellMesh.count = 0;
      openShellMesh.visible = false;
    }
    if (openBoxesMesh) {
      openBoxesMesh.count = 0;
      openBoxesMesh.visible = false;
    }
    for (const panel of panels) {
      panel.active = false;
      panel.mesh.visible = false;
      panel.material.opacity = 1;
    }
    panelActiveCount = 0;
    openShellInstances = 0;
    openBoxInstances = 0;
    openVisualDirty = true;
    if (ghostMesh) ghostMesh.visible = false;
    releaseAllFlyPools();
    for (const item of scraps) item.active = false;
    if (foilScrapMesh) {
      for (let i = 0; i < FOIL_SCRAP_CAP; i += 1) hideInstancedSlot(foilScrapMesh, i);
      foilScrapMesh.instanceMatrix.needsUpdate = true;
      foilScrapMesh.visible = false;
    }
    clearTrayHoles();
    trayPending = 0;
    for (const key of Object.keys(pendingPileBits)) delete pendingPileBits[key];
    pouring = Object.create(null);
    pourStates = Object.create(null);
    padIncoming = Object.create(null);
    padAnimating = Object.create(null);
    dragInfo = null;
    updateHeldChocolate(0);
    placingSlots = Object.create(null);
    for (let slot = 0; slot < 5; slot += 1) {
      const box = tableBoxes[slot];
      if (!box) continue;
      box.body.visible = false;
      box.lid.visible = false;
      box.bodyMat.opacity = 1;
      box.bodyMat.transparent = false;
      box.bodyMat.depthWrite = true;
      box.mode = "hidden";
      emptyBoxFadeAge[slot] = 0;
      emptyBoxFadeDone[slot] = false;
    }
    setHandCount(0);
    clearHighlights();
    clearGolden();
    trayDragging = false;
    if (trayGroup) trayGroup.position.set(TRAY_SPOT.x, tableTop(), TRAY_SPOT.z);
    syncTray();
  }

  function rebuildColliders() {
    const colliders = GW.world.colliders;
    if (Array.isArray(colliders) && colliders.__crateColliders) colliders.__crateColliders = Object.create(null);
    buildCrateColliders();
  }

  function reset(state) {
    if (!built) init(GW.world.scene || scene);
    if (!built) return false;
    applyDefaults();
    if (state) readState(state);
    prevPile = pile.slice();
    trayTargetPrev = trayTarget;
    resetVisuals();
    for (const index of openCrates) panelTossed[index] = true;
    rebuildColliders();
    crateDirty = true;
    openVisualDirty = true;
    flushCrateInstances();
    syncOpenVisuals();
    syncTableBoxes(0);
    syncPiles();
    syncPad();
    syncTray();
    setHandCount(handCount);
    updateHeldBoxes(0);
    updateHeldChocolate(0);
    syncGoldenFromState();
    updateGolden(0);
    return true;
  }

  function init(nextScene) {
    if (built) {
      if (nextScene && !scene) scene = nextScene;
      return true;
    }
    scene = nextScene || GW.world.scene || scene;
    if (!scene) return false;
    buildCells();
    buildCrates();
    buildOpenVisuals();
    buildTableBoxes();
    buildPiles();
    buildTearPad();
    buildTray();
    buildHeldBoxes();
    buildHeldChocolate();
    buildFlyPools();
    buildPress();
    buildGolden();
    buildHighlight();
    buildGhost();
    applyDefaults();
    prevPile = pile.slice();
    trayTargetPrev = trayTarget;
    crateDirty = true;
    openVisualDirty = true;
    flushCrateInstances();
    syncOpenVisuals();
    syncTableBoxes(0);
    syncPiles();
    syncPad();
    syncTray();
    setHandCount(0);
    updateHeldBoxes(0);
    updateHeldChocolate(0);
    buildCrateColliders();
    built = true;
    return true;
  }

  /* ------------------------------------------------------------------ *
   * object getters (interaction / QA)
   * ------------------------------------------------------------------ */

  function getTableObject() {
    return GW.world.refs ? GW.world.refs.table : null;
  }

  function getTrayObject() {
    return trayGroup;
  }

  function getTrayPosition() {
    if (!trayGroup) return null;
    return { x: trayGroup.position.x, y: trayGroup.position.y, z: trayGroup.position.z };
  }

  function getCratePosition() {
    if (openCrateIndex < 0) return null;
    const center = centers[openCrateIndex];
    return center ? { x: center.x, y: center.y, z: center.z } : null;
  }

  function getPressPosition() {
    return { x: PRESS_SPOT.x, y: tableTop(), z: PRESS_SPOT.z };
  }

  function getCrateObject() {
    if (openShellInstances > 0 && openShellMesh) return openShellMesh;
    return crateMesh;
  }

  function getPressObject() {
    return pressGroup;
  }

  function getOpenCrates() {
    return openCrates.slice();
  }

  function getPileMeshes() {
    return {
      crateMesh,
      crateLabelMesh,
      openShellMesh,
      openBoxesMesh,
      pileMesh,
      padMesh,
      trayChocoMesh,
      heldChocoMesh,
      heldMesh,
    };
  }

  /* ------------------------------------------------------------------ *
   * public API
   * ------------------------------------------------------------------ */

  GW.world.rig = {
    init,
    reset,
    update,
    getInteractables,
    isBuilt() {
      return built;
    },
    /* crate pile */
    crateIndexFromInstance,
    crateIndexFromOpenInstance,
    boxFromOpenInstance,
    isCrateExposed,
    isCrateOpen,
    exposedIndices,
    getCrateCell,
    getOpenCrates,
    openCrate,
    closeCrate,
    takeBoxVisual,
    fadeEmptyCrate,
    tossPanelsForOpen,
    updatePanels,
    /* table boxes + pour */
    syncTable,
    pourBox,
    pourBoxVisual: pourBox,
    pourTableBox: pourBox,
    isSlotPouring,
    getPourState,
    placeBoxVisual,
    openTableBox,
    takeChocolateVisual,
    fadeEmptyTableBox,
    pickupBoxVisual,
    /* tabletop heaps */
    pileFromInstance,
    setPileBits,
    setTablePile: setPileBits,
    getPileState,
    /* tear pad */
    setPadSlots,
    setPadCount,
    getPadState,
    getPadSlots() {
      return padSlots.slice();
    },
    padSlotFromInstance,
    getTearPadObject,
    getTearPadPosition,
    unwrapFromPadVisual,
    autoUnwrapVisual,
    /* drag */
    beginChocolateDrag,
    dropChocolate,
    returnChocolate,
    getHeldChocolateState,
    /* tray / press */
    setTrayCount,
    eatFromTrayVisual,
    pressTray,
    getPressStrikeMs,
    getPressZone,
    /* hand */
    setHandCount,
    getHeldState,
    /* golden */
    spawnGolden,
    getGoldenState,
    getGolden,
    clearGolden,
    getGoldenPosition,
    goldenBurst,
    /* QA / tuning */
    getRigState,
    getPileMeshes,
    setActionSpeed,
    getActionDuration,
    isBusy,
    /* objects */
    getTableObject,
    getTrayObject,
    getTrayPosition,
    getCratePosition,
    getCrateObject,
    getPressObject,
    getPressPosition,
    /* highlights */
    setDragState,
    setHighlight,
    clearHighlights,
    setCrateHighlight,
    setTableBoxHighlight,
    setChocolateHighlight,
    setTrayHighlight,
    setPressHighlight,
    setGoldenHighlight,
    autoPressStamp,
  };
  /* QA/frozen v0.7.1 API: rig.openCrates is a callable returning the list. */
  GW.world.rig.openCrates = getOpenCrates;
  Object.defineProperty(GW.world.rig, "openShellMesh", {
    get() {
      return openShellMesh;
    },
    configurable: true,
  });
  Object.defineProperty(GW.world.rig, "openBoxesMesh", {
    get() {
      return openBoxesMesh;
    },
    configurable: true,
  });
  Object.defineProperty(GW.world.rig, "pileMesh", {
    get() {
      return pileMesh;
    },
    configurable: true,
  });
  Object.defineProperty(GW.world.rig, "padMesh", {
    get() {
      return padMesh;
    },
    configurable: true,
  });
  Object.defineProperty(GW.world.rig, "trayMesh", {
    get() {
      return trayChocoMesh;
    },
    configurable: true,
  });
  Object.defineProperty(GW.world.rig, "heldChocolateMesh", {
    get() {
      return heldChocoMesh;
    },
    configurable: true,
  });
})();
