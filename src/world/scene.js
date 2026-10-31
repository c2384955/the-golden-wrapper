/* OWNER: world-dev — night-shift factory room, table, lights, layout, camera.
 *
 * Public API consumed by boot.js / interaction.js / objects.js / fx.js / board.js:
 *   GW.world.scene, .camera, .renderer
 *   GW.world.colliders, .bounds                 -> walk collision (interaction-dev)
 *   GW.world.tableRect = {minX,maxX,minZ,maxZ}  -> tabletop footprint for drag clamps
 *   GW.world.tableTopY = 0.95
 *   GW.world.spawn = {x, z, yaw, pitch}         -> player start (looking +Z)
 *   GW.world.stations = {pallet,pry,trayWork,tearPad,press} 2D points on the tabletop
 *   GW.world.zones = {pallet,pry,tear,press}    -> 2D rects (drag release / snap tests)
 *   GW.world.pryZone, .pressZone                -> aliases of zones.pry / zones.press
 *   GW.world.anchors = {techBoard, noticeBoard} -> wall planes owned by board.js
 *   GW.world.isInZone(x, z, zone, margin=0)
 *   GW.world.init(renderer, state) / resize(w,h) / reset(state)
 *   GW.world.update(dt, state, events)          -> advances objects+fx, renders
 *   GW.world.setView(yaw, pitch) / getView()
 *   GW.world.getColliders()
 *   GW.world.getMeshStats()                     -> {meshes, visible, sprites, drawCalls}
 *   GW.world.refs                              -> scene objects used by objects.js/fx.js
 *
 * Coordinate convention (agreed with lead + interaction-dev):
 *   x: -4..4, z: -3..3, floor y=0, ceiling y=4.
 *   The table runs along x at z=0. The player spawns at (0, 1.6, -1.75)
 *   looking toward +Z: table in front, tech-board wall (z=+3) beyond it,
 *   winter window in the far-left wall, door behind on the -Z wall.
 */
(() => {
  const GW = window.GW;
  GW.world = GW.world || {};
  const MAT = GW.world.materials;

  const L = GW.TUNING.layout;
  const ROOM = L.room;
  const TABLE = L.table;
  const TABLE_TOP_Y = TABLE.topY;

  /* Station coordinates. M1 spawn fix: the pallet sits closer to the room
   * centre so the nearest crate face is ~2.04 m from the spawn eye (inside the
   * 2.4 m interact range) while the table/board/notice-board contract is kept. */
  const PALLET_POS = { x: -1.65, z: 0 };
  const PRY_POS = { x: -0.55, z: 0 };
  const TRAY_WORK_POS = { x: 0.3, z: 0.04 };
  const TEAR_PAD_POS = { x: 0.95, z: 0.02 };
  const PRESS_POS = { x: 2.42, z: 0 };

  /* ------------------------------------------------------------------ *
   * persistent scene objects (created before the renderer exists; the room
   * itself is built lazily in init() so canvas textures / fx helpers are ready)
   * ------------------------------------------------------------------ */

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0a0c11);
  scene.fog = new THREE.FogExp2(0x0a0c11, 0.05);

  const camera = new THREE.PerspectiveCamera(L.look.fov, 1, 0.05, 60);
  camera.rotation.order = "YXZ";

  const colliders = [];
  const bounds = {
    minX: -ROOM.width / 2 + L.player.boundsInset,
    maxX: ROOM.width / 2 - L.player.boundsInset,
    minZ: -ROOM.depth / 2 + L.player.boundsInset,
    maxZ: ROOM.depth / 2 - L.player.boundsInset,
  };

  const spawn = { x: 0, z: -1.75, yaw: Math.PI, pitch: -0.08 };

  const stations = {
    pallet: { x: PALLET_POS.x, z: PALLET_POS.z },
    pry: { x: PRY_POS.x, z: PRY_POS.z },
    trayWork: { x: TRAY_WORK_POS.x, z: TRAY_WORK_POS.z },
    tearPad: { x: TEAR_PAD_POS.x, z: TEAR_PAD_POS.z },
    press: { x: PRESS_POS.x, z: PRESS_POS.z },
  };

  const zones = {
    /* z ranges follow the reachable drag band (table width inset 0.06) so a
     * crate/tray released anywhere along the depth still lands in its zone. */
    pallet: { minX: -2.05, maxX: -1.25, minZ: -0.35, maxZ: 0.35 },
    pry: { minX: -0.95, maxX: -0.15, minZ: -0.49, maxZ: 0.49 },
    tear: { minX: 0.6, maxX: 1.3, minZ: -0.4, maxZ: 0.4 },
    press: { minX: 1.95, maxX: 2.65, minZ: -0.49, maxZ: 0.49 },
  };

  const tableRect = {
    minX: -TABLE.length / 2,
    maxX: TABLE.length / 2,
    minZ: -TABLE.width / 2,
    maxZ: TABLE.width / 2,
  };

  const anchors = {
    techBoard: { x: 0, y: 2.15, z: 2.925, rotationY: Math.PI, width: 2.4, height: 1.6 },
    noticeBoard: { x: -3.93, y: 1.7, z: 1.2, rotationY: Math.PI / 2, width: 1.2, height: 0.8 },
  };

  const refs = {
    table: null,
    window: null,
    snowTexture: null,
    lampGlowMaterial: null,
    zonePryDecal: null,
    zonePressDecal: null,
    lampPositions: [],
    doorPosition: { x: 2.45, z: -2.96 },
    ambient: null,
    key: null,
    inspection: { inspecting: false, goldenActive: false, dim: 1, goldenMix: 0 },
  };

  /* M3 inspection mode: the warm work lights dim down and the room cools while
   * a golden wrapper is on the line; the gold beam (fx) supplies the new light.
   * Purely a per-frame lerp (never a world tween) so objects.isBusy() stays
   * clean for interaction's action guard. */
  const LIGHT_BASE = { ambient: 0.58, key: 1.12, fog: 0.05 };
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

  /* Horizontal fake shadow / light decal lying on a surface.
   * rotation.z = PI keeps stencilled text readable from the player's side. */
  function addFloorDecal(parent, w, d, material, x, y, z) {
    const mesh = addPlane(parent, w, d, material, x, y, z, -Math.PI / 2, 0);
    mesh.rotation.z = Math.PI;
    mesh.renderOrder = 2;
    return mesh;
  }

  /* Vertical glow decal pinned to a wall. */
  function addWallDecal(parent, w, h, material, x, y, z, rotationY) {
    const mesh = addPlane(parent, w, h, material, x, y, z, 0, rotationY);
    mesh.renderOrder = 2;
    return mesh;
  }

  function shadowMaterial(opacity) {
    return MAT.clone("shadow", { opacity });
  }

  /* ------------------------------------------------------------------ *
   * room shell: floor, ceiling, four walls, ceiling joists, columns
   * ------------------------------------------------------------------ */

  function buildRoomShell() {
    const floor = new THREE.Mesh(MAT.plane(ROOM.width, ROOM.depth), MAT.get("floor"));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = 0;
    scene.add(floor);

    const ceiling = new THREE.Mesh(MAT.plane(ROOM.width, ROOM.depth), MAT.get("ceiling"));
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.y = ROOM.height;
    scene.add(ceiling);

    const back = new THREE.Mesh(MAT.plane(ROOM.width, ROOM.height), MAT.get("wall"));
    back.position.set(0, ROOM.height / 2, ROOM.depth / 2 - 0.001);
    back.rotation.y = Math.PI;
    scene.add(back);

    const front = new THREE.Mesh(MAT.plane(ROOM.width, ROOM.height), MAT.get("wall"));
    front.position.set(0, ROOM.height / 2, -ROOM.depth / 2 + 0.001);
    scene.add(front);

    const left = new THREE.Mesh(MAT.plane(ROOM.depth, ROOM.height), MAT.get("wallSide"));
    left.position.set(-ROOM.width / 2 + 0.001, ROOM.height / 2, 0);
    left.rotation.y = Math.PI / 2;
    scene.add(left);

    const right = new THREE.Mesh(MAT.plane(ROOM.depth, ROOM.height), MAT.get("wallSide"));
    right.position.set(ROOM.width / 2 - 0.001, ROOM.height / 2, 0);
    right.rotation.y = -Math.PI / 2;
    scene.add(right);

    /* ceiling joists */
    const joistGeometry = MAT.box(0.16, 0.2, ROOM.depth - 0.2);
    for (const x of [-2.15, 2.15]) {
      const joist = new THREE.Mesh(joistGeometry, MAT.get("woodDark"));
      joist.position.set(x, ROOM.height - 0.11, 0);
      scene.add(joist);
    }

    /* riveted steel columns on the far corners */
    for (const x of [-3.88, 3.88]) {
      addBox(scene, 0.18, ROOM.height - 0.2, 0.18, MAT.get("steel"), x, ROOM.height / 2, 2.88);
    }
  }

  /* ------------------------------------------------------------------ *
   * work table 5.6 x 1.1 with steel edge + steel legs
   * ------------------------------------------------------------------ */

  function buildTable() {
    const top = addBox(
      scene, TABLE.length, 0.12, TABLE.width, MAT.get("woodTable"), 0, TABLE_TOP_Y - 0.06, 0
    );
    top.userData.kind = "table";
    refs.table = top;

    colliders.push({
      minX: tableRect.minX,
      maxX: tableRect.maxX,
      minZ: tableRect.minZ,
      maxZ: tableRect.maxZ,
    });

    /* steel edging along both long sides */
    const edgeGeometry = MAT.box(TABLE.length, 0.065, 0.05);
    for (const z of [-TABLE.width / 2 + 0.02, TABLE.width / 2 - 0.02]) {
      const edge = new THREE.Mesh(edgeGeometry, MAT.get("steel"));
      edge.position.set(0, TABLE_TOP_Y - 0.035, z);
      scene.add(edge);
    }

    /* legs, feet and a low stretcher */
    const legGeometry = MAT.box(0.1, 0.82, 0.1);
    for (const x of [-2.5, 2.5]) {
      for (const z of [-0.42, 0.42]) {
        const leg = new THREE.Mesh(legGeometry, MAT.get("steel"));
        leg.position.set(x, 0.41, z);
        scene.add(leg);
        addBox(scene, 0.17, 0.03, 0.17, MAT.get("steelDark"), x, 0.015, z);
      }
    }
    addBox(scene, 4.9, 0.06, 0.06, MAT.get("steel"), 0, 0.3, 0);

    /* fake shadow under the whole table */
    addFloorDecal(scene, TABLE.length + 0.4, TABLE.width + 0.5, shadowMaterial(0.55), 0, 0.006, 0);

    /* painted work-zone stencils on the tabletop */
    const pryMaterial = MAT.clone("zonePry", { opacity: 0.4 });
    refs.zonePryDecal = addFloorDecal(scene, 0.62, 0.66, pryMaterial, PRY_POS.x, TABLE_TOP_Y + 0.004, PRY_POS.z);
    const pressMaterial = MAT.clone("zonePress", { opacity: 0.36 });
    refs.zonePressDecal = addFloorDecal(scene, 0.5, 0.66, pressMaterial, 2.06, TABLE_TOP_Y + 0.004, PRESS_POS.z);
  }

  /* ------------------------------------------------------------------ *
   * winter window on the far wall (visible from spawn, left of the board)
   * ------------------------------------------------------------------ */

  function buildWindow() {
    const wx = -2.55;
    const wy = 2.1;
    const wallZ = ROOM.depth / 2 - 0.002;
    const frameMaterial = MAT.get("woodDark");
    const frameZ = wallZ - 0.05;

    const glass = addPlane(scene, 1.96, 1.62, MAT.get("windowGlass"), wx, wy, wallZ - 0.016, 0, Math.PI);
    glass.userData.kind = "windowGlass";
    refs.window = glass;

    /* drifting snow layer just inside the glass */
    const snowTexture = MAT.repeated("snowDrift", 1, 1);
    const snowMaterial = new THREE.MeshBasicMaterial({
      map: snowTexture,
      transparent: true,
      depthWrite: false,
      opacity: 0.85,
    });
    const snow = addPlane(scene, 1.9, 1.56, snowMaterial, wx, wy, wallZ - 0.022, 0, Math.PI);
    snow.renderOrder = 3;
    refs.snowTexture = snowTexture;

    /* frame: two uprights, head, sill */
    for (const x of [-0.995, 0.995]) {
      addBox(scene, 0.09, 1.8, 0.12, frameMaterial, wx + x, wy, frameZ);
    }
    addBox(scene, 2.08, 0.09, 0.12, frameMaterial, wx, wy + 0.855, frameZ);
    addBox(scene, 2.16, 0.11, 0.26, frameMaterial, wx, wy - 0.86, frameZ - 0.07);
    addBox(scene, 1.9, 0.035, 0.15, MAT.get("snow"), wx, wy - 0.79, frameZ - 0.05);

    /* cool moonlight spill around the window and on the floor */
    const wallGlow = MAT.clone("poolCool", { opacity: 0.7 });
    addWallDecal(scene, 2.7, 2.3, wallGlow, wx, wy, wallZ - 0.03, Math.PI);
    addFloorDecal(scene, 2.6, 2.2, MAT.get("poolCool"), -2.35, 0.007, 1.75);
  }

  /* ------------------------------------------------------------------ *
   * door behind the player, on the -Z wall
   * ------------------------------------------------------------------ */

  function buildDoor() {
    const doorX = 2.45;
    const wallZ = -ROOM.depth / 2 + 0.001;
    const material = MAT.get("steelDark");
    const frameMaterial = MAT.get("steel");

    for (const x of [doorX - 0.5, doorX + 0.5]) {
      addBox(scene, 0.08, 2.26, 0.1, frameMaterial, x, 1.13, wallZ + 0.05);
    }
    addBox(scene, 1.08, 0.09, 0.1, frameMaterial, doorX, 2.24, wallZ + 0.05);
    addBox(scene, 0.94, 2.16, 0.06, material, doorX, 1.08, wallZ + 0.055);
    addPlane(scene, 0.42, 0.31, MAT.get("windowGlass"), doorX, 1.62, wallZ + 0.09);
    addBox(scene, 0.34, 0.04, 0.05, MAT.get("brass"), doorX - 0.16, 1.02, wallZ + 0.1);
    addPlane(scene, 0.5, 0.19, MAT.get("exitSign"), doorX, 2.42, wallZ + 0.03);
    addFloorDecal(scene, 1.4, 0.7, shadowMaterial(0.3), doorX, 0.008, wallZ + 0.45);
  }

  /* ------------------------------------------------------------------ *
   * hanging work lamps + fake warm light pools
   * ------------------------------------------------------------------ */

  function buildLamps() {
    const lampX = [-1.7, 0.15, 1.95];
    const shadeGeometry = new THREE.ConeGeometry(0.3, 0.26, 18, 1, true);
    const glowMaterial = new THREE.SpriteMaterial({
      map: MAT.texture("glow"),
      color: 0xffcf8a,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      opacity: 0.5,
    });
    refs.lampGlowMaterial = glowMaterial;

    /* three drop cords as one instanced mesh */
    const cordGeometry = MAT.cylinder(0.012, 0.012, 1.12, 6);
    const cords = new THREE.InstancedMesh(cordGeometry, MAT.get("steelDark"), lampX.length);
    for (let i = 0; i < lampX.length; i += 1) {
      const cord = new THREE.Object3D();
      cord.position.set(lampX[i], 3.42, 0);
      cord.updateMatrix();
      cords.setMatrixAt(i, cord.matrix);
    }
    cords.instanceMatrix.needsUpdate = true;
    scene.add(cords);

    for (let i = 0; i < lampX.length; i += 1) {
      const x = lampX[i];
      const shade = new THREE.Mesh(shadeGeometry, MAT.get("lampShade"));
      shade.position.set(x, 2.99, 0);
      scene.add(shade);
      const bulb = new THREE.Mesh(MAT.sphere(0.065, 12), MAT.get("bulb"));
      bulb.position.set(x, 2.84, 0);
      scene.add(bulb);
      const glow = new THREE.Sprite(glowMaterial);
      glow.position.set(x, 2.82, 0);
      glow.scale.set(1.5, 1.5, 1);
      glow.renderOrder = 4;
      scene.add(glow);

      refs.lampPositions.push({ x, y: 2.82, z: 0 });
      addFloorDecal(scene, 1.75, 1.05, MAT.get("poolWarm"), x, TABLE_TOP_Y + 0.005, 0);
      addFloorDecal(scene, 2.7, 2.1, MAT.clone("poolWarm", { opacity: 0.55 }), x, 0.009, -0.95);
      /* fake warm bounce on the ceiling above each lamp */
      const ceilingGlow = addPlane(scene, 1.35, 1.1, MAT.clone("poolWarm", { opacity: 0.5 }), x, ROOM.height - 0.012, 0, Math.PI / 2, 0);
      ceilingGlow.renderOrder = 2;
    }
  }

  /* ------------------------------------------------------------------ *
   * wall pipes, barrels, small factory dressing
   * ------------------------------------------------------------------ */

  function buildDressing() {
    /* steam pipe along the right wall */
    const pipe = new THREE.Mesh(MAT.cylinder(0.055, 0.055, 5.4, 10), MAT.get("steel"));
    pipe.rotation.x = Math.PI / 2;
    pipe.position.set(ROOM.width / 2 - 0.12, 3.42, 0);
    scene.add(pipe);

    /* pipe along the left wall, high up */
    const leftPipe = new THREE.Mesh(MAT.cylinder(0.045, 0.045, 5.2, 10), MAT.get("steelDark"));
    leftPipe.rotation.x = Math.PI / 2;
    leftPipe.position.set(-ROOM.width / 2 + 0.12, 3.55, 0);
    scene.add(leftPipe);

    /* barrels in the back right corner */
    const barrel = new THREE.Mesh(MAT.cylinder(0.24, 0.28, 0.62, 12), MAT.get("woodDark"));
    barrel.position.set(3.35, 0.31, -2.15);
    scene.add(barrel);
    const barrel2 = new THREE.Mesh(MAT.cylinder(0.21, 0.24, 0.52, 12), MAT.get("woodDark"));
    barrel2.position.set(3.42, 0.26, -2.62);
    scene.add(barrel2);

    /* soft fake shadows behind the Lead-owned boards (board.js draws the faces) */
    addWallDecal(scene, 2.6, 1.8, shadowMaterial(0.42), anchors.techBoard.x, anchors.techBoard.y, 2.992, Math.PI);
    addWallDecal(
      scene,
      1.36,
      0.96,
      shadowMaterial(0.42),
      -3.992,
      anchors.noticeBoard.y,
      anchors.noticeBoard.z,
      Math.PI / 2
    );

    /* wall-mounted shift clipboard: board + sheet flush on its face */
    addBox(scene, 0.46, 0.34, 0.035, MAT.get("wood"), 1.85, 1.86, ROOM.depth / 2 - 0.045);
    const clipSheet = addPlane(scene, 0.38, 0.27, MAT.get("paper"), 1.85, 1.86, ROOM.depth / 2 - 0.0635, 0, Math.PI);
    clipSheet.renderOrder = 1;
    addBox(scene, 0.09, 0.035, 0.02, MAT.get("brass"), 1.85, 2.05, ROOM.depth / 2 - 0.068);
  }

  /* ------------------------------------------------------------------ *
   * lights: one warm ambient + one warm directional (GDD budget); the
   * cool/warm contrast comes from emissive props and additive light pools.
   * ------------------------------------------------------------------ */

  function buildLights() {
    const ambient = new THREE.AmbientLight(0xffe3c2, LIGHT_BASE.ambient);
    scene.add(ambient);
    refs.ambient = ambient;
    const key = new THREE.DirectionalLight(0xffc98f, LIGHT_BASE.key);
    key.position.set(-1.7, 4.4, -2.2);
    key.target.position.set(0.2, 0.9, 0.2);
    scene.add(key);
    scene.add(key.target);
    refs.key = key;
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
    if (GW.world.objects && GW.world.objects.init) GW.world.objects.init(null);
    if (GW.world.fx && GW.world.fx.init && !GW.world.fx.isInitialized()) GW.world.fx.init(scene);
  }

  function applySpawnView() {
    camera.position.set(spawn.x, L.player.eyeY, spawn.z);
    setView(spawn.yaw, spawn.pitch);
  }

  let yaw = spawn.yaw;
  let pitch = spawn.pitch;
  const pitchLimit = (L.look.pitchLimitDeg * Math.PI) / 180;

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
    const stats = { meshes: 0, visible: 0, sprites: 0, points: 0, lines: 0, lights: 0, drawCalls: lastDrawCalls };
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
    return stats;
  }

  function updateSnow(dt) {
    if (!refs.snowTexture || REDUCED_MOTION) return;
    refs.snowTexture.offset.y -= dt * 0.045;
    if (refs.snowTexture.offset.y < -1) refs.snowTexture.offset.y += 1;
  }

  /* Golden inspection moment: warm lights + fog dim, background takes a dark
   * gold cast. All lerped per frame (no tweens -> objects.isBusy() untouched). */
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
      scene.fog.density = LIGHT_BASE.fog + goldenMix * 0.035;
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
   * public API
   * ------------------------------------------------------------------ */

  GW.world.scene = scene;
  GW.world.camera = camera;
  GW.world.renderer = null;
  GW.world.colliders = colliders;
  GW.world.bounds = bounds;
  GW.world.tableRect = tableRect;
  GW.world.tableTopY = TABLE_TOP_Y;
  GW.world.spawn = spawn;
  GW.world.stations = stations;
  GW.world.zones = zones;
  GW.world.pryZone = zones.pry;
  GW.world.pressZone = zones.press;
  GW.world.anchors = anchors;
  GW.world.refs = refs;
  GW.world.isInZone = isInZone;
  GW.world.getMeshStats = meshStats;
  GW.world.getInspectionVisual = getInspectionVisual;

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
    updateSnow(delta);
    updateInspection(delta, state);
    if (!REDUCED_MOTION && refs.lampGlowMaterial) {
      refs.lampGlowMaterial.opacity =
        (0.46 + Math.sin(elapsed * 1.9) * 0.035 + Math.sin(elapsed * 5.3) * 0.015) * (0.4 + 0.6 * inspectDim);
    }
    if (GW.world.objects && GW.world.objects.update) GW.world.objects.update(delta, state, events);
    if (GW.world.fx && GW.world.fx.update) GW.world.fx.update(delta, state);
    if (renderer) {
      renderer.render(scene, camera);
      lastDrawCalls = renderer.info && renderer.info.render ? renderer.info.render.calls : 0;
    }
  };

  GW.world.isBuilt = function isBuilt() {
    return built;
  };
})();
