/* OWNER: world-scene — v0.7.4 magic automation visuals + the fixed foil detector.
 *
 * Replaces objects.js (docs/16 §6.1/§7/§9.3): floating node-gated orbs, two
 * additive magic hands, light trails, gold dust, stage 1 box flight, stage 2
 * unwrap ring/trails and the stage 3 export stream — no mechanical models, no
 * external assets. The foil detector is a fixed tabletop prop (brass housing +
 * glass dome + Canvas dial + needle) at (2.65, 0.15) with exactly ONE extra
 * raycast target: an invisible proxy with userData.type="detector".
 *
 * Public API (docs/16 §9.3):
 *   init(scene) / reset(state) / update(dt,state,events) / getState() / isBusy()
 *   getInteractables() / getDetectorHint(state,player) / getDetectorState()
 *   setAutomation(state) / onNodeBought(state,id) / setActionTimeScale(mult)
 *   isInitialized() / isBuilt() / NODES
 */
(() => {
  const GW = window.GW;
  GW.world = GW.world || {};
  const MAT = GW.world.materials || null;
  const TUNING = GW.TUNING || {};
  const LAYOUT = TUNING.layout || {};
  const FROZEN = {
    tableTopY: 0.95,
    slots: [{ x: -2.65, z: 0.95 }, { x: -1.6, z: 0.95 }, { x: -0.55, z: 0.95 }, { x: 0.5, z: 0.95 }, { x: 1.55, z: 0.95 }],
    pileOffsetZ: -0.5,
    tray: { x: 3.35, z: 0.45 },
    detector: { x: 2.65, z: 0.15 },
    goldenSpot: { x: 2.0, z: 0.2 },
    pour: { x: 6.9, y: 0.98, z: 0.6 },
    hatch: { x: 7.49, y: 1.45, z: 0.6 },
    pile: { x: -5.5, z: -3.0 },
    tableCenter: { x: 0.4, z: 0.6 },
  };
  const NODES = { autoPry: "t2-auto-pry", autoUnwrap: "t2-auto-unwrap", autoExport: "t2-auto-export", detector: "t3-detector" };
  const ORB_CAP = 32;
  const MOTE_CAP = 48;
  const DUST_CAP = 96;
  const DUST_AMBIENT = 64;
  const BEAT_CAP = 26;
  const NEAR_METERS = 3.0;
  const ARROWS = ["\u2191", "\u2197", "\u2192", "\u2198", "\u2193", "\u2199", "\u2190", "\u2196"];
  const num = (value, fallback) => (Number.isFinite(Number(value)) ? Number(value) : fallback);
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const isObject = (value) => !!value && typeof value === "object" && !Array.isArray(value);

  const M = {
    built: false,
    scene: null,
    elapsed: 0,
    flags: { autoPry: false, autoUnwrap: false, autoExport: false, detector: false },
    nodesKey: "",
    actionTimeScale: 1,
    reduceMotion: typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    orbs: null,
    motes: null,
    dust: null,
    dustBase: null,
    dustPhase: null,
    ring: null,
    hands: [],
    beats: [],
    beatSerial: 0,
    ringUntil: 0,
    ringPosition: { x: 0, y: 0, z: 0 },
    detector: {
      group: null,
      proxy: null,
      glassMesh: null,
      needlePivot: null,
      dialQuat: null,
      installed: false,
      visible: false,
      needleAngle: 0,
      targetBearing: 0,
      hasTarget: false,
      sparkUntil: 0,
    },
    counts: { orbs: 0, motes: 0, handSprites: 0, dustVisible: false, ringVisible: false },
    lastState: null,
  };

  const dummy = new THREE.Object3D();
  const colorScratch = new THREE.Color();
  const quatScratch = new THREE.Quaternion();
  const zAxis = new THREE.Vector3(0, 0, 1);

  /* ---------------- layout reads (scene/tuning, frozen fallbacks) ------------- */
  function tableTop() {
    const world = GW.world || {};
    return typeof world.tableTopY === "number" ? world.tableTopY : num(LAYOUT.table && LAYOUT.table.topY, FROZEN.tableTopY);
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
  function stackPosition(slot) {
    const table = LAYOUT.table || {};
    const pos = slotPosition(slot);
    return { x: pos.x, y: pos.y, z: pos.z + num(table.pileOffset && table.pileOffset.z, FROZEN.pileOffsetZ) };
  }
  function trayPosition(data) {
    const tray = data && isObject(data.tray) ? data.tray : null;
    const home = (LAYOUT.table && LAYOUT.table.tray) || FROZEN.tray;
    return { x: num(tray && tray.x, num(home.x, FROZEN.tray.x)), z: num(tray && tray.z, num(home.z, FROZEN.tray.z)) };
  }
  function pourPosition() {
    const world = GW.world || {};
    if (typeof world.getConveyorPourPosition === "function") {
      try {
        const pos = world.getConveyorPourPosition();
        if (pos && Number.isFinite(Number(pos.x))) return { x: Number(pos.x), y: num(pos.y, FROZEN.pour.y), z: num(pos.z, FROZEN.pour.z) };
      } catch (error) { /* frozen fallback */ }
    }
    const pour = (LAYOUT.conveyor && LAYOUT.conveyor.pour) || {};
    return { x: num(pour.x, FROZEN.pour.x), y: num(LAYOUT.conveyor && LAYOUT.conveyor.belt && LAYOUT.conveyor.belt.topY, FROZEN.pour.y), z: num(pour.z, FROZEN.pour.z) };
  }
  function hatchPosition() {
    const hatch = ((GW.world || {}).hatch && isObject(GW.world.hatch) ? GW.world.hatch : null) || (LAYOUT.conveyor && LAYOUT.conveyor.hatch) || {};
    return { x: num(hatch.x, FROZEN.hatch.x) - 0.06, y: num(hatch.y, FROZEN.hatch.y), z: num(hatch.z, FROZEN.hatch.z) };
  }
  function pileAnchor() {
    const origin = (LAYOUT.pile && LAYOUT.pile.origin) || FROZEN.pile;
    return { x: num(origin.x, FROZEN.pile.x), y: 0, z: num(origin.z, FROZEN.pile.z) };
  }
  function detectorSpot() {
    const world = GW.world || {};
    const spot = world.detectorSpot || LAYOUT.detector || FROZEN.detector;
    return { x: num(spot.x, FROZEN.detector.x), z: num(spot.z, FROZEN.detector.z) };
  }
  function goldenSpot() {
    const world = GW.world || {};
    const spot = world.goldenSpot || LAYOUT.goldenSpot || FROZEN.goldenSpot;
    return { x: num(spot.x, FROZEN.goldenSpot.x), z: num(spot.z, FROZEN.goldenSpot.z) };
  }
  function tableCenter() {
    const center = (LAYOUT.table && LAYOUT.table.center) || FROZEN.tableCenter;
    return { x: num(center.x, FROZEN.tableCenter.x), z: num(center.z, FROZEN.tableCenter.z) };
  }

  /* ------------------------------- state helpers ------------------------------ */
  const dataOf = (state) => (state && isObject(state.data) ? state.data : null);
  function nodeList(state) {
    const data = dataOf(state);
    if (data && Array.isArray(data.nodes)) return data.nodes;
    return state && Array.isArray(state.nodes) ? state.nodes : [];
  }
  function detectorOwned(state) {
    const data = dataOf(state);
    if (data && data.detectorOwned === true) return true;
    return nodeList(state).indexOf(NODES.detector) >= 0;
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
  const anyMagic = () => anyAuto() || M.flags.detector;
  const coreGolden = () => (GW.core && GW.core.golden && typeof GW.core.golden === "object" ? GW.core.golden : null);

  function playerPose(player) {
    let source = isObject(player) ? player : null;
    if (!source) {
      const camera = GW.world && GW.world.camera;
      source = camera && isObject(camera) ? camera : null;
    }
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

  /* Hidden-container target for the detector needle. core.golden owns the
   * marker model; detectorTarget() takes the raw data object (hint/positionOf
   * accept state-or-data), so magic passes the raw data. */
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
      } catch (error) { /* try the next resolver */ }
    }
    return null;
  }
  function shortcutPos(source) {
    if (!isObject(source)) return null;
    if (source.kind === "tray") return { x: trayPosition(dataOf(M.lastState)).x, y: tableTop() + 0.15, z: trayPosition(dataOf(M.lastState)).z };
    if (source.kind === "stack" && Number.isInteger(source.stackId)) {
      const rig = GW.world.rig;
      if (rig && typeof rig.getStackState === "function" && source.stackId >= 0) {
        try {
          const stack = rig.getStackState(source.stackId);
          if (stack && Number.isFinite(Number(stack.x))) return { x: Number(stack.x), y: tableTop() + 0.12, z: Number(stack.z) };
        } catch (error) { /* fall through to the table slot */ }
      }
      return stackPosition(source.slot);
    }
    return null;
  }

  /* --------------------------------- build ------------------------------------ */
  function makeInstanced(geometry, capacity, name) {
    const material = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    });
    const mesh = new THREE.InstancedMesh(geometry, material, capacity);
    mesh.name = name;
    mesh.count = 0;
    mesh.visible = false;
    mesh.frustumCulled = false;
    mesh.raycast = () => {};
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < capacity; i += 1) {
      colorScratch.set(0xffffff);
      mesh.setColorAt(i, colorScratch);
      dummy.position.set(0, -80, 0);
      dummy.scale.setScalar(0.001);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    M.scene.add(mesh);
    return mesh;
  }
  function drawMagicHand(ctx, w, h) {
    ctx.clearRect(0, 0, w, h);
    const cx = w * 0.5;
    const cy = h * 0.58;
    const halo = ctx.createRadialGradient(cx, cy, 3, cx, cy, w * 0.5);
    halo.addColorStop(0, "rgba(190,232,255,0.55)");
    halo.addColorStop(0.45, "rgba(140,206,255,0.22)");
    halo.addColorStop(1, "rgba(90,160,255,0)");
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, w, h);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineWidth = Math.max(3, w * 0.045);
    ctx.strokeStyle = "rgba(220,245,255,0.95)";
    ctx.beginPath();
    ctx.ellipse(cx, cy + h * 0.06, w * 0.17, h * 0.13, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "rgba(170,220,255,0.16)";
    ctx.fill();
    for (let i = 0; i < 4; i += 1) {
      const angle = -Math.PI / 2 + (i - 1.5) * 0.24;
      const length = h * (0.24 + (i === 1 || i === 2 ? 0.05 : 0));
      const sx = cx + Math.cos(angle) * w * 0.09;
      const sy = cy - h * 0.02 + Math.sin(angle) * h * 0.06;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx + Math.cos(angle) * length, sy + Math.sin(angle) * length);
      ctx.strokeStyle = "rgba(210,242,255,0.88)";
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(cx - w * 0.1, cy + h * 0.04);
    ctx.lineTo(cx - w * 0.22, cy + h * 0.16);
    ctx.strokeStyle = "rgba(190,226,255,0.8)";
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx, cy + h * 0.17);
    ctx.lineTo(cx, cy + h * 0.4);
    ctx.strokeStyle = "rgba(160,210,255,0.4)";
    ctx.lineWidth = Math.max(2, w * 0.02);
    ctx.stroke();
  }
  function buildHands() {
    let texture = null;
    if (MAT && typeof MAT.canvasTexture === "function") {
      try {
        texture = MAT.canvasTexture(128, 128, drawMagicHand, { seed: 7071 });
        if (texture && !texture.name) texture.name = "magicHand";
      } catch (error) { texture = null; }
    }
    if (!texture && MAT && typeof MAT.texture === "function") texture = MAT.texture("glow");
    for (let i = 0; i < 2; i += 1) {
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
        map: texture || undefined,
        color: 0xd8f0ff,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        opacity: 0.9,
        fog: false,
        toneMapped: false,
      }));
      sprite.name = "magicHand" + i;
      sprite.scale.set(0.28, 0.28, 1);
      sprite.visible = false;
      sprite.raycast = () => {};
      sprite.renderOrder = 6;
      M.scene.add(sprite);
      M.hands.push(sprite);
    }
  }
  function buildDust() {
    const positions = new Float32Array(DUST_CAP * 3);
    const base = new Float32Array(DUST_CAP * 3);
    const phase = new Float32Array(DUST_CAP);
    const pile = pileAnchor();
    const center = tableCenter();
    for (let i = 0; i < DUST_CAP; i += 1) {
      const golden = i >= DUST_AMBIENT;
      const px = golden ? center.x + 0.2 : pile.x + 2.0 + Math.random() * 6.4;
      const py = golden ? tableTop() + 0.15 : 1.05 + Math.random() * 0.95;
      const pz = golden ? center.z : center.z - 0.5 + Math.random() * 1.2;
      positions[i * 3] = base[i * 3] = px;
      positions[i * 3 + 1] = base[i * 3 + 1] = py;
      positions[i * 3 + 2] = base[i * 3 + 2] = pz;
      phase[i] = Math.random() * Math.PI * 2;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    let material = null;
    try { material = MAT && typeof MAT.clone === "function" ? MAT.clone("dust") : null; } catch (error) { material = null; }
    if (!material) material = new THREE.PointsMaterial({ size: 0.026, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.4, sizeAttenuation: true });
    material.color = new THREE.Color(0xffd487);
    material.size = 0.03;
    material.opacity = 0.42;
    material.blending = THREE.AdditiveBlending;
    material.depthWrite = false;
    const points = new THREE.Points(geometry, material);
    points.name = "magicGoldDust";
    points.frustumCulled = false;
    points.visible = false;
    points.raycast = () => {};
    points.renderOrder = 5;
    M.scene.add(points);
    M.dust = points;
    M.dustBase = base;
    M.dustPhase = phase;
  }
  function buildRing() {
    const geometry = MAT && typeof MAT.torus === "function" ? MAT.torus(0.5, 0.035) : new THREE.TorusGeometry(0.5, 0.035, 8, 20);
    const ring = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
      color: 0xffd06a,
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    }));
    ring.name = "magicUnwrapRing";
    ring.rotation.x = Math.PI / 2;
    ring.scale.setScalar(0.32);
    ring.visible = false;
    ring.raycast = () => {};
    ring.renderOrder = 5;
    M.scene.add(ring);
    M.ring = ring;
  }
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
    const steelDark = MAT && typeof MAT.get === "function" ? MAT.get("steelDark") : new THREE.MeshLambertMaterial({ color: 0x545b60 });
    const brass = MAT && typeof MAT.get === "function" ? MAT.get("brass") : new THREE.MeshLambertMaterial({ color: 0xb98a48 });
    const dialMaterial = MAT && typeof MAT.get === "function" ? MAT.get("detectorDial") : new THREE.MeshBasicMaterial({ color: 0xe8dcbc });
    const glassMaterial = MAT && typeof MAT.get === "function" ? MAT.get("detectorGlass") : new THREE.MeshBasicMaterial({ color: 0xcfe4ff, transparent: true, opacity: 0.16, depthWrite: false });
    const addMesh = (geometry, material, position, name) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(position[0], position[1], position[2]);
      mesh.name = name;
      mesh.userData.type = "detector";
      mesh.raycast = () => {};
      group.add(mesh);
      return mesh;
    };
    addMesh(MAT.box(0.3, 0.03, 0.24), steelDark, [0, 0.015, 0], "detectorBase");
    addMesh(MAT.box(0.26, 0.1, 0.2), brass, [0, 0.085, 0], "detectorHousing");
    addMesh(MAT.box(0.27, 0.014, 0.21), steelDark, [0, 0.14, 0], "detectorLid");
    addMesh(MAT.cylinder(0.018, 0.022, 0.05, 8), brass, [0.15, 0.075, 0.02], "detectorKnob");
    addMesh(MAT.box(0.06, 0.016, 0.02), steelDark, [-0.1, 0.148, -0.06], "detectorSetting");
    const tilt = -Math.PI / 2 - 0.35;
    const dialQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(tilt, 0, 0, "XYZ"));
    const dialPos = new THREE.Vector3(0, 0.158, -0.022);
    const normal = new THREE.Vector3(0, Math.cos(0.35), -Math.sin(0.35));
    const dialMesh = new THREE.Mesh(MAT.plane(1, 1), dialMaterial);
    dialMesh.name = "detectorDialMesh";
    dialMesh.userData.type = "detector";
    dialMesh.position.copy(dialPos);
    dialMesh.quaternion.copy(dialQuat);
    dialMesh.scale.set(0.19, 0.16, 1);
    dialMesh.raycast = () => {};
    group.add(dialMesh);
    const glassMesh = new THREE.Mesh(MAT.plane(1, 1), glassMaterial);
    glassMesh.name = "detectorGlassDome";
    glassMesh.userData.type = "detector";
    glassMesh.position.copy(dialPos).addScaledVector(normal, 0.012);
    glassMesh.quaternion.copy(dialQuat);
    glassMesh.scale.set(0.21, 0.18, 1);
    glassMesh.renderOrder = 3;
    glassMesh.raycast = () => {};
    group.add(glassMesh);
    const bezel = new THREE.Mesh(MAT && typeof MAT.torus === "function" ? MAT.torus(0.5, 0.04) : new THREE.TorusGeometry(0.5, 0.04, 8, 20), brass);
    bezel.name = "detectorBezel";
    bezel.userData.type = "detector";
    bezel.position.copy(dialPos).addScaledVector(normal, 0.004);
    bezel.quaternion.copy(dialQuat);
    bezel.scale.set(0.42, 0.36, 1);
    bezel.raycast = () => {};
    group.add(bezel);
    const pivot = new THREE.Group();
    pivot.name = "detectorNeedlePivot";
    pivot.userData.type = "detector";
    pivot.position.copy(dialPos).addScaledVector(normal, 0.008);
    pivot.quaternion.copy(dialQuat);
    const needle = new THREE.Mesh(MAT.box(0.006, 0.09, 0.004), new THREE.MeshBasicMaterial({ color: 0xff5a3c, toneMapped: false }));
    needle.name = "detectorNeedle";
    needle.userData.type = "detector";
    needle.position.set(0, 0.045, 0.002);
    needle.raycast = () => {};
    pivot.add(needle);
    const needleCap = new THREE.Mesh(MAT.cylinder(0.014, 0.014, 0.008, 8), brass);
    needleCap.name = "detectorNeedleCap";
    needleCap.userData.type = "detector";
    needleCap.rotation.x = Math.PI / 2;
    needleCap.position.set(0, 0, 0.004);
    needleCap.raycast = () => {};
    pivot.add(needleCap);
    group.add(pivot);
    M.scene.add(group);
    M.detector.group = group;
    M.detector.glassMesh = glassMesh;
    M.detector.needlePivot = pivot;
    M.detector.dialQuat = dialQuat;
    const proxyMaterial = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
    proxyMaterial.visible = false;
    const proxy = new THREE.Mesh(MAT.box(0.34, 0.24, 0.3), proxyMaterial);
    proxy.name = "detectorTarget";
    proxy.position.set(spot.x, top + 0.13, spot.z);
    proxy.userData.type = "detector";
    proxy.userData.id = "detector";
    proxy.userData.kind = "detector";
    proxy.userData.draggable = false;
    proxy.visible = false;
    M.scene.add(proxy);
    M.detector.proxy = proxy;
  }
  function build() {
    if (M.built || !M.scene) return false;
    M.built = true;
    const sphere = (radius, segments) => (MAT && typeof MAT.sphere === "function" ? MAT.sphere(radius, segments) : new THREE.SphereGeometry(radius, segments, Math.max(6, segments - 2)));
    M.orbs = makeInstanced(sphere(0.5, 10), ORB_CAP, "magicOrbs");
    M.motes = makeInstanced(sphere(0.5, 8), MOTE_CAP, "magicTrails");
    buildDust();
    buildRing();
    buildHands();
    buildDetector();
    return true;
  }

  /* ------------------------ events -> scripted beats -------------------------- */
  function cratePosition(crate) {
    const rig = GW.world.rig;
    if (Number.isInteger(crate) && rig && typeof rig.getCrateCell === "function") {
      try {
        const cell = rig.getCrateCell(crate);
        if (cell && Number.isFinite(Number(cell.x))) return { x: Number(cell.x), y: num(cell.y, 0.8) + 0.2, z: Number(cell.z) };
      } catch (error) { /* pile anchor fallback */ }
    }
    const anchor = pileAnchor();
    const index = Number.isInteger(crate) ? crate : 0;
    return { x: anchor.x + 0.7 + (index % 6) * 0.18, y: 1.0 + (index % 4) * 0.2, z: anchor.z + ((index * 0.37) % 6.4) };
  }
  function outputPosition(output, slot) {
    const source = isObject(output) ? output : {};
    if (source.kind === "tray") {
      const tray = trayPosition(dataOf(M.lastState));
      return { x: tray.x, y: tableTop() + 0.16, z: tray.z };
    }
    return stackPosition(Number.isInteger(source.slot) ? source.slot : Number.isInteger(slot) ? slot : 0);
  }
  function spawnBeat(kind, spec) {
    if (!M.built) return;
    M.beats.push(Object.assign({ kind, t: 0, dur: 0.8, serial: M.beatSerial += 1 }, spec || {}));
    if (M.beats.length > BEAT_CAP) M.beats.shift();
  }
  function spawnSparkle(position, duration, color) {
    spawnBeat("sparkle", { dur: duration === undefined ? 0.6 : duration, pos: { x: position.x, y: position.y, z: position.z }, color: color === undefined ? 0xbfe2ff : color });
  }
  function handleEvent(event) {
    if (!event || typeof event.type !== "string") return;
    switch (event.type) {
      case "autoPryDone":
        spawnSparkle(cratePosition(event.crate), 0.55, 0xa8dcff);
        break;
      case "autoBoxPlaced":
        spawnBeat("boxFlight", { dur: 0.95, from: cratePosition(event.crate), to: slotPosition(event.slot), slot: event.slot });
        break;
      case "autoUnwrapPiece": {
        const from = slotPosition(event.slot);
        spawnBeat("unwrapTrail", { dur: 0.42, from: { x: from.x, y: from.y + 0.22, z: from.z }, to: outputPosition(event.output, event.slot) });
        M.ringPosition = { x: from.x, y: from.y + 0.16, z: from.z };
        M.ringUntil = M.elapsed + 1.1;
        break;
      }
      case "autoExportPiece":
        spawnBeat("exportTrail", { dur: 0.7, from: shortcutPos(event.source) || stackPosition(0), to: pourPosition(), hatch: hatchPosition() });
        break;
      case "detectorInstalled":
        spawnSparkle({ x: detectorSpot().x, y: tableTop() + 0.2, z: detectorSpot().z }, 0.9, 0xffd76a);
        break;
      case "goldenReveal":
        spawnBeat("goldBurst", { dur: 1.4, pos: { x: num(event.x, goldenSpot().x), y: num(event.y, tableTop() + 0.08), z: num(event.z, goldenSpot().z) } });
        break;
      case "automationStarted":
        spawnSparkle({ x: tableCenter().x, y: tableTop() + 0.3, z: tableCenter().z }, 0.6, 0x9fdcff);
        break;
      case "autoPaused":
        spawnSparkle({ x: tableCenter().x, y: tableTop() + 0.35, z: tableCenter().z }, 0.4, 0x6f8fb0);
        break;
      default:
        break;
    }
  }

  /* -------------------------------- per-frame --------------------------------- */
  function updateBeats(dt) {
    for (let i = M.beats.length - 1; i >= 0; i -= 1) {
      const beat = M.beats[i];
      beat.t += dt;
      if (beat.t >= beat.dur) M.beats.splice(i, 1);
    }
  }
  function handHome(index) {
    const center = tableCenter();
    if (index === 0) {
      const pile = pileAnchor();
      return { x: pile.x + 2.9, y: 1.5, z: pile.z + 3.1 };
    }
    return { x: center.x - 0.9, y: 1.62, z: center.z + 0.1 };
  }
  function composeHands() {
    let visible = 0;
    for (let i = 0; i < M.hands.length; i += 1) {
      const sprite = M.hands[i];
      const enabled = i === 0 ? M.flags.autoPry : M.flags.autoUnwrap;
      let target = null;
      let scale = 0.26;
      let opacity = 0.55;
      if (enabled) {
        const home = handHome(i);
        target = { x: home.x, y: home.y + Math.sin(M.elapsed * 1.7 + i * 2.1) * 0.05, z: home.z };
        opacity = 0.5 + Math.sin(M.elapsed * 2.4 + i) * 0.08;
      }
      for (const beat of M.beats) {
        const progress = clamp(beat.t / beat.dur, 0, 1);
        if (beat.kind === "boxFlight" && i === 0) {
          target = lerpPoint(beat.from, beat.to, progress, Math.sin(progress * Math.PI) * 0.5);
          scale = 0.3 + Math.sin(progress * Math.PI) * 0.08;
          opacity = 0.85;
        } else if (beat.kind === "unwrapTrail" && i === 1) {
          target = { x: beat.from.x, y: beat.from.y + 0.18 + Math.sin(progress * Math.PI) * 0.08, z: beat.from.z };
          scale = 0.28;
          opacity = 0.8;
        }
      }
      if (!target) {
        sprite.visible = false;
        continue;
      }
      sprite.position.set(target.x, target.y, target.z);
      sprite.scale.set(scale, scale, 1);
      sprite.material.opacity = opacity;
      sprite.material.rotation = Math.sin(M.elapsed * 0.9 + i) * 0.12;
      sprite.visible = true;
      visible += 1;
    }
    M.counts.handSprites = visible;
  }
  function lerpPoint(from, to, progress, arc) {
    const lift = arc === undefined ? 0 : arc;
    return {
      x: from.x + (to.x - from.x) * progress,
      y: from.y + (to.y - from.y) * progress + lift,
      z: from.z + (to.z - from.z) * progress,
    };
  }
  function pushTrail(motes, from, to, progress, count, color, arc, start) {
    const first = start === undefined ? 0.045 : start;
    for (let i = 1; i <= count; i += 1) {
      const p = clamp(progress - i * first, 0, 1);
      const point = lerpPoint(from, to, p, Math.sin(p * Math.PI) * (arc === undefined ? 0 : arc));
      motes.push({ x: point.x, y: point.y, z: point.z, s: Math.max(0.012, 0.045 - i * 0.006), color });
    }
  }
  function exportPoint(beat, progress) {
    if (progress < 0.62) return lerpPoint(beat.from, beat.to, progress / 0.62, Math.sin((progress / 0.62) * Math.PI) * 0.35);
    const p = (progress - 0.62) / 0.38;
    return { x: beat.to.x + (beat.hatch.x - beat.to.x) * p, y: beat.to.y + (beat.hatch.y - beat.to.y) * p, z: beat.to.z + (beat.hatch.z - beat.to.z) * p };
  }
  function composeOrbs() {
    const orbs = [];
    const motes = [];
    const t = M.elapsed;
    if (M.flags.autoPry) {
      const pile = pileAnchor();
      for (let i = 0; i < 5; i += 1) {
        const phase = i * 1.9;
        orbs.push({ x: pile.x + 2.2 + Math.cos(t * 0.33 + phase) * 1.1, y: 1.25 + Math.sin(t * 0.6 + phase) * 0.22, z: pile.z + 2.6 + Math.sin(t * 0.26 + phase) * 1.7, s: 0.055, color: 0xa9d8ff });
      }
    }
    if (M.flags.autoUnwrap) {
      const center = tableCenter();
      for (let i = 0; i < 5; i += 1) {
        const phase = i * 2.3;
        orbs.push({ x: center.x - 1.4 + Math.cos(t * 0.4 + phase) * 1.5, y: 1.42 + Math.sin(t * 0.75 + phase) * 0.2, z: center.z + Math.sin(t * 0.32 + phase) * 0.35, s: 0.05, color: 0xb9e6ff });
      }
    }
    if (M.flags.autoExport) {
      const pour = pourPosition();
      for (let i = 0; i < 5; i += 1) {
        const phase = i * 1.6;
        const drift = ((t * 0.18 + i * 0.2) % 1 + 1) % 1;
        orbs.push({ x: 3.0 + drift * (pour.x - 2.4), y: 1.3 + Math.sin(t * 0.8 + phase) * 0.18, z: pour.z + Math.sin(t * 0.45 + phase) * 0.24, s: 0.05, color: 0xffe3a0 });
      }
    }
    if (M.flags.detector) {
      const spot = detectorSpot();
      for (let i = 0; i < 2; i += 1) {
        const phase = i * Math.PI;
        orbs.push({ x: spot.x + Math.cos(t * 0.8 + phase) * 0.18, y: tableTop() + 0.24 + Math.sin(t * 1.1 + phase) * 0.03, z: spot.z + Math.sin(t * 0.8 + phase) * 0.14, s: 0.035, color: 0xffd76a });
      }
    }
    for (const beat of M.beats) {
      const progress = clamp(beat.t / beat.dur, 0, 1);
      const fade = Math.sin(progress * Math.PI);
      if (beat.kind === "boxFlight") {
        const point = lerpPoint(beat.from, beat.to, progress, Math.sin(progress * Math.PI) * 0.5);
        orbs.push({ x: point.x, y: point.y, z: point.z, s: 0.09 + fade * 0.03, color: 0xd9f4ff });
        pushTrail(motes, beat.from, beat.to, progress, 4, 0x9fd8ff, 0.5);
      } else if (beat.kind === "unwrapTrail") {
        const point = lerpPoint(beat.from, beat.to, progress, Math.sin(progress * Math.PI) * 0.18);
        orbs.push({ x: point.x, y: point.y, z: point.z, s: 0.07, color: 0xffe0a0 });
        pushTrail(motes, beat.from, beat.to, progress, 5, 0xffcf7a, 0.18, 0.04);
      } else if (beat.kind === "exportTrail") {
        const point = exportPoint(beat, progress);
        orbs.push({ x: point.x, y: point.y, z: point.z, s: 0.065, color: 0xffe9b0 });
        for (let i = 1; i <= 5; i += 1) {
          const tail = exportPoint(beat, clamp(progress - i * 0.055, 0, 1));
          motes.push({ x: tail.x, y: tail.y, z: tail.z, s: Math.max(0.012, 0.032 - i * 0.004), color: 0xffd76a });
        }
      } else if (beat.kind === "sparkle") {
        for (let i = 0; i < 6; i += 1) {
          const angle = (i / 6) * Math.PI * 2 + beat.serial * 0.7;
          const radius = progress * (0.18 + (i % 3) * 0.1);
          orbs.push({ x: beat.pos.x + Math.cos(angle) * radius, y: beat.pos.y + progress * (0.12 + (i % 2) * 0.1), z: beat.pos.z + Math.sin(angle) * radius, s: 0.035 * (1 - progress * 0.7), color: beat.color });
        }
      } else if (beat.kind === "goldBurst") {
        for (let i = 0; i < 8; i += 1) {
          const angle = (i / 8) * Math.PI * 2 + 0.4;
          const radius = 0.08 + progress * (0.22 + (i % 4) * 0.05);
          orbs.push({ x: beat.pos.x + Math.cos(angle) * radius, y: beat.pos.y + 0.03 + progress * (0.1 + (i % 3) * 0.06), z: beat.pos.z + Math.sin(angle) * radius, s: 0.045 * (1 - progress * 0.55), color: 0xffd76a });
        }
      }
    }
    return { orbs, motes };
  }
  function writeInstanced(mesh, entries) {
    if (!mesh) return 0;
    const count = Math.min(entries.length, mesh.instanceMatrix.count);
    for (let i = 0; i < count; i += 1) {
      const entry = entries[i];
      dummy.position.set(entry.x, entry.y, entry.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(entry.s === undefined ? 0.05 : entry.s);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      colorScratch.set(entry.color === undefined ? 0xffffff : entry.color);
      mesh.setColorAt(i, colorScratch);
    }
    mesh.count = count;
    mesh.visible = count > 0;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    return count;
  }
  function updateRing() {
    const ring = M.ring;
    if (!ring) return;
    const active = M.flags.autoUnwrap && M.elapsed < M.ringUntil;
    ring.visible = active;
    M.counts.ringVisible = active;
    if (!active) return;
    const progress = clamp(1 - (M.ringUntil - M.elapsed) / 1.1, 0, 1);
    const scale = 0.22 + Math.sin(M.elapsed * 5.2) * 0.02 + progress * 0.02;
    ring.position.set(M.ringPosition.x, M.ringPosition.y, M.ringPosition.z);
    ring.scale.set(scale, scale, 1);
    ring.rotation.z += 0.02;
    ring.material.opacity = 0.35 + Math.sin(M.elapsed * 6.1) * 0.12;
  }
  function updateDust(state) {
    const dust = M.dust;
    if (!dust) return;
    const visible = anyMagic();
    dust.visible = visible;
    M.counts.dustVisible = visible;
    if (!visible) return;
    const positions = dust.geometry.attributes.position.array;
    const base = M.dustBase;
    const phase = M.dustPhase;
    const t = M.elapsed;
    const data = dataOf(state);
    const revealed = !!(data && isObject(data.golden) && data.golden.state === "revealed");
    const target = revealed ? goldenTarget(state) : null;
    for (let i = 0; i < DUST_CAP; i += 1) {
      const ix = i * 3;
      if (i < DUST_AMBIENT) {
        const rise = ((t * 0.05 + phase[i] * 0.1) % 1 + 1) % 1;
        positions[ix] = base[ix] + Math.sin(t * 0.3 + phase[i]) * 0.22;
        positions[ix + 1] = 0.95 + rise * 1.15;
        positions[ix + 2] = base[ix + 2] + Math.cos(t * 0.24 + phase[i]) * 0.16;
      } else if (target) {
        const index = i - DUST_AMBIENT;
        const rise = ((t * 0.16 + index * 0.37) % 1 + 1) % 1;
        const angle = t * 0.9 + index * 0.8;
        positions[ix] = target.x + Math.cos(angle) * 0.09 * (1 - rise * 0.4);
        positions[ix + 1] = target.y + 0.02 + rise * 0.42;
        positions[ix + 2] = target.z + Math.sin(angle) * 0.09 * (1 - rise * 0.4);
      } else {
        positions[ix + 1] = -80;
      }
    }
    dust.geometry.attributes.position.needsUpdate = true;
  }
  function updateDetector(dt, state) {
    const detector = M.detector;
    if (!detector.group) return;
    const installed = M.flags.detector;
    detector.installed = installed;
    detector.visible = installed;
    detector.group.visible = installed;
    if (detector.proxy) {
      detector.proxy.visible = installed;
      detector.proxy.userData.draggable = false;
    }
    if (!installed) {
      detector.needleAngle = 0;
      detector.hasTarget = false;
      return;
    }
    const target = goldenTarget(state);
    detector.hasTarget = !!target;
    let targetBearing = 0;
    if (target) {
      const spot = detectorSpot();
      targetBearing = Math.atan2(target.x - spot.x, -(target.z - spot.z));
    } else {
      targetBearing = Math.sin(M.elapsed * 0.7) * 1.1;
    }
    let delta = targetBearing - detector.needleAngle;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;
    detector.needleAngle += delta * Math.min(1, dt * 7);
    detector.targetBearing = targetBearing;
    if (detector.needlePivot && detector.dialQuat) {
      quatScratch.setFromAxisAngle(zAxis, -detector.needleAngle);
      detector.needlePivot.quaternion.copy(detector.dialQuat).multiply(quatScratch);
    }
    if (detector.glassMesh && detector.glassMesh.material) {
      detector.glassMesh.material.opacity = 0.14 + Math.max(0, Math.sin(M.elapsed * 4.2)) * 0.06 + (M.elapsed < detector.sparkUntil ? 0.08 : 0);
    }
  }
  function updateFrame(state) {
    composeHands();
    const composed = composeOrbs();
    M.counts.orbs = writeInstanced(M.orbs, composed.orbs);
    M.counts.motes = writeInstanced(M.motes, composed.motes);
    updateRing();
    updateDust(state);
  }

  /* --------------------------------- public API -------------------------------- */
  function init(scene) {
    const nextScene = scene || (GW.world && GW.world.scene) || null;
    if (!nextScene) return false;
    if (M.built) {
      M.scene = nextScene;
      return true;
    }
    M.scene = nextScene;
    return build();
  }
  function reset(state) {
    M.elapsed = 0;
    M.beats.length = 0;
    M.ringUntil = 0;
    M.lastState = state || null;
    syncFlags(state);
    M.detector.needleAngle = 0;
    M.detector.hasTarget = false;
    M.detector.sparkUntil = 0;
    if (M.detector.group) M.detector.group.visible = !!M.flags.detector;
    if (M.detector.proxy) M.detector.proxy.visible = !!M.flags.detector;
    if (M.orbs) {
      M.orbs.count = 0;
      M.orbs.visible = false;
    }
    if (M.motes) {
      M.motes.count = 0;
      M.motes.visible = false;
    }
    if (M.dust) M.dust.visible = false;
    if (M.ring) M.ring.visible = false;
    for (const sprite of M.hands) if (sprite) sprite.visible = false;
    M.counts = { orbs: 0, motes: 0, handSprites: 0, dustVisible: false, ringVisible: false };
    return true;
  }
  function update(dt, state, events) {
    if (!M.built) {
      if (state && GW.world && GW.world.scene) init(GW.world.scene);
      if (!M.built) return;
    }
    M.lastState = state || null;
    const animationDt = Math.max(0, Math.min(Number(dt) || 0, 0.1)) / clamp(M.actionTimeScale || 1, 0.2, 5);
    M.elapsed += animationDt;
    syncFlags(state);
    if (Array.isArray(events)) for (const event of events) if (event) handleEvent(event);
    updateBeats(animationDt);
    updateDetector(animationDt, state);
    updateFrame(state);
  }
  function getInteractables() {
    const proxy = M.detector.proxy;
    return proxy && M.flags.detector ? [proxy] : [];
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
    /* No live container target yet: point at the frozen golden safe spot so the
     * HUD line is useful and never claims a bearing the detector cannot know. */
    const spot = goldenSpot();
    const target = { x: spot.x, y: tableTop() + 0.05, z: spot.z };
    const dx = target.x - eye.x;
    const dz = target.z - eye.z;
    const distance = Math.hypot(dx, dz);
    const bearing = bearingTo(eye, target);
    const arrow = arrowForBearing(bearing);
    return {
      available: true,
      known: false,
      fallback: true,
      arrow: arrow.arrow,
      arrowIndex: arrow.arrowIndex,
      bearing,
      distance,
      range: distance <= NEAR_METERS ? "NEAR" : "FAR",
      near: distance <= NEAR_METERS,
      mode: hint && hint.mode ? hint.mode : data && data.golden ? data.golden.mode || null : null,
      state: hint && hint.state ? hint.state : data && data.golden ? data.golden.state || "hidden" : "none",
      x: target.x,
      z: target.z,
    };
  }
  function getDetectorState() {
    const detector = M.detector;
    const spot = detectorSpot();
    const installed = !!M.flags.detector;
    return {
      installed,
      owned: installed,
      visible: !!(detector.group && detector.group.visible),
      draggable: false,
      position: { x: spot.x, y: tableTop(), z: spot.z },
      proxyType: "detector",
      proxy: !!detector.proxy,
      dial: "canvas",
      dialCanvas: true,
      glass: !!detector.glassMesh,
      needle: !!detector.needlePivot,
      needleAngle: Math.round(detector.needleAngle * 1000) / 1000,
      bearing: Math.round(detector.targetBearing * 1000) / 1000,
      hasGoldenTarget: !!detector.hasTarget,
      baseY: tableTop(),
      spark: M.elapsed < detector.sparkUntil,
    };
  }
  function isBusy() {
    return M.beats.length > 0 || (M.flags.autoUnwrap && M.elapsed < M.ringUntil);
  }
  function triangleCount(mesh) {
    const geometry = mesh && mesh.geometry;
    if (!geometry) return 0;
    if (geometry.index) return Math.floor(geometry.index.count / 3);
    const position = geometry.attributes && geometry.attributes.position;
    return position ? Math.floor(position.count / 3) : 0;
  }
  function getState() {
    let detectorDraws = 0;
    if (M.detector.group && M.detector.group.visible) M.detector.group.traverse((object) => { if (object.isMesh) detectorDraws += 1; });
    const orbsVisible = !!(M.orbs && M.orbs.visible);
    const motesVisible = !!(M.motes && M.motes.visible);
    const beats = M.beats.map((beat) => ({ kind: beat.kind, progress: Math.round(clamp(beat.t / beat.dur, 0, 1) * 1000) / 1000 }));
    return {
      built: M.built,
      installed: { autoPry: !!M.flags.autoPry, autoUnwrap: !!M.flags.autoUnwrap, autoExport: !!M.flags.autoExport, detector: !!M.flags.detector },
      nodes: M.nodesKey ? M.nodesKey.split(",") : [],
      auto: anyAuto(),
      actionTimeScale: M.actionTimeScale,
      orbs: { visible: orbsVisible, count: M.counts.orbs, cap: ORB_CAP, drawCalls: orbsVisible ? 1 : 0, triangles: orbsVisible ? triangleCount(M.orbs) * M.counts.orbs : 0 },
      motes: { visible: motesVisible, count: M.counts.motes, cap: MOTE_CAP, drawCalls: motesVisible ? 1 : 0, triangles: motesVisible ? triangleCount(M.motes) * M.counts.motes : 0 },
      hands: { visible: M.counts.handSprites, count: M.hands.length, drawCalls: M.counts.handSprites },
      dust: { visible: M.counts.dustVisible, count: DUST_CAP, cap: DUST_CAP, drawCalls: M.counts.dustVisible ? 1 : 0 },
      ring: { visible: M.counts.ringVisible, drawCalls: M.counts.ringVisible ? 1 : 0 },
      beats,
      beatCount: beats.length,
      busy: isBusy(),
      detector: getDetectorState(),
      detectorDrawCalls: detectorDraws,
      drawCalls: (orbsVisible ? 1 : 0) + (motesVisible ? 1 : 0) + M.counts.handSprites + (M.counts.dustVisible ? 1 : 0) + (M.counts.ringVisible ? 1 : 0) + detectorDraws,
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
      spawnSparkle({ x: detectorSpot().x, y: tableTop() + 0.25, z: detectorSpot().z }, 1.0, 0xffd76a);
    } else if (id === NODES.autoPry || id === NODES.autoUnwrap || id === NODES.autoExport) {
      spawnSparkle({ x: tableCenter().x, y: tableTop() + 0.35, z: tableCenter().z }, 0.8, 0xa9dcff);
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
    init,
    reset,
    update,
    getState,
    isBusy,
    isInitialized,
    isBuilt,
    getInteractables,
    getDetectorHint,
    getDetectorState,
    setAutomation,
    onNodeBought,
    setActionTimeScale,
    NODES,
  };
})();
