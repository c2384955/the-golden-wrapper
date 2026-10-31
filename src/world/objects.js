/* OWNER: world-dev — crate rig, hinged lid, tray, chocolate bars, tear pad,
 * recycling press and the six-action visual animations.
 *
 * The world only animates; it never writes game rules. interaction.js owns the
 * action state machine and calls core/economy for the actual foil mutation.
 *
 * Public API (frozen with interaction-dev for M1):
 *   objects.init(state) / reset(state)          -> build rig / rebuild canonical layout
 *   objects.update(dt, state, events)           -> advanced by GW.world.update
 *   objects.resetRig()                          -> snap everything to the initial layout
 *   objects.getInteractables()                  -> [Object3D] with userData {type,id,index?}
 *       types: 'crate' (draggable), 'lid', 'tray' (draggable), 'bar'|'chocolate' (index 0..2),
 *              'press', 'golden'. Rebuilt each call; safe to call every raycast frame.
 *   objects.getCrate() / getTray() / getBars() / getPress() / getPallet() / getTearPad()
 *   objects.getCratePosition() / getTrayPosition() -> {x,y,z}
 *   objects.setCratePosition(x,z) / setTrayPosition(x,z)  (same as writing .position.x/z)
 *   objects.setDragState(objOrMesh, dragging)   -> 2 cm grab lift + outline while held
 *   objects.setHighlight(objOrMesh, on)         -> generic gold outline pulse
 *       + setCrateHighlight(on) / setTrayHighlight(on) / setBarHighlight(i,on)
 *       / setPressHighlight(on) / setPryZoneHighlight(on) / setPressZoneHighlight(on)
 *   objects.moveCrateToPryZone()                -> 350 ms tween to zones.pry centre
 *   objects.moveCrateTo(x,z)                    -> generic tween
 *   objects.openCrate()                         -> lid hinge + wood chips      (pryMs)
 *   objects.liftTray()                          -> tray rises from crate      (liftMs)
 *   objects.pickBar(i)                          -> wrapped bar -> tear pad    (pickMs)
 *   objects.tearBar(i)                          -> wrapper halves fly, bar becomes bare chocolate (tearMs)
 *   objects.dropChocolate(i)                    -> bare chocolate drops into the tray with a bounce
 *   objects.pressTray()                         -> tray slides into press, piston strikes at
 *                                                  getPressStrikeMs() (~530 ms), tray returns empty (~1200 ms)
 *   objects.spawnGolden(state) / clearGolden()  -> M2/M3 inspection-mode hooks (safe no-ops in M1)
 *   objects.setAutomation(state)                -> M2 hook for conveyor/winder/chute visuals; no-op in M1
 *   objects.isBusy()                            -> any tween running (use for action locks)
 *   objects.getActionDuration(name)             -> ms from GW.TUNING.timings
 *   objects.getPressStrikeMs()                  -> ms from pressTray() call to piston strike
 *   objects.isCrateInPryZone() / isCrateOnPallet() / isCrateOpen() / isTrayLifted()
 *   objects.getBarVisualState(i)                -> 'hidden'|'wrapped'|'picked'|'torn'|'dropped'|'collected'
 *   objects.hasChocolatesInTray()
 *   objects.getRigState()                       -> snapshot for debugging/tests
 *
 * Direct position writes: interaction may set crate.position.x/.z and
 * tray.position.x/.z every frame while dragging. The rig clamps x/z to the
 * tabletop inset, owns .y, follows shadows/outline/bar children and never
 * lets an object leave the table.
 */
(() => {
  const GW = window.GW;
  GW.world = GW.world || {};
  const MAT = GW.world.materials;
  const T = GW.TUNING.timings;
  const DRAG_INSET = GW.TUNING.layout.interact.dragInset;

  /* rig dimensions in metres, all measured from each object's base centre */
  const CRATE = { w: 0.62, h: 0.4, d: 0.46 };
  const PALLET = { w: 0.8, h: 0.055, d: 0.66 };
  const TRAY = { w: 0.56, h: 0.075, d: 0.4 };
  const BAR = { w: 0.18, h: 0.032, d: 0.095 };
  const BAR_SLOTS = [-0.185, 0, 0.185];
  const HALF_COUNT = 6;
  const PISTON_TRAVEL = 0.145;
  const LID_OPEN_ANGLE = 1.95;
  const PRESS_STRIKE_MS = 530;

  let built = false;
  let scene = null;
  let elapsed = 0;

  let pallet = null;
  let crate = null;
  let lidGroup = null;
  let lidMesh = null;
  let tray = null;
  let press = null;
  let pressPiston = null;
  let tearPad = null;
  let golden = null;
  let goldenGlow = null;

  const bars = [];
  const tweens = [];
  const highlightEntries = [];
  const HIGHLIGHTS = new WeakMap();

  const halves = {
    mesh: null,
    items: [],
  };

  const rig = {
    lidOpen: false,
    lidOpening: false,
    crateOnPallet: true,
    crateDragging: false,
    crateTweening: false,
    trayState: "hidden", // hidden | rising | onTable | pressing | returning
    trayDragging: false,
    pressState: "idle", // idle | pressing | striking | struck | returning
    barStates: ["hidden", "hidden", "hidden"],
    zonePryOn: false,
    zonePressOn: false,
  };

  const dummy = new THREE.Object3D();
  const tmpVector = new THREE.Vector3();
  const tmpStart = new THREE.Vector3();
  const tmpEnd = new THREE.Vector3();

  const EASE = {
    linear: (k) => k,
    outCubic: (k) => 1 - Math.pow(1 - k, 3),
    inCubic: (k) => k * k * k,
    inQuad: (k) => k * k,
    inOutQuad: (k) => (k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2),
    outBack: (k) => 1 + 2.70158 * Math.pow(k - 1, 3) + 1.70158 * Math.pow(k - 1, 2),
  };

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function worldStations() {
    return GW.world.stations || { pallet: { x: -2.25, z: 0 }, pry: { x: -1.15, z: 0 }, trayWork: { x: -0.42, z: 0.04 }, tearPad: { x: 0.36, z: 0.02 }, press: { x: 2.42, z: 0 } };
  }

  function tableTop() {
    return typeof GW.world.tableTopY === "number" ? GW.world.tableTopY : 0.95;
  }

  /* ------------------------------------------------------------------ *
   * tween / highlight helpers
   * ------------------------------------------------------------------ */

  function tween(durationMs, onUpdate, onDone, easeName) {
    const item = {
      elapsed: 0,
      duration: Math.max(1, durationMs || 1),
      onUpdate: onUpdate,
      onDone: onDone,
      ease: EASE[easeName] || EASE.outCubic,
    };
    tweens.push(item);
    rig.busy = true;
    return item;
  }

  function cancelTweens() {
    tweens.length = 0;
    rig.busy = false;
  }

  function isBusy() {
    return tweens.length > 0;
  }

  function makeOutline(width, height, depth, x, y, z) {
    const outline = new THREE.LineSegments(MAT.unitBoxEdges(), MAT.outlineMaterial());
    outline.scale.set(width, height, depth);
    outline.position.set(x || 0, y || 0, z || 0);
    outline.visible = false;
    outline.renderOrder = 6;
    outline.raycast = () => {};
    return outline;
  }

  function registerHighlight(root, outline) {
    const entry = { root, outline, active: false };
    HIGHLIGHTS.set(root, entry);
    highlightEntries.push(entry);
    return outline;
  }

  function resolveHighlightRoot(object) {
    let current = object;
    while (current) {
      if (HIGHLIGHTS.has(current)) return current;
      current = current.parent;
    }
    return null;
  }

  function setHighlight(object, on) {
    const root = resolveHighlightRoot(object);
    if (!root) return false;
    const entry = HIGHLIGHTS.get(root);
    entry.active = !!on;
    entry.outline.visible = !!on;
    return true;
  }

  function clearHighlights() {
    for (const entry of highlightEntries) {
      entry.active = false;
      entry.outline.visible = false;
    }
  }

  function setCrateHighlight(on) {
    return setHighlight(crate, on);
  }

  function setTrayHighlight(on) {
    return setHighlight(tray, on);
  }

  function setBarHighlight(index, on) {
    const bar = bars[index];
    return bar ? setHighlight(bar.mesh, on) : false;
  }

  function setPressHighlight(on) {
    return setHighlight(press, on);
  }

  function setPryZoneHighlight(on) {
    rig.zonePryOn = !!on;
    const decal = GW.world.refs && GW.world.refs.zonePryDecal;
    if (decal) decal.material.opacity = on ? 0.9 : 0.4;
  }

  function setPressZoneHighlight(on) {
    rig.zonePressOn = !!on;
    const decal = GW.world.refs && GW.world.refs.zonePressDecal;
    if (decal) decal.material.opacity = on ? 0.85 : 0.36;
  }

  /* ------------------------------------------------------------------ *
   * build
   * ------------------------------------------------------------------ */

  function instanceMatrix(mesh, index, x, y, z, sx, sy, sz) {
    dummy.position.set(x, y, z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    mesh.setMatrixAt(index, dummy.matrix);
  }

  function buildPallet() {
    const stations = worldStations();
    pallet = new THREE.Group();
    pallet.position.set(stations.pallet.x, tableTop(), stations.pallet.z);
    pallet.name = "pallet";

    /* three deck planks with visible gaps + three runners underneath */
    const deck = new THREE.InstancedMesh(MAT.box(1, 1, 1), MAT.get("wood"), 3);
    for (let i = 0; i < 3; i += 1) {
      instanceMatrix(deck, i, 0, 0.042, (i - 1) * 0.22, 0.8, 0.035, 0.2);
    }
    deck.instanceMatrix.needsUpdate = true;
    pallet.add(deck);

    const runners = new THREE.InstancedMesh(MAT.box(1, 1, 1), MAT.get("woodDark"), 3);
    for (let i = 0; i < 3; i += 1) {
      instanceMatrix(runners, i, 0, 0.016, (i - 1) * 0.24, 0.76, 0.032, 0.1);
    }
    runners.instanceMatrix.needsUpdate = true;
    pallet.add(runners);

    const shadow = GW.world.fx && GW.world.fx.makeShadow ? GW.world.fx.makeShadow(0.94, 0.8, 0.42) : makeFallbackShadow(0.94, 0.8, 0.42);
    shadow.position.y = 0.003;
    pallet.add(shadow);
    scene.add(pallet);
  }

  function makeFallbackShadow(width, depth, opacity) {
    const mesh = new THREE.Mesh(MAT.plane(1, 1), MAT.clone("shadow", { opacity }));
    mesh.rotation.x = -Math.PI / 2;
    mesh.scale.set(width, depth, 1);
    mesh.renderOrder = 2;
    return mesh;
  }

  function buildCrate() {
    const stations = worldStations();
    crate = new THREE.Group();
    crate.name = "crate";
    crate.position.set(stations.pallet.x, tableTop() + PALLET.h, stations.pallet.z);
    crate.userData.type = "crate";
    crate.userData.id = "crate";
    crate.userData.draggable = true;

    /* body: one solid boarded box with a dark inset "opening" on top */
    const bodyHeight = CRATE.h - 0.015;
    const body = new THREE.Mesh(MAT.box(CRATE.w, bodyHeight, CRATE.d), MAT.get("wood"));
    body.position.y = bodyHeight / 2;
    crate.add(body);

    const well = new THREE.Mesh(MAT.box(CRATE.w - 0.12, 0.03, CRATE.d - 0.12), MAT.get("interior"));
    well.position.y = CRATE.h - 0.016;
    crate.add(well);

    /* four corner posts (instanced) */
    const posts = new THREE.InstancedMesh(MAT.box(1, 1, 1), MAT.get("woodDark"), 4);
    let index = 0;
    for (const x of [-1, 1]) {
      for (const z of [-1, 1]) {
        instanceMatrix(
          posts,
          index,
          x * (CRATE.w / 2 - 0.024),
          CRATE.h / 2,
          z * (CRATE.d / 2 - 0.024),
          0.055,
          CRATE.h + 0.01,
          0.055
        );
        index += 1;
      }
    }
    posts.instanceMatrix.needsUpdate = true;
    crate.add(posts);

    /* brass hardware: corner bolts, lid hinges and a latch (instanced) */
    const hardware = new THREE.InstancedMesh(MAT.box(1, 1, 1), MAT.get("brass"), 12);
    index = 0;
    for (const x of [-1, 1]) {
      for (const z of [-1, 1]) {
        instanceMatrix(hardware, index, x * (CRATE.w / 2 - 0.024), 0.06, z * (CRATE.d / 2 - 0.024), 0.032, 0.032, 0.032);
        index += 1;
        instanceMatrix(hardware, index, x * (CRATE.w / 2 - 0.024), CRATE.h - 0.09, z * (CRATE.d / 2 - 0.024), 0.032, 0.032, 0.032);
        index += 1;
      }
    }
    for (const x of [-0.16, 0.16]) {
      instanceMatrix(hardware, index, x, CRATE.h - 0.005, CRATE.d / 2 - 0.045, 0.06, 0.028, 0.13);
      index += 1;
    }
    for (const x of [-0.1, 0.1]) {
      instanceMatrix(hardware, index, x, CRATE.h - 0.11, -CRATE.d / 2 + 0.002, 0.05, 0.09, 0.018);
      index += 1;
    }
    hardware.instanceMatrix.needsUpdate = true;
    crate.add(hardware);

    /* stencilled label on the near face */
    const label = new THREE.Mesh(MAT.plane(0.42, 0.2), MAT.get("crateLabel"));
    label.position.set(0, 0.21, -CRATE.d / 2 - 0.002);
    label.rotation.y = Math.PI;
    crate.add(label);

    /* hinged lid, pivot on the far top edge */
    lidGroup = new THREE.Group();
    lidGroup.position.set(0, CRATE.h, CRATE.d / 2 - 0.02);
    lidMesh = new THREE.Mesh(MAT.box(CRATE.w + 0.02, 0.045, CRATE.d), MAT.get("wood"));
    lidMesh.position.set(0, 0.0225, -CRATE.d / 2 + 0.02);
    lidMesh.userData.type = "lid";
    lidMesh.userData.id = "lid";
    lidMesh.userData.part = "lid";
    for (const z of [-0.13, 0.09]) {
      const batten = new THREE.Mesh(MAT.box(CRATE.w + 0.04, 0.018, 0.05), MAT.get("woodDark"));
      batten.position.set(0, 0.053, z);
      lidMesh.add(batten);
    }
    lidGroup.add(lidMesh);
    crate.add(lidGroup);

    /* fake contact shadow, parented so it follows drags */
    const shadow = GW.world.fx && GW.world.fx.makeShadow ? GW.world.fx.makeShadow(0.82, 0.64, 0.46) : makeFallbackShadow(0.82, 0.64, 0.46);
    shadow.position.y = 0.002;
    crate.add(shadow);

    const outline = makeOutline(CRATE.w + 0.05, CRATE.h + 0.06, CRATE.d + 0.05, 0, CRATE.h / 2 + 0.005, 0);
    crate.add(outline);
    registerHighlight(crate, outline);

    scene.add(crate);
  }

  function buildTray() {
    const stations = worldStations();
    tray = new THREE.Group();
    tray.name = "tray";
    tray.position.set(stations.trayWork.x, tableTop(), stations.trayWork.z);
    tray.userData.type = "tray";
    tray.userData.id = "tray";
    tray.userData.draggable = true;
    tray.visible = false;

    const base = new THREE.Mesh(MAT.box(TRAY.w, 0.035, TRAY.d), MAT.get("steel"));
    base.position.y = 0.0175;
    tray.add(base);

    const liner = new THREE.Mesh(MAT.box(TRAY.w - 0.06, 0.008, TRAY.d - 0.06), MAT.get("interior"));
    liner.position.y = 0.039;
    tray.add(liner);

    const rim = new THREE.InstancedMesh(MAT.box(1, 1, 1), MAT.get("steel"), 4);
    instanceMatrix(rim, 0, 0, 0.0575, TRAY.d / 2 - 0.01, TRAY.w, 0.035, 0.02);
    instanceMatrix(rim, 1, 0, 0.0575, -TRAY.d / 2 + 0.01, TRAY.w, 0.035, 0.02);
    instanceMatrix(rim, 2, TRAY.w / 2 - 0.01, 0.0575, 0, 0.02, 0.035, TRAY.d);
    instanceMatrix(rim, 3, -TRAY.w / 2 + 0.01, 0.0575, 0, 0.02, 0.035, TRAY.d);
    rim.instanceMatrix.needsUpdate = true;
    tray.add(rim);

    const shadow = GW.world.fx && GW.world.fx.makeShadow ? GW.world.fx.makeShadow(0.66, 0.5, 0.4) : makeFallbackShadow(0.66, 0.5, 0.4);
    shadow.position.y = 0.002;
    tray.add(shadow);

    const outline = makeOutline(TRAY.w + 0.07, 0.13, TRAY.d + 0.07, 0, 0.05, 0);
    tray.add(outline);
    registerHighlight(tray, outline);

    scene.add(tray);
  }

  function buildBars() {
    const geometry = MAT.box(BAR.w, BAR.h, BAR.d);
    for (let i = 0; i < 3; i += 1) {
      const wrapperMaterial = MAT.clone("wrapper");
      const mesh = new THREE.Mesh(geometry, wrapperMaterial);
      mesh.name = "bar-" + i;
      mesh.userData.type = "bar";
      mesh.userData.id = "bar";
      mesh.userData.index = i;
      mesh.visible = false;
      const outline = makeOutline(BAR.w * 1.2, BAR.h * 2.6, BAR.d * 1.2, 0, 0, 0);
      mesh.add(outline);
      registerHighlight(mesh, outline);
      scene.add(mesh);
      bars.push({ mesh, wrapperMaterial, outline, state: "hidden" });
    }
  }

  function buildWrapperHalves() {
    const geometry = MAT.plane(0.19, 0.1);
    const material = MAT.clone("foilBright");
    const mesh = new THREE.InstancedMesh(geometry, material, HALF_COUNT);
    mesh.frustumCulled = false;
    mesh.visible = false;
    for (let i = 0; i < HALF_COUNT; i += 1) {
      instanceMatrix(mesh, i, 0, -10, 0, 0.001, 0.001, 0.001);
      halves.items.push({
        active: false,
        position: new THREE.Vector3(0, -10, 0),
        velocity: new THREE.Vector3(),
        rotation: new THREE.Euler(),
        spin: new THREE.Vector3(),
        age: 0,
        life: 1.25,
      });
    }
    mesh.instanceMatrix.needsUpdate = true;
    halves.mesh = mesh;
    scene.add(mesh);
  }

  function buildTearPad() {
    const stations = worldStations();
    tearPad = new THREE.Group();
    tearPad.name = "tearPad";
    tearPad.position.set(stations.tearPad.x, tableTop(), stations.tearPad.z);

    const pad = new THREE.Mesh(MAT.box(0.62, 0.016, 0.4), MAT.get("felt"));
    pad.position.y = 0.008;
    tearPad.add(pad);

    /* small paper docket resting on the felt */
    const card = new THREE.Mesh(MAT.plane(0.14, 0.09), MAT.get("paper"));
    card.rotation.x = -Math.PI / 2;
    card.position.set(0.19, 0.017, 0.12);
    tearPad.add(card);

    const shadow = GW.world.fx && GW.world.fx.makeShadow ? GW.world.fx.makeShadow(0.74, 0.52, 0.34) : makeFallbackShadow(0.74, 0.52, 0.34);
    shadow.position.y = 0.001;
    tearPad.add(shadow);

    scene.add(tearPad);
  }

  function buildPress() {
    const stations = worldStations();
    press = new THREE.Group();
    press.name = "press";
    press.position.set(stations.press.x, tableTop(), stations.press.z);
    press.userData.type = "press";
    press.userData.id = "press";

    const base = new THREE.Mesh(MAT.box(0.66, 0.07, 0.56), MAT.get("steelDark"));
    base.position.y = 0.035;
    press.add(base);

    const column = new THREE.Mesh(MAT.box(0.16, 0.82, 0.5), MAT.get("steelDark"));
    column.position.set(0.24, 0.48, 0);
    press.add(column);

    const head = new THREE.Mesh(MAT.box(0.7, 0.16, 0.52), MAT.get("steelDark"));
    head.position.set(-0.05, 0.9, 0);
    press.add(head);

    /* moving piston: steel rod + hazard-striped pressing head */
    pressPiston = new THREE.Group();
    pressPiston.position.set(-0.16, 0, 0);
    const rod = new THREE.Mesh(MAT.cylinder(0.045, 0.045, 0.3, 10), MAT.get("steel"));
    rod.position.y = 0.72;
    pressPiston.add(rod);
    const pistonHead = new THREE.Mesh(MAT.box(0.36, 0.09, 0.34), MAT.get("hazard"));
    pistonHead.position.y = 0.55;
    pressPiston.add(pistonHead);
    press.add(pressPiston);

    /* guide rails so the press mouth reads as an opening */
    for (const z of [-0.24, 0.24]) {
      const rail = new THREE.Mesh(MAT.box(0.055, 0.52, 0.055), MAT.get("steel"));
      rail.position.set(-0.06, 0.36, z);
      press.add(rail);
    }

    /* pressure gauge on the column face, angled toward the player side */
    const gaugeFace = new THREE.Mesh(MAT.cylinder(0.085, 0.085, 0.03, 16), MAT.get("paper"));
    gaugeFace.rotation.x = Math.PI / 2;
    gaugeFace.position.set(0.24, 0.64, -0.265);
    press.add(gaugeFace);
    const gaugeNeedle = new THREE.Mesh(MAT.box(0.008, 0.062, 0.008), MAT.get("brass"));
    gaugeNeedle.position.set(0.24, 0.655, -0.284);
    gaugeNeedle.rotation.z = 0.5;
    press.add(gaugeNeedle);

    /* exhaust stack and a hazard base strip */
    const stack = new THREE.Mesh(MAT.cylinder(0.045, 0.055, 0.5, 10), MAT.get("steelDark"));
    stack.position.set(0.24, 1.18, 0.14);
    press.add(stack);
    const hazardPlate = new THREE.Mesh(MAT.plane(0.5, 0.055), MAT.get("hazard"));
    hazardPlate.position.set(-0.05, 0.045, -0.285);
    hazardPlate.rotation.y = Math.PI;
    press.add(hazardPlate);

    const shadow = GW.world.fx && GW.world.fx.makeShadow ? GW.world.fx.makeShadow(0.9, 0.8, 0.46) : makeFallbackShadow(0.9, 0.8, 0.46);
    shadow.position.y = 0.003;
    press.add(shadow);

    const outline = makeOutline(0.78, 1.02, 0.62, 0, 0.5, 0);
    press.add(outline);
    registerHighlight(press, outline);

    scene.add(press);
  }

  function buildGolden() {
    golden = new THREE.Mesh(MAT.box(BAR.w * 1.04, BAR.h * 1.25, BAR.d * 1.04), MAT.get("gold"));
    golden.name = "goldenWrapper";
    golden.visible = false;
    golden.userData.type = "golden";
    golden.userData.id = "golden";
    goldenGlow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: MAT.texture("glow"),
        color: 0xffd76a,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        opacity: 0.8,
      })
    );
    goldenGlow.scale.set(0.7, 0.7, 1);
    golden.add(goldenGlow);
    scene.add(golden);
  }

  function buildRig() {
    if (built) return;
    scene = GW.world.scene;
    if (!scene) return;
    buildPallet();
    buildCrate();
    buildTray();
    buildBars();
    buildWrapperHalves();
    buildTearPad();
    buildPress();
    buildGolden();
    built = true;
    resetRig();
  }

  /* ------------------------------------------------------------------ *
   * follow / clamp helpers
   * ------------------------------------------------------------------ */

  function clampToTableXZ(object) {
    const rect = GW.world.tableRect;
    if (!rect) return;
    object.position.x = clamp(object.position.x, rect.minX + DRAG_INSET, rect.maxX - DRAG_INSET);
    object.position.z = clamp(object.position.z, rect.minZ + DRAG_INSET, rect.maxZ - DRAG_INSET);
  }

  function isCrateOnPallet() {
    const zones = GW.world.zones;
    if (!zones || !zones.pallet || !crate) return true;
    return GW.world.isInZone(crate.position.x, crate.position.z, zones.pallet, 0.05);
  }

  function syncCrate(dt) {
    if (!crate) return;
    clampToTableXZ(crate);
    const onPallet = isCrateOnPallet();
    rig.crateOnPallet = onPallet;
    const baseY = tableTop() + (onPallet ? PALLET.h : 0) + (rig.crateDragging ? 0.02 : 0);
    crate.position.y += (baseY - crate.position.y) * Math.min(1, dt * 14);
    if (rig.crateDragging) crate.rotation.z = Math.sin(elapsed * 9) * 0.006;
    else crate.rotation.z *= 0.8;
  }

  function syncTray(dt) {
    if (!tray) return;
    if (rig.trayState === "hidden") return;
    if (rig.trayState === "pressing" || rig.trayState === "returning") return;
    clampToTableXZ(tray);
    const baseY = tableTop() + (rig.trayDragging ? 0.02 : 0);
    tray.position.y += (baseY - tray.position.y) * Math.min(1, dt * 16);
  }

  function slotPosition(index, out) {
    out.set(BAR_SLOTS[index], TRAY.h + BAR.h / 2 + 0.003, 0);
    return out;
  }

  function syncBars() {
    if (!tray) return;
    for (let i = 0; i < bars.length; i += 1) {
      const bar = bars[i];
      if (bar.state !== "wrapped" && bar.state !== "dropped") continue;
      slotPosition(i, tmpVector);
      bar.mesh.position.set(tray.position.x + tmpVector.x, tray.position.y + tmpVector.y, tray.position.z + tmpVector.z);
      bar.mesh.rotation.set(0, 0, 0);
      bar.mesh.visible = tray.visible;
    }
  }

  function barHoverPosition(index, out) {
    const stations = worldStations();
    out.set(
      stations.tearPad.x + BAR_SLOTS[index] * 0.5,
      tableTop() + 0.25,
      stations.tearPad.z
    );
    return out;
  }

  function barSlotWorld(index, out) {
    slotPosition(index, out);
    out.x += tray.position.x;
    out.y += tray.position.y;
    out.z += tray.position.z;
    return out;
  }

  /* ------------------------------------------------------------------ *
   * wrapper halves + golden pulse
   * ------------------------------------------------------------------ */

  function spawnWrapperHalves(position, barIndex) {
    if (!halves.mesh) return;
    halves.mesh.visible = true;
    for (let h = 0; h < 2; h += 1) {
      const item = halves.items[barIndex * 2 + h];
      if (!item) continue;
      item.active = true;
      item.age = 0;
      item.position.copy(position);
      item.position.x += (h === 0 ? -1 : 1) * 0.05;
      item.position.y += 0.01;
      item.velocity.set((h === 0 ? -1 : 1) * (0.45 + Math.random() * 0.2), 0.85 + Math.random() * 0.25, (Math.random() - 0.5) * 0.5);
      item.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
      item.spin.set((Math.random() - 0.5) * 9, (Math.random() - 0.5) * 9, (Math.random() - 0.5) * 9);
    }
  }

  function updateHalves(dt) {
    if (!halves.mesh) return;
    let anyActive = false;
    for (let i = 0; i < halves.items.length; i += 1) {
      const item = halves.items[i];
      if (!item.active) {
        instanceMatrix(halves.mesh, i, 0, -10, 0, 0.001, 0.001, 0.001);
        continue;
      }
      anyActive = true;
      item.age += dt;
      item.velocity.y -= 2.6 * dt;
      item.position.addScaledVector(item.velocity, dt);
      item.rotation.x += item.spin.x * dt;
      item.rotation.y += item.spin.y * dt;
      item.rotation.z += item.spin.z * dt;
      const fade = Math.max(0, 1 - item.age / item.life);
      const scale = item.age > item.life ? 0.001 : 0.55 + fade * 0.45;
      dummy.position.copy(item.position);
      dummy.rotation.copy(item.rotation);
      dummy.scale.set(scale, scale, scale);
      dummy.updateMatrix();
      halves.mesh.setMatrixAt(i, dummy.matrix);
      if (item.age >= item.life) item.active = false;
    }
    halves.mesh.instanceMatrix.needsUpdate = true;
    halves.mesh.visible = anyActive;
  }

  function updateGolden(dt) {
    if (!golden || !golden.visible) return;
    golden.rotation.y += dt * 1.8;
    golden.position.y += Math.sin(elapsed * 3.2) * 0.0012;
    if (goldenGlow) goldenGlow.material.opacity = 0.55 + Math.sin(elapsed * 4.4) * 0.25;
  }

  /* ------------------------------------------------------------------ *
   * six actions
   * ------------------------------------------------------------------ */

  function openCrate() {
    if (!built || rig.lidOpen || rig.lidOpening) return false;
    rig.lidOpening = true;
    if (GW.world.fx) {
      GW.world.fx.burst("woodchips", new THREE.Vector3(crate.position.x, crate.position.y + CRATE.h, crate.position.z), 14);
    }
    tween(
      T.pryMs,
      (k) => {
        lidGroup.rotation.x = LID_OPEN_ANGLE * k;
      },
      () => {
        lidGroup.rotation.x = LID_OPEN_ANGLE;
        rig.lidOpen = true;
        rig.lidOpening = false;
      },
      "outBack"
    );
    return true;
  }

  function liftTray() {
    if (!built || !rig.lidOpen || rig.trayState !== "hidden") return false;
    const stations = worldStations();
    rig.trayState = "rising";
    tray.visible = true;
    tray.position.set(crate.position.x, crate.position.y + CRATE.h + 0.03, crate.position.z);
    for (let i = 0; i < bars.length; i += 1) {
      bars[i].state = "wrapped";
      bars[i].mesh.material = bars[i].wrapperMaterial;
      bars[i].mesh.userData.type = "bar";
      bars[i].mesh.visible = true;
    }
    rig.barStates = ["wrapped", "wrapped", "wrapped"];
    const startX = tray.position.x;
    const startY = tray.position.y;
    const startZ = tray.position.z;
    tween(
      T.liftMs,
      (k) => {
        tray.position.x = startX + (stations.trayWork.x - startX) * k;
        tray.position.z = startZ + (stations.trayWork.z - startZ) * k;
        tray.position.y = startY + (tableTop() - startY) * k + Math.sin(Math.PI * k) * 0.18;
      },
      () => {
        tray.position.set(stations.trayWork.x, tableTop(), stations.trayWork.z);
        rig.trayState = "onTable";
        if (GW.world.fx) {
          GW.world.fx.burst("sparkle", new THREE.Vector3(tray.position.x, tray.position.y + 0.1, tray.position.z), 5);
        }
      },
      "outCubic"
    );
    return true;
  }

  function pickBar(index) {
    const bar = bars[index];
    if (!bar || bar.state !== "wrapped") return false;
    bar.state = "picked";
    tmpStart.copy(bar.mesh.position);
    barHoverPosition(index, tmpEnd);
    tween(
      T.pickMs,
      (k) => {
        bar.mesh.position.lerpVectors(tmpStart, tmpEnd, k);
        bar.mesh.position.y += Math.sin(Math.PI * k) * 0.07;
      },
      () => {
        bar.mesh.position.copy(tmpEnd);
      },
      "outCubic"
    );
    return true;
  }

  function tearBar(index) {
    const bar = bars[index];
    if (!bar || bar.state !== "picked") return false;
    bar.state = "torn";
    spawnWrapperHalves(bar.mesh.position, index);
    bar.mesh.material = MAT.get("chocolate");
    bar.mesh.userData.type = "chocolate";
    if (GW.world.fx) {
      GW.world.fx.burst("foil", bar.mesh.position, 10);
      GW.world.fx.burst("sparkle", bar.mesh.position, 4);
    }
    /* tiny settle bounce on the pad */
    tmpStart.copy(bar.mesh.position);
    tween(
      T.tearMs,
      (k) => {
        bar.mesh.position.y = tmpStart.y + Math.sin(k * Math.PI) * 0.02;
        bar.mesh.rotation.z = Math.sin(k * Math.PI * 2) * 0.05;
      },
      () => {
        bar.mesh.position.copy(tmpStart);
        bar.mesh.rotation.z = 0;
      },
      "linear"
    );
    return true;
  }

  function dropChocolate(index) {
    const bar = bars[index];
    if (!bar || bar.state !== "torn") return false;
    bar.state = "dropped";
    barSlotWorld(index, tmpEnd);
    tmpStart.copy(bar.mesh.position);
    const duration = 380;
    tween(
      duration,
      (k) => {
        const fall = EASE.inQuad(Math.min(1, k / 0.7));
        const x = tmpStart.x + (tmpEnd.x - tmpStart.x) * k;
        const z = tmpStart.z + (tmpEnd.z - tmpStart.z) * k;
        let y = tmpStart.y + (tmpEnd.y - tmpStart.y) * fall;
        if (k > 0.7) {
          const bounce = Math.sin(((k - 0.7) / 0.3) * Math.PI) * 0.022 * (1 - (k - 0.7) / 0.3);
          y += bounce;
        }
        bar.mesh.position.set(x, y, z);
      },
      () => {
        bar.mesh.position.copy(tmpEnd);
        bar.mesh.rotation.set(0, 0, 0);
      },
      "linear"
    );
    return true;
  }

  function pistonStrike() {
    rig.pressState = "striking";
    tween(
      180,
      (k) => {
        pressPiston.position.y = -PISTON_TRAVEL * k;
      },
      () => {
        rig.pressState = "struck";
        for (let i = 0; i < bars.length; i += 1) {
          if (bars[i].state === "dropped") {
            bars[i].state = "collected";
            bars[i].mesh.visible = false;
          }
        }
        if (GW.world.fx) {
          const strikePoint = new THREE.Vector3(
            press.position.x - 0.16,
            tableTop() + 0.12,
            press.position.z
          );
          GW.world.fx.burst("glint", strikePoint, 16);
          GW.world.fx.burst("foil", strikePoint, 10);
        }
        tween(
          220,
          (k) => {
            pressPiston.position.y = -PISTON_TRAVEL * (1 - k);
          },
          () => {
            pressPiston.position.y = 0;
            rig.pressState = "returning";
            const from = tray.position.clone();
            const stations = worldStations();
            const to = new THREE.Vector3(stations.trayWork.x, tableTop(), stations.trayWork.z);
            rig.trayState = "returning";
            tween(
              420,
              (k) => {
                tray.position.lerpVectors(from, to, k);
              },
              () => {
                tray.position.copy(to);
                rig.trayState = "onTable";
                rig.pressState = "idle";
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

  function pressTray() {
    if (!built || rig.trayState !== "onTable") return false;
    rig.trayState = "pressing";
    rig.pressState = "pressing";
    const stations = worldStations();
    const from = tray.position.clone();
    const to = new THREE.Vector3(stations.press.x - 0.16, tableTop(), stations.press.z);
    tween(
      350,
      (k) => {
        tray.position.x = from.x + (to.x - from.x) * k;
        tray.position.z = from.z + (to.z - from.z) * k;
        tray.position.y = from.y;
      },
      () => {
        tray.position.copy(to);
        pistonStrike();
      },
      "inOutQuad"
    );
    return true;
  }

  function moveCrateTo(x, z, durationMs) {
    if (!built || rig.crateTweening) return false;
    rig.crateTweening = true;
    const startX = crate.position.x;
    const startZ = crate.position.z;
    tween(
      durationMs || 350,
      (k) => {
        crate.position.x = startX + (x - startX) * k;
        crate.position.z = startZ + (z - startZ) * k;
      },
      () => {
        crate.position.x = x;
        crate.position.z = z;
        rig.crateTweening = false;
      },
      "outCubic"
    );
    return true;
  }

  function moveCrateToPryZone() {
    const stations = worldStations();
    return moveCrateTo(stations.pry.x, stations.pry.z, 350);
  }

  function resetRig() {
    cancelTweens();
    if (!built) return;
    const stations = worldStations();

    /* crate + lid */
    crate.position.set(stations.pallet.x, tableTop() + PALLET.h, stations.pallet.z);
    crate.rotation.set(0, 0, 0);
    rig.crateOnPallet = true;
    rig.crateDragging = false;
    rig.crateTweening = false;
    lidGroup.rotation.x = 0;
    rig.lidOpen = false;
    rig.lidOpening = false;

    /* tray + bars */
    tray.visible = false;
    tray.position.set(stations.trayWork.x, tableTop(), stations.trayWork.z);
    rig.trayState = "hidden";
    rig.trayDragging = false;
    for (let i = 0; i < bars.length; i += 1) {
      const bar = bars[i];
      bar.state = "hidden";
      bar.mesh.visible = false;
      bar.mesh.material = bar.wrapperMaterial;
      bar.mesh.userData.type = "bar";
      bar.mesh.position.set(0, -5, 0);
      bar.mesh.rotation.set(0, 0, 0);
    }
    rig.barStates = ["hidden", "hidden", "hidden"];

    /* press */
    pressPiston.position.y = 0;
    rig.pressState = "idle";

    /* wrapper halves */
    for (let i = 0; i < halves.items.length; i += 1) {
      halves.items[i].active = false;
      instanceMatrix(halves.mesh, i, 0, -10, 0, 0.001, 0.001, 0.001);
    }
    halves.mesh.instanceMatrix.needsUpdate = true;
    halves.mesh.visible = false;

    clearGolden();
    clearHighlights();
    setPryZoneHighlight(false);
    setPressZoneHighlight(false);
  }

  /* ------------------------------------------------------------------ *
   * update
   * ------------------------------------------------------------------ */

  function update(dt, state, events) {
    if (!built) return;
    elapsed += dt;
    const dtMs = dt * 1000;

    for (let i = tweens.length - 1; i >= 0; i -= 1) {
      const item = tweens[i];
      item.elapsed += dtMs;
      const k = Math.min(1, item.elapsed / item.duration);
      item.onUpdate(item.ease(k), k);
      if (k >= 1) {
        tweens.splice(i, 1);
        if (item.onDone) item.onDone();
      }
    }
    rig.busy = tweens.length > 0;

    syncCrate(dt);
    syncTray(dt);
    syncBars();
    updateHalves(dt);
    updateGolden(dt);

    /* synchronised outline pulse for every hovered object */
    const outlineMaterial = MAT.outlineMaterial();
    outlineMaterial.opacity = 0.5 + 0.32 * Math.sin(elapsed * 7.5);
    const zonePryDecal = GW.world.refs && GW.world.refs.zonePryDecal;
    if (zonePryDecal && rig.zonePryOn) zonePryDecal.material.opacity = 0.6 + 0.28 * Math.sin(elapsed * 7.5);
    const zonePressDecal = GW.world.refs && GW.world.refs.zonePressDecal;
    if (zonePressDecal && rig.zonePressOn) zonePressDecal.material.opacity = 0.55 + 0.28 * Math.sin(elapsed * 7.5);
  }

  /* ------------------------------------------------------------------ *
   * queries used by interaction
   * ------------------------------------------------------------------ */

  function getInteractables() {
    if (!built) return [];
    const list = [];
    if (crate) list.push(crate);
    if (tray && tray.visible) list.push(tray);
    for (let i = 0; i < bars.length; i += 1) {
      if (bars[i].mesh.visible) list.push(bars[i].mesh);
    }
    if (press) list.push(press);
    if (golden && golden.visible) list.push(golden);
    return list;
  }

  function getBarVisualState(index) {
    const bar = bars[index];
    return bar ? bar.state : "hidden";
  }

  function hasChocolatesInTray() {
    for (let i = 0; i < bars.length; i += 1) {
      if (bars[i].state === "dropped") return true;
    }
    return false;
  }

  function getRigState() {
    return {
      lidOpen: rig.lidOpen,
      lidOpening: rig.lidOpening,
      crateOnPallet: rig.crateOnPallet,
      crateDragging: rig.crateDragging,
      cratePosition: crate ? { x: crate.position.x, y: crate.position.y, z: crate.position.z } : null,
      trayState: rig.trayState,
      trayDragging: rig.trayDragging,
      trayVisible: !!(tray && tray.visible),
      trayPosition: tray ? { x: tray.position.x, y: tray.position.y, z: tray.position.z } : null,
      pressState: rig.pressState,
      barStates: bars.map((bar) => bar.state),
      busy: isBusy(),
    };
  }

  const ACTION_DURATION_KEYS = {
    pry: "pryMs",
    lift: "liftMs",
    pick: "pickMs",
    tear: "tearMs",
    peel: "peelMs",
    press: "pressMs",
    eat: "eatMs",
    buy: "buyMs",
  };

  function getActionDuration(name) {
    const key = ACTION_DURATION_KEYS[name] || name;
    return typeof T[key] === "number" ? T[key] : 400;
  }

  function getCratePosition() {
    return crate ? { x: crate.position.x, y: crate.position.y, z: crate.position.z } : { x: 0, y: 0, z: 0 };
  }

  function getTrayPosition() {
    return tray ? { x: tray.position.x, y: tray.position.y, z: tray.position.z } : { x: 0, y: 0, z: 0 };
  }

  function setCratePosition(x, z) {
    if (!crate) return;
    crate.position.x = x;
    crate.position.z = z;
  }

  function setTrayPosition(x, z) {
    if (!tray) return;
    tray.position.x = x;
    tray.position.z = z;
  }

  function setDragState(object, dragging) {
    if (!built) return false;
    const root = resolveHighlightRoot(object) || object;
    if (root === crate) {
      rig.crateDragging = !!dragging;
      setCrateHighlight(dragging);
      return true;
    }
    if (root === tray) {
      rig.trayDragging = !!dragging;
      setTrayHighlight(dragging);
      return true;
    }
    if (dragging) setHighlight(root, true);
    else setHighlight(root, false);
    return true;
  }

  function isCrateInPryZone() {
    if (!crate || !GW.world.zones) return false;
    return GW.world.isInZone(crate.position.x, crate.position.z, GW.world.zones.pry);
  }

  function isCrateOpen() {
    return rig.lidOpen;
  }

  function isTrayLifted() {
    return rig.trayState === "onTable";
  }

  function spawnGolden(state) {
    if (!built || !golden) return;
    /* M2/M3: place the golden wrapper on the tear pad (or the lifted tray). */
    const stations = worldStations();
    if (tray && tray.visible) {
      barSlotWorld(1, tmpVector);
      golden.position.set(tmpVector.x, tmpVector.y + 0.02, tmpVector.z);
    } else {
      golden.position.set(stations.tearPad.x, tableTop() + 0.05, stations.tearPad.z);
    }
    golden.visible = true;
    golden.rotation.set(0, 0, 0);
    const outline = golden.userData.outline;
    if (!outline) {
      const ring = makeOutline(BAR.w * 1.3, BAR.h * 3.4, BAR.d * 1.3, 0, 0, 0);
      golden.add(ring);
      golden.userData.outline = ring;
      ring.visible = true;
    }
  }

  function clearGolden() {
    if (!golden) return;
    golden.visible = false;
    if (golden.userData.outline) golden.userData.outline.visible = false;
    golden.position.set(0, -5, 0);
  }

  /* M2 hook: the conveyor/winder/chute will attach their visuals here. */
  function setAutomation(state) {
    return false;
  }

  /* ------------------------------------------------------------------ *
   * public API
   * ------------------------------------------------------------------ */

  GW.world.objects = {
    init(state) {
      buildRig();
    },
    reset(state) {
      buildRig();
      if (built) resetRig();
    },
    update,
    resetRig,
    getInteractables,
    getCrate() {
      return crate;
    },
    getCrateLid() {
      return lidMesh;
    },
    getTray() {
      return tray;
    },
    getBars() {
      return bars.map((bar) => bar.mesh);
    },
    getPress() {
      return press;
    },
    getPallet() {
      return pallet;
    },
    getTearPad() {
      return tearPad;
    },
    getGolden() {
      return golden;
    },
    getCratePosition,
    getTrayPosition,
    setCratePosition,
    setTrayPosition,
    moveCrateTo,
    moveCrateToPryZone,
    setDragState,
    setHighlight,
    setCrateHighlight,
    setTrayHighlight,
    setBarHighlight,
    setPressHighlight,
    setPryZoneHighlight,
    setPressZoneHighlight,
    openCrate,
    liftTray,
    pickBar,
    tearBar,
    dropChocolate,
    pressTray,
    spawnGolden,
    clearGolden,
    setAutomation,
    isBusy,
    isCrateInPryZone,
    isCrateOnPallet,
    isCrateOpen,
    isTrayLifted,
    hasChocolatesInTray,
    getBarVisualState,
    getRigState,
    getActionDuration,
    getPressStrikeMs() {
      return PRESS_STRIKE_MS;
    },
    getGoldenState() {
      return { visible: !!(golden && golden.visible) };
    },
    isBuilt() {
      return built;
    },
  };
})();
