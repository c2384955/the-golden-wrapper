/* OWNER: world-rig-dev — v0.7.5 visual-polish rig (docs/17 §3-§7, task-7).
 *
 * Same state-driven, instanced rig as v0.7.4 (no physics engine, no external
 * asset, no mechanical automation models), with the v0.7.5 polish pass:
 *   - the SHORT BELT IS DELETED: no belt body, slats, guardrails, legs, belt
 *     collider or belt proxy are built here; the direct pick target is the east
 *     iron window (rig keeps the animated steel door leaf + a padded opening
 *     proxy, userData type "conveyor", kind "window", id "east-window");
 *   - 50 closed crates in ONE InstancedMesh + label InstancedMesh, per-crate
 *     AABB colliders and the empty-crate ghost fade; opening a crate flushes
 *     the closed body+label instances in the SAME call and plays a short
 *     250-400 ms shell settle/lift + panel toss;
 *   - the open shell is a PRIED-OPEN crate: floor + slatted back/side walls +
 *     corner posts + a low front sill. NO roof, NO inner liner and NO plane
 *     between the player and the boxes; warm cut rim, visible plank gaps;
 *   - EIGHT readable box props per open crate in an inset 4x2 staggered
 *     stepped display (reduced but plausible scale, every front/lid face
 *     visible, rear row raised and staggered) drawn by ONE InstancedMesh
 *     (cap 400) with invisible padded pick proxies; taking a box animates a
 *     full-size box from the correct display slot toward the hand;
 *   - 5 table chocolate boxes rebuilt as REAL OPEN-TOP TRAYS (floor + four thin
 *     walls) with a rear-hinged lid and inner liner. The frozen 60 wrapped
 *     chocolates sit inside and stay below the lid underside while closed;
 *     pouring opens the lid FIRST, tips the tray about the front-bottom edge,
 *     launches every piece from its actual interior position transformed by
 *     the body pivot and arcs it to the fixed stack; the empty body side-falls
 *     and fades in 0.5 s; the auto-unwrap box sits ON the table (no float),
 *     lid open, contents reduce per tick and the box fades only when empty;
 *   - table stacks split into wrapped/bare InstancedMeshes (cap 780 each), one
 *     invisible padded proxy per stack, deterministic seeded heap;
 *   - tray (t1-tray): group + tipping pivot, data position always the table
 *     position. drag.js may carry it in hand (position+quaternion); the rig
 *     smooth-settles it back when not dragged/poured. pourTrayToWindow starts
 *     from the CURRENT tray transform, arcs to the east window, tips, emits
 *     pieces from the actual tray rim into the hatch and returns the tray to
 *     its DATA table position — no belt point anywhere;
 *   - hand visual split wrapped (WRAP + wrappedChocolate) / bare (CHOCO +
 *     chocolate) with getHandState().visibleMesh; unwrap choreography unchanged;
 *   - pry rattle moves the label WITH the crate body (no flicker); 4-hit
 *     progress lives in state.data.pry;
 *   - a revealed GOLDEN ticket is always presented OUTSIDE any box/crate at the
 *     frozen golden spot (2.0, 0.2) with a 300-450 ms rise/scale-in and halo; a
 *     gold-wrapped bar model (body + twisted foil ends + emissive + glow); no
 *     beam. QA reports presentation / insideContainer:false.
 *
 * The rig only animates; it never mutates game rules. update(dt,state,events)
 * re-derives every visible object from state.data (save v6).
 *
 * Public API (docs/17 §9 + docs/16 §9.2 tolerant):
 *   init(scene), reset(state), update(dt, state, events), isBuilt()
 *   getInteractables(), getRigState(), getSceneQA()
 *   crate pile: crateIndexFromInstance/OpenInstance, isCrateExposed,
 *     exposedIndices, getCrateCell, openCrate, rattlePanelVisual,
 *     fadeEmptyCrate, tossPanelsForOpen, updatePanels,
 *     takeBoxVisual(crateIndex, boxIndex), boxFromOpenInstance,
 *     getCrateOpenState() [eight slots / rearVisible / shellOccluders]
 *   table boxes / stacks: syncTable, syncStacks, pourBox, isSlotPouring,
 *     getPourState, placeBoxVisual, takeTableBoxVisual, getTableBoxState,
 *     stackFromInstance, setStackBits, getStackState, stackWorldPosition,
 *     getStackMeshes
 *   tray / window: getTrayObject, getTrayPosition [data], getTrayWorldPosition,
 *     setTrayPositionVisual [TABLE ONLY], pourTrayToWindow({count,from,onDone}),
 *     isTrayPouring, getTrayPourState, getTrayEdgeWorldPosition,
 *     getWindowTarget/getWindowZone/getWindowOpening/getWindowDoor/getWindowProxy,
 *     getConveyorObject/Zone/BeltPosition/PourPosition/DockPosition [tolerant],
 *     beginConveyorDeposit, getConveyorState, getHatchState, setHatchOpen,
 *     autoConveyorRun; beltRemoved is always true and no belt is drawn
 *   hand / chocolate: getHandState {..., visibleMesh}, getHeldState,
 *     setHandCount, pickChocolateVisual, placeChocolatesVisual,
 *     unwrapHeldVisual, eatChocolateVisual, eatFromTrayVisual
 *   golden: spawnGolden(state) [outside only, rise/scale-in], getGoldenState
 *     {visible,state,mode,position,revealed,presentation,insideContainer,
 *     raycastVisible}, getGolden, clearGolden, getGoldenPosition, goldenBurst
 *   QA/polish: setActionSpeed, getActionDuration, isBusy, setHighlight,
 *     clearHighlights, setDragState, plus tolerant QA seeders and the removed
 *     v0.7.2/v0.7.3 pad/press/tongs/peeler/dock no-op stubs.
 *   target types: crate-pile, crate-box, table-box, table-stack, tray,
 *     conveyor (east window), table, golden, occluder (shell | empty-box).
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
    (LAYOUT.conveyor && (LAYOUT.conveyor.dock || (LAYOUT.conveyor.belt && isShortBelt(LAYOUT.conveyor.belt))))
  );
  /* docs/16 §2 freezes the v6 world; detect it so the rig never mixes the old
   * 8.4 m / long-belt layout with the frozen 7.4 m / short-belt one. */
  const TUNING_V074 = !!(
    (T.save && Number(T.save.version) >= 6) ||
    Number(T.version) >= 6 ||
    (LAYOUT.conveyor && (LAYOUT.conveyor.pour || (LAYOUT.conveyor.belt && isShortBelt(LAYOUT.conveyor.belt))))
  );

  function isShortBelt(belt) {
    return !!belt && Number(belt.minX) === 6.3;
  }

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

  /* Frozen v0.7.4 fallbacks used until tuning.json v6 lands (docs/16 §2). */
  const FROZEN_TABLE = { length: 7.4, width: 1.6, topY: 0.95, centerX: 0.4, centerZ: 0.6 };
  const FROZEN_TABLE_RECT = { minX: -3.3, maxX: 4.1, minZ: -0.2, maxZ: 1.4 };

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

  /* East iron window (docs/17 §3): the short belt is REMOVED. The rig keeps
   * only the animated steel door leaf + a padded window pick proxy; the pour
   * point is the window mouth, no tray ever rests on a belt. */
  const CONV_CFG = LAYOUT.conveyor || {};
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
  const WINDOW = (() => {
    const width = CONV_HATCH.width;
    const height = CONV_HATCH.height;
    return {
      id: "east-window",
      x: CONV_HATCH.x,
      y: CONV_HATCH.y,
      z: CONV_HATCH.z,
      width,
      height,
      opening: {
        minX: CONV_HATCH.x - 0.10,
        maxX: CONV_HATCH.x + 0.08,
        minY: CONV_HATCH.y - height / 2,
        maxY: CONV_HATCH.y + height / 2,
        minZ: CONV_HATCH.z - width / 2,
        maxZ: CONV_HATCH.z + width / 2,
      },
      /* frozen pour point: the window mouth (docs/17 §3) */
      mouth: {
        x: CONV_HATCH.x - 0.28,
        y: CONV_HATCH.y - 0.10,
        z: CONV_HATCH.z,
      },
      /* where the tray is held while it tips into the window */
      stage: {
        x: CONV_HATCH.x - 1.02,
        y: CONV_HATCH.y - 0.44,
        z: CONV_HATCH.z,
      },
    };
  })();
  const WINDOW_MOUTH = WINDOW.mouth;
  const WINDOW_STAGE = WINDOW.stage;
  /* the tray tips toward +x, so launch points use its +x rim */
  const TRAY_LAUNCH_RIM = { x: TRAY.w / 2 - 0.03, y: 0.07 };
  const GOLDEN_RISE_MS = clamp(timing("goldenRevealMs", 380), 300, 450);
  const OPEN_CRATE_SETTLE_MS = clamp(timing("openCrateSettleMs", 320), 250, 400);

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

  /* caps (docs/16 §3/§7/§9.2/§10) */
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
  const WINDOW_FLY_CAP = 12; // manual/tray/auto pieces in flight into the hatch
  const GHOST_MS = 800;
  const POUR_REST_SLIDE = 0.48;
  const BOX_LID_H = 0.028;
  const BOX_GRID = (() => {
    const grid = PILE_CFG.grid;
    if (Array.isArray(grid) && grid.length === 3) {
      const cols = Math.max(1, Math.floor(Number(grid[0]) || 3));
      const rows = Math.max(1, Math.floor(Number(grid[1]) || 2));
      const layers = Math.max(1, Math.floor(Number(grid[2]) || 10));
      if (cols * rows * layers === CHOCO_PER_BOX) return [cols, rows, layers];
    }
    return [3, 2, 10];
  })();
  const BOX_CONTENT_X = ((() => {
    const step = (BOX.w - 0.04 - WRAP.w) / Math.max(1, BOX_GRID[0] - 1);
    return Math.min(WRAP.w + 0.004, Math.max(WRAP.w, step));
  })());
  const BOX_CONTENT_Z = (() => {
    const step = (BOX.d - 0.024 - WRAP.d) / Math.max(1, BOX_GRID[1] - 1);
    return Math.min(WRAP.d + 0.004, Math.max(WRAP.d, step));
  })();
  /* contents must stay below the lid underside while the box is closed
   * (docs/17 §6): base above the tray floor, top layer 8 mm under the lid. */
  const BOX_CONTENT_BASE_Y = 0.045;
  const BOX_CONTENT_Y = (() => {
    const span = BOX.h - BOX_CONTENT_BASE_Y - WRAP.h - 0.008;
    return Math.max(0, span / Math.max(1, BOX_GRID[2] - 1));
  })();
  const BOX_CONTENT_TOP_Y = BOX_CONTENT_BASE_Y + (BOX_GRID[2] - 1) * BOX_CONTENT_Y + WRAP.h;
  /* the open-top tray body: floor + four thin walls (docs/17 §6) */
  const BOX_WALL_T = 0.016;
  const BOX_FLOOR_H = 0.02;
  /* open-crate inset display (docs/17 §5): eight readable box props, 4x2
   * staggered stepped rows, plausible reduced scale (not debris sized). */
  const OPEN_BOX_SCALE = 0.4;
  const OPEN_BOX_GRID = { cols: 4, rows: 2 };
  const OPEN_BOX_COL_STEP = CRATE.w / (OPEN_BOX_GRID.cols + 1.1);
  const OPEN_BOX_ROW_X = 0.115;
  const OPEN_BOX_ROW_Y = [0.075, 0.235];
  const OPEN_BOX_ROW_TILT = [-0.32, -0.4];
  const OPEN_BOX_FRONT_Z_OFFSET = 0.5; // rear row staggered by half a column
  const OPEN_SHELL_WALL_H = 0.5;
  const OPEN_SHELL_SLATS = 3;

  function timing(key, fallback) {
    const source = T.timings || {};
    return isNum(source[key]) ? source[key] : fallback;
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
    conveyorOpen: timing("conveyorOpenMs", 450),
    conveyorRun: timing("conveyorRunMs", 900),
    conveyorClose: timing("conveyorCloseMs", 350),
    eat: timing("eatMs", 500),
    buy: timing("buyMs", 375),
    emptyBoxFade: clamp(timing("emptyBoxFadeMs", 500), 420, 580),
    trayPour: Math.max(600, timing("trayPourMs", 1500)),
    autoUnwrap: timing("autoUnwrapMs", 380),
    autoExport: timing("autoExportMs", 420),
    autoFly: timing("autoFlyMs", 300),
    goldenSlow: timing("goldenSlowMs", 700),
  };
  const TRAY_POUR_MOVE_MS = Math.round(TIMINGS.trayPour * 0.3);
  const TRAY_POUR_TIP_MS = Math.round(TIMINGS.trayPour * 0.3);
  const TRAY_POUR_RETURN_MS = Math.round(TIMINGS.trayPour * 0.3);
  const WINDOW_FLY_MS = Math.max(180, TIMINGS.autoFly + 120);

  const ACTION_KEYS = {
    pry: "pryPanel", pryPanel: "pryPanel", pryShake: "pryShake", prySettle: "prySettle",
    pour: "pour", pourBox: "pour", takeBox: "takeBox", placeBox: "placeBox",
    drop: "dropArc", dropArc: "dropArc", unwrap: "unwrap", unwrapHeld: "unwrap",
    eat: "eat", buy: "buy", trayPour: "trayPour", emptyBoxFade: "emptyBoxFade",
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

  /* Give every rig material an explicit, stable name so QA (and the docs/16
   * gate) can identify wood / wrappedChocolate / chocolate by identity as well
   * as by map. materials.js keeps unnamed shared materials otherwise. */
  function nameMaterial(material, name) {
    if (!material || !name) return material;
    try {
      if (!material.name) material.name = name;
    } catch (error) { /* read-only material: identity checks still work via map */ }
    return material;
  }

  function materialOf(name) {
    if (materialCache[name]) return materialCache[name];
    let material = null;
    if (MAT && typeof MAT.get === "function") {
      try { material = MAT.get(name); } catch (error) { material = null; }
    }
    if (!material) material = new THREE.MeshBasicMaterial({ color: FALLBACK_COLORS[name] === undefined ? 0x888888 : FALLBACK_COLORS[name] });
    nameMaterial(material, name);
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
    nameMaterial(material, name);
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
    /* overshoot for a small crate-lid settle (stays bounded) */
    outBack: (k, overshoot) => {
      const s = isNum(overshoot) ? overshoot : 1.15;
      const t = k - 1;
      return 1 + (s + 1) * t * t * t + s * t * t;
    },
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
  let takingSlots = Object.create(null);
  let emptyBoxFade = []; // per slot: {active,age,duration,removed,mode,fallAge,startTilt}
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
  let trayPivot = null;
  let trayPourState = {
    active: false, phase: "idle", age: 0, count: 0, poured: 0, landed: 0,
    from: { x: TRAY_HOME.x, z: TRAY_HOME.z }, startPos: null, onDone: null,
    spawnTimer: 0, tip: 0, restCount: 0,
  };

  /* hand */
  let hand = { boxes: 0, chocolates: 0, wrapped: true, total: 0 };
  let handPrevTotal = 0;
  let handScale = 1;
  let handHoles = 0;
  let handVisibleMesh = "none";
  let handPrevVisibleMesh = "none";

  /* short belt REMOVED (docs/17 §3): only the east window door leaf and a
   * padded window pick proxy remain. conveyorState keeps the hatch/door phase
   * machine and the window-transfer flights. */
  let conveyorState = {
    running: false, phase: "idle", age: 0, hatchT: 0, beltOffset: 0,
    transferCount: 0, transferSpawned: 0, transferDone: 0, onDone: null,
  };
  const windowFlies = [];
  const autoPrevContents = [-1, -1, -1, -1, -1];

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
  let stackWrappedMesh = null;
  let stackBareMesh = null;
  let stackedMesh = null; // tolerant alias for the wrapped stack mesh
  let stackWrappedShown = [];
  let stackBareShown = [];
  let stackProxies = [];
  let trayGroup = null;
  let trayBase = null;
  let trayMesh = null;
  let trayProxy = null;
  let conveyorGroup = null;
  let conveyorHatch = null;
  let conveyorHatchProxy = null; // tolerant: scene owns the opening proxy now
  let windowFlyMesh = null;
  let windowFlyStates = [];
  let shellSettle = Object.create(null); // crateIndex -> {age}
  let takenBoxFlights = []; // full-size box props flying crate slot -> hand
  let takenBoxPool = [];
  let traySettleTarget = null;
  let goldenRise = null;
  let heldBoxMesh = null;
  let heldBoxGroup = null;
  let heldChocoGroup = null;
  let heldChocoWrappedMesh = null;
  let heldChocoBareMesh = null;
  let wrappedFlyMesh = null;
  let bareFlyMesh = null;
  let foilScrapMesh = null;
  let flyPools = {};
  let golden = null;
  let goldenGlow = null;
  let goldenHalo = null;
  let goldenModel = null;
  let goldenBaseY = 0;
  let highlightBox = null;
  let highlightTargetKey = "";
  let ghostMesh = null;
  let ghostMaterial = null;

  const crateFades = [];
  const crateFadeByIndex = Object.create(null);
  const tweens = [];
  const scraps = [];

  const dummy = new THREE.Object3D();
  const tmpStart = new THREE.Vector3();
  const tmpEnd = new THREE.Vector3();
  const tmpVec = new THREE.Vector3();
  const qStart = new THREE.Quaternion();
  const axisX = new THREE.Vector3(1, 0, 0);
  const axisY = new THREE.Vector3(0, 1, 0);
  const axisZ = new THREE.Vector3(0, 0, 1);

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
        ? {
            chocolates: Math.max(0, Math.floor(Number(entry.chocolates) || 0)),
            open: !!entry.open,
            auto: !!entry.auto,
            golden: !!entry.golden,
          }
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
    let hasWrapped = false;
    let hasBare = false;
    for (const item of rawHand) {
      if (!item || typeof item !== "object") continue;
      if (item.kind === "box") boxes += 1;
      else if (item.kind === "chocolate") {
        chocolates += 1;
        if (item.wrapped === false) hasBare = true;
        else hasWrapped = true;
      }
    }
    wrapped = hasBare ? false : true;
    const total = boxes + chocolates;
    if (total > handPrevTotal) handScale = 0.6;
    hand = { boxes, chocolates, wrapped, total };
    handPrevTotal = total;
    if (handHoles > chocolates) handHoles = chocolates;

    challenge = Number(data.challenge) || 1;
    huntGolden = data.golden && data.golden.state === "revealed" ? 1 : 0;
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
    takingSlots = Object.create(null);
    emptyBoxFade = [];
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
    trayPourState = {
      active: false, phase: "idle", age: 0, count: 0, poured: 0, landed: 0,
      from: { x: TRAY_HOME.x, z: TRAY_HOME.z }, startPos: null, onDone: null,
      spawnTimer: 0, tip: 0, restCount: 0,
    };
    for (const key of Object.keys(trayHoles)) delete trayHoles[key];
    hand = { boxes: 0, chocolates: 0, wrapped: true, total: 0 };
    handPrevTotal = 0;
    handScale = 1;
    handHoles = 0;
    handVisibleMesh = "none";
    handPrevVisibleMesh = "none";
    challenge = 1;
    huntGolden = 0;
    nodes = [];
    pryState = {};
    conveyorState = {
      running: false, phase: "idle", age: 0, hatchT: 0, beltOffset: 0,
      transferCount: 0, transferSpawned: 0, transferDone: 0, onDone: null,
    };
    for (const fly of windowFlies) fly.active = false;
    for (let slot = 0; slot < 5; slot += 1) autoPrevContents[slot] = -1;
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

  function instanceMatrixForCrate(index, wobbleX, wobbleRot) {
    const center = centers[index];
    const dx = isNum(wobbleX) ? wobbleX : 0;
    const drot = isNum(wobbleRot) ? wobbleRot : 0;
    dummy.position.set(center.x + dx, center.y, center.z);
    dummy.rotation.set(0, 0, drot);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    crateMesh.setMatrixAt(index, dummy.matrix);
    /* The crate label is part of the same physical panel: it must wobble WITH
     * the body (same translation + binding rotation) or it flickers/separates
     * during the pry rattle (docs/16 §1 aesthetic 1). */
    dummy.position.set(center.x + CRATE.d / 2 + 0.003 + dx, center.y, center.z);
    dummy.rotation.set(0, Math.PI / 2, drot);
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

  /* docs/17 §5: the open shell is a PRIED-OPEN crate — floor + slatted back and
   * side walls + corner posts + a low front sill. The FRONT and the TOP are
   * open: no roof, no inner liner and no opaque plane between the player and
   * the eight readable boxes. Warm cut rim + visible plank gaps. */
  function addBoxQuads(target, min, max, colors) {
    const a = [min[0], min[1], min[2]];
    const b = [max[0], max[1], max[2]];
    const top = colors.top || colors.side;
    const bottom = colors.bottom || colors.side;
    const side = colors.side;
    addQuad(target, [a[0], b[1], a[2]], [b[0], b[1], a[2]], [b[0], b[1], b[2]], [a[0], b[1], b[2]], [0, 1, 0], top);
    addQuad(target, [a[0], a[1], b[2]], [b[0], a[1], b[2]], [b[0], a[1], a[2]], [a[0], a[1], a[2]], [0, -1, 0], bottom);
    addQuad(target, [a[0], a[1], a[2]], [a[0], b[1], a[2]], [a[0], b[1], b[2]], [a[0], a[1], b[2]], [-1, 0, 0], side);
    addQuad(target, [b[0], a[1], b[2]], [b[0], b[1], b[2]], [b[0], b[1], a[2]], [b[0], a[1], a[2]], [1, 0, 0], side);
    addQuad(target, [a[0], a[1], a[2]], [b[0], a[1], a[2]], [b[0], b[1], a[2]], [a[0], b[1], a[2]], [0, 0, -1], side);
    addQuad(target, [b[0], a[1], b[2]], [a[0], a[1], b[2]], [a[0], b[1], b[2]], [b[0], b[1], b[2]], [0, 0, 1], side);
  }

  function buildOpenShellGeometry() {
    const hx = CRATE.d / 2;
    const hy = CRATE.h / 2;
    const hz = CRATE.w / 2;
    const wallH = OPEN_SHELL_WALL_H;
    const t = 0.035;
    const wood = [0.97, 0.9, 0.8];
    const inner = [0.24, 0.18, 0.12];
    const cut = [1.0, 0.72, 0.42];
    const target = { positions: [], normals: [], uvs: [], colors: [] };
    /* floor (top face only: the underside is never seen) */
    addQuad(target, [-hx, -hy, -hz], [hx, -hy, -hz], [hx, -hy, hz], [-hx, -hy, hz], [0, 1, 0], wood);
    /* low front sill at +x (the player side): boxes stay visible above it */
    addBoxQuads(target, [hx - t, -hy, -hz], [hx, -hy + 0.09, hz], { side: wood, top: cut, bottom: inner });
    /* slatted back wall at -x (three planks + visible gaps) */
    const gap = 0.02;
    const slatH = (wallH - gap * (OPEN_SHELL_SLATS + 1)) / OPEN_SHELL_SLATS;
    for (let s = 0; s < OPEN_SHELL_SLATS; s += 1) {
      const y0 = -hy + gap + s * (slatH + gap);
      const y1 = y0 + slatH;
      addBoxQuads(target, [-hx, y0, -hz], [-hx + t, y1, hz], { side: wood, top: s === OPEN_SHELL_SLATS - 1 ? cut : inner, bottom: inner });
    }
    /* slatted side walls at z = +/-hz */
    for (const sign of [-1, 1]) {
      const z0 = sign < 0 ? -hz : hz - t;
      const z1 = z0 + t;
      for (let s = 0; s < OPEN_SHELL_SLATS; s += 1) {
        const y0 = -hy + gap + s * (slatH + gap);
        const y1 = y0 + slatH;
        addBoxQuads(target, [-hx, y0, z0], [hx, y1, z1], { side: wood, top: s === OPEN_SHELL_SLATS - 1 ? cut : inner, bottom: inner });
      }
    }
    /* corner posts (pried crate battens) */
    const postH = wallH + 0.05;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const x0 = sx < 0 ? -hx : hx - 0.05;
        const z0 = sz < 0 ? -hz : hz - 0.05;
        addBoxQuads(target, [x0, -hy, z0], [x0 + 0.05, -hy + postH, z0 + 0.05], { side: wood, top: cut, bottom: inner });
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(target.positions, 3));
    geometry.setAttribute("normal", new THREE.Float32BufferAttribute(target.normals, 3));
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(target.uvs, 2));
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(target.colors, 3));
    return geometry;
  }

  /* readable box prop: chocolate-box body + a slightly overhanging lid + a
   * cream front label, all in one BufferGeometry so each open crate box is one
   * instance of the shared InstancedMesh (no per-box draw calls). */
  function buildOpenBoxPropGeometry() {
    const hx = BOX.d / 2;
    const hy = BOX.h / 2;
    const hz = BOX.w / 2;
    const lidH = 0.032;
    const body = [0.97, 0.94, 0.88];
    const lid = [0.86, 0.8, 0.7];
    const label = [1, 0.99, 0.96];
    const target = { positions: [], normals: [], uvs: [], colors: [] };
    addBoxQuads(target, [-hx, -hy, -hz], [hx, hy, hz], { side: body, top: lid, bottom: body });
    addBoxQuads(target, [-hx - 0.006, hy, -hz - 0.006], [hx + 0.006, hy + lidH, hz + 0.006], { side: lid, top: lid, bottom: lid });
    /* front label on the +x face (the player-facing side) */
    addQuad(target, [hx + 0.003, -hy + 0.05, -hz * 0.55], [hx + 0.003, -hy + 0.05, hz * 0.55],
      [hx + 0.003, hy - 0.05, hz * 0.55], [hx + 0.003, hy - 0.05, -hz * 0.55], [1, 0, 0], label);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(target.positions, 3));
    geometry.setAttribute("normal", new THREE.Float32BufferAttribute(target.normals, 3));
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(target.uvs, 2));
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(target.colors, 3));
    return geometry;
  }

  /* Eight readable display slots per open crate (docs/17 §5): 4 columns x 2
   * staggered stepped rows, reduced but plausible box props (scale .42). */
  function openBoxLocalPosition(boxIndex, outPos, outRotZ) {
    const cols = OPEN_BOX_GRID.cols;
    const row = boxIndex >= cols ? 1 : 0;
    const col = boxIndex % cols;
    const stagger = row === 1 ? OPEN_BOX_COL_STEP * OPEN_BOX_FRONT_Z_OFFSET : 0;
    const halfH = (BOX.h * OPEN_BOX_SCALE) / 2;
    outPos.set(
      (row === 0 ? 1 : -1) * OPEN_BOX_ROW_X,
      -CRATE.h / 2 + OPEN_BOX_ROW_Y[row] + halfH,
      (col - (cols - 1) / 2) * OPEN_BOX_COL_STEP + stagger
    );
    if (outRotZ) outRotZ[0] = OPEN_BOX_ROW_TILT[row];
    return outPos;
  }

  function hideInstancedSlot(mesh, index) {
    dummy.position.set(0, -80, 0);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(0.001, 0.001, 0.001);
    dummy.updateMatrix();
    mesh.setMatrixAt(index, dummy.matrix);
  }

  function buildOpenVisuals() {
    /* Wooden open shell: same woodCrate texture as the closed crate + vertex
     * tints for planks / inner faces / warm cut rims (docs/17 §5). */
    const shellMap = repeatedTexture("woodShell", 1, 1) || repeatedTexture("woodCrate", 1, 1) || textureOf("woodCrate");
    const shellMaterial = shellMap
      ? new THREE.MeshLambertMaterial({ map: shellMap, vertexColors: true })
      : new THREE.MeshLambertMaterial({ vertexColors: true, color: 0x8a5a34 });
    openShellMesh = new THREE.InstancedMesh(buildOpenShellGeometry(), shellMaterial, OPEN_SHELL_CAP);
    openShellMesh.name = "openCrateShells";
    openShellMesh.userData.type = "occluder";
    openShellMesh.userData.occluder = "shell";
    openShellMesh.frustumCulled = false;
    openShellMesh.visible = false;
    openShellMesh.count = 0;
    scene.add(openShellMesh);

    const boxMaterial = clonedMaterial("chocolateBox", { vertexColors: true, transparent: true, opacity: 1 });
    nameMaterial(boxMaterial, "chocolateBox");
    openBoxesMesh = new THREE.InstancedMesh(buildOpenBoxPropGeometry(), boxMaterial, OPEN_BOX_CAP);
    openBoxesMesh.name = "openCrateBoxes";
    openBoxesMesh.frustumCulled = false;
    /* raycast enabled on the visible props so QA can check front visibility */
    openBoxesMesh.visible = false;
    openBoxesMesh.count = 0;
    scene.add(openBoxesMesh);

    openBoxProxyMesh = new THREE.InstancedMesh(
      geoBox(1, 1, 1),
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

    /* pool of full-size boxes that fly from an open-crate slot to the hand */
    takenBoxPool = [];
    for (let i = 0; i < 6; i += 1) {
      const mesh = new THREE.Mesh(geoBox(BOX.d, BOX.h, BOX.w), materialOf("chocolateBox"));
      mesh.name = "takenCrateBox" + i;
      mesh.visible = false;
      mesh.raycast = () => {};
      scene.add(mesh);
      takenBoxPool.push({ mesh, active: false, age: 0, duration: 0.45, from: new THREE.Vector3(), to: new THREE.Vector3() });
    }
    takenBoxFlights = [];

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

  /* short open settle/lift (docs/17 §5): the pried shell pops up and settles in
   * ~320 ms; panels keep tossing from the pry animation. */
  function updateOpenShells(dt) {
    if (!openShellMesh) return;
    let dirty = false;
    for (const key of Object.keys(shellSettle)) {
      const settle = shellSettle[key];
      settle.age += dt;
      if (settle.age >= settle.duration) delete shellSettle[key];
      dirty = true;
    }
    if (dirty) syncOpenVisuals();
  }

  function shellSettlePose(index) {
    const settle = shellSettle[index];
    if (!settle) return null;
    const k = clamp(settle.age / settle.duration, 0, 1);
    const lift = (1 - EASE.outCubic(k)) * 0.14;
    const scale = 0.9 + EASE.outBack(k, 1.05) * 0.1;
    const wobble = Math.sin(k * Math.PI * 3) * (1 - k) * 0.035;
    return { lift, scale, wobble };
  }

  function syncOpenVisuals() {
    if (!openShellMesh || !openBoxesMesh) return;
    let shellCount = 0;
    openShellMap = [];
    for (const index of openCrates) {
      if (!(pile[index] > 0) || crateFadeByIndex[index]) continue;
      if (shellCount >= OPEN_SHELL_CAP) break;
      const center = centers[index];
      const pose = shellSettlePose(index);
      dummy.position.set(center.x, center.y + (pose ? pose.lift : 0), center.z);
      dummy.rotation.set(0, 0, pose ? pose.wobble : 0);
      dummy.scale.set(pose ? pose.scale : 1, pose ? pose.scale : 1, pose ? pose.scale : 1);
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
      const pose = shellSettlePose(index);
      const settleScale = pose ? pose.scale : 1;
      for (let boxIndex = 0; boxIndex < BOXES_PER_CRATE; boxIndex += 1) {
        const present = boxIndex < boxesLeft;
        const rot = [0];
        openBoxLocalPosition(boxIndex, tmpVec, rot);
        const x = center.x + tmpVec.x * settleScale;
        const y = center.y + (pose ? pose.lift : 0) + tmpVec.y * settleScale;
        const z = center.z + tmpVec.z * settleScale;
        if (present && boxCount < OPEN_BOX_CAP) {
          dummy.position.set(x, y, z);
          dummy.rotation.set(0, 0, rot[0]);
          dummy.scale.setScalar(OPEN_BOX_SCALE * settleScale);
          dummy.updateMatrix();
          openBoxesMesh.setMatrixAt(boxCount, dummy.matrix);
          openBoxCrateList[boxCount] = index;
          openBoxIndexList[boxCount] = boxIndex;
          boxCount += 1;
        }
        const proxyInstance = openBoxProxyId(index, boxIndex);
        if (proxyInstance < OPEN_BOX_CAP && present) {
          dummy.position.set(x + 0.01, y, z);
          dummy.rotation.set(0, 0, rot[0]);
          dummy.scale.set(
            BOX.d * OPEN_BOX_SCALE + OPEN_BOX_PAD,
            BOX.h * OPEN_BOX_SCALE + OPEN_BOX_PAD,
            BOX.w * OPEN_BOX_SCALE + OPEN_BOX_PAD
          );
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

  /* full-size box flies from the correct open-crate display slot to the hand */
  function spawnTakenBoxFlight(crateIndex, boxIndex) {
    let entry = null;
    for (const candidate of takenBoxPool) {
      if (!candidate.active) { entry = candidate; break; }
    }
    if (!entry) return false;
    const center = centers[crateIndex];
    if (!center) return false;
    openBoxLocalPosition(boxIndex, tmpVec);
    entry.from.set(center.x + tmpVec.x, center.y + tmpVec.y, center.z + tmpVec.z);
    const camera = GW.world.camera;
    if (camera) {
      camera.updateMatrixWorld();
      tmpVec.set(-0.34, -0.28, -0.62).applyQuaternion(camera.quaternion);
      entry.to.copy(camera.position).add(tmpVec);
    } else {
      entry.to.copy(entry.from);
    }
    entry.active = true;
    entry.age = 0;
    entry.mesh.visible = true;
    entry.mesh.position.copy(entry.from);
    entry.mesh.scale.setScalar(OPEN_BOX_SCALE);
    entry.mesh.rotation.set(0, 0, 0);
    takenBoxFlights.push(entry);
    return true;
  }

  function updateTakenBoxFlights(dt) {
    if (!takenBoxPool.length) return;
    for (let i = takenBoxFlights.length - 1; i >= 0; i -= 1) {
      const entry = takenBoxFlights[i];
      entry.age += dt;
      const k = clamp(entry.age / entry.duration, 0, 1);
      const eased = EASE.inOutQuad(k);
      entry.mesh.position.lerpVectors(entry.from, entry.to, eased);
      entry.mesh.position.y += Math.sin(Math.PI * k) * 0.12;
      const scale = OPEN_BOX_SCALE + (1 - OPEN_BOX_SCALE) * EASE.outCubic(k);
      entry.mesh.scale.setScalar(scale);
      entry.mesh.rotation.x = k * 0.5;
      if (k >= 1) {
        entry.active = false;
        entry.mesh.visible = false;
        takenBoxFlights.splice(i, 1);
      }
    }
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
   * build: 5 table chocolate boxes — front-bottom body pivot, rear-hinged
   * lid, inner liner tray and a per-slot InstancedMesh of 60 wrapped
   * chocolates in the frozen 3x2x10 grid (docs/16 §1 aesthetic 2/4, §3).
   * ------------------------------------------------------------------ */

  function tableBoxHingeWorld(slot, out) {
    /* Front-bottom edge = the edge nearest the player / the fixed stack. The
     * body rotates about this edge when pouring, so no corner can dip under
     * the tabletop (body pivot at y = tableTop, body extends behind it). */
    out.set(TABLE_SLOTS[slot].x, tableTop(), TABLE_SLOTS[slot].z - BOX.d / 2);
    return out;
  }

  function closedBoxProxyPose(slot, out) {
    out.set(TABLE_SLOTS[slot].x, tableTop() + BOX.h / 2 + 0.02, TABLE_SLOTS[slot].z);
    return out;
  }

  /* docs/17 §6: the body is a real OPEN-TOP TRAY — floor + four thin walls.
   * Geometry is centred on the body mesh origin (mesh still sits at the body
   * pivot's BOX.h/2 as before). No top face and no lid geometry here. */
  function buildOpenTrayGeometry() {
    const hx = BOX.w / 2;
    const hy = BOX.h / 2;
    const hz = BOX.d / 2;
    const t = BOX_WALL_T;
    const fh = BOX_FLOOR_H;
    const wood = [0.96, 0.9, 0.82];
    const inner = [0.24, 0.18, 0.13];
    const cut = [1.0, 0.72, 0.42];
    const floor = [0.45, 0.37, 0.27];
    const target = { positions: [], normals: [], uvs: [], colors: [] };
    /* floor slab (top hidden by the liner, bottom visible when tipped) */
    addQuad(target, [-hx, -hy + fh, -hz], [hx, -hy + fh, -hz], [hx, -hy + fh, hz], [-hx, -hy + fh, hz], [0, 1, 0], floor);
    addQuad(target, [-hx, -hy, hz], [hx, -hy, hz], [hx, -hy, -hz], [-hx, -hy, -hz], [0, -1, 0], wood);
    /* back wall (-z) */
    addBoxQuads(target, [-hx, -hy, -hz], [hx, hy, -hz + t], { side: wood, top: cut, bottom: wood });
    addQuad(target, [-hx, -hy + fh, -hz + t], [hx, -hy + fh, -hz + t], [hx, hy, -hz + t], [-hx, hy, -hz + t], [0, 0, 1], inner);
    /* front wall (+z) */
    addBoxQuads(target, [-hx, -hy, hz - t], [hx, hy, hz], { side: wood, top: cut, bottom: wood });
    addQuad(target, [-hx, -hy + fh, hz - t], [hx, -hy + fh, hz - t], [hx, hy, hz - t], [-hx, hy, hz - t], [0, 0, -1], inner);
    /* left wall (-x) */
    addBoxQuads(target, [-hx, -hy, -hz + t], [-hx + t, hy, hz - t], { side: wood, top: cut, bottom: wood });
    addQuad(target, [-hx + t, -hy + fh, -hz + t], [-hx + t, -hy + fh, hz - t], [-hx + t, hy, hz - t], [-hx + t, hy, -hz + t], [1, 0, 0], inner);
    /* right wall (+x) */
    addBoxQuads(target, [hx - t, -hy, -hz + t], [hx, hy, hz - t], { side: wood, top: cut, bottom: wood });
    addQuad(target, [hx - t, -hy + fh, -hz + t], [hx - t, -hy + fh, hz - t], [hx - t, hy, hz - t], [hx - t, hy, -hz + t], [-1, 0, 0], inner);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(target.positions, 3));
    geometry.setAttribute("normal", new THREE.Float32BufferAttribute(target.normals, 3));
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(target.uvs, 2));
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(target.colors, 3));
    return geometry;
  }

  function buildLinerGeometry() {
    const w = BOX.w - 0.05;
    const d = BOX.d - 0.035;
    const h = 0.055;
    const target = { positions: [], normals: [], uvs: [], colors: [] };
    const floor = [0.44, 0.36, 0.26];
    const wall = [0.32, 0.25, 0.17];
    addQuad(target, [-w / 2, 0, -d / 2], [w / 2, 0, -d / 2], [w / 2, 0, d / 2], [-w / 2, 0, d / 2], [0, 1, 0], floor);
    addQuad(target, [-w / 2, 0, d / 2], [w / 2, 0, d / 2], [w / 2, h, d / 2], [-w / 2, h, d / 2], [0, 0, -1], wall);
    addQuad(target, [w / 2, 0, -d / 2], [-w / 2, 0, -d / 2], [-w / 2, h, -d / 2], [w / 2, h, -d / 2], [0, 0, 1], wall);
    addQuad(target, [-w / 2, 0, -d / 2], [-w / 2, 0, d / 2], [-w / 2, h, d / 2], [-w / 2, h, -d / 2], [1, 0, 0], wall);
    addQuad(target, [w / 2, 0, d / 2], [w / 2, 0, -d / 2], [w / 2, h, -d / 2], [w / 2, h, d / 2], [-1, 0, 0], wall);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(target.positions, 3));
    geometry.setAttribute("normal", new THREE.Float32BufferAttribute(target.normals, 3));
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(target.uvs, 2));
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(target.colors, 3));
    return geometry;
  }

  function boxContentLocal(bit, out) {
    const cols = BOX_GRID[0];
    const rows = BOX_GRID[1];
    const perLayer = cols * rows;
    const layer = Math.floor(bit / perLayer);
    const within = bit % perLayer;
    const col = within % cols;
    const row = Math.floor(within / cols);
    out.set(
      (col - (cols - 1) / 2) * BOX_CONTENT_X,
      BOX_CONTENT_BASE_Y + WRAP.h / 2 + layer * BOX_CONTENT_Y,
      BOX.d / 2 + (row - (rows - 1) / 2) * BOX_CONTENT_Z
    );
    return out;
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

  function hideBoxContents(slot) {
    const box = tableBoxes[slot];
    if (!box || !box.chocoMesh) return;
    for (let i = 0; i < CHOCO_PER_BOX; i += 1) hideInstancedSlot(box.chocoMesh, i);
    box.chocoMesh.count = 0;
    box.chocoMesh.visible = false;
    box.contentCount = 0;
    box.chocoMesh.instanceMatrix.needsUpdate = true;
  }

  function setBoxContents(slot, count) {
    const box = tableBoxes[slot];
    if (!box || !box.chocoMesh) return;
    const n = clamp(toInt(count, 0), 0, CHOCO_PER_BOX);
    box.contentCount = n;
    if (n <= 0) {
      hideBoxContents(slot);
      return;
    }
    for (let i = 0; i < CHOCO_PER_BOX; i += 1) {
      if (i >= n) {
        hideInstancedSlot(box.chocoMesh, i);
        continue;
      }
      boxContentLocal(i, tmpVec);
      dummy.position.copy(tmpVec);
      dummy.rotation.set(0, ((i * 37) % 13) * 0.01 - 0.06, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      box.chocoMesh.setMatrixAt(i, dummy.matrix);
    }
    box.chocoMesh.count = n;
    box.chocoMesh.visible = n > 0 && box.body.visible;
    box.chocoMesh.instanceMatrix.needsUpdate = true;
  }

  function setClosedBox(slot) {
    const box = tableBoxes[slot];
    if (!box) return;
    tableBoxHingeWorld(slot, box.root.position);
    box.bodyPivot.rotation.set(0, 0, 0);
    box.lidPivot.rotation.set(0, 0, 0);
    box.body.visible = true;
    box.lid.visible = true;
    box.liner.visible = true;
    box.body.scale.set(1, 1, 1);
    box.lid.scale.set(1, 1, 1);
    box.liner.scale.set(1, 1, 1);
    box.material.opacity = 1;
    box.material.transparent = false;
    box.material.depthWrite = true;
    box.linerMaterial.opacity = 1;
    box.linerMaterial.transparent = false;
    box.linerMaterial.depthWrite = true;
    box.mode = "closed";
    hideBoxContents(slot);
    setBoxType(slot, "table-box");
  }

  function hideTableBox(slot) {
    const box = tableBoxes[slot];
    if (!box) return;
    box.body.visible = false;
    box.lid.visible = false;
    box.liner.visible = false;
    hideBoxContents(slot);
    box.mode = "hidden";
  }

  function startEmptyBoxFade(slot, mode) {
    const box = tableBoxes[slot];
    if (!box) return false;
    const existing = emptyBoxFade[slot];
    if (existing && existing.active) return false;
    if (existing && existing.removed) return false;
    tableBoxHingeWorld(slot, box.root.position);
    box.body.visible = true;
    box.lid.visible = false;
    box.liner.visible = true;
    box.body.scale.set(1, 1, 1);
    box.liner.scale.set(1, 1, 1);
    box.material.transparent = true;
    box.material.depthWrite = false;
    box.material.opacity = 1;
    box.linerMaterial.transparent = true;
    box.linerMaterial.depthWrite = false;
    box.linerMaterial.opacity = 1;
    hideBoxContents(slot);
    box.mode = "empty";
    setBoxType(slot, "occluder");
    emptyBoxFade[slot] = {
      active: true,
      age: 0,
      duration: TIMINGS.emptyBoxFade / 1000,
      removed: false,
      mode: mode || "empty",
      fallFrom: box.bodyPivot.rotation.x,
      fallTo: -Math.PI / 2,
      side: box.root.position.x - TABLE_SLOTS[slot].x < 0 ? 1 : -1,
    };
    /* docs/17 §6: the auto-unwrap box sits on the tabletop (no float), so the
     * empty body falls straight from the table pose. */
    box.root.position.y = tableTop();
    return true;
  }

  function updateEmptyBoxFadeSlot(slot, dt) {
    const fade = emptyBoxFade[slot];
    if (!fade || !fade.active) return;
    const box = tableBoxes[slot];
    if (!box) return;
    fade.age += dt;
    const total = Math.max(0.05, fade.duration);
    const k = clamp(fade.age / total, 0, 1);
    const fallK = EASE.outCubic(clamp(fade.age / 0.22, 0, 1));
    box.bodyPivot.rotation.x = lerp(fade.fallFrom, fade.fallTo, fallK);
    box.bodyPivot.rotation.z = fade.side * 0.08 * fallK;
    box.material.opacity = 1 - k;
    box.linerMaterial.opacity = 1 - k;
    if (k >= 1) {
      fade.active = false;
      fade.removed = true;
      box.mode = "hidden";
      box.body.visible = false;
      box.liner.visible = false;
      box.material.opacity = 1;
      box.material.transparent = false;
      box.material.depthWrite = true;
      box.linerMaterial.opacity = 1;
      box.linerMaterial.transparent = false;
      box.linerMaterial.depthWrite = true;
    }
  }

  function buildTableBoxes() {
    tableBoxes = [];
    const trayGeometry = buildOpenTrayGeometry();
    const linerGeometry = buildLinerGeometry();
    for (let slot = 0; slot < 5; slot += 1) {
      const material = clonedMaterial("chocolateBox", { transparent: true, opacity: 1, depthWrite: true, vertexColors: true });
      nameMaterial(material, "chocolateBox");
      const linerMaterial = clonedMaterial("boxLiner", { transparent: true, opacity: 1, depthWrite: true, vertexColors: true });

      const root = new THREE.Group();
      root.name = "tableBox" + slot;
      tableBoxHingeWorld(slot, root.position);
      scene.add(root);

      /* Body pivot at the front-bottom edge. In local space the box occupies
       * z 0..BOX.d (behind the pivot) and y 0..BOX.h, so negative X rotation
       * tips it toward the player/stack about that bottom edge. */
      const bodyPivot = new THREE.Group();
      bodyPivot.name = "tableBoxBodyPivot" + slot;
      root.add(bodyPivot);

      const body = new THREE.Mesh(trayGeometry, material);
      body.name = "tableBoxBody" + slot;
      body.userData.type = "table-box";
      body.userData.slot = slot;
      body.userData.openTop = true;
      body.raycast = () => {};
      body.position.set(0, BOX.h / 2, BOX.d / 2);
      body.visible = false;
      bodyPivot.add(body);

      const liner = new THREE.Mesh(linerGeometry, linerMaterial);
      liner.name = "tableBoxLiner" + slot;
      liner.raycast = () => {};
      liner.position.set(0, 0.02, BOX.d / 2);
      liner.visible = false;
      bodyPivot.add(liner);

      const lidPivot = new THREE.Group();
      lidPivot.name = "tableBoxLidPivot" + slot;
      lidPivot.position.set(0, BOX.h, BOX.d);
      bodyPivot.add(lidPivot);

      const lid = new THREE.Mesh(geoBox(BOX.w, BOX_LID_H, BOX.d), material);
      lid.name = "tableBoxLid" + slot;
      lid.userData.type = "table-box";
      lid.userData.slot = slot;
      lid.raycast = () => {};
      lid.position.set(0, BOX_LID_H / 2, -BOX.d / 2);
      lid.visible = false;
      lidPivot.add(lid);

      const chocoMesh = new THREE.InstancedMesh(geoBox(WRAP.w, WRAP.h, WRAP.d), materialOf("wrappedChocolate"), CHOCO_PER_BOX);
      chocoMesh.name = "tableBoxChocolates" + slot;
      chocoMesh.frustumCulled = false;
      chocoMesh.raycast = () => {};
      chocoMesh.visible = false;
      for (let i = 0; i < CHOCO_PER_BOX; i += 1) hideInstancedSlot(chocoMesh, i);
      chocoMesh.count = 0;
      chocoMesh.instanceMatrix.needsUpdate = true;
      bodyPivot.add(chocoMesh);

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

      tableBoxes.push({
        slot, root, bodyPivot, body, liner, lidPivot, lid, chocoMesh, proxy,
        material, linerMaterial, mode: "hidden", contentCount: 0,
      });
    }
  }

  /* Which table slot is the automation stage-2 unwrap flying? Read-only peek
   * into GW.core.automation (auto-rules owns it); tolerant when absent. */
  function autoUnwrapSlot() {
    const core = GW.core;
    if (!core || !core.automation || typeof core.automation.status !== "function" || !stateRef) return -1;
    try {
      const status = core.automation.status(stateRef);
      const job = status && status.job;
      if (!job) return -1;
      const stage = Number(job.stage);
      if (stage !== 2) return -1;
      const slot = Number(job.slot);
      return Number.isInteger(slot) && slot >= 0 && slot < 5 ? slot : -1;
    } catch (error) {
      return -1;
    }
  }

  function updateAutoUnwrapBox(slot, entry) {
    const box = tableBoxes[slot];
    if (!box || !entry) return;
    box.mode = "auto";
    /* docs/17 §6: auto-unwrap box SITS ON THE TABLE (no floating +0.13), lid
     * open, contents visibly reduce one piece per automation tick. */
    tableBoxHingeWorld(slot, box.root.position);
    box.root.position.y = tableTop() + Math.sin(elapsed * 2.0 + slot) * 0.0015;
    box.bodyPivot.rotation.set(-0.1, 0, 0.015);
    box.lidPivot.rotation.set(1.16, 0, 0);
    box.body.visible = true;
    box.lid.visible = true;
    box.liner.visible = true;
    box.material.opacity = 1;
    box.material.transparent = false;
    box.material.depthWrite = true;
    box.linerMaterial.opacity = 1;
    box.linerMaterial.transparent = false;
    box.linerMaterial.depthWrite = true;
    setBoxType(slot, "table-box");
    setBoxContents(slot, entry.chocolates);
    autoPrevContents[slot] = entry.chocolates;
  }

  function syncTableBoxes(dt) {
    const autoSlot = autoUnwrapSlot();
    for (let slot = 0; slot < 5; slot += 1) {
      const box = tableBoxes[slot];
      if (!box) continue;
      const entry = tableData[slot];
      const wasFilled = !!box.wasFilled;
      box.wasFilled = !!entry;

      const proxyValid = !!entry && !placingSlots[slot] && !takingSlots[slot] && !pouring[slot];
      if (proxyValid) {
        closedBoxProxyPose(slot, box.proxy.position);
        box.proxy.scale.set(1, 1, 1);
      } else {
        box.proxy.position.set(0, -80, 0);
        box.proxy.scale.set(0.001, 0.001, 0.001);
      }

      if (takingSlots[slot]) continue;
      if (pouring[slot]) {
        updateEmptyBoxFadeSlot(slot, dt);
        continue;
      }
      if (entry && !placingSlots[slot]) {
        if (autoSlot === slot) updateAutoUnwrapBox(slot, entry);
        else if (box.mode !== "closed") setClosedBox(slot);
      } else if (placingSlots[slot]) {
        /* the placement tween owns the pose; keep the proxy off */
      } else if (wasFilled) {
        /* Table box removed by pour / auto-unwrap: start the 0.5 s fade now,
         * never wait for the fixed stack to empty (docs/16 §1 aesthetic 4). */
        startEmptyBoxFade(slot, "idle");
      }
      updateEmptyBoxFadeSlot(slot, dt);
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
    /* Split wrapped/bare stacks so a BARE stack can never render wrapper
     * geometry/tint (docs/16 §1 bug a); each mesh keeps the 780-instance cap. */
    stackWrappedMesh = new THREE.InstancedMesh(geoBox(WRAP.w, WRAP.h, WRAP.d), materialOf("wrappedChocolate"), STACK_VISUAL_CAP);
    stackWrappedMesh.name = "stackWrappedMesh";
    stackWrappedMesh.userData.type = "table-stack";
    stackWrappedMesh.frustumCulled = false;
    stackWrappedMesh.raycast = () => {}; // one padded proxy per stack is the pick target
    stackWrappedMesh.visible = false;
    for (let i = 0; i < STACK_VISUAL_CAP; i += 1) hideInstancedSlot(stackWrappedMesh, i);
    scene.add(stackWrappedMesh);

    stackBareMesh = new THREE.InstancedMesh(geoBox(CHOCO.w, CHOCO.h, CHOCO.d), materialOf("chocolate"), STACK_VISUAL_CAP);
    stackBareMesh.name = "stackBareMesh";
    stackBareMesh.userData.type = "table-stack";
    stackBareMesh.frustumCulled = false;
    stackBareMesh.raycast = () => {};
    stackBareMesh.visible = false;
    for (let i = 0; i < STACK_VISUAL_CAP; i += 1) hideInstancedSlot(stackBareMesh, i);
    scene.add(stackBareMesh);
    stackedMesh = stackWrappedMesh;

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
    stackWrappedShown = [];
    stackBareShown = [];
    stackDirty = true;
  }

  const WRAPPED_COLOR = new THREE.Color(1, 1, 1);
  const BARE_COLOR = new THREE.Color(0.62, 0.38, 0.24);
  const stackColor = new THREE.Color();

  function hideStackList(mesh, list) {
    if (!mesh) return;
    for (let i = 0; i < list.length; i += 1) hideInstancedSlot(mesh, list[i]);
    if (list.length) mesh.instanceMatrix.needsUpdate = true;
    list.length = 0;
  }

  function syncStackInstances() {
    if (!stackWrappedMesh || !stackBareMesh) return;
    hideStackList(stackWrappedMesh, stackWrappedShown);
    hideStackList(stackBareMesh, stackBareShown);
    let shown = 0;
    for (let stackId = 0; stackId < stacks.length; stackId += 1) {
      const stack = stacks[stackId];
      if (stack.slot >= 0 && pouring[stack.slot]) continue;
      const mesh = stack.wrapped ? stackWrappedMesh : stackBareMesh;
      const list = stack.wrapped ? stackWrappedShown : stackBareShown;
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
        mesh.setMatrixAt(instance, dummy.matrix);
        list.push(instance);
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
    stackWrappedMesh.instanceMatrix.needsUpdate = true;
    stackBareMesh.instanceMatrix.needsUpdate = true;
    stackWrappedMesh.visible = stackWrappedShown.length > 0;
    stackBareMesh.visible = stackBareShown.length > 0;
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
    return {
      stackWrappedMesh,
      stackBareMesh,
      stackedMesh: stackWrappedMesh,
      stackProxies: stackProxies.slice(),
    };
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

  function trayMeshLocalPosition(index, out) {
    trayLocalPosition(index, out);
    /* trayMesh lives under the tipping pivot whose local origin is the +x
       bottom edge of the tray, so the visual centre sits at -TRAY.w/2. */
    out.x -= TRAY.w / 2;
    return out;
  }

  function buildTray() {
    trayGroup = new THREE.Group();
    trayGroup.name = "tray";
    trayGroup.position.set(trayData.x, tableTop(), trayData.z);
    trayGroup.userData.type = "tray";
    trayGroup.userData.draggable = true;

    /* Tipping pivot at the +x bottom edge: the tray tips toward the short belt /
       window. trayGroup itself stays at the tray centre so drag.js can keep
       moving it directly. */
    trayPivot = new THREE.Group();
    trayPivot.name = "trayTipPivot";
    trayPivot.position.set(TRAY.w / 2, 0, 0);
    trayGroup.add(trayPivot);

    trayBase = new THREE.Mesh(geoBox(TRAY.w, 0.035, TRAY.d), materialOf("steel"));
    trayBase.position.set(-TRAY.w / 2, 0.0175, 0);
    trayBase.userData.type = "tray";
    trayPivot.add(trayBase);

    const liner = new THREE.Mesh(geoBox(TRAY.w - 0.06, 0.008, TRAY.d - 0.06), materialOf("interior"));
    liner.position.set(-TRAY.w / 2, 0.039, 0);
    liner.userData.type = "tray";
    trayPivot.add(liner);

    const rim = new THREE.InstancedMesh(geoBox(1, 1, 1), materialOf("steel"), 4);
    const rimSpecs = [
      { x: 0, z: TRAY.d / 2 - 0.01, sx: TRAY.w, sz: 0.02 },
      { x: 0, z: -TRAY.d / 2 + 0.01, sx: TRAY.w, sz: 0.02 },
      { x: TRAY.w / 2 - 0.01, z: 0, sx: 0.02, sz: TRAY.d },
      { x: -TRAY.w / 2 + 0.01, z: 0, sx: 0.02, sz: TRAY.d },
    ];
    for (let i = 0; i < rimSpecs.length; i += 1) {
      const spec = rimSpecs[i];
      dummy.position.set(spec.x - TRAY.w / 2, 0.0575, spec.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(spec.sx, 0.035, spec.sz);
      dummy.updateMatrix();
      rim.setMatrixAt(i, dummy.matrix);
    }
    rim.instanceMatrix.needsUpdate = true;
    rim.raycast = () => {};
    rim.userData.type = "tray";
    trayPivot.add(rim);

    /* The pick proxy never tips with the tray: it stays a stable padded target
       at the tray centre so a mid-pour tray is still raycastable. */
    trayProxy = new THREE.Mesh(geoBox(TRAY.w + 0.02, 0.12, TRAY.d + 0.02), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    trayProxy.name = "trayPickProxy";
    trayProxy.userData.type = "tray";
    trayProxy.visible = false;
    trayProxy.position.set(0, 0.06 + 0.06, 0);
    trayGroup.add(trayProxy);

    trayMesh = new THREE.InstancedMesh(geoBox(CHOCO.w, CHOCO.h, CHOCO.d), materialOf("chocolate"), TRAY_CAP);
    trayMesh.name = "trayChocolates";
    trayMesh.frustumCulled = false;
    trayMesh.raycast = () => {};
    for (let i = 0; i < TRAY_CAP; i += 1) hideInstancedSlot(trayMesh, i);
    trayMesh.instanceMatrix.needsUpdate = true;
    trayPivot.add(trayMesh);

    trayGroup.visible = false;
    scene.add(trayGroup);
  }

  const TRAY_IDENTITY_Q = new THREE.Quaternion();

  function syncTray(dt) {
    if (!trayGroup || !trayMesh) return;
    const frame = isNum(dt) && dt > 0 ? Math.min(dt, 0.1) : 1 / 60;
    trayGroup.visible = !!trayData.unlocked;
    if (!trayData.unlocked) {
      trayProxy.position.set(0, -80, 0);
      trayMesh.visible = false;
      trayInstances = 0;
      return;
    }
    const pouring = trayPourState.active;
    if (!trayDragging && !pouring) {
      /* smooth settle back to the data table position + upright transform
       * (docs/17 §4: the tray must never snap while being carried/restored) */
      const k = Math.min(1, frame * 9);
      trayGroup.position.x += (trayData.x - trayGroup.position.x) * k;
      trayGroup.position.z += (trayData.z - trayGroup.position.z) * k;
      trayGroup.position.y += (tableTop() - trayGroup.position.y) * Math.min(1, frame * 7);
      if (trayGroup.quaternion && typeof trayGroup.quaternion.slerp === "function") {
        trayGroup.quaternion.slerp(TRAY_IDENTITY_Q, Math.min(1, frame * 8));
      } else if (trayGroup.quaternion && typeof trayGroup.quaternion.set === "function") {
        trayGroup.quaternion.set(0, 0, 0, 1);
      }
      if (trayPivot) trayPivot.rotation.z += (0 - trayPivot.rotation.z) * Math.min(1, frame * 10);
      if (trayGroup.scale) trayGroup.scale.set(1, 1, 1);
    }
    if (!pouring && trayPivot && trayDragging) {
      /* carried in hand: the pivot returns upright so the tray reads as a tray */
      trayPivot.rotation.z += (0 - trayPivot.rotation.z) * Math.min(1, frame * 8);
    }
    const pulse = 1 + traySpawnPulse * 0.12;
    if (!trayDragging && !pouring) trayGroup.scale.set(pulse, pulse, pulse);
    let target = clamp(trayData.count, 0, TRAY_CAP);
    if (pouring) target = Math.max(0, trayPourState.count - trayPourState.spawned);
    let shown = 0;
    for (let i = 0; i < TRAY_CAP; i += 1) {
      if (i >= target || trayHoles[i]) {
        hideInstancedSlot(trayMesh, i);
        continue;
      }
      trayMeshLocalPosition(i, tmpVec);
      dummy.position.copy(tmpVec);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      trayMesh.setMatrixAt(i, dummy.matrix);
      shown += 1;
    }
    trayMesh.instanceMatrix.needsUpdate = true;
    trayMesh.visible = shown > 0;
    trayProxy.position.set(0, 0.12, 0);
    trayProxy.scale.set(1, 1, 1);
    trayInstances = shown;
  }

  let trayInstances = 0;

  /* ------------------------------------------------------------------ *
   * East window target (docs/17 §3): the direct pick target is the iron
   * window / its animated door leaf. There is NO belt any more.
   * ------------------------------------------------------------------ */

  function getWindowOpening() {
    return Object.assign({}, WINDOW.opening);
  }

  function getWindowZone() {
    return {
      minX: WINDOW.opening.minX,
      maxX: WINDOW.opening.maxX,
      minZ: WINDOW.opening.minZ,
      maxZ: WINDOW.opening.maxZ,
      minY: WINDOW.opening.minY,
      maxY: WINDOW.opening.maxY,
      x: WINDOW.x,
      y: WINDOW.y,
      z: WINDOW.z,
      width: WINDOW.width,
      height: WINDOW.height,
      mouth: { x: WINDOW_MOUTH.x, y: WINDOW_MOUTH.y, z: WINDOW_MOUTH.z },
      stage: { x: WINDOW_STAGE.x, y: WINDOW_STAGE.y, z: WINDOW_STAGE.z },
      belt: null,
      beltRemoved: true,
    };
  }

  /* legacy belt method names are WINDOW aliases (docs/17 §3; no belt exists):
   * zone = the window opening rect, belt position = the window opening proxy
   * centre (mid-depth of the iron window), pour = the window mouth. */
  function getConveyorZone() {
    return getWindowZone();
  }

  function getConveyorBeltPosition() {
    const proxy = sceneWindowPickProxy();
    if (proxy && proxy.position && isNum(proxy.position.x)) {
      return { x: proxy.position.x, y: proxy.position.y, z: proxy.position.z };
    }
    return { x: WINDOW.x - 0.15, y: WINDOW.y, z: WINDOW.z };
  }

  function getConveyorPourPosition() {
    return { x: WINDOW_MOUTH.x, y: WINDOW_MOUTH.y, z: WINDOW_MOUTH.z };
  }

  function getConveyorDockPosition() {
    return getConveyorPourPosition();
  }

  function isTrayDocked() {
    return false; // no belt/dock any more: the window is a pour target only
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

  function tableRect() {
    const world = GW.world || {};
    if (world.tableRect) return world.tableRect;
    if (world.zones && world.zones.table) return world.zones.table;
    const table = LAYOUT.table || {};
    if (TUNING_V074 && table.center && isNum(table.center.x) && isNum(table.length) && isNum(table.width)) {
      return {
        minX: table.center.x - table.length / 2,
        maxX: table.center.x + table.length / 2,
        minZ: table.center.z - table.width / 2,
        maxZ: table.center.z + table.width / 2,
      };
    }
    return FROZEN_TABLE_RECT;
  }

  function setTrayPositionVisual(x, z) {
    if (!built) return false;
    refreshFromState();
    if (!trayData.unlocked) return false;
    if (!isNum(x) || !isNum(z)) return false;
    /* docs/17 §4: setTrayPositionVisual is TABLE-ONLY; the tray SMOOTH-SETTLES
     * from wherever the hand carry left it (no teleport) toward the data home. */
    const rect = tableRect();
    const inset = 0.01;
    if (x < rect.minX + inset || x > rect.maxX - inset || z < rect.minZ + inset || z > rect.maxZ - inset) return false;
    if (trayPourState.active) return false;
    trayData.x = x;
    trayData.z = z;
    trayDragging = false;
    syncTray();
    return true;
  }

  /* ------------------------------------------------------------------ *
   * tray pour (docs/17 §4): starts from the CURRENT tray world transform
   * (it may be carried in hand), arcs to the east window, tips, emits pieces
   * from the actual tray edge, flies them into the hatch, then returns the
   * tray to its DATA table position. No belt point anywhere.
   * ------------------------------------------------------------------ */

  const TRAY_TIP = -1.15;

  function getTrayEdgeWorldPosition(index, out) {
    const local = trayMeshLocalPosition(index % TRAY_CAP, new THREE.Vector3());
    /* launch from the +x rim of the tipping tray, above the base plate */
    local.set(-0.03, TRAY_LAUNCH_RIM.y, local.z);
    if (trayGroup && trayPivot) {
      try {
        trayGroup.updateWorldMatrix(true, true);
        if (typeof trayPivot.updateMatrixWorld === "function") trayPivot.updateMatrixWorld(true);
        if (trayPivot.matrixWorld && typeof local.applyMatrix4 === "function") {
          return out.copy(local.applyMatrix4(trayPivot.matrixWorld));
        }
      } catch (error) {
        /* fall back to the plain transform below */
      }
      out.set(trayGroup.position.x + local.x, trayGroup.position.y + local.y, trayGroup.position.z + local.z);
      return out;
    }
    out.set(trayData.x + local.x, tableTop() + local.y, trayData.z + local.z);
    return out;
  }

  function getTrayPourState() {
    const state = trayPourState;
    return {
      active: !!state.active,
      phase: state.phase,
      elapsedMs: Math.round(state.age * 1000),
      count: state.count,
      spawned: state.spawned,
      poured: state.spawned,
      landed: state.landed,
      from: state.from ? { x: state.from.x, y: state.from.y, z: state.from.z } : null,
      position: trayGroup
        ? { x: trayGroup.position.x, y: trayGroup.position.y, z: trayGroup.position.z }
        : { x: trayData.x, y: tableTop(), z: trayData.z },
      tip: trayPivot ? trayPivot.rotation.z : 0,
      window: {
        id: WINDOW.id,
        mouth: { x: WINDOW_MOUTH.x, y: WINDOW_MOUTH.y, z: WINDOW_MOUTH.z },
        stage: { x: WINDOW_STAGE.x, y: WINDOW_STAGE.y, z: WINDOW_STAGE.z },
        opening: getWindowOpening(),
      },
      belt: null,
      beltRemoved: true,
      dataPosition: { x: trayData.x, z: trayData.z },
      tray: { x: trayData.x, z: trayData.z, count: trayData.count },
    };
  }

  function isTrayPouring() {
    return !!trayPourState.active;
  }

  function clearTrayPourHoles() {
    for (const key of Object.keys(trayHoles)) delete trayHoles[key];
  }

  function finishTrayPour() {
    const state = trayPourState;
    state.active = false;
    state.phase = "idle";
    clearTrayPourHoles();
    if (trayPivot) trayPivot.rotation.z = 0;
    if (trayGroup) {
      trayGroup.position.x = trayData.x;
      trayGroup.position.z = trayData.z;
      trayGroup.position.y = tableTop();
      if (trayGroup.quaternion && typeof trayGroup.quaternion.set === "function") trayGroup.quaternion.set(0, 0, 0, 1);
      if (trayGroup.scale) trayGroup.scale.set(1, 1, 1);
    }
    const onDone = state.onDone;
    state.onDone = null;
    syncTray();
    if (typeof onDone === "function") {
      try { onDone(); } catch (error) { /* one bad callback must not stop the loop */ }
    }
  }

  function pourTrayToWindow(options) {
    if (!built) return false;
    refreshFromState();
    if (!trayData.unlocked || !trayGroup || !trayPivot) return false;
    if (trayPourState.active) return false;
    const opts = options && typeof options === "object" ? options : {};
    /* The tray data may already read 0 because core.exportTray ran first; the
     * caller passes the exported count. Never pour an empty tray. */
    const dataCount = clamp(trayData.count, 0, TRAY_CAP);
    const count = clamp(toInt(opts.count, dataCount), 0, TRAY_CAP);
    if (count <= 0) {
      /* empty no-op: the smooth settle in syncTray returns the visual home */
      trayDragging = false;
      clearTrayPourHoles();
      syncTray();
      return false;
    }
    const start = {
      x: trayGroup.position.x,
      y: trayGroup.position.y,
      z: trayGroup.position.z,
      quaternion: trayGroup.quaternion
        ? { x: trayGroup.quaternion.x, y: trayGroup.quaternion.y, z: trayGroup.quaternion.z, w: trayGroup.quaternion.w }
        : { x: 0, y: 0, z: 0, w: 1 },
      scale: trayGroup.scale ? { x: trayGroup.scale.x, y: trayGroup.scale.y, z: trayGroup.scale.z } : { x: 1, y: 1, z: 1 },
    };
    trayPourState = {
      active: true,
      phase: "move",
      age: 0,
      count,
      spawned: 0,
      poured: 0,
      landed: 0,
      from: start,
      startPos: { x: start.x, y: start.y, z: start.z },
      startQuaternion: start.quaternion,
      onDone: typeof opts.onDone === "function" ? opts.onDone : null,
      spawnTimer: 0,
      tip: 0,
    };
    trayDragging = false;
    clearTrayPourHoles();
    startWindowTransfer(count, "trayPour");
    syncTray();
    return true;
  }

  function updateTrayPour(dt) {
    const state = trayPourState;
    if (!state.active) return;
    state.age += dt;
    if (!trayGroup || !trayPivot) {
      finishTrayPour();
      return;
    }
    const moveS = TRAY_POUR_MOVE_MS / 1000;
    const tipS = TRAY_POUR_TIP_MS / 1000;
    const returnS = TRAY_POUR_RETURN_MS / 1000;
    const stage = WINDOW_STAGE;
    const home = { x: trayData.x, y: tableTop(), z: trayData.z };
    const slerpQuat = (targetQ, k) => {
      const quat = trayGroup.quaternion;
      if (!quat) return;
      if (typeof quat.slerp === "function" && targetQ && typeof targetQ.clone === "function") {
        quat.slerp(targetQ, clamp(k, 0, 1));
        return;
      }
      quat.x += ((targetQ ? targetQ.x : 0) - quat.x) * clamp(k, 0, 1);
      quat.y += ((targetQ ? targetQ.y : 0) - quat.y) * clamp(k, 0, 1);
      quat.z += ((targetQ ? targetQ.z : 0) - quat.z) * clamp(k, 0, 1);
      quat.w += ((targetQ ? targetQ.w : 1) - quat.w) * clamp(k, 0, 1);
    };
    if (state.phase === "move") {
      const k = clamp(state.age / moveS, 0, 1);
      const eased = EASE.inOutQuad(k);
      trayGroup.position.x = lerp(state.startPos.x, stage.x, eased);
      trayGroup.position.z = lerp(state.startPos.z, stage.z, eased);
      trayGroup.position.y = lerp(state.startPos.y, stage.y, eased) + Math.sin(Math.PI * k) * 0.2;
      if (k < 0.75) slerpQuat(TRAY_IDENTITY_Q, dt * 8);
      if (trayGroup.scale) trayGroup.scale.set(1, 1, 1);
      if (k >= 1) {
        if (trayGroup.quaternion && typeof trayGroup.quaternion.set === "function") trayGroup.quaternion.set(0, 0, 0, 1);
        state.phase = "tip";
        state.age = 0;
      }
    } else if (state.phase === "tip") {
      const k = clamp(state.age / tipS, 0, 1);
      const eased = EASE.inOutQuad(k);
      state.tip = TRAY_TIP * eased;
      trayPivot.rotation.z = state.tip;
      trayGroup.position.x = stage.x;
      trayGroup.position.y = stage.y;
      trayGroup.position.z = stage.z;
      /* emit pieces from the real tray rim across the tip */
      const desired = Math.min(state.count, Math.floor(k * state.count + 0.001));
      while (state.spawned < desired) {
        if (!spawnWindowFlyFromTray(state.spawned, state.count)) break;
        trayHoles[state.spawned] = true;
        state.spawned += 1;
      }
      if (k >= 1) {
        state.phase = "wait";
        state.age = 0;
      }
    } else if (state.phase === "wait") {
      trayPivot.rotation.z = state.tip;
      trayGroup.position.x = stage.x;
      trayGroup.position.y = stage.y;
      trayGroup.position.z = stage.z;
      while (state.spawned < state.count) {
        if (!spawnWindowFlyFromTray(state.spawned, state.count)) break;
        trayHoles[state.spawned] = true;
        state.spawned += 1;
      }
      const drained = state.landed >= state.count;
      const timeout = state.age > Math.max(1.0, state.count * 0.06 + 0.5);
      if (drained || (state.spawned >= state.count && timeout)) {
        state.phase = "return";
        state.age = 0;
      }
    } else if (state.phase === "return") {
      const k = clamp(state.age / returnS, 0, 1);
      const eased = EASE.inOutQuad(k);
      trayPivot.rotation.z = state.tip * (1 - eased);
      trayGroup.position.x = lerp(stage.x, home.x, eased);
      trayGroup.position.z = lerp(stage.z, home.z, eased);
      trayGroup.position.y = lerp(stage.y, home.y, eased) + Math.sin(Math.PI * k) * 0.12;
      slerpQuat(TRAY_IDENTITY_Q, dt * 8);
      if (k >= 1) {
        finishTrayPour();
      }
    }
    syncTray();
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

    /* docs/16 §1 bug a: wrapped and bare chocolates need SEPARATE meshes with
     * their own geometry + material. The old single WRAP mesh tinted brown for
     * bare pieces is gone. */
    heldChocoGroup = new THREE.Group();
    heldChocoGroup.name = "heldChocolate";
    heldChocoGroup.visible = false;

    heldChocoWrappedMesh = new THREE.InstancedMesh(geoBox(WRAP.w, WRAP.h, WRAP.d), materialOf("wrappedChocolate"), HAND_CHOCO_CAP);
    heldChocoWrappedMesh.name = "heldChocolateWrappedMesh";
    heldChocoWrappedMesh.frustumCulled = false;
    heldChocoWrappedMesh.raycast = () => {};
    heldChocoWrappedMesh.visible = false;
    for (let i = 0; i < HAND_CHOCO_CAP; i += 1) hideInstancedSlot(heldChocoWrappedMesh, i);
    heldChocoWrappedMesh.instanceMatrix.needsUpdate = true;
    heldChocoGroup.add(heldChocoWrappedMesh);

    heldChocoBareMesh = new THREE.InstancedMesh(geoBox(CHOCO.w, CHOCO.h, CHOCO.d), materialOf("chocolate"), HAND_CHOCO_CAP);
    heldChocoBareMesh.name = "heldChocolateBareMesh";
    heldChocoBareMesh.frustumCulled = false;
    heldChocoBareMesh.raycast = () => {};
    heldChocoBareMesh.visible = false;
    for (let i = 0; i < HAND_CHOCO_CAP; i += 1) hideInstancedSlot(heldChocoBareMesh, i);
    heldChocoBareMesh.instanceMatrix.needsUpdate = true;
    heldChocoGroup.add(heldChocoBareMesh);

    scene.add(heldChocoGroup);
  }

  function writeHandChocolates(mesh, count, bare) {
    if (!mesh) return;
    const dims = bare ? CHOCO : WRAP;
    for (let i = 0; i < HAND_CHOCO_CAP; i += 1) {
      if (i >= count) {
        hideInstancedSlot(mesh, i);
        continue;
      }
      const col = i % 2;
      const layer = Math.floor(i / 2);
      dummy.position.set((col - 0.5) * (dims.w + 0.012), layer * (dims.h + 0.002) - 0.02, layer * 0.004);
      dummy.rotation.set(0, col === 0 ? 0.04 : -0.05, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.count = count;
    mesh.visible = count > 0;
    mesh.instanceMatrix.needsUpdate = true;
  }

  function updateHand(dt) {
    if (!heldBoxGroup || !heldChocoGroup) return;
    const camera = GW.world.camera;
    handScale += (1 - handScale) * Math.min(1, dt * 12);
    if (!camera) {
      heldBoxGroup.visible = false;
      heldChocoGroup.visible = false;
      handVisibleMesh = "none";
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
    const visibleMesh = chocoCount <= 0 ? "none" : hand.wrapped ? "wrapped" : "bare";
    heldChocoMesh = visibleMesh === "bare" ? heldChocoBareMesh : heldChocoWrappedMesh;
    const activeMesh = visibleMesh === "bare" ? heldChocoBareMesh : visibleMesh === "wrapped" ? heldChocoWrappedMesh : null;
    if (activeMesh) {
      tmpVec.set(0.17, -0.27 + bob, -0.5);
      heldChocoGroup.position.copy(camera.position).add(tmpVec.applyQuaternion(camera.quaternion));
      heldChocoGroup.quaternion.copy(camera.quaternion);
      heldChocoGroup.scale.setScalar(handScale);
      writeHandChocolates(heldChocoWrappedMesh, visibleMesh === "wrapped" ? chocoCount : 0, false);
      writeHandChocolates(heldChocoBareMesh, visibleMesh === "bare" ? chocoCount : 0, true);
    } else {
      writeHandChocolates(heldChocoWrappedMesh, 0, false);
      writeHandChocolates(heldChocoBareMesh, 0, true);
    }
    heldChocoGroup.visible = chocoCount > 0;
    handPrevVisibleMesh = handVisibleMesh;
    handVisibleMesh = visibleMesh;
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
      visibleMesh: handVisibleMesh,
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

    /* shared window-transfer pool (manual bare send / tray pour / automation,
     * <=12 pieces in flight; the rest are staggered by the scheduler) */
    windowFlyMesh = new THREE.InstancedMesh(geoBox(CHOCO.w, CHOCO.h, CHOCO.d), materialOf("chocolate"), WINDOW_FLY_CAP);
    windowFlyMesh.name = "windowFlyingChocolates";
    windowFlyMesh.frustumCulled = false;
    windowFlyMesh.raycast = () => {};
    windowFlyMesh.visible = false;
    for (let i = 0; i < WINDOW_FLY_CAP; i += 1) hideInstancedSlot(windowFlyMesh, i);
    windowFlyMesh.instanceMatrix.needsUpdate = true;
    scene.add(windowFlyMesh);
    windowFlyStates.length = 0;
    for (let i = 0; i < WINDOW_FLY_CAP; i += 1) {
      windowFlyStates.push({ active: false, age: 0, life: 0.4, source: "tray", index: 0 });
    }
  }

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
   * build: east IRON WINDOW (docs/17 §3). The short belt is DELETED: no belt
   * body, slats, guardrails, legs or belt proxy are built anywhere. The rig
   * keeps only the animated steel door leaf and the padded window pick target
   * (type "conveyor" is the internal tolerant target name; kind = "window").
   * ------------------------------------------------------------------ */

  function buildConveyor() {
    conveyorGroup = new THREE.Group();
    conveyorGroup.name = "conveyor";
    conveyorGroup.userData.type = "conveyor";
    conveyorGroup.userData.kind = "window";
    conveyorGroup.userData.id = WINDOW.id;

    /* animated steel door leaf, sliding up inside the scene's wall opening */
    conveyorHatch = new THREE.Mesh(geoBox(0.06, CONV_HATCH.height, CONV_HATCH.width), materialOf("steelDark"));
    conveyorHatch.name = "eastWindowDoor";
    conveyorHatch.position.set(CONV_HATCH.x - 0.04, CONV_HATCH.y, CONV_HATCH.z);
    conveyorHatch.userData.type = "conveyor";
    conveyorHatch.userData.kind = "window";
    conveyorHatch.userData.id = WINDOW.id;
    conveyorHatch.userData.part = "door";
    conveyorGroup.add(conveyorHatch);

    /* warm steel sill lip under the opening (part of the window frame read,
       scene owns the wall frame/housing/mask) */
    const sill = new THREE.Mesh(geoBox(0.22, 0.045, CONV_HATCH.width + 0.04), materialOf("steel"));
    sill.name = "eastWindowSill";
    sill.position.set(CONV_HATCH.x - 0.11, CONV_HATCH.y - CONV_HATCH.height / 2 - 0.02, CONV_HATCH.z);
    sill.userData.type = "conveyor";
    sill.userData.kind = "window";
    sill.userData.id = WINDOW.id;
    sill.userData.part = "sill";
    sill.raycast = () => {};
    conveyorGroup.add(sill);

    /* docs/17 §3 seam: scene.js owns the ONLY padded opening pick proxy
     * (eastWindowPickProxy via GW.world.getHatchInteractables()); the rig must
     * NOT add a second opening proxy. The rig contributes the animated door
     * leaf only. */
    conveyorHatchProxy = null;

    scene.add(conveyorGroup);
  }

  function conveyorHatchClosedY() {
    return CONV_HATCH.y;
  }

  /* ------------------------------------------------------------------ *
   * shared window-transfer flights (manual bare send, tray pour, auto export
   * visual); <=12 pieces in flight, staggered by the scheduler. Every piece
   * flies into the east window opening (no belt).
   * ------------------------------------------------------------------ */

  function windowFlyTarget(out) {
    out.set(WINDOW_MOUTH.x + 0.16, CONV_HATCH.y, CONV_HATCH.z);
    return out;
  }

  function trayPieceWorldPosition(index, out) {
    if (trayGroup) return getTrayEdgeWorldPosition(index, out);
    trayLocalPosition(index % TRAY_CAP, out);
    out.x += WINDOW_STAGE.x;
    out.y += WINDOW_STAGE.y;
    out.z += WINDOW_STAGE.z;
    return out;
  }

  function acquireWindowFly(source, index) {
    for (let i = 0; i < windowFlyStates.length; i += 1) {
      const item = windowFlyStates[i];
      if (item.active) continue;
      item.active = true;
      item.age = 0;
      item.life = WINDOW_FLY_MS / 1000;
      item.source = source || "tray";
      item.index = index || 0;
      if (windowFlyMesh) windowFlyMesh.visible = true;
      return i;
    }
    return -1;
  }

  function spawnWindowFlyFromTray(index, count) {
    const flyIndex = acquireWindowFly("tray", index);
    if (flyIndex < 0) return false;
    /* docs/17 §4: capture the ACTUAL tray rim position at launch (the tray may
       be tipped / carried); no piece starts inside the base plate or the wall */
    const item = windowFlyStates[flyIndex];
    const source = getTrayEdgeWorldPosition(index, new THREE.Vector3());
    item.start = { x: source.x, y: source.y, z: source.z };
    item.life = (WINDOW_FLY_MS + Math.min(140, (index || 0) * 10)) / 1000;
    return true;
  }

  function startWindowTransfer(count, source) {
    const n = clamp(toInt(count, 0), 0, 999);
    if (n <= 0) return false;
    conveyorState.running = true;
    conveyorState.phase = "open";
    conveyorState.age = 0;
    conveyorState.hatchT = 0;
    conveyorState.transferCount = n;
    conveyorState.transferSpawned = 0;
    conveyorState.transferDone = 0;
    conveyorState.transferSource = source || "tray";
    /* manual send: spawn from hand/tray in updateWindowTransfer */
    fxBurst("sparkle", new THREE.Vector3(WINDOW_MOUTH.x, WINDOW_MOUTH.y, WINDOW_MOUTH.z), 4, tableTop());
    return true;
  }

  function updateWindowTransfer(dt) {
    const state = conveyorState;
    if (!state.running) {
      updateWindowFlies(dt);
      return;
    }
    state.age += dt;
    const ageMs = state.age * 1000;
    if (state.phase === "open") {
      const k = clamp(ageMs / Math.max(1, TIMINGS.conveyorOpen), 0, 1);
      state.hatchT = EASE.outCubic(k);
      if (k >= 1) {
        state.phase = "run";
        state.age = 0;
      }
    } else if (state.phase === "run") {
      state.hatchT = 1;
      if (state.transferSource !== "trayPour") {
        const interval = 0.06;
        while (state.transferSpawned < state.transferCount && state.transferSpawned * interval <= state.age) {
          const index = state.transferSpawned;
          const sourcePos = new THREE.Vector3();
          if (state.transferSource === "hand") handChocoWorldPosition(index, sourcePos);
          else if (state.transferSource === "stack") {
            const stackId = state.transferStackId;
            stackWorldPosition(stackId, 0, sourcePos);
          } else trayPieceWorldPosition(index, sourcePos);
          const flyIndex = acquireWindowFly("manual", index);
          if (flyIndex < 0) break;
          const item = windowFlyStates[flyIndex];
          item.start = { x: sourcePos.x, y: sourcePos.y, z: sourcePos.z };
          state.transferSpawned += 1;
        }
      }
      if (ageMs >= TIMINGS.conveyorRun && state.transferDone >= state.transferCount) {
        state.phase = "close";
        state.age = 0;
      }
    } else if (state.phase === "close") {
      const k = clamp(ageMs / Math.max(1, TIMINGS.conveyorClose), 0, 1);
      state.hatchT = 1 - EASE.inOutQuad(k);
      if (k >= 1) {
        state.running = false;
        state.phase = "idle";
        state.hatchT = 0;
        state.age = 0;
        const onDone = state.onDone;
        state.onDone = null;
        if (typeof onDone === "function") {
          try { onDone(); } catch (error) { /* ignore */ }
        }
      }
    }
    if (conveyorHatch) conveyorHatch.position.y = conveyorHatchClosedY() + state.hatchT * (CONV_HATCH.height + 0.02);
    updateWindowFlies(dt);
  }

  function updateWindowFlies(dt) {
    if (!windowFlyMesh) return;
    let any = false;
    windowFlyTarget(tmpEnd);
    for (let i = 0; i < windowFlyStates.length; i += 1) {
      const item = windowFlyStates[i];
      if (!item.active) {
        hideInstancedSlot(windowFlyMesh, i);
        continue;
      }
      any = true;
      item.age += dt;
      const t = clamp(item.age / item.life, 0, 1);
      if (!item.start) {
        trayPieceWorldPosition(item.index, tmpStart);
        item.start = { x: tmpStart.x, y: tmpStart.y, z: tmpStart.z };
      }
      const start = item.start;
      if (t >= 1) {
        item.active = false;
        hideInstancedSlot(windowFlyMesh, i);
        conveyorState.transferDone = Math.min(conveyorState.transferCount, conveyorState.transferDone + 1);
        if (trayPourState.active) trayPourState.landed += 1;
        continue;
      }
      const k = EASE.inOutQuad(t);
      tmpVec.set(
        lerp(start.x, tmpEnd.x, k),
        lerp(start.y, tmpEnd.y, k) + Math.sin(Math.PI * t) * 0.28,
        lerp(start.z, tmpEnd.z, k)
      );
      dummy.position.copy(tmpVec);
      dummy.rotation.set(t * 5, t * 7, 0);
      const scale = t > 0.92 ? 0.001 : 1;
      dummy.scale.set(scale, scale, scale);
      dummy.updateMatrix();
      windowFlyMesh.setMatrixAt(i, dummy.matrix);
    }
    windowFlyMesh.instanceMatrix.needsUpdate = true;
    windowFlyMesh.visible = any;
  }

  function autoConveyorRun() {
    /* tolerant beat: flash the window hatch open/closed without a transfer */
    if (!built) return false;
    if (conveyorState.running) return false;
    conveyorState.running = true;
    conveyorState.phase = "open";
    conveyorState.age = 0;
    conveyorState.hatchT = 0;
    conveyorState.transferCount = 0;
    conveyorState.transferSpawned = 0;
    conveyorState.transferDone = 0;
    conveyorState.transferSource = "pulse";
    conveyorState.onDone = null;
    return true;
  }

  function updateConveyor(dt) {
    if (!conveyorGroup || !conveyorHatch) return;
    const state = conveyorState;
    if (state.running) {
      updateWindowTransfer(dt);
    } else {
      if (hatchLock) {
        state.hatchT = 1;
        conveyorHatch.position.y = conveyorHatchClosedY() + state.hatchT * (CONV_HATCH.height + 0.02);
      } else if (state.hatchT !== 0) {
        state.hatchT = 0;
        conveyorHatch.position.y = conveyorHatchClosedY();
      }
      updateWindowFlies(dt);
    }
  }

  function beginConveyorDeposit(options) {
    if (!built) return false;
    refreshFromState();
    const opts = options && typeof options === "object" ? options : {};
    if (conveyorState.running) return false;
    const count = clamp(toInt(opts.count, hand.chocolates || trayData.count), 0, TRAY_CAP);
    if (count <= 0) return false;
    const source = opts.source === "tray" ? "tray" : "hand";
    if (!startWindowTransfer(count, source)) return false;
    conveyorState.onDone = typeof opts.onDone === "function" ? opts.onDone : null;
    return true;
  }

  function getConveyorObject() {
    return conveyorGroup;
  }

  function sceneWindowTarget() {
    const world = GW.world || {};
    if (typeof world.getWindowTarget === "function") {
      try {
        const value = world.getWindowTarget();
        if (value && typeof value === "object") return value;
      } catch (error) { /* fall through */ }
    }
    return world.windowTarget && typeof world.windowTarget === "object" ? world.windowTarget : null;
  }

  function sceneWindowPickProxy() {
    const world = GW.world || {};
    const target = sceneWindowTarget();
    if (target && target.proxyMesh) return target.proxyMesh;
    const hatch = world.hatch;
    if (hatch && hatch.pickProxy) return hatch.pickProxy;
    return null;
  }

  function getWindowTarget() {
    const sceneTarget = sceneWindowTarget();
    return {
      type: "conveyor",
      kind: "window",
      id: WINDOW.id,
      x: WINDOW.x,
      y: WINDOW.y,
      z: WINDOW.z,
      width: WINDOW.width,
      height: WINDOW.height,
      opening: getWindowOpening(),
      mouth: { x: WINDOW_MOUTH.x, y: WINDOW_MOUTH.y, z: WINDOW_MOUTH.z },
      /* rig contribution = the animated steel door leaf only (the padded
       * opening pick proxy is scene-owned: eastWindowPickProxy) */
      door: conveyorHatch,
      doorOpen: conveyorState.hatchT > 0.5,
      doorFraction: conveyorState.hatchT,
      proxy: null,
      sceneProxy: sceneWindowPickProxy(),
      sceneProxyName: sceneWindowPickProxy() ? sceneWindowPickProxy().name : "eastWindowPickProxy",
      sceneTarget: sceneTarget,
      sceneOwned: true,
      belt: null,
      beltRemoved: true,
      animatedBy: "rig",
    };
  }

  function getHatchState() {
    const opening = (GW.world && GW.world.hatchOpening) || getWindowOpening();
    return {
      wall: "east",
      kind: "window",
      id: WINDOW.id,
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
      door: conveyorHatch,
      proxy: null,
      sceneProxy: sceneWindowPickProxy(),
      mouth: { x: WINDOW_MOUTH.x, y: WINDOW_MOUTH.y, z: WINDOW_MOUTH.z },
      belt: null,
      beltRemoved: true,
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
      /* tolerant name: the "conveyor" target is now the east iron window */
      targetType: "conveyor",
      kind: "window",
      id: WINDOW.id,
      belt: null,
      beltRemoved: true,
      windowTarget: getWindowTarget(),
      windowZone: getWindowZone(),
      pourPosition: getConveyorPourPosition(),
      mouth: { x: WINDOW_MOUTH.x, y: WINDOW_MOUTH.y, z: WINDOW_MOUTH.z },
      running: conveyorState.running,
      phase: conveyorState.phase,
      hatchOpen: conveyorState.hatchT > 0.5,
      hatchT: conveyorState.hatchT,
      hatch: getHatchState(),
      maskVisible: conveyorState.hatchT > 0.01,
      transferCount: conveyorState.transferCount,
      transferSpawned: conveyorState.transferSpawned,
      transferDone: conveyorState.transferDone,
      flying: windowFlyStates.reduce((sum, item) => sum + (item.active ? 1 : 0), 0),
      hasWindowFlyMesh: !!windowFlyMesh,
      itemCount: windowFlyStates.length,
      trayPour: getTrayPourState(),
    };
  }

  /* ------------------------------------------------------------------ *
   * build: golden wrapper + highlight + ghost
   * ------------------------------------------------------------------ */

  function goldenSafePosition() {
    /* docs/16 §2/§7 frozen golden safe spot (2.0,0.2, top+0.05) unless the
     * source container supplies its own position. */
    let spot = null;
    const core = GW.core;
    if (core && typeof core.goldenSpot === "function") {
      try {
        const value = core.goldenSpot();
        if (value && isNum(value.x) && isNum(value.z)) spot = value;
      } catch (error) { spot = null; }
    }
    if (!spot && LAYOUT.goldenSpot && isNum(LAYOUT.goldenSpot.x) && isNum(LAYOUT.goldenSpot.z)) {
      spot = LAYOUT.goldenSpot;
    }
    if (!spot) spot = { x: 2.0, z: 0.2 };
    const table = tableRect();
    const x = clamp(spot.x, table.minX + 0.1, table.maxX - 0.1);
    const z = clamp(spot.z, table.minZ + 0.1, table.maxZ - 0.1);
    return { x, y: tableTop() + 0.085, z };
  }

  function buildGolden() {
    /* docs/16 §7 model: a golden-WRAPPED CHOCOLATE BAR (body + twisted foil
     * ends + warm emissive + soft glow), not the stretched gold nugget, and
     * strictly no light beam. The bar spins inside the root; the root itself
     * only bobs, so the QA world box stays bar sized. */
    golden = new THREE.Group();
    golden.name = "goldenWrapper";
    golden.visible = false;
    golden.userData.type = "golden";
    golden.userData.id = "golden";
    golden.userData.index = 0;

    const barMaterial = clonedMaterial("goldWrapper", { emissive: 0x6b4a10, emissiveIntensity: 0.75 });
    const spin = new THREE.Group();
    spin.name = "goldenBarSpin";
    golden.add(spin);

    goldenModel = {
      spin,
      body: null,
      ends: [],
      glows: [],
      barMaterial,
    };

    /* chocolate-bar body, the frozen chocolate size + a thin wrapper skin */
    const body = new THREE.Mesh(geoBox(0.176, 0.03, 0.092), barMaterial);
    body.name = "goldenBarBody";
    body.userData.type = "golden";
    body.userData.id = "golden";
    spin.add(body);
    goldenModel.body = body;

    /* two twisted/pleated foil ends pinched at the bar tips */
    const endGeometry = geoCylinder(0.007, 0.018, 0.04, 8);
    const endMaterial = clonedMaterial("goldWrapper", { emissive: 0x5b3d0a, emissiveIntensity: 0.8 });
    for (let i = 0; i < 2; i += 1) {
      const sign = i === 0 ? -1 : 1;
      const end = new THREE.Mesh(endGeometry, endMaterial);
      end.name = i === 0 ? "goldenFoilEndA" : "goldenFoilEndB";
      end.userData.type = "golden";
      end.userData.id = "golden";
      end.position.set(sign * 0.088, 0, 0);
      end.rotation.set(0, 0, (sign * Math.PI) / 2);
      spin.add(end);
      goldenModel.ends.push(end);
    }

    /* soft warm glow: two small additive sprites (kept small so the golden
       bounding box stays bar sized for the QA probe) */
    const glowTexture = textureOf("glow");
    goldenGlow = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: glowTexture, color: 0xffd76a, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.8 })
    );
    goldenGlow.name = "goldenGlow";
    goldenGlow.scale.set(0.24, 0.06, 1);
    goldenGlow.position.set(0, 0.012, 0);
    golden.add(goldenGlow);
    goldenModel.glows.push(goldenGlow);
    goldenHalo = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: glowTexture, color: 0xffb84a, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.14 })
    );
    goldenHalo.name = "goldenHalo";
    goldenHalo.scale.set(0.3, 0.08, 1);
    goldenHalo.position.set(0, 0.02, 0);
    golden.add(goldenHalo);
    goldenModel.glows.push(goldenHalo);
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
    /* docs/17 §5: short 250-400 ms shell settle/lift when the lid is pried */
    shellSettle[index] = { age: 0, duration: OPEN_CRATE_SETTLE_MS / 1000 };
    const center = centers[index];
    fxBurst(
      "woodchips",
      new THREE.Vector3(center.x + CRATE.d / 2, center.y + CRATE.h / 2, center.z),
      14,
      0.02
    );
    fxBurst(
      "sparkle",
      new THREE.Vector3(center.x, center.y + CRATE.h / 2 - 0.05, center.z),
      6,
      0.02
    );
    /* docs/16 §1 bug b: hide the closed crate body AND label in the same call
     * (the old code waited for the next update frame and flashed white). */
    flushCrateInstances();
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
        /* label wobbles WITH the body: same translation/binding, no flicker and
         * no drifting gap during the shake (docs/16 §1 aesthetic 1). */
        instanceMatrixForCrate(crateIndex, wobble, wobble * 0.6);
        crateMesh.instanceMatrix.needsUpdate = true;
        crateLabelMesh.instanceMatrix.needsUpdate = true;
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
    /* docs/17 §5: animate a FULL-SIZE box from the correct display slot toward
     * the hand; the display instance disappears immediately (core count changed). */
    spawnTakenBoxFlight(crateIndex, localBox);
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
   * actions: pour a table box onto its fixed stack (docs/17 §6) — lid opens
   * FIRST, the open-top tray tips about its front-bottom edge, every piece
   * starts from its real interior position transformed by the body pivot, arcs
   * to the stack, then the empty tray side-falls + fades in 0.5 s.
   * ------------------------------------------------------------------ */

  const POUR_LID_F = 0.2; // lid opens in the first ~280 ms
  const POUR_TILT_START_F = 0.12;
  const POUR_TILT_F = 0.55;
  const POUR_WAVE_START_F = 0.3;
  const POUR_WAVE_GAP_F = 0.07;
  const POUR_FLIGHT_F = 0.3;
  const POUR_TILT = (-75 * Math.PI) / 180;
  const POUR_LID_OPEN = (112 * Math.PI) / 180;

  function pourLaunchBasis(slot, tilt) {
    const box = tableBoxes[slot];
    const root = box ? box.root.position : { x: TABLE_SLOTS[slot].x, y: tableTop(), z: TABLE_SLOTS[slot].z - BOX.d / 2 };
    return {
      x: root.x,
      y: root.y,
      z: root.z,
      cos: Math.cos(tilt),
      sin: Math.sin(tilt),
    };
  }

  /* actual interior position -> world, transformed by the body pivot (x tilt) */
  function pourInteriorPosition(slot, bit, basis, out) {
    boxContentLocal(bit, out);
    const x = out.x;
    const y = out.y;
    const z = out.z;
    out.set(basis.x + x, basis.y + y * basis.cos - z * basis.sin, basis.z + y * basis.sin + z * basis.cos);
    return out;
  }

  function isSlotPouring(slot) {
    return !!pouring[slot];
  }

  function getPourState(slot) {
    if (!Number.isInteger(slot) || slot < 0 || slot >= 5) return null;
    const entry = pourStates[slot];
    if (!entry) return { slot, pouring: false, progress: 0, duration: 0, launchStarts: [] };
    const progress = clamp((entry.age * 1000) / Math.max(1, entry.duration), 0, 1);
    /* docs/17 §6 QA: actual per-bit launch starts (interior position + the
     * body-pivot tilt used to transform it) so a probe can assert every piece
     * starts inside the open-top body walls / below the lid / not at centre. */
    const launchStarts = [];
    for (const key of Object.keys(entry.starts)) {
      const bit = Number(key);
      const start = entry.starts[key];
      const local = boxContentLocal(bit, new THREE.Vector3());
      launchStarts.push({
        bit,
        tilt: isNum(start.tilt) ? start.tilt : 0,
        local: { x: +local.x.toFixed(6), y: +local.y.toFixed(6), z: +local.z.toFixed(6) },
        world: { x: +start.x.toFixed(6), y: +start.y.toFixed(6), z: +start.z.toFixed(6) },
      });
    }
    launchStarts.sort((a, b) => a.bit - b.bit);
    return {
      slot,
      pouring: true,
      progress,
      duration: entry.duration,
      stackId: entry.stackId,
      seed: entry.seed,
      contents: entry.bits.length - entry.launched,
      launched: entry.launched,
      lidOpen: entry.lidOpen || 0,
      tilt: entry.tilt || 0,
      launchStarts,
      launchStartsCount: launchStarts.length,
    };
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
    pourStates[slot] = {
      slot,
      stackId,
      seed: useSeed,
      bits: stack.bits.slice(),
      age: 0,
      duration: scaled(TIMINGS.pour),
      launched: 0,
      starts: Object.create(null),
      lidOpen: 0,
      tilt: 0,
      waveBurst: [false, false, false, false, false, false, false],
    };
    tableBoxHingeWorld(slot, box.root.position);
    box.root.scale.set(1, 1, 1);
    box.bodyPivot.rotation.set(0, 0, 0);
    box.lidPivot.rotation.set(0, 0, 0);
    box.body.visible = true;
    box.lid.visible = true;
    box.liner.visible = true;
    box.body.scale.set(1, 1, 1);
    box.lid.scale.set(1, 1, 1);
    box.material.opacity = 1;
    box.material.transparent = false;
    box.material.depthWrite = true;
    box.linerMaterial.opacity = 1;
    box.linerMaterial.transparent = false;
    box.linerMaterial.depthWrite = true;
    box.mode = "pouring";
    setBoxContents(slot, stack.bits.length);
    box.proxy.position.set(0, -80, 0);
    box.proxy.scale.set(0.001, 0.001, 0.001);
    /* keep the whole fixed stack hidden while the pour choreographs it */
    syncStackInstances();
    fxBurst("woodchips", new THREE.Vector3(TABLE_SLOTS[slot].x, tableTop() + 0.08, TABLE_SLOTS[slot].z), 6, tableTop());
    return true;
  }

  function writePourContents(slot, state, launchFOf) {
    const box = tableBoxes[slot];
    if (!box || !box.chocoMesh) return;
    const remaining = [];
    for (let i = 0; i < state.bits.length; i += 1) {
      if (state.age * 1000 < launchFOf(i) * state.duration) remaining.push(state.bits[i]);
    }
    const n = remaining.length;
    for (let i = 0; i < CHOCO_PER_BOX; i += 1) {
      if (i >= n) {
        hideInstancedSlot(box.chocoMesh, i);
        continue;
      }
      boxContentLocal(remaining[i], tmpVec);
      dummy.position.copy(tmpVec);
      dummy.rotation.set(0, ((remaining[i] * 37) % 13) * 0.01 - 0.06, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      box.chocoMesh.setMatrixAt(i, dummy.matrix);
    }
    box.chocoMesh.count = n;
    box.chocoMesh.visible = n > 0 && box.body.visible;
    box.chocoMesh.instanceMatrix.needsUpdate = true;
    box.contentCount = n;
    state.launched = state.bits.length - n;
  }

  function updatePourBoxes(dt) {
    for (const key of Object.keys(pourStates)) {
      const state = pourStates[Number(key)];
      if (!state) continue;
      const slot = state.slot;
      const box = tableBoxes[slot];
      if (!box) {
        delete pourStates[slot];
        pouring[slot] = false;
        continue;
      }
      state.age += dt;
      const f = clamp((state.age * 1000) / Math.max(1, state.duration), 0, 1);
      /* lid opens first, then the tray tips (docs/17 §6) */
      const lidOpen = POUR_LID_OPEN * EASE.outCubic(clamp(f / POUR_LID_F, 0, 1));
      const tiltProgress = clamp((f - POUR_TILT_START_F) / POUR_TILT_F, 0, 1);
      const tilt = POUR_TILT * EASE.outCubic(tiltProgress);
      state.lidOpen = lidOpen;
      state.tilt = tilt;
      box.bodyPivot.rotation.set(tilt, 0, 0);
      box.lidPivot.rotation.set(lidOpen, 0, 0);

      const launchFOf = (i) => {
        const bit = state.bits[i];
        const wave = Math.floor(bit / 10);
        const within = bit % 10;
        return POUR_WAVE_START_F + wave * POUR_WAVE_GAP_F + within * 0.006;
      };
      writePourContents(slot, state, launchFOf);

      const stack = stacks[state.stackId];
      const mesh = stack && stack.wrapped === false ? stackBareMesh : stackWrappedMesh;
      const basis = pourLaunchBasis(slot, tilt);
      for (let i = 0; i < state.bits.length; i += 1) {
        const bit = state.bits[i];
        const launchF = launchFOf(i);
        const instance = state.stackId * HEAP_PER_STACK + bit;
        if (instance >= STACK_VISUAL_CAP || !mesh) continue;
        if (f < launchF) {
          hideInstancedSlot(mesh, instance);
          continue;
        }
        if (!state.starts[bit]) {
          /* capture the piece's ACTUAL interior position at launch time plus the
           * body-pivot tilt used for the transform (QA reads these via
           * getPourState(slot).launchStarts) */
          const start = pourInteriorPosition(slot, bit, basis, new THREE.Vector3());
          state.starts[bit] = { x: start.x, y: start.y, z: start.z, tilt };
        }
        const start = state.starts[bit];
        const progress = clamp((f - launchF) / POUR_FLIGHT_F, 0, 1);
        stackWorldPosition(state.stackId, bit, tmpEnd);
        if (progress >= 1) {
          dummy.position.copy(tmpEnd);
          const entry = heapEntryOf(state.stackId, bit);
          dummy.rotation.set(0, entry ? entry.rot : 0, 0);
        } else {
          const fall = EASE.inQuad(progress);
          dummy.position.set(
            lerp(start.x, tmpEnd.x, progress),
            lerp(start.y, tmpEnd.y, fall) + Math.sin(Math.PI * progress) * 0.16,
            lerp(start.z, tmpEnd.z, progress)
          );
          const entry = heapEntryOf(state.stackId, bit);
          dummy.rotation.set(0, (entry ? entry.rot : 0) + (1 - progress) * 2.2, 0);
        }
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        mesh.setMatrixAt(instance, dummy.matrix);
      }
      if (mesh) {
        mesh.instanceMatrix.needsUpdate = true;
        mesh.visible = true;
      }

      for (let wave = 0; wave < state.waveBurst.length; wave += 1) {
        const waveF = POUR_WAVE_START_F + wave * POUR_WAVE_GAP_F;
        if (!state.waveBurst[wave] && f >= waveF) {
          state.waveBurst[wave] = true;
          const bit = Math.min(wave * 10, state.bits.length - 1);
          const p = pourInteriorPosition(slot, bit, basis, new THREE.Vector3());
          fxBurst("foil", p, 4, tableTop());
        }
      }

      if (f >= 1) {
        delete pourStates[slot];
        pouring[slot] = false;
        /* hide every flying/poured bit; the fresh stack sync will re-place the
           complete heap on the correct wrapped/bare mesh */
        if (mesh) for (let i = 0; i < state.bits.length; i += 1) hideInstancedSlot(mesh, state.stackId * HEAP_PER_STACK + state.bits[i]);
        /* empty box: side-fall + 0.5 s fade starts at the END of the pour */
        startEmptyBoxFade(slot, "pour");
        stackDirty = true;
        syncStackInstances();
        fxBurst("sparkle", new THREE.Vector3(TABLE_SLOTS[slot].x, tableTop() + 0.1, TABLE_SLOTS[slot].z), 5, tableTop());
      }
    }
  }

  /* ------------------------------------------------------------------ *
   * actions: place a box on a table slot (hand — slot arc) + take a table
   * box back into the hand (docs/16 §3/§9.2)
   * ------------------------------------------------------------------ */

  function placeBoxVisual(slot) {
    if (!built || !Number.isInteger(slot) || slot < 0 || slot >= 5) return false;
    refreshFromState();
    const box = tableBoxes[slot];
    if (!box) return false;
    if (!tableData[slot]) return false;
    if (box.mode === "closed" && !placingSlots[slot]) return true;
    placingSlots[slot] = true;
    box.bodyPivot.rotation.set(0, 0, 0);
    box.lidPivot.rotation.set(0, 0, 0);
    const camera = GW.world.camera;
    const hinge = tableBoxHingeWorld(slot, new THREE.Vector3());
    const start = hinge.clone();
    if (camera) {
      camera.updateMatrixWorld();
      tmpVec.set(-0.34, -0.28, -0.62).applyQuaternion(camera.quaternion);
      start.copy(camera.position).add(tmpVec);
    }
    box.root.position.copy(start);
    box.body.visible = true;
    box.lid.visible = true;
    box.liner.visible = true;
    box.material.opacity = 1;
    box.material.transparent = false;
    box.material.depthWrite = true;
    box.mass = 1;
    box.mode = "placing";
    hideBoxContents(slot);
    setBoxType(slot, "table-box");
    tween(
      scaled(TIMINGS.placeBox),
      (eased, k) => {
        const t = EASE.outCubic(k);
        box.root.position.lerpVectors(start, hinge, t);
        box.root.position.y += Math.sin(Math.PI * k) * 0.09;
        const scale = 0.62 + 0.38 * k;
        box.root.scale.set(scale, scale, scale);
      },
      () => {
        delete placingSlots[slot];
        box.root.scale.set(1, 1, 1);
        setClosedBox(slot);
        fxBurst("sparkle", new THREE.Vector3(TABLE_SLOTS[slot].x, tableTop() + 0.1, TABLE_SLOTS[slot].z), 4, tableTop());
      },
      "outCubic"
    );
    return true;
  }

  /* Pick the closed table box back into the hand (right click, docs/16 §3).
   * The data move is core.takeTableBox; this is the visual catch up to the
   * camera hand position (the hand visual itself re-derives from data.hand). */
  function takeTableBoxVisual(slot) {
    if (!built || !Number.isInteger(slot) || slot < 0 || slot >= 5) return false;
    refreshFromState();
    const box = tableBoxes[slot];
    if (!box) return false;
    if (box.mode === "hidden") return false;
    if (takingSlots[slot]) return false;
    takingSlots[slot] = true;
    box.proxy.position.set(0, -80, 0);
    box.proxy.scale.set(0.001, 0.001, 0.001);
    hideBoxContents(slot);
    box.material.opacity = 1;
    box.material.transparent = false;
    box.material.depthWrite = true;
    box.body.visible = true;
    box.lid.visible = true;
    box.liner.visible = true;
    box.bodyPivot.rotation.set(0, 0, 0);
    box.lidPivot.rotation.set(0, 0, 0);
    setBoxType(slot, "table-box");
    box.mode = "taking";
    const start = box.root.position.clone();
    const camera = GW.world.camera;
    const end = start.clone();
    if (camera) {
      camera.updateMatrixWorld();
      tmpVec.set(-0.34, -0.28, -0.62).applyQuaternion(camera.quaternion);
      end.copy(camera.position).add(tmpVec);
    }
    tween(
      scaled(TIMINGS.takeBox * 0.7),
      (eased, k) => {
        const t = EASE.inOutQuad(k);
        box.root.position.lerpVectors(start, end, t);
        box.root.position.y += Math.sin(Math.PI * k) * 0.08;
        const scale = 1 - 0.4 * k;
        box.root.scale.set(scale, scale, scale);
      },
      () => {
        delete takingSlots[slot];
        box.root.scale.set(1, 1, 1);
        hideTableBox(slot);
        box.mode = "hidden";
      },
      "inOutQuad"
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
   * golden wrapper (gold-wrapped chocolate BAR model; docs/16 §7)
   * ------------------------------------------------------------------ */

  function goldenData() {
    if (!data || !data.golden || typeof data.golden !== "object") return null;
    return data.golden;
  }

  function spawnGolden(state) {
    if (!built || !golden) return false;
    if (state) readState(state);
    if (golden.visible) return false;
    const record = goldenData();
    if (!record || record.state !== "revealed") return false;
    /* docs/17 §7: a revealed ticket is ALWAYS presented outside any container
     * at the frozen valid spot (2.0, 0.2) with a short rise/scale-in; never at
     * a table slot / inside a box or crate, even if the marker says so. */
    const spot = goldenSafePosition();
    golden.position.set(spot.x, tableTop() + 0.002, spot.z);
    goldenBaseY = spot.y;
    golden.scale.setScalar(0.25);
    golden.rotation.set(0, 0, 0);
    golden.visible = true;
    goldenRise = {
      age: 0,
      duration: GOLDEN_RISE_MS / 1000,
      fromY: tableTop() + 0.002,
      toY: spot.y,
      fromScale: 0.25,
      toScale: 1,
    };
    if (goldenModel && goldenModel.barMaterial && goldenModel.barMaterial.emissiveIntensity !== undefined) {
      goldenModel.barMaterial.emissiveIntensity = 0.75;
    }
    /* the reveal flash/motes are fired by boot via fx.goldenReveal on the
       goldenReveal event; keep a tiny local mote puff as a fallback */
    fxBurst("goldRise", new THREE.Vector3(spot.x, spot.y, spot.z), 8, tableTop());
    return true;
  }

  function getGolden() {
    return golden;
  }

  function goldenPresentation() {
    const spot = goldenSafePosition();
    return {
      x: spot.x,
      y: spot.y,
      z: spot.z,
      spot: { x: 2.0, z: 0.2 },
      riseMs: GOLDEN_RISE_MS,
      halo: true,
      riseActive: !!(goldenRise && goldenRise.age < goldenRise.duration),
    };
  }

  function getGoldenState() {
    const record = goldenData();
    const stateName = record && typeof record.state === "string" ? record.state : "none";
    const visible = !!(golden && golden.visible && stateName === "revealed");
    const position = visible ? getGoldenPosition() : null;
    /* a revealed ticket must never be inside a container: check every table
     * box / crate marker and report both facts for QA */
    let insideContainer = false;
    for (let slot = 0; slot < 5; slot += 1) {
      const entry = data && Array.isArray(data.table) ? data.table[slot] : null;
      if (entry && entry.golden) insideContainer = true;
    }
    if (record && (record.crate !== undefined || record.boxIndex !== undefined || record.slot !== undefined) && !record.x && !record.y && !record.z) {
      insideContainer = true;
    }
    return {
      visible,
      state: stateName,
      mode: record && typeof record.mode === "string" ? record.mode : "",
      source: record && typeof record.source === "string" ? record.source : "",
      position,
      revealed: stateName === "revealed",
      presentation: goldenPresentation(),
      insideContainer: !!(insideContainer && !visible),
      onTable: !!position && position.y >= tableTop() - 0.001 && position.y <= tableTop() + 0.4,
      raycastVisible: !!(visible && golden && golden.visible && !goldenRise),
      model: goldenModel
        ? {
            name: "gold-wrapped-bar",
            body: goldenModel.body ? goldenModel.body.name : "",
            ends: goldenModel.ends.map((end) => end.name),
            glow: goldenModel.glows.length > 0,
            glows: goldenModel.glows.map((glow) => glow.name),
            emissive: true,
            beam: false,
          }
        : null,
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
    goldenRise = null;
    if (GW.world.fx && typeof GW.world.fx.clearGolden === "function") {
      try { GW.world.fx.clearGolden(); } catch (error) { /* fx not ready */ }
    }
  }

  function goldenBurst() {
    if (!built || !golden) return false;
    const spot = goldenSafePosition();
    const position = golden.visible ? golden.position.clone() : new THREE.Vector3(spot.x, spot.y, spot.z);
    const fx = GW.world.fx;
    if (fx && typeof fx.goldenClaim === "function") {
      try { fx.goldenClaim(position); } catch (error) { /* fx not ready */ }
    } else if (fx && typeof fx.goldenBurst === "function") {
      try { fx.goldenBurst(position); } catch (error) { /* tolerant legacy */ }
    }
    /* Hide the wrapper only: do NOT call fx.clearGolden() here or the claim
     * flash/glow (started just above) would be cancelled in the same frame. */
    golden.visible = false;
    golden.position.set(0, -5, 0);
    goldenBaseY = 0;
    goldenRise = null;
    return true;
  }

  function updateGolden(dt) {
    if (!golden || !golden.visible) return;
    const pulse = 0.5 + 0.5 * Math.sin(elapsed * 2.6);
    /* the BAR spins inside the root; the root only rises + bobs so its world
       box stays bar sized (glow sprites are kept small for the same reason) */
    if (goldenRise) {
      goldenRise.age += dt;
      const k = clamp(goldenRise.age / goldenRise.duration, 0, 1);
      const eased = EASE.outCubic(k);
      golden.position.y = lerp(goldenRise.fromY, goldenRise.toY, eased) + Math.sin(Math.PI * k) * 0.03;
      golden.scale.setScalar(lerp(goldenRise.fromScale, goldenRise.toScale, eased));
      if (k >= 1) {
        golden.position.y = goldenRise.toY;
        golden.scale.setScalar(1);
        goldenRise = null;
      }
    } else {
      golden.position.y = goldenBaseY + Math.sin(elapsed * 2.2) * 0.02;
    }
    if (goldenModel && goldenModel.spin) goldenModel.spin.rotation.y += dt * 0.9;
    if (goldenModel && goldenModel.barMaterial && goldenModel.barMaterial.emissiveIntensity !== undefined) {
      goldenModel.barMaterial.emissiveIntensity = 0.6 + pulse * 0.45;
    }
    if (goldenGlow) {
      goldenGlow.material.opacity = 0.32 + pulse * 0.24;
      goldenGlow.scale.set(0.24 + pulse * 0.02, 0.06, 1);
    }
    if (goldenHalo) {
      goldenHalo.material.opacity = 0.08 + pulse * 0.1;
      goldenHalo.scale.set(0.3 + pulse * 0.03, 0.08, 1);
    }
  }

  function syncGoldenFromState() {
    if (!golden) return;
    const record = goldenData();
    const revealed = !!record && record.state === "revealed";
    if (revealed && !golden.visible) spawnGolden(null);
    else if (!revealed && golden.visible) clearGolden();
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
      setHighlightBox(
        { x: CONV_HATCH.x - 0.12, y: CONV_HATCH.y, z: CONV_HATCH.z },
        { x: 0.4, y: CONV_HATCH.height + 0.1, z: CONV_HATCH.width + 0.1 }
      );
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
    setHighlightBox({ x: CONV_HATCH.x - 0.12, y: CONV_HATCH.y, z: CONV_HATCH.z }, { x: 0.4, y: CONV_HATCH.height + 0.1, z: CONV_HATCH.width + 0.1 });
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
      if (tableData[slot] && !pouring[slot] && !placingSlots[slot] && !takingSlots[slot] && tableBoxes[slot]) list.push(tableBoxes[slot].proxy);
    }
    for (let i = 0; i < stacks.length; i += 1) if (stackProxies[i]) list.push(stackProxies[i]);
    if (trayData.unlocked && trayGroup && trayGroup.visible) {
      for (const child of trayGroup.children) {
        if (child && child.userData && child.userData.type === "tray") list.push(child);
      }
    }
    /* docs/17 §3 seam: the rig contributes the animated steel door leaf only;
     * the padded opening pick proxy is scene-owned (eastWindowPickProxy via
     * GW.world.getHatchInteractables) so the crosshair never sees duplicates. */
    if (conveyorHatch) list.push(conveyorHatch);
    /* fading empty boxes stay occluders until the 0.5 s fade removes them */
    for (let slot = 0; slot < 5; slot += 1) {
      const box = tableBoxes[slot];
      if (box && box.body.visible && box.mode === "empty") list.push(box.body);
    }
    const table = GW.world.refs ? GW.world.refs.table : null;
    if (table) list.push(table);
    if (golden && golden.visible) list.push(golden);
    return list;
  }

  /* ------------------------------------------------------------------ *
   * QA state (docs/16 §9.2/§10)
   * ------------------------------------------------------------------ */

  const TARGET_TYPES = ["crate-pile", "crate-box", "table-box", "table-stack", "tray", "conveyor", "table", "golden", "occluder"];

  function boxEmptyFadeState(slot) {
    const fade = emptyBoxFade[slot];
    const box = tableBoxes[slot];
    if (!fade || (!fade.active && !fade.removed)) {
      return { active: false, ageMs: 0, durationMs: TIMINGS.emptyBoxFade, opacity: 1, removed: false, mode: "" };
    }
    const total = Math.max(0.05, fade.duration);
    const k = fade.active ? clamp(fade.age / total, 0, 1) : 1;
    return {
      active: !!fade.active,
      ageMs: Math.round(fade.age * 1000),
      durationMs: TIMINGS.emptyBoxFade,
      opacity: +Math.max(0, 1 - k).toFixed(3),
      removed: !!fade.removed,
      mode: fade.mode || "",
      visible: !!(box && box.body.visible && box.mode === "empty"),
    };
  }

  function getTableBoxState(slot) {
    const box = tableBoxes[slot];
    if (!box) return null;
    const entry = tableData[slot];
    const lidOpen = box.lidPivot ? box.lidPivot.rotation.x : 0;
    return {
      slot,
      mode: box.mode,
      openTop: true,
      hasRoof: false,
      holes: false,
      filled: !!entry,
      chocolates: entry ? entry.chocolates : 0,
      auto: !!(entry && entry.auto),
      golden: !!(entry && entry.golden),
      contents: box.contentCount,
      contentsVisible: !!(box.chocoMesh && box.chocoMesh.visible),
      contentsCap: CHOCO_PER_BOX,
      contentGrid: BOX_GRID.slice(),
      contentsTopY: +BOX_CONTENT_TOP_Y.toFixed(4),
      lidUndersideY: BOX.h,
      contentsBelowLid: BOX_CONTENT_TOP_Y <= BOX.h - 0.004,
      bodyVisible: !!box.body.visible,
      lidVisible: !!box.lid.visible,
      linerVisible: !!box.liner.visible,
      lidOpen,
      lidOpenDeg: +((lidOpen * 180) / Math.PI).toFixed(1),
      bodyPivot: { x: box.bodyPivot.rotation.x, y: box.bodyPivot.rotation.y, z: box.bodyPivot.rotation.z },
      root: { x: box.root.position.x, y: box.root.position.y, z: box.root.position.z },
      hinge: {
        x: TABLE_SLOTS[slot].x,
        y: tableTop(),
        z: TABLE_SLOTS[slot].z - BOX.d / 2,
      },
      floor: { thickness: BOX_FLOOR_H, walls: BOX_WALL_T },
      floating: false,
      opacity: box.material ? box.material.opacity : 1,
      emptyFade: boxEmptyFadeState(slot),
    };
  }

  /* docs/17 §5 QA facts: per open crate eight readable box slots, rear row
   * visibility, shell occluders and the open top. The shell has NO roof, NO
   * inner liner and NO front wall above the low sill, so a front sight line to
   * every box centre is unobstructed (rearVisible = true geometrically). */
  function getCrateOpenState() {
    const list = [];
    for (const index of openCrates) {
      if (!(pile[index] > 0)) continue;
      const center = centers[index];
      if (!center) continue;
      const boxesLeft = clamp(pile[index] || 0, 0, BOXES_PER_CRATE);
      const boxSlots = [];
      for (let boxIndex = 0; boxIndex < BOXES_PER_CRATE; boxIndex += 1) {
        const rot = [0];
        openBoxLocalPosition(boxIndex, tmpVec, rot);
        boxSlots.push({
          boxIndex,
          instanceId: openBoxProxyId(index, boxIndex),
          row: boxIndex < OPEN_BOX_GRID.cols ? "front" : "rear",
          present: boxIndex < boxesLeft,
          x: center.x + tmpVec.x,
          y: center.y + tmpVec.y,
          z: center.z + tmpVec.z,
          scale: OPEN_BOX_SCALE,
          tilt: rot[0],
          frontFaceVisible: true,
          lidFaceVisible: true,
          occluded: false,
        });
      }
      list.push({
        crateIndex: index,
        x: center.x,
        y: center.y,
        z: center.z,
        topOpen: true,
        frontOpen: true,
        roof: false,
        innerLiner: false,
        frontWallAboveSill: false,
        sillHeight: 0.09,
        shellOccluders: ["back", "sideLeft", "sideRight"],
        shellOccluderCount: 3,
        occluderTypes: { roof: 0, liner: 0, front: 0 },
        boxSlots,
        boxSlotCount: boxSlots.length,
        visibleBoxes: boxesLeft,
        readableBoxes: boxesLeft,
        rearVisible: true,
        rearRowRaised: true,
        staggered: true,
        boxesOverlap: false,
        settleMs: OPEN_CRATE_SETTLE_MS,
      });
    }
    return list;
  }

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
    const tableBoxList = [];
    for (let slot = 0; slot < 5; slot += 1) {
      const entry = tableData[slot];
      const stackId = stackIdOfSlot(slot);
      if (entry) table.push({ slot, chocolates: entry.chocolates, open: false, auto: !!entry.auto, golden: !!entry.golden });
      else if (stackId >= 0) table.push({ slot, chocolates: 0, open: false, poured: true, stackCount: stacks[stackId].count });
      else table.push({ slot, chocolates: 0, open: false, empty: true });
      tableBoxList.push(getTableBoxState(slot));
    }
    let emptyBoxVisible = 0;
    let tableBoxesVisible = 0;
    for (let slot = 0; slot < 5; slot += 1) {
      const box = tableBoxes[slot];
      if (tableData[slot]) tableBoxesVisible += 1;
      if (box && box.body.visible && box.mode === "empty") emptyBoxVisible += 1;
    }
    const handState = getHandState();
    const conveyor = getConveyorState();
    const foilActive = scraps.reduce((sum, item) => sum + (item.active ? 1 : 0), 0);
    const flyingActive = windowFlyStates.reduce((sum, item) => sum + (item.active ? 1 : 0), 0);
    const boxContents = tableBoxList.reduce((sum, item) => sum + (item ? item.contents : 0), 0);
    const autoSlot = autoUnwrapSlot();
    const crateOpenState = getCrateOpenState();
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
      crateOpenState,
      crateOpen: crateOpenState,
      beltRemoved: true,
      windowTarget: getWindowTarget(),
      windowZone: getWindowZone(),
      conveyor,
      hatch: getHatchState(),
      table,
      tableBoxes: tableBoxList,
      emptyBoxFade: [0, 1, 2, 3, 4].map((slot) => Object.assign({ slot }, boxEmptyFadeState(slot))),
      stacks: stackList,
      stackCount: stackList.length,
      stackTotal: stackList.reduce((sum, entry) => sum + entry.count, 0),
      pouring: pouringList,
      pourStates: [0, 1, 2, 3, 4].map((slot) => getPourState(slot)),
      pry: Object.assign({}, pryState),
      hand: handState,
      handCount: handState.total,
      handCapacity: handState.capacity,
      handBoxes: hand.boxes,
      handChocolates: hand.chocolates,
      held: handState,
      handMeshes: {
        wrapped: {
          name: heldChocoWrappedMesh ? heldChocoWrappedMesh.name : "",
          count: heldChocoWrappedMesh ? heldChocoWrappedMesh.count : 0,
          visible: !!(heldChocoWrappedMesh && heldChocoWrappedMesh.visible),
          material: heldChocoWrappedMesh && heldChocoWrappedMesh.material ? heldChocoWrappedMesh.material.name : "",
          geometry: { w: WRAP.w, h: WRAP.h, d: WRAP.d },
        },
        bare: {
          name: heldChocoBareMesh ? heldChocoBareMesh.name : "",
          count: heldChocoBareMesh ? heldChocoBareMesh.count : 0,
          visible: !!(heldChocoBareMesh && heldChocoBareMesh.visible),
          material: heldChocoBareMesh && heldChocoBareMesh.material ? heldChocoBareMesh.material.name : "",
          geometry: { w: CHOCO.w, h: CHOCO.h, d: CHOCO.d },
        },
      },
      stackMeshes: {
        wrapped: {
          name: stackWrappedMesh ? stackWrappedMesh.name : "",
          count: stackWrappedShown.length,
          capacity: STACK_VISUAL_CAP,
          material: stackWrappedMesh && stackWrappedMesh.material ? stackWrappedMesh.material.name : "",
          visible: !!(stackWrappedMesh && stackWrappedMesh.visible),
          geometry: { w: WRAP.w, h: WRAP.h, d: WRAP.d },
        },
        bare: {
          name: stackBareMesh ? stackBareMesh.name : "",
          count: stackBareShown.length,
          capacity: STACK_VISUAL_CAP,
          material: stackBareMesh && stackBareMesh.material ? stackBareMesh.material.name : "",
          visible: !!(stackBareMesh && stackBareMesh.visible),
          geometry: { w: CHOCO.w, h: CHOCO.h, d: CHOCO.d },
        },
      },
      tray: {
        unlocked: trayData.unlocked,
        x: trayData.x,
        z: trayData.z,
        count: trayData.count,
        visible: !!(trayGroup && trayGroup.visible),
        holes: Object.keys(trayHoles).length,
        world: getTrayWorldPosition(),
        pivotZ: trayPivot ? trayPivot.rotation.z : 0,
        dragging: trayDragging,
      },
      trayCount: trayData.count,
      trayUnlocked: trayData.unlocked,
      trayCapacity: TRAY_CAP,
      trayPour: getTrayPourState(),
      trayPouring: isTrayPouring(),
      stackCapacity: STACK_CAP,
      proxies: {
        openBoxes: openBoxProxySlots,
        tableBoxes: tableBoxesVisible,
        stacks: stackList.length,
        tray: trayData.unlocked ? 1 : 0,
        window: conveyorHatch ? 1 : 0,
        conveyor: conveyorHatch ? 1 : 0,
        belt: 0,
      },
      occluders: { shell: openShellInstances, emptyBox: emptyBoxVisible },
      instances: {
        closedCrates: visibleCrates,
        openShells: openShellInstances,
        openBoxes: openBoxInstances,
        stacksWrapped: stackWrappedShown.length,
        stacksBare: stackBareShown.length,
        stacks: stackInstances,
        tray: trayInstances,
        handBoxes: hand.boxes,
        handChocolates: Math.max(0, hand.chocolates - handHoles),
        boxContents,
        foilScraps: foilActive,
        windowFlying: flyingActive,
        depositFlying: flyingActive,
      },
      caps: {
        closedCrates: cells.length,
        openShell: OPEN_SHELL_CAP,
        openBox: OPEN_BOX_CAP,
        stacks: STACK_VISUAL_CAP,
        stackCount: STACK_MAX,
        tray: TRAY_CAP,
        hand: HAND_CAPACITY_MAX,
        boxContents: CHOCO_PER_BOX,
        windowFlying: WINDOW_FLY_CAP,
        visibleChocolates: VISIBLE_CHOCO_CAP,
        foilScraps: FOIL_SCRAP_CAP,
        depositFlying: WINDOW_FLY_CAP,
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
      automation: { autoSlot, boxContents },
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
      beltRemoved: true,
      windowTarget: state.windowTarget,
      windowZone: state.windowZone,
      windowDoor: conveyorHatch ? conveyorHatch.name : null,
      stacks: state.stacks,
      stackCount: state.stackCount,
      stackBitsCap: HEAP_PER_STACK,
      heapLayers: HEAP_LAYER_LIST.slice(),
      stackMeshes: state.stackMeshes,
      crateOpenState: state.crateOpenState,
      crateOpen: state.crateOpen,
      tableBoxes: state.tableBoxes,
      tableBoxOpenTop: state.tableBoxes.map((box) => ({
        slot: box.slot,
        openTop: box.openTop,
        contentsBelowLid: box.contentsBelowLid,
        contentsTopY: box.contentsTopY,
        lidUndersideY: box.lidUndersideY,
      })),
      emptyBoxFade: state.emptyBoxFade,
      tray: state.tray,
      trayPour: state.trayPour,
      conveyor: state.conveyor,
      hatch: state.hatch,
      hand: state.hand,
      handMeshes: state.handMeshes,
      pouring: state.pouring,
      pry: state.pry,
      proxies: state.proxies,
      occluders: state.occluders,
      instances: state.instances,
      instanceCaps: state.caps,
      golden: state.golden,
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
    /* stacks first, then the pour may draw its flying bits over them */
    syncStackInstances();
    updateOpenShells(delta);
    updateTakenBoxFlights(delta);
    updatePourBoxes(delta);
    updateTrayPour(delta);
    updateScraps(delta);
    updateGolden(delta);
    updateHighlight();
    updateHand(delta);
    updateConveyor(delta);
    if (openVisualDirty) syncOpenVisuals();
    syncTableBoxes(delta);
    syncTray(delta);
    syncGoldenFromState();
    traySpawnPulse = Math.max(0, traySpawnPulse - delta * 4);
  }

  /* ------------------------------------------------------------------ *
   * reset / init
   * ------------------------------------------------------------------ */

  function hideWindowFlies() {
    for (let i = 0; i < windowFlyStates.length; i += 1) windowFlyStates[i].active = false;
    if (windowFlyMesh) {
      for (let i = 0; i < WINDOW_FLY_CAP; i += 1) hideInstancedSlot(windowFlyMesh, i);
      windowFlyMesh.instanceMatrix.needsUpdate = true;
      windowFlyMesh.visible = false;
    }
  }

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
    hideWindowFlies();
  }

  function resetConveyor() {
    conveyorState.running = false;
    conveyorState.phase = "idle";
    conveyorState.age = 0;
    conveyorState.hatchT = 0;
    conveyorState.beltOffset = 0;
    conveyorState.transferCount = 0;
    conveyorState.transferSpawned = 0;
    conveyorState.transferDone = 0;
    conveyorState.transferSource = "";
    conveyorState.onDone = null;
    hatchLock = false;
    hideWindowFlies();
    if (conveyorHatch) conveyorHatch.position.y = conveyorHatchClosedY();
  }

  function resetTrayPourState() {
    trayPourState = {
      active: false, phase: "idle", age: 0, count: 0, poured: 0, landed: 0,
      from: { x: trayData.x, z: trayData.z }, startPos: null, onDone: null,
      spawnTimer: 0, tip: 0,
    };
    if (trayPivot) trayPivot.rotation.z = 0;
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
    resetTrayPourState();
    shellSettle = Object.create(null);
    for (const entry of takenBoxPool) {
      entry.active = false;
      entry.mesh.visible = false;
    }
    takenBoxFlights.length = 0;
    goldenRise = null;
    for (const key of Object.keys(trayHoles)) delete trayHoles[key];
    for (const key of Object.keys(pendingStackBits)) delete pendingStackBits[key];
    pouring = Object.create(null);
    pourStates = Object.create(null);
    placingSlots = Object.create(null);
    takingSlots = Object.create(null);
    emptyBoxFade = [];
    handHoles = 0;
    handVisibleMesh = "none";
    handPrevVisibleMesh = "none";
    trayDragging = false;
    traySpawnPulse = 0;
    for (let slot = 0; slot < 5; slot += 1) {
      const box = tableBoxes[slot];
      if (!box) continue;
      tableBoxHingeWorld(slot, box.root.position);
      box.root.scale.set(1, 1, 1);
      box.bodyPivot.rotation.set(0, 0, 0);
      box.lidPivot.rotation.set(0, 0, 0);
      box.body.scale.set(1, 1, 1);
      box.lid.scale.set(1, 1, 1);
      box.liner.scale.set(1, 1, 1);
      box.body.visible = false;
      box.lid.visible = false;
      box.liner.visible = false;
      hideBoxContents(slot);
      box.proxy.position.set(0, -80, 0);
      box.proxy.scale.set(0.001, 0.001, 0.001);
      box.material.opacity = 1;
      box.material.transparent = false;
      box.material.depthWrite = true;
      box.linerMaterial.opacity = 1;
      box.linerMaterial.transparent = false;
      box.linerMaterial.depthWrite = true;
      box.mode = "hidden";
    }
    for (const proxy of stackProxies) {
      proxy.position.set(0, -80, 0);
      proxy.scale.set(0.001, 0.001, 0.001);
    }
    stackWrappedShown.length = 0;
    stackBareShown.length = 0;
    if (trayGroup) {
      trayGroup.visible = false;
      trayGroup.position.set(TRAY_HOME.x, tableTop(), TRAY_HOME.z);
      if (trayGroup.quaternion && typeof trayGroup.quaternion.set === "function") trayGroup.quaternion.set(0, 0, 0, 1);
      if (trayGroup.scale) trayGroup.scale.set(1, 1, 1);
    }
    if (trayPivot) trayPivot.rotation.z = 0;
    if (trayMesh) {
      for (let i = 0; i < TRAY_CAP; i += 1) hideInstancedSlot(trayMesh, i);
      trayMesh.instanceMatrix.needsUpdate = true;
      trayMesh.visible = false;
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

  function primeTableTracking() {
    for (let slot = 0; slot < 5; slot += 1) {
      const box = tableBoxes[slot];
      if (!box) continue;
      box.wasFilled = !!tableData[slot];
    }
    for (let slot = 0; slot < 5; slot += 1) autoPrevContents[slot] = -1;
  }

  function reset(state) {
    if (!built) init(GW.world.scene || scene);
    if (!built) return false;
    applyDefaults();
    if (state) readState(state);
    prevPile = pile.slice();
    trayPrevCount = trayData.count;
    resetVisuals();
    primeTableTracking();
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
    const boxChocoMeshes = tableBoxes.map((box) => box.chocoMesh);
    return {
      crateMesh,
      crateLabelMesh,
      openShellMesh,
      openBoxesMesh,
      openBoxProxyMesh,
      stackWrappedMesh,
      stackBareMesh,
      stackedMesh: stackWrappedMesh,
      trayMesh,
      trayTipPivot: trayPivot,
      heldBoxMesh,
      heldChocoWrappedMesh,
      heldChocoBareMesh,
      heldChocoMesh: heldChocoMesh || heldChocoWrappedMesh,
      boxChocoMeshes,
      tableBoxMeshes: tableBoxes.map((box) => ({
        slot: box.slot, root: box.root, bodyPivot: box.bodyPivot, body: box.body,
        lidPivot: box.lidPivot, lid: box.lid, liner: box.liner, chocoMesh: box.chocoMesh, proxy: box.proxy,
      })),
      windowFlyMesh,
      conveyorGroup,
      windowDoor: conveyorHatch,
      windowProxy: null, // scene-owned eastWindowPickProxy
      windowTargets: [conveyorHatch].filter(Boolean),
      golden,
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
    takeTableBoxVisual,
    getTableBoxState,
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
    getCrateOpenState,
    /* tray / east window (there is no belt any more) */
    getTrayObject,
    getTrayPosition,
    getTrayWorldPosition,
    setTrayPositionVisual,
    setTrayPosition(x, z) { return setTrayPositionVisual(x, z); },
    pourTrayToWindow,
    isTrayPouring,
    getTrayPourState,
    getTrayEdgeWorldPosition,
    isTrayDocked,
    setTrayCount() { return true; },
    getConveyorObject,
    getConveyorPosition() { return getConveyorPourPosition(); },
    getDockPosition() { return getConveyorPourPosition(); },
    getConveyorZone,
    getConveyorBeltPosition,
    getConveyorPourPosition,
    getConveyorDockPosition,
    getBeltPosition() { return getConveyorPourPosition(); },
    getWindowTarget,
    getWindowZone,
    getWindowOpening,
    getWindowDoor() { return conveyorHatch; },
    getWindowProxy() { return sceneWindowPickProxy(); },
    beginConveyorDeposit,
    conveyorDepositVisual: beginConveyorDeposit,
    /* tolerant v0.7.3 dock stubs: the dock/belt are REMOVED, never move the
     * tray to a belt through these (v0.7.5 pours into the window) */
    beginConveyorDockVisual: () => false,
    dockTrayVisual: () => false,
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
  Object.defineProperty(GW.world.rig, "stackMesh", { get() { return stackWrappedMesh; }, configurable: true });
  Object.defineProperty(GW.world.rig, "stackWrappedMesh", { get() { return stackWrappedMesh; }, configurable: true });
  Object.defineProperty(GW.world.rig, "stackBareMesh", { get() { return stackBareMesh; }, configurable: true });
  Object.defineProperty(GW.world.rig, "heldChocoWrappedMesh", { get() { return heldChocoWrappedMesh; }, configurable: true });
  Object.defineProperty(GW.world.rig, "heldChocoBareMesh", { get() { return heldChocoBareMesh; }, configurable: true });
  Object.defineProperty(GW.world.rig, "trayMesh", { get() { return trayMesh; }, configurable: true });
  Object.defineProperty(GW.world.rig, "trayGroup", { get() { return trayGroup; }, configurable: true });
  Object.defineProperty(GW.world.rig, "conveyorObject", { get() { return conveyorGroup; }, configurable: true });
  Object.defineProperty(GW.world.rig, "stackProxies", { get() { return stackProxies.slice(); }, configurable: true });
  Object.defineProperty(GW.world.rig, "boxChocoMeshes", { get() { return tableBoxes.map((box) => box.chocoMesh); }, configurable: true });
})();
