/* OWNER: world-scene — v0.7.7 magic automation visuals + fixed foil detector.
 *
 * docs/17 §8 polish: all magic is refined light motes carrying readable
 * models (no hand props, no mechanical arms):
 *   stage 1  mini chocolate-box carrier hovers at the reserved crate, then
 *            arcs to the table slot on autoBoxPlaced;
 *   stage 2  v0.7.7 "invisible player" line (docs/20 §2.3): the table box is
 *            POURED into a real fixed wrapped heap by the rig (autoPourBox ->
 *            rig.pourBox) and the carrier then lifts ONE wrapped chocolate from
 *            the heap top (event.from), hovers, peels the wrapper away (foil
 *            scraps + warm sparks) and flies the bare chocolate to the output
 *            stack / tray. No box contents are exposed by magic;
 *   stage 3  bare-chocolate carrier flies from stack/tray to the iron window
 *            mouth and vanishes into the hatch.
 * Stage 2 and 3 run concurrently on a small carrier pool.
 *
 * v0.7.6 (docs/19 §5.3): the SAME foil-detector group is hand-held. On the
 * table it keeps the frozen brass/glass/Canvas-dial prop at (2.65, 0.15) with
 * exactly ONE raycast target (invisible proxy, userData.type="detector");
 * setDetectorCarry(state, true) reuses that group as a held prop in the lower
 * right of the view (camera-space (0.28,-0.12,-0.73), dial facing the camera,
 * screen-relative needle from the core golden hint), hides the table proxy and
 * removes it from getInteractables(); stowing eases it back in 220 ms and
 * restores the proxy. No duplicate model, no extra draw call, no save fields.
 *
 * Public API (frozen): init / reset / update / getState / isBusy /
 * getInteractables / getDetectorHint / getDetectorState / setAutomation /
 * onNodeBought / setActionTimeScale / isInitialized / isBuilt / NODES.
 * v0.7.6 additions: setDetectorCarry(state, carried) / isDetectorCarried().
 * v0.7.7: getState() gains stage2 facts (jobPhase/jobStackId/
 * autoCarrierSource/carrierFrom) for scene_probe; the stage-2 carrier source
 * is event.from (heap top) with a fixed-stack fallback.
 */
(() => {
  const GW = window.GW;
  GW.world = GW.world || {};
  const MAT = GW.world.materials || null;
  const TUNING = GW.TUNING || {};
  const LAYOUT = TUNING.layout || {};
  const NODES = { autoPry: "t2-auto-pry", autoUnwrap: "t2-auto-unwrap", autoExport: "t2-auto-export", detector: "t3-detector" };
  const BOX = Object.assign({ w: 0.572, h: 0.35, d: 0.222 }, TUNING.chocolateBox || {});
  const WRAP = Object.assign({ w: 0.182, h: 0.034, d: 0.097 }, TUNING.wrappedChocolate || {});
  const CHOCO = Object.assign({ w: 0.18, h: 0.032, d: 0.095 }, TUNING.chocolate || {});
  const FROZEN = {
    slots: [{ x: -2.65, z: 0.95 }, { x: -1.6, z: 0.95 }, { x: -0.55, z: 0.95 }, { x: 0.5, z: 0.95 }, { x: 1.55, z: 0.95 }],
    topY: 0.95, pileOffsetZ: -0.5,
    tray: { x: 3.35, z: 0.45 }, detector: { x: 2.65, z: 0.15 }, golden: { x: 2.0, z: 0.2 },
    hatch: { x: 7.49, y: 1.45, z: 0.6 }, pile: { x: -5.5, z: -3.0 }, center: { x: 0.4, z: 0.6 },
  };
  const MOTE_CAP = 36;
  const TRAIL_CAP = 64;
  const COCOA = 4;
  const MODEL_SCALE = 1.8;
  const MINI_BOX = 0.34;
  const FLIGHT_DUR = 0.95;
  const UNWRAP_DUR = 0.64;
  const LIFT_END = 0.18;
  const PEEL_END = 0.38;
  const UNWRAP_TRAVEL = 0.58;
  const EXPORT_DUR = 0.68;
  const RISE_END = 0.12;
  const EXPORT_TRAVEL = 0.58;
  const SPARK_CAP = 14;
  const NEAR_METERS = 3;
  const ARROWS = ["\u2191", "\u2197", "\u2192", "\u2198", "\u2193", "\u2199", "\u2190", "\u2196"];
  const num = (value, fallback) => (Number.isFinite(Number(value)) ? Number(value) : fallback);
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const isObject = (value) => !!value && typeof value === "object" && !Array.isArray(value);
  const smoothstep = (value) => {
    const t = clamp(value, 0, 1);
    return t * t * (3 - 2 * t);
  };
  /* v0.7.6 (docs/19 §5.3) handheld pose: position = camera.position +
   * camera.quaternion * CARRY_OFFSET (camera looks down -z); orientation =
   * camera.quaternion * dialQuat^-1 so the dial normal points AT the camera and
   * the dial +y stays screen-up. 240 ms lift / 220 ms stow (docs/19 §4).
   * The Lead tuned the pose after the audit render: the first literal
   * (0.34,-0.30,-0.62) put the dial centre on the bottom frame edge, and the
   * raised variant still projected the base 0.21 NDC below the frame. This
   * lower-right pose (0.791 m from the eye) keeps every detector vertex inside
   * the fov-70 / 16:9 frame while remaining a hand-held tool. */
  const CARRY_OFFSET = { x: 0.28, y: -0.12, z: -0.73 };
  const TIMINGS = TUNING.timings || {};
  const CARRY_MS = num(TIMINGS.detectorCarryMs, 240);
  const STOW_MS = num(TIMINGS.detectorStowMs, 220);
  const IDENTITY_QUAT = { x: 0, y: 0, z: 0, w: 1 };
  /* v0.7.7 (docs/20 §2.3): stage 2 no longer opens the table box contents.
   * The core pours the box into a REAL fixed wrapped heap and the carrier lifts
   * one piece from the heap top. event.from (heap top world point) is the
   * authoritative source; the fallback re-derives the heap top from the data
   * stack (slot match + wrapped) using pile.js' heap pitch (WRAP.h + 0.002,
   * 3x2 per layer) so the magic never depends on the hidden box contents. */
  const HEAP_GRID_X = Math.max(1, Math.floor(num(TUNING.pile && TUNING.pile.grid && TUNING.pile.grid[0], 3)));
  const HEAP_GRID_Z = Math.max(1, Math.floor(num(TUNING.pile && TUNING.pile.grid && TUNING.pile.grid[1], 2)));
  const HEAP_PER_LAYER = HEAP_GRID_X * HEAP_GRID_Z;
  const HEAP_STEP_Y = WRAP.h + 0.002; /* matches pile.js HEAP_STEP_Y */
  const HEAP_TOP_EPS = 0.03; /* pile.js stackHeight() adds 0.03 above the last layer */
  const STAGE2_HOVER_LIFT = 0.12; /* carrier hover above the heap top */
  const STAGE2_AMBIENT_LIFT = 0.4; /* ambient stage-2 carrier above the heap */
  const STAGE2_BOX_HOVER_LIFT = 0.42; /* ambient stage-2 carrier above the box slot */

  const M = {
    built: false, scene: null, elapsed: 0,
    flags: { autoPry: false, autoUnwrap: false, autoExport: false, detector: false },
    nodesKey: "", actionTimeScale: 1,
    reduceMotion: typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    motes: null, trails: null,
    boxCarrier: null, cocoaCarriers: [], sparks: [], sparkSerial: 0,
    stackCache: Object.create(null), counts: { motes: 0, trails: 0 },
    lastInfo: null,
    /* v0.7.7 QA facts for the stage-2 heap workflow (never saved). */
    stage2Facts: { phase: "", stackId: null, slot: null, source: "", heap: null, lastFrom: null, lastTo: null, lastSource: "", ambient: null },
    detector: {
      group: null, proxy: null, glassMesh: null, dialMesh: null, needlePivot: null, dialQuat: null, dialQuatInv: null,
      needleMesh: null, needleMaterial: null, needleAngle: 0, needleScreenAngle: 0,
      targetBearing: 0, targetDistance: null, targetKnown: false, hasTarget: false, sparkUntil: 0,
      /* v0.7.6 carry state (never saved): carried/mode + lift/stow blends. */
      carried: false, mode: "table", carryT: 0, carryBlend: 0, carrySettled: false,
      stowT: 0, stowBlend: 0, carryFrom: null, stowFrom: null, tablePose: null,
      carryPose: { x: CARRY_OFFSET.x, y: CARRY_OFFSET.y, z: CARRY_OFFSET.z },
      heldQuat: null,
    },
  };
  const dummy = new THREE.Object3D();
  const colorScratch = new THREE.Color();
  const quatScratch = new THREE.Quaternion();
  const quatScratchB = new THREE.Quaternion();
  const quatScratchC = new THREE.Quaternion();
  const eulerScratch = new THREE.Euler();
  const cameraPosScratch = new THREE.Vector3();
  const carryPosScratch = new THREE.Vector3();
  const zAxis = new THREE.Vector3(0, 0, 1);

  /* ------------------------- procedural helpers ------------------------------ */
  const geo = (name, args) => (MAT && typeof MAT[name] === "function" ? MAT[name].apply(null, args) : (() => {
    if (name === "box") return new THREE.BoxGeometry(args[0], args[1], args[2]);
    if (name === "plane") return new THREE.PlaneGeometry(args[0], args[1]);
    if (name === "torus") return new THREE.TorusGeometry(args[0], args[1], 8, 20);
    if (name === "cylinder") return new THREE.CylinderGeometry(args[0], args[1], args[2], args[3] || 8);
    return new THREE.SphereGeometry(args[0], args[1] || 10, Math.max(6, (args[1] || 10) - 2));
  })());
  const boxGeo = (w, h, d) => geo("box", [w, h, d]);
  const planeGeo = (w, h) => geo("plane", [w, h]);
  const torusGeo = (r, tube) => geo("torus", [r, tube]);
  const cylinderGeo = (a, b, h, s) => geo("cylinder", [a, b, h, s]);
  const sphereGeo = (r, s) => geo("sphere", [r, s]);
  const materialOf = (name, fallback) => {
    try {
      const material = MAT && typeof MAT.get === "function" ? MAT.get(name) : null;
      if (material) return material;
    } catch (error) { /* fallback */ }
    return new THREE.MeshLambertMaterial({ color: fallback === undefined ? 0x6b3f24 : fallback });
  };
  const glowTexture = () => { try { return MAT && typeof MAT.texture === "function" ? MAT.texture("glow") : null; } catch (error) { return null; } };
  const mesh = (geometry, material, name) => {
    const object = new THREE.Mesh(geometry, material);
    object.name = name || "";
    object.raycast = () => {};
    return object;
  };
  const particleMaterial = () => new THREE.MeshBasicMaterial({
    color: 0xffffff, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false,
  });
  const spotOf = (source, fallback) => ({ x: num(source && source.x, fallback.x), z: num(source && source.z, fallback.z) });
  const lerpPoint = (from, to, progress, arc) => ({
    x: from.x + (to.x - from.x) * progress,
    y: from.y + (to.y - from.y) * progress + (arc || 0),
    z: from.z + (to.z - from.z) * progress,
  });

  /* ----------------------------- layout reads -------------------------------- */
  function tableTop() {
    const world = GW.world || {};
    return typeof world.tableTopY === "number" ? world.tableTopY : num(LAYOUT.table && LAYOUT.table.topY, FROZEN.topY);
  }
  let cachedSlots = null;
  function tableSlots() {
    if (cachedSlots) return cachedSlots;
    const world = GW.world || {};
    let source = Array.isArray(world.tableSlots) && world.tableSlots.length === 5 ? world.tableSlots : null;
    if (!source && LAYOUT.table && Array.isArray(LAYOUT.table.boxSlots) && LAYOUT.table.boxSlots.length === 5) source = LAYOUT.table.boxSlots;
    cachedSlots = (source || FROZEN.slots).map((slot) => ({ x: num(slot.x, 0), z: num(slot.z, 0) }));
    return cachedSlots;
  }
  function slotPosition(slot) {
    const slots = tableSlots();
    const entry = slots[Number.isInteger(slot) ? clamp(slot, 0, slots.length - 1) : 0] || FROZEN.slots[0];
    return { x: entry.x, y: tableTop(), z: entry.z };
  }
  function stackFromSlot(slot) {
    const pos = slotPosition(slot);
    return { x: pos.x, y: pos.y + 0.12, z: pos.z + num(LAYOUT.table && LAYOUT.table.pileOffset && LAYOUT.table.pileOffset.z, FROZEN.pileOffsetZ) };
  }
  function trayPosition(data) {
    const tray = data && isObject(data.tray) ? data.tray : {};
    const home = (LAYOUT.table && LAYOUT.table.tray) || FROZEN.tray;
    return spotOf({ x: num(tray.x, home.x), z: num(tray.z, home.z) }, FROZEN.tray);
  }
  function pileAnchor() {
    const origin = (LAYOUT.pile && LAYOUT.pile.origin) || FROZEN.pile;
    return Object.assign(spotOf(origin, FROZEN.pile), { y: 0 });
  }
  function detectorSpot() { return spotOf((GW.world || {}).detectorSpot || LAYOUT.detector || FROZEN.detector, FROZEN.detector); }
  function goldenSpot() { return spotOf((GW.world || {}).goldenSpot || LAYOUT.goldenSpot || FROZEN.golden, FROZEN.golden); }
  function tableCenter() { return spotOf((LAYOUT.table && LAYOUT.table.center) || FROZEN.center, FROZEN.center); }
  /* docs/17 §3: the east iron window mouth is the export target. */
  function windowMouth() {
    const world = GW.world || {};
    let supplied = null;
    if (typeof world.getWindowMouth === "function") {
      try { supplied = world.getWindowMouth(); } catch (error) { supplied = null; }
    }
    const hatch = isObject(world.hatch) ? world.hatch : (LAYOUT.conveyor && LAYOUT.conveyor.hatch) || {};
    const mouth = supplied && Number.isFinite(Number(supplied.x)) ? supplied
      : isObject(hatch.windowMouth) && Number.isFinite(Number(hatch.windowMouth.x)) ? hatch.windowMouth : null;
    if (mouth) return { x: Number(mouth.x), y: num(mouth.y, FROZEN.hatch.y), z: num(mouth.z, FROZEN.hatch.z), inward: Number(mouth.x) + 0.16 };
    const x = num(hatch.x, FROZEN.hatch.x) - 0.28;
    return { x, y: num(hatch.y, FROZEN.hatch.y) - 0.1, z: num(hatch.z, FROZEN.hatch.z), inward: x + 0.16 };
  }
  function cratePosition(crate) {
    const rig = GW.world.rig;
    if (Number.isInteger(crate) && rig && typeof rig.getCrateCell === "function") {
      try {
        const cell = rig.getCrateCell(crate);
        if (cell && Number.isFinite(Number(cell.x))) return { x: Number(cell.x), y: num(cell.y, 0.8) + 0.18, z: Number(cell.z) };
      } catch (error) { /* pile anchor fallback */ }
    }
    const anchor = pileAnchor();
    const index = Number.isInteger(crate) ? crate : 0;
    return { x: anchor.x + 0.7 + (index % 6) * 0.18, y: 1 + (index % 4) * 0.2, z: anchor.z + ((index * 0.37) % 6.4) };
  }
  function trayAnchor(state) {
    const tray = trayPosition(dataOf(state));
    return { x: tray.x, y: tableTop() + 0.16, z: tray.z };
  }
  function stackFromData(state, stackId) {
    const data = dataOf(state);
    const record = Number.isInteger(stackId) && data && Array.isArray(data.stacks) ? data.stacks[stackId] : null;
    let found = record && Number.isFinite(Number(record.x)) && Number.isFinite(Number(record.z)) ? { x: Number(record.x), z: Number(record.z) } : null;
    const rig = Number.isInteger(stackId) && stackId >= 0 ? GW.world.rig : null;
    if (!found && rig && typeof rig.getStackState === "function") {
      try {
        const stack = rig.getStackState(stackId);
        if (stack && Number.isFinite(Number(stack.x))) found = { x: Number(stack.x), z: Number(stack.z) };
      } catch (error) { /* cache fallback */ }
    }
    if (!found && Number.isInteger(stackId)) found = M.stackCache[stackId] || null;
    return found ? { x: found.x, y: tableTop() + 0.12, z: found.z } : null;
  }
  function outputPosition(output, slot, state) {
    const source = isObject(output) ? output : {};
    if (source.kind !== "stack" || !Number.isInteger(source.stackId)) return trayAnchor(state);
    return stackFromData(state, source.stackId) || stackFromSlot(slot);
  }
  function sourcePosition(source, state) {
    if (!isObject(source)) return stackFromSlot(0);
    if (source.kind === "tray") return trayAnchor(state);
    return stackFromData(state, source.stackId) || stackFromSlot(0);
  }

  /* ------------------------------ state helpers ------------------------------ */
  const dataOf = (state) => (state && isObject(state.data) ? state.data : null);
  function nodeList(state) {
    const data = dataOf(state);
    if (data && Array.isArray(data.nodes)) return data.nodes;
    return state && Array.isArray(state.nodes) ? state.nodes : [];
  }
  function detectorOwned(state) {
    const data = dataOf(state);
    return !!(data && data.detectorOwned === true) || nodeList(state).indexOf(NODES.detector) >= 0;
  }
  function syncFlags(state) {
    const nodes = nodeList(state);
    const key = nodes.join(",");
    const next = {
      autoPry: nodes.indexOf(NODES.autoPry) >= 0,
      autoUnwrap: nodes.indexOf(NODES.autoUnwrap) >= 0,
      autoExport: nodes.indexOf(NODES.autoExport) >= 0,
      detector: detectorOwned(state),
    };
    if (key !== M.nodesKey) {
      M.nodesKey = key;
      if (next.detector && !M.flags.detector) M.detector.sparkUntil = M.elapsed + 0.9;
    }
    M.flags = next;
    return next;
  }
  const anyAuto = () => M.flags.autoPry || M.flags.autoUnwrap || M.flags.autoExport;
  const coreGolden = () => (GW.core && GW.core.golden && typeof GW.core.golden === "object" ? GW.core.golden : null);
  function popcountOf(bits) {
    if (typeof bits !== "string" || !bits) return 0;
    if (GW.core && GW.core.stacks && typeof GW.core.stacks.popcount === "function") {
      try { return Math.max(0, Math.floor(Number(GW.core.stacks.popcount(bits)) || 0)); } catch (error) { /* hex fallback */ }
    }
    let count = 0;
    for (const character of bits) {
      const value = parseInt(character, 16);
      if (Number.isFinite(value)) for (let bit = 0; bit < 4; bit += 1) if (value & (1 << bit)) count += 1;
    }
    return count;
  }
  /* -------------------- v0.7.7 stage-2 heap geometry ------------------------- */
  /* The fixed wrapped heap is a REAL data stack (core pourBox writes it); magic
   * only reads its x/z and derives a visual height from the remaining bits so
   * the carrier starts at the heap top. pile.js floors the pieces on the table
   * top at WRAP.h/2, then HEAP_STEP_Y per layer with HEAP_PER_LAYER per layer. */
  function heapLayerCount(count) {
    const clamped = clamp(Math.floor(num(count, 0)), 1, 60);
    return Math.max(1, Math.ceil(clamped / HEAP_PER_LAYER));
  }
  function heapHeightOf(count) {
    return heapLayerCount(count) * HEAP_STEP_Y + HEAP_TOP_EPS;
  }
  function heapTopYOf(count) {
    /* docs/20 §2.3: heap-top world point = stack position + layer height + 0.03;
     * identical to core.state heapTopPosition(), so a missing event.from still
     * yields the same source the core would report. */
    return tableTop() + heapHeightOf(count);
  }
  /* Resolve the fixed wrapped stack for a stage-2 job: explicit stackId first,
   * then the wrapped stack whose slot matches the job/box slot. Never touches a
   * golden stack (docs/20 §3 protection: only the player unwraps those). */
  function fixedWrappedStack(state, slot, stackId) {
    const data = dataOf(state) || {};
    const stacks = Array.isArray(data.stacks) ? data.stacks : [];
    const wantedSlot = Number.isInteger(slot) ? slot : null;
    let index = Number.isInteger(stackId) && stackId >= 0 && stackId < stacks.length ? stackId : -1;
    let stack = index >= 0 ? stacks[index] : null;
    if (!stack || stack.wrapped !== true || Number.isInteger(stack.goldenBit)) {
      stack = null;
      index = -1;
      for (let i = 0; i < stacks.length; i += 1) {
        const entry = stacks[i];
        if (!entry || entry.wrapped !== true || Number.isInteger(entry.goldenBit)) continue;
        if (wantedSlot !== null && entry.slot !== wantedSlot) continue;
        stack = entry;
        index = i;
        break;
      }
    }
    if (!stack) return null;
    const count = popcountOf(stack.remaining) || Math.max(0, Math.floor(num(stack.count, 0)));
    const height = heapHeightOf(count);
    return {
      stackId: index,
      slot: Number.isInteger(stack.slot) ? stack.slot : wantedSlot,
      x: num(stack.x, 0),
      z: num(stack.z, 0),
      y: tableTop(),
      count,
      layers: heapLayerCount(count),
      height,
      topY: heapTopYOf(count),
      hoverY: heapTopYOf(count) + STAGE2_HOVER_LIFT,
      ambientY: tableTop() + height + STAGE2_AMBIENT_LIFT,
      wrapped: true,
      auto: stack.auto === true,
    };
  }
  /* Source point for one unwrap piece: core supplies event.from = heap top
   * world point (docs/20 §2.3); fall back to the derived heap top, then to the
   * v0.7.6 tolerant "out of the table box" source. */
  function stage2PieceSource(state, event) {
    const record = isObject(event) ? event : {};
    const slot = Number.isInteger(record.slot) ? record.slot : null;
    const stackId = Number.isInteger(record.stackId) ? record.stackId : null;
    const heap = fixedWrappedStack(state, slot, stackId);
    const supplied = isObject(record.from) ? record.from : null;
    if (supplied && Number.isFinite(Number(supplied.x)) && Number.isFinite(Number(supplied.z))) {
      return {
        kind: "heap",
        stackId: heap ? heap.stackId : stackId,
        heap,
        from: {
          x: Number(supplied.x),
          y: num(supplied.y, heap ? heap.topY : tableTop() + HEAP_TOP_EPS),
          z: Number(supplied.z),
        },
      };
    }
    if (heap) return { kind: "heap", stackId: heap.stackId, heap, from: { x: heap.x, y: heap.topY, z: heap.z } };
    /* v0.7.6 tolerant fallback: old box-relative piece source. */
    const box = slotPosition(slot === null ? 0 : slot);
    return { kind: "box", stackId: null, heap: null, from: { x: box.x, y: box.y + 0.14, z: box.z } };
  }

  function automationInfo(state) {
    const data = dataOf(state) || {};
    const automation = isObject(data.automation) ? data.automation : {};
    const reservations = Array.isArray(automation.reservations) ? automation.reservations : [];
    const jobs = Array.isArray(automation.jobs) ? automation.jobs : [];
    const reserved = reservations.find((entry) => isObject(entry) && entry.kind === "crate" && Number.isInteger(entry.crate)) || null;
    const persistedJob = jobs.find((entry) => isObject(entry) && Number(entry.stage) === 2 && Number.isInteger(entry.slot)) || null;
    let status = null;
    if (GW.core && GW.core.automation && typeof GW.core.automation.status === "function") {
      try { status = GW.core.automation.status(state); } catch (error) { status = null; }
    }
    const statusJob = status && isObject(status.job) ? status.job : null;
    /* v0.7.7 job shape {stage:2,slot,phase:"pour"|"unwrap",stackId,waitMs};
     * v0.7.6 {stage:2,slot} is tolerated (phase inferred from the data stack). */
    const job = statusJob || persistedJob || null;
    const jobSlot = job && Number.isInteger(job.slot) ? job.slot : null;
    const stacks = Array.isArray(data.stacks) ? data.stacks : [];
    for (let index = 0; index < stacks.length; index += 1) {
      const stack = stacks[index];
      if (stack && Number.isFinite(Number(stack.x)) && Number.isFinite(Number(stack.z))) M.stackCache[index] = { x: Number(stack.x), z: Number(stack.z) };
    }
    let bareStack = null;
    for (const stack of stacks) {
      if (!stack || stack.wrapped === true || Number.isInteger(stack.goldenBit)) continue;
      if (popcountOf(stack.remaining) > 0) { bareStack = stack; break; }
    }
    const jobStackId = job && Number.isInteger(job.stackId) ? job.stackId : null;
    const heap = jobSlot !== null ? fixedWrappedStack(state, jobSlot, jobStackId) : null;
    let phase = job && typeof job.phase === "string" ? job.phase : "";
    if (!phase && persistedJob && typeof persistedJob.phase === "string") phase = persistedJob.phase;
    if (!phase) phase = heap ? "unwrap" : jobSlot !== null ? "pour" : "";
    let source = "";
    let carrierSource = null;
    if (phase === "unwrap" && heap) {
      source = "heap";
      carrierSource = { kind: "heap", stackId: heap.stackId, x: heap.x, y: heap.topY, z: heap.z };
    } else if (phase === "pour" && jobSlot !== null) {
      const box = slotPosition(jobSlot);
      source = "box";
      carrierSource = { kind: "box", slot: jobSlot, x: box.x, y: box.y + STAGE2_BOX_HOVER_LIFT, z: box.z };
    }
    const ambientTarget = source === "heap"
      ? { kind: "heap", stackId: heap.stackId, x: heap.x, y: heap.ambientY, z: heap.z }
      : source === "box" && jobSlot !== null
        ? { kind: "box", slot: jobSlot, x: carrierSource.x, y: carrierSource.y, z: carrierSource.z }
        : null;
    M.stage2Facts.phase = phase;
    M.stage2Facts.stackId = heap ? heap.stackId : jobStackId;
    M.stage2Facts.slot = jobSlot;
    M.stage2Facts.source = source;
    M.stage2Facts.heap = heap;
    return {
      reservedCrate: reserved ? reserved.crate : null,
      reservedSlot: reserved && Number.isInteger(reserved.slot) ? reserved.slot : null,
      jobSlot,
      job,
      jobPhase: phase,
      jobStackId: heap ? heap.stackId : jobStackId,
      jobStack: heap,
      autoCarrierSource: source,
      carrierSource,
      ambientTarget,
      bareStack, status,
      paused: !!(status && status.paused) || !!(isObject(data.golden) && data.golden.state === "revealed"),
    };
  }
  function playerPose(player) {
    let source = isObject(player) ? player : null;
    if (!source) source = isObject(GW.world && GW.world.camera) ? GW.world.camera : null;
    const position = source && isObject(source.position) ? source.position : source || {};
    let yaw = source && Number.isFinite(Number(source.yaw)) ? Number(source.yaw) : null;
    if (yaw === null && source && isObject(source.rotation) && Number.isFinite(Number(source.rotation.y))) yaw = Number(source.rotation.y);
    if (yaw === null && GW.world && typeof GW.world.getView === "function") {
      try {
        const view = GW.world.getView();
        if (view && Number.isFinite(Number(view.yaw))) yaw = Number(view.yaw);
      } catch (error) { /* keep default */ }
    }
    return { x: num(position.x, 0.9), y: num(position.y, 1.6), z: num(position.z, -1.9), yaw: num(yaw, Math.PI) };
  }
  /* ----------------------- v0.7.6 camera / hand pose ------------------------- */
  /* The carried detector follows the LIVE world camera (GW.world.camera), the
   * same source drag.js uses for the tray hand-carry pose.  View yaw/pitch are
   * canonically mirrored by interaction.applyView -> GW.world.setView. */
  function cameraWorld() {
    const cam = GW.world && GW.world.camera;
    return cam && isObject(cam.position) ? cam : null;
  }
  function cameraQuaternion(cam, target) {
    const source = cam || cameraWorld();
    if (source && source.quaternion && typeof source.quaternion.copy === "function") {
      target.copy(source.quaternion);
      return target;
    }
    let view = null;
    if (GW.world && typeof GW.world.getView === "function") {
      try { view = GW.world.getView(); } catch (error) { view = null; }
    }
    eulerScratch.set(num(view && view.pitch, 0), num(view && view.yaw, Math.PI), 0, "YXZ");
    target.setFromEuler(eulerScratch);
    return target;
  }
  /* Player pose handed to core.golden.hint so the carried needle bearing is the
   * same screen-relative bearing the HUD arrow uses. */
  function cameraPoseForHint(cam) {
    const source = cam || cameraWorld();
    if (!source) return playerPose(null);
    const quaternion = cameraQuaternion(source, quatScratchC);
    eulerScratch.setFromQuaternion(quaternion, "YXZ");
    return {
      x: num(source.position.x, 0.9),
      y: num(source.position.y, 1.6),
      z: num(source.position.z, -1.9),
      yaw: num(eulerScratch.y, playerPose(null).yaw),
    };
  }
  /* Lower-right carried pose: writes the target world position/quaternion into
   * the supplied vectors (both are module scratch objects in updateDetector). */
  function handTargetPose(cam, positionTarget, quaternionTarget) {
    const source = cam || cameraWorld();
    if (!source || !positionTarget || !quaternionTarget || !M.detector.dialQuatInv) return false;
    const quaternion = cameraQuaternion(source, quatScratchB);
    const motion = M.reduceMotion ? 0 : 1;
    carryPosScratch.set(
      CARRY_OFFSET.x + Math.sin(M.elapsed * 1.7) * 0.008 * motion,
      CARRY_OFFSET.y + Math.sin(M.elapsed * 2.3) * 0.01 * motion,
      CARRY_OFFSET.z
    ).applyQuaternion(quaternion);
    positionTarget.copy(source.position).add(carryPosScratch);
    /* dial normal -> camera; dial +y -> screen +y (docs/19 §5.3). */
    quaternionTarget.copy(quaternion).multiply(M.detector.dialQuatInv);
    return true;
  }
  function detectorPoseSnapshot(object) {
    if (!object) return null;
    return {
      position: { x: object.position.x, y: object.position.y, z: object.position.z },
      quaternion: { x: object.quaternion.x, y: object.quaternion.y, z: object.quaternion.z, w: object.quaternion.w },
    };
  }
  function applyDetectorTablePose() {
    const detector = M.detector;
    const table = detector.tablePose;
    if (!detector.group || !table) return;
    detector.group.position.set(table.x, table.y, table.z);
    detector.group.quaternion.set(IDENTITY_QUAT.x, IDENTITY_QUAT.y, IDENTITY_QUAT.z, IDENTITY_QUAT.w);
    detector.group.visible = !!M.flags.detector;
  }

  function bearingTo(eye, target) {
    const dx = target.x - eye.x;
    const dz = target.z - eye.z;
    if (Math.hypot(dx, dz) < 1e-9) return 0;
    return Math.atan2(dx * Math.cos(eye.yaw) + dz * -Math.sin(eye.yaw), dx * -Math.sin(eye.yaw) + dz * -Math.cos(eye.yaw));
  }
  function arrowForBearing(bearing) {
    const index = ((Math.round(bearing / (Math.PI / 4)) % 8) + 8) % 8;
    return { arrow: ARROWS[index], arrowIndex: index };
  }
  function goldenTarget(state) {
    const source = dataOf(state) || state;
    const golden = coreGolden();
    if (!golden) return null;
    for (const name of ["detectorTarget", "positionOf"]) {
      if (typeof golden[name] !== "function") continue;
      try {
        const target = golden[name](source);
        if (target && Number.isFinite(Number(target.x)) && Number.isFinite(Number(target.z))) {
          return { x: Number(target.x), y: num(target.y, tableTop() + 0.05), z: Number(target.z) };
        }
      } catch (error) { /* next resolver */ }
    }
    return null;
  }

  /* -------------------------- light mote / trail pools ------------------------ */
  function makePool(geometry, capacity, name) {
    const object = new THREE.InstancedMesh(geometry, particleMaterial(), capacity);
    object.name = name;
    object.count = 0;
    object.visible = false;
    object.frustumCulled = false;
    object.raycast = () => {};
    object.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < capacity; i += 1) {
      colorScratch.set(0xffffff);
      object.setColorAt(i, colorScratch);
      dummy.position.set(0, -80, 0);
      dummy.scale.setScalar(0.001);
      dummy.updateMatrix();
      object.setMatrixAt(i, dummy.matrix);
    }
    object.instanceMatrix.needsUpdate = true;
    if (object.instanceColor) object.instanceColor.needsUpdate = true;
    M.scene.add(object);
    return object;
  }
  function writeParticles(object, entries) {
    if (!object) return 0;
    const count = Math.min(entries.length, object.instanceMatrix.count);
    for (let i = 0; i < count; i += 1) {
      const entry = entries[i];
      dummy.position.set(entry.x, entry.y, entry.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(Math.max(0.001, entry.s === undefined ? 0.04 : entry.s));
      dummy.updateMatrix();
      object.setMatrixAt(i, dummy.matrix);
      colorScratch.set(entry.color === undefined ? 0xffffff : entry.color);
      object.setColorAt(i, colorScratch);
    }
    object.count = count;
    object.visible = count > 0;
    object.instanceMatrix.needsUpdate = true;
    if (object.instanceColor) object.instanceColor.needsUpdate = true;
    return count;
  }
  function makeNucleus(color, scale) {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTexture() || undefined, color, transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, opacity: 0.9, fog: false, toneMapped: false,
    }));
    sprite.scale.set(scale, scale, 1);
    sprite.renderOrder = 6;
    sprite.raycast = () => {};
    return sprite;
  }

  /* ------------------------------ carrier models ----------------------------- */
  function makeCarrier(kind, index) {
    const group = new THREE.Group();
    group.name = kind === "box" ? "magicCarrierBox" : "magicCarrierCocoa" + index;
    group.visible = false;
    group.raycast = () => {};
    M.scene.add(group);
    return { kind, index, group, active: false, ambient: false, beat: null, trail: [], nucleus: null };
  }
  function buildCarrierModels() {
    const box = makeCarrier("box", 0);
    const dims = { w: BOX.w * MINI_BOX, h: BOX.h * MINI_BOX, d: BOX.d * MINI_BOX };
    const bodyMaterial = materialOf("chocolateBox", 0xe6d9bb);
    const bodyGeometry = boxGeo(dims.w, dims.h, dims.d);
    box.dims = dims;
    box.body = mesh(bodyGeometry, bodyMaterial, "carrierBoxBody");
    box.body.position.y = dims.h / 2;
    box.lid = mesh(boxGeo(dims.w, dims.h * 0.16, dims.d), bodyMaterial, "carrierBoxLid");
    box.lid.position.set(0, dims.h * 1.08, -dims.d * 0.08);
    box.lid.rotation.x = -0.3;
    if (MAT && typeof MAT.edgesOf === "function" && typeof MAT.outlineMaterial === "function") {
      try {
        box.rim = new THREE.LineSegments(MAT.edgesOf(bodyGeometry), MAT.outlineMaterial());
        box.rim.name = "carrierBoxRim";
        box.rim.position.copy(box.body.position);
        box.rim.raycast = () => {};
      } catch (error) { box.rim = null; }
    }
    box.group.add(box.body, box.lid);
    if (box.rim) box.group.add(box.rim);
    box.nucleus = makeNucleus(0xffd76a, 0.3);
    box.nucleus.position.y = dims.h * 0.5;
    box.group.add(box.nucleus);
    M.boxCarrier = box;
    const wrappedMaterial = materialOf("wrappedChocolate", 0x8f98a4);
    const bareMaterial = materialOf("chocolate", 0x3a2216);
    const foilMaterials = [materialOf("foil", 0xc8cfd9), materialOf("foilBright", 0xe8edf3)];
    for (let index = 0; index < COCOA; index += 1) {
      const carrier = makeCarrier("cocoa", index);
      carrier.wrapped = mesh(boxGeo(WRAP.w * MODEL_SCALE, WRAP.h * MODEL_SCALE, WRAP.d * MODEL_SCALE), wrappedMaterial, "carrierWrappedChocolate" + index);
      carrier.bare = mesh(boxGeo(CHOCO.w * MODEL_SCALE, CHOCO.h * MODEL_SCALE, CHOCO.d * MODEL_SCALE), bareMaterial, "carrierBareChocolate" + index);
      carrier.wrapped.position.y = 0.02;
      carrier.bare.position.y = 0.02;
      carrier.bare.visible = false;
      carrier.scraps = [0, 1].map((scrap) => {
        const piece = mesh(boxGeo(0.06, 0.004, 0.045), foilMaterials[scrap], "carrierFoilScrap" + index + "_" + scrap);
        piece.visible = false;
        carrier.group.add(piece);
        return piece;
      });
      carrier.nucleus = makeNucleus(0xffe3a0, 0.24);
      carrier.nucleus.position.y = 0.06;
      carrier.group.add(carrier.wrapped, carrier.bare, carrier.nucleus);
      M.cocoaCarriers.push(carrier);
    }
  }

  /* ------------------------------ detector model ----------------------------- */
  function buildDetector() {
    const top = tableTop();
    const spot = detectorSpot();
    const group = new THREE.Group();
    group.name = "foilDetector";
    group.userData.type = "detector";
    group.userData.id = "detector";
    group.position.set(spot.x, top, spot.z);
    group.visible = false;
    group.raycast = () => {};
    const steelDark = materialOf("steelDark", 0x545b60);
    const brass = materialOf("brass", 0xb98a48);
    const add = (geometry, material, position, name) => {
      const object = mesh(geometry, material, name);
      object.position.set(position[0], position[1], position[2]);
      object.userData.type = "detector";
      group.add(object);
      return object;
    };
    [
      [boxGeo(0.3, 0.03, 0.24), steelDark, [0, 0.015, 0], "detectorBase"],
      [boxGeo(0.26, 0.1, 0.2), brass, [0, 0.085, 0], "detectorHousing"],
      [boxGeo(0.27, 0.014, 0.21), steelDark, [0, 0.14, 0], "detectorLid"],
      [cylinderGeo(0.018, 0.022, 0.05, 8), brass, [0.15, 0.075, 0.02], "detectorKnob"],
      [boxGeo(0.06, 0.016, 0.02), steelDark, [-0.1, 0.148, -0.06], "detectorSetting"],
    ].forEach((part) => add(part[0], part[1], part[2], part[3]));
    const dialQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2 - 0.35, 0, 0, "XYZ"));
    const dialPos = new THREE.Vector3(0, 0.158, -0.022);
    const normal = new THREE.Vector3(0, Math.cos(0.35), -Math.sin(0.35));
    const dialMesh = add(planeGeo(1, 1), materialOf("detectorDial", 0xe8dcbc), [0, 0, 0], "detectorDialMesh");
    dialMesh.position.copy(dialPos);
    dialMesh.quaternion.copy(dialQuat);
    dialMesh.scale.set(0.19, 0.16, 1);
    const glassMesh = add(planeGeo(1, 1), materialOf("detectorGlass", 0xcfe4ff), [0, 0, 0], "detectorGlassDome");
    glassMesh.position.copy(dialPos).addScaledVector(normal, 0.012);
    glassMesh.quaternion.copy(dialQuat);
    glassMesh.scale.set(0.21, 0.18, 1);
    glassMesh.renderOrder = 3;
    const bezel = add(torusGeo(0.5, 0.04), brass, [0, 0, 0], "detectorBezel");
    bezel.position.copy(dialPos).addScaledVector(normal, 0.004);
    bezel.quaternion.copy(dialQuat);
    bezel.scale.set(0.42, 0.36, 1);
    const pivot = new THREE.Group();
    pivot.name = "detectorNeedlePivot";
    pivot.userData.type = "detector";
    pivot.position.copy(dialPos).addScaledVector(normal, 0.008);
    pivot.quaternion.copy(dialQuat);
    const needle = mesh(boxGeo(0.006, 0.09, 0.004), new THREE.MeshBasicMaterial({ color: 0xff5a3c, toneMapped: false }), "detectorNeedle");
    needle.position.set(0, 0.045, 0.002);
    needle.userData.type = "detector";
    pivot.add(needle);
    const cap = mesh(cylinderGeo(0.014, 0.014, 0.008, 8), brass, "detectorNeedleCap");
    cap.rotation.x = Math.PI / 2;
    cap.position.set(0, 0, 0.004);
    cap.userData.type = "detector";
    pivot.add(cap);
    group.add(pivot);
    M.scene.add(group);
    Object.assign(M.detector, {
      group, glassMesh, dialMesh, needlePivot: pivot, dialQuat,
      /* v0.7.6: inverse dial frame for the carried "dial faces the camera"
       * orientation, needle material for the NEAR glow, and the frozen table
       * pose the stow animation eases back to (same group, reused model). */
      dialQuatInv: new THREE.Quaternion().copy(dialQuat).invert(),
      needleMesh: needle,
      needleMaterial: needle.material,
      tablePose: { x: spot.x, y: top, z: spot.z, position: { x: spot.x, y: top, z: spot.z }, quaternion: { x: 0, y: 0, z: 0, w: 1 } },
    });
    const proxy = mesh(boxGeo(0.34, 0.24, 0.3), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, visible: false }), "detectorTarget");
    proxy.position.set(spot.x, top + 0.13, spot.z);
    Object.assign(proxy.userData, { type: "detector", id: "detector", kind: "detector", draggable: false });
    proxy.visible = false;
    M.scene.add(proxy);
    M.detector.proxy = proxy;
  }
  function build() {
    if (M.built || !M.scene) return false;
    M.built = true;
    M.motes = makePool(sphereGeo(0.5, 10), MOTE_CAP, "magicMotes");
    M.trails = makePool(sphereGeo(0.5, 8), TRAIL_CAP, "magicTrails");
    buildCarrierModels();
    buildDetector();
    return true;
  }

  /* ------------------------------ sparks / events ---------------------------- */
  function spawnSparks(kind, position, count, color, spread) {
    if (!M.built) return;
    M.sparks.push({
      kind, x: num(position && position.x, 0), y: num(position && position.y, 0), z: num(position && position.z, 0),
      t: 0, dur: kind === "gold" ? 1.15 : kind === "foil" ? 0.5 : 0.6,
      count: Math.max(2, Math.floor(num(count, 6))), color: color === undefined ? 0xffd76a : color,
      spread: num(spread, 0.22), serial: M.sparkSerial += 1,
    });
    if (M.sparks.length > SPARK_CAP) M.sparks.shift();
  }
  function updateSparks(dt) {
    for (let i = M.sparks.length - 1; i >= 0; i -= 1) {
      M.sparks[i].t += dt;
      if (M.sparks[i].t >= M.sparks[i].dur) M.sparks.splice(i, 1);
    }
  }
  function carrierTrail(carrier, color) {
    carrier.trail.unshift({ x: carrier.group.position.x, y: carrier.group.position.y, z: carrier.group.position.z, color });
    if (carrier.trail.length > 6) carrier.trail.pop();
  }
  function resetCarrierModels(carrier) {
    carrier.group.visible = true;
    carrier.group.rotation.set(0, 0, 0);
    carrier.group.scale.setScalar(1);
    carrier.nucleus.material.opacity = 0.9;
    if (carrier.kind === "box") {
      carrier.body.visible = true;
      carrier.lid.visible = true;
      if (carrier.rim) carrier.rim.visible = true;
      carrier.lid.rotation.x = -0.3;
      return;
    }
    carrier.wrapped.visible = true;
    carrier.wrapped.rotation.set(0, 0, 0);
    carrier.wrapped.scale.setScalar(1);
    carrier.bare.visible = false;
    carrier.bare.scale.setScalar(1);
    for (const scrap of carrier.scraps) {
      scrap.visible = false;
      scrap.scale.setScalar(1);
      scrap.position.set(0, 0.02, 0);
    }
  }
  function finishCarrier(carrier) {
    carrier.beat = null;
    carrier.ambient = false;
    carrier.active = false;
    carrier.trail.length = 0;
    carrier.group.visible = false;
  }
  function hideCarrier(carrier) {
    if (carrier.beat) return;
    carrier.ambient = false;
    carrier.group.visible = false;
  }
  function allocateCocoaCarrier() {
    const free = M.cocoaCarriers.find((carrier) => !carrier.beat && !carrier.ambient);
    if (free) return free;
    const idle = M.cocoaCarriers.find((carrier) => !carrier.beat);
    if (idle) { idle.ambient = false; return idle; }
    return M.cocoaCarriers.reduce((oldest, carrier) => (carrier.beat.t > oldest.beat.t ? carrier : oldest), M.cocoaCarriers[0]);
  }
  function carrierBeat(carrier, beat) {
    resetCarrierModels(carrier);
    carrier.ambient = false;
    carrier.active = true;
    carrier.beat = beat;
  }
  function handleEvent(state, event) {
    if (!event || typeof event.type !== "string") return;
    const type = event.type;
    if (type === "autoPryDone") { spawnSparks("cool", cratePosition(event.crate), 7, 0xa9d8ff, 0.26); return; }
    if (type === "autoBoxPlaced") {
      if (!M.boxCarrier) return;
      const to = slotPosition(event.slot);
      const from = cratePosition(event.crate);
      carrierBeat(M.boxCarrier, { kind: "flight", t: 0, dur: FLIGHT_DUR, from, to: { x: to.x, y: to.y + 0.16, z: to.z }, slot: event.slot });
      spawnSparks("warm", from, 5, 0xffd76a, 0.22);
      return;
    }
    if (type === "autoUnwrapPiece") {
      /* v0.7.7 (docs/20 §2.3): lift from the poured heap top, hover, peel, then
       * fly the bare chocolate to the output stack/tray. event.from is the
       * authoritative heap-top world point supplied by core. */
      const subject = stage2PieceSource(state, event);
      const hover = { x: subject.from.x, y: subject.from.y + STAGE2_HOVER_LIFT, z: subject.from.z };
      const to = outputPosition(event.output, event.slot, state);
      carrierBeat(allocateCocoaCarrier(), {
        kind: "unwrap", stage: 2, t: 0, dur: UNWRAP_DUR,
        from: subject.from, hover, to,
        slot: Number.isInteger(event.slot) ? event.slot : null,
        stackId: subject.stackId,
        source: subject.kind,
      });
      spawnSparks("foil", hover, 8, 0xe8f0fb, 0.3);
      M.stage2Facts.lastFrom = { x: subject.from.x, y: subject.from.y, z: subject.from.z };
      M.stage2Facts.lastTo = { x: num(to.x, 0), y: num(to.y, 0), z: num(to.z, 0) };
      M.stage2Facts.lastSource = subject.kind;
      M.stage2Facts.lastStackId = subject.stackId;
      M.stage2Facts.lastSlot = Number.isInteger(event.slot) ? event.slot : null;
      return;
    }
    if (type === "autoExportPiece") {
      const mouth = windowMouth();
      carrierBeat(allocateCocoaCarrier(), {
        kind: "export", stage: 3, t: 0, dur: EXPORT_DUR,
        from: sourcePosition(event.source, state),
        mouth: { x: mouth.x, y: mouth.y, z: mouth.z },
        to: { x: mouth.inward, y: mouth.y, z: mouth.z },
      });
      return;
    }
    if (type === "detectorInstalled") spawnSparks("warm", { x: detectorSpot().x, y: tableTop() + 0.2, z: detectorSpot().z }, 9, 0xffd76a, 0.3);
    else if (type === "goldenReveal") spawnSparks("gold", { x: num(event.x, goldenSpot().x), y: num(event.y, tableTop() + 0.08), z: num(event.z, goldenSpot().z) }, 12, 0xffd76a, 0.4);
    else if (type === "autoPaused") spawnSparks("cool", { x: tableCenter().x, y: tableTop() + 0.35, z: tableCenter().z }, 5, 0x6f8fb0, 0.18);
    else if (type === "automationStarted") {
      const stage = Math.floor(num(event.stage, 1));
      const anchor = stage === 1 ? pileAnchor() : stage === 2 ? tableCenter() : windowMouth();
      spawnSparks("cool", { x: anchor.x + (stage === 1 ? 1.2 : 0), y: stage === 2 ? tableTop() + 0.3 : 1.1, z: anchor.z + (stage === 1 ? 1.2 : 0) }, 7, 0x9fdcff, 0.24);
    }
  }

  /* ------------------------------ carrier motion ----------------------------- */
  function updateBoxCarrier(dt, info) {
    const carrier = M.boxCarrier;
    if (!carrier) return;
    if (carrier.beat) {
      const beat = carrier.beat;
      beat.t += dt;
      const progress = clamp(beat.t / beat.dur, 0, 1);
      const position = lerpPoint(beat.from, beat.to, progress, Math.sin(progress * Math.PI) * 0.55);
      carrier.group.position.set(position.x, position.y, position.z);
      carrier.group.rotation.y = 0.4 + progress * 2.4;
      carrier.group.rotation.z = Math.sin(progress * Math.PI) * 0.12;
      carrier.group.scale.setScalar(1 + Math.sin(progress * Math.PI) * 0.1);
      carrier.lid.rotation.x = -0.3 - Math.sin(progress * Math.PI) * 0.4;
      carrierTrail(carrier, 0xffd76a);
      if (progress >= 1) finishCarrier(carrier);
      return;
    }
    if (!M.flags.autoPry || info.paused || !Number.isInteger(info.reservedCrate)) {
      hideCarrier(carrier);
      return;
    }
    const crate = cratePosition(info.reservedCrate);
    const bob = M.reduceMotion ? 0 : Math.sin(M.elapsed * 1.4) * 0.05;
    carrier.ambient = true;
    carrier.group.visible = true;
    carrier.group.position.set(crate.x, crate.y + 0.5 + bob, crate.z);
    carrier.group.rotation.y += dt * 0.6;
    carrier.group.rotation.z = Math.sin(M.elapsed * 1.1) * 0.05;
    carrier.group.scale.setScalar(1);
    carrier.lid.rotation.x = -0.3 + Math.sin(M.elapsed * 1.8) * 0.05;
    carrier.nucleus.scale.setScalar(0.3 + Math.sin(M.elapsed * 2.2) * 0.03);
  }
  function peelScraps(carrier, progress) {
    for (let i = 0; i < carrier.scraps.length; i += 1) {
      const scrap = carrier.scraps[i];
      scrap.visible = true;
      const angle = (i === 0 ? -1 : 1) * (0.4 + progress * 1.1);
      scrap.position.set(Math.sin(angle) * 0.2 * progress, 0.04 + progress * 0.16, Math.cos(angle) * 0.14 * progress);
      scrap.rotation.set(progress * 6, progress * 9, progress * 4);
      scrap.scale.setScalar(Math.max(0.01, 1 - progress));
    }
  }
  function hideScraps(carrier) {
    for (const scrap of carrier.scraps) scrap.visible = false;
  }
  function updateCocoaCarrier(dt, carrier) {
    const beat = carrier.beat;
    if (!beat) return;
    beat.t += dt;
    const t = beat.t;
    const bare = carrier.bare;
    let position = null;
    if (beat.kind === "unwrap") {
      const hover = beat.hover;
      if (t < LIFT_END) {
        const progress = t / LIFT_END;
        position = lerpPoint(beat.from, hover, progress, 0);
        carrier.group.rotation.y = progress * 1.2;
        carrier.group.scale.setScalar(1 + progress * 0.12);
        carrier.wrapped.visible = true;
        carrier.wrapped.scale.setScalar(1);
        bare.visible = false;
      } else if (t < PEEL_END) {
        const progress = (t - LIFT_END) / (PEEL_END - LIFT_END);
        position = { x: hover.x, y: hover.y + Math.sin(progress * Math.PI) * 0.05, z: hover.z };
        carrier.wrapped.rotation.y += dt * 9;
        carrier.wrapped.scale.setScalar(Math.max(0.15, 1 - progress * 0.85));
        bare.visible = true;
        bare.scale.setScalar(0.15 + progress * 0.85);
        bare.rotation.y += dt * 3;
        peelScraps(carrier, progress);
        carrier.nucleus.material.opacity = 0.9 - progress * 0.2;
      } else if (t < UNWRAP_TRAVEL) {
        const progress = (t - PEEL_END) / (UNWRAP_TRAVEL - PEEL_END);
        position = lerpPoint(hover, beat.to, progress, Math.sin(progress * Math.PI) * 0.12);
        carrier.group.rotation.y += dt * 2;
        carrier.group.rotation.z = Math.sin(progress * Math.PI) * 0.1;
        carrier.wrapped.visible = false;
        hideScraps(carrier);
        bare.visible = true;
        bare.scale.setScalar(1);
        bare.rotation.y += dt * 2;
        carrierTrail(carrier, 0xffd76a);
      } else {
        const progress = (t - UNWRAP_TRAVEL) / (UNWRAP_DUR - UNWRAP_TRAVEL);
        position = beat.to;
        bare.scale.setScalar(Math.max(0.1, 1 - progress * 0.9));
        carrier.nucleus.material.opacity = 0.7 * (1 - progress);
      }
    } else if (beat.kind === "export") {
      carrier.wrapped.visible = false;
      hideScraps(carrier);
      const rise = { x: beat.from.x, y: beat.from.y + 0.16, z: beat.from.z };
      if (t < RISE_END) {
        position = lerpPoint(beat.from, rise, t / RISE_END, 0);
      } else if (t < EXPORT_TRAVEL) {
        const progress = (t - RISE_END) / (EXPORT_TRAVEL - RISE_END);
        position = lerpPoint(rise, beat.mouth, progress, Math.sin(progress * Math.PI) * 0.24);
        carrier.group.rotation.y += dt * 3;
        carrierTrail(carrier, 0xffe3a0);
      } else {
        const progress = (t - EXPORT_TRAVEL) / (EXPORT_DUR - EXPORT_TRAVEL);
        position = lerpPoint(beat.mouth, beat.to, progress, 0);
        bare.scale.setScalar(Math.max(0.08, 1 - progress * 0.92));
        carrier.nucleus.material.opacity = 0.8 * (1 - progress);
      }
      bare.visible = true;
    }
    if (position) carrier.group.position.set(position.x, position.y, position.z);
    if (t >= beat.dur) finishCarrier(carrier);
  }
  function claimAmbient(role, model) {
    const carrier = M.cocoaCarriers.find((candidate) => !candidate.beat && !candidate.ambient);
    if (!carrier) return null;
    resetCarrierModels(carrier);
    carrier.ambient = role;
    carrier.wrapped.visible = model === "wrapped";
    carrier.bare.visible = model !== "wrapped";
    hideScraps(carrier);
    return carrier;
  }
  function hoverAmbient(carrier, x, y, z) {
    const bob = M.reduceMotion ? 0 : 0.04;
    carrier.group.visible = true;
    carrier.group.position.set(x, y + Math.sin(M.elapsed * 1.6) * bob, z);
    carrier.group.rotation.y += 0.001;
    carrier.nucleus.material.opacity = 0.75 + Math.sin(M.elapsed * 2.2) * 0.08;
    carrier.nucleus.scale.setScalar(0.24 + Math.sin(M.elapsed * 2.7) * 0.02);
  }
  function updateAmbientCocoa(info) {
    const countStage = (stage) => M.cocoaCarriers.filter((carrier) => carrier.beat && carrier.beat.stage === stage).length;
    const allow2 = M.flags.autoUnwrap && !info.paused && Number.isInteger(info.jobSlot);
    const allow3 = M.flags.autoExport && !info.paused && !!info.bareStack;
    let ambient2 = M.cocoaCarriers.find((carrier) => carrier.ambient === "stage2") || null;
    let ambient3 = M.cocoaCarriers.find((carrier) => carrier.ambient === "stage3") || null;
    if (!allow2 && ambient2) { hideCarrier(ambient2); ambient2 = null; }
    if (!allow3 && ambient3) { hideCarrier(ambient3); ambient3 = null; }
    if (allow2 && !ambient2 && countStage(2) === 0) ambient2 = claimAmbient("stage2", "wrapped");
    if (allow3 && !ambient3 && countStage(3) === 0) ambient3 = claimAmbient("stage3", "bare");
    if (ambient2) {
      /* v0.7.7: pour phase hovers above the table box slot, unwrap phase above
       * the fixed wrapped heap (docs/20 §2.3); tolerant box fallback. */
      let target = info.ambientTarget || null;
      if (!target && Number.isInteger(info.jobSlot)) {
        const box = slotPosition(info.jobSlot);
        target = { kind: "box", slot: info.jobSlot, x: box.x, y: box.y + STAGE2_BOX_HOVER_LIFT, z: box.z };
      }
      if (target) {
        hoverAmbient(ambient2, num(target.x, 0), num(target.y, tableTop() + STAGE2_BOX_HOVER_LIFT), num(target.z, 0));
        ambient2.wrapped.rotation.y += 0.01;
        M.stage2Facts.ambient = {
          kind: target.kind || "box",
          stackId: Number.isInteger(target.stackId) ? target.stackId : null,
          slot: Number.isInteger(target.slot) ? target.slot : null,
          target: { x: num(target.x, 0), y: num(target.y, 0), z: num(target.z, 0) },
          position: { x: ambient2.group.position.x, y: ambient2.group.position.y, z: ambient2.group.position.z },
        };
      } else {
        hideCarrier(ambient2);
        M.stage2Facts.ambient = null;
      }
    } else {
      M.stage2Facts.ambient = null;
    }
    if (ambient3) hoverAmbient(ambient3, Number(info.bareStack.x), tableTop() + 0.36, Number(info.bareStack.z));
  }

  /* -------------------------------- per-frame -------------------------------- */
  /* v0.7.6 (docs/19 §5.3) detector modes:
   *   table    frozen desk prop at (2.65,0.15); needle = world compass bearing.
   *   carrying lift animation from the table pose into the hand pose (240 ms).
   *   hand     held lower-right of the view; dial faces the camera.
   *   stowing  220 ms ease back to the exact table pose, then proxy restored.
   * `needleAngle` is the frozen contract value (carried: -hint.bearing);
   * `needleScreenAngle` is the rendered dial angle clockwise from screen-up, so
   * the needle reads the same direction as the HUD arrow. */
  function updateNeedleGlow(near) {
    const detector = M.detector;
    if (detector.glassMesh && detector.glassMesh.material) {
      detector.glassMesh.material.opacity = 0.14 + Math.max(0, Math.sin(M.elapsed * 4.2)) * 0.06 +
        (M.elapsed < detector.sparkUntil ? 0.08 : 0) + (near ? 0.06 : 0);
    }
    if (detector.needleMaterial && detector.needleMaterial.color) {
      detector.needleMaterial.color.setHex(near ? 0xff8a5f : 0xff5a3c);
    }
  }
  function applyNeedleRotation() {
    const detector = M.detector;
    if (!detector.needlePivot || !detector.dialQuat) return;
    quatScratch.setFromAxisAngle(zAxis, -detector.needleScreenAngle);
    detector.needlePivot.quaternion.copy(detector.dialQuat).multiply(quatScratch);
  }
  /* Screen-relative 8-direction arrow bearing is the source of truth; no target
   * -> slow idle swing (docs/19 §5.3). */
  function updateCarriedNeedle(dt, state, snap) {
    const detector = M.detector;
    const hint = getDetectorHint(state, cameraPoseForHint());
    const known = !!(hint && hint.known === true && Number.isFinite(Number(hint.bearing)));
    const bearing = known ? Number(hint.bearing) : 0;
    detector.targetKnown = known;
    detector.hasTarget = known;
    detector.targetBearing = known ? bearing : hint && Number.isFinite(Number(hint.bearing)) ? Number(hint.bearing) : 0;
    detector.targetDistance = known && Number.isFinite(Number(hint.distance)) ? Number(hint.distance) : null;
    const idle = Math.sin(M.elapsed * 0.9) * 0.45;
    let desired = known ? bearing : idle;
    if (snap) {
      detector.needleScreenAngle = desired;
    } else {
      let delta = desired - detector.needleScreenAngle;
      while (delta > Math.PI) delta -= Math.PI * 2;
      while (delta < -Math.PI) delta += Math.PI * 2;
      detector.needleScreenAngle += delta * Math.min(1, dt * 12);
    }
    detector.needleAngle = -detector.needleScreenAngle;
    updateNeedleGlow(known && detector.targetDistance !== null && detector.targetDistance <= NEAR_METERS);
    applyNeedleRotation();
  }
  /* Desktop behaviour is unchanged: needle = world compass bearing to the golden
   * target with the historical -needleAngle dial rotation, glass pulse. */
  function updateTableNeedle(dt, state) {
    const detector = M.detector;
    const target = goldenTarget(state);
    detector.hasTarget = !!target;
    detector.targetKnown = !!target;
    const spot = detectorSpot();
    const targetBearing = target ? Math.atan2(target.x - spot.x, -(target.z - spot.z)) : Math.sin(M.elapsed * 0.7) * 1.1;
    let delta = targetBearing - detector.needleAngle;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;
    detector.needleAngle += delta * Math.min(1, dt * 7);
    detector.targetBearing = targetBearing;
    detector.needleScreenAngle = detector.needleAngle;
    if (target) {
      const eye = cameraPoseForHint();
      detector.targetDistance = Math.hypot(target.x - eye.x, target.z - eye.z);
    } else {
      detector.targetDistance = null;
    }
    updateNeedleGlow(false);
    applyNeedleRotation();
  }
  function hideDetectorVisual() {
    const detector = M.detector;
    if (detector.group) detector.group.visible = false;
    if (detector.proxy) detector.proxy.visible = false;
  }
  function updateDetector(dt, state) {
    const detector = M.detector;
    if (!detector.group) return;
    if (detector.proxy) detector.proxy.userData.draggable = false;
    if (!M.flags.detector) {
      /* Not bought (or reset to a state without t3-detector): no model, no proxy,
       * and any carried/stow animation is dropped back onto the frozen table
       * pose so a later purchase starts clean. */
      detector.carried = false;
      detector.mode = "table";
      detector.carryT = 0; detector.carryBlend = 0; detector.carrySettled = false;
      detector.stowT = 0; detector.stowBlend = 0; detector.carryFrom = null; detector.stowFrom = null;
      detector.needleAngle = 0; detector.needleScreenAngle = 0;
      detector.targetBearing = 0; detector.targetDistance = null; detector.targetKnown = false; detector.hasTarget = false;
      applyDetectorTablePose();
      hideDetectorVisual();
      return;
    }
    if (detector.carried) {
      const camera = cameraWorld();
      const handPosition = cameraPosScratch;
      const handQuaternion = quatScratchB;
      if (!handTargetPose(camera, handPosition, handQuaternion)) {
        /* Camera-less harness fallback: return to the frozen table pose. */
        detector.carried = false;
        detector.mode = "table";
        applyDetectorTablePose();
        if (detector.proxy) detector.proxy.visible = true;
        updateTableNeedle(dt, state);
        return;
      }
      detector.carryT += dt;
      detector.carryBlend = clamp(detector.carryT / Math.max(0.001, CARRY_MS / 1000), 0, 1);
      const blend = smoothstep(detector.carryBlend);
      const from = detector.carryFrom;
      const settling = detector.carryBlend >= 1 && !detector.carrySettled;
      if (blend >= 1 || !from) {
        detector.group.position.copy(handPosition);
        detector.group.quaternion.copy(handQuaternion);
      } else {
        detector.group.position.set(
          from.position.x + (handPosition.x - from.position.x) * blend,
          from.position.y + (handPosition.y - from.position.y) * blend,
          from.position.z + (handPosition.z - from.position.z) * blend
        );
        quatScratch.set(from.quaternion.x, from.quaternion.y, from.quaternion.z, from.quaternion.w);
        detector.group.quaternion.copy(quatScratch).slerp(handQuaternion, blend);
      }
      detector.carrySettled = detector.carryBlend >= 1;
      detector.mode = detector.carrySettled ? "hand" : "carrying";
      /* contract §5.3 fact: the carried dial-facing world orientation. */
      detector.heldQuat = {
        x: handQuaternion.x, y: handQuaternion.y, z: handQuaternion.z, w: handQuaternion.w,
      };
      detector.group.visible = true;
      if (detector.proxy) detector.proxy.visible = false;
      /* The needle locks onto the hint bearing as soon as the lift completes
       * (snap), then tracks smoothly every frame. */
      updateCarriedNeedle(dt, state, settling);
      return;
    }
    if (detector.mode === "stowing") {
      detector.stowT += dt;
      detector.stowBlend = clamp(detector.stowT / Math.max(0.001, STOW_MS / 1000), 0, 1);
      const blend = smoothstep(detector.stowBlend);
      const from = detector.stowFrom || detectorPoseSnapshot(detector.group);
      const table = detector.tablePose || { x: detectorSpot().x, y: tableTop(), z: detectorSpot().z };
      if (from) {
        detector.group.position.set(
          from.position.x + (table.x - from.position.x) * blend,
          from.position.y + (table.y - from.position.y) * blend,
          from.position.z + (table.z - from.position.z) * blend
        );
        quatScratch.set(from.quaternion.x, from.quaternion.y, from.quaternion.z, from.quaternion.w);
        quatScratchB.set(IDENTITY_QUAT.x, IDENTITY_QUAT.y, IDENTITY_QUAT.z, IDENTITY_QUAT.w);
        detector.group.quaternion.copy(quatScratch).slerp(quatScratchB, blend);
      }
      detector.group.visible = true;
      if (detector.proxy) detector.proxy.visible = false;
      updateCarriedNeedle(dt, state, false);
      if (detector.stowBlend >= 1) {
        detector.mode = "table";
        detector.carryFrom = null;
        detector.stowFrom = null;
        detector.carryT = 0; detector.carryBlend = 0; detector.carrySettled = false;
        detector.stowT = 0; detector.stowBlend = 0;
        applyDetectorTablePose();
        if (detector.proxy) detector.proxy.visible = true;
        detector.heldQuat = null;
      }
      return;
    }
    detector.group.visible = true;
    if (detector.proxy) detector.proxy.visible = true;
    updateTableNeedle(dt, state);
  }
  function ambientMotes(state) {
    const entries = [];
    const t = M.elapsed;
    const motion = M.reduceMotion ? 0.35 : 1;
    const add = (x, y, z, size, color, phase) => entries.push({
      x, z, color,
      y: y + Math.sin(t * 0.9 + phase) * 0.03 * motion,
      s: size * (0.85 + Math.sin(t * 2.1 + phase) * 0.22),
    });
    const addSet = (count, phaseStep, build, colorFor) => {
      for (let i = 0; i < count; i += 1) {
        const phase = i * phaseStep;
        const point = build(phase, i);
        add(point[0], point[1], point[2], 0.03 + (i % 3) * 0.007, colorFor(i), phase);
      }
    };
    if (M.flags.autoPry) {
      const pile = pileAnchor();
      addSet(5, 1.9, (phase) => [
        pile.x + 2.2 + Math.cos(t * 0.33 * motion + phase) * 1.1,
        1.22 + Math.sin(t * 0.6 * motion + phase) * 0.2 * motion,
        pile.z + 2.6 + Math.sin(t * 0.26 * motion + phase) * 1.7,
      ], (i) => (i % 2 ? 0xd9f0ff : 0xa9d8ff));
    }
    if (M.flags.autoUnwrap) {
      const center = tableCenter();
      addSet(5, 2.3, (phase) => [
        center.x - 1.4 + Math.cos(t * 0.4 * motion + phase) * 1.5,
        1.42 + Math.sin(t * 0.75 * motion + phase) * 0.2 * motion,
        center.z + Math.sin(t * 0.32 * motion + phase) * 0.35,
      ], (i) => (i % 2 ? 0xeaf6ff : 0xbfe6ff));
    }
    if (M.flags.autoExport) {
      const mouth = windowMouth();
      addSet(5, 1.6, (phase, i) => {
        const drift = ((t * 0.18 * motion + i * 0.2) % 1 + 1) % 1;
        return [
          3.2 + drift * (mouth.x - 2.6),
          1.35 + Math.sin(t * 0.8 * motion + phase) * 0.16 * motion,
          mouth.z + Math.sin(t * 0.45 * motion + phase) * 0.22,
        ];
      }, (i) => (i % 2 ? 0xffd76a : 0xffe3a0));
    }
    const data = dataOf(state);
    if (isObject(data) && isObject(data.golden) && data.golden.state === "revealed") {
      const target = goldenTarget(state);
      if (target) addSet(4, 1.7, (phase) => [
        target.x + Math.cos(t * 0.9 + phase) * 0.09,
        target.y + 0.03 + Math.sin(t * 1.3 + phase) * 0.05,
        target.z + Math.sin(t * 0.9 + phase) * 0.09,
      ], () => 0xffd76a);
    }
    if (M.flags.detector && !M.detector.carried && M.detector.mode !== "stowing") {
      const spot = detectorSpot();
      addSet(3, 2.1, (phase) => [
        spot.x + Math.cos(t * 0.8 * motion + phase) * 0.18,
        tableTop() + 0.24 + Math.sin(t * 1.1 * motion + phase) * 0.03,
        spot.z + Math.sin(t * 0.8 * motion + phase) * 0.14,
      ], () => 0xffd76a);
    }
    return entries;
  }
  function composeParticles(state) {
    const motes = ambientMotes(state);
    const trails = [];
    for (const carrier of [M.boxCarrier].concat(M.cocoaCarriers)) {
      if (!carrier || !carrier.group.visible) continue;
      for (let i = 0; i < carrier.trail.length; i += 1) {
        const point = carrier.trail[i];
        trails.push({ x: point.x, y: point.y, z: point.z, s: Math.max(0.012, 0.045 - i * 0.006), color: point.color });
      }
    }
    for (const spark of M.sparks) {
      const progress = clamp(spark.t / spark.dur, 0, 1);
      for (let i = 0; i < spark.count; i += 1) {
        const angle = (i / spark.count) * Math.PI * 2 + spark.serial * 0.7;
        const radius = progress * spark.spread * (0.75 + (i % 3) * 0.18);
        trails.push({
          x: spark.x + Math.cos(angle) * radius,
          y: spark.y + progress * spark.spread * (0.5 + (i % 2) * 0.3),
          z: spark.z + Math.sin(angle) * radius,
          s: Math.max(0.008, 0.04 * (1 - progress)),
          color: spark.kind === "foil" ? (i % 2 ? 0xc8d4e2 : 0xe8f0fb) : spark.color,
        });
      }
    }
    return { motes, trails };
  }

  /* --------------------------------- public API ------------------------------- */
  function init(scene) {
    const nextScene = scene || (GW.world && GW.world.scene) || null;
    if (!nextScene) return false;
    if (M.built) { M.scene = nextScene; return true; }
    M.scene = nextScene;
    return build();
  }
  function reset(state) {
    M.elapsed = 0;
    M.sparks.length = 0;
    M.stackCache = Object.create(null);
    M.lastInfo = null;
    M.stage2Facts = { phase: "", stackId: null, slot: null, source: "", heap: null, lastFrom: null, lastTo: null, lastSource: "", ambient: null };
    syncFlags(state);
    Object.assign(M.detector, {
      needleAngle: 0, needleScreenAngle: 0, targetBearing: 0, targetDistance: null,
      targetKnown: false, hasTarget: false, sparkUntil: 0,
      /* v0.7.6: reset/pause/CONTINUE always put the detector back on the table
       * (cleared carry/stow state; no save field exists for either). */
      carried: false, mode: "table", carryT: 0, carryBlend: 0, carrySettled: false,
      stowT: 0, stowBlend: 0, carryFrom: null, stowFrom: null, heldQuat: null,
    });
    applyDetectorTablePose();
    if (M.detector.group) M.detector.group.visible = !!M.flags.detector;
    if (M.detector.proxy) M.detector.proxy.visible = !!M.flags.detector;
    if (M.detector.needleMaterial && M.detector.needleMaterial.color) M.detector.needleMaterial.color.setHex(0xff5a3c);
    for (const pool of [M.motes, M.trails]) {
      if (!pool) continue;
      pool.count = 0;
      pool.visible = false;
    }
    for (const carrier of [M.boxCarrier].concat(M.cocoaCarriers)) {
      if (!carrier) continue;
      finishCarrier(carrier);
    }
    M.counts = { motes: 0, trails: 0 };
    return true;
  }
  function update(dt, state, events) {
    if (!M.built) {
      if (state && GW.world && GW.world.scene) init(GW.world.scene);
      if (!M.built) return;
    }
    const animationDt = Math.max(0, Math.min(Number(dt) || 0, 0.1)) / clamp(M.actionTimeScale || 1, 0.2, 5);
    M.elapsed += animationDt;
    syncFlags(state);
    if (Array.isArray(events)) for (const event of events) if (event) handleEvent(state, event);
    M.lastInfo = automationInfo(state);
    updateBoxCarrier(animationDt, M.lastInfo);
    for (const carrier of M.cocoaCarriers) updateCocoaCarrier(animationDt, carrier);
    updateAmbientCocoa(M.lastInfo);
    updateSparks(animationDt);
    updateDetector(animationDt, state);
    const composed = composeParticles(state);
    M.counts.motes = writeParticles(M.motes, composed.motes);
    M.counts.trails = writeParticles(M.trails, composed.trails);
  }
  /* v0.7.6 (docs/19 §5.3): reusable handheld detector.
   * setDetectorCarry(state, true)  -> hide the table proxy, lift the SAME group
   *                                   into the lower-right hand pose (240 ms);
   * setDetectorCarry(state, false) -> 220 ms stow back to the frozen table pose,
   *                                   then restore the raycast proxy.
   * Returns {ok, carried, reason?}; refuses when t3-detector is not owned. The
   * detector never occupies hand capacity and never writes a save field. */
  function setDetectorCarry(state, carried) {
    if (!M.detector.group) init(M.scene || (GW.world && GW.world.scene) || null);
    if (!M.detector.group) return { ok: false, carried: false, reason: "notBuilt" };
    syncFlags(state);
    const detector = M.detector;
    if (!M.flags.detector) return { ok: false, carried: false, reason: "notOwned" };
    const want = !!carried;
    if (want === detector.carried && detector.mode !== "stowing") return { ok: true, carried: want };
    if (want) {
      detector.carried = true;
      detector.mode = "carrying";
      detector.carryFrom = detectorPoseSnapshot(detector.group);
      detector.carryT = 0;
      detector.carryBlend = 0;
      detector.carrySettled = false;
      detector.stowT = 0;
      detector.stowBlend = 0;
      detector.stowFrom = null;
      detector.group.visible = true;
      if (detector.proxy) detector.proxy.visible = false;
      return { ok: true, carried: true };
    }
    detector.carried = false;
    detector.mode = "stowing";
    detector.stowFrom = detectorPoseSnapshot(detector.group);
    detector.stowT = 0;
    detector.stowBlend = 0;
    detector.carryT = 0;
    detector.carryBlend = 0;
    detector.carrySettled = false;
    if (detector.proxy) detector.proxy.visible = false;
    return { ok: true, carried: false };
  }
  function isDetectorCarried() {
    return !!M.detector.carried;
  }
  function getInteractables() {
    const proxy = M.detector.proxy;
    if (!proxy || !M.flags.detector) return [];
    /* Carried (or mid-stow) -> the table proxy is hidden AND not raycastable. */
    if (M.detector.carried || M.detector.mode === "stowing") return [];
    return [proxy];
  }
  function getDetectorHint(state, player) {
    const data = dataOf(state);
    if (!detectorOwned(state)) return null;
    const eye = playerPose(player);
    const core = coreGolden();
    let hint = null;
    if (core && typeof core.hint === "function") {
      try { hint = core.hint(state, player); } catch (error) { hint = null; }
    }
    if (hint && hint.available === true && hint.known === true && Number.isFinite(Number(hint.distance))) {
      return Object.assign({}, hint, {
        available: true,
        arrow: hint.arrow || arrowForBearing(Number(hint.bearing) || 0).arrow,
        range: String(hint.range || "").toUpperCase() || (Number(hint.distance) <= NEAR_METERS ? "NEAR" : "FAR"),
      });
    }
    const spot = goldenSpot();
    const dx = spot.x - eye.x;
    const dz = spot.z - eye.z;
    const distance = Math.hypot(dx, dz);
    const bearing = bearingTo(eye, spot);
    const arrow = arrowForBearing(bearing);
    return {
      available: true, known: false, fallback: true,
      arrow: arrow.arrow, arrowIndex: arrow.arrowIndex, bearing, distance,
      range: distance <= NEAR_METERS ? "NEAR" : "FAR", near: distance <= NEAR_METERS,
      mode: hint && hint.mode ? hint.mode : data && data.golden ? data.golden.mode || null : null,
      state: hint && hint.state ? hint.state : data && data.golden ? data.golden.state || "hidden" : "none",
      x: spot.x, z: spot.z,
    };
  }
  function getDetectorState() {
    const spot = detectorSpot();
    const installed = !!M.flags.detector;
    const detector = M.detector;
    const group = detector.group;
    const round = (value) => Math.round(Number(value) * 1000) / 1000;
    const table = detector.tablePose || {
      x: spot.x, y: tableTop(), z: spot.z,
      position: { x: spot.x, y: tableTop(), z: spot.z }, quaternion: IDENTITY_QUAT,
    };
    const tablePose = {
      x: table.x, y: table.y, z: table.z,
      position: { x: table.x, y: table.y, z: table.z },
      quaternion: { x: table.quaternion.x, y: table.quaternion.y, z: table.quaternion.z, w: table.quaternion.w },
    };
    const carried = !!detector.carried;
    const mode = detector.mode || "table";
    const livePosition = group
      ? { x: round(group.position.x), y: round(group.position.y), z: round(group.position.z) }
      : { x: spot.x, y: tableTop(), z: spot.z };
    /* v0.7.6 handPose: the ACTUAL world pose of the reused group (camera-space
     * offset + distance from the camera) while carried/stowing; null on table. */
    let handPose = null;
    if (group && mode !== "table") {
      const position = livePosition;
      const quaternion = { x: round(group.quaternion.x), y: round(group.quaternion.y), z: round(group.quaternion.z), w: round(group.quaternion.w) };
      const camera = cameraWorld();
      let cameraSpace = null;
      let distance = null;
      if (camera && camera.quaternion) {
        const inverse = new THREE.Quaternion().copy(camera.quaternion).invert();
        const offset = new THREE.Vector3(
          group.position.x - num(camera.position.x, 0),
          group.position.y - num(camera.position.y, 1.6),
          group.position.z - num(camera.position.z, 0)
        ).applyQuaternion(inverse);
        cameraSpace = { x: round(offset.x), y: round(offset.y), z: round(offset.z) };
        distance = round(Math.hypot(offset.x, offset.y, offset.z));
      }
      handPose = {
        x: position.x, y: position.y, z: position.z,
        position, quaternion, cameraSpace, distance, carried, mode,
      };
    }
    return {
      installed, owned: installed, draggable: false,
      visible: !!(group && group.visible),
      position: livePosition,
      proxyType: "detector", proxy: !!detector.proxy,
      proxyVisible: !!(detector.proxy && detector.proxy.visible),
      dial: "canvas", dialCanvas: true,
      glass: !!detector.glassMesh, needle: !!detector.needlePivot,
      needleAngle: round(detector.needleAngle),
      needleScreenAngle: round(detector.needleScreenAngle),
      bearing: round(detector.targetBearing),
      targetBearing: round(detector.targetBearing),
      targetDistance: detector.targetDistance === null || detector.targetDistance === undefined ? null : round(detector.targetDistance),
      targetKnown: !!detector.targetKnown,
      hasGoldenTarget: !!detector.hasTarget,
      /* v0.7.6 carry facts (docs/19 §5.3) */
      carried,
      mode,
      tablePose,
      handPose,
      carryBlend: round(detector.carryBlend),
      stowBlend: round(detector.stowBlend),
      carryMs: CARRY_MS,
      stowMs: STOW_MS,
      carryPose: { x: detector.carryPose.x, y: detector.carryPose.y, z: detector.carryPose.z },
      heldQuat: detector.heldQuat
        ? { x: round(detector.heldQuat.x), y: round(detector.heldQuat.y), z: round(detector.heldQuat.z), w: round(detector.heldQuat.w) }
        : null,
      baseY: tableTop(),
      spark: M.elapsed < detector.sparkUntil,
    };
  }
  function activeStageInfo() {
    const info = M.lastInfo || {};
    const cocoa = M.cocoaCarriers;
    const paused = !!info.paused;
    const stage1 = !!(M.boxCarrier && (M.boxCarrier.beat || M.boxCarrier.group.visible));
    const stage2 = !paused && (cocoa.some((carrier) => (carrier.beat && carrier.beat.stage === 2) || carrier.ambient === "stage2") || Number.isInteger(info.jobSlot));
    const stage3 = !paused && (cocoa.some((carrier) => (carrier.beat && carrier.beat.stage === 3) || carrier.ambient === "stage3") || (M.flags.autoExport && !!info.bareStack));
    return { activeStage: stage3 ? 3 : stage2 ? 2 : stage1 ? 1 : 0, activeStages: { "1": stage1, "2": stage2, "3": stage3 } };
  }
  function isBusy() {
    if (M.boxCarrier && M.boxCarrier.beat) return true;
    return M.cocoaCarriers.some((carrier) => !!carrier.beat);
  }
  function triangleCount(geometry) {
    if (!geometry) return 0;
    if (geometry.index) return Math.floor(geometry.index.count / 3);
    const position = geometry.attributes && geometry.attributes.position;
    return position ? Math.floor(position.count / 3) : 0;
  }
  function carrierRenderables() {
    let drawCalls = 0;
    let triangles = 0;
    for (const carrier of [M.boxCarrier].concat(M.cocoaCarriers)) {
      if (!carrier || !carrier.group || !carrier.group.visible) continue;
      carrier.group.traverse((object) => {
        if (!object || object.visible === false) return;
        if (object.isMesh) {
          drawCalls += 1;
          triangles += triangleCount(object.geometry);
        } else if (object.isLine) {
          drawCalls += 1;
        } else if (object.isSprite) {
          drawCalls += 1;
          triangles += 2;
        }
      });
    }
    return { drawCalls, triangles };
  }
  function getState() {
    let detectorDraws = 0;
    if (M.detector.group && M.detector.group.visible) M.detector.group.traverse((object) => { if (object.isMesh) detectorDraws += 1; });
    const motesVisible = !!(M.motes && M.motes.visible);
    const trailsVisible = !!(M.trails && M.trails.visible);
    const renderables = carrierRenderables();
    const carriers = [M.boxCarrier].concat(M.cocoaCarriers);
    const visibleCarriers = carriers.filter((carrier) => carrier && carrier.group.visible);
    const box = M.boxCarrier || {};
    const cocoa = M.cocoaCarriers;
    const cocoaVisible = cocoa.filter((carrier) => carrier.group.visible);
    const cocoaCount = (predicate) => cocoa.filter(predicate).length;
    const stages = activeStageInfo();
    const sparks = M.sparks.map((spark) => ({ kind: spark.kind, progress: Math.round(clamp(spark.t / spark.dur, 0, 1) * 1000) / 1000 }));
    const drawCalls = (motesVisible ? 1 : 0) + (trailsVisible ? 1 : 0) + renderables.drawCalls + detectorDraws;
    /* v0.7.7 (docs/20 §2.3): stage-2 heap facts for scene_probe. */
    const info = M.lastInfo || {};
    const facts = M.stage2Facts || {};
    const heap = facts.heap || (info.jobStack ? info.jobStack : null);
    const stage2 = {
      phase: facts.phase || info.jobPhase || "",
      jobPhase: facts.phase || info.jobPhase || "",
      slot: Number.isInteger(info.jobSlot) ? info.jobSlot : null,
      stackId: Number.isInteger(info.jobStackId) ? info.jobStackId : Number.isInteger(facts.stackId) ? facts.stackId : null,
      source: facts.source || info.autoCarrierSource || "",
      autoCarrierSource: facts.source || info.autoCarrierSource || "",
      heap: heap
        ? { stackId: heap.stackId, slot: heap.slot, x: heap.x, z: heap.z, count: heap.count, height: Math.round(heap.height * 1000) / 1000, topY: Math.round(heap.topY * 1000) / 1000, hoverY: Math.round(heap.hoverY * 1000) / 1000, ambientY: Math.round(heap.ambientY * 1000) / 1000 }
        : null,
      carrierSource: info.carrierSource || null,
      carrierFrom: facts.lastFrom ? { x: facts.lastFrom.x, y: facts.lastFrom.y, z: facts.lastFrom.z } : null,
      carrierTo: facts.lastTo ? { x: facts.lastTo.x, y: facts.lastTo.y, z: facts.lastTo.z } : null,
      lastPieceSource: facts.lastSource || "",
      lastPieceStackId: Number.isInteger(facts.lastStackId) ? facts.lastStackId : null,
      lastPieceSlot: Number.isInteger(facts.lastSlot) ? facts.lastSlot : null,
      ambient: facts.ambient
        ? { kind: facts.ambient.kind, stackId: facts.ambient.stackId, slot: facts.ambient.slot, target: facts.ambient.target, position: facts.ambient.position }
        : null,
      boxContentsVisible: false,
    };
    return {
      built: M.built,
      installed: { autoPry: !!M.flags.autoPry, autoUnwrap: !!M.flags.autoUnwrap, autoExport: !!M.flags.autoExport, detector: !!M.flags.detector },
      nodes: M.nodesKey ? M.nodesKey.split(",") : [],
      auto: anyAuto(),
      actionTimeScale: M.actionTimeScale,
      hands: 0,
      handsRemoved: true,
      stage2,
      jobPhase: stage2.jobPhase,
      jobStackId: stage2.stackId,
      autoCarrierSource: stage2.autoCarrierSource,
      carrierFrom: stage2.carrierFrom,
      carriersStage2: stage2,
      counts: {
        hands: 0, motes: M.counts.motes, trails: M.counts.trails, carriers: visibleCarriers.length,
        boxCarriers: box.group && box.group.visible ? 1 : 0, cocoaCarriers: cocoaVisible.length,
        dust: 0, ring: 0, sparks: M.sparks.length,
      },
      motes: { visible: motesVisible, count: M.counts.motes, cap: MOTE_CAP, drawCalls: motesVisible ? 1 : 0, palette: "cool/warm/gold", pulse: true },
      trails: { visible: trailsVisible, count: M.counts.trails, cap: TRAIL_CAP, drawCalls: trailsVisible ? 1 : 0 },
      carriers: {
        total: 1 + COCOA,
        visible: visibleCarriers.length,
        box: {
          count: 1, visible: !!(box.group && box.group.visible), active: !!box.beat, ambient: !!box.ambient, model: "miniChocolateBox",
          size: { w: box.dims ? box.dims.w : 0, h: box.dims ? box.dims.h : 0, d: box.dims ? box.dims.d : 0 },
        },
        cocoa: {
          count: COCOA, visible: cocoaVisible.length,
          active: cocoaCount((carrier) => !!carrier.beat), ambient: cocoaCount((carrier) => !!carrier.ambient),
          wrappedVisible: cocoaVisible.filter((carrier) => carrier.wrapped && carrier.wrapped.visible).length,
          bareVisible: cocoaVisible.filter((carrier) => carrier.bare && carrier.bare.visible).length,
          scrapsVisible: cocoaVisible.reduce((sum, carrier) => sum + carrier.scraps.filter((scrap) => scrap.visible).length, 0),
          stage2Active: cocoaCount((carrier) => carrier.beat && carrier.beat.stage === 2),
          stage3Active: cocoaCount((carrier) => carrier.beat && carrier.beat.stage === 3),
          /* v0.7.7: the heap-driven stage-2 carrier facts (docs/20 §2.3). */
          stage2Source: stage2.autoCarrierSource,
          stage2From: stage2.carrierFrom,
          stage2To: stage2.carrierTo,
        },
        stage2: {
          phase: stage2.phase,
          source: stage2.autoCarrierSource,
          stackId: stage2.stackId,
          from: stage2.carrierFrom,
          to: stage2.carrierTo,
          heap: stage2.heap,
          ambient: stage2.ambient,
          boxContentsVisible: false,
        },
      },
      carrierModels: {
        box: { parts: ["carrierBoxBody", "carrierBoxLid", "carrierBoxRim"], material: "chocolateBox", nucleus: "additiveGlowSprite" },
        cocoa: { wrapped: "carrierWrappedChocolate", bare: "carrierBareChocolate", foilScraps: 2, materials: { wrapped: "wrappedChocolate", bare: "chocolate", scraps: ["foil", "foilBright"] }, scale: MODEL_SCALE, nucleus: "additiveGlowSprite" },
      },
      activeStage: stages.activeStage,
      activeStages: stages.activeStages,
      sparks,
      beats: sparks,
      beatCount: sparks.length,
      busy: isBusy(),
      detector: getDetectorState(),
      detectorDrawCalls: detectorDraws,
      drawCalls,
      triangles:
        (motesVisible ? triangleCount(M.motes.geometry) * M.counts.motes : 0) +
        (trailsVisible ? triangleCount(M.trails.geometry) * M.counts.trails : 0) + renderables.triangles,
      reducedMotion: M.reduceMotion,
      mechanicalModels: 0,
      externalAssets: 0,
    };
  }
  function setAutomation(state) {
    syncFlags(state);
    return { autoPry: !!M.flags.autoPry, autoUnwrap: !!M.flags.autoUnwrap, autoExport: !!M.flags.autoExport, detector: !!M.flags.detector };
  }
  function onNodeBought(state, id) {
    syncFlags(state);
    if (id === NODES.detector) {
      M.detector.sparkUntil = M.elapsed + 1.2;
      spawnSparks("gold", { x: detectorSpot().x, y: tableTop() + 0.25, z: detectorSpot().z }, 10, 0xffd76a, 0.3);
    } else if (id === NODES.autoPry || id === NODES.autoUnwrap || id === NODES.autoExport) {
      spawnSparks("cool", { x: tableCenter().x, y: tableTop() + 0.35, z: tableCenter().z }, 8, 0xa9dcff, 0.26);
    }
    return true;
  }
  function setActionTimeScale(mult) {
    const numeric = Number(mult);
    M.actionTimeScale = Number.isFinite(numeric) && numeric > 0 ? clamp(numeric, 0.2, 5) : 1;
    return M.actionTimeScale;
  }
  const isInitialized = () => M.built;
  const isBuilt = () => M.built;

  GW.world.magic = {
    init, reset, update, getState, isBusy, isInitialized, isBuilt,
    getInteractables, getDetectorHint, getDetectorState, setAutomation, onNodeBought, setActionTimeScale, NODES,
    /* v0.7.6 handheld detector (docs/19 §5.3) */
    setDetectorCarry, isDetectorCarried,
  };
})();
