/* OWNER: world-dev — v0.7 warehouse room, long work table, one layered window,
 * hanging work lamps, fake light pools, camera + player spawn.
 *
 * Public API consumed by boot.js / interaction.js / objects.js / rig / fx.js /
 * board.js:
 *   GW.world.scene, .camera, .renderer
 *   GW.world.colliders, .bounds                 -> walk collision (interaction-dev)
 *   GW.world.tableRect = {minX,maxX,minZ,maxZ}  -> tabletop footprint (absolute world coords)
 *   GW.world.tableTopY = 0.95
 *   GW.world.spawn = {x, z, yaw, pitch}         -> player start (looking +Z)
 *   GW.world.stations = {table,tray,press,pile} world-space station points
 *   GW.world.zones = {press, table}             -> 2D rects (drag release tests)
 *   GW.world.pressZone                          -> alias of zones.press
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
 * v0.7 coordinate convention (docs/09 §1.1, frozen):
 *   x: -7..7, z: -5..5, floor y=0, ceiling y=5.
 *   +z is the "north" wall: main window at x=-3.8 + tech board at x=+1.0.
 *   -z is the "south" wall: door at x=+3.8 + notice board at x=+5.8.
 *   The table runs along x, centred at (0.9, 0.5). The 50-crate pile stands on
 *   the floor against the west wall (x≈-5.5) with its open face toward +x.
 *   Spawn (0.9, 1.6, -1.9) yaw PI looks toward +z: table in front, window and
 *   tech board on the far wall, the pile to the player's left.
 */
(() => {
  const GW = window.GW;
  GW.world = GW.world || {};
  const MAT = GW.world.materials;

  /* ------------------------------------------------------------------ *
   * frozen layout (docs/09 §1.1); GW.TUNING wins once the rules layer carries
   * the v0.7 layout, the local defaults keep private world builds working while
   * tuning.json is still mid-rewrite.
   * ------------------------------------------------------------------ */

  const TUNING_LAYOUT = (GW.TUNING && GW.TUNING.layout) || {};
  const TUNING_HAS_V07 = !!(TUNING_LAYOUT.room && TUNING_LAYOUT.room.width >= 12);

  const ROOM = TUNING_HAS_V07
    ? { width: TUNING_LAYOUT.room.width, depth: TUNING_LAYOUT.room.depth, height: TUNING_LAYOUT.room.height }
    : { width: 14.0, depth: 10.0, height: 5.0 };
  const TABLE = TUNING_HAS_V07 && TUNING_LAYOUT.table
    ? { length: TUNING_LAYOUT.table.length, width: TUNING_LAYOUT.table.width, topY: TUNING_LAYOUT.table.topY }
    : { length: 6.4, width: 1.2, topY: 0.95 };
  const TABLE_CENTER = { x: 0.9, z: 0.5 };
  const TABLE_TOP_Y = TABLE.topY;
  const PLAYER = TUNING_LAYOUT.player || { eyeY: 1.6, speed: 3.0, radius: 0.3, boundsInset: 0.35 };
  const LOOK = TUNING_LAYOUT.look || { fov: 70, pitchLimitDeg: 80 };

  const SPAWN = { x: 0.9, z: -1.9, yaw: Math.PI, pitch: -0.08 };
  const MAIN_WINDOW = { x: -3.8, y: 2.9, width: 3.4, height: 2.2 };
  const DOOR = { x: 3.8 };

  const DEFAULT_SLOTS = [
    { x: -1.5, z: 0.45 },
    { x: -0.6, z: 0.45 },
    { x: 0.3, z: 0.45 },
    { x: 1.2, z: 0.45 },
    { x: 2.1, z: 0.45 },
  ];
  const TABLE_SLOTS =
    TUNING_HAS_V07 && TUNING_LAYOUT.table && Array.isArray(TUNING_LAYOUT.table.boxSlots) &&
    TUNING_LAYOUT.table.boxSlots.length === 5
      ? TUNING_LAYOUT.table.boxSlots.map((slot) => ({ x: slot.x, z: slot.z }))
      : DEFAULT_SLOTS;
  const TRAY_POS =
    TUNING_HAS_V07 && TUNING_LAYOUT.table && TUNING_LAYOUT.table.tray
      ? { x: TUNING_LAYOUT.table.tray.x, z: TUNING_LAYOUT.table.tray.z }
      : { x: 2.8, z: 0.45 };
  const PRESS_POS =
    TUNING_HAS_V07 && TUNING_LAYOUT.table && TUNING_LAYOUT.table.press
      ? { x: TUNING_LAYOUT.table.press.x, z: TUNING_LAYOUT.table.press.z }
      : { x: 3.8, z: 0.45 };
  /* v0.7.1 independent tear pad station (docs/10 §2). */
  const TEAR_PAD_POS =
    TUNING_LAYOUT.table && TUNING_LAYOUT.table.tearPad
      ? { x: TUNING_LAYOUT.table.tearPad.x, z: TUNING_LAYOUT.table.tearPad.z }
      : { x: 2.45, z: 0.45 };
  const TEAR_PAD_CAPACITY =
    TUNING_LAYOUT.pad && typeof TUNING_LAYOUT.pad.capacity === "number"
      ? TUNING_LAYOUT.pad.capacity
      : 12;

  const TABLE_RECT = {
    minX: TABLE_CENTER.x - TABLE.length / 2,
    maxX: TABLE_CENTER.x + TABLE.length / 2,
    minZ: TABLE_CENTER.z - TABLE.width / 2,
    maxZ: TABLE_CENTER.z + TABLE.width / 2,
  };

  /* Press drop zone for the dragged tray (tabletop clamped on the right end). */
  const PRESS_ZONE = {
    minX: Math.max(TABLE_RECT.minX, PRESS_POS.x - 0.36),
    maxX: TABLE_RECT.maxX - 0.04,
    minZ: Math.max(TABLE_RECT.minZ, PRESS_POS.z - 0.32),
    maxZ: Math.min(TABLE_RECT.maxZ, PRESS_POS.z + 0.32),
  };

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0a0c11);
  scene.fog = new THREE.FogExp2(0x0a0c11, 0.034);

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
    tray: { x: TRAY_POS.x, z: TRAY_POS.z },
    press: { x: PRESS_POS.x, z: PRESS_POS.z },
    tearPad: { x: TEAR_PAD_POS.x, z: TEAR_PAD_POS.z, capacity: TEAR_PAD_CAPACITY },
    pile: { x: -5.5, z: 0 },
  };

  const zones = {
    press: PRESS_ZONE,
    table: { minX: TABLE_RECT.minX, maxX: TABLE_RECT.maxX, minZ: TABLE_RECT.minZ, maxZ: TABLE_RECT.maxZ },
  };

  const anchors = {
    techBoard: { x: 1.0, y: 2.5, z: 4.995, rotationY: Math.PI, width: 2.4, height: 1.6 },
    noticeBoard: { x: 5.8, y: 1.8, z: -4.995, rotationY: 0, width: 1.3, height: 0.9 },
  };

  const refs = {
    table: null,
    window: null,
    windowGlass: null,
    windowFrame: null,
    windowLayers: [],
    windowHaze: null,
    windowSnow: null,
    windowSnowBase: null,
    windowSnowSpeed: null,
    lampGlowMaterial: null,
    lampPositions: [],
    doorPosition: { x: DOOR.x, z: -ROOM.depth / 2 + 0.06 },
    ambient: null,
    key: null,
    inspection: { inspecting: false, goldenActive: false, dim: 1, goldenMix: 0 },
  };

  /* M3 inspection presentation: warm work lights dim while a golden wrapper is
   * on the line; the gold beam (fx) supplies the new light. Purely per-frame
   * lerps (never a world tween) so rig.isBusy()/objects.isBusy() stay clean. */
  const LIGHT_BASE = { ambient: 0.52, key: 1.12, fog: 0.034 };
  const BG_NORMAL = new THREE.Color(0x0a0c11);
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
   * room shell: 14 x 10 x 5 warehouse, four normal walls, split north wall for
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
    const wx = MAIN_WINDOW.x;
    const wy = MAIN_WINDOW.y;
    const wh = MAIN_WINDOW.width;
    const ww = MAIN_WINDOW.width * 0 + wh; /* width along x */
    const wallZ = ROOM.depth / 2;
    const openMinX = wx - ww / 2;
    const openMaxX = wx + ww / 2;
    const openMinY = wy - MAIN_WINDOW.height / 2;
    const openMaxY = wy + MAIN_WINDOW.height / 2;
    const north = [
      { width: openMinX - -ROOM.width / 2, height: ROOM.height, x: (-ROOM.width / 2 + openMinX) / 2, y: ROOM.height / 2 },
      { width: ROOM.width / 2 - openMaxX, height: ROOM.height, x: (openMaxX + ROOM.width / 2) / 2, y: ROOM.height / 2 },
      { width: ww, height: openMinY, x: wx, y: openMinY / 2 },
      { width: ww, height: ROOM.height - openMaxY, x: wx, y: (openMaxY + ROOM.height) / 2 },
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

    /* East / west walls. */
    const east = new THREE.Mesh(
      MAT.plane(ROOM.depth, ROOM.height),
      wallMaterial(ROOM.depth, ROOM.height, ROOM.depth, ROOM.height, 0, ROOM.height / 2)
    );
    east.position.set(ROOM.width / 2, ROOM.height / 2, 0);
    east.rotation.y = -Math.PI / 2;
    scene.add(east);
    const west = new THREE.Mesh(
      MAT.plane(ROOM.depth, ROOM.height),
      wallMaterial(ROOM.depth, ROOM.height, ROOM.depth, ROOM.height, 0, ROOM.height / 2)
    );
    west.position.set(-ROOM.width / 2, ROOM.height / 2, 0);
    west.rotation.y = Math.PI / 2;
    scene.add(west);

    /* ceiling joists */
    const joistGeometry = MAT.box(0.18, 0.22, ROOM.depth - 0.3);
    const joists = new THREE.InstancedMesh(joistGeometry, MAT.get("woodDark"), 5);
    for (let i = 0; i < 5; i += 1) {
      instanceAt(joists, i, -5.6 + i * 2.8, ROOM.height - 0.12, 0, 1, 1, 1);
    }
    joists.instanceMatrix.needsUpdate = true;
    scene.add(joists);

    /* riveted steel columns / pilasters: four corners + wall mid-points */
    const columnGeometry = MAT.box(0.2, ROOM.height - 0.2, 0.2);
    const columns = new THREE.InstancedMesh(columnGeometry, MAT.get("steelDark"), 8);
    let index = 0;
    for (const x of [-ROOM.width / 2 + 0.13, ROOM.width / 2 - 0.13]) {
      for (const z of [-ROOM.depth / 2 + 0.13, ROOM.depth / 2 - 0.13]) {
        instanceAt(columns, index, x, ROOM.height / 2, z, 1, 1, 1);
        index += 1;
      }
    }
    for (const z of [-ROOM.depth / 4, ROOM.depth / 4]) {
      instanceAt(columns, index, -ROOM.width / 2 + 0.13, ROOM.height / 2, z, 1, 1, 1);
      index += 1;
      instanceAt(columns, index, ROOM.width / 2 - 0.13, ROOM.height / 2, z, 1, 1, 1);
      index += 1;
    }
    columns.instanceMatrix.needsUpdate = true;
    scene.add(columns);
  }

  /* ------------------------------------------------------------------ *
   * long work table 6.4 x 1.2 at (0.9, 0.5), top y = 0.95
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
        instanceAt(steel, index, TABLE_CENTER.x + x, 0.45, TABLE_CENTER.z + z, 0.1, 0.9, 0.1);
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
   * ONE main window in the north wall: real opening, glass + frame + three
   * pre-blurred Canvas depth layers + haze + drifting snow points. No
   * post-processing; parallax comes from camera position + slow drift.
   * ------------------------------------------------------------------ */

  function buildWindow() {
    const x = MAIN_WINDOW.x;
    const y = MAIN_WINDOW.y;
    const w = MAIN_WINDOW.width;
    const h = MAIN_WINDOW.height;
    const wallZ = ROOM.depth / 2;
    const frameZ = wallZ - 0.075;

    /* opaque far layer, transparent mid + near layers, all behind the wall */
    const far = addPlane(scene, 7.2, 4.6, MAT.get("windowFar"), x, y, wallZ + 0.5, 0, Math.PI);
    const mid = addPlane(scene, 6.0, 3.9, MAT.get("windowMid"), x, y, wallZ + 0.28, 0, Math.PI);
    const near = addPlane(scene, 5.2, 3.4, MAT.get("windowNear"), x, y, wallZ + 0.11, 0, Math.PI);

    const glass = addPlane(scene, w, h, MAT.get("windowGlass"), x, y, wallZ - 0.03, 0, Math.PI);
    glass.name = "windowGlass";
    glass.userData.kind = "windowGlass";
    glass.userData.type = "window";
    refs.windowGlass = glass;
    refs.window = glass;

    const haze = addPlane(scene, 4.4, 3.1, MAT.get("windowHaze"), x, y, wallZ + 0.19, 0, Math.PI);
    haze.renderOrder = 3;
    haze.userData.kind = "windowHaze";
    refs.windowHaze = haze;

    /* second, fainter haze sheet between the mid and far layers */
    const hazeFar = addPlane(
      scene,
      5.6,
      3.7,
      MAT.clone("windowHaze", { opacity: 0.3 }),
      x,
      y,
      wallZ + 0.39,
      0,
      Math.PI
    );
    hazeFar.renderOrder = 3;
    hazeFar.userData.kind = "windowHazeFar";
    refs.windowHazeFar = hazeFar;

    /* frame: two uprights, head, sill bar, centre mullion + transom bar, plus
     * four reveal boards lining the opening so the wall reads as thick. */
    const frame = new THREE.InstancedMesh(MAT.box(1, 1, 1), MAT.get("woodDark"), 10);
    let index = 0;
    for (const dx of [-w / 2 - 0.045, w / 2 + 0.045]) {
      instanceAt(frame, index, x + dx, y, frameZ, 0.09, h + 0.26, 0.16);
      index += 1;
    }
    for (const dy of [-h / 2 - 0.045, h / 2 + 0.045]) {
      instanceAt(frame, index, x, y + dy, frameZ, w + 0.18, 0.09, 0.16);
      index += 1;
    }
    instanceAt(frame, index, x, y, frameZ - 0.01, 0.07, h - 0.05, 0.11);
    index += 1;
    instanceAt(frame, index, x, y + 0.18, frameZ - 0.01, w - 0.05, 0.06, 0.11);
    index += 1;
    /* reveal lining (opening thickness) */
    for (const dy of [-1, 1]) {
      instanceAt(frame, index, x, y + dy * (h / 2 - 0.04), wallZ - 0.1, w, 0.08, 0.2);
      index += 1;
    }
    for (const dx of [-1, 1]) {
      instanceAt(frame, index, x + dx * (w / 2 - 0.04), y, wallZ - 0.1, 0.08, h, 0.2);
      index += 1;
    }
    frame.instanceMatrix.needsUpdate = true;
    refs.windowFrame = frame;
    scene.add(frame);

    /* structural lintel above the opening hides the wall segment seam */
    addBox(scene, w + 0.5, 0.16, 0.26, MAT.get("woodDark"), x, y + h / 2 + 0.14, wallZ - 0.12);

    /* protruding sill with a dusting of snow */
    addBox(scene, w + 0.34, 0.11, 0.28, MAT.get("woodDark"), x, y - h / 2 - 0.13, wallZ - 0.15);
    addBox(scene, w + 0.18, 0.03, 0.18, MAT.get("snowSoft"), x, y - h / 2 - 0.065, wallZ - 0.12);

    refs.windowLayers = [
      { mesh: near, baseX: x, baseY: y, baseZ: wallZ + 0.11, kx: 0.082, ky: 0.05, drift: 0.034, phase: 0.4 },
      { mesh: mid, baseX: x, baseY: y, baseZ: wallZ + 0.28, kx: 0.046, ky: 0.03, drift: 0.02, phase: 1.7 },
      { mesh: far, baseX: x, baseY: y, baseZ: wallZ + 0.5, kx: 0.02, ky: 0.014, drift: 0.01, phase: 2.9 },
    ];

    /* drifting snow points just inside the glass */
    const count = REDUCED_MOTION ? 46 : 96;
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
    addWallDecal(scene, w + 1.3, h + 0.9, MAT.clone("poolCool", { opacity: 0.55 }), x, y, wallZ - 0.012, Math.PI);
    addFloorDecal(scene, w + 1.2, 2.6, MAT.get("poolCool"), x + 0.2, 0.007, wallZ - 1.25);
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
   * hanging work lamps + fake warm light pools (no real-time shadows)
   * ------------------------------------------------------------------ */

  function buildLamps() {
    const lampX = [-4.6, -1.9, 0.9, 3.6];
    const lampZ = 0.5;
    const shadeY = 3.55;
    const bulbY = 3.4;

    const glowMaterial = new THREE.SpriteMaterial({
      map: MAT.texture("glow"),
      color: 0xffcf8a,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      opacity: 0.5,
    });
    refs.lampGlowMaterial = glowMaterial;

    const cords = new THREE.InstancedMesh(MAT.cylinder(0.012, 0.012, ROOM.height - shadeY, 6), MAT.get("steelDark"), lampX.length);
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
      instanceAt(floorPools, i, x, 0.008, lampZ, 3.0, 2.3, 1, -Math.PI / 2);
      instanceAt(tablePools, i, x, TABLE_TOP_Y + 0.005, lampZ, 1.9, 1.15, 1, -Math.PI / 2);
      instanceAt(ceilingGlows, i, x, ROOM.height - 0.012, lampZ, 1.5, 1.2, 1, Math.PI / 2);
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

    const pipe2 = new THREE.Mesh(MAT.cylinder(0.045, 0.045, ROOM.width - 0.5, 10), MAT.get("steelDark"));
    pipe2.rotation.z = Math.PI / 2;
    pipe2.position.set(0, 4.6, ROOM.depth / 2 - 0.16);
    scene.add(pipe2);

    const barrels = new THREE.InstancedMesh(MAT.cylinder(0.24, 0.28, 0.62, 12), MAT.get("woodDark"), 3);
    const barrelSpots = [
      { x: 5.85, y: 0.31, z: -4.1 },
      { x: 5.3, y: 0.28, z: -4.5 },
      { x: 6.2, y: 0.27, z: -4.5 },
    ];
    for (let i = 0; i < barrelSpots.length; i += 1) {
      instanceAt(barrels, i, barrelSpots[i].x, barrelSpots[i].y, barrelSpots[i].z, 1, 1, 1);
    }
    barrels.instanceMatrix.needsUpdate = true;
    scene.add(barrels);

    /* shift clipboard beside the tech board */
    addBox(scene, 0.46, 0.34, 0.035, MAT.get("wood"), -1.55, 1.95, ROOM.depth / 2 - 0.045);
    addPlane(scene, 0.38, 0.27, MAT.get("paper"), -1.55, 1.95, ROOM.depth / 2 - 0.0635, 0, Math.PI);

    /* soft fake shadows behind the Lead-owned boards (board.js draws the faces) */
    addWallDecal(
      scene,
      2.7,
      1.9,
      shadowMaterial(0.42),
      anchors.techBoard.x,
      anchors.techBoard.y,
      ROOM.depth / 2 - 0.004,
      Math.PI
    );
    addWallDecal(
      scene,
      1.6,
      1.15,
      shadowMaterial(0.42),
      anchors.noticeBoard.x,
      anchors.noticeBoard.y,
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
   * per-frame window parallax + snow drift
   * ------------------------------------------------------------------ */

  function updateWindow(dt) {
    if (!refs.windowLayers.length) return;
    const cam = camera.position;
    const px = cam.x - MAIN_WINDOW.x;
    const py = cam.y - MAIN_WINDOW.y;
    for (const layer of refs.windowLayers) {
      const driftX = REDUCED_MOTION ? 0 : Math.sin(elapsed * 0.11 + layer.phase) * layer.drift;
      const driftY = REDUCED_MOTION ? 0 : Math.cos(elapsed * 0.07 + layer.phase) * layer.drift * 0.5;
      layer.mesh.position.x = layer.baseX - px * layer.kx + driftX;
      layer.mesh.position.y = layer.baseY - py * layer.ky + driftY;
    }
    if (refs.windowHaze) {
      refs.windowHaze.position.x = MAIN_WINDOW.x - px * 0.055;
      refs.windowHaze.position.y = MAIN_WINDOW.y - py * 0.03 + (REDUCED_MOTION ? 0 : Math.sin(elapsed * 0.16) * 0.02);
    }
    const snow = refs.windowSnow;
    const base = refs.windowSnowBase;
    const speed = refs.windowSnowSpeed;
    if (!snow || !base || !speed) return;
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
    buildDoor();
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

  /* QA hook: frozen scene facts (docs/09 §3.1 addition, Lead-requested). */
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
        tray: { x: TRAY_POS.x, z: TRAY_POS.z },
        press: { x: PRESS_POS.x, z: PRESS_POS.z },
        tearPad: { x: TEAR_PAD_POS.x, z: TEAR_PAD_POS.z, capacity: TEAR_PAD_CAPACITY },
      },
      spawn: { x: spawn.x, z: spawn.z, yaw: spawn.yaw, pitch: spawn.pitch },
      windows: [
        {
          id: "main",
          x: MAIN_WINDOW.x,
          y: MAIN_WINDOW.y,
          z: ROOM.depth / 2,
          width: MAIN_WINDOW.width,
          height: MAIN_WINDOW.height,
          glassMeshes: 1,
          layers: refs.windowLayers.length,
          parallax: refs.windowLayers.length > 0,
        },
      ],
      door: { glassMeshes: 0, transomMeshes: 0, x: DOOR.x },
      anchors: {
        techBoard: { x: anchors.techBoard.x, y: anchors.techBoard.y, z: anchors.techBoard.z, rotationY: anchors.techBoard.rotationY, width: anchors.techBoard.width, height: anchors.techBoard.height },
        noticeBoard: { x: anchors.noticeBoard.x, y: anchors.noticeBoard.y, z: anchors.noticeBoard.z, rotationY: anchors.noticeBoard.rotationY, width: anchors.noticeBoard.width, height: anchors.noticeBoard.height },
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
  GW.world.spawn = spawn;
  GW.world.stations = stations;
  GW.world.zones = zones;
  GW.world.pressZone = zones.press;
  GW.world.anchors = anchors;
  GW.world.refs = refs;
  GW.world.isInZone = isInZone;
  GW.world.getMeshStats = meshStats;
  GW.world.getInspectionVisual = getInspectionVisual;
  GW.world.getSceneQA = getSceneQA;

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
