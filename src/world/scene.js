/* OWNER: world-scene — v0.7.8 warehouse room: full-height vertical wood-plank
 * walls with an exposed timber frame, a 7.4 m work table on a steel H-frame
 * base, ONE main north view window with REAL low-poly outside depth, an EAST
 * IRON CARGO WINDOW (the v0.7.4 short belt is DELETED) through a black-canopy
 * portal (no exterior), hanging work lamps, fake light pools, camera + spawn.
 *
 * Public API consumed by boot.js / interaction.js / magic.js / rig / fx.js /
 * board.js:
 *   GW.world.scene, .camera, .renderer
 *   GW.world.colliders, .bounds                 -> walk collision (interaction)
 *   GW.world.tableRect = {minX,maxX,minZ,maxZ}  -> tabletop footprint (world coords)
 *   GW.world.tableTopY = 0.95
 *   GW.world.tableSlots = [{x,z}, ...]          -> 5 box stations (right->left order)
 *   GW.world.spawn = {x, z, yaw, pitch}         -> player start (looking +Z)
 *   GW.world.stations = {table,tray,conveyor,pile,window} station points (+legacy)
 *   GW.world.zones = {table, conveyor, window}  -> 2D rects (conveyor is legacy data)
 *   GW.world.getHatchInteractables()            -> [frame, housing, opening proxy] east-window raycast list
 *   GW.world.windowTarget / .windowMouth        -> frozen east iron window target + mouth point
 *   GW.world.getConveyorBeltPosition()          -> {x,y,z} legacy belt centre (data only, no mesh)
 *   GW.world.getConveyorPourPosition()          -> {x,y,z} east window mouth pour point
 *   GW.world.getConveyorZone()                  -> {minX,maxX,minZ,maxZ} legacy belt rect (data only)
 *   GW.world.workTriangle / .detectorSpot / .goldenSpot -> frozen {x,z} plan points
 *   GW.world.hatch                              -> east cargo portal metadata (+ mask)
 *   GW.world.getHatchState() / setHatchOpen(v)  -> delegate to GW.world.rig door leaf
 *   GW.world.anchors = {techBoard, noticeBoard} -> wall planes owned by board.js
 *   GW.world.refs                              -> scene objects used by rig/magic/fx
 *   GW.world.isInZone(x, z, zone, margin=0)
 *   GW.world.init(renderer, state) / resize(w,h) / reset(state)
 *   GW.world.update(dt, state, events)          -> advances rig+magic+fx, renders
 *   GW.world.setView(yaw, pitch) / getView()
 *   GW.world.getColliders()
 *   GW.world.setAnimationScale(s[, ms]) / getAnimationScale()
 *   GW.world.getMeshStats()                     -> {meshes, visible, sprites, points, lines, lights, drawCalls, triangles}
 *   GW.world.getSceneQA()                       -> frozen scene facts for QA
 *
 * v0.7.5 frozen layout (docs/16 §2, polish contract docs/17 §3):
 *   room 15 x 10 x 5, x in [-7.5,7.5], z in [-5,5], floor y=0, ceiling y=5.
 *   +z is the "north" wall: the ONE main view window, 4.4x2.8 at (-4.2, 3.0),
 *   plus the tech board at (1.6, 2.6). -z is the "south" wall: door at x=+4.8
 *   with no glass and no transom, plus the facts/notice board at x=+6.4.
 *   The table runs along x: 7.4 x 1.6, centre (0.4, 0.6), top y=0.95; its rect
 *   is x in [-3.3,4.1], z in [-0.2,1.4]. Five box stations at z=0.95 with
 *   x = -2.65, -1.60, -0.55, 0.50, 1.55 (array order = process order, rightmost
 *   station next to the pile); poured heaps sit at z=0.45 (pileOffset.z=-0.5).
 *   Tray home (3.35, 0.45). The v0.7.4 SHORT CARGO BELT IS DELETED: scene builds
 *   no belt body/slats/legs/rails and no belt walk collider, so the floor under
 *   x[6.3,7.5] is clear. Only the frozen belt numbers survive as compatibility
 *   data (GW.world.hatch.belt, getConveyorBeltPosition/getConveyorZone and the
 *   tuning layout.conveyor block); no tray rests on a belt any more.
 *   The east-wall portal opening is 1.2 (z) x 0.95 (y) centred (7.49,1.45,0.60)
 *   and is now the IRON WINDOW pick target: the actual steel frame/housing plus
 *   one invisible proxy exactly covering the opening carry
 *   userData.type="conveyor" (frozen internal tolerant target name),
 *   userData.kind="window", userData.id="east-window". The window mouth pour
 *   point is (7.21,1.35,0.60) = (hatch.x-0.28, hatch.y-0.10, hatch.z).
 *   The work triangle is (1.8,-0.5); the fixed foil detector stands on the
 *   table at (2.65,0.15); the golden safe spot is (2.0,0.2). Rig (pile.js) owns
 *   the animated portal door leaf, the tray and the crate pile visuals; scene
 *   owns the wall hole, the static steel frame/reveal/header, the roller
 *   housing, the hazard trim, the opaque black canopy mask and the window pick
 *   proxy.
 *   The 50-crate pile stands on the floor against the west wall, origin
 *   (-5.505, -3.0) per docs/16 §2; r=0 is the front/east row, the open faces
 *   point +x, the whole pile spans x[-7.25,-5.26], z[-3.60,3.60].
 *   Spawn (0.9, 1.6, -1.9) yaw PI pitch -0.06: table in front, window and tech
 *   board on the far wall and to the right, the pile behind-right.
 *
 * East iron window (docs/17 §3; frozen portal facts in docs/16 §2/§3): there is
 * NO exterior behind the east wall in v0.7.5 — the old exterior kit, its masonry
 * back wall, bins, pipes, snow and glow are all removed. Behind the 1.2 x 0.95
 * opening there is only the iron window pick target (raycast frame/housing +
 * the invisible padded opening proxy), the rig-owned animated steel door leaf
 * and a static opaque black Canvas gradient canopy (`hatchMask`) so the player
 * can never see outside; the door leaf opens only while pouring and the north
 * window stays the ONE real view window. No belt exists: QA reports
 * beltRemoved:true.
 *
 * North-window outside depth (v0.7.2 detail archived in docs/13; unchanged in
 * v0.7.4): the old near/mid per-frame Canvas parallax planes are gone. Real
 * low-poly geometry, all MeshBasic with per-instance colours:
 *   near z +6..+9   snowy roofs, chimneys, fire escape, water tank (crisp)
 *   mid  z +10..+18 26 building blocks + 48 warm window quads + smoke plumes
 *   far  z +20..+34 36 skyline blocks + tower-crane silhouette + moon
 *   3 additive haze sheets that drift slowly, 80 snow points outside the glass
 *   plus the existing windowFar canvas as a 48x32 backdrop at z~=+28.
 * Budget: 8 draw calls, <2k triangles, 3 new Basic materials (near/far/glow);
 *        the windowFar/windowHaze canvases and the snowPoint material are reused.
 *        No shadows, no post-processing, no extra libraries or texture files.
 *
 * v0.7.8 modeling layer (docs/22 §4/§5) — PRESENTATION ONLY: no gameplay,
 * collision, save, room or table-size change.
 *   - All four walls sample ONE 512x512 vertical tongue-and-groove board canvas
 *     ("wallPlanks": 10 boards per tile => 0.20 m boards at the 2 m/tile wall
 *     UV). The old painted masonry-and-timber canvas is gone; the 10 wall
 *     segments (north 4, south 1, east 4, west 1) keep the continuous
 *     UV/window-hole alignment. No horizontal mid rail.
 *   - "roomTimber" = ONE InstancedMesh (woodDark, unit box, exactly 27
 *     instances, 1 draw call, 324 triangles): 17 exposed posts
 *     0.16(along wall) x 4.85(high) x 0.10(deep), 4 head beams 0.16 high x
 *     0.10 deep at y=4.77 (N/S length 15, E/W length 10) and 6 baseboard
 *     segments 0.14 high x 0.03 deep. Every member finishes 0.005 m inside the
 *     wall plane, raycast is a no-op and nothing new collides or picks.
 *   - Table top / woodTable / TABLE_RECT / slots / tray / collider unchanged.
 *     The steel base is ONE "tableSteel" InstancedMesh (38 instances, same
 *     single draw call): 2 long + 2 end edgings, 6 legs, 6 feet, 2 aprons,
 *     3 H-frame cross beams, 3 low stretchers, 2 long lower rails and 12
 *     diagonal braces, all inside the table footprint x[-3.3,4.1]/z[-0.2,1.4].
 *   - getSceneQA().room.modeling / .table.base expose these facts for QA.
 */
(() => {
  const GW = window.GW;
  GW.world = GW.world || {};
  const MAT = GW.world.materials;

  /* ------------------------------------------------------------------ *
   * layout: frozen v0.7.5 contract values (docs/16 §2, docs/17 §3), overridden
   * by GW.TUNING.layout once the v6 tuning file carries the same room/table and
   * portal-hatch numbers. Stale v5 tuning is deliberately ignored so a
   * mid-migration build still gets the frozen 15x10 room / 7.4x1.6 table / east
   * iron window portal mask. The legacy belt numbers in the layout block are
   * DATA ONLY in v0.7.5: scene never builds belt geometry from them.
   * ------------------------------------------------------------------ */

  const TUNING = GW.TUNING || {};
  const TUNING_LAYOUT = TUNING.layout || {};

  const FROZEN_LAYOUT = {
    room: { width: 15.0, depth: 10.0, height: 5.0 },
    table: {
      length: 7.4,
      width: 1.6,
      topY: 0.95,
      legHeight: 0.9,
      center: { x: 0.4, z: 0.6 },
      boxSlots: [
        { x: -2.65, z: 0.95 },
        { x: -1.6, z: 0.95 },
        { x: -0.55, z: 0.95 },
        { x: 0.5, z: 0.95 },
        { x: 1.55, z: 0.95 },
      ],
      pileOffset: { z: -0.5 },
      tray: { x: 3.35, z: 0.45, capacity: 72 },
    },
    conveyor: {
      belt: { minX: 6.3, maxX: 7.5, width: 0.56, topY: 0.98 },
      pour: { x: 6.9, z: 0.6 },
      hatch: { wall: "east", x: 7.49, y: 1.45, z: 0.6, width: 1.2, height: 0.95 },
    },
    workTriangle: { x: 1.8, z: -0.5 },
    detector: { x: 2.65, z: 0.15 },
    goldenSpot: { x: 2.0, z: 0.2 },
    player: { eyeY: 1.6, speed: 3.0, radius: 0.3, boundsInset: 0.35 },
    interact: { range: 2.6, raycastEveryNFrames: 2, dragInset: 0.06 },
    hand: { baseCapacity: 1, stackBonuses: [1, 3, 5], capacityMax: 6 },
    stacks: { maxFree: 8, capacity: 60, mergeRadius: 0.4 },
    tray: { capacity: 72 },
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

  /* Only trust GW.TUNING.layout once it carries the frozen v6 room/table and the
   * east portal hatch block; otherwise the frozen docs/16 values are used (stale
   * v5 tuning still has the old long table/long belt and is ignored: the v6
   * block has the 1.2 x 0.95 hatch and drops the old x/z/dock keys). v0.7.5 does
   * NOT require the legacy `belt` key — if tuning still carries it the numbers
   * are read as data-only, and if it is dropped the scene still builds the iron
   * window from the hatch block. */
  const TUNING_HAS_V074 =
    Number(TUNING.version) >= 6 &&
    !!TUNING_LAYOUT.room &&
    numberOr(TUNING_LAYOUT.room.width, 0) >= 14.9 &&
    !!TUNING_LAYOUT.table &&
    numberOr(TUNING_LAYOUT.table.length, 0) >= 7.3 &&
    !!TUNING_LAYOUT.conveyor &&
    !!TUNING_LAYOUT.conveyor.hatch &&
    Number.isFinite(Number(TUNING_LAYOUT.conveyor.x)) === false;
  const LAYOUT = TUNING_HAS_V074 ? TUNING_LAYOUT : {};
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
  /* v0.7.4 short cargo belt numbers are frozen compatibility data only: docs/17
   * §3 deletes the belt and makes the east iron window the recycle pick target.
   * Scene never builds belt geometry from this block — it keeps the historical
   * pour/hatch/belt numbers for tolerant readers (GW.world.hatch.belt and the
   * legacy conveyor* getters) plus the wall opening and the opaque mask. */
  const LAYOUT_CONVEYOR = LAYOUT.conveyor || {};
  const LAYOUT_POUR = LAYOUT_CONVEYOR.pour || {};
  const POUR = {
    x: numberOr(LAYOUT_POUR.x, FROZEN.conveyor.pour.x),
    z: numberOr(LAYOUT_POUR.z, FROZEN.conveyor.pour.z),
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
  /* legacy short-belt numbers: DATA ONLY (docs/17 §3 removed the belt). They
   * feed GW.world.hatch.belt / getConveyorBeltPosition / getConveyorZone for
   * tolerant readers and QA facts; nothing renders, collides or picks a belt. */
  const BELT = {
    minX: numberOr(LAYOUT_BELT.minX, FROZEN.conveyor.belt.minX),
    maxX: numberOr(LAYOUT_BELT.maxX, FROZEN.conveyor.belt.maxX),
    width: numberOr(LAYOUT_BELT.width, FROZEN.conveyor.belt.width),
    topY: numberOr(LAYOUT_BELT.topY, FROZEN.conveyor.belt.topY),
  };
  /* v0.7.5 (docs/17 §3): the east iron window is the recycle pick target. The
   * pour point is the window mouth — (hatch.x-0.28, hatch.y-0.10, hatch.z) =
   * (7.21, 1.35, 0.60) — instead of a point on the deleted belt. */
  const WINDOW_MOUTH = {
    x: HATCH.x - 0.28,
    y: HATCH.y - 0.1,
    z: HATCH.z,
  };
  /* plan decision (docs/16 §2): work triangle, fixed detector and golden safe
   * spot. Tuning v6 carries them; the frozen defaults keep the scene valid
   * while the tuning owner lands its file. */
  const LAYOUT_WORK = LAYOUT.workTriangle || {};
  const WORK_TRIANGLE = {
    x: numberOr(LAYOUT_WORK.x, FROZEN.workTriangle.x),
    z: numberOr(LAYOUT_WORK.z, FROZEN.workTriangle.z),
  };
  const LAYOUT_DETECTOR = LAYOUT.detector || {};
  const DETECTOR_SPOT = {
    x: numberOr(LAYOUT_DETECTOR.x, FROZEN.detector.x),
    z: numberOr(LAYOUT_DETECTOR.z, FROZEN.detector.z),
  };
  const LAYOUT_GOLDEN = LAYOUT.goldenSpot || {};
  const GOLDEN_SPOT = {
    x: numberOr(LAYOUT_GOLDEN.x, FROZEN.goldenSpot.x),
    z: numberOr(LAYOUT_GOLDEN.z, FROZEN.goldenSpot.z),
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

  /* The v0.7.4 short-belt zone is now LEGACY DATA ONLY (docs/17 §3): there is
   * no belt mesh, no belt collider and no tray clamp any more. The rect and the
   * belt/pour points stay as the historical tuning footprint for tolerant
   * readers; QA marks them dataOnly:true/rendered:false so nothing claims a
   * rendered belt. The live pour target is WINDOW_MOUTH above. */
  const BELT_CENTER_Z = POUR.z;
  const CONVEYOR_ZONE = {
    minX: BELT.minX,
    maxX: BELT.maxX,
    minZ: BELT_CENTER_Z - BELT.width / 2,
    maxZ: BELT_CENTER_Z + BELT.width / 2,
  };
  const BELT_POSITION = { x: POUR.x, y: BELT.topY, z: BELT_CENTER_Z };
  /* legacy belt pour point (data only): the live pour point is WINDOW_MOUTH. */
  const POUR_POSITION = { x: POUR.x, y: BELT.topY, z: POUR.z };
  /* live east-window mouth pose used by rig/magic/fx for the pour/export arc. */
  const WINDOW_POUR_POSITION = { x: WINDOW_MOUTH.x, y: WINDOW_MOUTH.y, z: WINDOW_MOUTH.z };

  /* East-wall cargo portal opening in world coords: the wall plane is x=+7.5;
   * the opening is 1.2 wide along z and 0.95 tall (docs/16 §2). Scene owns the
   * real hole, the static steel frame/reveal/header, the roller housing, the
   * hazard trim and the opaque black canopy mask; the animated steel door leaf
   * is rig-owned. v0.7.5 (docs/17 §3): the frame/housing plus one invisible
   * proxy exactly covering this opening are the east iron window pick target. */
  const HATCH_OPENING = {
    wallX: ROOM.width / 2,
    minX: ROOM.width / 2 - 0.08,
    maxX: ROOM.width / 2,
    minY: HATCH.y - HATCH.height / 2,
    maxY: HATCH.y + HATCH.height / 2,
    minZ: HATCH.z - HATCH.width / 2,
    maxZ: HATCH.z + HATCH.width / 2,
  };
  /* The black canopy mask sits just behind the wall reveal so the portal reads
   * as a shallow recess, never as a second window. */
  const HATCH_MASK = {
    x: HATCH_OPENING.wallX - 0.012,
    y: HATCH.y,
    z: HATCH.z,
    width: HATCH.width,
    height: HATCH.height,
    material: "hatchMask",
    opaque: true,
  };
  /* v0.7.5 east iron window pick target (docs/17 §3). The frozen internal
   * target type "conveyor" is kept so tolerant interaction code keeps working;
   * kind/id name the rendered target as the east iron window. The invisible
   * proxy covers EXACTLY the 1.2 x 0.95 hatch opening in cross section (never a
   * belt) and carries 0.30 m of padded depth toward the room so a crosshair ray
   * lands on the window instead of the wall reveal. The real frame/housing are
   * raycastable too, giving padded aim across the whole ironwork; the black
   * canopy mask stays non-pickable. */
  const WINDOW_TARGET_TYPE = "conveyor";
  const WINDOW_TARGET_KIND = "window";
  const WINDOW_TARGET_ID = "east-window";
  const WINDOW_PROXY = {
    name: "eastWindowPickProxy",
    role: "opening",
    x: HATCH_OPENING.wallX - 0.15,
    y: HATCH.y,
    z: HATCH.z,
    depth: 0.3,
    width: HATCH.width,
    height: HATCH.height,
    coversOpening: true,
    padding: 0,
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
    /* legacy short-belt station: DATA ONLY (docs/17 §3); no belt exists. */
    conveyor: { x: BELT_POSITION.x, z: BELT_POSITION.z, topY: BELT_POSITION.y, dataOnly: true },
    /* the live pour target is the east iron window mouth (docs/17 §3). */
    pour: { x: WINDOW_MOUTH.x, z: WINDOW_MOUTH.z, topY: WINDOW_MOUTH.y },
    window: { x: WINDOW_MOUTH.x, y: WINDOW_MOUTH.y, z: WINDOW_MOUTH.z, topY: WINDOW_MOUTH.y },
    pile: { x: PILE_ORIGIN.x, z: PILE_ORIGIN.z },
  };

  const zones = {
    table: { minX: TABLE_RECT.minX, maxX: TABLE_RECT.maxX, minZ: TABLE_RECT.minZ, maxZ: TABLE_RECT.maxZ },
    /* legacy short-belt rect: DATA ONLY (no belt mesh/collider/pick exists). */
    conveyor: CONVEYOR_ZONE,
    /* east iron window mouth footprint in plan (x/z), for tolerant aim helpers. */
    window: {
      minX: HATCH_OPENING.minX - 0.3,
      maxX: HATCH_OPENING.maxX,
      minZ: HATCH_OPENING.minZ,
      maxZ: HATCH_OPENING.maxZ,
    },
  };

  /* Static metadata for the east iron window / cargo portal. The live
   * open/closed state and the animated door leaf live in GW.world.rig; this
   * object is the shared anchor/QA record for scene, rig, interaction and fx.
   * There is deliberately no exterior metadata: the portal is backed by the
   * opaque hatch mask only. v0.7.5 (docs/17 §3) adds the window pick-target
   * facts and marks the frozen belt numbers as data-only: nothing renders,
   * collides or picks a belt any more. */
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
    /* frozen v0.7.4 belt numbers, kept for tolerant readers only. */
    belt: {
      minX: BELT.minX,
      maxX: BELT.maxX,
      width: BELT.width,
      topY: BELT.topY,
      z: BELT_CENTER_Z,
      position: BELT_POSITION,
      pour: POUR_POSITION,
      dataOnly: true,
      rendered: false,
      collider: false,
      meshes: 0,
      pickProxy: false,
    },
    /* v0.7.5 east iron window pick target (docs/17 §3): frozen internal target
     * type "conveyor", kind "window", id "east-window". */
    targetType: WINDOW_TARGET_TYPE,
    kind: WINDOW_TARGET_KIND,
    id: WINDOW_TARGET_ID,
    beltRemoved: true,
    /* window mouth point: the live pour/export target (docs/17 §3). Interaction
     * and drag read GW.world.hatchPour; it is the same point as window.pour. */
    pour: { x: WINDOW_MOUTH.x, y: WINDOW_MOUTH.y, z: WINDOW_MOUTH.z },
    window: {
      id: WINDOW_TARGET_ID,
      type: WINDOW_TARGET_TYPE,
      kind: WINDOW_TARGET_KIND,
      wall: HATCH.wall,
      x: HATCH.x,
      y: HATCH.y,
      z: HATCH.z,
      width: HATCH.width,
      height: HATCH.height,
      opening: {
        minX: HATCH_OPENING.minX,
        maxX: HATCH_OPENING.maxX,
        minY: HATCH_OPENING.minY,
        maxY: HATCH_OPENING.maxY,
        minZ: HATCH_OPENING.minZ,
        maxZ: HATCH_OPENING.maxZ,
      },
      /* window mouth pour point (docs/17 §3): no tray rests on a belt. */
      pour: { x: WINDOW_MOUTH.x, y: WINDOW_MOUTH.y, z: WINDOW_MOUTH.z },
      proxy: WINDOW_PROXY,
      frameRaycast: true,
      housingRaycast: true,
      maskRaycast: false,
      doorLeafOwner: "rig",
      pickable: false,
      proxyMesh: null,
      frameMesh: null,
      housingMesh: null,
    },
    mask: HATCH_MASK,
    zone: CONVEYOR_ZONE,
    animatedBy: "rig",
    isViewWindow: false,
    exterior: null,
    group: null,
    frame: null,
    housing: null,
    maskMesh: null,
    pickProxy: null,
    targets: [],
  };

  const refs = {
    table: null,
    /* v0.7.8 modeling layer (docs/22 §4.2/§5.2): the ONE timber-frame and the
     * ONE steel table-base InstancedMeshes, exposed for QA/teardown. */
    roomTimber: null,
    tableSteel: null,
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
    hatch: HATCH_META,
    hatchGroup: null,
    hatchFrame: null,
    hatchHousing: null,
    hatchMask: null,
    /* v0.7.5 east iron window pick target (docs/17 §3): the raycast targets and
     * the invisible opening proxy exposed through GW.world.getHatchInteractables(). */
    hatchTargets: [],
    hatchPickProxy: null,
    windowTarget: HATCH_META.window,
    ambient: null,
    key: null,
    /* inspection presentation: v0.7.4 keeps the room at natural light while a
     * golden wrapper is out; the golden glow is fx/magic-owned, so dim stays 1
     * and goldenMix stays 0 (kept as QA facts for older probes). */
    inspection: { inspecting: false, goldenActive: false, dim: 1, goldenMix: 0 },
  };

  /* v0.7.4: no global dimming for the golden moment (docs/16 §7/§9.5). The work
   * lights stay exactly as they are; only fx/magic add a warm local glow. */
  const LIGHT_BASE = { ambient: 0.52, key: 1.12, fog: 0.034 };

  const REDUCED_MOTION =
    typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  let renderer = null;
  let built = false;
  let elapsed = 0;
  let lastDrawCalls = 0;
  let lastTriangles = 0;
  /* Animation clock scale: boot sets 0.35 for the 0.7 s golden slow-motion and
   * 1 afterwards. Only the world/rig/magic/fx animation dt is scaled; input,
   * core simulation, save and HUD keep their real-time dt. */
  let animationScale = 1;
  let animationScaleRestoreAt = 0;
  let realElapsed = 0;

  /* v0.7.8 (docs/22 §4.2/§5.2): honest world-space AABB unions of the two new
   * InstancedMeshes, filled by buildRoomTimber()/buildTable() and reported by
   * getSceneQA() so the QA facts are measured, never hard-coded. */
  let roomTimberBounds = null;
  let tableBaseBounds = null;
  let tableBaseWithinFootprint = false;

  const dummy = new THREE.Object3D();
  const colorScratch = new THREE.Color();
  const UNIT_BOX3 = new THREE.Box3(new THREE.Vector3(-0.5, -0.5, -0.5), new THREE.Vector3(0.5, 0.5, 0.5));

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

  /* Union world-space AABB of the first `count` unit-box instances. The mesh has
   * no transform of its own (all QA meshes sit at the scene root), so instance
   * matrices are already world-space. Used by the v0.7.8 footprint/clearance QA
   * facts so they are measured from the real InstancedMesh, not assumed. */
  function instanceAabbUnion(mesh, count) {
    const union = new THREE.Box3();
    const local = new THREE.Box3();
    const matrix = new THREE.Matrix4();
    union.makeEmpty();
    for (let i = 0; i < count; i += 1) {
      mesh.getMatrixAt(i, matrix);
      local.copy(UNIT_BOX3).applyMatrix4(matrix);
      union.union(local);
    }
    return union;
  }

  function boxToQA(box) {
    if (!box || box.isEmpty()) return null;
    return {
      min: { x: box.min.x, y: box.min.y, z: box.min.z },
      max: { x: box.max.x, y: box.max.y, z: box.max.z },
    };
  }

  /* ------------------------------------------------------------------ *
   * v0.7.8 exposed timber frame (docs/22 §4.2): ONE InstancedMesh, 27 unit-box
   * instances. Shared by buildRoomTimber() and getSceneQA().room.modeling so the
   * QA facts are generated from the same spec. Every member's inner face
   * finishes TIMBER_INSET (0.005 m) inside the wall plane, never coplanar.
   * The head beams frame INTO the 8 steel columns at the wall corners / wall
   * mid-points (intended wood-into-steel node joinery, docs/22 §10); the
   * exposed posts themselves strictly avoid all 8 steel columns.
   * ------------------------------------------------------------------ */

  const TIMBER_INSET = 0.005;
  const TIMBER_SPEC = (() => {
    const halfW = ROOM.width / 2;
    const halfD = ROOM.depth / 2;
    const postDepth = 0.10;
    /* posts read 0.16 along the wall, 4.85 high, 0.10 deep; the back face of
     * each member sits TIMBER_INSET off the wall plane. */
    const posts = [];
    for (const x of [-6.95, -1.20, 3.85, 6.95]) {
      posts.push({ wall: "north", x, y: 4.85 / 2, z: halfD - TIMBER_INSET - postDepth / 2, sx: 0.16, sy: 4.85, sz: postDepth });
    }
    for (const x of [-6.95, -3.90, -0.90, 2.40, 3.95]) {
      posts.push({ wall: "south", x, y: 4.85 / 2, z: -halfD + TIMBER_INSET + postDepth / 2, sx: 0.16, sy: 4.85, sz: postDepth });
    }
    for (const z of [-4.20, -1.60, 2.20, 4.20]) {
      posts.push({ wall: "east", x: halfW - TIMBER_INSET - postDepth / 2, y: 4.85 / 2, z, sx: postDepth, sy: 4.85, sz: 0.16 });
    }
    for (const z of [-4.20, -1.60, 1.20, 4.20]) {
      posts.push({ wall: "west", x: -halfW + TIMBER_INSET + postDepth / 2, y: 4.85 / 2, z, sx: postDepth, sy: 4.85, sz: 0.16 });
    }
    /* 4 head beams 0.16 high x 0.10 deep at y=4.77; N/S length 15, E/W length 10 */
    const beamZ = halfD - TIMBER_INSET - 0.10 / 2;
    const beamX = halfW - TIMBER_INSET - 0.10 / 2;
    const headBeams = [
      { wall: "north", x: 0, y: 4.77, z: beamZ, sx: ROOM.width, sy: 0.16, sz: 0.10 },
      { wall: "south", x: 0, y: 4.77, z: -beamZ, sx: ROOM.width, sy: 0.16, sz: 0.10 },
      { wall: "east", x: beamX, y: 4.77, z: 0, sx: 0.10, sy: 0.16, sz: ROOM.depth },
      { wall: "west", x: -beamX, y: 4.77, z: 0, sx: 0.10, sy: 0.16, sz: ROOM.depth },
    ];
    /* 6 baseboard segments 0.14 high x 0.03 deep, door/portal openings kept clear */
    const baseZ = halfD - TIMBER_INSET - 0.03 / 2;
    const baseX = halfW - TIMBER_INSET - 0.03 / 2;
    const baseboards = [
      { wall: "north", x: 0, y: 0.07, z: baseZ, sx: ROOM.width, sy: 0.14, sz: 0.03 },
      { wall: "south", x: (-halfW + 4.2) / 2, y: 0.07, z: -baseZ, sx: 4.2 + halfW, sy: 0.14, sz: 0.03 },
      { wall: "south", x: (5.4 + halfW) / 2, y: 0.07, z: -baseZ, sx: halfW - 5.4, sy: 0.14, sz: 0.03 },
      { wall: "east", x: baseX, y: 0.07, z: -halfD / 2, sx: 0.03, sy: 0.14, sz: halfD },
      { wall: "east", x: baseX, y: 0.07, z: (1.2 + halfD) / 2, sx: 0.03, sy: 0.14, sz: halfD - 1.2 },
      { wall: "west", x: -baseX, y: 0.07, z: 0, sx: 0.03, sy: 0.14, sz: ROOM.depth },
    ];
    return { posts, headBeams, baseboards };
  })();

  /* v0.7.8 QA record: every wall segment's 2 m-tile repeat/offset (docs/22 §4.1). */
  const WALL_SEGMENT_QA = [];

  /* A wall material sampling one continuous board texture across a segmented
   * wall. All segments share the same CanvasTexture image but each clone
   * samples its own UV window, so the vertical board seams line up across the
   * window/door openings (no stretching under/above the opening). The texture
   * tiles every 2 m in u, i.e. 10 boards per tile = 0.20 m boards. */
  function wallMaterial(totalWidth, totalHeight, segmentWidth, segmentHeight, worldX, worldY, kind) {
    const texture = MAT.texture("wallPlanks");
    const material = MAT.clone("wall");
    const map = texture.clone();
    map.name = "wallPlanks";
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 4;
    /* v0.7.8 fix: the shared canvas texture is created with the default
     * ClampToEdgeWrapping.  wallMaterial repeats it (uTotal tiles over the
     * whole wall), so without RepeatWrapping the area beyond the first tile
     * samples the edge pixel and reads as a blank patch. */
    map.wrapS = THREE.RepeatWrapping;
    map.wrapT = THREE.RepeatWrapping;
    const uTotal = Math.max(1, Math.round((totalWidth / 2) * 2) / 2);
    map.repeat.set((segmentWidth / totalWidth) * uTotal, segmentHeight / totalHeight);
    map.offset.set(
      ((worldX + totalWidth / 2 - segmentWidth / 2) / totalWidth) * uTotal,
      (worldY - segmentHeight / 2) / totalHeight
    );
    map.needsUpdate = true;
    material.map = map;
    WALL_SEGMENT_QA.push({
      kind: kind || "wall",
      width: segmentWidth,
      height: segmentHeight,
      center: { x: worldX, y: worldY },
      tileWidthM: 2,
      repeat: { u: map.repeat.x, v: map.repeat.y },
      offset: { u: map.offset.x, v: map.offset.y },
    });
    return material;
  }

  /* ONE InstancedMesh for the v0.7.8 exposed timber frame (docs/22 §4.2):
   * 17 posts + 4 head beams + 6 baseboard segments = 27 unit-box instances.
   * woodDark, 1 draw call, 324 triangles, raycast stubbed to a no-op. */
  function buildRoomTimber() {
    const timber = new THREE.InstancedMesh(MAT.box(1, 1, 1), MAT.get("woodDark"), 27);
    let index = 0;
    for (const item of TIMBER_SPEC.posts) {
      instanceAt(timber, index, item.x, item.y, item.z, item.sx, item.sy, item.sz);
      index += 1;
    }
    for (const item of TIMBER_SPEC.headBeams) {
      instanceAt(timber, index, item.x, item.y, item.z, item.sx, item.sy, item.sz);
      index += 1;
    }
    for (const item of TIMBER_SPEC.baseboards) {
      instanceAt(timber, index, item.x, item.y, item.z, item.sx, item.sy, item.sz);
      index += 1;
    }
    timber.count = index;
    timber.instanceMatrix.needsUpdate = true;
    roomTimberBounds = instanceAabbUnion(timber, index);
    timber.name = "roomTimber";
    timber.userData.kind = "roomTimber";
    timber.userData.material = "woodDark";
    timber.userData.roles = {
      posts: TIMBER_SPEC.posts.length,
      headBeams: TIMBER_SPEC.headBeams.length,
      baseboards: TIMBER_SPEC.baseboards.length,
    };
    /* no pick target: a crosshair ray must never land on the timber frame */
    timber.raycast = () => {};
    refs.roomTimber = timber;
    scene.add(timber);
    return timber;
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
      const kind = "wallNorth";
      const mesh = addPlane(
        scene,
        segment.width,
        segment.height,
        wallMaterial(ROOM.width, ROOM.height, segment.width, segment.height, segment.x, segment.y, kind),
        segment.x,
        segment.y,
        wallZ,
        0,
        Math.PI
      );
      mesh.userData.kind = kind;
    }

    /* South wall (-z): plain wall with the door prop in front; no glazing. */
    const back = new THREE.Mesh(
      MAT.plane(ROOM.width, ROOM.height),
      wallMaterial(ROOM.width, ROOM.height, ROOM.width, ROOM.height, 0, ROOM.height / 2, "wallSouth")
    );
    back.position.set(0, ROOM.height / 2, -wallZ);
    back.userData.kind = "wallSouth";
    scene.add(back);

    /* East wall (+x): real cargo-window opening (docs/16 §2), 1.2 wide along z
     * x 0.95 tall, centred (y=1.45, z=0.60). Split into four segments so the
     * vertical board seams line up across the hole (same wallMaterial UV trick
     * as the north main window). Behind it: the east iron window target + the
     * opaque mask (buildHatch) only; v0.7.5 deleted the belt, so nothing else
     * sits behind the wall. West wall stays a plain plane. */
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
      const kind = "wallEast";
      const mesh = addPlane(
        scene,
        segment.width,
        segment.height,
        wallMaterial(ROOM.depth, ROOM.height, segment.width, segment.height, segment.z, segment.y, kind),
        halfW,
        segment.y,
        segment.z,
        0,
        -Math.PI / 2
      );
      mesh.userData.kind = kind;
    }
    const west = new THREE.Mesh(
      MAT.plane(ROOM.depth, ROOM.height),
      wallMaterial(ROOM.depth, ROOM.height, ROOM.depth, ROOM.height, 0, ROOM.height / 2, "wallWest")
    );
    west.position.set(-halfW, ROOM.height / 2, 0);
    west.rotation.y = Math.PI / 2;
    west.userData.kind = "wallWest";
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

    /* v0.7.8: the exposed timber frame is presentation-only trim (no collider,
     * no interactable, no light) added after the shell/columns. */
    buildRoomTimber();
  }

  /* ------------------------------------------------------------------ *
   * short work table 7.4 x 1.6 at (0.4, 0.6), top y = 0.95 (docs/16 §2)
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
      kind: "table",
      minX: TABLE_RECT.minX,
      maxX: TABLE_RECT.maxX,
      minZ: TABLE_RECT.minZ,
      maxZ: TABLE_RECT.maxZ,
    });

    /* v0.7.8 steel H-frame base (docs/22 §5.2): ONE InstancedMesh, 38
     * instances, still one draw call. 3 H-frames (6 legs) + 2 long aprons + 3
     * upper cross beams + 3 low stretchers + 2 long lower rails + 12 diagonal
     * braces + 6 foot plates + 2 end edgings, plus the 2 long edgings. Every
     * instance AABB stays inside the table footprint
     * x[TABLE_RECT.minX,maxX]/z[TABLE_RECT.minZ,maxZ]; the steel base is trim,
     * never a walk collider and never a pick target (raycast is stubbed). */
    const steel = new THREE.InstancedMesh(MAT.box(1, 1, 1), MAT.get("steel"), 38);
    let index = 0;
    const steelPart = (x, y, z, sx, sy, sz, rx) => {
      instanceAt(steel, index, x, y, z, sx, sy, sz, rx || 0);
      index += 1;
    };
    /* 2 long edgings: 7.4x0.065x0.05 flush with the tabletop edge (z=0.6±0.775) */
    for (const z of [TABLE_CENTER.z - 0.775, TABLE_CENTER.z + 0.775]) {
      steelPart(TABLE_CENTER.x, TABLE_TOP_Y - 0.035, z, TABLE.length, 0.065, 0.05);
    }
    /* 2 end edgings: 0.05x0.065x1.6 at x=0.4±3.67 */
    for (const x of [TABLE_CENTER.x - 3.67, TABLE_CENTER.x + 3.67]) {
      steelPart(x, TABLE_TOP_Y - 0.035, TABLE_CENTER.z, 0.05, 0.065, TABLE.width);
    }
    /* 6 legs 0.12x0.90x0.12 at x=-2.8/0.4/3.6, z=0.05/1.15 + 6 foot plates
     * 0.18x0.03x0.18 on the floor */
    const steelLegXs = [-2.8, 0.4, 3.6];
    const steelLegZs = [0.05, 1.15];
    for (const x of steelLegXs) {
      for (const z of steelLegZs) {
        steelPart(x, TABLE.legHeight / 2, z, 0.12, TABLE.legHeight, 0.12);
        steelPart(x, 0.015, z, 0.18, 0.03, 0.18);
      }
    }
    /* 2 long aprons 7.0x0.16x0.10 at y=0.81 */
    for (const z of steelLegZs) {
      steelPart(TABLE_CENTER.x, 0.81, z, 7.0, 0.16, 0.10);
    }
    /* 3 H-frame upper cross beams 0.10x0.14x1.22 at y=0.82, z=0.6 */
    for (const x of steelLegXs) {
      steelPart(x, 0.82, TABLE_CENTER.z, 0.10, 0.14, 1.22);
    }
    /* 3 low stretchers 0.08x0.10x1.10 at y=0.25, z=0.6 */
    for (const x of steelLegXs) {
      steelPart(x, 0.25, TABLE_CENTER.z, 0.08, 0.10, 1.10);
    }
    /* 2 long lower rails 7.0x0.10x0.08 at y=0.25, z=0.05/1.15 */
    for (const z of steelLegZs) {
      steelPart(TABLE_CENTER.x, 0.25, z, 7.0, 0.10, 0.08);
    }
    /* 12 diagonal braces 0.05x0.05x0.58: 4 per H-frame (X pattern, z=0.6±0.30,
     * y=0.51, rx=±0.993 rad) */
    for (const x of steelLegXs) {
      for (const z of [0.3, 0.9]) {
        for (const rx of [0.993, -0.993]) {
          steelPart(x, 0.51, z, 0.05, 0.05, 0.58, rx);
        }
      }
    }
    steel.count = index;
    steel.instanceMatrix.needsUpdate = true;
    tableBaseBounds = instanceAabbUnion(steel, index);
    /* InstancedMesh matrices are stored as Float32, so a face authored exactly on
     * the footprint boundary measures a few 1e-8 outside it; 1e-6 is the honest
     * tolerance for the QA claim. */
    const footprintEpsilon = 1e-6;
    tableBaseWithinFootprint = !!tableBaseBounds
      && tableBaseBounds.min.x >= TABLE_RECT.minX - footprintEpsilon
      && tableBaseBounds.max.x <= TABLE_RECT.maxX + footprintEpsilon
      && tableBaseBounds.min.z >= TABLE_RECT.minZ - footprintEpsilon
      && tableBaseBounds.max.z <= TABLE_RECT.maxZ + footprintEpsilon;
    steel.name = "tableSteel";
    steel.userData.kind = "tableBase";
    steel.userData.material = "steel";
    steel.userData.roles = {
      longEdges: 2,
      endEdges: 2,
      legs: 6,
      feet: 6,
      aprons: 2,
      crossBeams: 3,
      lowStretchers: 3,
      longLowerRails: 2,
      braces: 12,
    };
    /* the table top stays the only type="table" pick target; the base is trim */
    steel.raycast = () => {};
    refs.tableSteel = steel;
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

    /* v0.7.5 (docs/17 §3): the short cargo belt and its low walk collider are
     * DELETED. No belt footprint is reserved and no belt geometry is built from
     * the legacy BELT/CONVEYOR_ZONE numbers (those stay data-only for tolerant
     * readers), so the floor under x[6.3,7.5] is clear and the table collider
     * above is the only walk collider in the room. The east iron window frame,
     * housing and opening proxy become raycast pick targets in buildHatch();
     * neither the window nor the wall hole is a walk collider. */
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
   * east iron window / cargo portal (docs/16 §2/§3, docs/17 §3)
   * Scene owns the real wall opening (buildRoomShell), this static steel
   * frame/reveal/header, the roller housing, the hazard trim and the opaque
   * black canopy mask that fills the opening so there is NO exterior behind the
   * east wall any more. v0.7.5 deletes the belt: the ACTUAL frame and housing
   * are raycastable and one invisible proxy exactly covering the 1.2 x 0.95
   * opening is the padded aim volume — all three carry the frozen tolerant
   * target userData (type "conveyor", kind "window", id "east-window"). The
   * animated steel door leaf is rig-owned (and is also a window target); the
   * black canopy mask stays non-pickable. The portal is never a second view
   * window.
   * ------------------------------------------------------------------ */

  function markWindowTarget(mesh, role) {
    mesh.userData.type = WINDOW_TARGET_TYPE;
    mesh.userData.kind = WINDOW_TARGET_KIND;
    mesh.userData.id = WINDOW_TARGET_ID;
    mesh.userData.role = role;
    mesh.userData.windowTarget = true;
    return mesh;
  }

  function buildHatch() {
    const group = new THREE.Group();
    group.name = "eastWindow";
    group.userData.type = WINDOW_TARGET_TYPE;
    group.userData.kind = WINDOW_TARGET_KIND;
    group.userData.id = WINDOW_TARGET_ID;
    group.userData.role = "group";

    const frameX = HATCH.x;
    const opening = HATCH_OPENING;
    /* 9 structural instances + 9 v0.7.5 bolt heads / rivets, all in ONE
     * InstancedMesh (one draw call): the ironwork reads as bolted plate without
     * a new mesh or material. */
    const frame = new THREE.InstancedMesh(MAT.box(1, 1, 1), MAT.get("steelDark"), 18);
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
    /* v0.7.5 light ironwork refinement (docs/17 §3): bolt heads down both jambs
     * and across the visible roller-housing face above the hazard trim (the
     * header band itself is hidden by that trim). Same InstancedMesh/material =
     * no extra draw call. */
    for (const y of [opening.minY + 0.12, HATCH.y, opening.maxY - 0.12]) {
      for (const z of [opening.minZ - 0.05, opening.maxZ + 0.05]) {
        instanceAt(frame, index, frameX - 0.12, y, z, 0.045, 0.045, 0.045);
        index += 1;
      }
    }
    for (const z of [HATCH.z - 0.42, HATCH.z, HATCH.z + 0.42]) {
      instanceAt(frame, index, frameX - 0.2, opening.maxY + 0.36, z, 0.045, 0.045, 0.045);
      index += 1;
    }
    frame.count = index;
    frame.instanceMatrix.needsUpdate = true;
    frame.frustumCulled = false;
    frame.name = "eastWindowFrame";
    /* v0.7.5: the actual iron frame is raycastable (docs/17 §3) — the default
     * Mesh/InstancedMesh raycast is kept, no stub. */
    markWindowTarget(frame, "frame");
    group.add(frame);

    /* Static roller housing above the opening: the rig-owned hatch door leaf
     * slides UP inside the opening (travel = hatch height + 0.02, so its top
     * reaches ~y=2.90); this housing covers y 1.925..2.975 and hides it. It is
     * trim, not the animated leaf (v0.7.3 split) and it is raycastable window
     * target surface in v0.7.5 (padded aim above the opening). */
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
    housing.name = "eastWindowHousing";
    markWindowTarget(housing, "housing");

    /* hazard trim on the housing face above the opening (static). It stays
     * non-pickable so the ray behind it hits the actual housing target. */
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
    hazard.name = "eastWindowHazardTrim";
    hazard.raycast = () => {};
    hazard.userData.kind = "hazardTrim";
    hazard.userData.role = "trim";

    /* v0.7.5: the opening is backed by ONE opaque black Canvas gradient mask
     * (docs/16 §2/§3) — there is no exterior model beyond the east wall. It is
     * a static trim plane just inside the wall reveal, so the iron window
     * target and the rig-owned door leaf read in front of it and the player can
     * never see "outside". raycast stays off: the mask is never a pick target. */
    const mask = addPlane(
      group,
      HATCH_MASK.width,
      HATCH_MASK.height,
      MAT.get("hatchMask"),
      HATCH_MASK.x,
      HATCH_MASK.y,
      HATCH_MASK.z,
      0,
      -Math.PI / 2
    );
    mask.name = "hatchMask";
    mask.userData.type = "hatch-mask";
    mask.userData.kind = "hatchMask";
    mask.renderOrder = 1;
    mask.raycast = () => {};
    mask.frustumCulled = false;
    refs.hatchMask = mask;
    HATCH_META.maskMesh = mask;

    /* v0.7.5 pick proxy (docs/17 §3): invisible, EXACTLY the 1.2 x 0.95 opening
     * in cross section — never a belt — with 0.30 m of padded depth toward the
     * room so the crosshair lands on the window and the aim is forgiving in
     * depth. Invisible meshes are still raycastable in three.js; the frame and
     * housing above pad the aim across the ironwork. */
    const pickProxy = new THREE.Mesh(
      MAT.box(WINDOW_PROXY.depth, WINDOW_PROXY.height, WINDOW_PROXY.width),
      new THREE.MeshBasicMaterial({ color: 0xffffff })
    );
    pickProxy.name = WINDOW_PROXY.name;
    pickProxy.position.set(WINDOW_PROXY.x, WINDOW_PROXY.y, WINDOW_PROXY.z);
    pickProxy.visible = false;
    pickProxy.frustumCulled = false;
    markWindowTarget(pickProxy, WINDOW_PROXY.role);
    pickProxy.userData.coversOpening = true;
    pickProxy.userData.opening = { width: HATCH.width, height: HATCH.height };
    pickProxy.userData.padded = { depth: WINDOW_PROXY.depth, padding: WINDOW_PROXY.padding };
    group.add(pickProxy);

    scene.add(group);
    group.updateMatrixWorld(true);
    refs.hatchGroup = group;
    refs.hatchFrame = frame;
    refs.hatchHousing = housing;
    refs.hatchPickProxy = pickProxy;
    refs.hatchTargets = [pickProxy, frame, housing];
    HATCH_META.group = group;
    HATCH_META.frame = frame;
    HATCH_META.housing = housing;
    HATCH_META.pickProxy = pickProxy;
    HATCH_META.targets = refs.hatchTargets;
    HATCH_META.window.pickable = true;
    HATCH_META.window.proxyMesh = pickProxy;
    HATCH_META.window.frameMesh = frame;
    HATCH_META.window.housingMesh = housing;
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
    updateOutsideDepth(0);
  }

  /* v0.7.4 golden presentation: the room stays at natural light (docs/16 §7 /
   * §9.5) — no global dim, no background shift and no fog change. The warm
   * reveal/claim glow is owned by fx and magic; this function only records the
   * inspection QA facts for probes/tests and keeps the base light constant. */
  function updateInspection(dt, state) {
    const data = state && state.data ? state.data : null;
    const ended = !!(state && state.ended);
    const inspecting = !!(data && data.challenge === 3 && !ended);
    const golden = data && data.golden;
    const goldenActive = !!(golden && golden.state === "revealed" && !ended);
    if (refs.ambient) refs.ambient.intensity = LIGHT_BASE.ambient;
    if (refs.key) refs.key.intensity = LIGHT_BASE.key;
    refs.inspection.inspecting = inspecting;
    refs.inspection.goldenActive = goldenActive;
    refs.inspection.dim = 1;
    refs.inspection.goldenMix = 0;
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
    buildLamps();
    buildDressing();
    buildLights();
    GW.world.scene = scene;
    /* rig (manual world) -> magic (automation visuals + detector) -> fx (particles)
     * every subsystem is idempotent so boot may call init() again safely. */
    if (GW.world.rig && typeof GW.world.rig.init === "function") GW.world.rig.init(scene);
    if (GW.world.magic && typeof GW.world.magic.init === "function") {
      try {
        GW.world.magic.init(scene);
      } catch (error) {
        /* magic is cosmetic: boot must still reach the title screen */
      }
    }
    if (GW.world.fx && GW.world.fx.init && !GW.world.fx.isInitialized()) GW.world.fx.init(scene);
  }

  /* Animation slow-motion clock (docs/16 §7 / §9.5). boot calls
   * setAnimationScale(0.35) for the 0.7 s golden reveal and setAnimationScale(1)
   * when it ends. The scale is applied ONLY to the world/rig/magic/fx update dt;
   * input, core simulation, save and HUD keep real time. Accepts an optional
   * durationMs so a caller can schedule the automatic restore to 1.0. */
  function setAnimationScale(scale, durationMs) {
    const numeric = Number(scale);
    animationScale = Number.isFinite(numeric) ? Math.max(0, Math.min(2, numeric)) : 1;
    animationScaleRestoreAt = 0;
    if (Number.isFinite(Number(durationMs)) && Number(durationMs) > 0) {
      animationScaleRestoreAt = realElapsed + Number(durationMs) / 1000;
    }
    return animationScale;
  }

  function getAnimationScale() {
    return animationScale;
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

  /* QA hook: frozen v0.7.5 scene facts (docs/16 §2/§3/§7/§10, docs/17 §3).
   * QA consumes: 7.4 m table + rect + 5 slots + tray home; the east iron window
   * is the direct recycle pick target (beltRemoved:true, windowTarget facts,
   * raycastable frame/housing + padded opening proxy, window mouth pour point
   * (7.21,1.35,0.60)); NO belt mesh, belt collider or belt pick proxy exists
   * (legacy belt numbers are dataOnly:true, rendered:false); opaque hatch mask
   * present; NO exterior models behind the portal; work triangle (1.8,-0.5) /
   * detector (2.65,0.15) / golden spot (2.0,0.2); the table collider is the only
   * walk collider; main view window kept. */

  function roundQa(value) {
    return typeof value === "number" && Number.isFinite(value) ? Math.round(value * 1000) / 1000 : value;
  }

  function copyOpening() {
    return {
      minX: HATCH_OPENING.minX,
      maxX: HATCH_OPENING.maxX,
      minY: HATCH_OPENING.minY,
      maxY: HATCH_OPENING.maxY,
      minZ: HATCH_OPENING.minZ,
      maxZ: HATCH_OPENING.maxZ,
    };
  }

  /* v0.7.5 east iron window pick-target facts (docs/17 §3): frozen tolerant
   * userData.type="conveyor", kind="window", id="east-window"; the rendered
   * target is the iron window, never a belt. */
  function windowTargetQA() {
    const proxy = refs.hatchPickProxy;
    const frame = refs.hatchFrame;
    const housing = refs.hatchHousing;
    const targets = refs.hatchTargets || [];
    return {
      id: WINDOW_TARGET_ID,
      type: WINDOW_TARGET_TYPE,
      kind: WINDOW_TARGET_KIND,
      wall: HATCH.wall,
      wallX: HATCH_OPENING.wallX,
      x: HATCH.x,
      y: HATCH.y,
      z: HATCH.z,
      width: HATCH.width,
      height: HATCH.height,
      opening: copyOpening(),
      coversOpening: true,
      pickable: !!(proxy && frame && housing),
      belt: false,
      beltProxy: false,
      targets: targets.length,
      raycastTargets: targets.length,
      proxy: proxy
        ? {
            name: proxy.name,
            role: (proxy.userData && proxy.userData.role) || "opening",
            x: roundQa(proxy.position.x),
            y: roundQa(proxy.position.y),
            z: roundQa(proxy.position.z),
            width: WINDOW_PROXY.width,
            height: WINDOW_PROXY.height,
            depth: WINDOW_PROXY.depth,
            coversOpening: true,
            padding: WINDOW_PROXY.padding,
            visible: !!proxy.visible,
            raycast: typeof proxy.raycast === "function",
            belt: false,
          }
        : null,
      frame: frame
        ? {
            name: frame.name,
            role: "frame",
            instances: frame.count,
            raycast: typeof frame.raycast === "function",
            visible: !!frame.visible,
          }
        : null,
      housing: housing
        ? {
            name: housing.name,
            role: "housing",
            raycast: typeof housing.raycast === "function",
            visible: !!housing.visible,
          }
        : null,
      mask: { name: "hatchMask", present: !!refs.hatchMask, opaque: true, raycast: false },
      hazardTrim: { name: "eastWindowHazardTrim", raycast: false },
      doorLeaf: { owner: "rig", type: WINDOW_TARGET_TYPE, kind: WINDOW_TARGET_KIND, animatedBy: "rig" },
      pour: { x: WINDOW_MOUTH.x, y: WINDOW_MOUTH.y, z: WINDOW_MOUTH.z },
      legacyZone: {
        minX: CONVEYOR_ZONE.minX,
        maxX: CONVEYOR_ZONE.maxX,
        minZ: CONVEYOR_ZONE.minZ,
        maxZ: CONVEYOR_ZONE.maxZ,
        dataOnly: true,
      },
    };
  }

  /* v0.7.8 wall/timber modeling facts (docs/22 §4): presentation-only layer. */
  function roomModelingQA() {
    const wallTexture = MAT.texture("wallPlanks");
    const wallMaterial = MAT.get("wall");
    const timber = refs.roomTimber;
    const timberInstances = timber && typeof timber.count === "number" ? timber.count : 0;
    const roles = {
      posts: TIMBER_SPEC.posts.length,
      headBeams: TIMBER_SPEC.headBeams.length,
      baseboards: TIMBER_SPEC.baseboards.length,
    };
    const posts = TIMBER_SPEC.posts.map((post) => ({
      wall: post.wall,
      x: roundQa(post.x),
      y: roundQa(post.y),
      z: roundQa(post.z),
      size: { x: roundQa(post.sx), y: roundQa(post.sy), z: roundQa(post.sz) },
    }));
    const headBeams = TIMBER_SPEC.headBeams.map((beam) => ({
      wall: beam.wall,
      x: roundQa(beam.x),
      y: roundQa(beam.y),
      z: roundQa(beam.z),
      size: { x: roundQa(beam.sx), y: roundQa(beam.sy), z: roundQa(beam.sz) },
    }));
    const baseboards = TIMBER_SPEC.baseboards.map((base) => ({
      wall: base.wall,
      x: roundQa(base.x),
      y: roundQa(base.y),
      z: roundQa(base.z),
      size: { x: roundQa(base.sx), y: roundQa(base.sy), z: roundQa(base.sz) },
    }));
    const positions = [];
    for (const post of posts) positions.push({ role: "post", wall: post.wall, x: post.x, y: post.y, z: post.z });
    for (const beam of headBeams) positions.push({ role: "headBeam", wall: beam.wall, x: beam.x, y: beam.y, z: beam.z });
    for (const base of baseboards) positions.push({ role: "baseboard", wall: base.wall, x: base.x, y: base.y, z: base.z });
    return {
      wallTexture: "wallPlanks",
      wallMaterial: "wall",
      brick: false,
      midRail: false,
      boardCountPerTile: 10,
      plankWidthM: 0.2,
      tileWidthM: 2,
      textureSize:
        wallTexture && wallTexture.image
          ? { width: wallTexture.image.width, height: wallTexture.image.height }
          : null,
      textureName: wallTexture ? wallTexture.name || "" : "",
      materialMapName: wallMaterial && wallMaterial.map ? wallMaterial.map.name || "" : "",
      wallSegments: WALL_SEGMENT_QA.map((segment) => ({
        kind: segment.kind,
        width: segment.width,
        height: segment.height,
        center: { x: segment.center.x, y: segment.center.y },
        tileWidthM: segment.tileWidthM,
        repeat: { u: segment.repeat.u, v: segment.repeat.v },
        offset: { u: segment.offset.u, v: segment.offset.v },
        continuous: true,
      })),
      wallSegmentCount: WALL_SEGMENT_QA.length,
      wallSegmentKinds: WALL_SEGMENT_QA.map((segment) => segment.kind),
      timber: {
        name: "roomTimber",
        material: "woodDark",
        roles,
        counts: roles,
        instances: timberInstances,
        capacity: timber && timber.instanceMatrix ? timber.instanceMatrix.count : 0,
        drawCalls: 1,
        triangles: timberInstances * 12,
        insetM: TIMBER_INSET,
        postSize: { alongWall: 0.16, height: 4.85, depth: 0.10 },
        headBeamSize: { height: 0.16, depth: 0.10, y: 4.77, northSouthLength: ROOM.width, eastWestLength: ROOM.depth },
        baseboardSize: { height: 0.14, depth: 0.03 },
        posts,
        postPositions: posts.map((post) => ({ wall: post.wall, x: post.x, y: post.y, z: post.z })),
        headBeams,
        headBeamPositions: headBeams.map((beam) => ({ wall: beam.wall, x: beam.x, y: beam.y, z: beam.z })),
        baseboards,
        baseboardPositions: baseboards.map((base) => ({ wall: base.wall, x: base.x, y: base.y, z: base.z })),
        positions,
        bounds: boxToQA(roomTimberBounds),
        raycast: "noop",
        pickable: false,
        colliders: 0,
        interactables: 0,
      },
    };
  }

  /* v0.7.8 steel H-frame table-base facts (docs/22 §5.2), measured from the ONE
   * tableSteel InstancedMesh; drawCalls stays 1 (same mesh as before). */
  function tableBaseQA() {
    const steel = refs.tableSteel;
    const instances = steel && typeof steel.count === "number" ? steel.count : 0;
    const bounds = tableBaseBounds;
    const floor = 1e-6;
    const withinFootprint = !!bounds
      && bounds.min.x >= TABLE_RECT.minX - floor
      && bounds.max.x <= TABLE_RECT.maxX + floor
      && bounds.min.z >= TABLE_RECT.minZ - floor
      && bounds.max.z <= TABLE_RECT.maxZ + floor;
    return {
      name: "tableSteel",
      kind: "tableBase",
      material: "steel",
      longEdges: 2,
      endEdges: 2,
      legs: 6,
      feet: 6,
      aprons: 2,
      crossBeams: 3,
      lowStretchers: 3,
      longLowerRails: 2,
      braces: 12,
      instances,
      capacity: steel && steel.instanceMatrix ? steel.instanceMatrix.count : 0,
      drawCalls: 1,
      triangles: instances * 12,
      footprint: {
        minX: TABLE_RECT.minX,
        maxX: TABLE_RECT.maxX,
        minZ: TABLE_RECT.minZ,
        maxZ: TABLE_RECT.maxZ,
      },
      withinFootprint,
      measuredWithinFootprint: tableBaseWithinFootprint,
      bounds: boxToQA(bounds),
      sizes: {
        longEdging: { x: TABLE.length, y: 0.065, z: 0.05 },
        endEdging: { x: 0.05, y: 0.065, z: TABLE.width },
        leg: { x: 0.12, y: 0.90, z: 0.12 },
        foot: { x: 0.18, y: 0.03, z: 0.18 },
        apron: { x: 7.0, y: 0.16, z: 0.10 },
        crossBeam: { x: 0.10, y: 0.14, z: 1.22 },
        lowStretcher: { x: 0.08, y: 0.10, z: 1.10 },
        longLowerRail: { x: 7.0, y: 0.10, z: 0.08 },
        brace: { x: 0.05, y: 0.05, z: 0.58 },
      },
      layout: {
        longEdgingZ: [roundQa(TABLE_CENTER.z - 0.775), roundQa(TABLE_CENTER.z + 0.775)],
        endEdgingX: [roundQa(TABLE_CENTER.x - 3.67), roundQa(TABLE_CENTER.x + 3.67)],
        legX: [-2.8, 0.4, 3.6],
        legZ: [0.05, 1.15],
        braceX: [-2.8, 0.4, 3.6],
        braceZ: [0.3, 0.9],
        braceRx: [0.993, -0.993],
        y: { longEdge: 0.915, apron: 0.81, crossBeam: 0.82, lowStretcher: 0.25, longLowerRail: 0.25, brace: 0.51, foot: 0.015, leg: 0.45 },
      },
      raycast: "noop",
      pickable: false,
      colliders: 0,
    };
  }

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
    const tableCollider = colliders.find((collider) => collider && collider.kind === "table") || null;
    /* v0.7.5: the belt collider is gone; keep counting belt kinds so QA can
     * assert truthfully that none exists. */
    const beltColliders = colliders.filter((collider) => collider && collider.kind === "belt");
    const windowTarget = windowTargetQA();
    return {
      version: "v0.7.8",
      /* v0.7.5 (docs/17 §3): the east cargo belt is DELETED and the east iron
       * window is the direct recycle pick target. */
      beltRemoved: true,
      belt: {
        removed: true,
        rendered: false,
        meshes: 0,
        collider: false,
        pickProxy: false,
        dataOnly: true,
        minX: BELT.minX,
        maxX: BELT.maxX,
        width: BELT.width,
        topY: BELT.topY,
        z: BELT_CENTER_Z,
      },
      windowTarget,
      /* v0.7.8 (docs/22 §4.1/§4.2): the plank-wall + exposed-timber modeling
       * facts live under room.modeling, generated from the same specs the build
       * uses (measured AABBs for the timber bounds). */
      room: {
        width: ROOM.width,
        depth: ROOM.depth,
        height: ROOM.height,
        modeling: roomModelingQA(),
      },
      bounds: { minX: bounds.minX, maxX: bounds.maxX, minZ: bounds.minZ, maxZ: bounds.maxZ },
      table: {
        length: TABLE.length,
        width: TABLE.width,
        topY: TABLE_TOP_Y,
        center: { x: TABLE_CENTER.x, z: TABLE_CENTER.z },
        rect: { minX: TABLE_RECT.minX, maxX: TABLE_RECT.maxX, minZ: TABLE_RECT.minZ, maxZ: TABLE_RECT.maxZ },
        slots: TABLE_SLOTS.map((slot) => ({ x: slot.x, z: slot.z })),
        tray: { x: TRAY_POS.x, z: TRAY_POS.z, capacity: TRAY_CAPACITY },
        /* v0.7.5: legacy short-belt pour coords are DATA ONLY (no belt exists);
         * the live pour point is the east window mouth below. */
        conveyor: { x: POUR.x, z: POUR.z, dataOnly: true },
        windowPour: { x: WINDOW_MOUTH.x, y: WINDOW_MOUTH.y, z: WINDOW_MOUTH.z },
        pileOffset: { z: PILE_OFFSET_Z },
        colliders: tableCollider ? 1 : 0,
        /* v0.7.8 (docs/22 §5.2): the steel H-frame base is ONE InstancedMesh;
         * the top stays the only type="table" pick target and the only collider. */
        base: tableBaseQA(),
      },
      workTriangle: { x: WORK_TRIANGLE.x, z: WORK_TRIANGLE.z },
      detectorSpot: { x: DETECTOR_SPOT.x, z: DETECTOR_SPOT.z },
      goldenSpot: { x: GOLDEN_SPOT.x, z: GOLDEN_SPOT.z },
      spawn: { x: spawn.x, z: spawn.z, yaw: spawn.yaw, pitch: spawn.pitch },
      interact: { range: INTERACT.range },
      pileOrigin: { x: PILE_ORIGIN.x, z: PILE_ORIGIN.z },
      /* v0.7.5 (docs/17 §3): the east belt is deleted; the east iron window is
       * the direct pick/pour target. Legacy belt numbers stay for tolerant
       * readers but are explicitly data-only (rendered:false, meshes:0,
       * collider:false, pickProxy:false) and must never be treated as a belt. */
      conveyor: {
        removed: true,
        beltRemoved: true,
        window: {
          id: WINDOW_TARGET_ID,
          type: WINDOW_TARGET_TYPE,
          kind: WINDOW_TARGET_KIND,
          x: HATCH.x,
          y: HATCH.y,
          z: HATCH.z,
          width: HATCH.width,
          height: HATCH.height,
          targets: windowTarget.targets,
          pickable: windowTarget.pickable,
        },
        pour: { x: WINDOW_MOUTH.x, y: WINDOW_MOUTH.y, z: WINDOW_MOUTH.z },
        position: { x: WINDOW_MOUTH.x, y: WINDOW_MOUTH.y, z: WINDOW_MOUTH.z },
        belt: {
          minX: BELT.minX,
          maxX: BELT.maxX,
          width: BELT.width,
          topY: BELT.topY,
          z: BELT_CENTER_Z,
          dataOnly: true,
          rendered: false,
          meshes: 0,
          collider: false,
          pickProxy: false,
        },
        zone: {
          minX: CONVEYOR_ZONE.minX,
          maxX: CONVEYOR_ZONE.maxX,
          minZ: CONVEYOR_ZONE.minZ,
          maxZ: CONVEYOR_ZONE.maxZ,
          dataOnly: true,
          rendered: false,
          legacy: true,
        },
      },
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
      /* ONE main view window (north) + ONE cargo portal (east); the portal is
       * never a view window and has no exterior behind it. */
      viewWindows: 1,
      industrialHatches: 1,
      cargoPortals: 1,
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
        /* v0.7.5 (docs/17 §3): frozen v0.7.4 belt numbers, DATA ONLY. Nothing
         * renders, collides or picks a belt; windowTarget below is the target. */
        belt: {
          minX: HATCH_META.belt.minX,
          maxX: HATCH_META.belt.maxX,
          width: HATCH_META.belt.width,
          topY: HATCH_META.belt.topY,
          z: HATCH_META.belt.z,
          position: {
            x: HATCH_META.belt.position.x,
            y: HATCH_META.belt.position.y,
            z: HATCH_META.belt.position.z,
          },
          pour: {
            x: HATCH_META.belt.pour.x,
            y: HATCH_META.belt.pour.y,
            z: HATCH_META.belt.pour.z,
          },
          dataOnly: true,
          rendered: false,
          meshes: 0,
          collider: false,
          pickProxy: false,
        },
        /* v0.7.5 east iron window pick target: frozen internal type "conveyor",
         * kind "window", id "east-window". */
        beltRemoved: true,
        window: windowTarget,
        pickTarget: {
          type: WINDOW_TARGET_TYPE,
          kind: WINDOW_TARGET_KIND,
          id: WINDOW_TARGET_ID,
          targets: windowTarget.targets,
          pickable: windowTarget.pickable,
          frameRaycast: true,
          housingRaycast: true,
          maskRaycast: false,
          proxyCoversOpening: true,
          pouring: { x: WINDOW_MOUTH.x, y: WINDOW_MOUTH.y, z: WINDOW_MOUTH.z },
        },
        frameRaycast: true,
        housingRaycast: true,
        maskRaycast: false,
        zone: {
          minX: HATCH_META.zone.minX,
          maxX: HATCH_META.zone.maxX,
          minZ: HATCH_META.zone.minZ,
          maxZ: HATCH_META.zone.maxZ,
        },
        mask: {
          present: !!refs.hatchMask,
          mesh: refs.hatchMask ? "hatchMask" : null,
          material: HATCH_META.mask.material,
          x: HATCH_META.mask.x,
          y: HATCH_META.mask.y,
          z: HATCH_META.mask.z,
          width: HATCH_META.mask.width,
          height: HATCH_META.mask.height,
          opaque: true,
          canvas: true,
          exteriorVisible: false,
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
      },
      /* v0.7.4 removed the old east-wall exterior entirely (docs/16 §2). */
      exterior: {
        present: false,
        meshes: 0,
        models: 0,
        snow: 0,
        glow: 0,
        materials: [],
        triangles: 0,
        view: false,
      },
      /* v0.7.5 (docs/17 §3): the table AABB is the only walk collider. The
       * short-belt walk collider is deleted, so QA reports belt:0 /
       * beltRemoved:true and no belt zone. The east iron window is a raycast
       * pick target, never a walk collider. */
      colliders: {
        count: colliders.length,
        table: tableCollider ? 1 : 0,
        belt: beltColliders.length,
        beltRemoved: true,
        beltZone: null,
        beltTopY: null,
        window: 0,
        windowCollider: false,
        kinds: colliders.map((collider) => (collider && collider.kind) || ""),
      },
      animationScale,
      inspection: {
        inspecting: refs.inspection.inspecting,
        goldenActive: refs.inspection.goldenActive,
        dim: refs.inspection.dim,
        goldenMix: refs.inspection.goldenMix,
        naturalLight: true,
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
        /* v0.7.1 (docs/10 §5): multi-open crate rendering facts */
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
  GW.world.tableSlots = TABLE_SLOTS.map((slot) => ({ x: slot.x, z: slot.z }));
  GW.world.spawn = spawn;
  GW.world.stations = stations;
  GW.world.zones = zones;
  /* v0.7.5 (docs/17 §3): the belt is deleted — conveyorZone/conveyorBelt stay
   * as LEGACY DATA ONLY for tolerant readers, and the live pour point is the
   * east iron window mouth, never a belt. */
  GW.world.conveyorZone = CONVEYOR_ZONE;
  GW.world.conveyorBelt = BELT_POSITION;
  GW.world.conveyorPour = WINDOW_POUR_POSITION;
  /* East iron window pick target (docs/17 §3): frozen tolerant target
   * (type "conveyor", kind "window", id "east-window") plus the raycast list
   * interaction appends in interactables(). */
  GW.world.windowTarget = HATCH_META.window;
  GW.world.windowMouth = WINDOW_POUR_POSITION;
  /* v0.7.5 (docs/17 §3): canonical window-mouth pour point for interaction /
   * drag / magic tolerant readers; identical to HATCH_META.pour. */
  GW.world.hatchPour = WINDOW_POUR_POSITION;
  GW.world.getWindowTarget = function getWindowTarget() {
    return HATCH_META.window;
  };
  GW.world.getWindowMouthPosition = function getWindowMouthPosition() {
    return { x: WINDOW_POUR_POSITION.x, y: WINDOW_POUR_POSITION.y, z: WINDOW_POUR_POSITION.z };
  };
  GW.world.getHatchInteractables = function getHatchInteractables() {
    const list = [];
    for (const target of refs.hatchTargets) if (target) list.push(target);
    return list;
  };
  GW.world.workTriangle = WORK_TRIANGLE;
  GW.world.detectorSpot = DETECTOR_SPOT;
  GW.world.goldenSpot = GOLDEN_SPOT;
  GW.world.hatch = HATCH_META;
  GW.world.hatchOpening = HATCH_META.opening;
  GW.world.hatchMask = HATCH_META.mask;
  GW.world.anchors = ANCHORS;
  GW.world.refs = refs;
  GW.world.interact = INTERACT;
  GW.world.isInZone = isInZone;
  GW.world.getMeshStats = meshStats;
  GW.world.getInspectionVisual = getInspectionVisual;
  GW.world.getSceneQA = getSceneQA;
  GW.world.setAnimationScale = setAnimationScale;
  GW.world.getAnimationScale = getAnimationScale;

  /* v0.7.5 east-window anchors (docs/17 §3; frozen belt math in docs/16
   * §2/§3/§9.2). The animated steel door leaf and the tray are rig-owned; scene
   * exposes the window mouth / window target fallbacks and delegates to the rig
   * as soon as those live getters land, so interaction/magic only ever need one
   * stable entry point. The conveyor* names stay tolerant for older callers but
   * they never render, collide or claim a belt any more. */
  function rigPosition(name, fallback) {
    const rig = GW.world.rig;
    if (rig && typeof rig[name] === "function") {
      try {
        const pos = rig[name]();
        if (pos && Number.isFinite(Number(pos.x))) {
          return {
            x: Number(pos.x),
            y: Number.isFinite(Number(pos.y)) ? Number(pos.y) : fallback.y,
            z: Number.isFinite(Number(pos.z)) ? Number(pos.z) : fallback.z,
          };
        }
      } catch (error) {
        /* fall through to the frozen scene anchor */
      }
    }
    return { x: fallback.x, y: fallback.y, z: fallback.z };
  }

  /* LEGACY DATA ONLY: no belt exists any more (docs/17 §3). Kept so tolerant
   * callers read the frozen v0.7.4 belt centre instead of throwing. */
  GW.world.getConveyorBeltPosition = function getConveyorBeltPosition() {
    return rigPosition("getConveyorBeltPosition", BELT_POSITION);
  };
  /* v0.7.5 (docs/17 §3): the pour point is the east iron window mouth, e.g.
   * (hatch.x-0.28, hatch.y-0.10, hatch.z) = (7.21, 1.35, 0.60); no belt. */
  GW.world.getConveyorPourPosition = function getConveyorPourPosition() {
    return rigPosition("getConveyorPourPosition", WINDOW_POUR_POSITION);
  };
  /* LEGACY DATA ONLY: the short-belt rect no longer collides, renders or picks. */
  GW.world.getConveyorZone = function getConveyorZone() {
    return {
      minX: CONVEYOR_ZONE.minX,
      maxX: CONVEYOR_ZONE.maxX,
      minZ: CONVEYOR_ZONE.minZ,
      maxZ: CONVEYOR_ZONE.maxZ,
    };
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
    realElapsed = 0;
    animationScale = 1;
    animationScaleRestoreAt = 0;
    if (refs.ambient) refs.ambient.intensity = LIGHT_BASE.ambient;
    if (refs.key) refs.key.intensity = LIGHT_BASE.key;
    if (scene.fog) scene.fog.density = LIGHT_BASE.fog;
    refs.inspection.inspecting = false;
    refs.inspection.goldenActive = false;
    refs.inspection.dim = 1;
    refs.inspection.goldenMix = 0;
    resetWindowFx();
    if (GW.world.magic && typeof GW.world.magic.reset === "function") {
      try {
        GW.world.magic.reset(state);
      } catch (error) {
        /* magic is cosmetic */
      }
    }
  };

  GW.world.update = function update(dt, state, events) {
    build();
    const realDelta = Math.max(0, Math.min(dt || 0, 0.1));
    realElapsed += realDelta;
    if (animationScaleRestoreAt && realElapsed >= animationScaleRestoreAt) {
      animationScaleRestoreAt = 0;
      animationScale = 1;
    }
    /* Slow-motion only stretches the animation clock handed to the world, rig,
     * magic and fx (docs/16 §7 / §9.5); core/input/save/HUD never see it. */
    const delta = realDelta * animationScale;
    elapsed += delta;
    updateWindow(delta);
    updateInspection(realDelta, state);
    if (!REDUCED_MOTION && refs.lampGlowMaterial) {
      refs.lampGlowMaterial.opacity = 0.44 + Math.sin(elapsed * 1.9) * 0.035 + Math.sin(elapsed * 5.3) * 0.015;
    }
    if (GW.world.rig && typeof GW.world.rig.update === "function") {
      GW.world.rig.update(delta, state, events);
    }
    if (GW.world.magic && typeof GW.world.magic.update === "function") {
      try {
        GW.world.magic.update(delta, state, events);
      } catch (error) {
        /* magic is cosmetic: never break the frame loop */
      }
    }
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

