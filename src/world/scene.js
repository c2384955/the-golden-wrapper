/* OWNER: world-scene-dev 鈥?v0.7.3 warehouse room, long work table, ONE main
 * north view window with REAL low-poly 3D outside depth, east-wall industrial
 * conveyor hatch + exterior service alley, hanging work lamps, fake light
 * pools, camera + player spawn.
 *
 * Public API consumed by boot.js / interaction.js / objects.js / rig / fx.js /
 * board.js:
 *   GW.world.scene, .camera, .renderer
 *   GW.world.colliders, .bounds                 -> walk collision (interaction-dev)
 *   GW.world.tableRect = {minX,maxX,minZ,maxZ}  -> tabletop footprint (absolute world coords)
 *   GW.world.tableTopY = 0.95
 *   GW.world.spawn = {x, z, yaw, pitch}         -> player start (looking +Z)
 *   GW.world.stations = {table,tray,conveyor,pile} world-space station points
 *   GW.world.zones = {table, conveyor}          -> 2D rects (dock release tests)
 *   GW.world.conveyorZone                       -> alias of zones.conveyor (dock rect)
 *   GW.world.hatch                              -> east-wall conveyor hatch metadata
 *   GW.world.getConveyorDockPosition()          -> {x,y,z} of the table-end dock
 *   GW.world.getHatchState() / setHatchOpen(v)  -> delegate to GW.world.rig (v0.7.3)
 *   GW.world.anchors = {techBoard, noticeBoard} -> wall planes owned by board.js
 *   GW.world.refs                              -> scene objects used by rig/objects/fx
 *   GW.world.isInZone(x, z, zone, margin=0)
 *   GW.world.init(renderer, state) / resize(w,h) / reset(state)
 *   GW.world.update(dt, state, events)          -> advances rig+objects+fx, renders
 *   GW.world.setView(yaw, pitch) / getView()
 *   GW.world.getColliders()
 *   GW.world.getMeshStats()                     -> {meshes, visible, sprites, points, lines, lights, drawCalls, triangles}
 *   GW.world.getSceneQA()                       -> frozen scene facts for QA
 *
 * v0.7.3 frozen layout (docs/14 §1; v0.7.2 detail archived in docs/13):
 *   room 15 x 10 x 5, x in [-7.5,7.5], z in [-5,5], floor y=0, ceiling y=5.
 *   +z is the "north" wall: the ONE main view window, 4.4x2.8 at (-4.2, 3.0),
 *   plus the tech board at (1.6, 2.6). -z is the "south" wall: door at x=+4.8
 *   with no glass and no transom, plus the facts/notice board at x=+6.4.
 *   Facing +z the screen-right direction is world -x, so the crate pile and the
 *   main view window are on the player's RIGHT; the east-wall conveyor hatch is
 *   on the player's LEFT. (The old v0.7.2 prose "pile/window on the left" and
 *   the old "press/tear-pad at the west end" description were wrong and are
 *   removed in v0.7.3 — the table process runs right->left, world -x -> +x.)
 *   The table runs along x: 8.4 x 1.6, centre (0.9, 0.6), top y=0.95; its rect is
 *   x in [-3.3,5.1], z in [-0.2,1.4]. Five box stations at z=0.95 with
 *   x = -2.65, -1.60, -0.55, 0.50, 1.55 (array order = process order, rightmost
 *   station next to the pile); poured heaps sit at z=0.45 (pileOffset.z=-0.5).
 *   Tray home (3.35, 0.45); conveyor dock (4.60, 0.60); east hatch opening
 *   1.2x0.95 centred y=1.45, z=0.60 on the east wall; belt top y=0.98 from the
 *   table end (x=5.1) through the hatch to x=7.5 (rig-owned belt/dock/door).
 *   The 50-crate pile stands on the floor against the west wall, origin
 *   (-5.505, -3.0) per docs/14 §1.1; r=0 is the front/east row, the open faces
 *   point +x, the whole pile spans x[-7.25,-5.26], z[-3.60,3.60].
 *   Spawn (0.9, 1.6, -1.9) yaw PI pitch -0.06: table in front, window and tech
 *   board on the far wall and to the right, the pile behind-right.
 *
 * East-wall industrial conveyor hatch (docs/14 §1.2): the ONE main view window
 * stays on the north wall; this east hatch is a cargo portal, NOT a second view
 * window. Scene owns the real wall opening, the static steel frame/reveal/header
 * and the exterior service alley behind it (dark brick, bins, pipes, snow, cold
 * glow — 4 draw calls, <500 triangles, no assets). The animated dock plate,
 * belt slats, hatch door leaf and their timings are rig-owned (v0.7.3 split).
 *
 * North-window outside depth (v0.7.2 detail archived in docs/13; unchanged in
 * v0.7.3): the old near/mid per-frame Canvas parallax planes are gone. Real
 * low-poly geometry, all MeshBasic with per-instance colours:
 *   near z +6..+9   snowy roofs, chimneys, fire escape, water tank (crisp)
 *   mid  z +10..+18 26 building blocks + 48 warm window quads + smoke plumes
 *   far  z +20..+34 36 skyline blocks + tower-crane silhouette + moon
 *   3 additive haze sheets that drift slowly, 80 snow points outside the glass
 *   plus the existing windowFar canvas as a 48x32 backdrop at z~=+28.
 * Budget: 8 draw calls, <2k triangles, 3 new Basic materials (near/far/glow);
 *        the windowFar/windowHaze canvases and the snowPoint material are reused.
 *        No shadows, no post-processing, no extra libraries or texture files.
 */
(() => {
  const GW = window.GW;
  GW.world = GW.world || {};
  const MAT = GW.world.materials;

  /* ------------------------------------------------------------------ *
   * layout: frozen v0.7.3 contract values (docs/14 §1), overridden by
   * GW.TUNING.layout once the v5 tuning file carries the same numbers (it
   * does today). Stale v4/v3 tuning is deliberately ignored so a mid-migration
   * build still gets the frozen 15x10 room / 8.4x1.6 table / east hatch.
   * ------------------------------------------------------------------ */

  const TUNING = GW.TUNING || {};
  const TUNING_LAYOUT = TUNING.layout || {};

  const FROZEN_LAYOUT = {
    room: { width: 15.0, depth: 10.0, height: 5.0 },
    table: {
      length: 8.4,
      width: 1.6,
      topY: 0.95,
      legHeight: 0.9,
      center: { x: 0.9, z: 0.6 },
      boxSlots: [
        { x: -2.65, z: 0.95 },
        { x: -1.6, z: 0.95 },
        { x: -0.55, z: 0.95 },
        { x: 0.5, z: 0.95 },
        { x: 1.55, z: 0.95 },
      ],
      pileOffset: { z: -0.5 },
      tray: { x: 3.35, z: 0.45 },
    },
    conveyor: {
      x: 4.6,
      z: 0.6,
      dock: { w: 0.9, d: 0.56 },
      hatch: { wall: "east", x: 7.49, y: 1.45, z: 0.6, width: 1.2, height: 0.95 },
      belt: { minX: 5.1, maxX: 7.5, width: 0.56, topY: 0.98 },
    },
    player: { eyeY: 1.6, speed: 3.0, radius: 0.3, boundsInset: 0.35 },
    interact: { range: 2.6, raycastEveryNFrames: 2, dragInset: 0.06 },
    hand: { baseCapacity: 1, stackBonuses: [1, 3, 5], capacityMax: 6 },
    stacks: { maxFree: 8, capacity: 60, mergeRadius: 0.4 },
    tray: { capacity: 24 },
    pile: { origin: { x: -5.505, z: -3.0 }, gap: 0.01 },
    spawn: { x: 0.9, z: -1.9, yaw: Math.PI, pitch: -0.06 },
    window: { x: -4.2, y: 3.0, width: 4.4, height: 2.8 },
    door: { x: 4.8 },
    anchors: {
      techBoard: { x: 1.6, y: 2.6, z: 4.995, rotationY: Math.PI, width: 2.4, height: 1.6 },
      noticeBoard: { x: 6.4, y: 1.9, z: -4.995, rotationY: 0, width: 1.3, height: 0.9 },
    },
  };

  function numberOr(value, fallback) {
    const numeric = Number(value);
    return Number.isFinite(numeric) ? numeric : fallback;
  }

  /* Only trust GW.TUNING.layout once it carries the frozen v0.7.3 room/table
   * and the conveyor block; otherwise the frozen docs/14 values are used. */
  const TUNING_HAS_V073 =
    Number(TUNING.version) >= 5 &&
    !!TUNING_LAYOUT.room &&
    numberOr(TUNING_LAYOUT.room.width, 0) >= 14.9 &&
    !!TUNING_LAYOUT.table &&
    numberOr(TUNING_LAYOUT.table.length, 0) >= 8.3 &&
    !!TUNING_LAYOUT.conveyor;
  const LAYOUT = TUNING_HAS_V073 ? TUNING_LAYOUT : {};
  const FROZEN = FROZEN_LAYOUT;

  const LAYOUT_ROOM = LAYOUT.room || {};
  const ROOM = {
    width: numberOr(LAYOUT_ROOM.width, FROZEN.room.width),
    depth: numberOr(LAYOUT_ROOM.depth, FROZEN.room.depth),
    height: numberOr(LAYOUT_ROOM.height, FROZEN.room.height),
  };

  const LAYOUT_TABLE = LAYOUT.table || {};
  const TABLE = {
    length: numberOr(LAYOUT_TABLE.length, FROZEN.table.length),
    width: numberOr(LAYOUT_TABLE.width, FROZEN.table.width),
    topY: numberOr(LAYOUT_TABLE.topY, FROZEN.table.topY),
    legHeight: numberOr(LAYOUT_TABLE.legHeight, FROZEN.table.legHeight),
  };
  const LAYOUT_TABLE_CENTER = LAYOUT_TABLE.center || {};
  const TABLE_CENTER = {
    x: numberOr(LAYOUT_TABLE_CENTER.x, FROZEN.table.center.x),
    z: numberOr(LAYOUT_TABLE_CENTER.z, FROZEN.table.center.z),
  };
  const TABLE_SLOTS = (() => {
    const source = LAYOUT_TABLE.boxSlots;
    const fallback = FROZEN.table.boxSlots;
    return fallback.map((slot, index) => {
      const fromTuning = Array.isArray(source) && source.length === 5 ? source[index] : null;
      return {
        x: numberOr(fromTuning && fromTuning.x, slot.x),
        z: numberOr(fromTuning && fromTuning.z, slot.z),
      };
    });
  })();
  const PILE_OFFSET_Z = numberOr(
    LAYOUT_TABLE.pileOffset && LAYOUT_TABLE.pileOffset.z,
    FROZEN.table.pileOffset.z
  );
  const LAYOUT_TRAY = LAYOUT_TABLE.tray || {};
  const TRAY_POS = {
    x: numberOr(LAYOUT_TRAY.x, FROZEN.table.tray.x),
    z: numberOr(LAYOUT_TRAY.z, FROZEN.table.tray.z),
  };
  /* v0.7.3 conveyor block (docs/14 §1.2): dock on the table end, belt through
   * the east wall hatch. The belt/dock/door meshes + animation are rig-owned;
   * scene only needs the anchors, the wall opening and the exterior. */
  const LAYOUT_CONVEYOR = LAYOUT.conveyor || {};
  const CONVEYOR_SPOT = {
    x: numberOr(LAYOUT_CONVEYOR.x, FROZEN.conveyor.x),
    z: numberOr(LAYOUT_CONVEYOR.z, FROZEN.conveyor.z),
  };
  const LAYOUT_DOCK = LAYOUT_CONVEYOR.dock || {};
  const DOCK = {
    w: numberOr(LAYOUT_DOCK.w, FROZEN.conveyor.dock.w),
    d: numberOr(LAYOUT_DOCK.d, FROZEN.conveyor.dock.d),
  };
  const LAYOUT_HATCH = LAYOUT_CONVEYOR.hatch || {};
  const HATCH = {
    wall: LAYOUT_HATCH.wall === "east" ? "east" : FROZEN.conveyor.hatch.wall,
    x: numberOr(LAYOUT_HATCH.x, FROZEN.conveyor.hatch.x),
    y: numberOr(LAYOUT_HATCH.y, FROZEN.conveyor.hatch.y),
    z: numberOr(LAYOUT_HATCH.z, FROZEN.conveyor.hatch.z),
    width: numberOr(LAYOUT_HATCH.width, FROZEN.conveyor.hatch.width),
    height: numberOr(LAYOUT_HATCH.height, FROZEN.conveyor.hatch.height),
  };
  const LAYOUT_BELT = LAYOUT_CONVEYOR.belt || {};
  const BELT = {
    minX: numberOr(LAYOUT_BELT.minX, FROZEN.conveyor.belt.minX),
    maxX: numberOr(LAYOUT_BELT.maxX, FROZEN.conveyor.belt.maxX),
    width: numberOr(LAYOUT_BELT.width, FROZEN.conveyor.belt.width),
    topY: numberOr(LAYOUT_BELT.topY, FROZEN.conveyor.belt.topY),
  };

  const LAYOUT_PLAYER = LAYOUT.player || {};
  const PLAYER = {
    eyeY: numberOr(LAYOUT_PLAYER.eyeY, FROZEN.player.eyeY),
    speed: numberOr(LAYOUT_PLAYER.speed, FROZEN.player.speed),
    radius: numberOr(LAYOUT_PLAYER.radius, FROZEN.player.radius),
    boundsInset: numberOr(LAYOUT_PLAYER.boundsInset, FROZEN.player.boundsInset),
  };
  /* look/sensitivity are shared by every version; always read from tuning. */
  const TUNING_LOOK = TUNING_LAYOUT.look || {};
  const LOOK = {
    fov: numberOr(TUNING_LOOK.fov, 70),
    pitchLimitDeg: numberOr(TUNING_LOOK.pitchLimitDeg, 80),
  };
  const LAYOUT_INTERACT = LAYOUT.interact || {};
  const INTERACT = {
    range: numberOr(LAYOUT_INTERACT.range, FROZEN.interact.range),
    raycastEveryNFrames: numberOr(LAYOUT_INTERACT.raycastEveryNFrames, FROZEN.interact.raycastEveryNFrames),
    dragInset: numberOr(LAYOUT_INTERACT.dragInset, FROZEN.interact.dragInset),
  };
  const TRAY_CAPACITY = numberOr(
    LAYOUT_TRAY && LAYOUT_TRAY.capacity,
    numberOr(LAYOUT.tray && LAYOUT.tray.capacity, FROZEN.tray.capacity)
  );

  const LAYOUT_SPAWN = LAYOUT.spawn || {};
  const SPAWN = {
    x: numberOr(LAYOUT_SPAWN.x, FROZEN.spawn.x),
    z: numberOr(LAYOUT_SPAWN.z, FROZEN.spawn.z),
    yaw: numberOr(LAYOUT_SPAWN.yaw, FROZEN.spawn.yaw),
    pitch: numberOr(LAYOUT_SPAWN.pitch, FROZEN.spawn.pitch),
  };
  const LAYOUT_WINDOW = LAYOUT.window || {};
  const MAIN_WINDOW = {
    x: numberOr(LAYOUT_WINDOW.x, FROZEN.window.x),
    y: numberOr(LAYOUT_WINDOW.y, FROZEN.window.y),
    width: numberOr(LAYOUT_WINDOW.width, FROZEN.window.width),
    height: numberOr(LAYOUT_WINDOW.height, FROZEN.window.height),
  };
  const DOOR = { x: numberOr(LAYOUT.door && LAYOUT.door.x, FROZEN.door.x) };
  const LAYOUT_PILE = LAYOUT.pile || {};
  const LAYOUT_PILE_ORIGIN = LAYOUT_PILE.origin || {};
  const PILE_ORIGIN = {
    x: numberOr(LAYOUT_PILE_ORIGIN.x, FROZEN.pile.origin.x),
    z: numberOr(LAYOUT_PILE_ORIGIN.z, FROZEN.pile.origin.z),
  };

  function resolveAnchor(source, fallback) {
    const anchor = source || {};
    return {
      x: numberOr(anchor.x, fallback.x),
      y: numberOr(anchor.y, fallback.y),
      z: numberOr(anchor.z, fallback.z),
      rotationY: numberOr(anchor.rotationY, fallback.rotationY),
      width: numberOr(anchor.width, fallback.width),
      height: numberOr(anchor.height, fallback.height),
    };
  }

  const LAYOUT_ANCHORS = LAYOUT.anchors || {};
  const ANCHORS = {
    techBoard: resolveAnchor(LAYOUT_ANCHORS.techBoard, FROZEN.anchors.techBoard),
    noticeBoard: resolveAnchor(LAYOUT_ANCHORS.noticeBoard, FROZEN.anchors.noticeBoard),
  };

  const TABLE_TOP_Y = TABLE.topY;
  const TABLE_RECT = {
    minX: TABLE_CENTER.x - TABLE.length / 2,
    maxX: TABLE_CENTER.x + TABLE.length / 2,
    minZ: TABLE_CENTER.z - TABLE.width / 2,
    maxZ: TABLE_CENTER.z + TABLE.width / 2,
  };

  /* v0.7.3 conveyor dock zone (docs/14 §1.2): the tray docks on the table-end
   * rect around (4.60, 0.60), clamped to the tabletop. GW.world.rig's
   * getConveyorZone() is canonical for interaction; this rect is the scene-side
   * default + QA fact. */
  const CONVEYOR_ZONE = {
    minX: Math.max(TABLE_RECT.minX, CONVEYOR_SPOT.x - DOCK.w / 2),
    maxX: Math.min(TABLE_RECT.maxX, CONVEYOR_SPOT.x + DOCK.w / 2),
    minZ: Math.max(TABLE_RECT.minZ, CONVEYOR_SPOT.z - DOCK.d / 2),
    maxZ: Math.min(TABLE_RECT.maxZ, CONVEYOR_SPOT.z + DOCK.d / 2),
  };

  /* East-wall industrial hatch opening in world coords: the wall plane is
   * x=+7.5; the opening is 1.2 wide along z and 0.95 tall (docs/14 §1.2).
   * Scene owns the real hole + static frame; the animated door leaf, belt and
   * dock plate are rig-owned. */
  const HATCH_OPENING = {
    wallX: ROOM.width / 2,
    minX: ROOM.width / 2 - 0.08,
    maxX: ROOM.width / 2,
    minY: HATCH.y - HATCH.height / 2,
    maxY: HATCH.y + HATCH.height / 2,
    minZ: HATCH.z - HATCH.width / 2,
    maxZ: HATCH.z + HATCH.width / 2,
  };

  /* Small snowy service alley behind the east hatch (docs/14 §1.2): 4 draw
   * calls / <500 triangles, Basic materials only, no assets. It is always in
   * the scene; the rig-owned door leaf hides it while the hatch is closed. */
  const ALLEY = {
    backX: ROOM.width / 2 + 2.05,
    sideInset: 1.55,
    snowCount: 40,
    depth: 3.4,
  };

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0a1424);
  scene.fog = new THREE.FogExp2(0x0a1424, 0.034);

  const camera = new THREE.PerspectiveCamera(LOOK.fov || 70, 1, 0.05, 70);
  camera.rotation.order = "YXZ";

  const colliders = [];
  const bounds = {
    minX: -ROOM.width / 2 + PLAYER.boundsInset,
    maxX: ROOM.width / 2 - PLAYER.boundsInset,
    minZ: -ROOM.depth / 2 + PLAYER.boundsInset,
    maxZ: ROOM.depth / 2 - PLAYER.boundsInset,
  };

  const spawn = { x: SPAWN.x, z: SPAWN.z, yaw: SPAWN.yaw, pitch: SPAWN.pitch };

  const stations = {
    table: { x: TABLE_CENTER.x, z: TABLE_CENTER.z },
    tray: { x: TRAY_POS.x, z: TRAY_POS.z, capacity: TRAY_CAPACITY },
    conveyor: { x: CONVEYOR_SPOT.x, z: CONVEYOR_SPOT.z },
    pile: { x: PILE_ORIGIN.x, z: PILE_ORIGIN.z },
  };

  const zones = {
    table: { minX: TABLE_RECT.minX, maxX: TABLE_RECT.maxX, minZ: TABLE_RECT.minZ, maxZ: TABLE_RECT.maxZ },
    conveyor: CONVEYOR_ZONE,
  };

  /* Static metadata for the east-wall conveyor hatch. The live open/closed
   * state + the animated door leaf live in GW.world.rig (v0.7.3 split); this
   * object is the shared anchor/QA record for scene, rig, interaction and fx. */
  const HATCH_META = {
    wall: HATCH.wall,
    wallX: HATCH_OPENING.wallX,
    x: HATCH.x,
    y: HATCH.y,
    z: HATCH.z,
    width: HATCH.width,
    height: HATCH.height,
    frameThickness: 0.16,
    opening: {
      minX: HATCH_OPENING.minX,
      maxX: HATCH_OPENING.maxX,
      minY: HATCH_OPENING.minY,
      maxY: HATCH_OPENING.maxY,
      minZ: HATCH_OPENING.minZ,
      maxZ: HATCH_OPENING.maxZ,
    },
    dock: {
      x: CONVEYOR_SPOT.x,
      y: TABLE_TOP_Y,
      z: CONVEYOR_SPOT.z,
      width: DOCK.w,
      depth: DOCK.d,
    },
    belt: { minX: BELT.minX, maxX: BELT.maxX, width: BELT.width, topY: BELT.topY },
    zone: CONVEYOR_ZONE,
    animatedBy: "rig",
    isViewWindow: false,
    group: null,
    frame: null,
    alley: null,
  };

  const refs = {
    table: null,
    window: null,
    windowGlass: null,
    windowFrame: null,
    windowLayers: [],
    windowHaze: null,
    windowHazeFar: null,
    windowSnow: null,
    windowSnowBase: null,
    windowSnowSpeed: null,
    windowFarBackdrop: null,
    outside: null,
    outsideQA: null,
    outsideGlow: null,
    outsideHaze: null,
    outsideSnow: null,
    lampGlowMaterial: null,
    lampPositions: [],
    doorPosition: { x: DOOR.x, z: -ROOM.depth / 2 + 0.06 },
    conveyorDock: null,
    hatch: HATCH_META,
    hatchGroup: null,
    hatchFrame: null,
    hatchHousing: null,
    outsideAlley: null,
    alleySnow: null,
    alleySnowBase: null,
    alleySnowSpeed: null,
    alleyGlow: null,
    alleyQA: null,
    ambient: null,
    key: null,
    inspection: { inspecting: false, goldenActive: false, dim: 1, goldenMix: 0 },
  };

  /* M3 inspection presentation: warm work lights dim while a golden wrapper is
   * on the line; the gold beam (fx) supplies the new light. Purely per-frame
   * lerps (never a world tween) so rig.isBusy()/objects.isBusy() stay clean. */
  const LIGHT_BASE = { ambient: 0.52, key: 1.12, fog: 0.034 };
  const BG_NORMAL = new THREE.Color(0x0a1424);
  const BG_GOLD = new THREE.Color(0x120c05);
  let inspectDim = 1;
  let goldenMix = 0;

  const REDUCED_MOTION =
    typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  let renderer = null;
  let built = false;
  let elapsed = 0;
  let lastDrawCalls = 0;
  let lastTriangles = 0;

  const dummy = new THREE.Object3D();
  const colorScratch = new THREE.Color();

  /* ------------------------------------------------------------------ *
   * small builders
   * ------------------------------------------------------------------ */

  function add(parent, geometry, material, x, y, z) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x || 0, y || 0, z || 0);
    parent.add(mesh);
    return mesh;
  }

  function addBox(parent, w, h, d, material, x, y, z) {
    return add(parent, MAT.box(w, h, d), material, x, y, z);
  }

  function addPlane(parent, w, h, material, x, y, z, rotationX, rotationY) {
    const mesh = new THREE.Mesh(MAT.plane(1, 1), material);
    mesh.scale.set(w, h, 1);
    mesh.position.set(x, y, z);
    mesh.rotation.set(rotationX || 0, rotationY || 0, 0);
    parent.add(mesh);
    return mesh;
  }

  function addFloorDecal(parent, w, d, material, x, y, z) {
    const mesh = addPlane(parent, w, d, material, x, y, z, -Math.PI / 2, 0);
    mesh.renderOrder = 2;
    mesh.raycast = () => {};
    return mesh;
  }

  function addWallDecal(parent, w, h, material, x, y, z, rotationY) {
    const mesh = addPlane(parent, w, h, material, x, y, z, 0, rotationY);
    mesh.renderOrder = 2;
    mesh.raycast = () => {};
    return mesh;
  }

  function shadowMaterial(opacity) {
    return MAT.clone("shadow", { opacity });
  }

  function instanceAt(mesh, index, x, y, z, sx, sy, sz, rx, ry, rz) {
    dummy.position.set(x, y, z);
    dummy.rotation.set(rx || 0, ry || 0, rz || 0);
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    mesh.setMatrixAt(index, dummy.matrix);
  }

  /* A wall material sampling one continuous texture across a segmented wall.
   * All segments share the same CanvasTexture image but each clone samples its
   * own UV window, so the brick/wainscot pattern lines up across the window
   * opening (no stretching under/above the opening). */
  function wallMaterial(totalWidth, totalHeight, segmentWidth, segmentHeight, worldX, worldY) {
    const texture = MAT.texture("brick");
    const material = MAT.clone("wall");
    const map = texture.clone();
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 4;
    const uTotal = Math.max(1, Math.round((totalWidth / 2) * 2) / 2);
    map.repeat.set((segmentWidth / totalWidth) * uTotal, segmentHeight / totalHeight);
    map.offset.set(
      ((worldX + totalWidth / 2 - segmentWidth / 2) / totalWidth) * uTotal,
      (worldY - segmentHeight / 2) / totalHeight
    );
    map.needsUpdate = true;
    material.map = map;
    return material;
  }

  /* ------------------------------------------------------------------ *
   * room shell: 15 x 10 x 5 warehouse, four normal walls, split north wall for
   * the single real window opening, ceiling joists and steel columns
   * ------------------------------------------------------------------ */

  function buildRoomShell() {
    const floor = new THREE.Mesh(MAT.plane(ROOM.width, ROOM.depth), MAT.get("floor"));
    floor.rotation.x = -Math.PI / 2;
    scene.add(floor);

    const ceiling = new THREE.Mesh(MAT.plane(ROOM.width, ROOM.depth), MAT.get("ceiling"));
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.y = ROOM.height;
    scene.add(ceiling);

    /* North wall (+z) with a real opening for the main window:
     * left | right | below-opening | above-opening, all one texture. */
    const openMinX = MAIN_WINDOW.x - MAIN_WINDOW.width / 2;
    const openMaxX = MAIN_WINDOW.x + MAIN_WINDOW.width / 2;
    const openMinY = MAIN_WINDOW.y - MAIN_WINDOW.height / 2;
    const openMaxY = MAIN_WINDOW.y + MAIN_WINDOW.height / 2;
    const wallZ = ROOM.depth / 2;
    const halfW = ROOM.width / 2;
    const north = [
      {
        width: openMinX + halfW,
        height: ROOM.height,
        x: (-halfW + openMinX) / 2,
        y: ROOM.height / 2,
      },
      {
        width: halfW - openMaxX,
        height: ROOM.height,
        x: (openMaxX + halfW) / 2,
        y: ROOM.height / 2,
      },
      { width: MAIN_WINDOW.width, height: openMinY, x: MAIN_WINDOW.x, y: openMinY / 2 },
      {
        width: MAIN_WINDOW.width,
        height: ROOM.height - openMaxY,
        x: MAIN_WINDOW.x,
        y: (openMaxY + ROOM.height) / 2,
      },
    ];
    for (const segment of north) {
      const mesh = addPlane(
        scene,
        segment.width,
        segment.height,
        wallMaterial(ROOM.width, ROOM.height, segment.width, segment.height, segment.x, segment.y),
        segment.x,
        segment.y,
        wallZ,
        0,
        Math.PI
      );
      mesh.userData.kind = "wallNorth";
    }

    /* South wall (-z): plain wall with the door prop in front; no glazing. */
    const back = new THREE.Mesh(
      MAT.plane(ROOM.width, ROOM.height),
      wallMaterial(ROOM.width, ROOM.height, ROOM.width, ROOM.height, 0, ROOM.height / 2)
    );
    back.position.set(0, ROOM.height / 2, -wallZ);
    scene.add(back);

    /* East wall (+x): real industrial conveyor-hatch opening (docs/14 §1.2),
     * 1.2 wide along z x 0.95 tall, centred (y=1.45, z=0.60). Split into four
     * segments so the brick pattern lines up across the hole (same wallMaterial
     * UV trick as the north main window). West wall stays a plain plane. */
    const hatchMinZ = HATCH_OPENING.minZ;
    const hatchMaxZ = HATCH_OPENING.maxZ;
    const hatchMinY = HATCH_OPENING.minY;
    const hatchMaxY = HATCH_OPENING.maxY;
    const eastHalf = ROOM.depth / 2;
    const eastSegments = [
      {
        width: hatchMinZ + eastHalf,
        height: ROOM.height,
        z: (-eastHalf + hatchMinZ) / 2,
        y: ROOM.height / 2,
      },
      {
        width: eastHalf - hatchMaxZ,
        height: ROOM.height,
        z: (hatchMaxZ + eastHalf) / 2,
        y: ROOM.height / 2,
      },
      { width: HATCH.width, height: hatchMinY, z: HATCH.z, y: hatchMinY / 2 },
      {
        width: HATCH.width,
        height: ROOM.height - hatchMaxY,
        z: HATCH.z,
        y: (hatchMaxY + ROOM.height) / 2,
      },
    ];
    for (const segment of eastSegments) {
      if (segment.width <= 0.001 || segment.height <= 0.001) continue;
      const mesh = addPlane(
        scene,
        segment.width,
        segment.height,
        wallMaterial(ROOM.depth, ROOM.height, segment.width, segment.height, segment.z, segment.y),
        halfW,
        segment.y,
        segment.z,
        0,
        -Math.PI / 2
      );
      mesh.userData.kind = "wallEast";
    }
    const west = new THREE.Mesh(
      MAT.plane(ROOM.depth, ROOM.height),
      wallMaterial(ROOM.depth, ROOM.height, ROOM.depth, ROOM.height, 0, ROOM.height / 2)
    );
    west.position.set(-halfW, ROOM.height / 2, 0);
    west.rotation.y = Math.PI / 2;
    scene.add(west);

    /* ceiling joists re-spaced across the 15 m width */
    const joistGeometry = MAT.box(0.18, 0.22, ROOM.depth - 0.3);
    const joists = new THREE.InstancedMesh(joistGeometry, MAT.get("woodDark"), 5);
    for (let i = 0; i < 5; i += 1) {
      instanceAt(joists, i, -6.4 + i * 3.2, ROOM.height - 0.12, 0, 1, 1, 1);
    }
    joists.instanceMatrix.needsUpdate = true;
    scene.add(joists);

    /* riveted steel columns / pilasters: four corners + wall mid-points */
    const columnGeometry = MAT.box(0.2, ROOM.height - 0.2, 0.2);
    const columns = new THREE.InstancedMesh(columnGeometry, MAT.get("steelDark"), 8);
    let index = 0;
    for (const x of [-halfW + 0.13, halfW - 0.13]) {
      for (const z of [-wallZ + 0.13, wallZ - 0.13]) {
        instanceAt(columns, index, x, ROOM.height / 2, z, 1, 1, 1);
        index += 1;
      }
    }
    for (const z of [-ROOM.depth / 4, ROOM.depth / 4]) {
      instanceAt(columns, index, -halfW + 0.13, ROOM.height / 2, z, 1, 1, 1);
      index += 1;
      instanceAt(columns, index, halfW - 0.13, ROOM.height / 2, z, 1, 1, 1);
      index += 1;
    }
    columns.instanceMatrix.needsUpdate = true;
    scene.add(columns);
  }

  /* ------------------------------------------------------------------ *
   * long work table 8.4 x 1.6 at (0.9, 0.6), top y = 0.95
   * ------------------------------------------------------------------ */

  function buildTable() {
    const top = addBox(
      scene,
      TABLE.length,
      0.12,
      TABLE.width,
      MAT.get("woodTable"),
      TABLE_CENTER.x,
      TABLE_TOP_Y - 0.06,
      TABLE_CENTER.z
    );
    top.name = "table";
    top.userData.type = "table";
    top.userData.kind = "table";
    top.userData.rect = TABLE_RECT;
    refs.table = top;

    colliders.push({
      minX: TABLE_RECT.minX,
      maxX: TABLE_RECT.maxX,
      minZ: TABLE_RECT.minZ,
      maxZ: TABLE_RECT.maxZ,
    });

    /* steel edging, legs, feet and a low stretcher in one instanced mesh */
    const steel = new THREE.InstancedMesh(MAT.box(1, 1, 1), MAT.get("steel"), 11);
    let index = 0;
    for (const z of [-TABLE.width / 2 + 0.02, TABLE.width / 2 - 0.02]) {
      instanceAt(steel, index, TABLE_CENTER.x, TABLE_TOP_Y - 0.035, TABLE_CENTER.z + z, TABLE.length, 0.065, 0.05);
      index += 1;
    }
    for (const x of [-TABLE.length / 2 + 0.45, TABLE.length / 2 - 0.45]) {
      for (const z of [-TABLE.width / 2 + 0.24, TABLE.width / 2 - 0.24]) {
        instanceAt(steel, index, TABLE_CENTER.x + x, TABLE.legHeight / 2, TABLE_CENTER.z + z, 0.1, TABLE.legHeight, 0.1);
        index += 1;
        instanceAt(steel, index, TABLE_CENTER.x + x, 0.015, TABLE_CENTER.z + z, 0.17, 0.03, 0.17);
        index += 1;
      }
    }
    instanceAt(steel, index, TABLE_CENTER.x, 0.31, TABLE_CENTER.z, TABLE.length - 0.9, 0.06, 0.06);
    steel.instanceMatrix.needsUpdate = true;
    scene.add(steel);

    /* fake contact shadow under the whole table */
    addFloorDecal(
      scene,
      TABLE.length + 0.5,
      TABLE.width + 0.6,
      shadowMaterial(0.55),
      TABLE_CENTER.x,
      0.006,
      TABLE_CENTER.z
    );
  }

  /* ------------------------------------------------------------------ *
   * ONE main window in the north wall: real opening, glass + frame + sill +
   * snow + drifting snow points. The 3D city behind it is buildOutside().
   * ------------------------------------------------------------------ */

  function buildWindow() {
    const x = MAIN_WINDOW.x;
    const y = MAIN_WINDOW.y;
    const w = MAIN_WINDOW.width;
    const h = MAIN_WINDOW.height;
    const wallZ = ROOM.depth / 2;
    const frameZ = wallZ - 0.075;

    const glass = addPlane(scene, w, h, MAT.get("windowGlass"), x, y, wallZ - 0.03, 0, Math.PI);
    glass.name = "windowGlass";
    glass.userData.kind = "windowGlass";
    glass.userData.type = "window";
    refs.windowGlass = glass;
    refs.window = glass;

    /* frame: two uprights, head, sill bar, centre mullion + transom bar, plus
     * four reveal boards lining the opening so the wall reads as thick. */
    const frame = new THREE.InstancedMesh(MAT.box(1, 1, 1), MAT.get("woodDark"), 10);
    let index = 0;
    for (const dx of [-w / 2 - 0.06, w / 2 + 0.06]) {
      instanceAt(frame, index, x + dx, y, frameZ, 0.12, h + 0.34, 0.2);
      index += 1;
    }
    for (const dy of [-h / 2 - 0.06, h / 2 + 0.06]) {
      instanceAt(frame, index, x, y + dy, frameZ, w + 0.24, 0.12, 0.2);
      index += 1;
    }
    instanceAt(frame, index, x, y, frameZ - 0.01, 0.09, h - 0.06, 0.14);
    index += 1;
    instanceAt(frame, index, x, y + 0.42, frameZ - 0.01, w - 0.06, 0.07, 0.14);
    index += 1;
    /* reveal lining (opening thickness) */
    for (const dy of [-1, 1]) {
      instanceAt(frame, index, x, y + dy * (h / 2 - 0.05), wallZ - 0.1, w, 0.1, 0.24);
      index += 1;
    }
    for (const dx of [-1, 1]) {
      instanceAt(frame, index, x + dx * (w / 2 - 0.05), y, wallZ - 0.1, 0.1, h, 0.24);
      index += 1;
    }
    frame.instanceMatrix.needsUpdate = true;
    refs.windowFrame = frame;
    scene.add(frame);

    /* structural lintel above the opening hides the wall segment seam */
    addBox(scene, w + 0.6, 0.18, 0.3, MAT.get("woodDark"), x, y + h / 2 + 0.16, wallZ - 0.14);

    /* protruding sill with a dusting of snow */
    addBox(scene, w + 0.4, 0.12, 0.32, MAT.get("woodDark"), x, y - h / 2 - 0.14, wallZ - 0.17);
    addBox(scene, w + 0.22, 0.03, 0.2, MAT.get("snowSoft"), x, y - h / 2 - 0.075, wallZ - 0.14);

    /* no per-frame Canvas parallax any more (docs/12 搂6.1): the real 3D depth
     * behind this glass is built by buildOutside(). Keep the ref as an empty
     * list so older QA probes read a truthful "0 painted layers, no parallax". */
    refs.windowLayers = [];

    /* drifting snow points just inside the glass (96 kept per contract) */
    const count = 96;
    const positions = new Float32Array(count * 3);
    const base = new Float32Array(count * 3);
    const speed = new Float32Array(count);
    for (let i = 0; i < count; i += 1) {
      const px = x + (Math.random() - 0.5) * (w - 0.16);
      const py = y + (Math.random() - 0.5) * (h - 0.12);
      const pz = wallZ - 0.02 + Math.random() * 0.04;
      positions[i * 3] = px;
      positions[i * 3 + 1] = py;
      positions[i * 3 + 2] = pz;
      base[i * 3] = px;
      base[i * 3 + 1] = py;
      base[i * 3 + 2] = pz;
      speed[i] = 0.14 + Math.random() * 0.22;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    const snow = new THREE.Points(geometry, MAT.get("snowPoint"));
    snow.name = "windowSnow";
    snow.renderOrder = 4;
    snow.raycast = () => {};
    snow.userData.kind = "windowSnow";
    scene.add(snow);
    refs.windowSnow = snow;
    refs.windowSnowBase = base;
    refs.windowSnowSpeed = speed;

    /* cool spill on the wall around the window and the floor below it */
    addWallDecal(scene, w + 1.5, h + 1.0, MAT.clone("poolCool", { opacity: 0.55 }), x, y, wallZ - 0.012, Math.PI);
    addFloorDecal(scene, w + 1.4, 2.8, MAT.get("poolCool"), x + 0.2, 0.007, wallZ - 1.3);
  }

  /* ------------------------------------------------------------------ *
   * outside 3D depth beyond the north window (docs/12 搂6.1)
   *   near z +6..+9    snowy roofs / chimneys / fire escape / water tank
   *   mid  z +10..+18  26 blocks + 48 warm window quads + 3 smoke plumes
   *   far  z +20..+34  36 skyline blocks + tower crane + moon
   *   + 3 additive haze sheets (slow drift) and 80 outside snow points
   * 8 draw calls: backdrop + near boxes + near cylinders + mid blocks + far
   * blocks + additive glow kit + haze kit + snow points. All MeshBasic with
   * per-instance colours; the far/mid material keeps scene fog on. No shadows,
   * no post-processing, no extra textures (windowFar/windowHaze/glow reuse).
   * ------------------------------------------------------------------ */

  const OUTSIDE = {
    backdrop: { z: 28.0, width: 48.0, height: 32.0 },
    near: { zMin: 6.0, zMax: 9.0 },
    mid: { zMin: 10.0, zMax: 18.0 },
    far: { zMin: 20.0, zMax: 34.0 },
    snowCount: 80,
  };
  /* Fixes the 3D moon in the far layer. The painted windowFar canvas already
   * carries a moon at UV (0.72, 0.24); the backdrop plane is positioned so
   * that painted moon and this 3D moon sit on the same sight line from the
   * spawn/work area (both are far away, so they stay aligned as the player
   * walks and read as one moon with the additive quad as its glow). */
  const MOON = { x: -26.7, y: 10.6, z: 30.0, size: 4.8 };
  const OUTSIDE_SNOW = { minY: 0.4, maxY: 7.0, xMin: -20, xMax: -2, zMin: 6, zMax: 20 };
  /* exact triangle counts of the shared primitive geometries (no guesses) */
  const GEOMETRY_TRIANGLES = { box: 12, plane: 2, cylinder: 40 };

  let outsideSeed = 0x5eed072;
  function outsideRandom() {
    outsideSeed = (outsideSeed * 1664525 + 1013904223) >>> 0;
    return outsideSeed / 4294967296;
  }

  function mixColor(from, to, k) {
    const t = Math.max(0, Math.min(1, k));
    const fr = (from >> 16) & 255;
    const fg = (from >> 8) & 255;
    const fb = from & 255;
    const tr = (to >> 16) & 255;
    const tg = (to >> 8) & 255;
    const tb = to & 255;
    const r = Math.round(fr + (tr - fr) * t);
    const g = Math.round(fg + (tg - fg) * t);
    const b = Math.round(fb + (tb - fb) * t);
    return (r << 16) | (g << 8) | b;
  }

  function instanceKit(parent, geometry, material, entries, name) {
    const mesh = new THREE.InstancedMesh(geometry, material, Math.max(1, entries.length));
    mesh.name = name;
    mesh.count = entries.length;
    mesh.frustumCulled = false;
    mesh.raycast = () => {};
    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i];
      dummy.position.set(entry.x, entry.y, entry.z);
      dummy.rotation.set(entry.rx || 0, entry.ry || 0, entry.rz || 0);
      dummy.scale.set(
        entry.sx === undefined ? 1 : entry.sx,
        entry.sy === undefined ? 1 : entry.sy,
        entry.sz === undefined ? 1 : entry.sz
      );
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      colorScratch.set(entry.color === undefined ? 0xffffff : entry.color);
      mesh.setColorAt(i, colorScratch);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    if (typeof mesh.computeBoundingSphere === "function") mesh.computeBoundingSphere();
    parent.add(mesh);
    return mesh;
  }

  /* The windowFar canvas paints its moon at UV (0.72, 0.24). The 48x32
   * backdrop is positioned so that painted moon sits on the same sight line as
   * the 3D far-layer MOON: both read as one moon (the additive quad adds the
   * halo), and because both are far away they keep overlapping as the player
   * walks around the room. */
  function moonSightAt(z) {
    const t = (z - SPAWN.z) / (MOON.z - SPAWN.z);
    return {
      x: SPAWN.x + (MOON.x - SPAWN.x) * t,
      y: PLAYER.eyeY + (MOON.y - PLAYER.eyeY) * t,
    };
  }

  function alignedBackdropPosition() {
    const sight = moonSightAt(OUTSIDE.backdrop.z);
    return {
      x: sight.x + (0.72 - 0.5) * OUTSIDE.backdrop.width,
      y: sight.y - (0.5 - 0.24) * OUTSIDE.backdrop.height,
      z: OUTSIDE.backdrop.z,
    };
  }

  /* Keep the moon sight corridor free of tall mid/far blocks: a block whose
   * footprint crosses the line from the spawn eye to the moon gets capped below
   * that line (a low rooftop the moon rises over) instead of hiding it. */
  function clearOfMoonRay(x, z, width, height) {
    if (z <= SPAWN.z + 0.5 || z >= MOON.z - 0.5) return height;
    const sight = moonSightAt(z);
    if (Math.abs(x - sight.x) < width / 2 + 0.8 && height > sight.y - 1.8) {
      return Math.max(3.0, sight.y - 1.8);
    }
    return height;
  }

  function buildOutside() {
    const group = new THREE.Group();
    group.name = "windowOutside";
    scene.add(group);
    refs.outside = group;

    const nearMaterial = MAT.get("outsideNear");
    const farMaterial = MAT.get("outsideFar");
    const glowMaterial = MAT.get("outsideGlow");
    const hazeMaterial = MAT.get("windowHaze");

    /* 1. the existing windowFar canvas, 48x32 at z~=+28. Drawn first without
     * writing depth so the far skyline blocks (z 20..34) still read in front
     * of the painted backdrop; everything else (walls/glow) writes depth. The
     * plane is offset from the window centre so its painted stars/moon fill the
     * actual sight cone through the north window from the room side. */
    const backdropPos = alignedBackdropPosition();
    const backdrop = new THREE.Mesh(MAT.plane(1, 1), MAT.clone("windowFar", { depthWrite: false }));
    backdrop.name = "windowFarBackdrop";
    backdrop.userData.kind = "windowFarBackdrop";
    backdrop.position.set(backdropPos.x, backdropPos.y, OUTSIDE.backdrop.z);
    backdrop.rotation.y = Math.PI;
    backdrop.scale.set(OUTSIDE.backdrop.width, OUTSIDE.backdrop.height, 1);
    backdrop.renderOrder = -2;
    backdrop.frustumCulled = false;
    backdrop.raycast = () => {};
    group.add(backdrop);
    refs.windowFarBackdrop = backdrop;

    const nearBoxes = [];
    const nearCylinders = [];
    const midBoxes = [];
    const farBoxes = [];
    const glowEntries = [];
    const smokeEntries = [];
    const hazeEntries = [];

    function pushBox(list, x, y, z, sx, sy, sz, color) {
      list.push({ x, y, z, sx, sy, sz, color });
    }

    /* --- near layer: snowy warehouse roofs, chimneys, fire escape, tank ---
     * The room-side window sight fan at z 6..9 covers roughly x -9..-2, so the
     * near street is laid out inside that cone (staggered depths give parallax
     * when the player walks). */
    const nearRoofs = [
      { x: -11.2, z: 7.1, w: 4.4, d: 2.6, top: 3.0 },
      { x: -8.8, z: 7.6, w: 3.8, d: 2.8, top: 2.7 },
      { x: -6.4, z: 6.7, w: 3.8, d: 2.2, top: 3.35 },
      { x: -4.0, z: 7.7, w: 4.0, d: 3.0, top: 2.85 },
      { x: -1.6, z: 6.9, w: 3.6, d: 2.6, top: 3.55 },
      { x: 0.8, z: 7.9, w: 3.4, d: 2.4, top: 3.1 },
    ];
    for (const roof of nearRoofs) {
      pushBox(nearBoxes, roof.x, roof.top / 2, roof.z, roof.w, roof.top, roof.d, mixColor(0x080d15, 0x111d2c, outsideRandom()));
      /* snow eave + ridge lip along the roof top */
      pushBox(nearBoxes, roof.x, roof.top + 0.045, roof.z, roof.w + 0.16, 0.09, roof.d + 0.16, 0x8fa4c0);
    }
    for (const index of [0, 4]) {
      const roof = nearRoofs[index];
      const cx = roof.x + (index === 0 ? 0.95 : -0.85);
      pushBox(nearBoxes, cx, roof.top + 0.62, roof.z + 0.2, 0.62, 1.24, 0.62, 0x060b12);
      pushBox(nearBoxes, cx, roof.top + 1.28, roof.z + 0.2, 0.76, 0.08, 0.76, 0x8fa4c0);
    }
    /* fire escape hanging on the centre-left roof blocks */
    for (const platformY of [2.3, 3.4, 4.5]) {
      pushBox(nearBoxes, -6.4, platformY, 6.15, 2.2, 0.07, 0.6, 0x05080d);
    }
    for (const railX of [-7.45, -6.4, -5.35]) {
      pushBox(nearBoxes, railX, 3.35, 6.12, 0.06, 2.3, 0.06, 0x05080d);
    }
    for (let i = 0; i < 5; i += 1) {
      nearCylinders.push({
        x: -6.4,
        y: 2.55 + i * 0.44,
        z: 6.12,
        sx: 0.04,
        sy: 2.0,
        sz: 0.04,
        rz: Math.PI / 2,
        color: 0x060a10,
      });
    }
    /* water tank on the left roof block (clear of the moon sight corridor) */
    const tankRoof = nearRoofs[1];
    const tankX = tankRoof.x;
    const tankZ = tankRoof.z;
    for (const dx of [-0.38, 0.38]) {
      for (const dz of [-0.38, 0.38]) {
        pushBox(nearBoxes, tankX + dx, tankRoof.top + 0.6, tankZ + dz, 0.12, 1.2, 0.12, 0x060b12);
      }
    }
    nearCylinders.push({ x: tankX, y: tankRoof.top + 1.9, z: tankZ, sx: 2.0, sy: 1.4, sz: 2.0, color: 0x0a111a });
    nearCylinders.push({ x: tankX, y: tankRoof.top + 2.64, z: tankZ, sx: 2.2, sy: 0.12, sz: 2.2, color: 0x8fa4c0 });
    for (let i = 0; i < 3; i += 1) {
      nearCylinders.push({
        x: tankX + 1.06,
        y: tankRoof.top + 1.25 + i * 0.34,
        z: tankZ,
        sx: 0.035,
        sy: 0.5,
        sz: 0.035,
        rx: Math.PI / 2,
        color: 0x0a111a,
      });
    }

    /* --- mid layer: 26 city blocks, chimneys, warm windows, smoke ---
     * Blocks fill the x -24..+2 band that the window fan can see at z 10..18;
     * blocks under the moon sight line are capped so the moon stays visible. */
    const midBlocks = [];
    for (let i = 0; i < 26; i += 1) {
      const x = -24 + outsideRandom() * 26;
      const z = OUTSIDE.mid.zMin + 1.1 + outsideRandom() * (OUTSIDE.mid.zMax - OUTSIDE.mid.zMin - 2.2);
      const w = 2.2 + outsideRandom() * 2.8;
      const rawHeight = 5.0 + outsideRandom() * 8.0;
      const h = clearOfMoonRay(x, z, w, rawHeight);
      const block = { x, z, w, d: 2.0 + outsideRandom() * 2.0, h };
      midBlocks.push(block);
      pushBox(midBoxes, block.x, h / 2, block.z, block.w, h, block.d, mixColor(0x101b29, 0x1b2c40, outsideRandom()));
    }
    const smokeBlocks = midBlocks.slice().sort((a, b) => a.h - b.h).slice(0, 3);
    const smokeSources = [];
    for (const block of smokeBlocks) {
      const cx = block.x + block.w * 0.18;
      const cz = block.z - block.d * 0.2;
      pushBox(midBoxes, cx, block.h + 0.7, cz, 0.6, 1.4, 0.6, 0x0a131e);
      smokeSources.push({ x: cx, y: block.h + 1.4, z: cz });
    }
    /* 48 warm window quads on the mid building fronts (additive) */
    const warmColors = [0x9b6a2a, 0xb87f38, 0x7c5322, 0xc98f45, 0x8a5c26];
    let warmWindowCount = 0;
    for (let i = 0; i < 16; i += 1) {
      const block = midBlocks[(i * 7) % midBlocks.length];
      const cols = 2 + Math.floor(outsideRandom() * 3);
      for (let c = 0; c < cols; c += 1) {
        glowEntries.push({
          x: block.x + (outsideRandom() - 0.5) * block.w * 0.62,
          y: 1.8 + outsideRandom() * Math.max(0.6, block.h - 2.6),
          z: block.z - block.d / 2 - 0.04,
          sx: 0.4 + outsideRandom() * 0.34,
          sy: 0.3 + outsideRandom() * 0.2,
          ry: Math.PI,
          color: warmColors[(i + c) % warmColors.length],
        });
        warmWindowCount += 1;
      }
    }

    /* --- far layer: 36 skyline blocks + tower crane + moon --- */
    for (let i = 0; i < 36; i += 1) {
      const x = -40 + outsideRandom() * 40;
      const z = OUTSIDE.far.zMin + outsideRandom() * (OUTSIDE.far.zMax - OUTSIDE.far.zMin - 0.5);
      const w = 2.4 + outsideRandom() * 4.6;
      const rawHeight = 8.0 + outsideRandom() * 12.0;
      const h = clearOfMoonRay(x, z, w, rawHeight);
      pushBox(farBoxes, x, h / 2, z, w, h, 2.4 + outsideRandom() * 4.0, mixColor(0x0a1420, 0x142334, outsideRandom()));
    }
    const craneX = -16.0;
    const craneZ = 23.5;
    const craneColor = 0x070c13;
    pushBox(farBoxes, craneX, 9.5, craneZ, 0.55, 19.0, 0.55, craneColor); /* mast */
    pushBox(farBoxes, craneX + 5.0, 18.6, craneZ, 11.0, 0.4, 0.4, craneColor); /* jib */
    pushBox(farBoxes, craneX - 2.1, 18.4, craneZ, 4.6, 0.35, 0.35, craneColor); /* counter-jib */
    pushBox(farBoxes, craneX, 20.0, craneZ, 0.4, 2.4, 0.4, craneColor); /* apex */
    pushBox(farBoxes, craneX + 9.4, 15.3, craneZ, 0.09, 6.4, 0.09, craneColor); /* hoist cable */
    pushBox(farBoxes, craneX + 9.4, 11.9, craneZ, 0.9, 0.7, 0.9, craneColor); /* load */
    /* 3D moon in the far layer: see MOON / alignedBackdropPosition() above */
    glowEntries.push({
      x: MOON.x,
      y: MOON.y,
      z: MOON.z,
      sx: MOON.size,
      sy: MOON.size,
      ry: Math.PI,
      color: 0xd6e2f8,
    });
    glowEntries.push({
      x: MOON.x,
      y: MOON.y,
      z: MOON.z - 0.4,
      sx: MOON.size * 2.8,
      sy: MOON.size * 2.8,
      ry: Math.PI,
      color: 0x1a2740,
    });

    /* --- smoke plumes rising from the mid chimneys (animated below) --- */
    for (let i = 0; i < smokeSources.length; i += 1) {
      const source = smokeSources[i];
      const size = 3.2 + i * 0.7;
      const index = glowEntries.length;
      glowEntries.push({
        x: source.x,
        y: source.y,
        z: source.z - 0.2,
        sx: size,
        sy: size,
        ry: Math.PI,
        color: 0x2c3a4e,
      });
      smokeEntries.push({
        index,
        x: source.x,
        y: source.y,
        z: source.z - 0.2,
        size,
        phase: i / smokeSources.length,
        speed: 0.055 + i * 0.012,
        rise: 6.5 + i * 1.5,
        r: 0.42,
        g: 0.5,
        b: 0.62,
      });
    }

    /* --- 3 additive haze sheets: glass bloom, mid fog, far horizon fog --- */
    hazeEntries.push({
      x: MAIN_WINDOW.x,
      y: MAIN_WINDOW.y,
      z: 5.25,
      sx: 6.6,
      sy: 4.6,
      ry: Math.PI,
      color: 0x9db3d0,
      amp: 0.25,
      rate: 0.1,
      phase: 0.4,
    });
    hazeEntries.push({
      x: MAIN_WINDOW.x - 2.4,
      y: MAIN_WINDOW.y + 0.5,
      z: 11.5,
      sx: 20.0,
      sy: 11.0,
      ry: Math.PI,
      color: 0x7d95b5,
      amp: 0.8,
      rate: 0.055,
      phase: 1.9,
    });
    hazeEntries.push({
      x: MAIN_WINDOW.x - 4.2,
      y: MAIN_WINDOW.y + 1.0,
      z: 19.0,
      sx: 34.0,
      sy: 19.0,
      ry: Math.PI,
      color: 0x6f88aa,
      amp: 1.1,
      rate: 0.035,
      phase: 3.1,
    });

    instanceKit(group, MAT.box(1, 1, 1), nearMaterial, nearBoxes, "outsideNearBoxes");
    instanceKit(group, MAT.cylinder(0.5, 0.5, 1, 10), nearMaterial, nearCylinders, "outsideNearCylinders");
    instanceKit(group, MAT.box(1, 1, 1), farMaterial, midBoxes, "outsideMidBlocks");
    instanceKit(group, MAT.box(1, 1, 1), farMaterial, farBoxes, "outsideFarBlocks");
    const glowMesh = instanceKit(group, MAT.plane(1, 1), glowMaterial, glowEntries, "outsideGlowKit");
    const hazeMesh = instanceKit(group, MAT.plane(1, 1), hazeMaterial, hazeEntries, "outsideHaze");
    refs.outsideGlow = { mesh: glowMesh, smoke: smokeEntries };
    refs.outsideHaze = { mesh: hazeMesh, sheets: hazeEntries };
    refs.windowHaze = hazeMesh;

    /* --- 80 outside snow points drifting down in front of the city --- */
    const count = OUTSIDE.snowCount;
    const positions = new Float32Array(count * 3);
    const base = new Float32Array(count * 3);
    const speed = new Float32Array(count);
    for (let i = 0; i < count; i += 1) {
      const px = OUTSIDE_SNOW.xMin + outsideRandom() * (OUTSIDE_SNOW.xMax - OUTSIDE_SNOW.xMin);
      const py = OUTSIDE_SNOW.minY + outsideRandom() * (OUTSIDE_SNOW.maxY - OUTSIDE_SNOW.minY);
      const pz = OUTSIDE_SNOW.zMin + outsideRandom() * (OUTSIDE_SNOW.zMax - OUTSIDE_SNOW.zMin);
      positions[i * 3] = px;
      positions[i * 3 + 1] = py;
      positions[i * 3 + 2] = pz;
      base[i * 3] = px;
      base[i * 3 + 1] = py;
      base[i * 3 + 2] = pz;
      speed[i] = 0.35 + outsideRandom() * 0.55;
    }
    const snowGeometry = new THREE.BufferGeometry();
    snowGeometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    const outsideSnow = new THREE.Points(snowGeometry, MAT.get("snowPoint"));
    outsideSnow.name = "outsideSnow";
    outsideSnow.userData.kind = "outsideSnow";
    outsideSnow.renderOrder = 4;
    outsideSnow.frustumCulled = false;
    outsideSnow.raycast = () => {};
    group.add(outsideSnow);
    refs.outsideSnow = { points: outsideSnow, base, speed };

    /* QA budget facts: exact object counts and exact primitive triangle totals
     * (plus the single backdrop quad). The draw-call count is one per mesh. */
    refs.outsideQA = {
      nearObjects: nearBoxes.length + nearCylinders.length,
      midObjects: midBoxes.length,
      farObjects: farBoxes.length,
      lights: warmWindowCount,
      snow: count,
      haze: hazeEntries.length,
      drawCalls: 1 + 5 + 1 + 1,
      triangles:
        GEOMETRY_TRIANGLES.plane +
        nearBoxes.length * GEOMETRY_TRIANGLES.box +
        nearCylinders.length * GEOMETRY_TRIANGLES.cylinder +
        midBoxes.length * GEOMETRY_TRIANGLES.box +
        farBoxes.length * GEOMETRY_TRIANGLES.box +
        glowEntries.length * GEOMETRY_TRIANGLES.plane +
        hazeEntries.length * GEOMETRY_TRIANGLES.plane,
      newMaterials: 3,
      reusedMaterials: 3,
      ranges: {
        near: [OUTSIDE.near.zMin, OUTSIDE.near.zMax],
        mid: [OUTSIDE.mid.zMin, OUTSIDE.mid.zMax],
        far: [OUTSIDE.far.zMin, OUTSIDE.far.zMax],
      },
      backdrop: {
        x: Math.round(backdropPos.x * 1000) / 1000,
        y: Math.round(backdropPos.y * 1000) / 1000,
        z: OUTSIDE.backdrop.z,
        width: OUTSIDE.backdrop.width,
        height: OUTSIDE.backdrop.height,
        canvas: "windowFar",
        fog: false,
      },
      moon: { x: MOON.x, y: MOON.y, z: MOON.z, size: MOON.size },
      shadows: false,
      postProcessing: false,
    };

    updateOutsideDepth(0);
  }

  /* ------------------------------------------------------------------ *
   * door on the south wall: solid, no glass, no transom / window above
   * ------------------------------------------------------------------ */

  function buildDoor() {
    const doorX = DOOR.x;
    const wallZ = -ROOM.depth / 2;
    const frameZ = wallZ + 0.07;

    const frame = new THREE.InstancedMesh(MAT.box(1, 1, 1), MAT.get("steel"), 6);
    let index = 0;
    for (const dx of [-0.56, 0.56]) {
      instanceAt(frame, index, doorX + dx, 1.2, frameZ, 0.09, 2.4, 0.12);
      index += 1;
    }
    instanceAt(frame, index, doorX, 2.36, frameZ, 1.22, 0.1, 0.12);
    index += 1;
    for (const dy of [0.62, 1.28]) {
      instanceAt(frame, index, doorX, dy, frameZ + 0.02, 1.0, 0.03, 0.02);
      index += 1;
    }
    instanceAt(frame, index, doorX, 0.02, frameZ, 1.2, 0.04, 0.22);
    frame.instanceMatrix.needsUpdate = true;
    scene.add(frame);

    addBox(scene, 1.0, 2.28, 0.07, MAT.get("steelDark"), doorX, 1.14, wallZ + 0.055);
    addBox(scene, 0.34, 0.04, 0.06, MAT.get("brass"), doorX - 0.18, 1.02, wallZ + 0.1);
    addPlane(scene, 0.56, 0.22, MAT.get("exitSign"), doorX, 2.62, wallZ + 0.03);
    addFloorDecal(scene, 1.6, 0.8, shadowMaterial(0.32), doorX, 0.008, wallZ + 0.7);
    refs.doorPosition = { x: doorX, z: wallZ + 0.06 };
  }

  /* ------------------------------------------------------------------ *
   * east-wall industrial conveyor hatch (docs/14 §1.2)
   * Scene owns the real wall opening (buildRoomShell), this static steel
   * frame/reveal/header and the cold spill inside the room. The animated dock
   * plate, belt slats, door leaf and their timings are rig-owned (v0.7.3
   * split) so there is exactly one belt and one door in the build.
   * ------------------------------------------------------------------ */

  function buildHatch() {
    const group = new THREE.Group();
    group.name = "conveyorHatch";
    group.userData.type = "conveyor-hatch";
    group.userData.id = "conveyor-hatch";
    group.userData.kind = "conveyorHatch";

    const frameX = HATCH.x;
    const opening = HATCH_OPENING;
    const frame = new THREE.InstancedMesh(MAT.box(1, 1, 1), MAT.get("steelDark"), 12);
    let index = 0;
    /* posts just outside the opening + header beam + threshold lip */
    for (const z of [opening.minZ - 0.05, opening.maxZ + 0.05]) {
      instanceAt(frame, index, frameX - 0.02, HATCH.y, z, 0.16, HATCH.height + 0.26, 0.10);
      index += 1;
    }
    instanceAt(frame, index, frameX - 0.02, opening.maxY + 0.07, HATCH.z, 0.16, 0.14, HATCH.width + 0.22);
    index += 1;
    instanceAt(frame, index, frameX - 0.02, opening.minY - 0.045, HATCH.z, 0.20, 0.09, HATCH.width + 0.16);
    index += 1;
    /* reveal lining: top + both jambs so the opening reads as a thick portal */
    instanceAt(frame, index, frameX, opening.maxY - 0.03, HATCH.z, 0.28, 0.06, HATCH.width);
    index += 1;
    for (const z of [opening.minZ + 0.03, opening.maxZ - 0.03]) {
      instanceAt(frame, index, frameX, HATCH.y, z, 0.28, HATCH.height, 0.06);
      index += 1;
    }
    /* wall brackets outside the leaf travel (static trim) */
    for (const z of [-0.34, 1.54]) {
      instanceAt(frame, index, frameX - 0.03, opening.minY + 0.12, z, 0.12, 0.16, 0.14);
      index += 1;
    }
    frame.count = index;
    frame.instanceMatrix.needsUpdate = true;
    frame.frustumCulled = false;
    frame.name = "conveyorHatchFrame";
    frame.userData.type = "conveyor-hatch";
    frame.raycast = () => {};
    group.add(frame);

    /* Static roller housing above the opening: the rig-owned hatch door leaf
     * slides UP inside the opening (travel = hatch height + 0.02, so its top
     * reaches ~y=2.90); this housing covers y 1.925..2.975 and hides it. It is
     * trim, not the animated leaf (v0.7.3 split). */
    const housing = addBox(
      group,
      0.24,
      1.05,
      HATCH.width + 0.30,
      MAT.get("steelDark"),
      frameX - 0.07,
      opening.maxY + 0.525,
      HATCH.z
    );
    housing.name = "conveyorHatchHousing";
    housing.raycast = () => {};
    housing.userData.type = "conveyor-hatch";

    /* hazard trim on the housing face above the opening (static) */
    const hazard = addBox(
      group,
      0.03,
      0.10,
      HATCH.width + 0.14,
      MAT.get("hazard"),
      frameX - 0.185,
      opening.maxY + 0.07,
      HATCH.z
    );
    hazard.raycast = () => {};
    hazard.userData.type = "conveyor-hatch";

    /* cool spill on the wall around the hatch and on the floor in front of it */
    addWallDecal(
      group,
      1.9,
      1.5,
      MAT.clone("poolCool", { opacity: 0.42 }),
      HATCH_OPENING.wallX - 0.012,
      HATCH.y,
      HATCH.z,
      -Math.PI / 2
    );
    addFloorDecal(group, 2.1, 1.5, MAT.clone("poolCool", { opacity: 0.34 }), HATCH_OPENING.wallX - 1.05, 0.007, HATCH.z);

    scene.add(group);
    refs.hatchGroup = group;
    refs.hatchFrame = frame;
    refs.hatchHousing = housing;
    HATCH_META.group = group;
    HATCH_META.frame = frame;
    HATCH_META.housing = housing;
  }

  /* ------------------------------------------------------------------ *
   * exterior service alley behind the east hatch (docs/14 §1.2)
   * 4 draw calls / <500 triangles: dark brick back wall, one instanced mesh
   * (side returns, bins, pipes, snow drift, coping), an additive cold glow and
   * 40 falling snow points. Basic materials only, no assets, no lights.
   * ------------------------------------------------------------------ */

  function buildAlley() {
    const group = new THREE.Group();
    group.name = "outsideAlley";
    group.userData.kind = "outsideAlley";
    scene.add(group);
    refs.outsideAlley = group;

    const back = new THREE.Mesh(MAT.plane(4.8, 3.6), MAT.get("alleyBrick"));
    back.name = "alleyBackWall";
    back.position.set(ALLEY.backX, 1.8, HATCH.z);
    back.rotation.y = -Math.PI / 2;
    back.raycast = () => {};
    back.frustumCulled = false;
    group.add(back);

    const entries = [];
    const push = (x, y, z, sx, sy, sz, color) => entries.push({ x, y, z, sx, sy, sz, color });
    const zIn = HATCH.z - ALLEY.sideInset;
    const zOut = HATCH.z + ALLEY.sideInset;
    const wallX = ROOM.width / 2;
    /* side returns keep the alley closed from angled viewpoints */
    push(wallX + 1.0, 1.7, zIn - 0.10, 1.9, 3.4, 0.22, 0x0a1118);
    push(wallX + 1.0, 1.7, zOut + 0.10, 1.9, 3.4, 0.22, 0x0a1118);
    /* snowy ground + drift against the back wall */
    push(wallX + 1.05, 0.04, HATCH.z, 2.1, 0.08, ALLEY.sideInset * 2 + 0.4, 0x8ea3bd);
    push(ALLEY.backX - 0.35, 0.12, HATCH.z, 0.6, 0.24, 2.4, 0xb3c6db);
    /* skip / bin silhouettes just outside the hatch */
    push(wallX + 1.05, 0.44, HATCH.z - 0.95, 0.64, 0.88, 0.62, 0x141d27);
    push(wallX + 1.15, 0.37, HATCH.z - 0.28, 0.52, 0.74, 0.52, 0x1a2531);
    push(wallX + 1.05, 0.90, HATCH.z - 0.95, 0.70, 0.06, 0.68, 0x0b1118);
    push(wallX + 1.15, 0.76, HATCH.z - 0.28, 0.58, 0.05, 0.58, 0x0b1118);
    /* downpipe + coping + a frozen puddle */
    push(ALLEY.backX - 0.18, 1.7, zOut - 0.2, 0.08, 3.2, 0.08, 0x05090e);
    push(ALLEY.backX - 0.22, 3.3, HATCH.z, 0.30, 0.10, 4.2, 0x05090e);
    push(wallX + 1.6, 0.02, HATCH.z + 0.7, 0.9, 0.03, 0.8, 0x5d7086);
    instanceKit(group, MAT.box(1, 1, 1), MAT.get("outsideNear"), entries, "alleyBoxes");

    const glowMaterial = MAT.clone("glow", { color: 0xa9c9e8, opacity: 0.5 });
    const glow = new THREE.Mesh(MAT.plane(1, 1), glowMaterial);
    glow.name = "alleyGlow";
    glow.position.set(ALLEY.backX - 0.45, 2.15, HATCH.z - 0.75);
    glow.rotation.y = -Math.PI / 2;
    glow.scale.set(2.4, 1.7, 1);
    glow.renderOrder = 4;
    glow.raycast = () => {};
    glow.frustumCulled = false;
    group.add(glow);
    refs.alleyGlow = glow;

    /* 40 snow points falling through the alley volume */
    const count = ALLEY.snowCount;
    const positions = new Float32Array(count * 3);
    const base = new Float32Array(count * 3);
    const speed = new Float32Array(count);
    for (let i = 0; i < count; i += 1) {
      const px = wallX + 0.2 + Math.random() * 1.6;
      const py = 0.25 + Math.random() * 2.7;
      const pz = HATCH.z - 1.35 + Math.random() * 2.7;
      positions[i * 3] = px;
      positions[i * 3 + 1] = py;
      positions[i * 3 + 2] = pz;
      base[i * 3] = px;
      base[i * 3 + 1] = py;
      base[i * 3 + 2] = pz;
      speed[i] = 0.2 + Math.random() * 0.35;
    }
    const snowGeometry = new THREE.BufferGeometry();
    snowGeometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    const snow = new THREE.Points(snowGeometry, MAT.get("snowPoint"));
    snow.name = "alleySnow";
    snow.renderOrder = 4;
    snow.frustumCulled = false;
    snow.raycast = () => {};
    snow.userData.kind = "alleySnow";
    group.add(snow);
    refs.alleySnow = { points: snow, base, speed };

    refs.alleyQA = {
      drawCalls: 4,
      triangles: GEOMETRY_TRIANGLES.plane + entries.length * GEOMETRY_TRIANGLES.box + GEOMETRY_TRIANGLES.plane,
      meshes: 4,
      boxes: entries.length,
      snow: count,
      materials: ["alleyBrick", "outsideNear", "glow", "snowPoint"],
      shadows: false,
      postProcessing: false,
    };
    HATCH_META.alley = refs.alleyQA;
  }

  /* ------------------------------------------------------------------ *
   * hanging work lamps + fake warm light pools (no real-time shadows),
   * re-spaced for the 15 m room
   * ------------------------------------------------------------------ */

  function buildLamps() {
    const lampX = [-5.2, -1.7, 1.8, 5.3];
    const lampZ = TABLE_CENTER.z;
    const shadeY = ROOM.height - 1.45;
    const bulbY = shadeY - 0.15;

    const glowMaterial = new THREE.SpriteMaterial({
      map: MAT.texture("glow"),
      color: 0xffcf8a,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      opacity: 0.5,
    });
    refs.lampGlowMaterial = glowMaterial;

    const cords = new THREE.InstancedMesh(
      MAT.cylinder(0.012, 0.012, ROOM.height - shadeY, 6),
      MAT.get("steelDark"),
      lampX.length
    );
    const shades = new THREE.InstancedMesh(new THREE.ConeGeometry(0.34, 0.28, 18, 1, true), MAT.get("lampShade"), lampX.length);
    const bulbs = new THREE.InstancedMesh(MAT.sphere(0.07, 12), MAT.get("bulb"), lampX.length);
    const floorPools = new THREE.InstancedMesh(MAT.plane(1, 1), MAT.get("poolWarm"), lampX.length);
    const tablePools = new THREE.InstancedMesh(MAT.plane(1, 1), MAT.clone("poolWarm", { opacity: 0.55 }), lampX.length);
    const ceilingGlows = new THREE.InstancedMesh(MAT.plane(1, 1), MAT.clone("poolWarm", { opacity: 0.5 }), lampX.length);
    for (let i = 0; i < lampX.length; i += 1) {
      const x = lampX[i];
      instanceAt(cords, i, x, (ROOM.height + shadeY) / 2, lampZ, 1, 1, 1);
      instanceAt(shades, i, x, shadeY, lampZ, 1, 1, 1);
      instanceAt(bulbs, i, x, bulbY, lampZ, 1, 1, 1);
      instanceAt(floorPools, i, x, 0.008, lampZ, 3.6, 2.6, 1, -Math.PI / 2);
      instanceAt(tablePools, i, x, TABLE_TOP_Y + 0.005, lampZ, 2.2, 1.4, 1, -Math.PI / 2);
      instanceAt(ceilingGlows, i, x, ROOM.height - 0.012, lampZ, 1.6, 1.3, 1, Math.PI / 2);
      refs.lampPositions.push({ x, y: bulbY, z: lampZ });
      const glow = new THREE.Sprite(glowMaterial);
      glow.position.set(x, bulbY, lampZ);
      glow.scale.set(1.6, 1.6, 1);
      glow.renderOrder = 4;
      scene.add(glow);
    }
    for (const mesh of [cords, shades, bulbs, floorPools, tablePools, ceilingGlows]) {
      mesh.instanceMatrix.needsUpdate = true;
      mesh.renderOrder = 2;
      scene.add(mesh);
    }
    floorPools.renderOrder = 2;
    tablePools.renderOrder = 2;
    ceilingGlows.renderOrder = 2;
  }

  /* ------------------------------------------------------------------ *
   * wall pipes, barrels, clipboard and board back-shadows
   * ------------------------------------------------------------------ */

  function buildDressing() {
    const pipe = new THREE.Mesh(MAT.cylinder(0.06, 0.06, ROOM.depth - 0.4, 10), MAT.get("steel"));
    pipe.rotation.x = Math.PI / 2;
    pipe.position.set(ROOM.width / 2 - 0.16, 4.15, 0);
    scene.add(pipe);

    /* second pipe runs along the top of the north wall, tucked between the
     * taller v0.7.2 window lintel and the ceiling, clear of the joist ends */
    const pipe2 = new THREE.Mesh(MAT.cylinder(0.045, 0.045, ROOM.width - 0.5, 10), MAT.get("steelDark"));
    pipe2.rotation.z = Math.PI / 2;
    pipe2.position.set(0, 4.9, ROOM.depth / 2 - 0.07);
    scene.add(pipe2);

    const barrels = new THREE.InstancedMesh(MAT.cylinder(0.24, 0.28, 0.62, 12), MAT.get("woodDark"), 3);
    const barrelSpots = [
      { x: 6.4, y: 0.31, z: -4.2 },
      { x: 5.85, y: 0.28, z: -4.6 },
      { x: 6.75, y: 0.27, z: -4.6 },
    ];
    for (let i = 0; i < barrelSpots.length; i += 1) {
      instanceAt(barrels, i, barrelSpots[i].x, barrelSpots[i].y, barrelSpots[i].z, 1, 1, 1);
    }
    barrels.instanceMatrix.needsUpdate = true;
    scene.add(barrels);

    /* shift clipboard just left of the tech board (tech board x 0.4..2.8) */
    const clipboardX = 0.08;
    addBox(scene, 0.46, 0.34, 0.035, MAT.get("wood"), clipboardX, 1.95, ROOM.depth / 2 - 0.045);
    addPlane(scene, 0.38, 0.27, MAT.get("paper"), clipboardX, 1.95, ROOM.depth / 2 - 0.0635, 0, Math.PI);

    /* soft fake shadows behind the Lead-owned boards (board.js draws the faces) */
    addWallDecal(
      scene,
      2.7,
      1.9,
      shadowMaterial(0.42),
      ANCHORS.techBoard.x,
      ANCHORS.techBoard.y,
      ROOM.depth / 2 - 0.004,
      Math.PI
    );
    addWallDecal(
      scene,
      1.6,
      1.15,
      shadowMaterial(0.42),
      ANCHORS.noticeBoard.x,
      ANCHORS.noticeBoard.y,
      -ROOM.depth / 2 + 0.004,
      0
    );
  }

  /* ------------------------------------------------------------------ *
   * lights: one warm ambient + one warm directional (GDD budget); the cool /
   * warm contrast comes from emissive props and additive light pools.
   * ------------------------------------------------------------------ */

  function buildLights() {
    const ambient = new THREE.AmbientLight(0xffe3c2, LIGHT_BASE.ambient);
    scene.add(ambient);
    refs.ambient = ambient;
    const key = new THREE.DirectionalLight(0xffc98f, LIGHT_BASE.key);
    key.position.set(-5.2, 4.6, 4.4);
    key.target.position.set(0.6, 0.9, 0.4);
    scene.add(key);
    scene.add(key.target);
    refs.key = key;
  }

  /* ------------------------------------------------------------------ *
   * window animation: inside snow drift, outside snow fall and the additive
   * smoke/haze motion. No Canvas-plane parallax any more (docs/12 搂6.1) - the
   * depth comes from the real 3D geometry, and only haze drift + snow move.
   * ------------------------------------------------------------------ */

  function updateWindowSnow(dt) {
    const snow = refs.windowSnow;
    const base = refs.windowSnowBase;
    const speed = refs.windowSnowSpeed;
    if (!snow || !base || !speed) return;
    if (REDUCED_MOTION) return;
    const positions = snow.geometry.attributes.position.array;
    const halfW = (MAIN_WINDOW.width - 0.16) / 2;
    const halfH = (MAIN_WINDOW.height - 0.12) / 2;
    for (let i = 0; i < speed.length; i += 1) {
      const ix = i * 3;
      positions[ix + 1] -= speed[i] * dt;
      if (positions[ix + 1] < MAIN_WINDOW.y - halfH) {
        positions[ix + 1] = MAIN_WINDOW.y + halfH;
        positions[ix] = base[ix] + (Math.random() - 0.5) * 0.12;
      }
      positions[ix] = base[ix] + Math.sin(elapsed * 0.4 + i * 1.3) * 0.035;
    }
    snow.geometry.attributes.position.needsUpdate = true;
  }

  function updateOutsideSnow(dt) {
    const data = refs.outsideSnow;
    if (!data || REDUCED_MOTION) return;
    const positions = data.points.geometry.attributes.position.array;
    const base = data.base;
    const speed = data.speed;
    for (let i = 0; i < speed.length; i += 1) {
      const ix = i * 3;
      positions[ix + 1] -= speed[i] * dt;
      if (positions[ix + 1] < OUTSIDE_SNOW.minY) {
        positions[ix + 1] = OUTSIDE_SNOW.maxY;
        positions[ix] = base[ix] + (Math.random() - 0.5) * 0.8;
      }
      positions[ix] = base[ix] + Math.sin(elapsed * 0.22 + i * 0.9) * 0.16;
    }
    data.points.geometry.attributes.position.needsUpdate = true;
  }

  /* Service-alley snow behind the east hatch (rig-owned door leaf hides it while
   * the hatch is closed, so this runs regardless of hatch state). */
  function updateAlleySnow(dt) {
    const data = refs.alleySnow;
    if (!data || REDUCED_MOTION) return;
    const positions = data.points.geometry.attributes.position.array;
    const base = data.base;
    const speed = data.speed;
    const minY = 0.2;
    const maxY = 2.95;
    for (let i = 0; i < speed.length; i += 1) {
      const ix = i * 3;
      positions[ix + 1] -= speed[i] * dt;
      if (positions[ix + 1] < minY) {
        positions[ix + 1] = maxY;
        positions[ix] = base[ix] + (Math.random() - 0.5) * 0.35;
      }
      positions[ix] = base[ix] + Math.sin(elapsed * 0.25 + i * 0.8) * 0.12;
    }
    data.points.geometry.attributes.position.needsUpdate = true;
  }

  function updateOutsideDepth(dt) {
    const glow = refs.outsideGlow;
    if (glow) {
      const mesh = glow.mesh;
      let matricesTouched = false;
      let colorsTouched = false;
      for (const smoke of glow.smoke) {
        const progress = REDUCED_MOTION ? 0.5 : (elapsed * smoke.speed + smoke.phase) % 1;
        const scale = smoke.size * (0.55 + progress * 1.9);
        dummy.position.set(smoke.x, smoke.y + smoke.rise * progress, smoke.z);
        dummy.rotation.set(0, Math.PI, 0);
        dummy.scale.set(scale, scale, 1);
        dummy.updateMatrix();
        mesh.setMatrixAt(smoke.index, dummy.matrix);
        const fade = Math.sin(Math.PI * progress) * 0.55;
        colorScratch.setRGB(smoke.r * fade, smoke.g * fade, smoke.b * fade);
        mesh.setColorAt(smoke.index, colorScratch);
        matricesTouched = true;
        colorsTouched = true;
      }
      if (matricesTouched) mesh.instanceMatrix.needsUpdate = true;
      if (colorsTouched && mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
    const haze = refs.outsideHaze;
    if (haze) {
      for (const sheet of haze.sheets) {
        const drift = REDUCED_MOTION ? 0 : Math.sin(elapsed * sheet.rate + sheet.phase) * sheet.amp;
        const bob = REDUCED_MOTION ? 0 : Math.cos(elapsed * sheet.rate * 0.7 + sheet.phase) * sheet.amp * 0.35;
        dummy.position.set(sheet.x + drift, sheet.y + bob, sheet.z);
        dummy.rotation.set(0, Math.PI, 0);
        dummy.scale.set(sheet.sx, sheet.sy, 1);
        dummy.updateMatrix();
        haze.mesh.setMatrixAt(sheet.index, dummy.matrix);
      }
      haze.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  function updateWindow(dt) {
    updateWindowSnow(dt);
    updateOutsideSnow(dt);
    updateAlleySnow(dt);
    updateOutsideDepth(dt);
  }

  function resetWindowFx() {
    if (refs.windowSnow && refs.windowSnowBase) {
      const positions = refs.windowSnow.geometry.attributes.position.array;
      positions.set(refs.windowSnowBase);
      refs.windowSnow.geometry.attributes.position.needsUpdate = true;
    }
    if (refs.outsideSnow) {
      const positions = refs.outsideSnow.points.geometry.attributes.position.array;
      positions.set(refs.outsideSnow.base);
      refs.outsideSnow.points.geometry.attributes.position.needsUpdate = true;
    }
    if (refs.alleySnow) {
      const positions = refs.alleySnow.points.geometry.attributes.position.array;
      positions.set(refs.alleySnow.base);
      refs.alleySnow.points.geometry.attributes.position.needsUpdate = true;
    }
    updateOutsideDepth(0);
  }

  /* Golden inspection moment: warm lights + fog dim, background takes a dark
   * gold cast. All lerped per frame (no tweens -> world busy flags untouched). */
  function updateInspection(dt, state) {
    const data = state && state.data ? state.data : null;
    const ended = !!(state && state.ended);
    const inspecting = !!(data && data.challenge === 3 && !ended);
    const goldenActive = !!(data && data.huntGolden === 1 && !ended);
    const targetDim = goldenActive ? 0.34 : 1;
    inspectDim += (targetDim - inspectDim) * Math.min(1, dt * 3.0);
    goldenMix += ((goldenActive ? 1 : 0) - goldenMix) * Math.min(1, dt * 2.6);
    if (refs.ambient) refs.ambient.intensity = LIGHT_BASE.ambient * inspectDim;
    if (refs.key) refs.key.intensity = LIGHT_BASE.key * inspectDim;
    scene.background.copy(BG_NORMAL).lerp(BG_GOLD, goldenMix);
    if (scene.fog) {
      scene.fog.color.copy(scene.background);
      scene.fog.density = LIGHT_BASE.fog + goldenMix * 0.03;
    }
    refs.inspection.inspecting = inspecting;
    refs.inspection.goldenActive = goldenActive;
    refs.inspection.dim = Math.round(inspectDim * 1000) / 1000;
    refs.inspection.goldenMix = Math.round(goldenMix * 1000) / 1000;
  }

  function getInspectionVisual() {
    return {
      inspecting: refs.inspection.inspecting,
      goldenActive: refs.inspection.goldenActive,
      dim: refs.inspection.dim,
      goldenMix: refs.inspection.goldenMix,
    };
  }

  /* ------------------------------------------------------------------ *
   * build / lifecycle
   * ------------------------------------------------------------------ */

  function build() {
    if (built) return;
    built = true;
    buildRoomShell();
    buildTable();
    buildWindow();
    buildOutside();
    buildDoor();
    buildHatch();
    buildAlley();
    buildLamps();
    buildDressing();
    buildLights();
    GW.world.scene = scene;
    if (GW.world.rig && typeof GW.world.rig.init === "function") GW.world.rig.init(scene);
    if (GW.world.objects && GW.world.objects.init) GW.world.objects.init(null);
    if (GW.world.fx && GW.world.fx.init && !GW.world.fx.isInitialized()) GW.world.fx.init(scene);
  }

  function applySpawnView() {
    camera.position.set(spawn.x, PLAYER.eyeY, spawn.z);
    setView(spawn.yaw, spawn.pitch);
  }

  let yaw = spawn.yaw;
  let pitch = spawn.pitch;
  const pitchLimit = ((LOOK.pitchLimitDeg || 80) * Math.PI) / 180;

  function setView(nextYaw, nextPitch) {
    yaw = nextYaw;
    pitch = Math.max(-pitchLimit, Math.min(pitchLimit, nextPitch));
    camera.rotation.set(pitch, yaw, 0, "YXZ");
  }

  function getView() {
    return { yaw, pitch };
  }

  function isInZone(x, z, zone, margin) {
    const m = margin || 0;
    return !!zone && x >= zone.minX - m && x <= zone.maxX + m && z >= zone.minZ - m && z <= zone.maxZ + m;
  }

  function meshStats() {
    const stats = {
      meshes: 0,
      visible: 0,
      sprites: 0,
      points: 0,
      lines: 0,
      lights: 0,
      drawCalls: lastDrawCalls,
      triangles: lastTriangles,
    };
    scene.traverse((object) => {
      if (object.isLight) stats.lights += 1;
      if (object.isSprite) {
        stats.sprites += 1;
        if (object.visible) stats.visible += 1;
      } else if (object.isPoints) {
        stats.points += 1;
        if (object.visible) stats.visible += 1;
      } else if (object.isLine) {
        stats.lines += 1;
        if (object.visible) stats.visible += 1;
      } else if (object.isMesh) {
        stats.meshes += 1;
        if (object.visible) stats.visible += 1;
      }
    });
    stats.drawCalls = lastDrawCalls;
    stats.triangles = lastTriangles;
    return stats;
  }

  function outsideDepthQA() {
    const budget = refs.outsideQA || {};
    return {
      near: budget.nearObjects || 0,
      mid: budget.midObjects || 0,
      far: budget.farObjects || 0,
      lights: budget.lights || 0,
      snow: budget.snow || 0,
      haze: budget.haze || 0,
      drawCalls: budget.drawCalls || 0,
      triangles: budget.triangles || 0,
      materials: budget.newMaterials || 0,
      newMaterials: budget.newMaterials || 0,
      reusedMaterials: budget.reusedMaterials || 0,
      ranges: budget.ranges || null,
      backdrop: budget.backdrop || null,
      moon: budget.moon || null,
      parallax: "real-3d",
      shadows: false,
      postProcessing: false,
    };
  }

  /* QA hook: frozen scene facts (docs/14 §1/§7, docs/13 keeps v0.7.2 detail). */
  function getSceneQA() {
    const rig = GW.world.rig;
    let rigState = null;
    if (rig && typeof rig.getRigState === "function") {
      try {
        rigState = rig.getRigState();
      } catch (error) {
        rigState = null;
      }
    }
    const exposed = rigState
      ? typeof rigState.exposed === "number"
        ? rigState.exposed
        : Array.isArray(rigState.exposed)
          ? rigState.exposed.length
          : typeof rigState.exposedCount === "number"
            ? rigState.exposedCount
            : 0
      : 0;
    return {
      room: { width: ROOM.width, depth: ROOM.depth, height: ROOM.height },
      bounds: { minX: bounds.minX, maxX: bounds.maxX, minZ: bounds.minZ, maxZ: bounds.maxZ },
      table: {
        length: TABLE.length,
        width: TABLE.width,
        topY: TABLE_TOP_Y,
        rect: { minX: TABLE_RECT.minX, maxX: TABLE_RECT.maxX, minZ: TABLE_RECT.minZ, maxZ: TABLE_RECT.maxZ },
        slots: TABLE_SLOTS.map((slot) => ({ x: slot.x, z: slot.z })),
        tray: { x: TRAY_POS.x, z: TRAY_POS.z, capacity: TRAY_CAPACITY },
        conveyor: { x: CONVEYOR_SPOT.x, z: CONVEYOR_SPOT.z },
        pileOffset: { z: PILE_OFFSET_Z },
      },
      spawn: { x: spawn.x, z: spawn.z, yaw: spawn.yaw, pitch: spawn.pitch },
      interact: { range: INTERACT.range },
      pileOrigin: { x: PILE_ORIGIN.x, z: PILE_ORIGIN.z },
      windows: [
        {
          id: "main",
          x: MAIN_WINDOW.x,
          y: MAIN_WINDOW.y,
          z: ROOM.depth / 2,
          width: MAIN_WINDOW.width,
          height: MAIN_WINDOW.height,
          glassMeshes: refs.windowGlass ? 1 : 0,
          /* depth layers are real 3D now (near/mid/far); no painted parallax
           * planes remain, hence canvasLayers=0 / parallax=false. */
          layers: 3,
          canvasLayers: refs.windowLayers.length,
          parallax: false,
          depth: outsideDepthQA(),
        },
      ],
      door: { glassMeshes: 0, transomMeshes: 0, x: DOOR.x },
      /* v0.7.3: ONE main view window on the north wall + ONE industrial cargo
       * hatch on the east wall (never call the hatch a second view window). */
      viewWindows: 1,
      industrialHatches: 1,
      conveyorHatch: {
        wall: HATCH_META.wall,
        wallX: HATCH_META.wallX,
        hatch: {
          x: HATCH_META.x,
          y: HATCH_META.y,
          z: HATCH_META.z,
          width: HATCH_META.width,
          height: HATCH_META.height,
        },
        opening: {
          minX: HATCH_META.opening.minX,
          maxX: HATCH_META.opening.maxX,
          minY: HATCH_META.opening.minY,
          maxY: HATCH_META.opening.maxY,
          minZ: HATCH_META.opening.minZ,
          maxZ: HATCH_META.opening.maxZ,
        },
        dock: {
          x: HATCH_META.dock.x,
          y: HATCH_META.dock.y,
          z: HATCH_META.dock.z,
          width: HATCH_META.dock.width,
          depth: HATCH_META.dock.depth,
        },
        belt: {
          minX: HATCH_META.belt.minX,
          maxX: HATCH_META.belt.maxX,
          width: HATCH_META.belt.width,
          topY: HATCH_META.belt.topY,
        },
        zone: {
          minX: HATCH_META.zone.minX,
          maxX: HATCH_META.zone.maxX,
          minZ: HATCH_META.zone.minZ,
          maxZ: HATCH_META.zone.maxZ,
        },
        frameMeshes: refs.hatchFrame ? 1 : 0,
        frameInstances: refs.hatchFrame ? refs.hatchFrame.count : 0,
        frameMaterial: "steelDark",
        housing: {
          x: HATCH_META.x - 0.07,
          y: HATCH_META.opening.maxY + 0.525,
          z: HATCH_META.z,
          width: 0.24,
          height: 1.05,
          depth: HATCH_META.width + 0.3,
        },
        doorTravelY: HATCH_META.height + 0.02,
        animatedBy: "rig",
        isViewWindow: false,
        alley: refs.alleyQA || null,
      },
      anchors: {
        techBoard: {
          x: ANCHORS.techBoard.x,
          y: ANCHORS.techBoard.y,
          z: ANCHORS.techBoard.z,
          rotationY: ANCHORS.techBoard.rotationY,
          width: ANCHORS.techBoard.width,
          height: ANCHORS.techBoard.height,
        },
        noticeBoard: {
          x: ANCHORS.noticeBoard.x,
          y: ANCHORS.noticeBoard.y,
          z: ANCHORS.noticeBoard.z,
          rotationY: ANCHORS.noticeBoard.rotationY,
          width: ANCHORS.noticeBoard.width,
          height: ANCHORS.noticeBoard.height,
        },
      },
      pile: {
        visibleCrates: rigState && typeof rigState.visibleCrates === "number" ? rigState.visibleCrates : 0,
        instancedMeshes:
          rigState && typeof rigState.instancedCrateMeshes === "number" ? rigState.instancedCrateMeshes : 0,
        cells: rigState && typeof rigState.cells === "number" ? rigState.cells : 50,
        exposed,
        /* v0.7.1 (docs/10 搂5): multi-open crate rendering facts */
        openCrates:
          rigState && Array.isArray(rigState.openCrates) ? rigState.openCrates.slice() : [],
        openCrateCount:
          rigState && Array.isArray(rigState.openCrates) ? rigState.openCrates.length : 0,
        openShellInstances:
          rigState && typeof rigState.openShellInstances === "number" ? rigState.openShellInstances : 0,
        openBoxInstances:
          rigState && typeof rigState.openBoxInstances === "number" ? rigState.openBoxInstances : 0,
        openShellCap: rigState && typeof rigState.openShellCap === "number" ? rigState.openShellCap : 50,
        openBoxCap: rigState && typeof rigState.openBoxCap === "number" ? rigState.openBoxCap : 400,
      },
    };
  }

  /* ------------------------------------------------------------------ *
   * public API
   * ------------------------------------------------------------------ */

  GW.world.scene = scene;
  GW.world.camera = camera;
  GW.world.renderer = null;
  GW.world.colliders = colliders;
  GW.world.bounds = bounds;
  GW.world.tableRect = TABLE_RECT;
  GW.world.tableTopY = TABLE_TOP_Y;
  GW.world.spawn = spawn;
  GW.world.stations = stations;
  GW.world.zones = zones;
  GW.world.conveyorZone = CONVEYOR_ZONE;
  GW.world.hatch = HATCH_META;
  GW.world.hatchOpening = HATCH_META.opening;
  GW.world.anchors = ANCHORS;
  GW.world.refs = refs;
  GW.world.interact = INTERACT;
  GW.world.isInZone = isInZone;
  GW.world.getMeshStats = meshStats;
  GW.world.getInspectionVisual = getInspectionVisual;
  GW.world.getSceneQA = getSceneQA;

  /* v0.7.3 conveyor anchors (docs/14 §1.2). The animated dock plate, belt and
   * hatch door leaf are rig-owned; scene exposes the shared dock position and a
   * delegating hatch-state helper so interaction/fx have one stable entry. */
  GW.world.getConveyorDockPosition = function getConveyorDockPosition() {
    return { x: CONVEYOR_SPOT.x, y: TABLE_TOP_Y, z: CONVEYOR_SPOT.z };
  };
  GW.world.getHatchState = function getHatchState() {
    const rig = GW.world.rig;
    if (rig && typeof rig.getHatchState === "function") {
      try {
        return rig.getHatchState();
      } catch (error) {
        /* fall through to the rig conveyor state / static metadata */
      }
    }
    if (rig && typeof rig.getConveyorState === "function") {
      try {
        const conveyor = rig.getConveyorState();
        if (conveyor && typeof conveyor === "object") {
          return {
            wall: HATCH_META.wall,
            opening: HATCH_META.opening,
            width: HATCH_META.width,
            height: HATCH_META.height,
            open: !!conveyor.hatchOpen,
            fraction: typeof conveyor.hatchT === "number" ? conveyor.hatchT : 0,
            running: !!conveyor.running,
            phase: typeof conveyor.phase === "string" ? conveyor.phase : "",
            animatedBy: "rig",
          };
        }
      } catch (error) {
        /* fall through to the static metadata */
      }
    }
    return {
      wall: HATCH_META.wall,
      opening: HATCH_META.opening,
      width: HATCH_META.width,
      height: HATCH_META.height,
      open: false,
      fraction: 0,
      animatedBy: "rig",
    };
  };
  GW.world.setHatchOpen = function setHatchOpen(value) {
    const rig = GW.world.rig;
    if (rig && typeof rig.setHatchOpen === "function") {
      try {
        return rig.setHatchOpen(!!value);
      } catch (error) {
        return false;
      }
    }
    return false;
  };

  GW.world.init = function init(nextRenderer, state) {
    renderer = nextRenderer || renderer;
    GW.world.renderer = renderer;
    build();
    if (GW.world.fx && GW.world.fx.init) GW.world.fx.init(scene);
    applySpawnView();
  };

  GW.world.resize = function resize(width, height) {
    camera.aspect = width / Math.max(1, height);
    camera.updateProjectionMatrix();
  };

  GW.world.setView = setView;
  GW.world.getView = getView;
  GW.world.getColliders = function getColliders() {
    return colliders;
  };

  GW.world.reset = function reset(state) {
    build();
    applySpawnView();
    elapsed = 0;
    inspectDim = 1;
    goldenMix = 0;
    if (refs.ambient) refs.ambient.intensity = LIGHT_BASE.ambient;
    if (refs.key) refs.key.intensity = LIGHT_BASE.key;
    scene.background.copy(BG_NORMAL);
    if (scene.fog) {
      scene.fog.color.copy(BG_NORMAL);
      scene.fog.density = LIGHT_BASE.fog;
    }
    refs.inspection.inspecting = false;
    refs.inspection.goldenActive = false;
    refs.inspection.dim = 1;
    refs.inspection.goldenMix = 0;
    resetWindowFx();
  };

  GW.world.update = function update(dt, state, events) {
    build();
    const delta = Math.max(0, Math.min(dt || 0, 0.1));
    elapsed += delta;
    updateWindow(delta);
    updateInspection(delta, state);
    if (!REDUCED_MOTION && refs.lampGlowMaterial) {
      refs.lampGlowMaterial.opacity =
        (0.44 + Math.sin(elapsed * 1.9) * 0.035 + Math.sin(elapsed * 5.3) * 0.015) * (0.4 + 0.6 * inspectDim);
    }
    if (GW.world.rig && typeof GW.world.rig.update === "function") {
      GW.world.rig.update(delta, state, events);
    }
    if (GW.world.objects && GW.world.objects.update) GW.world.objects.update(delta, state, events);
    if (GW.world.fx && GW.world.fx.update) GW.world.fx.update(delta, state);
    if (renderer) {
      renderer.render(scene, camera);
      const renderInfo = renderer.info && renderer.info.render ? renderer.info.render : null;
      lastDrawCalls = renderInfo ? renderInfo.calls : 0;
      lastTriangles = renderInfo ? renderInfo.triangles : 0;
    }
  };

  GW.world.isBuilt = function isBuilt() {
    return built;
  };
})();

