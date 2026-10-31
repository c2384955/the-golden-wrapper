/* OWNER: world-rig-dev — v0.7.3 manual rig (docs/14 §1.3/§2.4/§6, task-9).
 *
 * Right→left table workflow, instanced and state driven (no physics engine, no
 * external assets, no 24,000 meshes):
 *   - 50 closed crates in ONE InstancedMesh + label InstancedMesh (v0.7.2 pile),
 *     per-crate AABB colliders and the 0.8 s empty-crate ghost fade;
 *   - ONE open-shell InstancedMesh (<=50, dark lining + cut edges) that keeps
 *     PARTICIPATING IN RAYCAST as userData.type="occluder"/occluder="shell";
 *     the visual open-crate chocolate boxes have raycast OFF and are picked
 *     through an INVISIBLE padded proxy InstancedMesh (<=400, stable
 *     instanceId = crateIndex*8 + boxIndex, +0.05 m) — three r158 raycasts
 *     invisible objects (docs/14 §6);
 *   - 5 closed table chocolate boxes (body+lid) with INVISIBLE padded (+0.04 m)
 *     pick proxies; right-click pour animation tips the body -75°, opens the lid
 *     and pours 60 chocolates in 6 waves of 10 over 1.4 s onto the fixed heap;
 *     afterwards the empty body rests behind the heap as occluder("empty-box")
 *     and fades 0.8 s after that fixed stack empties (no instant refresh);
 *   - UNIFIED table stacks: 5 fixed (slot 0..4, z = 0.45) + up to 8 free stacks,
 *     one wrapped/bare chocolate InstancedMesh (cap 780 = 13 x 60), deterministic
 *     10 x 6 heap layout (3 cols x 2 rows per layer) seeded per stack; adding or
 *     removing a bit never re-lays-out the rest; hidden instances park at
 *     y=-80 / scale .001; one INVISIBLE padded box proxy per stack
 *     (userData.type="table-stack", stackId);
 *   - tray (unlocked by t1-tray): one group at data.tray.x/z (home 3.35/0.45),
 *     ONE InstancedMesh of 24 bare chocolates stacked 4 x 6, invisible padded
 *     pick proxy, right-hold drag via GW.world.drag + setTrayPositionVisual,
 *     conveyor dock detection;
 *   - conveyor dock (4.60,0.60) + animated belt slats + animated hatch door
 *     (450 ms open / 900 ms run / 350 ms close) and beginConveyorDeposit() for
 *     the tray-to-belt-to-hatch deposit animation; scene owns only the wall
 *     opening/frame/exterior alley;
 *   - right-click hand visual: ONE InstancedMesh of chocolateBox <=6 (real size)
 *     + ONE InstancedMesh of wrapped/bare chocolates <=6 (camera lower area,
 *     never raycastable); rig derives hand items from data.hand;
 *   - long-press unwrap visual reuses the M1–M3 tear choreography (lift/tilt
 *     0–120 ms, 2 foil scraps + fx.burst("foil",…,8–10) 100–220 ms, bare
 *     emerges 220–520 ms, tray landing 520–640 ms, 55 ms stagger) for the whole
 *     held batch; Tongs/Peeler/Gloves/press/tear-pad visuals are REMOVED;
 *   - pry: rattlePanelVisual() 280 ms shake + dust for the 1..3 non-crowbar
 *     hits, openCrate() full prying animation (panel toss + shell) on the final
 *     hit; 4-hit progress lives in state.data.pry;
 *   - golden wrapper keep (spawn/clear/beam), highlight box, ghost fade.
 *
 * The rig only animates; it never mutates game rules. update(dt,state,events)
 * re-derives every visible object from state.data (save v5).
 *
 * Public API (docs/14 §2/§4/§6; matched to interaction-v073 / Lead):
 *   init(scene), reset(state), update(dt, state, events), isBuilt()
 *   getInteractables(), getRigState(), getSceneQA()
 *   crate pile: crateIndexFromInstance(id), crateIndexFromOpenInstance(id),
 *     isCrateExposed(i), exposedIndices(), getCrateCell(i), openCrate(i),
 *     rattlePanelVisual(crateIndex, progress, needed) /
 *     rattlePanel({crateIndex, progress, needed}), fadeEmptyCrate(i),
 *     tossPanelsForOpen(i), updatePanels(dt), takeBoxVisual(crateIndex, boxIndex),
 *     boxFromOpenInstance(id)
 *   table boxes / stacks: syncTable(state), syncStacks(state), pourBox(slot),
 *     isSlotPouring(slot), getPourState(slot), placeBoxVisual(slot),
 *     stackFromInstance(id)->{stackId,bit}, setStackBits(stackId,bits,seed),
 *     getStackState(stackId), stackWorldPosition(stackId,bit),
 *     getStackMeshes()
 *   tray / conveyor: getTrayObject(), getTrayPosition() [core target state],
 *     getTrayWorldPosition(), setTrayPositionVisual(x,z,{docked}),
 *     setTrayPosition(x,z) [alias], isTrayDocked(), setTrayCount(n),
 *     getConveyorObject(), getConveyorZone() [plain rect],
 *     getConveyorDockPosition(), getConveyorPosition(), getDockPosition(),
 *     beginConveyorDeposit({count,onDone}), getConveyorState(),
 *     getHatchState(), setHatchOpen(v), autoConveyorRun() [cosmetic belt beat]
 *   hand / chocolate: getHandState(), getHeldState(), setHandCount(n) [legacy],
 *     pickChocolateVisual({source, stackId, count, wrapped}),
 *     placeChocolatesVisual({target, count}),
 *     unwrapHeldVisual({count, wrapped, trayUnlocked, trayCount, target, docked}),
 *     eatChocolateVisual({source, stackId}), eatFromTrayVisual()
 *   golden: spawnGolden(state), getGoldenState(), getGolden(),
 *     clearGolden(), getGoldenPosition(), goldenBurst()
 *   QA/polish: setActionSpeed(mult), getActionDuration(name), isBusy(),
 *     setHighlight(object, on, instanceId), clearHighlights(),
 *     setDragState(object, dragging), autoPressStamp() [legacy no-op]
 *     plus tolerant QA seeders setPileBits/setStacks/setHandItems/setPryProgress
 *   target types: crate-pile, crate-box, table-box, table-stack, tray,
 *     conveyor, table, golden, occluder (shell | empty-box)
 *   removed v0.7.2 APIs kept as tolerant no-op stubs (pad/press/tongs/peeler/
 *   chocolate camera drag) so a stale caller cannot crash the build.
 */
(() => {
  const GW = window.GW;
  GW.world = GW.world || {};
  const MAT = GW.world.materials || {};
  const T = (GW.TUNING && GW.TUNING) || {};
  const LAYOUT = T.layout || {};

  const TUNING_V073 = !!(
    (T.save && Number(T.save.version) >= 5) ||
    Number(T.version) >= 5 ||
    (LAYOUT.conveyor && LAYOUT.conveyor.dock)
  );

  function isNum(value) {
    return typeof value === "number" && isFinite(value);
  }

  function tunedNumber(source, key, fallback) {
    if (!TUNING_V073 || !source || !isNum(source[key])) return fallback;
    return source[key];
  }

  function tunedSpot(source, fallback) {
    if (TUNING_V073 && source && isNum(source.x) && isNum(source.z)) return { x: source.x, z: source.z };
    return { x: fallback.x, z: fallback.z };
  }

  /* frozen sizes (docs/14 §1.1 keeps the v0.7.2 physical sizes) */
  const CRATE = (() => {
    const source = T.crate && isNum(T.crate.w) && T.crate.w >= 1.0 ? T.crate : null;
    return { w: source ? source.w : 1.19, h: source && isNum(source.h) ? source.h : 0.74, d: source && isNum(source.d) ? source.d : 0.49 };
  })();
  const BOX = (() => {
    const source = T.chocolateBox && isNum(T.chocolateBox.w) && T.chocolateBox.w >= 0.5 ? T.chocolateBox : null;
    return { w: source ? source.w : 0.572, h: source && isNum(source.h) ? source.h : 0.35, d: source && isNum(source.d) ? source.d : 0.222 };
  })();
  const CHOCO = (() => {
    const source = T.chocolate && isNum(T.chocolate.w) && T.chocolate.w >= 0.15 ? T.chocolate : null;
    return { w: source ? source.w : 0.18, h: source && isNum(source.h) ? source.h : 0.032, d: source && isNum(source.d) ? source.d : 0.095 };
  })();
  const WRAP = (() => {
    const source = T.wrappedChocolate && isNum(T.wrappedChocolate.w) ? T.wrappedChocolate : null;
    return source
      ? { w: source.w, h: isNum(source.h) ? source.h : 0.034, d: isNum(source.d) ? source.d : 0.097 }
      : { w: CHOCO.w + 0.002, h: CHOCO.h + 0.002, d: CHOCO.d + 0.002 };
  })();

  /* crate pile */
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
  const PILE_TIERS = Array.isArray(PILE_CFG.tiers) && PILE_CFG.tiers.length
    ? PILE_CFG.tiers.map((tier) => ({
        rows: Array.isArray(tier.rows) ? tier.rows : [0, 0],
        cols: Array.isArray(tier.cols) ? tier.cols : [0, 0],
      }))
    : FALLBACK_TIERS;
  const ROWS_MAX = PILE_TIERS.reduce((max, tier) => Math.max(max, Math.floor(tier.rows[1]) || 0), 0);
  const PILE_GAP = tunedNumber(LAYOUT.pile, "gap", 0.01);
  const PITCH = { x: CRATE.d + PILE_GAP, y: CRATE.h + PILE_GAP, z: CRATE.w + PILE_GAP };
  const PILE_ORIGIN = (() => {
    const origin = LAYOUT.pile && TUNING_V073 ? LAYOUT.pile.origin : null;
    if (origin && isNum(origin.x) && isNum(origin.z)) return { x: origin.x, y: CRATE.h / 2, z: origin.z };
    return { x: -5.505, y: CRATE.h / 2, z: -3.0 };
  })();

  /* table right→left (docs/14 §1.2) */
  const CONTRACT_SLOTS = [
    { x: -2.65, z: 0.95 },
    { x: -1.6, z: 0.95 },
    { x: -0.55, z: 0.95 },
    { x: 0.5, z: 0.95 },
    { x: 1.55, z: 0.95 },
  ];
  const TABLE_CFG = LAYOUT.table || {};
  const TABLE_SLOTS = (() => {
    const slots = TABLE_CFG.boxSlots;
    const usable = TUNING_V073 && Array.isArray(slots) && slots.length === 5 && slots[0] && Number(slots[0].z) >= 0.8;
    if (!usable) return CONTRACT_SLOTS.map((slot) => ({ x: slot.x, z: slot.z }));
    return slots.slice(0, 5).map((slot, index) => ({
      x: isNum(slot.x) ? slot.x : CONTRACT_SLOTS[index].x,
      z: isNum(slot.z) ? slot.z : CONTRACT_SLOTS[index].z,
    }));
  })();
  const PILE_OFFSET_Z = (() => {
    const offset = TABLE_CFG.pileOffset;
    return TUNING_V073 && offset && isNum(offset.z) ? offset.z : -0.5;
  })();
  const TRAY_HOME = tunedSpot(TABLE_CFG.tray, { x: 3.35, z: 0.45 });
  const TRAY = { w: 1.14, h: 0.075, d: 0.44 };
  const TRAY_CAP = Math.max(1, Math.min(24, Math.floor(tunedNumber(TABLE_CFG.tray, "capacity", 24))));
  const TRAY_COLS = 3;
  const TRAY_ROWS = 2;
  const TRAY_LAYERS = 4;

  /* conveyor (docs/14 §1.2) */
  const CONV_CFG = LAYOUT.conveyor || {};
  const CONVEYOR_SPOT = tunedSpot(CONV_CFG, { x: 4.6, z: 0.6 });
  const CONV_DOCK = (() => {
    const dock = CONV_CFG.dock || {};
    return { w: isNum(dock.w) ? dock.w : 0.9, d: isNum(dock.d) ? dock.d : 0.56 };
  })();
  const CONV_HATCH = (() => {
    const hatch = CONV_CFG.hatch || {};
    return {
      x: isNum(hatch.x) ? hatch.x : 7.49,
      y: isNum(hatch.y) ? hatch.y : 1.45,
      z: isNum(hatch.z) ? hatch.z : 0.6,
      width: isNum(hatch.width) ? hatch.width : 1.2,
      height: isNum(hatch.height) ? hatch.height : 0.95,
    };
  })();
  const CONV_BELT = (() => {
    const belt = CONV_CFG.belt || {};
    return {
      minX: isNum(belt.minX) ? belt.minX : 5.1,
      maxX: isNum(belt.maxX) ? belt.maxX : 7.5,
      width: isNum(belt.width) ? belt.width : 0.56,
      topY: isNum(belt.topY) ? belt.topY : 0.98,
    };
  })();

  /* stacks + hand (docs/14 §2.4/§3) */
  const STACKS_CFG = LAYOUT.stacks || {};
  const STACK_MAX = 5 + Math.max(0, Math.min(8, Math.floor(isNum(STACKS_CFG.maxFree) ? STACKS_CFG.maxFree : 8)));
  const STACK_CAP = Math.max(1, Math.min(60, Math.floor(isNum(STACKS_CFG.capacity) ? STACKS_CFG.capacity : CHOCO_PER_BOX)));
  const HEAP_FALLBACK = [6, 6, 6, 6, 6, 6, 6, 6, 6, 6];
  const HEAP_LAYERS = Array.isArray(PILE_CFG.heapLayers) && PILE_CFG.heapLayers.length
    ? PILE_CFG.heapLayers.map((value) => Math.max(0, Math.floor(Number(value) || 0)))
    : HEAP_FALLBACK;
  const HEAP_LAYER_LIST = HEAP_LAYERS.reduce((sum, value) => sum + value, 0) > 0 ? HEAP_LAYERS : HEAP_FALLBACK;
  const HEAP_BITS = HEAP_LAYER_LIST.reduce((sum, value) => sum + value, 0) || STACK_CAP;
  const HEAP_PER_STACK = Math.min(HEAP_BITS, STACK_CAP);
  const HEAP_STEP_Y = WRAP.h + 0.002;
  const HEAP_STEP_X = WRAP.w + 0.006;
  const HEAP_STEP_Z = WRAP.d + 0.006;
  const HEAP_GRID = [3, 2];
  const STACK_VISUAL_CAP = 780;
  const TRAY_CAP_VIS = 24;
  const HAND_CHOCO_CAP_VIS = 6;
  const FLYING_CHOCO_CAP = 12;
  const VISIBLE_CHOCO_CAP = 822; // 780 stacks + 24 tray + 6 hand + 12 flying

  const HAND_CFG = LAYOUT.hand || {};
  const HAND_BASE = Math.max(1, Math.floor(isNum(HAND_CFG.baseCapacity) ? HAND_CFG.baseCapacity : 1));
  const HAND_CAPACITY_MAX = Math.max(1, Math.floor(isNum(HAND_CFG.capacityMax) ? HAND_CFG.capacityMax : 6));
  const HAND_BOX_CAP = Math.max(1, Math.min(HAND_CAPACITY_MAX, 6));
  const HAND_CHOCO_CAP = Math.max(1, Math.min(HAND_CAPACITY_MAX, 6));

  /* caps (docs/14 §7) */
  const OPEN_SHELL_CAP = 50;
  const OPEN_BOX_CAP = 400;
  const OPEN_BOX_PAD = 0.05;
  const TABLE_BOX_PAD = 0.04;
  const STACK_PROXY = { w: 0.65, d: 0.32 };
  const PANEL_POOL = 6;
  const PANEL_TOSS_MS = 1200;
  const PANEL_FADE_MS = 400;
  const FLY_CAP = 6;
  const FOIL_SCRAP_CAP = 6;
  const DEPOSIT_FLY_CAP = 12;
  const GHOST_MS = 800;
  const EMPTY_BOX_FADE_MS = 800;
  const POUR_REST_SLIDE = 0.48;

  function timing(key, fallback) {
    const source = T.timings || {};
    return TUNING_V073 && isNum(source[key]) ? source[key] : fallback;
  }

  const TIMINGS = {
    pryPanel: timing("pryPanelMs", 1200),
    pryShake: timing("pryShakeMs", 280),
    prySettle: timing("prySettleMs", 300),
    pour: timing("pourMs", 1400),
    takeBox: timing("takeBoxMs", 600),
    placeBox: timing("placeBoxMs", 600),
    dropArc: timing("dropArcMs", 180),
    unwrap: timing("unwrapMs", 640),
    unwrapStagger: timing("unwrapStaggerMs", 55),
    trayDock: timing("trayDockMs", 180),
    conveyorOpen: timing("conveyorOpenMs", 450),
    conveyorRun: timing("conveyorRunMs", 900),
    conveyorClose: timing("conveyorCloseMs", 350),
    eat: timing("eatMs", 500),
    buy: timing("buyMs", 375),
  };

  const ACTION_KEYS = {
    pry: "pryPanel", pryPanel: "pryPanel", pryShake: "pryShake", prySettle: "prySettle",
    pour: "pour", pourBox: "pour", takeBox: "takeBox", placeBox: "placeBox",
    drop: "dropArc", dropArc: "dropArc", unwrap: "unwrap", unwrapHeld: "unwrap",
    eat: "eat", buy: "buy", trayDock: "trayDock",
    conveyorOpen: "conveyorOpen", conveyorRun: "conveyorRun", conveyorClose: "conveyorClose",
  };

  /* ------------------------------------------------------------------ *
   * tolerant material / geometry helpers
   * ------------------------------------------------------------------ */

  const FALLBACK_COLORS = {
    wood: 0x6b3f24, woodDark: 0x4a2c18, crateLabel: 0xe8dcc0, chocolateBox: 0xd8cfbc,
    wrappedChocolate: 0xcfd6e4, chocolate: 0x3a1d10, steel: 0x8b9099, steelDark: 0x3c3f44,
    paper: 0xefe6d2, interior: 0x100c09, foilBright: 0xe8edf3, shadow: 0x000000,
    glow: 0xffd76a, goldWrapper: 0xd8b04a, gold: 0xffd76a, hazard: 0xb7a13a, belt: 0x2a2622,
  };
  const materialCache = Object.create(null);

  function materialOf(name) {
    if (materialCache[name]) return materialCache[name];
    let material = null;
    if (MAT && typeof MAT.get === "function") {
      try { material = MAT.get(name); } catch (error) { material = null; }
    }
    if (!material) material = new THREE.MeshBasicMaterial({ color: FALLBACK_COLORS[name] === undefined ? 0x888888 : FALLBACK_COLORS[name] });
    materialCache[name] = material;
    return material;
  }

  function clonedMaterial(name, params) {
    let material = null;
    if (MAT && typeof MAT.clone === "function") {
      try { material = MAT.clone(name, params || {}); } catch (error) { material = null; }
    }
    if (!material) material = new THREE.MeshLambertMaterial({ color: FALLBACK_COLORS[name] === undefined ? 0x888888 : FALLBACK_COLORS[name], transparent: true });
    if (params) {
      if (isNum(params.opacity)) material.opacity = params.opacity;
      if (params.transparent !== undefined) material.transparent = !!params.transparent;
      if (params.depthWrite !== undefined) material.depthWrite = !!params.depthWrite;
    }
    return material;
  }

  function geoBox(w, h, d) {
    if (MAT && typeof MAT.box === "function") { try { return MAT.box(w, h, d); } catch (error) { /* fall */ } }
    return new THREE.BoxGeometry(w, h, d);
  }

  function geoPlane(w, h) {
    if (MAT && typeof MAT.plane === "function") { try { return MAT.plane(w, h); } catch (error) { /* fall */ } }
    return new THREE.PlaneGeometry(w, h);
  }

  function geoCylinder(a, b, h, s) {
    if (MAT && typeof MAT.cylinder === "function") { try { return MAT.cylinder(a, b, h, s); } catch (error) { /* fall */ } }
    return new THREE.CylinderGeometry(a, b, h, s);
  }

  function repeatedTexture(name, u, v) {
    if (MAT && typeof MAT.repeated === "function") { try { return MAT.repeated(name, u, v); } catch (error) { return null; } }
    return null;
  }

  function textureOf(name) {
    if (MAT && typeof MAT.texture === "function") { try { return MAT.texture(name); } catch (error) { return null; } }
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
    const api = safeCorePile();
    if (!api || typeof api[name] !== "function") return fallback;
    try {
      const result = api[name].apply(api, args || []);
      return result === undefined ? fallback : result;
    } catch (error) {
      return fallback;
    }
  }

  const EASE = {
    linear: (k) => k,
    outCubic: (k) => 1 - Math.pow(1 - k, 3),
    inCubic: (k) => k * k * k,
    inQuad: (k) => k * k,
    inOutQuad: (k) => (k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2),
    smooth: (k) => k * k * (3 - 2 * k),
  };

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

  /* crate pile */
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
  let rattleByIndex = Object.create(null);

  /* table boxes + stacks */
  let tableData = [null, null, null, null, null];
  let tableBoxes = [];
  let placingSlots = Object.create(null);
  let slotPoured = [false, false, false, false, false];
  let emptyBoxFadeAge = [0, 0, 0, 0, 0];
  let emptyBoxFadeDone = [false, false, false, false, false];
  let stacks = [];
  let prevStackBits = [];
  let stackRemovedBits = [];
  let stackAddedBits = [];
  let stackLayouts = [];
  const pendingStackBits = Object.create(null);
  let stackDirty = true;
  let stackInstances = 0;
  let pouring = Object.create(null);
  let pourStates = Object.create(null);

  /* tray */
  let trayData = { unlocked: false, x: TRAY_HOME.x, z: TRAY_HOME.z, count: 0 };
  let trayPrevCount = 0;
  let trayDragging = false;
  let traySpawnPulse = 0;
  const trayHoles = Object.create(null);

  /* hand */
  let hand = { boxes: 0, chocolates: 0, wrapped: true, total: 0 };
  let handPrevTotal = 0;
  let handScale = 1;
  let handHoles = 0;

  /* conveyor */
  let conveyorState = {
    running: false, phase: "idle", age: 0, hatchT: 0, beltOffset: 0,
    depositCount: 0, depositSpawned: 0, depositDone: 0, onDone: null, items: [],
  };

  /* golden / misc */
  let challenge = 1;
  let huntGolden = 0;
  let nodes = [];
  let pryState = {};
  let actionSpeed = 1;

  /* visual objects */
  let crateMesh = null;
  let crateLabelMesh = null;
  let pileShadow = null;
  let openShellMesh = null;
  let openShellMap = [];
  let openShellInstances = 0;
  let openBoxesMesh = null;
  let openBoxProxyMesh = null;
  let openBoxCrateList = [];
  let openBoxIndexList = [];
  let openBoxProxySlots = 0;
  let openBoxInstances = 0;
  let openVisualDirty = true;
  let panels = [];
  let panelActiveCount = 0;
  let stackedMesh = null;
  let stackProxies = [];
  let trayGroup = null;
  let trayBase = null;
  let trayMesh = null;
  let trayProxy = null;
  let conveyorGroup = null;
  let conveyorSlats = null;
  let conveyorHatch = null;
  let conveyorProxy = null;
  let conveyorDock = null;
  let conveyorHatchProxy = null;
  let heldBoxMesh = null;
  let heldBoxGroup = null;
  let heldChocoMesh = null;
  let heldChocoGroup = null;
  let wrappedFlyMesh = null;
  let bareFlyMesh = null;
  let foilScrapMesh = null;
  let flyPools = {};
  let golden = null;
  let goldenGlow = null;
  let goldenHalo = null;
  let goldenBaseY = 0;
  let highlightBox = null;
  let highlightTargetKey = "";
  let ghostMesh = null;
  let ghostMaterial = null;

  const crateFades = [];
  const crateFadeByIndex = Object.create(null);
  const tweens = [];
  const scraps = [];
  const depositQueue = [];

  const dummy = new THREE.Object3D();
  const tmpStart = new THREE.Vector3();
  const tmpEnd = new THREE.Vector3();
  const tmpVec = new THREE.Vector3();
  const qStart = new THREE.Quaternion();
  const axisX = new THREE.Vector3(1, 0, 0);
  const axisY = new THREE.Vector3(0, 1, 0);

  /* ------------------------------------------------------------------ *
   * cells (core order; world positions from core.cellCenter)
   * ------------------------------------------------------------------ */

  function fallbackCells() {
    const out = [];
    for (let t = 0; t < PILE_TIERS.length; t += 1) {
      const tier = PILE_TIERS[t];
      for (let r = Math.floor(tier.rows[0]); r <= Math.floor(tier.rows[1]); r += 1) {
        for (let c = Math.floor(tier.cols[0]); c <= Math.floor(tier.cols[1]); c += 1) out.push({ i: out.length, t, r, c });
      }
    }
    return out;
  }

  function fallbackCenter(cell) {
    return {
      x: PILE_ORIGIN.x - cell.r * PITCH.x,
      y: PILE_ORIGIN.y + cell.t * PITCH.y,
      z: PILE_ORIGIN.z + cell.c * PITCH.z,
    };
  }

  function buildCells() {
    const coreCells = coreCall("cells", [], null);
    let list = Array.isArray(coreCells) && coreCells.length === PILE_CRATES ? coreCells : fallbackCells();
    if (!Array.isArray(list) || list.length !== PILE_CRATES) list = fallbackCells();
    cells = list.map((cell, index) => ({ i: toInt(cell.i, index), t: toInt(cell.t, 0), r: toInt(cell.r, 0), c: toInt(cell.c, 0) }));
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
      const coreCenter = coreCall("cellCenter", [cell], null);
      centers[i] = coreCenter && isNum(coreCenter.x) && isNum(coreCenter.y) && isNum(coreCenter.z)
        ? { x: coreCenter.x, y: coreCenter.y, z: coreCenter.z }
        : fallbackCenter(cell);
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
      i: index, t: cell.t, r: cell.r, c: cell.c,
      x: center.x, y: center.y, z: center.z,
      exposed: isCrateExposed(index), boxesLeft: pile[index] || 0,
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
   * state parsing
   * ------------------------------------------------------------------ */

  function freshPile() {
    return new Array(cells.length).fill(BOXES_PER_CRATE);
  }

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
        const char = text[text.length - 1 - Math.floor(i / 4)];
        if (char === undefined) continue;
        if (((parseInt(char, 16) >> i % 4) & 1) === 1) out.push(i);
      }
      return out;
    }
    if (isNum(raw)) {
      for (let i = 0; i < count; i += 1) if (Math.floor(raw / Math.pow(2, i)) % 2 === 1) out.push(i);
    }
    return out;
  }

  function bitsKey(bits) {
    return bits.length ? bits.join(",") : "-";
  }

  function stackIdOfSlot(slot) {
    for (let i = 0; i < stacks.length; i += 1) if (stacks[i].slot === slot) return i;
    return -1;
  }

  function parseStacks(rawStacks) {
    const list = [];
    if (Array.isArray(rawStacks)) {
      for (let i = 0; i < rawStacks.length && list.length < STACK_MAX; i += 1) {
        const entry = rawStacks[i];
        if (!entry || typeof entry !== "object") continue;
        const slot = Number.isInteger(entry.slot) ? entry.slot : -1;
        if (slot < -1 || slot > 4) continue;
        const bits = normalizeBits(entry.remaining, HEAP_PER_STACK);
        if (!bits.length) continue;
        list.push({
          stackId: list.length,
          slot,
          x: isNum(entry.x) ? entry.x : (slot >= 0 ? TABLE_SLOTS[slot].x : TRAY_HOME.x),
          z: isNum(entry.z) ? entry.z : (slot >= 0 ? TABLE_SLOTS[slot].z + PILE_OFFSET_Z : 0.45),
          seed: isNum(entry.seed) ? Math.floor(entry.seed) : (list.length + 1) * 7919,
          wrapped: entry.wrapped !== false,
          bits,
          count: bits.length,
        });
      }
    }
    return list;
  }

  function readState(state) {
    if (!state || !state.data) return false;
    stateRef = state;
    data = state.data;

    const nextPile = Array.isArray(data.pile) ? data.pile : null;
    if (nextPile && nextPile.length === cells.length) {
      for (let i = 0; i < cells.length; i += 1) pile[i] = Math.max(0, Math.floor(Number(nextPile[i]) || 0));
    }

    const nextOpen = [];
    const rawOpen = Array.isArray(data.openCrates) ? data.openCrates : [];
    for (const value of rawOpen) {
      const index = Math.floor(Number(value));
      if (Number.isInteger(index) && index >= 0 && index < cells.length && nextOpen.indexOf(index) < 0) nextOpen.push(index);
    }
    let openChanged = nextOpen.length !== openCrates.length;
    if (!openChanged) {
      for (let i = 0; i < nextOpen.length; i += 1) if (nextOpen[i] !== openCrates[i]) { openChanged = true; break; }
    }
    if (openChanged) { crateDirty = true; openVisualDirty = true; }
    openCrates = nextOpen;
    openCrateSet = Object.create(null);
    for (const index of openCrates) openCrateSet[index] = true;
    openCrateIndex = openCrates.length ? openCrates[openCrates.length - 1] : -1;

    for (let slot = 0; slot < 5; slot += 1) {
      const entry = Array.isArray(data.table) ? data.table[slot] : null;
      tableData[slot] = entry && typeof entry === "object"
        ? { chocolates: Math.max(0, Math.floor(Number(entry.chocolates) || 0)), open: !!entry.open }
        : null;
    }

    const nextStacks = parseStacks(data.stacks);
    const nextPrev = [];
    stackRemovedBits = [];
    stackAddedBits = [];
    for (let i = 0; i < nextStacks.length; i += 1) {
      const entry = nextStacks[i];
      const prev = prevStackBits[i] || [];
      const removed = [];
      const added = [];
      for (const bit of prev) if (entry.bits.indexOf(bit) < 0) removed.push(bit);
      for (const bit of entry.bits) if (prev.indexOf(bit) < 0) added.push(bit);
      stackRemovedBits[i] = removed;
      stackAddedBits[i] = added;
      nextPrev[i] = entry.bits.slice();
      if (!stackLayouts[i] || stackLayouts[i].seed !== entry.seed) stackLayouts[i] = buildHeapLayout(entry.seed);
    }
    if (nextStacks.length !== stacks.length) stackDirty = true;
    else {
      for (let i = 0; i < nextStacks.length; i += 1) {
        if (bitsKey(nextStacks[i].bits) !== bitsKey(stacks[i].bits)) { stackDirty = true; break; }
      }
    }
    prevStackBits = nextPrev;
    stacks = nextStacks;

    const trayEntry = data.tray && typeof data.tray === "object" ? data.tray : null;
    if (trayEntry) {
      const wasLocked = !trayData.unlocked;
      trayData = {
        unlocked: true,
        x: isNum(trayEntry.x) ? trayEntry.x : TRAY_HOME.x,
        z: isNum(trayEntry.z) ? trayEntry.z : TRAY_HOME.z,
        count: clamp(toInt(trayEntry.chocolates, 0), 0, TRAY_CAP),
      };
      if (wasLocked) traySpawnPulse = 1;
    } else {
      trayData = { unlocked: false, x: TRAY_HOME.x, z: TRAY_HOME.z, count: 0 };
      for (const key of Object.keys(trayHoles)) delete trayHoles[key];
    }
    if (trayData.count < trayPrevCount) {
      for (const key of Object.keys(trayHoles)) if (Number(key) >= trayData.count) delete trayHoles[key];
    }
    trayPrevCount = trayData.count;

    const rawHand = Array.isArray(data.hand) ? data.hand : [];
    let boxes = 0;
    let chocolates = 0;
    let wrapped = true;
    for (const item of rawHand) {
      if (!item || typeof item !== "object") continue;
      if (item.kind === "box") boxes += 1;
      else if (item.kind === "chocolate") {
        chocolates += 1;
        if (typeof item.wrapped === "boolean") wrapped = item.wrapped;
      }
    }
    const total = boxes + chocolates;
    if (total > handPrevTotal) handScale = 0.6;
    hand = { boxes, chocolates, wrapped, total };
    handPrevTotal = total;
    if (handHoles > chocolates) handHoles = chocolates;

    challenge = Number(data.challenge) || 1;
    huntGolden = data.huntGolden === 1 ? 1 : 0;
    nodes = Array.isArray(data.nodes) ? data.nodes : [];
    pryState = data.pry && typeof data.pry === "object" ? data.pry : {};
    return true;
  }

  function refreshFromState() {
    if (stateRef) readState(stateRef);
  }

  function applyDefaults() {
    pile = freshPile();
    prevPile = pile.slice();
    openCrates = [];
    openCrateSet = Object.create(null);
    openCrateIndex = -1;
    panelTossed = Object.create(null);
    rattleByIndex = Object.create(null);
    data = null;
    stateRef = null;
    tableData = [null, null, null, null, null];
    placingSlots = Object.create(null);
    slotPoured = [false, false, false, false, false];
    emptyBoxFadeAge = [0, 0, 0, 0, 0];
    emptyBoxFadeDone = [false, false, false, false, false];
    stacks = [];
    prevStackBits = [];
    stackRemovedBits = [];
    stackAddedBits = [];
    stackLayouts = [];
    for (const key of Object.keys(pendingStackBits)) delete pendingStackBits[key];
    pouring = Object.create(null);
    pourStates = Object.create(null);
    trayData = { unlocked: false, x: TRAY_HOME.x, z: TRAY_HOME.z, count: 0 };
    trayPrevCount = 0;
    trayDragging = false;
    traySpawnPulse = 0;
    for (const key of Object.keys(trayHoles)) delete trayHoles[key];
    hand = { boxes: 0, chocolates: 0, wrapped: true, total: 0 };
    handPrevTotal = 0;
    handScale = 1;
    handHoles = 0;
    challenge = 1;
    huntGolden = 0;
    nodes = [];
    pryState = {};
    conveyorState = { running: false, phase: "idle", age: 0, hatchT: 0, beltOffset: 0, depositCount: 0, depositSpawned: 0, depositDone: 0, onDone: null, items: [] };
    depositQueue.length = 0;
  }

  /* ------------------------------------------------------------------ *
   * tweens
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
  }

  function isBusy() {
    return tweens.length > 0 || conveyorState.running;
  }

  function scaled(ms) {
    return Math.max(60, (isNum(ms) ? ms : 400) * actionSpeed);
  }

  function getActionDuration(name) {
    const key = ACTION_KEYS[name] || name;
    return isNum(TIMINGS[key]) ? TIMINGS[key] : 400;
  }

  function setActionSpeed(mult) {
    const value = isNum(mult) && mult > 0 ? mult : 1;
    actionSpeed = clamp(value, 0.25, 1.5);
    return actionSpeed;
  }

  function fxBurst(kind, position, count, groundY) {
    const fx = GW.world.fx;
    if (!fx || typeof fx.burst !== "function" || !position) return false;
    try { return fx.burst(kind, position, count, groundY); } catch (error) { return false; }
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
    dummy.position.set(center.x + CRATE.d / 2 + 0.003, center.y, center.z);
    dummy.rotation.set(0, Math.PI / 2, 0);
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
    colliders.push({
      kind: "crate", crateIndex: index,
      minX: center.x - CRATE.d / 2, maxX: center.x + CRATE.d / 2,
      minZ: center.z - CRATE.w / 2, maxZ: center.z + CRATE.w / 2,
    });
    colliders.__crateColliders[index] = colliders[colliders.length - 1];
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
    for (let i = colliders.length - 1; i >= 0; i -= 1) if (colliders[i] && colliders[i].kind === "crate") colliders.splice(i, 1);
    if (colliders.__crateColliders) colliders.__crateColliders = Object.create(null);
    for (let i = 0; i < cells.length; i += 1) if (pile[i] > 0 && !crateFades.some((fade) => fade.index === i)) addCrateCollider(i);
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

    pileShadow = new THREE.Mesh(geoPlane(1, 1), clonedMaterial("shadow", { opacity: 0.5, transparent: true, depthWrite: false }));
    pileShadow.rotation.x = -Math.PI / 2;
    pileShadow.scale.set(CRATE.d + 0.3, 7.4, 1);
    pileShadow.position.set(PILE_ORIGIN.x - (ROWS_MAX / 2) * PITCH.x, 0.005, PILE_ORIGIN.z + 3.0);
    pileShadow.renderOrder = 2;
    pileShadow.raycast = () => {};
    scene.add(pileShadow);
  }

  /* ------------------------------------------------------------------ *
   * build: open-shell occluder + visual boxes + invisible box proxies
   * ------------------------------------------------------------------ */

  function addQuad(target, a, b, c, d, normal, color) {
    const verts = [a, b, c, a, c, d];
    const uvs = [[0, 0], [0, 1], [1, 1], [0, 0], [1, 1], [1, 0]];
    for (let i = 0; i < 6; i += 1) {
      target.positions.push(verts[i][0], verts[i][1], verts[i][2]);
      target.normals.push(normal[0], normal[1], normal[2]);
      target.uvs.push(uvs[i][0], uvs[i][1]);
      target.colors.push(color[0], color[1], color[2]);
    }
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
    addQuad(target, [-hx, -hy, -hz], [hx, -hy, -hz], [hx, -hy, hz], [-hx, -hy, hz], [0, -1, 0], wood);
    addQuad(target, [-hx, hy, hz], [hx, hy, hz], [hx, hy, -hz], [-hx, hy, -hz], [0, 1, 0], wood);
    addQuad(target, [-hx, -hy, hz], [-hx, hy, hz], [-hx, hy, -hz], [-hx, -hy, -hz], [-1, 0, 0], wood);
    addQuad(target, [-hx, -hy, -hz], [-hx, hy, -hz], [hx, hy, -hz], [hx, -hy, -hz], [0, 0, -1], wood);
    addQuad(target, [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz], [-hx, -hy, hz], [0, 0, 1], wood);
    addQuad(target, [-hx + t, -hy + t, hz - t], [hx - t, -hy + t, hz - t], [hx - t, -hy + t, -hz + t], [-hx + t, -hy + t, -hz + t], [0, 1, 0], dark);
    addQuad(target, [-hx + t, hy - t, -hz + t], [hx - t, hy - t, -hz + t], [hx - t, hy - t, hz - t], [-hx + t, hy - t, hz - t], [0, -1, 0], dark);
    addQuad(target, [-hx + t, -hy + t, -hz + t], [-hx + t, hy - t, -hz + t], [-hx + t, hy - t, hz - t], [-hx + t, -hy + t, hz - t], [1, 0, 0], dark);
    addQuad(target, [hx - t, -hy + t, -hz + t], [hx - t, hy - t, -hz + t], [hx - t, hy - t, hz - t], [hx - t, -hy + t, hz - t], [-1, 0, 0], dark);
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
    const shellMap = repeatedTexture("wood", 1, 1);
    const shellMaterial = shellMap
      ? new THREE.MeshLambertMaterial({ map: shellMap, vertexColors: true })
      : new THREE.MeshLambertMaterial({ vertexColors: true });
    openShellMesh = new THREE.InstancedMesh(buildOpenShellGeometry(), shellMaterial, OPEN_SHELL_CAP);
    openShellMesh.name = "openCrateShells";
    openShellMesh.userData.type = "occluder";
    openShellMesh.userData.occluder = "shell";
    openShellMesh.frustumCulled = false;
    openShellMesh.visible = false;
    openShellMesh.count = 0;
    scene.add(openShellMesh);

    openBoxesMesh = new THREE.InstancedMesh(geoBox(BOX.d, BOX.h, BOX.w), materialOf("chocolateBox"), OPEN_BOX_CAP);
    openBoxesMesh.name = "openCrateBoxes";
    openBoxesMesh.frustumCulled = false;
    openBoxesMesh.raycast = () => {};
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

    openBoxProxyMesh = new THREE.InstancedMesh(
      geoBox(BOX.d + OPEN_BOX_PAD, BOX.h + OPEN_BOX_PAD, BOX.w + OPEN_BOX_PAD),
      new THREE.MeshBasicMaterial({ color: 0xffffff }),
      OPEN_BOX_CAP
    );
    openBoxProxyMesh.name = "openBoxPickProxies";
    openBoxProxyMesh.userData.type = "crate-box";
    openBoxProxyMesh.frustumCulled = false;
    openBoxProxyMesh.visible = false;
    for (let i = 0; i < OPEN_BOX_CAP; i += 1) hideInstancedSlot(openBoxProxyMesh, i);
    openBoxProxyMesh.instanceMatrix.needsUpdate = true;
    scene.add(openBoxProxyMesh);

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
      panels.push({ mesh, material, active: false, age: 0, velocity: new THREE.Vector3(), spin: new THREE.Vector3() });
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
    let proxyCount = 0;
    for (let i = 0; i < OPEN_BOX_CAP; i += 1) hideInstancedSlot(openBoxProxyMesh, i);
    for (const index of openCrates) {
      const boxesLeft = clamp(pile[index] || 0, 0, BOXES_PER_CRATE);
      if (boxesLeft <= 0) continue;
      const center = centers[index];
      for (let boxIndex = 0; boxIndex < BOXES_PER_CRATE; boxIndex += 1) {
        const present = boxIndex < boxesLeft;
        openBoxLocalPosition(boxIndex, tmpVec);
        const x = center.x + tmpVec.x;
        const y = center.y + tmpVec.y;
        const z = center.z + tmpVec.z;
        if (present && boxCount < OPEN_BOX_CAP) {
          dummy.position.set(x, y, z);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          openBoxesMesh.setMatrixAt(boxCount, dummy.matrix);
          openBoxCrateList[boxCount] = index;
          openBoxIndexList[boxCount] = boxIndex;
          boxCount += 1;
        }
        const proxyInstance = openBoxProxyId(index, boxIndex);
        if (proxyInstance < OPEN_BOX_CAP && present) {
          dummy.position.set(x + BOX.d * 0.02, y, z);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          openBoxProxyMesh.setMatrixAt(proxyInstance, dummy.matrix);
          proxyCount += 1;
        }
      }
    }
    for (let i = boxCount; i < OPEN_BOX_CAP; i += 1) hideInstancedSlot(openBoxesMesh, i);
    openBoxesMesh.count = boxCount;
    openBoxesMesh.visible = boxCount > 0;
    openBoxesMesh.instanceMatrix.needsUpdate = true;
    openBoxProxyMesh.count = OPEN_BOX_CAP;
    openBoxProxyMesh.visible = false;
    openBoxProxyMesh.instanceMatrix.needsUpdate = true;
    openBoxProxySlots = proxyCount;
    openBoxInstances = boxCount;
    openVisualDirty = false;
  }

  function openBoxProxyId(crateIndex, boxIndex) {
    return crateIndex * 8 + boxIndex;
  }

  function boxFromOpenInstance(instanceId) {
    if (!Number.isInteger(instanceId) || instanceId < 0 || instanceId >= OPEN_BOX_CAP) return null;
    const crateIndex = Math.floor(instanceId / BOXES_PER_CRATE);
    const boxIndex = instanceId % BOXES_PER_CRATE;
    if (!openCrateSet[crateIndex]) return null;
    if (boxIndex >= clamp(pile[crateIndex] || 0, 0, BOXES_PER_CRATE)) return null;
    return { crateIndex, boxIndex };
  }

  function tossPanelsForOpen(index) {
    if (!built || !Number.isInteger(index) || index < 0 || index >= cells.length) return false;
    if (!(pile[index] > 0)) return false;
    if (!panels.length) return false;
    let panel = null;
    for (const entry of panels) if (!entry.active) { panel = entry; break; }
    if (!panel) {
      panel = panels[0];
      let age = -1;
      for (const entry of panels) if (entry.active && entry.age > age) { age = entry.age; panel = entry; }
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

  /* ------------------------------------------------------------------ *
   * build: 5 closed table boxes (body+lid) + invisible padded proxies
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
    box.material.opacity = 1;
    box.material.transparent = false;
    box.material.depthWrite = true;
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
    for (let slot = 0; slot < 5; slot += 1) {
      const material = clonedMaterial("chocolateBox", { transparent: true, opacity: 1, depthWrite: true });
      const body = new THREE.Mesh(geoBox(BOX.w, BOX.h, BOX.d), material);
      body.name = "tableBoxBody" + slot;
      body.userData.type = "table-box";
      body.userData.slot = slot;
      body.raycast = () => {};
      body.visible = false;
      scene.add(body);
      const lid = new THREE.Mesh(geoBox(BOX.w, BOX_LID_H, BOX.d), material);
      lid.name = "tableBoxLid" + slot;
      lid.userData.type = "table-box";
      lid.userData.slot = slot;
      lid.raycast = () => {};
      lid.visible = false;
      scene.add(lid);
      const proxy = new THREE.Mesh(
        geoBox(BOX.w + TABLE_BOX_PAD, BOX.h + TABLE_BOX_PAD, BOX.d + TABLE_BOX_PAD),
        new THREE.MeshBasicMaterial({ color: 0xffffff })
      );
      proxy.name = "tableBoxProxy" + slot;
      proxy.userData.type = "table-box";
      proxy.userData.slot = slot;
      proxy.visible = false;
      proxy.position.set(0, -80, 0);
      scene.add(proxy);
      tableBoxes.push({ slot, body, lid, proxy, material, mode: "hidden" });
    }
  }

  function syncTableBoxes(dt) {
    for (let slot = 0; slot < 5; slot += 1) {
      const box = tableBoxes[slot];
      if (!box) continue;
      const closed = !!tableData[slot] && !placingSlots[slot];
      const fixedStackId = stackIdOfSlot(slot);
      const hasFixedStack = fixedStackId >= 0;
      const proxyValid = closed && !pouring[slot];
      if (proxyValid) {
        closedBodyPose(slot, box.proxy.position);
        box.proxy.position.set(TABLE_SLOTS[slot].x, tableTop() + BOX.h / 2 + 0.02, TABLE_SLOTS[slot].z);
        box.proxy.scale.set(1, 1, 1);
      } else {
        box.proxy.position.set(0, -80, 0);
        box.proxy.scale.set(0.001, 0.001, 0.001);
      }
      if (pouring[slot] || placingSlots[slot]) continue;
      if (closed) {
        if (box.mode !== "closed") setClosedBox(slot);
        emptyBoxFadeAge[slot] = 0;
        emptyBoxFadeDone[slot] = false;
        slotPoured[slot] = false;
      } else if (hasFixedStack) {
        if (!slotPoured[slot]) {
          slotPoured[slot] = true;
          emptyBoxFadeAge[slot] = 0;
          emptyBoxFadeDone[slot] = false;
        }
        if (box.mode !== "empty" && box.mode !== "fading") setEmptyBox(slot);
        emptyBoxFadeAge[slot] = 0;
        emptyBoxFadeDone[slot] = false;
        if (box.material.opacity !== 1) {
          box.material.opacity = 1;
          box.material.transparent = false;
          box.material.depthWrite = true;
        }
        box.body.visible = true;
      } else if (slotPoured[slot] && !emptyBoxFadeDone[slot]) {
        if (box.mode !== "fading" && box.mode !== "empty") setEmptyBox(slot);
        emptyBoxFadeAge[slot] += dt;
        const k = clamp(emptyBoxFadeAge[slot] / (EMPTY_BOX_FADE_MS / 1000), 0, 1);
        box.mode = "fading";
        box.material.transparent = true;
        box.material.depthWrite = false;
        box.material.opacity = 1 - k;
        if (k >= 1) {
          emptyBoxFadeDone[slot] = true;
          box.mode = "hidden";
          box.body.visible = false;
          box.material.opacity = 1;
          box.material.transparent = false;
          box.material.depthWrite = true;
        }
      } else {
        hideTableBox(slot);
      }
    }
  }

  /* ------------------------------------------------------------------ *
   * build: unified table stacks — ONE wrapped/bare InstancedMesh (cap 780)
   * + ONE invisible padded proxy per stack
   * ------------------------------------------------------------------ */

  function buildHeapLayout(seed) {
    const entries = new Array(HEAP_PER_STACK);
    const cols = HEAP_GRID[0];
    const rows = HEAP_GRID[1];
    let bit = 0;
    for (let layer = 0; layer < HEAP_LAYER_LIST.length && bit < HEAP_PER_STACK; layer += 1) {
      const count = HEAP_LAYER_LIST[layer];
      for (let j = 0; j < count && bit < HEAP_PER_STACK; j += 1) {
        const col = j % cols;
        const row = Math.floor(j / cols) % rows;
        entries[bit] = {
          x: (col - (cols - 1) / 2) * HEAP_STEP_X + (seededUnit(seed, bit, 1) - 0.5) * 0.014,
          y: WRAP.h / 2 + layer * HEAP_STEP_Y + 0.001,
          z: (row - (rows - 1) / 2) * HEAP_STEP_Z + (seededUnit(seed, bit, 2) - 0.5) * 0.014,
          rot: (seededUnit(seed, bit, 3) - 0.5) * 0.16,
        };
        bit += 1;
      }
    }
    for (let i = bit; i < HEAP_PER_STACK; i += 1) entries[i] = { x: 0, y: WRAP.h / 2, z: 0, rot: 0 };
    return { seed, entries };
  }

  function heapEntryOf(stackId, bit) {
    const layout = stackLayouts[stackId];
    if (!layout || !layout.entries[bit]) return null;
    return layout.entries[bit];
  }

  function stackWorldPosition(stackId, bit, out) {
    if (!Number.isInteger(stackId) || stackId < 0 || stackId >= stacks.length) return null;
    const stack = stacks[stackId];
    const entry = heapEntryOf(stackId, bit) || { x: 0, y: WRAP.h / 2, z: 0 };
    out.set(stack.x + entry.x, tableTop() + entry.y, stack.z + entry.z);
    return out;
  }

  function stackHeight(count) {
    const layers = Math.max(1, Math.ceil(clamp(count, 1, HEAP_PER_STACK) / HEAP_GRID[0] / HEAP_GRID[1]));
    return layers * HEAP_STEP_Y + 0.03;
  }

  function buildStacks() {
    stackedMesh = new THREE.InstancedMesh(geoBox(WRAP.w, WRAP.h, WRAP.d), materialOf("wrappedChocolate"), STACK_VISUAL_CAP);
    stackedMesh.name = "tableStacks";
    stackedMesh.userData.type = "table-stack";
    stackedMesh.frustumCulled = false;
    stackedMesh.raycast = () => {}; // one padded proxy per stack is the pick target
    stackedMesh.count = STACK_VISUAL_CAP;
    for (let i = 0; i < STACK_VISUAL_CAP; i += 1) hideInstancedSlot(stackedMesh, i);
    scene.add(stackedMesh);

    stackProxies = [];
    for (let i = 0; i < STACK_MAX; i += 1) {
      const proxy = new THREE.Mesh(geoBox(1, 1, 1), new THREE.MeshBasicMaterial({ color: 0xffffff }));
      proxy.name = "stackProxy" + i;
      proxy.userData.type = "table-stack";
      proxy.userData.stackId = i;
      proxy.visible = false;
      proxy.position.set(0, -80, 0);
      proxy.scale.set(0.001, 0.001, 0.001);
      scene.add(proxy);
      stackProxies.push(proxy);
    }
    stackDirty = true;
  }

  const WRAPPED_COLOR = new THREE.Color(1, 1, 1);
  const BARE_COLOR = new THREE.Color(0.62, 0.38, 0.24);
  const stackColor = new THREE.Color();

  function syncStackInstances() {
    if (!stackedMesh) return;
    for (let i = 0; i < STACK_VISUAL_CAP; i += 1) hideInstancedSlot(stackedMesh, i);
    let shown = 0;
    for (let stackId = 0; stackId < stacks.length; stackId += 1) {
      const stack = stacks[stackId];
      if (stack.slot >= 0 && pouring[stack.slot]) continue;
      const color = stack.wrapped ? WRAPPED_COLOR : BARE_COLOR;
      for (let b = 0; b < stack.bits.length; b += 1) {
        const bit = stack.bits[b];
        if (bit < 0 || bit >= HEAP_PER_STACK) continue;
        const instance = stackId * HEAP_PER_STACK + bit;
        if (instance >= STACK_VISUAL_CAP) continue;
        if (pendingStackBits[instance]) continue;
        const entry = heapEntryOf(stackId, bit);
        if (!entry) continue;
        dummy.position.set(stack.x + entry.x, tableTop() + entry.y, stack.z + entry.z);
        dummy.rotation.set(0, entry.rot, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        stackedMesh.setMatrixAt(instance, dummy.matrix);
        stackColor.copy(color);
        stackedMesh.setColorAt(instance, stackColor);
        shown += 1;
      }
      const proxy = stackProxies[stackId];
      if (proxy) {
        const height = stackHeight(stack.count);
        proxy.position.set(stack.x, tableTop() + height / 2, stack.z);
        proxy.scale.set(STACK_PROXY.w, height, STACK_PROXY.d);
      }
    }
    for (let i = stacks.length; i < stackProxies.length; i += 1) {
      const proxy = stackProxies[i];
      if (proxy) {
        proxy.position.set(0, -80, 0);
        proxy.scale.set(0.001, 0.001, 0.001);
      }
    }
    stackedMesh.instanceMatrix.needsUpdate = true;
    if (stackedMesh.instanceColor) stackedMesh.instanceColor.needsUpdate = true;
    stackedMesh.visible = shown > 0;
    stackInstances = shown;
    stackDirty = false;
  }

  function stackFromInstance(instanceId) {
    if (!Number.isInteger(instanceId) || instanceId < 0 || instanceId >= STACK_VISUAL_CAP) return null;
    const stackId = Math.floor(instanceId / HEAP_PER_STACK);
    if (stackId >= stacks.length) return null;
    return { stackId, bit: instanceId % HEAP_PER_STACK };
  }

  function getStackState(stackId) {
    if (!Number.isInteger(stackId) || stackId < 0 || stackId >= stacks.length) return null;
    const stack = stacks[stackId];
    return { stackId, slot: stack.slot, x: stack.x, z: stack.z, seed: stack.seed, wrapped: stack.wrapped, count: stack.count, bits: stack.bits.slice() };
  }

  function setStackBits(stackId, bits, seed) {
    if (!built || !Number.isInteger(stackId) || stackId < 0 || stackId >= STACK_MAX) return false;
    const normalized = normalizeBits(bits, HEAP_PER_STACK);
    const existing = stacks[stackId] || {
      stackId, slot: -1, x: TRAY_HOME.x, z: 0.45, seed: (stackId + 1) * 7919, wrapped: true, bits: [], count: 0,
    };
    const nextSeed = isNum(seed) ? Math.floor(seed) : existing.seed;
    const next = Object.assign({}, existing, { stackId, seed: nextSeed, bits: normalized, count: normalized.length });
    stacks[stackId] = next;
    if (!stackLayouts[stackId] || stackLayouts[stackId].seed !== nextSeed) stackLayouts[stackId] = buildHeapLayout(nextSeed);
    stackDirty = true;
    syncStackInstances();
    return true;
  }

  function getStackMeshes() {
    return { stackedMesh, stackProxies: stackProxies.slice() };
  }

  /* ------------------------------------------------------------------ *
   * build: tray (unlocked by t1-tray) + 24 stacked bare chocolates
   * ------------------------------------------------------------------ */

  function trayLocalPosition(index, out) {
    const layer = Math.floor(index / (TRAY_COLS * TRAY_ROWS));
    const within = index % (TRAY_COLS * TRAY_ROWS);
    const col = within % TRAY_COLS;
    const row = Math.floor(within / TRAY_COLS);
    out.set(
      (col - (TRAY_COLS - 1) / 2) * (CHOCO.w + 0.006),
      0.058 + CHOCO.h / 2 + layer * (CHOCO.h + 0.001),
      (row - (TRAY_ROWS - 1) / 2) * (CHOCO.d + 0.006)
    );
    return out;
  }

  function trayWorldPosition(index, out) {
    trayLocalPosition(index, out);
    out.x += trayGroup ? trayGroup.position.x : trayData.x;
    out.y += trayGroup ? trayGroup.position.y : tableTop();
    out.z += trayGroup ? trayGroup.position.z : trayData.z;
    return out;
  }

  function buildTray() {
    trayGroup = new THREE.Group();
    trayGroup.name = "tray";
    trayGroup.position.set(trayData.x, tableTop(), trayData.z);
    trayGroup.userData.type = "tray";
    trayGroup.userData.draggable = true;

    trayBase = new THREE.Mesh(geoBox(TRAY.w, 0.035, TRAY.d), materialOf("steel"));
    trayBase.position.y = 0.0175;
    trayBase.userData.type = "tray";
    trayGroup.add(trayBase);

    const liner = new THREE.Mesh(geoBox(TRAY.w - 0.06, 0.008, TRAY.d - 0.06), materialOf("interior"));
    liner.position.y = 0.039;
    liner.userData.type = "tray";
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
    rim.userData.type = "tray";
    trayGroup.add(rim);

    trayProxy = new THREE.Mesh(geoBox(TRAY.w + 0.02, 0.12, TRAY.d + 0.02), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    trayProxy.name = "trayPickProxy";
    trayProxy.userData.type = "tray";
    trayProxy.visible = false;
    trayProxy.position.set(0, -80, 0);
    trayGroup.add(trayProxy);

    trayMesh = new THREE.InstancedMesh(geoBox(CHOCO.w, CHOCO.h, CHOCO.d), materialOf("chocolate"), TRAY_CAP);
    trayMesh.name = "trayChocolates";
    trayMesh.frustumCulled = false;
    trayMesh.raycast = () => {};
    for (let i = 0; i < TRAY_CAP; i += 1) hideInstancedSlot(trayMesh, i);
    trayMesh.instanceMatrix.needsUpdate = true;
    trayGroup.add(trayMesh);

    trayGroup.visible = false;
    scene.add(trayGroup);
  }

  function syncTray() {
    if (!trayGroup || !trayMesh) return;
    trayGroup.visible = !!trayData.unlocked;
    if (!trayData.unlocked) {
      trayProxy.position.set(0, -80, 0);
      return;
    }
    if (!trayDragging) {
      trayGroup.position.x = trayData.x;
      trayGroup.position.z = trayData.z;
    }
    const baseY = tableTop() + (trayDragging ? 0.022 : 0);
    trayGroup.position.y += (baseY - trayGroup.position.y) * 0.35;
    const pulse = 1 + traySpawnPulse * 0.12;
    trayGroup.scale.set(pulse, pulse, pulse);
    const target = clamp(trayData.count, 0, TRAY_CAP);
    let shown = 0;
    for (let i = 0; i < TRAY_CAP; i += 1) {
      if (i >= target || trayHoles[i]) {
        hideInstancedSlot(trayMesh, i);
        continue;
      }
      trayLocalPosition(i, tmpVec);
      dummy.position.copy(tmpVec);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      trayMesh.setMatrixAt(i, dummy.matrix);
      shown += 1;
    }
    trayMesh.instanceMatrix.needsUpdate = true;
    trayMesh.visible = shown > 0;
    trayProxy.position.set(0, 0.06 + 0.06, 0);
    trayProxy.scale.set(1, 1, 1);
    trayInstances = shown;
  }

  let trayInstances = 0;
  let dockedState = false;

  function getConveyorZone() {
    return {
      minX: CONVEYOR_SPOT.x - CONV_DOCK.w / 2,
      maxX: CONVEYOR_SPOT.x + CONV_DOCK.w / 2,
      minZ: CONVEYOR_SPOT.z - CONV_DOCK.d / 2,
      maxZ: CONVEYOR_SPOT.z + CONV_DOCK.d / 2,
    };
  }

  function getConveyorDockPosition() {
    return { x: CONVEYOR_SPOT.x, y: tableTop(), z: CONVEYOR_SPOT.z };
  }

  function isTrayDocked() {
    if (!trayData.unlocked) return false;
    const zone = getConveyorZone();
    return trayData.x >= zone.minX && trayData.x <= zone.maxX && trayData.z >= zone.minZ && trayData.z <= zone.maxZ;
  }

  function getTrayPosition() {
    return { x: trayData.x, z: trayData.z };
  }

  function getTrayWorldPosition() {
    if (!trayGroup) return { x: trayData.x, y: tableTop(), z: trayData.z };
    return { x: trayGroup.position.x, y: trayGroup.position.y, z: trayGroup.position.z };
  }

  function getTrayObject() {
    return trayGroup;
  }

  function setTrayPositionVisual(x, z, options) {
    if (!built) return false;
    refreshFromState();
    if (!trayData.unlocked) return false;
    if (!isNum(x) || !isNum(z)) return false;
    trayData.x = x;
    trayData.z = z;
    if (options && options.docked) trayDragging = false;
    if (trayGroup && !trayDragging) {
      trayGroup.position.x = x;
      trayGroup.position.z = z;
    }
    if (options && options.release === true) trayDragging = false;
    syncTray();
    return true;
  }

  /* ------------------------------------------------------------------ *
   * build: hand visual (box InstancedMesh + chocolate InstancedMesh)
   * ------------------------------------------------------------------ */

  function buildHand() {
    heldBoxGroup = new THREE.Group();
    heldBoxGroup.name = "heldBoxes";
    heldBoxGroup.visible = false;
    heldBoxMesh = new THREE.InstancedMesh(geoBox(BOX.w, BOX.h, BOX.d), materialOf("chocolateBox"), HAND_BOX_CAP);
    heldBoxMesh.name = "heldBoxesMesh";
    heldBoxMesh.frustumCulled = false;
    heldBoxMesh.raycast = () => {};
    heldBoxMesh.instanceMatrix.needsUpdate = true;
    heldBoxGroup.add(heldBoxMesh);
    scene.add(heldBoxGroup);

    heldChocoGroup = new THREE.Group();
    heldChocoGroup.name = "heldChocolate";
    heldChocoGroup.visible = false;
    heldChocoMesh = new THREE.InstancedMesh(geoBox(WRAP.w, WRAP.h, WRAP.d), materialOf("wrappedChocolate"), HAND_CHOCO_CAP);
    heldChocoMesh.name = "heldChocolateMesh";
    heldChocoMesh.frustumCulled = false;
    heldChocoMesh.raycast = () => {};
    for (let i = 0; i < HAND_CHOCO_CAP; i += 1) hideInstancedSlot(heldChocoMesh, i);
    heldChocoMesh.instanceMatrix.needsUpdate = true;
    heldChocoGroup.add(heldChocoMesh);
    scene.add(heldChocoGroup);
  }

  function updateHand(dt) {
    if (!heldBoxGroup || !heldChocoGroup) return;
    const camera = GW.world.camera;
    handScale += (1 - handScale) * Math.min(1, dt * 12);
    if (!camera) {
      heldBoxGroup.visible = false;
      heldChocoGroup.visible = false;
      return;
    }
    camera.updateMatrixWorld();
    heldBobPhase += dt;
    const bob = Math.sin(heldBobPhase * 2.1) * 0.006;

    const boxCount = clamp(hand.boxes, 0, HAND_BOX_CAP);
    heldBoxMesh.count = boxCount;
    heldBoxGroup.visible = boxCount > 0;
    if (boxCount > 0) {
      tmpVec.set(-0.34, -0.28 - Math.max(0, boxCount - 1) * 0.05 + bob, -0.62);
      heldBoxGroup.position.copy(camera.position).add(tmpVec.applyQuaternion(camera.quaternion));
      heldBoxGroup.quaternion.copy(camera.quaternion);
      heldBoxGroup.scale.setScalar(handScale);
      for (let i = 0; i < boxCount; i += 1) {
        dummy.position.set((i % 2 === 0 ? 1 : -1) * 0.012, -i * (BOX.h + 0.008), i * 0.008);
        dummy.rotation.set(0, (i - 1) * 0.05, i % 2 === 0 ? 0.02 : -0.02);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        heldBoxMesh.setMatrixAt(i, dummy.matrix);
      }
      heldBoxMesh.instanceMatrix.needsUpdate = true;
    }

    const chocoCount = clamp(hand.chocolates - handHoles, 0, HAND_CHOCO_CAP);
    heldChocoMesh.count = chocoCount;
    heldChocoGroup.visible = chocoCount > 0;
    if (chocoCount > 0) {
      tmpVec.set(0.17, -0.27 + bob, -0.5);
      heldChocoGroup.position.copy(camera.position).add(tmpVec.applyQuaternion(camera.quaternion));
      heldChocoGroup.quaternion.copy(camera.quaternion);
      heldChocoGroup.scale.setScalar(handScale);
      const color = hand.wrapped ? WRAPPED_COLOR : BARE_COLOR;
      for (let i = 0; i < chocoCount; i += 1) {
        const col = i % 2;
        const layer = Math.floor(i / 2);
        dummy.position.set((col - 0.5) * (WRAP.w + 0.012), layer * (WRAP.h + 0.002) - 0.02, layer * 0.004);
        dummy.rotation.set(0, col === 0 ? 0.04 : -0.05, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        heldChocoMesh.setMatrixAt(i, dummy.matrix);
        stackColor.copy(color);
        heldChocoMesh.setColorAt(i, stackColor);
      }
      heldChocoMesh.instanceMatrix.needsUpdate = true;
      if (heldChocoMesh.instanceColor) heldChocoMesh.instanceColor.needsUpdate = true;
    }
  }

  let heldBobPhase = 0;

  function getHandState() {
    const capacity = (() => {
      const core = GW.core;
      if (core && typeof core.handCapacity === "function") {
        try {
          const value = core.handCapacity(stateRef);
          if (isNum(value) && value > 0) return Math.min(value, HAND_CAPACITY_MAX);
        } catch (error) { /* fall through */ }
      }
      let value = HAND_BASE;
      for (const node of nodes) {
        if (node === "t1-stack1") value += 1;
        else if (node === "t1-stack2") value += 2;
        else if (node === "t1-stack3") value += 2;
      }
      return Math.min(value, HAND_CAPACITY_MAX);
    })();
    return {
      boxes: hand.boxes,
      chocolates: hand.chocolates,
      wrapped: hand.wrapped,
      total: hand.total,
      capacity,
      visible: !!(hand.boxes + hand.chocolates > 0),
    };
  }

  function setHandCount(n) {
    /* legacy v0.7.2 API: the hand now derives from data.hand; keep tolerant */
    hand.boxes = clamp(Math.floor(Number(n) || 0), 0, HAND_BOX_CAP);
    return true;
  }

  /* ------------------------------------------------------------------ *
   * pooled flying chocolates / foil scraps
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
    for (let i = 0; i < cap; i += 1) items.push({ active: false });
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
    createFlyPool("wrappedFly", geoBox(WRAP.w, WRAP.h, WRAP.d), materialOf("wrappedChocolate"), FLY_CAP);
    createFlyPool("bareFly", geoBox(CHOCO.w, CHOCO.h, CHOCO.d), materialOf("chocolate"), FLY_CAP);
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
        active: false, age: 0, life: 0.7,
        position: new THREE.Vector3(), velocity: new THREE.Vector3(),
        rotation: new THREE.Euler(), spin: new THREE.Vector3(), scale: 0.05,
      });
    }

    /* conveyor deposit flying chocolates (<=12 per docs/14 §7) */
    depositMesh = new THREE.InstancedMesh(geoBox(CHOCO.w, CHOCO.h, CHOCO.d), materialOf("chocolate"), DEPOSIT_FLY_CAP);
    depositMesh.name = "conveyorDepositChocolates";
    depositMesh.frustumCulled = false;
    depositMesh.raycast = () => {};
    depositMesh.visible = false;
    for (let i = 0; i < DEPOSIT_FLY_CAP; i += 1) hideInstancedSlot(depositMesh, i);
    depositMesh.instanceMatrix.needsUpdate = true;
    scene.add(depositMesh);
    depositState.items = [];
    for (let i = 0; i < DEPOSIT_FLY_CAP; i += 1) depositState.items.push({ active: false, age: 0, delay: 0, index: 0 });
  }

  let depositMesh = null;
  const depositState = { items: [] };

  function spawnFoilScraps(position, seed) {
    if (!foilScrapMesh) return 0;
    let spawned = 0;
    for (let h = 0; h < 2; h += 1) {
      let item = null;
      for (const candidate of scraps) if (!candidate.active) { item = candidate; break; }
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
      item.rotation.set(seededUnit(seed, h, 25) * Math.PI, seededUnit(seed, h, 26) * Math.PI, seededUnit(seed, h, 27) * Math.PI);
      item.spin.set((seededUnit(seed, h, 28) - 0.5) * 9, (seededUnit(seed, h, 29) - 0.5) * 9, (seededUnit(seed, h, 30) - 0.5) * 9);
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
   * build: conveyor dock + belt slats + hatch door leaf (rig-owned
   * animation; scene owns only the wall opening/frame/alley)
   * ------------------------------------------------------------------ */

  function buildConveyor() {
    conveyorGroup = new THREE.Group();
    conveyorGroup.name = "conveyor";
    conveyorGroup.userData.type = "conveyor";
    const top = tableTop();

    conveyorDock = new THREE.Mesh(geoBox(CONV_DOCK.w, 0.05, CONV_DOCK.d), materialOf("steelDark"));
    conveyorDock.position.set(CONVEYOR_SPOT.x, top + 0.025, CONVEYOR_SPOT.z);
    conveyorDock.userData.type = "conveyor";
    conveyorGroup.add(conveyorDock);

    const rollers = new THREE.InstancedMesh(geoCylinder(0.032, 0.032, CONV_DOCK.d - 0.06, 8), materialOf("steel"), 3);
    for (let i = 0; i < 3; i += 1) {
      dummy.position.set((i - 1) * 0.28, 0.05, 0);
      dummy.rotation.set(Math.PI / 2, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      rollers.setMatrixAt(i, dummy.matrix);
    }
    rollers.instanceMatrix.needsUpdate = true;
    rollers.raycast = () => {};
    conveyorDock.add(rollers);

    /* animated roller slats from the table edge into the hatch (scene owns the
     * static wall opening/frame/housing; the rig only animates these) */
    const span = CONV_BELT.maxX - CONV_BELT.minX;
    const slatCount = 16;
    conveyorSlats = new THREE.InstancedMesh(geoBox(0.03, 0.012, CONV_BELT.width - 0.02), materialOf("steel"), slatCount);
    conveyorSlats.name = "conveyorSlats";
    conveyorSlats.frustumCulled = false;
    conveyorSlats.raycast = () => {};
    conveyorSlats.userData.type = "conveyor";
    for (let i = 0; i < slatCount; i += 1) {
      dummy.position.set(CONV_BELT.minX + (i + 0.5) * (span / slatCount), CONV_BELT.topY + 0.006, CONV_BELT.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      conveyorSlats.setMatrixAt(i, dummy.matrix);
    }
    conveyorSlats.instanceMatrix.needsUpdate = true;
    conveyorGroup.add(conveyorSlats);

    /* animated hatch door leaf, sliding up inside the scene's wall opening */
    conveyorHatch = new THREE.Mesh(geoBox(0.06, CONV_HATCH.height, CONV_HATCH.width), materialOf("steelDark"));
    conveyorHatch.name = "conveyorHatchDoor";
    conveyorHatch.position.set(CONV_HATCH.x - 0.04, CONV_HATCH.y, CONV_HATCH.z);
    conveyorHatch.userData.type = "conveyor";
    conveyorGroup.add(conveyorHatch);

    /* invisible pick proxies: dock + hatch */
    conveyorProxy = new THREE.Mesh(geoBox(CONV_DOCK.w, 0.26, CONV_DOCK.d), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    conveyorProxy.name = "conveyorDockProxy";
    conveyorProxy.userData.type = "conveyor";
    conveyorProxy.visible = false;
    conveyorProxy.position.set(CONVEYOR_SPOT.x, top + 0.13, CONVEYOR_SPOT.z);
    conveyorGroup.add(conveyorProxy);
    conveyorHatchProxy = new THREE.Mesh(geoBox(0.24, CONV_HATCH.height, CONV_HATCH.width), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    conveyorHatchProxy.name = "conveyorHatchProxy";
    conveyorHatchProxy.userData.type = "conveyor";
    conveyorHatchProxy.visible = false;
    conveyorHatchProxy.position.set(CONV_HATCH.x - 0.18, CONV_HATCH.y, CONV_HATCH.z);
    conveyorGroup.add(conveyorHatchProxy);

    scene.add(conveyorGroup);
    conveyorState.items = depositState.items;
  }

  function conveyorHatchClosedY() {
    return CONV_HATCH.y;
  }

  function positionConveyorSlats() {
    if (!conveyorSlats) return;
    const span = CONV_BELT.maxX - CONV_BELT.minX;
    const slatCount = conveyorSlats.count;
    for (let i = 0; i < slatCount; i += 1) {
      const x = CONV_BELT.minX + ((((i + 0.5) * (span / slatCount) + conveyorState.beltOffset * 1.4) % span) + span) % span;
      dummy.position.set(x, CONV_BELT.topY + 0.006, CONV_BELT.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      conveyorSlats.setMatrixAt(i, dummy.matrix);
    }
    conveyorSlats.instanceMatrix.needsUpdate = true;
  }

  function autoConveyorRun() {
    /* cosmetic automation beat: the belt turns without a hatch cycle */
    if (!built) return false;
    if (conveyorState.running) return false;
    autoBeltTime = Math.max(autoBeltTime, 0.6);
    return true;
  }

  function updateConveyor(dt) {
    if (!conveyorGroup || !conveyorSlats || !conveyorHatch) return;
    const state = conveyorState;
    if (state.running) {
      state.age += dt;
      const ageMs = state.age * 1000;
      if (state.phase === "open") {
        const k = clamp(ageMs / Math.max(1, TIMINGS.conveyorOpen), 0, 1);
        state.hatchT = EASE.outCubic(k);
        if (k >= 1) {
          state.phase = "run";
          state.age = 0;
          state.depositSpawned = 0;
          state.depositDone = 0;
        }
      } else if (state.phase === "run") {
        state.hatchT = 1;
        state.beltOffset += dt * 1.4;
        if (state.depositSpawned < state.depositCount) {
          const interval = 0.02;
          while (state.depositSpawned < state.depositCount && state.depositSpawned * interval <= state.age) {
            if (!spawnDepositItem(state.depositSpawned)) break; // pool busy: retry next frame
            state.depositSpawned += 1;
          }
        }
        if (ageMs >= TIMINGS.conveyorRun && state.depositDone >= state.depositCount) {
          state.phase = "close";
          state.age = 0;
        }
      } else if (state.phase === "close") {
        const k = clamp(ageMs / Math.max(1, TIMINGS.conveyorClose), 0, 1);
        state.hatchT = 1 - EASE.inOutQuad(k);
        state.beltOffset += dt * 0.4;
        if (k >= 1) {
          state.running = false;
          state.phase = "idle";
          state.hatchT = 0;
          state.age = 0;
          if (typeof state.onDone === "function") {
            try { state.onDone(); } catch (error) { /* ignore */ }
          }
          state.onDone = null;
        }
      }
      conveyorHatch.position.y = conveyorHatchClosedY() + state.hatchT * (CONV_HATCH.height + 0.02);
      positionConveyorSlats();
    } else if (autoBeltTime > 0) {
      autoBeltTime = Math.max(0, autoBeltTime - dt);
      state.beltOffset += dt * 1.4;
      positionConveyorSlats();
    }
    if (!state.running && hatchLock && conveyorHatch) {
      conveyorHatch.position.y = conveyorHatchClosedY() + state.hatchT * (CONV_HATCH.height + 0.02);
    } else if (!state.running && !hatchLock && state.hatchT !== 0) {
      state.hatchT = 0;
      conveyorHatch.position.y = conveyorHatchClosedY();
    }
    updateDepositItems(dt);
  }

  function depositStartPosition(index, count, out) {
    const visualIndex = clamp(count - 1 - index, 0, TRAY_CAP - 1);
    trayLocalPosition(visualIndex, out);
    out.x += trayGroup ? trayGroup.position.x : trayData.x;
    out.y += tableTop() + 0.06;
    out.z += trayGroup ? trayGroup.position.z : trayData.z;
    return out;
  }

  function depositEndPosition(out) {
    out.set(CONV_HATCH.x - 0.35, CONV_BELT.topY + 0.05, CONV_HATCH.z);
    return out;
  }

  function spawnDepositItem(index) {
    for (const item of depositState.items) {
      if (item.active) continue;
      item.active = true;
      item.age = 0;
      item.index = index;
      depositState.itemCount = (depositState.itemCount || 0) + 1;
      return true;
    }
    return false;
  }

  function updateDepositItems(dt) {
    if (!depositMesh) return;
    let any = false;
    const pathMs = 0.18 + 0.62;
    for (let i = 0; i < depositState.items.length; i += 1) {
      const item = depositState.items[i];
      if (!item.active) continue;
      any = true;
      item.age += dt;
      const t = item.age / pathMs;
      if (t >= 1) {
        item.active = false;
        hideInstancedSlot(depositMesh, i);
        conveyorState.depositDone += 1;
        continue;
      }
      depositStartPosition(item.index, conveyorState.depositCount, tmpStart);
      depositEndPosition(tmpEnd);
      if (t < 0.22) {
        const k = EASE.inOutQuad(t / 0.22);
        tmpVec.lerpVectors(tmpStart, tmpEnd, k * 0.35);
        tmpVec.y += Math.sin(Math.PI * k) * 0.05;
      } else {
        const k = EASE.inOutQuad((t - 0.22) / 0.78);
        tmpVec.lerpVectors(tmpStart, tmpEnd, 0.35 + 0.65 * k);
        tmpVec.y = lerp(tmpStart.y, tmpEnd.y, k) + Math.sin(Math.PI * (1 - k)) * 0.01;
      }
      const scale = t > 0.9 ? 0.001 : 1;
      dummy.position.copy(tmpVec);
      dummy.rotation.set(0, t * 6, 0);
      dummy.scale.set(scale, scale, scale);
      dummy.updateMatrix();
      depositMesh.setMatrixAt(i, dummy.matrix);
    }
    depositMesh.instanceMatrix.needsUpdate = true;
    depositMesh.visible = any;
  }

  function beginConveyorDeposit(options) {
    if (!built) return false;
    refreshFromState();
    if (conveyorState.running) return false;
    const opts = options || {};
    const count = clamp(toInt(opts.count, trayData.count), 0, TRAY_CAP);
    conveyorState.running = true;
    conveyorState.phase = "open";
    conveyorState.age = 0;
    conveyorState.hatchT = 0;
    conveyorState.depositCount = count;
    conveyorState.depositSpawned = 0;
    conveyorState.depositDone = 0;
    conveyorState.onDone = typeof opts.onDone === "function" ? opts.onDone : null;
    for (const item of depositState.items) {
      if (item.active) { item.active = false; }
    }
    for (let i = 0; i < DEPOSIT_FLY_CAP; i += 1) hideInstancedSlot(depositMesh, i);
    depositMesh.instanceMatrix.needsUpdate = true;
    depositMesh.visible = false;
    fxBurst("sparkle", new THREE.Vector3(CONVEYOR_SPOT.x, tableTop() + 0.2, CONVEYOR_SPOT.z), 4, tableTop());
    return true;
  }

  function getConveyorObject() {
    return conveyorGroup;
  }

  function getHatchState() {
    const opening = (GW.world && GW.world.hatchOpening) || {
      minX: CONV_HATCH.x - 0.08,
      maxX: CONV_HATCH.x + 0.08,
      minY: CONV_HATCH.y - CONV_HATCH.height / 2,
      maxY: CONV_HATCH.y + CONV_HATCH.height / 2,
      minZ: CONV_HATCH.z - CONV_HATCH.width / 2,
      maxZ: CONV_HATCH.z + CONV_HATCH.width / 2,
    };
    return {
      wall: "east",
      x: CONV_HATCH.x,
      y: CONV_HATCH.y,
      z: CONV_HATCH.z,
      width: CONV_HATCH.width,
      height: CONV_HATCH.height,
      opening,
      open: conveyorState.hatchT > 0.5,
      fraction: conveyorState.hatchT,
      running: conveyorState.running,
      phase: conveyorState.phase,
      travel: CONV_HATCH.height + 0.02,
      animatedBy: "rig",
    };
  }

  function setHatchOpen(value) {
    if (!built) return false;
    refreshFromState();
    hatchLock = !!value;
    conveyorState.hatchT = hatchLock ? 1 : 0;
    if (conveyorHatch) conveyorHatch.position.y = conveyorHatchClosedY() + conveyorState.hatchT * (CONV_HATCH.height + 0.02);
    return true;
  }

  function getConveyorState() {
    return {
      running: conveyorState.running,
      phase: conveyorState.phase,
      hatchOpen: conveyorState.hatchT > 0.5,
      hatchT: conveyorState.hatchT,
      hatch: getHatchState(),
      docked: isTrayDocked(),
      dock: getConveyorDockPosition(),
      zone: getConveyorZone(),
      depositCount: conveyorState.depositCount,
      depositSpawned: conveyorState.depositSpawned,
      depositDone: conveyorState.depositDone,
      depositActive: depositState.items.reduce((sum, item) => sum + (item.active ? 1 : 0), 0),
      hasDepositMesh: !!depositMesh,
      itemCount: depositState.items.length,
    };
  }

  /* ------------------------------------------------------------------ *
   * build: golden wrapper + highlight + ghost
   * ------------------------------------------------------------------ */

  function goldenSafePosition() {
    const x = trayData.unlocked ? trayData.x : TRAY_HOME.x;
    const z = trayData.unlocked ? trayData.z : TRAY_HOME.z;
    return { x, y: tableTop() + 0.085, z };
  }

  function buildGolden() {
    golden = new THREE.Mesh(geoBox(WRAP.w * 1.12, WRAP.h * 1.7, WRAP.d * 1.12), materialOf("goldWrapper"));
    golden.name = "goldenWrapper";
    golden.visible = false;
    golden.userData.type = "golden";
    golden.userData.id = "golden";
    golden.userData.index = 0;
    const glowTexture = textureOf("glow");
    goldenGlow = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: glowTexture, color: 0xffd76a, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.8 })
    );
    goldenGlow.scale.set(0.42, 0.42, 1);
    golden.add(goldenGlow);
    goldenHalo = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: glowTexture, color: 0xffb84a, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.1 })
    );
    goldenHalo.scale.set(0.9, 0.9, 1);
    golden.add(goldenHalo);
    scene.add(golden);
  }

  function buildHighlight() {
    let edges = null;
    let outlineMaterial = null;
    if (MAT && typeof MAT.unitBoxEdges === "function" && typeof MAT.outlineMaterial === "function") {
      try { edges = MAT.unitBoxEdges(); outlineMaterial = MAT.outlineMaterial(); } catch (error) { edges = null; outlineMaterial = null; }
    }
    if (!edges) edges = new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1));
    if (!outlineMaterial) outlineMaterial = new THREE.LineBasicMaterial({ color: 0xffe4b0, transparent: true, opacity: 0.85 });
    highlightBox = new THREE.LineSegments(edges, outlineMaterial);
    highlightBox.visible = false;
    highlightBox.renderOrder = 6;
    highlightBox.raycast = () => {};
    scene.add(highlightBox);
  }

  function buildGhost() {
    ghostMaterial = clonedMaterial("wood", { transparent: true, opacity: 1, depthWrite: false });
    ghostMesh = new THREE.Mesh(geoBox(1, 1, 1), ghostMaterial);
    ghostMesh.visible = false;
    ghostMesh.renderOrder = 4;
    ghostMesh.raycast = () => {};
    scene.add(ghostMesh);
  }

  /* ------------------------------------------------------------------ *
   * actions: crate pile / pry / open
   * ------------------------------------------------------------------ */

  function lerp(a, b, k) {
    return a + (b - a) * k;
  }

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
      14,
      0.02
    );
    syncOpenVisuals();
    return true;
  }

  /* 280 ms shake + dust for the non-crowbar pry hits; the final hit opens. */
  function rattlePanelVisual(crateIndex, progress, needed) {
    if (!built) return false;
    refreshFromState();
    if (!Number.isInteger(crateIndex) || crateIndex < 0 || crateIndex >= cells.length) return false;
    if (!(pile[crateIndex] > 0)) return false;
    const neededN = Math.max(1, toInt(needed, 1));
    const reached = toInt(progress, 0) >= neededN || !!openCrateSet[crateIndex];
    if (reached) return openCrate(crateIndex);
    if (rattleByIndex[crateIndex]) return true;
    rattleByIndex[crateIndex] = true;
    const center = centers[crateIndex];
    const duration = scaled(TIMINGS.pryShake);
    tween(
      duration,
      (eased, k) => {
        const wobble = Math.sin(k * Math.PI * 7) * 0.014 * (1 - k);
        dummy.position.set(center.x + wobble, center.y, center.z);
        dummy.rotation.set(0, 0, wobble * 0.6);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        crateMesh.setMatrixAt(crateIndex, dummy.matrix);
        crateMesh.instanceMatrix.needsUpdate = true;
      },
      () => {
        delete rattleByIndex[crateIndex];
        if (crateMesh) {
          instanceMatrixForCrate(crateIndex);
          crateMesh.instanceMatrix.needsUpdate = true;
          crateLabelMesh.instanceMatrix.needsUpdate = true;
        }
      },
      "linear"
    );
    fxBurst(
      "woodchips",
      new THREE.Vector3(center.x + CRATE.d / 2, center.y + CRATE.h / 2 - 0.1, center.z),
      8,
      0.02
    );
    return true;
  }

  function rattlePanel(options) {
    const opts = options || {};
    return rattlePanelVisual(opts.crateIndex, opts.progress, opts.needed);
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

  function syncTable(state) {
    if (state) readState(state);
    else refreshFromState();
    syncTableBoxes(0);
    syncStackInstances();
    syncTray();
    return true;
  }

  function syncStacks(state) {
    if (state) readState(state);
    else refreshFromState();
    stackDirty = true;
    syncStackInstances();
    return true;
  }

  /* ------------------------------------------------------------------ *
   * actions: pour a closed table box onto its fixed stack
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

  function isSlotPouring(slot) {
    return !!pouring[slot];
  }

  function getPourState(slot) {
    if (!Number.isInteger(slot) || slot < 0 || slot >= 5) return null;
    for (const key of Object.keys(pourStates)) {
      const entry = pourStates[key];
      if (!entry || entry.slot !== slot) continue;
      const progress = clamp((entry.age * 1000) / Math.max(1, entry.duration), 0, 1);
      return { slot, pouring: true, progress, duration: entry.duration, stackId: entry.stackId, seed: entry.seed };
    }
    return { slot, pouring: false, progress: 0, duration: 0 };
  }

  function pourBox(slot, seed) {
    if (!built || !Number.isInteger(slot) || slot < 0 || slot >= 5) return false;
    refreshFromState();
    if (pouring[slot]) return false;
    const stackId = stackIdOfSlot(slot);
    if (stackId < 0) return false;
    const stack = stacks[stackId];
    if (!stack || !stack.bits.length) return false;
    const box = tableBoxes[slot];
    if (!box) return false;
    const useSeed = isNum(seed) ? Math.floor(seed) : stack.seed;
    if (!stackLayouts[stackId] || stackLayouts[stackId].seed !== useSeed) stackLayouts[stackId] = buildHeapLayout(useSeed);
    pouring[slot] = true;
    pourStates[stackId] = {
      slot, stackId, seed: useSeed, bits: stack.bits.slice(), age: 0,
      duration: scaled(TIMINGS.pour), waveBurst: [false, false, false, false, false, false],
    };
    box.mode = "pouring";
    box.body.visible = true;
    box.lid.visible = true;
    box.body.scale.set(1, 1, 1);
    box.lid.scale.set(1, 1, 1);
    box.material.opacity = 1;
    box.material.transparent = false;
    box.material.depthWrite = true;
    box.proxy.position.set(0, -80, 0);
    slotPoured[slot] = true;
    fxBurst("woodchips", new THREE.Vector3(TABLE_SLOTS[slot].x, tableTop() + 0.08, TABLE_SLOTS[slot].z), 6, tableTop());
    return true;
  }

  function updatePourBoxes(dt) {
    for (const key of Object.keys(pourStates)) {
      const state = pourStates[key];
      const slot = state.slot;
      const box = tableBoxes[slot];
      if (!box || !state) {
        delete pourStates[key];
        if (slot >= 0) pouring[slot] = false;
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
      }

      for (let i = 0; i < state.bits.length; i += 1) {
        const bit = state.bits[i];
        const wave = Math.floor(bit / 10);
        const within = bit % 10;
        const launchF = POUR_WAVE_START_F + wave * POUR_WAVE_GAP_F + within * (14 / 1400);
        const instance = state.stackId * HEAP_PER_STACK + bit;
        if (instance >= STACK_VISUAL_CAP) continue;
        if (f < launchF) {
          hideInstancedSlot(stackedMesh, instance);
          continue;
        }
        const progress = clamp((f - launchF) / POUR_FLIGHT_F, 0, 1);
        stackWorldPosition(state.stackId, bit, tmpEnd);
        pourStartPosition(slot, bit, state.seed, tmpStart);
        if (progress >= 1) {
          dummy.position.copy(tmpEnd);
          const entry = heapEntryOf(state.stackId, bit);
          dummy.rotation.set(0, entry ? entry.rot : 0, 0);
        } else {
          const fall = EASE.inQuad(progress);
          dummy.position.set(
            lerp(tmpStart.x, tmpEnd.x, progress),
            lerp(tmpStart.y, tmpEnd.y, fall) + Math.sin(Math.PI * progress) * 0.12,
            lerp(tmpStart.z, tmpEnd.z, progress)
          );
          const entry = heapEntryOf(state.stackId, bit);
          dummy.rotation.set(0, (entry ? entry.rot : 0) + (1 - progress) * 2.2, 0);
        }
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        stackedMesh.setMatrixAt(instance, dummy.matrix);
        stackColor.copy(stacks[state.stackId] && stacks[state.stackId].wrapped ? WRAPPED_COLOR : BARE_COLOR);
        stackedMesh.setColorAt(instance, stackColor);
      }
      stackedMesh.instanceMatrix.needsUpdate = true;
      if (stackedMesh.instanceColor) stackedMesh.instanceColor.needsUpdate = true;
      stackedMesh.visible = true;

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
        box.material.opacity = 1;
        box.material.transparent = false;
        box.material.depthWrite = true;
        box.mode = "empty";
        setBoxType(slot, "occluder");
        emptyBoxFadeAge[slot] = 0;
        emptyBoxFadeDone[slot] = false;
        stackDirty = true;
        syncStackInstances();
      }
    }
  }

  /* ------------------------------------------------------------------ *
   * actions: place a box on a table slot (hand → slot arc)
   * ------------------------------------------------------------------ */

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
      tmpVec.set(-0.34, -0.28, -0.62).applyQuaternion(camera.quaternion);
      start.copy(camera.position).add(tmpVec);
    }
    const bodyEnd = closedBodyPose(slot, new THREE.Vector3());
    const lidEnd = closedLidPose(slot, new THREE.Vector3());
    const bodyStart = start.clone();
    const lidStart = start.clone();
    lidStart.y += BOX.h * 0.6;
    box.body.visible = true;
    box.lid.visible = true;
    box.material.opacity = 1;
    box.material.transparent = false;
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
   * actions: chocolate transfer animations (pick / place / unwrap / eat)
   * ------------------------------------------------------------------ */

  function handChocoWorldPosition(index, out) {
    const camera = GW.world.camera;
    if (!camera) return out.set(0, tableTop() + 0.2, 0);
    camera.updateMatrixWorld();
    const col = index % 2;
    const layer = Math.floor(index / 2);
    tmpStart.set((col - 0.5) * (WRAP.w + 0.012), layer * (WRAP.h + 0.002) - 0.02, layer * 0.004);
    tmpVec.set(0.17, -0.27, -0.5);
    out.copy(tmpVec).add(tmpStart).applyQuaternion(camera.quaternion).add(camera.position);
    return out;
  }

  function claimTrayRange(count) {
    const out = [];
    const n = clamp(toInt(count, 1), 1, TRAY_CAP);
    const base = clamp(trayData.count - n, 0, TRAY_CAP - 1);
    for (let i = 0; i < n; i += 1) {
      let index = clamp(base + i, 0, TRAY_CAP - 1);
      while (trayHoles[index] && index > 0) index -= 1;
      if (!trayHoles[index]) {
        trayHoles[index] = true;
        out.push(index);
      }
    }
    syncTray();
    return out;
  }

  function releaseTrayIndex(index) {
    if (index === undefined || index === null) return;
    delete trayHoles[index];
    syncTray();
  }

  function unwrapHeldVisual(options) {
    if (!built) return false;
    refreshFromState();
    const opts = options || {};
    const count = clamp(toInt(opts.count, hand.chocolates), 0, HAND_CHOCO_CAP);
    if (count <= 0) return false;
    const targetMode =
      opts.target === "hand" ? "hand" : opts.target === "tray" ? "tray" : opts.trayUnlocked ? "tray" : "hand";
    const trayTargets = targetMode === "tray" ? claimTrayRange(count) : [];
    const landingPositions = trayTargets.map((index) => trayWorldPosition(index, new THREE.Vector3()));
    const toTray = trayTargets.length > 0 && landingPositions.length > 0;
    if (!toTray) handHoles += count;
    const baseHandIndex = toTray ? clamp(hand.chocolates, 0, HAND_CHOCO_CAP) : clamp(hand.chocolates - count, 0, HAND_CHOCO_CAP);
    const unwrapMs = TIMINGS.unwrap;
    const K_LIFT = 120 / unwrapMs;
    const K_FOIL = 220 / unwrapMs;
    const K_EMERGE = 520 / unwrapMs;
    const stagger = scaled(TIMINGS.unwrapStagger);
    const wrappedPool = flyPools.wrappedFly;
    const barePool = flyPools.bareFly;
    for (let i = 0; i < count; i += 1) {
      const source = handChocoWorldPosition(baseHandIndex + i, new THREE.Vector3());
      const wrappedIndex = acquireFlyPool(wrappedPool);
      const bareIndex = acquireFlyPool(barePool);
      const landing = toTray ? landingPositions[i] : source.clone();
      const seed = 71 + i * 17;
      const liftPos = new THREE.Vector3();
      const emergePos = new THREE.Vector3();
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
            liftPos.set(source.x, source.y + 0.07 * f, source.z);
            qStart.setFromAxisAngle(axisX, 0.28 * f);
            writeFlyPool(wrappedPool, wrappedIndex, liftPos, qStart, 1);
          } else if (k <= K_FOIL) {
            const f = (k - K_LIFT) / (K_FOIL - K_LIFT);
            liftPos.set(source.x + 0.015 * f, source.y + 0.07 + 0.02 * f, source.z - 0.01 * f);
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
              liftPos.x + 0.02 * Math.sin(f * Math.PI * 1.5),
              lerp(source.y + 0.09, source.y + 0.02, f * f),
              liftPos.z - 0.03 * f
            );
            qStart.setFromAxisAngle(axisX, 0.15 * Math.sin(f * Math.PI * 2));
            writeFlyPool(barePool, bareIndex, emergePos, qStart, 1);
          } else {
            releaseWrapped();
            const f = (k - K_EMERGE) / (1 - K_EMERGE);
            tmpVec.lerpVectors(emergePos, landing, EASE.inOutQuad(f));
            tmpVec.y += Math.sin(Math.PI * f) * 0.03;
            qStart.setFromAxisAngle(axisX, 0.1 * (1 - f));
            writeFlyPool(barePool, bareIndex, tmpVec, qStart, 1);
          }
        },
        () => {
          releaseWrapped();
          releaseFlyPool(barePool, bareIndex);
          if (toTray) releaseTrayIndex(trayTargets[i]);
          else handHoles = Math.max(0, handHoles - 1);
        },
        "linear",
        i * stagger
      );
    }
    return true;
  }

  function pickChocolateVisual(options) {
    if (!built) return false;
    const opts = options || {};
    refreshFromState();
    const count = clamp(toInt(opts.count, 1), 0, HAND_CHOCO_CAP);
    if (count <= 0) return false;
    const wrapped = typeof opts.wrapped === "boolean" ? opts.wrapped : hand.wrapped;
    const pool = wrapped ? flyPools.wrappedFly : flyPools.bareFly;
    const sources = [];
    if (opts.source === "tray") {
      for (let i = 0; i < count; i += 1) {
        const index = clamp(trayData.count + i, 0, TRAY_CAP - 1);
        sources.push(trayWorldPosition(index, new THREE.Vector3()));
      }
    } else {
      const stackId = toInt(opts.stackId, -1);
      const removed = stackId >= 0 && stackRemovedBits[stackId] ? stackRemovedBits[stackId] : [];
      for (let i = 0; i < count; i += 1) {
        const bit = removed.length ? removed[Math.min(i, removed.length - 1)] : 0;
        const pos = stackWorldPosition(stackId, bit, new THREE.Vector3());
        sources.push(pos || new THREE.Vector3(TRAY_HOME.x, tableTop() + 0.1, 0.45));
      }
    }
    handHoles += count;
    const handBase = clamp(hand.chocolates - count, 0, HAND_CHOCO_CAP);
    for (let i = 0; i < count; i += 1) {
      const poolIndex = acquireFlyPool(pool);
      const target = handChocoWorldPosition(handBase + i, new THREE.Vector3());
      const source = sources[i];
      tween(
        scaled(TIMINGS.dropArc),
        (eased, k) => {
          tmpVec.lerpVectors(source, target, EASE.outCubic(k));
          tmpVec.y += Math.sin(Math.PI * k) * 0.06;
          writeFlyPool(pool, poolIndex, tmpVec, null, 1);
        },
        () => {
          releaseFlyPool(pool, poolIndex);
          handHoles = Math.max(0, handHoles - 1);
        },
        "linear",
        i * 24
      );
    }
    return true;
  }

  function placeChocolatesVisual(options) {
    if (!built) return false;
    const opts = options || {};
    refreshFromState();
    const count = clamp(toInt(opts.count, 1), 0, HAND_CHOCO_CAP);
    if (count <= 0) return false;
    const wrapped = typeof opts.wrapped === "boolean" ? opts.wrapped : hand.wrapped;
    const pool = wrapped ? flyPools.wrappedFly : flyPools.bareFly;
    const target = opts.target || {};
    const targets = [];
    let stackId = toInt(target.stackId, -1);
    if (target.kind === "stack" || target.kind === "free") {
      if (stackId < 0 || !stacks[stackId]) {
        for (let i = 0; i < stacks.length; i += 1) {
          if (stackAddedBits[i] && stackAddedBits[i].length >= count) { stackId = i; break; }
        }
      }
      const added = stackId >= 0 && stackAddedBits[stackId] ? stackAddedBits[stackId] : [];
      for (let i = 0; i < count; i += 1) {
        const bit = added.length ? added[Math.min(i, added.length - 1)] : 0;
        const pos = stackWorldPosition(stackId, bit, new THREE.Vector3());
        targets.push(pos || new THREE.Vector3(isNum(target.x) ? target.x : 0, tableTop() + 0.04, isNum(target.z) ? target.z : 0.45));
      }
    } else if (target.kind === "table") {
      /* 散堆落点: core may merge into an existing stack or append a new one */
      let found = -1;
      for (let i = 0; i < stacks.length; i += 1) {
        if (stackAddedBits[i] && stackAddedBits[i].length >= count) { found = i; break; }
      }
      if (found < 0) {
        for (let i = 0; i < stacks.length; i += 1) {
          if (stackAddedBits[i] && stackAddedBits[i].length) { found = i; break; }
        }
      }
      if (found >= 0) {
        const added = stackAddedBits[found];
        for (let i = 0; i < count; i += 1) {
          const bit = added.length ? added[Math.min(i, added.length - 1)] : 0;
          const pos = stackWorldPosition(found, bit, new THREE.Vector3());
          targets.push(pos || new THREE.Vector3(0, tableTop() + 0.04, 0.45));
        }
      } else {
        const baseX = isNum(target.x) ? target.x : 0;
        const baseZ = isNum(target.z) ? target.z : 0.45;
        for (let i = 0; i < count; i += 1) {
          const col = i % 3;
          const row = Math.floor(i / 3) % 2;
          targets.push(new THREE.Vector3(baseX + (col - 1) * HEAP_STEP_X, tableTop() + WRAP.h / 2 + 0.02, baseZ + (row - 0.5) * HEAP_STEP_Z));
        }
      }
    } else if (target.kind === "tray") {
      const landing = claimTrayRange(count);
      for (let i = 0; i < count; i += 1) targets.push(trayWorldPosition(landing[i] || 0, new THREE.Vector3()));
      for (let i = 0; i < count; i += 1) {
        const index = landing[i];
        if (index !== undefined) {
          tween(scaled(TIMINGS.dropArc), () => {}, () => releaseTrayIndex(index), "linear", 260 + i * 24);
        }
      }
    }
    for (let i = 0; i < count; i += 1) {
      const poolIndex = acquireFlyPool(pool);
      const source = handChocoWorldPosition(hand.chocolates + i, new THREE.Vector3());
      const dest = targets[i] || new THREE.Vector3(isNum(target.x) ? target.x : 0, tableTop() + 0.04, isNum(target.z) ? target.z : 0.45);
      tween(
        scaled(TIMINGS.dropArc),
        (eased, k) => {
          tmpVec.lerpVectors(source, dest, EASE.outCubic(k));
          tmpVec.y += Math.sin(Math.PI * k) * 0.05;
          writeFlyPool(pool, poolIndex, tmpVec, null, 1);
        },
        () => {
          releaseFlyPool(pool, poolIndex);
        },
        "linear",
        i * 24
      );
    }
    return true;
  }

  function eatChocolateVisual(options) {
    if (!built) return false;
    const opts = options || {};
    refreshFromState();
    const pool = flyPools.bareFly;
    const poolIndex = acquireFlyPool(pool);
    const source = new THREE.Vector3(TRAY_HOME.x, tableTop() + 0.08, TRAY_HOME.z);
    if (opts.source === "tray") {
      trayWorldPosition(clamp(trayData.count, 0, TRAY_CAP - 1), source);
    } else if (isNum(opts.stackId) && stacks[opts.stackId]) {
      const removed = stackRemovedBits[opts.stackId] || [];
      const bit = removed.length ? removed[0] : 0;
      stackWorldPosition(opts.stackId, bit, source);
    }
    const camera = GW.world.camera;
    const target = source.clone();
    if (camera) {
      camera.updateMatrixWorld();
      tmpVec.set(0, -0.06, -0.18).applyQuaternion(camera.quaternion);
      target.copy(camera.position).add(tmpVec);
    }
    fxBurst("sparkle", source, 5, tableTop());
    tween(
      scaled(TIMINGS.eat),
      (eased, k) => {
        tmpVec.lerpVectors(source, target, EASE.inOutQuad(k));
        tmpVec.y += Math.sin(Math.PI * k) * 0.08;
        qStart.setFromAxisAngle(axisX, k * 1.4);
        writeFlyPool(pool, poolIndex, tmpVec, qStart, 1 - k * 0.75);
      },
      () => releaseFlyPool(pool, poolIndex),
      "linear"
    );
    return true;
  }

  function eatFromTrayVisual() {
    return eatChocolateVisual({ source: "tray" });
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
        try { GW.world.fx.goldenBeam(golden.position); } catch (error) { /* fx not ready */ }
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
      try { GW.world.fx.clearGolden(); } catch (error) { /* fx not ready */ }
    }
  }

  function goldenBurst() {
    if (!built || !golden) return false;
    const safe = goldenSafePosition();
    const position = golden.visible ? golden.position.clone() : new THREE.Vector3(safe.x, safe.y, safe.z);
    if (GW.world.fx && typeof GW.world.fx.goldenBurst === "function") {
      try { GW.world.fx.goldenBurst(position); } catch (error) { /* fx not ready */ }
    }
    clearGolden();
    return true;
  }

  function updateGolden(dt) {
    if (!golden || !golden.visible) return;
    const pulse = 0.5 + 0.5 * Math.sin(elapsed * 2.6);
    golden.rotation.y += dt * 1.1;
    golden.position.y = goldenBaseY + Math.sin(elapsed * 2.2) * 0.02;
    golden.scale.setScalar(1 + pulse * 0.06);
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
   * reusable highlight box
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

  function boxCenterOf(slot, out) {
    out.set(TABLE_SLOTS[slot].x, tableTop() + BOX.h / 2, TABLE_SLOTS[slot].z);
    return out;
  }

  function stackCenterOf(stackId, out) {
    const stack = stacks[stackId];
    if (!stack) return null;
    out.set(stack.x, tableTop() + stackHeight(stack.count) / 2, stack.z);
    return out;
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
      const index = crateIndexFromInstance(Number.isInteger(instanceId) ? instanceId : -1);
      const center = centers[index];
      if (!center) return false;
      highlightTargetKey = "crate:" + index;
      setHighlightBox(center, { x: CRATE.d + 0.06, y: CRATE.h + 0.06, z: CRATE.w + 0.06 });
    } else if (type === "crate-box") {
      const mapping = Number.isInteger(instanceId) ? boxFromOpenInstance(instanceId) : null;
      let center = null;
      if (mapping) {
        const crateCenter = centers[mapping.crateIndex];
        if (crateCenter) {
          openBoxLocalPosition(mapping.boxIndex, tmpVec);
          center = { x: crateCenter.x + tmpVec.x, y: crateCenter.y + tmpVec.y, z: crateCenter.z + tmpVec.z };
        }
      }
      if (!center && Number.isInteger(userData.crateIndex)) {
        const crateCenter = centers[userData.crateIndex];
        if (crateCenter) {
          openBoxLocalPosition(toInt(userData.boxIndex, 0), tmpVec);
          center = { x: crateCenter.x + tmpVec.x, y: crateCenter.y + tmpVec.y, z: crateCenter.z + tmpVec.z };
        }
      }
      if (!center) {
        object.getWorldPosition(tmpVec);
        center = { x: tmpVec.x, y: tmpVec.y, z: tmpVec.z };
      }
      highlightTargetKey = "crate-box:" + (mapping ? mapping.crateIndex + ":" + mapping.boxIndex : instanceId);
      setHighlightBox(center, { x: BOX.d + OPEN_BOX_PAD, y: BOX.h + OPEN_BOX_PAD, z: BOX.w + OPEN_BOX_PAD });
    } else if (type === "table-box") {
      const slot = toInt(userData.slot, -1);
      if (slot < 0 || slot >= 5) return false;
      highlightTargetKey = "table-box:" + slot;
      setHighlightBox(boxCenterOf(slot, tmpStart), { x: BOX.w + 0.06, y: BOX.h + 0.06, z: BOX.d + 0.06 });
    } else if (type === "table-stack") {
      let stackId = Number.isInteger(userData.stackId) ? userData.stackId : -1;
      if (stackId < 0 && Number.isInteger(instanceId)) {
        const mapping = stackFromInstance(instanceId);
        stackId = mapping ? mapping.stackId : -1;
      }
      const center = stackId >= 0 ? stackCenterOf(stackId, tmpStart) : null;
      if (!center) return false;
      highlightTargetKey = "stack:" + stackId;
      setHighlightBox(center, { x: STACK_PROXY.w + 0.06, y: stackHeight(stacks[stackId].count) + 0.06, z: STACK_PROXY.d + 0.06 });
    } else if (type === "tray") {
      if (!trayData.unlocked || !trayGroup) return false;
      highlightTargetKey = "tray";
      setHighlightBox(
        { x: trayGroup.position.x, y: tableTop() + 0.12, z: trayGroup.position.z },
        { x: TRAY.w + 0.08, y: 0.24, z: TRAY.d + 0.08 }
      );
    } else if (type === "conveyor") {
      highlightTargetKey = "conveyor";
      if (object === conveyorHatchProxy) {
        setHighlightBox({ x: CONV_HATCH.x - 0.12, y: CONV_HATCH.y, z: CONV_HATCH.z }, { x: 0.4, y: CONV_HATCH.height + 0.1, z: CONV_HATCH.width + 0.1 });
      } else {
        setHighlightBox({ x: CONVEYOR_SPOT.x, y: tableTop() + 0.12, z: CONVEYOR_SPOT.z }, { x: CONV_DOCK.w + 0.08, y: 0.28, z: CONV_DOCK.d + 0.08 });
      }
    } else if (type === "golden") {
      if (!golden || !golden.visible) return false;
      highlightTargetKey = "golden";
      setHighlightBox(golden.position, { x: 0.32, y: 0.16, z: 0.22 });
    } else {
      handled = false;
    }
    return handled;
  }

  function setCrateHighlight(index, on) {
    if (!on) return clearHighlights();
    const center = centers[index];
    if (!center) return false;
    highlightTargetKey = "crate:" + index;
    setHighlightBox(center, { x: CRATE.d + 0.06, y: CRATE.h + 0.06, z: CRATE.w + 0.06 });
    return true;
  }

  function setTableBoxHighlight(slot, on) {
    if (!on) return clearHighlights();
    if (!Number.isInteger(slot) || slot < 0 || slot >= 5) return false;
    highlightTargetKey = "table-box:" + slot;
    setHighlightBox(boxCenterOf(slot, tmpStart), { x: BOX.w + 0.06, y: BOX.h + 0.06, z: BOX.d + 0.06 });
    return true;
  }

  function setStackHighlight(stackId, on) {
    if (!on) return clearHighlights();
    const center = stackCenterOf(stackId, tmpStart);
    if (!center) return false;
    highlightTargetKey = "stack:" + stackId;
    setHighlightBox(center, { x: STACK_PROXY.w + 0.06, y: stackHeight(stacks[stackId].count) + 0.06, z: STACK_PROXY.d + 0.06 });
    return true;
  }

  function setTrayHighlight(on) {
    if (!on) return clearHighlights();
    if (!trayData.unlocked || !trayGroup) return false;
    highlightTargetKey = "tray";
    setHighlightBox({ x: trayGroup.position.x, y: tableTop() + 0.12, z: trayGroup.position.z }, { x: TRAY.w + 0.08, y: 0.24, z: TRAY.d + 0.08 });
    return true;
  }

  function setConveyorHighlight(on) {
    if (!on) return clearHighlights();
    highlightTargetKey = "conveyor";
    setHighlightBox({ x: CONVEYOR_SPOT.x, y: tableTop() + 0.12, z: CONVEYOR_SPOT.z }, { x: CONV_DOCK.w + 0.08, y: 0.28, z: CONV_DOCK.d + 0.08 });
    return true;
  }

  function setGoldenHighlight(on) {
    if (!on) return clearHighlights();
    if (!golden || !golden.visible) return false;
    highlightTargetKey = "golden";
    setHighlightBox(golden.position, { x: 0.32, y: 0.16, z: 0.22 });
    return true;
  }

  function setChocolateHighlight() {
    return false;
  }

  function updateHighlight() {
    if (!highlightBox || !highlightBox.visible) return;
    const material = highlightBox.material;
    if (material && typeof material.opacity === "number") {
      material.transparent = true;
      material.opacity = 0.55 + 0.32 * Math.sin(elapsed * 7.5);
    }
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

  /* ------------------------------------------------------------------ *
   * interactables (docs/14 §6)
   * ------------------------------------------------------------------ */

  function getInteractables() {
    if (!built) return [];
    const list = [];
    if (crateMesh) list.push(crateMesh);
    if (openShellMesh && openShellInstances > 0) list.push(openShellMesh);
    if (openBoxProxyMesh && openBoxProxySlots > 0) list.push(openBoxProxyMesh);
    for (let slot = 0; slot < 5; slot += 1) {
      if (tableData[slot] && !pouring[slot] && !placingSlots[slot] && tableBoxes[slot]) list.push(tableBoxes[slot].proxy);
    }
    for (let i = 0; i < stacks.length; i += 1) if (stackProxies[i]) list.push(stackProxies[i]);
    if (trayData.unlocked && trayGroup && trayGroup.visible) {
      for (const child of trayGroup.children) {
        if (child && child.userData && child.userData.type === "tray") list.push(child);
      }
    }
    if (conveyorProxy) list.push(conveyorProxy);
    if (conveyorHatchProxy) list.push(conveyorHatchProxy);
    for (let slot = 0; slot < 5; slot += 1) {
      const box = tableBoxes[slot];
      if (box && box.body.visible && (box.mode === "empty" || box.mode === "fading")) list.push(box.body);
    }
    const table = GW.world.refs ? GW.world.refs.table : null;
    if (table) list.push(table);
    if (golden && golden.visible) list.push(golden);
    return list;
  }

  /* ------------------------------------------------------------------ *
   * QA state (docs/14 §2/§6/§7)
   * ------------------------------------------------------------------ */

  const TARGET_TYPES = ["crate-pile", "crate-box", "table-box", "table-stack", "tray", "conveyor", "table", "golden", "occluder"];

  function getRigState() {
    const exposed = exposedIndices();
    const pouringList = [];
    for (const key of Object.keys(pouring)) if (pouring[key]) pouringList.push(Number(key));
    const stackList = [];
    for (let i = 0; i < stacks.length; i += 1) {
      const stack = stacks[i];
      stackList.push({ stackId: i, slot: stack.slot, x: stack.x, z: stack.z, seed: stack.seed, wrapped: stack.wrapped, count: stack.count });
    }
    const table = [];
    for (let slot = 0; slot < 5; slot += 1) {
      const entry = tableData[slot];
      const stackId = stackIdOfSlot(slot);
      if (entry) table.push({ slot, chocolates: entry.chocolates, open: false });
      else if (stackId >= 0) table.push({ slot, chocolates: 0, open: false, poured: true, stackCount: stacks[stackId].count });
      else table.push({ slot, chocolates: 0, open: false, empty: true });
    }
    let emptyBoxVisible = 0;
    let tableBoxesVisible = 0;
    for (let slot = 0; slot < 5; slot += 1) {
      const box = tableBoxes[slot];
      if (tableData[slot]) tableBoxesVisible += 1;
      if (box && box.body.visible && (box.mode === "empty" || box.mode === "fading" || box.mode === "pouring")) emptyBoxVisible += 1;
    }
    const handState = getHandState();
    const conveyor = getConveyorState();
    const foilActive = scraps.reduce((sum, item) => sum + (item.active ? 1 : 0), 0);
    const depositActive = depositState.items.reduce((sum, item) => sum + (item.active ? 1 : 0), 0);
    return {
      visibleCrates,
      instancedCrateMeshes: 1,
      cells: cells.length,
      exposed,
      exposedCount: exposed.length,
      openCrates: openCrates.slice(),
      openCrateCount: openCrates.length,
      openCrate: openCrateIndex,
      openShellInstances,
      openBoxInstances,
      openShellCap: OPEN_SHELL_CAP,
      openBoxCap: OPEN_BOX_CAP,
      table,
      stacks: stackList,
      stackCount: stackList.length,
      stackTotal: stackList.reduce((sum, entry) => sum + entry.count, 0),
      pouring: pouringList,
      pry: Object.assign({}, pryState),
      hand: handState,
      handCount: handState.total,
      handCapacity: handState.capacity,
      handBoxes: hand.boxes,
      handChocolates: hand.chocolates,
      held: handState,
      tray: {
        unlocked: trayData.unlocked,
        x: trayData.x,
        z: trayData.z,
        count: trayData.count,
        visible: !!(trayGroup && trayGroup.visible),
        docked: isTrayDocked(),
        holes: Object.keys(trayHoles).length,
      },
      trayCount: trayData.count,
      trayUnlocked: trayData.unlocked,
      trayCapacity: TRAY_CAP,
      stackCapacity: STACK_CAP,
      conveyor,
      hatch: getHatchState(),
      proxies: {
        openBoxes: openBoxProxySlots,
        tableBoxes: tableBoxesVisible,
        stacks: stackList.length,
        tray: trayData.unlocked ? 1 : 0,
        conveyor: 2,
      },
      occluders: { shell: openShellInstances, emptyBox: emptyBoxVisible },
      instances: {
        closedCrates: visibleCrates,
        openShells: openShellInstances,
        openBoxes: openBoxInstances,
        stacks: stackInstances,
        tray: trayInstances,
        handBoxes: hand.boxes,
        handChocolates: Math.max(0, hand.chocolates - handHoles),
        foilScraps: foilActive,
        depositFlying: depositActive,
      },
      caps: {
        closedCrates: cells.length,
        openShell: OPEN_SHELL_CAP,
        openBox: OPEN_BOX_CAP,
        stacks: STACK_VISUAL_CAP,
        stackCount: STACK_MAX,
        tray: TRAY_CAP,
        hand: HAND_CAPACITY_MAX,
        visibleChocolates: VISIBLE_CHOCO_CAP,
        foilScraps: FOIL_SCRAP_CAP,
        depositFlying: DEPOSIT_FLY_CAP,
      },
      targetTypes: TARGET_TYPES.slice(),
      busy: isBusy(),
      actionSpeed,
      panels: { active: panelActiveCount, total: PANEL_POOL },
      crateFades: crateFades.length,
      golden: getGoldenState(),
      challenge,
      huntGolden,
      nodes: nodes.slice(),
      freeSlots: (() => {
        let free = 0;
        for (let slot = 0; slot < 5; slot += 1) if (!tableData[slot] && stackIdOfSlot(slot) < 0) free += 1;
        free += Math.max(0, STACK_MAX - stacks.length);
        return free;
      })(),
    };
  }

  function getSceneQA() {
    const state = getRigState();
    return {
      targetTypes: TARGET_TYPES.slice(),
      stacks: state.stacks,
      stackCount: state.stackCount,
      stackBitsCap: HEAP_PER_STACK,
      heapLayers: HEAP_LAYER_LIST.slice(),
      tray: state.tray,
      conveyor: state.conveyor,
      hatch: state.hatch,
      hand: state.hand,
      pouring: state.pouring,
      pry: state.pry,
      proxies: state.proxies,
      occluders: state.occluders,
      instances: state.instances,
      instanceCaps: state.caps,
    };
  }

  /* ------------------------------------------------------------------ *
   * per-frame updates
   * ------------------------------------------------------------------ */

  function detectPileChanges() {
    for (let i = 0; i < cells.length; i += 1) {
      const before = prevPile[i] || 0;
      const now = pile[i] || 0;
      if (before > 0 && now <= 0) fadeEmptyCrate(i);
      else if (before !== now) crateDirty = true;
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
        try { item.onUpdate(item.ease(k), k); } catch (error) { item.cancelled = true; }
      }
      if (k >= 1 || item.cancelled) {
        tweens.splice(i, 1);
        if (!item.cancelled && item.onDone) {
          try { item.onDone(); } catch (error) { /* one bad animation must not stop the frame */ }
        }
      }
    }
  }

  let hatchLock = false;
  let autoBeltTime = 0;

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
    updateGolden(delta);
    updateHighlight();
    updateHand(delta);
    updateConveyor(delta);
    if (openVisualDirty) syncOpenVisuals();
    syncTableBoxes(delta);
    syncStackInstances();
    syncTray();
    syncGoldenFromState();
    traySpawnPulse = Math.max(0, traySpawnPulse - delta * 4);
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

  function resetConveyor() {
    conveyorState.running = false;
    conveyorState.phase = "idle";
    conveyorState.age = 0;
    conveyorState.hatchT = 0;
    conveyorState.beltOffset = 0;
    conveyorState.depositCount = 0;
    hatchLock = false;
    conveyorState.depositSpawned = 0;
    conveyorState.depositDone = 0;
    conveyorState.onDone = null;
    for (const item of depositState.items) item.active = false;
    if (depositMesh) {
      for (let i = 0; i < DEPOSIT_FLY_CAP; i += 1) hideInstancedSlot(depositMesh, i);
      depositMesh.instanceMatrix.needsUpdate = true;
      depositMesh.visible = false;
    }
    if (conveyorHatch) conveyorHatch.position.y = conveyorHatchClosedY();
  }

  function resetVisuals() {
    cancelTweens();
    crateFades.length = 0;
    for (const key of Object.keys(crateFadeByIndex)) delete crateFadeByIndex[key];
    rattleByIndex = Object.create(null);
    for (const panel of panels) {
      panel.active = false;
      panel.mesh.visible = false;
      panel.material.opacity = 1;
    }
    panelActiveCount = 0;
    if (openShellMesh) { openShellMesh.count = 0; openShellMesh.visible = false; }
    if (openBoxesMesh) { openBoxesMesh.count = 0; openBoxesMesh.visible = false; }
    if (openBoxProxyMesh) {
      for (let i = 0; i < OPEN_BOX_CAP; i += 1) hideInstancedSlot(openBoxProxyMesh, i);
      openBoxProxyMesh.instanceMatrix.needsUpdate = true;
    }
    openShellInstances = 0;
    openBoxInstances = 0;
    openBoxProxySlots = 0;
    openVisualDirty = true;
    if (ghostMesh) ghostMesh.visible = false;
    releaseAllFlyPools();
    for (const item of scraps) item.active = false;
    if (foilScrapMesh) {
      for (let i = 0; i < FOIL_SCRAP_CAP; i += 1) hideInstancedSlot(foilScrapMesh, i);
      foilScrapMesh.instanceMatrix.needsUpdate = true;
      foilScrapMesh.visible = false;
    }
    resetConveyor();
    for (const key of Object.keys(trayHoles)) delete trayHoles[key];
    for (const key of Object.keys(pendingStackBits)) delete pendingStackBits[key];
    pouring = Object.create(null);
    pourStates = Object.create(null);
    placingSlots = Object.create(null);
    slotPoured = [false, false, false, false, false];
    emptyBoxFadeAge = [0, 0, 0, 0, 0];
    emptyBoxFadeDone = [false, false, false, false, false];
    handHoles = 0;
    trayDragging = false;
    traySpawnPulse = 0;
    for (let slot = 0; slot < 5; slot += 1) {
      const box = tableBoxes[slot];
      if (!box) continue;
      box.body.visible = false;
      box.lid.visible = false;
      box.proxy.position.set(0, -80, 0);
      box.proxy.scale.set(0.001, 0.001, 0.001);
      box.material.opacity = 1;
      box.material.transparent = false;
      box.material.depthWrite = true;
      box.mode = "hidden";
    }
    for (const proxy of stackProxies) {
      proxy.position.set(0, -80, 0);
      proxy.scale.set(0.001, 0.001, 0.001);
    }
    if (trayGroup) {
      trayGroup.visible = false;
      trayGroup.position.set(TRAY_HOME.x, tableTop(), TRAY_HOME.z);
    }
    clearHighlights();
    clearGolden();
    updateHand(0);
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
    trayPrevCount = trayData.count;
    resetVisuals();
    for (const index of openCrates) panelTossed[index] = true;
    rebuildColliders();
    crateDirty = true;
    openVisualDirty = true;
    flushCrateInstances();
    syncOpenVisuals();
    syncTableBoxes(0);
    syncStackInstances();
    syncTray();
    updateHand(0);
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
    buildStacks();
    buildTray();
    buildHand();
    buildFlyPools();
    buildConveyor();
    buildGolden();
    buildHighlight();
    buildGhost();
    applyDefaults();
    prevPile = pile.slice();
    trayPrevCount = 0;
    crateDirty = true;
    openVisualDirty = true;
    flushCrateInstances();
    syncOpenVisuals();
    syncTableBoxes(0);
    syncStackInstances();
    syncTray();
    updateHand(0);
    buildCrateColliders();
    built = true;
    return true;
  }

  /* ------------------------------------------------------------------ *
   * object getters + legacy tolerant stubs
   * ------------------------------------------------------------------ */

  function getTableObject() {
    return GW.world.refs ? GW.world.refs.table : null;
  }

  function getCratePosition() {
    if (openCrateIndex < 0) return null;
    const center = centers[openCrateIndex];
    return center ? { x: center.x, y: center.y, z: center.z } : null;
  }

  function getCrateObject() {
    if (openShellInstances > 0 && openShellMesh) return openShellMesh;
    return crateMesh;
  }

  function getPileMeshes() {
    return {
      crateMesh, crateLabelMesh, openShellMesh, openBoxesMesh, openBoxProxyMesh,
      stackedMesh, trayMesh, heldBoxMesh, heldChocoMesh,
    };
  }

  function noopFalse() {
    return false;
  }

  function emptyHeldState() {
    return { count: 0, visible: false, active: false, slot: -1, bits: [] };
  }

  /* ------------------------------------------------------------------ *
   * public API
   * ------------------------------------------------------------------ */

  GW.world.rig = {
    init,
    reset,
    update,
    getInteractables,
    getRigState,
    getSceneQA,
    isBuilt() { return built; },
    /* crate pile */
    crateIndexFromInstance,
    crateIndexFromOpenInstance,
    isCrateExposed,
    isCrateOpen,
    exposedIndices,
    getCrateCell,
    getOpenCrates() { return openCrates.slice(); },
    openCrate,
    closeCrate,
    rattlePanelVisual,
    rattlePanel,
    pryPanelVisual: rattlePanelVisual,
    takeBoxVisual,
    fadeEmptyCrate,
    tossPanelsForOpen,
    updatePanels,
    boxFromOpenInstance,
    /* table boxes / stacks */
    syncTable,
    syncStacks,
    pourBox,
    pourBoxVisual: pourBox,
    pourTableBox: pourBox,
    isSlotPouring,
    getPourState,
    placeBoxVisual,
    pileFromInstance(instanceId) { return stackFromInstance(instanceId); },
    stackFromInstance,
    stackIdFromInstance(instanceId) {
      const mapping = stackFromInstance(instanceId);
      return mapping ? mapping.stackId : -1;
    },
    getStackState,
    setStackBits,
    setTablePile(stackId, bits, seed) { return setStackBits(stackId, bits, seed); },
    stackWorldPosition,
    getStackMeshes,
    /* tray / conveyor */
    getTrayObject,
    getTrayPosition,
    getTrayWorldPosition,
    setTrayPositionVisual,
    setTrayPosition(x, z) { return setTrayPositionVisual(x, z, { release: true }); },
    isTrayDocked,
    setTrayCount() { return true; },
    getConveyorObject,
    getConveyorPosition() { return getConveyorDockPosition(); },
    getDockPosition() { return getConveyorDockPosition(); },
    getConveyorZone,
    getConveyorDockPosition,
    beginConveyorDeposit,
    conveyorDepositVisual: beginConveyorDeposit,
    beginConveyorDockVisual(options) {
      const opts = options || {};
      if (!trayData.unlocked) return false;
      return setTrayPositionVisual(isNum(opts.x) ? opts.x : CONVEYOR_SPOT.x, isNum(opts.z) ? opts.z : CONVEYOR_SPOT.z, { docked: true, release: true });
    },
    dockTrayVisual(options) { return this.beginConveyorDockVisual(options); },
    getConveyorState,
    getHatchState,
    setHatchOpen,
    /* hand / chocolate */
    getHandState,
    getHeldState: getHandState,
    setHandCount,
    pickChocolateVisual,
    placeChocolatesVisual,
    placeChocolateVisual: placeChocolatesVisual,
    unwrapHeldVisual,
    unwrapBatchVisual: unwrapHeldVisual,
    eatChocolateVisual,
    eatFromTrayVisual,
    /* golden */
    spawnGolden,
    getGoldenState,
    getGolden,
    clearGolden,
    getGoldenPosition,
    goldenBurst,
    /* QA / polish */
    setActionSpeed,
    getActionDuration,
    isBusy,
    getTableObject,
    getCratePosition,
    getCrateObject,
    getPileMeshes,
    /* highlights */
    setDragState,
    setHighlight,
    clearHighlights,
    setCrateHighlight,
    setTableBoxHighlight,
    setStackHighlight,
    setChocolateHighlight,
    setTrayHighlight,
    setConveyorHighlight,
    setGoldenHighlight,
    /* QA seeding helpers (state remains authoritative) */
    setPileBits(slotOrStackId, bits, seed) {
      if (Number.isInteger(slotOrStackId) && slotOrStackId >= 0 && slotOrStackId < stacks.length) {
        return setStackBits(slotOrStackId, bits, seed);
      }
      const stackId = stackIdOfSlot(toInt(slotOrStackId, -1));
      return stackId >= 0 ? setStackBits(stackId, bits, seed) : false;
    },
    setStacks() { return false; },
    setHandItems() { return false; },
    setPryProgress() { return false; },
    autoConveyorRun,
    /* removed v0.7.2 systems: tolerant stubs only */
    pressTray: () => false,
    getPressStrikeMs() { return 0; },
    getPressZone() { return null; },
    getPressObject() { return null; },
    getPressPosition() { return null; },
    autoPressStamp: () => false,
    setPadSlots: () => false,
    setPadCount: () => false,
    getPadSlots() { return []; },
    getPadState() { return { slots: [], wrapped: 0, capacity: 0 }; },
    padSlotFromInstance() { return -1; },
    getTearPadObject() { return null; },
    getTearPadPosition() { return null; },
    unwrapFromPadVisual: () => false,
    autoUnwrapVisual: () => false,
    beginChocolateDrag() { return null; },
    dropChocolate: () => false,
    returnChocolate: () => false,
    getHeldChocolateState: emptyHeldState,
    openTableBox: () => false,
    takeChocolateVisual: () => false,
    fadeEmptyTableBox: () => false,
    pickupBoxVisual: () => false,
  };
  GW.world.rig.openCrates = function getOpenCratesLegacy() {
    return openCrates.slice();
  };
  Object.defineProperty(GW.world.rig, "openShellMesh", { get() { return openShellMesh; }, configurable: true });
  Object.defineProperty(GW.world.rig, "openBoxesMesh", { get() { return openBoxesMesh; }, configurable: true });
  Object.defineProperty(GW.world.rig, "openBoxProxyMesh", { get() { return openBoxProxyMesh; }, configurable: true });
  Object.defineProperty(GW.world.rig, "stackMesh", { get() { return stackedMesh; }, configurable: true });
  Object.defineProperty(GW.world.rig, "trayMesh", { get() { return trayMesh; }, configurable: true });
  Object.defineProperty(GW.world.rig, "conveyorObject", { get() { return conveyorGroup; }, configurable: true });
  Object.defineProperty(GW.world.rig, "stackProxies", { get() { return stackProxies.slice(); }, configurable: true });
})();
