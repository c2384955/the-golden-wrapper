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
 *   objects.eatChocolate(index)                 -> M2: bare chocolate flies to the camera and
 *                                                  disappears; bar state becomes 'eaten'.
 *   objects.peelTray()                          -> M2 Peeler: staggered pick->tear->drop for
 *                                                  every remaining bar in one call (returns bool).
 *   objects.setActionSpeed(mult)                -> M2: duration multiplier for six-action tweens
 *                                                  (gloves 0.6, Sugar Rush ~0.625); raw press/snap
 *                                                  timings are NOT scaled. getActionDuration stays raw.
 *   objects.setAutomation(state)                -> M2: toggles T1 tool props, T2 machines and
 *                                                  T3 detector props from state.data.nodes and starts
 *                                                  the belt/roller/pulley/chute animations. Idempotent;
 *                                                  boot calls it on load and on every nodeBought.
 *   objects.getAutomationState()                -> {crowbar:bool,...,built:bool,speed:number}
 *   objects.spawnGolden(state)                  -> M3: place the glowing golden wrapper at a safe
 *                                                  raycastable inspection spot (tray centre or tear
 *                                                  pad), raise the fx beam, start rising gold motes.
 *                                                  Idempotent (returns false if already spawned).
 *   objects.clearGolden()                       -> hide wrapper + lower beam; restores normal light
 *   objects.setGoldenHighlight(on)              -> gold hover outline (generic setHighlight also works)
 *   objects.goldenBurst()                       -> claim/end visual: gold particle explosion + brief
 *                                                  white flash, then hides the wrapper. Visual only.
 *   objects.getGoldenPosition() / isGoldenActive() / getGoldenState()
 *   objects.getInspectionState()                -> {inspecting, goldenActive, lineScale,
 *                                                  goldenVisible, goldenPosition, beamActive, dim}
 *   objects.isBusy()                            -> any tween running (use for action locks)
 *   objects.getActionDuration(name)             -> RAW ms from GW.TUNING.timings (see setActionSpeed)
 *   objects.getPressStrikeMs()                  -> ms from pressTray() call to piston strike
 *   objects.isCrateInPryZone() / isCrateOnPallet() / isCrateOpen() / isTrayLifted()
 *   objects.getBarVisualState(i)                -> 'hidden'|'wrapped'|'picked'|'torn'|'dropped'
 *                                                  |'eaten'|'collected'
 *   objects.hasChocolatesInTray()
 *   objects.getRigState()                       -> snapshot for debugging/tests
 *
 * Inspection mode (M3): when state.data.challenge===3 the T3 detectors animate;
 * while state.data.huntGolden===1 the automation animations slow to 12%, the
 * warm room lights dim (scene.js) and the golden beam/particles run (fx.js).
 * Both transitions are per-frame lerps, never world tweens, so objects.isBusy()
 * stays clean for interaction's action guard.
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

  let goldenHalo = null;

  function buildGolden() {
    golden = new THREE.Mesh(MAT.box(BAR.w * 1.04, BAR.h * 1.4, BAR.d * 1.04), MAT.get("goldWrapper"));
    golden.name = "goldenWrapper";
    golden.visible = false;
    golden.userData.type = "golden";
    golden.userData.id = "golden";
    golden.userData.index = 0;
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
    goldenGlow.scale.set(0.4, 0.4, 1);
    golden.add(goldenGlow);
    goldenHalo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: MAT.texture("glow"),
        color: 0xffb84a,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        opacity: 0.08,
      })
    );
    goldenHalo.scale.set(0.85, 0.85, 1);
    goldenHalo.position.y = 0.02;
    golden.add(goldenHalo);
    /* crimped wrapper ends so the gold bar reads as a wrapped chocolate */
    for (const x of [-BAR.w * 0.53, BAR.w * 0.53]) {
      const crimp = new THREE.Mesh(MAT.box(0.024, BAR.h * 1.25, BAR.d * 0.78), MAT.get("gold"));
      crimp.position.set(x, 0, 0);
      crimp.rotation.z = x > 0 ? 0.18 : -0.18;
      golden.add(crimp);
    }
    /* the golden root joins the generic hover-outline system so interaction's
     * objects.setHighlight(goldenMesh, on) works unchanged */
    const outline = makeOutline(BAR.w * 1.9, BAR.h * 4.2, BAR.d * 1.9, 0, 0, 0);
    golden.add(outline);
    registerHighlight(golden, outline);
    scene.add(golden);
  }

  /* ================================================================== *
   * M2 — owned-node visuals: T1 tools, T2 machines, T3 detectors.
   *
   * Everything box/cylinder/cone/torus shaped is drawn from four pooled
   * InstancedMesh "kits" (one draw call each) with per-instance colour and
   * per-instance node gating, so the entire M2 prop layer costs:
   *   4 kit meshes + 2 belt meshes + 1 indicator-kit mesh + 1 glow sprite.
   * Static entries are flushed once; moving parts (conveyor stock, winder
   * rollers, pulley wheel, mini crates) are flagged dynamic and only update
   * their own instance matrices. `setAutomation(state)` toggles everything
   * idempotently from state.data.nodes (boot calls it on load + purchase).
   * ================================================================== */

  const M2 = {
    built: false,
    flags: Object.create(null),
    kits: Object.create(null),
    belts: Object.create(null),
    badges: Object.create(null),
    xrayGlow: null,
    delayed: [],
    elapsed: 0,
    lineElapsed: 0,
    chuteTimer: 0,
    autoStampTimer: 0,
    speed: 1,
  };

  /* M3 inspection/golden state. `lineScale` slows every automation animation
   * while a golden wrapper is on the line; dim/beam effects live in scene/fx
   * and are per-frame lerps, never world tweens (keeps objects.isBusy clean). */
  const M3 = {
    inspecting: false,
    goldenActive: false,
    lineScale: 1,
    goldenBaseY: 0,
    detectorTimer: 0,
    ratchetTimer: 0,
    tongsTimer: 0,
    magnetEntry: null,
    xraySweep: null,
    ratchetEntry: null,
  };

  const M2_NODES = {
    crowbar: "t1-crowbar",
    tongs: "t1-tongs",
    peeler: "t1-peeler",
    gloves: "t1-gloves",
    conveyor: "t2-conveyor",
    winder: "t2-winder",
    chute: "t2-chute",
    pulley: "t2-pulley",
    secondLine: "t2-secondline",
    magnet: "t3-magnet",
    ratchet: "t3-ratchet",
    xray: "t3-xray",
    goldenTongs: "t3-goldentongs",
  };

  const M2_COLORS = {
    wood: 0x8a5730,
    woodDark: 0x5a3a24,
    steel: 0x8b9298,
    steelDark: 0x545b60,
    brass: 0xb9823f,
    red: 0x8e332c,
    leather: 0x6b4a33,
    rubber: 0x232427,
    hazard: 0xd8a13a,
    tin: 0x9aa3ab,
  };

  function createKit(geometry, capacity, name, material) {
    const kitMaterial = material || new THREE.MeshLambertMaterial({ color: 0xffffff });
    const mesh = new THREE.InstancedMesh(geometry, kitMaterial, capacity);
    mesh.name = name;
    mesh.frustumCulled = false;
    mesh.visible = false;
    mesh.count = 0;
    mesh.raycast = () => {};
    const entries = [];
    const color = new THREE.Color();
    const spinAxis = new THREE.Vector3();
    const spinQuat = new THREE.Quaternion();
    const composedQuat = new THREE.Quaternion();

    function add(options) {
      const opts = options || {};
      const entry = {
        position: new THREE.Vector3(opts.x || 0, opts.y || 0, opts.z || 0),
        scale: new THREE.Vector3(opts.sx == null ? 0.1 : opts.sx, opts.sy == null ? 0.1 : opts.sy, opts.sz == null ? 0.1 : opts.sz),
        baseQuaternion: new THREE.Quaternion().setFromEuler(new THREE.Euler(opts.rx || 0, opts.ry || 0, opts.rz || 0)),
        node: opts.node || null,
        dynamic: !!opts.dynamic,
        visible: opts.visible !== false,
        spin: opts.spinAxis || null,
        spinSpeed: opts.spinSpeed || 0,
        spinAngle: opts.spinAngle || 0,
        travel: opts.travel || null,
        phase: opts.phase == null ? Math.random() : opts.phase,
        color: opts.color || 0xffffff,
      };
      entries.push(entry);
      mesh.count = entries.length;
      color.set(entry.color);
      mesh.setColorAt(entries.length - 1, color);
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      entry.kit = mesh;
      entry.index = entries.length - 1;
      return entry;
    }

    function writeEntry(entry, index) {
      if (!entry.visible) {
        dummy.position.set(0, -80, 0);
        dummy.quaternion.identity();
        dummy.scale.set(0.0001, 0.0001, 0.0001);
        dummy.updateMatrix();
        mesh.setMatrixAt(index, dummy.matrix);
        return;
      }
      dummy.position.copy(entry.position);
      if (entry.spin) {
        spinAxis.set(entry.spin === "x" ? 1 : 0, entry.spin === "y" ? 1 : 0, entry.spin === "z" ? 1 : 0);
        spinQuat.setFromAxisAngle(spinAxis, entry.spinAngle);
        composedQuat.copy(entry.baseQuaternion).multiply(spinQuat);
        dummy.quaternion.copy(composedQuat);
      } else {
        dummy.quaternion.copy(entry.baseQuaternion);
      }
      dummy.scale.copy(entry.scale);
      dummy.updateMatrix();
      mesh.setMatrixAt(index, dummy.matrix);
    }

    function updateMeshVisible() {
      let any = false;
      for (const entry of entries) {
        if (entry.visible) {
          any = true;
          break;
        }
      }
      mesh.visible = any;
    }

    function flush() {
      for (let i = 0; i < entries.length; i += 1) writeEntry(entries[i], i);
      mesh.instanceMatrix.needsUpdate = true;
      updateMeshVisible();
    }

    function flushDynamic(dt) {
      if (!mesh.visible) return;
      let touched = false;
      for (let i = 0; i < entries.length; i += 1) {
        const entry = entries[i];
        if (!entry.dynamic || !entry.visible) continue;
        if (entry.spin) entry.spinAngle += entry.spinSpeed * dt;
        if (entry.travel) {
          const travel = entry.travel;
          const progress = ((M2.lineElapsed * travel.speed + entry.phase) % 1 + 1) % 1;
          entry.position[travel.axis] = travel.from + (travel.to - travel.from) * progress;
        }
        writeEntry(entry, i);
        touched = true;
      }
      if (touched) mesh.instanceMatrix.needsUpdate = true;
    }

    function applyNodes() {
      for (const entry of entries) {
        entry.visible = !entry.node || !!M2.flags[entry.node];
      }
      flush();
    }

    scene.add(mesh);
    return { mesh, entries, add, flush, flushDynamic, applyNodes };
  }

  function makeBeltMaterial(repeatU) {
    const texture = MAT.texture("belt").clone();
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(repeatU, 1);
    texture.needsUpdate = true;
    return { material: new THREE.MeshLambertMaterial({ map: texture }), texture };
  }

  function later(ms, fn) {
    M2.delayed.push({ left: Math.max(0, ms || 0), fn });
  }

  function buildToolRack(box, cyl) {
    const wallZ = 2.94;
    /* rack backing always visible, tools gated per node */
    box.add({ x: 3.0, y: 1.7, z: wallZ, sx: 0.94, sy: 0.52, sz: 0.035, color: M2_COLORS.woodDark });
    for (const x of [2.62, 2.82, 3.02, 3.22, 3.42]) {
      box.add({ x, y: 1.94, z: wallZ - 0.03, sx: 0.018, sy: 0.07, sz: 0.02, color: M2_COLORS.steel });
    }
    /* crowbar */
    box.add({ x: 2.76, y: 1.6, z: wallZ - 0.06, sx: 0.73, sy: 0.038, sz: 0.022, rz: 0.07, color: M2_COLORS.red, node: M2_NODES.crowbar });
    box.add({ x: 2.41, y: 1.81, z: wallZ - 0.06, sx: 0.09, sy: 0.05, sz: 0.026, rz: 0.6, color: M2_COLORS.red, node: M2_NODES.crowbar });
    /* tongs */
    for (const lean of [-0.1, 0.1]) {
      box.add({ x: 3.06 + lean * 0.28, y: 1.62, z: wallZ - 0.06, sx: 0.02, sy: 0.36, sz: 0.02, rz: lean, color: M2_COLORS.steel, node: M2_NODES.tongs });
    }
    box.add({ x: 3.06, y: 1.82, z: wallZ - 0.065, sx: 0.05, sy: 0.05, sz: 0.03, color: M2_COLORS.steelDark, node: M2_NODES.tongs });
    /* peeler drum */
    cyl.add({ x: 3.28, y: 1.63, z: wallZ - 0.06, sx: 0.11, sy: 0.2, sz: 0.11, rz: Math.PI / 2, color: M2_COLORS.brass, node: M2_NODES.peeler });
    box.add({ x: 3.28, y: 1.42, z: wallZ - 0.06, sx: 0.04, sy: 0.18, sz: 0.03, color: M2_COLORS.wood, node: M2_NODES.peeler });
    /* work gloves */
    box.add({ x: 2.66, y: 1.84, z: wallZ - 0.055, sx: 0.1, sy: 0.17, sz: 0.025, color: M2_COLORS.leather, node: M2_NODES.gloves });
    box.add({ x: 2.79, y: 1.84, z: wallZ - 0.055, sx: 0.1, sy: 0.17, sz: 0.025, color: M2_COLORS.leather, node: M2_NODES.gloves });
    /* golden tongs (T3) */
    for (const lean of [-0.08, 0.08]) {
      box.add({ x: 3.4 + lean * 0.24, y: 1.58, z: wallZ - 0.06, sx: 0.026, sy: 0.3, sz: 0.022, rz: lean, color: M2_COLORS.brass, node: M2_NODES.goldenTongs });
    }
    box.add({ x: 3.4, y: 1.74, z: wallZ - 0.065, sx: 0.055, sy: 0.055, sz: 0.03, color: 0xd9a23f, node: M2_NODES.goldenTongs });
  }

  function buildConveyor(box, cyl) {
    const top = tableTop();
    const railZ = 0.36;
    const beltMaterial = makeBeltMaterial(8);
    const belt = new THREE.Mesh(MAT.box(2.05, 0.028, 0.32), beltMaterial.material);
    belt.position.set(-1.525, top + 0.085, railZ);
    belt.visible = false;
    belt.raycast = () => {};
    scene.add(belt);
    M2.belts.conveyor = { mesh: belt, texture: beltMaterial.texture };
    /* rails + end rollers */
    for (const z of [railZ - 0.165, railZ + 0.165]) {
      box.add({ x: -1.525, y: top + 0.095, z, sx: 2.05, sy: 0.05, sz: 0.03, color: M2_COLORS.steelDark, node: M2_NODES.conveyor });
    }
    for (const x of [-2.56, -0.49]) {
      cyl.add({ x, y: top + 0.09, z: railZ, sx: 0.1, sy: 0.32, sz: 0.1, rx: Math.PI / 2, color: M2_COLORS.steel, node: M2_NODES.conveyor, dynamic: true, spin: "y", spinSpeed: 4.2 });
    }
    /* two crates of stock riding the belt */
    box.add({ x: -2.5, y: top + 0.208, z: railZ, sx: 0.22, sy: 0.22, sz: 0.22, color: M2_COLORS.wood, node: M2_NODES.conveyor, dynamic: true, travel: { axis: "x", from: -2.52, to: -0.52, speed: 0.2 }, phase: 0 });
    box.add({ x: -1.6, y: top + 0.208, z: railZ, sx: 0.22, sy: 0.22, sz: 0.22, color: M2_COLORS.wood, node: M2_NODES.conveyor, dynamic: true, travel: { axis: "x", from: -2.52, to: -0.52, speed: 0.2 }, phase: 0.5 });
  }

  function buildWinder(box, cyl) {
    const top = tableTop();
    box.add({ x: 0.95, y: top + 0.13, z: 0.38, sx: 0.44, sy: 0.22, sz: 0.2, color: M2_COLORS.steelDark, node: M2_NODES.winder });
    box.add({ x: 0.95, y: top + 0.255, z: 0.38, sx: 0.3, sy: 0.025, sz: 0.16, color: M2_COLORS.steel, node: M2_NODES.winder });
    for (const x of [0.83, 1.07]) {
      cyl.add({ x, y: top + 0.2, z: 0.36, sx: 0.12, sy: 0.26, sz: 0.12, rz: Math.PI / 2, color: M2_COLORS.rubber, node: M2_NODES.winder, dynamic: true, spin: "y", spinSpeed: 7.5 });
    }
  }

  function buildChute(box, cyl, cone) {
    const top = tableTop();
    const mouth = worldStations().press;
    cone.add({ x: mouth.x, y: top + 1.16, z: 0.3, sx: 0.5, sy: 0.4, sz: 0.5, rz: Math.PI, color: M2_COLORS.tin, node: M2_NODES.chute });
    cyl.add({ x: mouth.x + 0.13, y: top + 1.4, z: 0.3, sx: 0.11, sy: 0.6, sz: 0.11, color: M2_COLORS.steel, node: M2_NODES.chute });
    box.add({ x: mouth.x + 0.13, y: top + 1.72, z: 0.3, sx: 0.18, sy: 0.09, sz: 0.18, color: M2_COLORS.steelDark, node: M2_NODES.chute });
    box.add({ x: mouth.x, y: top + 1.34, z: 0.3, sx: 0.52, sy: 0.045, sz: 0.045, color: M2_COLORS.hazard, node: M2_NODES.chute });
    box.add({ x: mouth.x, y: top + 0.99, z: 0.3, sx: 0.22, sy: 0.02, sz: 0.22, color: M2_COLORS.steelDark, node: M2_NODES.chute });
  }

  function buildPulley(box, cyl) {
    const wallX = 3.9;
    box.add({ x: wallX, y: 2.35, z: 0.35, sx: 0.1, sy: 0.56, sz: 0.56, color: M2_COLORS.steelDark, node: M2_NODES.pulley });
    box.add({ x: wallX - 0.12, y: 2.35, z: 0.35, sx: 0.14, sy: 0.1, sz: 0.1, color: M2_COLORS.steel, node: M2_NODES.pulley });
    cyl.add({ x: wallX - 0.24, y: 2.35, z: 0.35, sx: 0.62, sy: 0.07, sz: 0.62, rz: Math.PI / 2, color: M2_COLORS.brass, node: M2_NODES.pulley, dynamic: true, spin: "y", spinSpeed: 2.2 });
    cyl.add({ x: wallX - 0.29, y: 2.35, z: 0.35, sx: 0.16, sy: 0.12, sz: 0.16, rz: Math.PI / 2, color: M2_COLORS.steel, node: M2_NODES.pulley });
  }

  function buildSecondLine(box, cyl) {
    const z = 2.4;
    const x = 1.4;
    box.add({ x, y: 0.93, z, sx: 2.0, sy: 0.07, sz: 0.5, color: M2_COLORS.wood, node: M2_NODES.secondLine });
    for (const dx of [-0.9, 0.9]) {
      for (const dz of [-0.19, 0.19]) {
        box.add({ x: x + dx, y: 0.455, z: z + dz, sx: 0.07, sy: 0.86, sz: 0.07, color: M2_COLORS.steelDark, node: M2_NODES.secondLine });
      }
    }
    for (const dz of [-0.22, 0.22]) {
      box.add({ x, y: 1.0, z: z + dz, sx: 1.9, sy: 0.045, sz: 0.028, color: M2_COLORS.steel, node: M2_NODES.secondLine });
    }
    const beltMaterial = makeBeltMaterial(6);
    const belt = new THREE.Mesh(MAT.box(1.86, 0.028, 0.34), beltMaterial.material);
    belt.position.set(x, 1.0, z);
    belt.visible = false;
    belt.raycast = () => {};
    scene.add(belt);
    M2.belts.second = { mesh: belt, texture: beltMaterial.texture };
    for (let i = 0; i < 3; i += 1) {
      box.add({
        x: 0.6,
        y: 1.114,
        z,
        sx: 0.18,
        sy: 0.18,
        sz: 0.18,
        color: M2_COLORS.wood,
        node: M2_NODES.secondLine,
        dynamic: true,
        travel: { axis: "x", from: 0.5, to: 2.3, speed: 0.17 },
        phase: i / 3,
      });
    }
    cyl.add({ x: 0.5, y: 1.02, z, sx: 0.08, sy: 0.34, sz: 0.08, rx: Math.PI / 2, color: M2_COLORS.steel, node: M2_NODES.secondLine, dynamic: true, spin: "y", spinSpeed: 3.6 });
    cyl.add({ x: 2.3, y: 1.02, z, sx: 0.08, sy: 0.34, sz: 0.08, rx: Math.PI / 2, color: M2_COLORS.steel, node: M2_NODES.secondLine, dynamic: true, spin: "y", spinSpeed: 3.6 });
  }

  function buildDetectors(box, cyl, torus) {
    const top = tableTop();
    const stations = worldStations();
    /* foil magnet hanging above the tear pad */
    cyl.add({ x: stations.tearPad.x, y: 3.2, z: 0.34, sx: 0.03, sy: 1.55, sz: 0.03, color: M2_COLORS.steelDark, node: M2_NODES.magnet });
    M3.magnetEntry = torus.add({
      x: stations.tearPad.x,
      y: 2.42,
      z: 0.34,
      sx: 0.34,
      sy: 0.34,
      sz: 0.34,
      rx: Math.PI / 2,
      color: M2_COLORS.brass,
      node: M2_NODES.magnet,
      dynamic: true,
      spin: "y",
      spinSpeed: 0.7,
    });
    box.add({ x: stations.tearPad.x - 0.13, y: 2.29, z: 0.34, sx: 0.07, sy: 0.13, sz: 0.07, color: M2_COLORS.tin, node: M2_NODES.magnet });
    box.add({ x: stations.tearPad.x + 0.13, y: 2.29, z: 0.34, sx: 0.07, sy: 0.13, sz: 0.07, color: M2_COLORS.tin, node: M2_NODES.magnet });
    /* ratchet oil can on the press base */
    M3.ratchetEntry = cyl.add({
      x: 2.72,
      y: top + 0.16,
      z: -0.18,
      sx: 0.16,
      sy: 0.2,
      sz: 0.16,
      color: M2_COLORS.red,
      node: M2_NODES.ratchet,
      dynamic: true,
      spin: "y",
      spinSpeed: 0,
    });
    box.add({ x: 2.72, y: top + 0.29, z: -0.18, sx: 0.07, sy: 0.06, sz: 0.07, color: M2_COLORS.brass, node: M2_NODES.ratchet });
    box.add({ x: 2.72, y: top + 0.31, z: -0.26, sx: 0.022, sy: 0.022, sz: 0.16, color: M2_COLORS.brass, node: M2_NODES.ratchet });
    /* X-ray lamp clamped to the press stack */
    cyl.add({ x: 2.5, y: top + 1.18, z: 0.2, sx: 0.05, sy: 0.36, sz: 0.05, color: M2_COLORS.steelDark, node: M2_NODES.xray });
    box.add({ x: 2.42, y: top + 1.34, z: 0.2, sx: 0.13, sy: 0.07, sz: 0.13, color: M2_COLORS.steel, node: M2_NODES.xray });
    box.add({ x: 2.38, y: top + 1.28, z: 0.2, sx: 0.2, sy: 0.18, sz: 0.2, color: M2_COLORS.steelDark, node: M2_NODES.xray });
    box.add({ x: 2.38, y: top + 1.6, z: 0.2, sx: 0.09, sy: 0.09, sz: 0.09, color: 0xdcecff, node: M2_NODES.xray });
    M2.xrayGlow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: MAT.texture("glow"),
        color: 0xa9d2ff,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        opacity: 0.85,
      })
    );
    M2.xrayGlow.position.set(2.38, top + 1.6, 0.2);
    M2.xrayGlow.scale.set(1.5, 1.5, 1);
    M2.xrayGlow.visible = false;
    scene.add(M2.xrayGlow);

    /* M3 inspection scanner: a broad cool glow that sweeps over the tear pad /
     * inspection tray while the X-Ray lamp is owned in challenge 3. */
    M3.xraySweep = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: MAT.texture("glow"),
        color: 0x9fc8ff,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        opacity: 0,
      })
    );
    M3.xraySweep.position.set(stations.tearPad.x, top + 0.5, stations.tearPad.z);
    M3.xraySweep.scale.set(2.2, 1.1, 1);
    M3.xraySweep.visible = false;
    scene.add(M3.xraySweep);
  }

  function buildIndicators() {
    const top = tableTop();
    const stations = worldStations();
    const material = new THREE.MeshBasicMaterial({ color: 0x7dffa8 });
    const kit = createKit(MAT.sphere(0.5, 8), 6, "m2-indicators", material);
    kit.add({ x: -0.47, y: top + 0.16, z: 0.36, sx: 0.06, sy: 0.06, sz: 0.06, color: 0x7dffa8, node: M2_NODES.conveyor });
    kit.add({ x: 0.95, y: top + 0.29, z: 0.38, sx: 0.06, sy: 0.06, sz: 0.06, color: 0x7dffa8, node: M2_NODES.winder });
    kit.add({ x: stations.press.x + 0.1, y: top + 0.95, z: 0.34, sx: 0.07, sy: 0.07, sz: 0.07, color: 0xffd76a, node: M2_NODES.chute });
    kit.add({ x: 3.78, y: 1.98, z: 0.35, sx: 0.06, sy: 0.06, sz: 0.06, color: 0x7dffa8, node: M2_NODES.pulley });
    kit.add({ x: 2.32, y: 1.012, z: 2.4, sx: 0.06, sy: 0.06, sz: 0.06, color: 0x7dffa8, node: M2_NODES.secondLine });
    M2.kits.indicators = kit;
    return kit;
  }

  /* Small floating "AUTO" badges mark the automated stations (GDD section 4.4).
   * Sprites (not meshes) keep the mesh budget intact; three of them, one per
   * T2 machine group, fade in only when the node is owned. */
  function buildAutoBadges() {
    const texture = MAT.canvasTexture(160, 56, (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = "rgba(10,12,16,0.72)";
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = "rgba(255,215,106,0.9)";
      ctx.lineWidth = 3;
      ctx.strokeRect(3, 3, w - 6, h - 6);
      ctx.fillStyle = "#ffd76a";
      ctx.font = "700 30px 'Segoe UI', system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("AUTO", w / 2, h / 2 + 11);
    });
    const top = tableTop();
    const stations = worldStations();
    const specs = [
      { id: M2_NODES.conveyor, x: -1.0, y: top + 0.52, z: 0.36 },
      { id: M2_NODES.winder, x: 0.95, y: top + 0.62, z: 0.38 },
      { id: M2_NODES.chute, x: stations.press.x, y: top + 1.35, z: 0.34 },
    ];
    for (const spec of specs) {
      const material = new THREE.SpriteMaterial({
        map: texture,
        color: 0xffffff,
        transparent: true,
        depthWrite: false,
        opacity: 0.92,
      });
      const sprite = new THREE.Sprite(material);
      sprite.position.set(spec.x, spec.y, spec.z);
      sprite.scale.set(0.3, 0.105, 1);
      sprite.visible = false;
      sprite.renderOrder = 5;
      scene.add(sprite);
      M2.badges[spec.id] = sprite;
    }
  }

  function buildM2() {
    if (M2.built || !scene) return;
    M2.built = true;
    M2.kits.box = createKit(MAT.box(1, 1, 1), 90, "m2-boxkit");
    M2.kits.cyl = createKit(MAT.cylinder(0.5, 0.5, 1, 12), 40, "m2-cylkit");
    M2.kits.cone = createKit(new THREE.ConeGeometry(0.5, 1, 12), 8, "m2-conekit");
    M2.kits.torus = createKit(new THREE.TorusGeometry(0.5, 0.14, 8, 18), 8, "m2-toruskit");
    buildToolRack(M2.kits.box, M2.kits.cyl);
    buildConveyor(M2.kits.box, M2.kits.cyl);
    buildWinder(M2.kits.box, M2.kits.cyl);
    buildChute(M2.kits.box, M2.kits.cyl, M2.kits.cone);
    buildPulley(M2.kits.box, M2.kits.cyl);
    buildSecondLine(M2.kits.box, M2.kits.cyl);
    buildDetectors(M2.kits.box, M2.kits.cyl, M2.kits.torus);
    if (!M2.kits.indicators) M2.kits.indicators = buildIndicators();
    buildAutoBadges();
    for (const key of ["box", "cyl", "cone", "torus", "indicators"]) {
      if (M2.kits[key]) M2.kits[key].applyNodes();
    }
  }

  function setAutomation(state) {
    if (!built) return false;
    const nodes = state && state.data && Array.isArray(state.data.nodes) ? state.data.nodes : [];
    let any = false;
    for (const key of Object.keys(M2_NODES)) {
      const nodeId = M2_NODES[key];
      const on = nodes.indexOf(nodeId) >= 0;
      M2.flags[nodeId] = on;
      if (on) any = true;
    }
    if (!M2.built) buildM2();
    for (const key of ["box", "cyl", "cone", "torus", "indicators"]) {
      const kit = M2.kits[key];
      if (kit) kit.applyNodes();
    }
    if (M2.belts.conveyor) M2.belts.conveyor.mesh.visible = !!M2.flags[M2_NODES.conveyor];
    if (M2.belts.second) M2.belts.second.mesh.visible = !!M2.flags[M2_NODES.secondLine];
    if (M2.xrayGlow) M2.xrayGlow.visible = !!M2.flags[M2_NODES.xray];
    for (const nodeId of Object.keys(M2.badges)) {
      M2.badges[nodeId].visible = !!M2.flags[nodeId];
    }
    M2.any = any;
    return true;
  }

  function getAutomationState() {
    const state = {};
    for (const key of Object.keys(M2_NODES)) {
      state[key] = !!M2.flags[M2_NODES[key]];
    }
    state.built = M2.built;
    state.speed = M2.speed;
    return state;
  }

  function updateM2(dt) {
    /* delayed peel / staged actions survive pause-free frame stepping */
    for (let i = M2.delayed.length - 1; i >= 0; i -= 1) {
      const timer = M2.delayed[i];
      timer.left -= dt * 1000;
      if (timer.left > 0) continue;
      M2.delayed.splice(i, 1);
      try {
        timer.fn();
      } catch (error) {
        /* a late callback must never break the frame loop */
      }
    }
    if (!M2.built) return;
    M2.elapsed += dt;
    /* M3 line pause: while the golden wrapper is on the line every automation
     * animation slows to a crawl (the dim/beam is scene/fx, no tweens). */
    const lineScale = M3.lineScale;
    M2.lineElapsed += dt * lineScale;
    const top = tableTop();
    const stations = worldStations();
    if (M2.belts.conveyor && M2.belts.conveyor.mesh.visible) {
      const texture = M2.belts.conveyor.texture;
      texture.offset.x = (texture.offset.x - dt * 0.36 * lineScale) % 1;
    }
    if (M2.belts.second && M2.belts.second.mesh.visible) {
      const texture = M2.belts.second.texture;
      texture.offset.x = (texture.offset.x - dt * 0.28 * lineScale) % 1;
    }
    if (M2.xrayGlow && M2.xrayGlow.visible) {
      M2.xrayGlow.material.opacity = 0.55 + Math.sin(M2.elapsed * 4.2) * 0.22;
    }
    if (M2.flags[M2_NODES.chute]) {
      M2.chuteTimer += dt * (M3.goldenActive ? 0.2 : 1);
      if (M2.chuteTimer > 1.5) {
        M2.chuteTimer = 0;
        if (GW.world.fx && GW.world.fx.burst) {
          GW.world.fx.burst("glint", new THREE.Vector3(stations.press.x, top + 0.55, 0.34), 3);
        }
      }
    }
    /* AUTO badges bob gently so the automated stations read at a glance; they
     * switch off while the golden wrapper pauses the line. */
    for (const nodeId of Object.keys(M2.badges)) {
      const badge = M2.badges[nodeId];
      const on = !!M2.flags[nodeId] && !M3.goldenActive;
      badge.visible = on;
      if (!on) continue;
      badge.position.y += Math.sin(M2.elapsed * 2.2 + badge.position.x) * 0.0004;
      badge.material.opacity = 0.8 + Math.sin(M2.elapsed * 3.1 + badge.position.z) * 0.12;
    }
    /* auto chute: an occasional idle press stamp sells the automated line
     * (skipped while the golden wrapper pauses the line) */
    if (M2.flags[M2_NODES.chute] && !M3.goldenActive && rig.pressState === "idle" && !isBusy()) {
      M2.autoStampTimer += dt;
      if (M2.autoStampTimer > 3.6) {
        M2.autoStampTimer = 0;
        const guard = () => rig.pressState === "idle";
        tween(
          280,
          (k) => {
            if (guard()) pressPiston.position.y = -PISTON_TRAVEL * Math.sin(Math.PI * Math.min(1, k));
          },
          () => {
            if (guard()) pressPiston.position.y = 0;
          },
          "linear"
        );
      }
    } else {
      M2.autoStampTimer = 0;
    }
    updateDetectors(dt, top, stations);
    for (const key of ["box", "cyl", "cone", "torus", "indicators"]) {
      const kit = M2.kits[key];
      if (kit) kit.flushDynamic(dt * lineScale);
    }
  }

  function scaled(ms) {
    return Math.max(90, ms * M2.speed);
  }

  function setActionSpeed(mult) {
    const value = typeof mult === "number" && isFinite(mult) && mult > 0 ? mult : 1;
    M2.speed = clamp(value, 0.25, 1.5);
    return M2.speed;
  }

  function eatChocolate(index) {
    const bar = bars[index];
    if (!bar || (bar.state !== "dropped" && bar.state !== "torn")) return false;
    bar.state = "eaten";
    rig.barStates[index] = "eaten";
    const start = bar.mesh.position.clone();
    const camera = GW.world.camera;
    const target = start.clone();
    if (camera) {
      target.copy(camera.position);
      target.add(new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).multiplyScalar(0.55));
      target.y -= 0.08;
    }
    tween(
      scaled(T.eatMs),
      (k) => {
        bar.mesh.position.lerpVectors(start, target, k);
        bar.mesh.position.y += Math.sin(Math.PI * k) * 0.1;
        bar.mesh.scale.setScalar(1 - k * 0.8);
        bar.mesh.rotation.z = k * 2.4;
      },
      () => {
        bar.mesh.visible = false;
        bar.mesh.scale.setScalar(1);
        bar.mesh.rotation.set(0, 0, 0);
      },
      "outCubic"
    );
    if (GW.world.fx) GW.world.fx.burst("sparkle", start, 7);
    return true;
  }

  function peelTray() {
    if (!built || rig.trayState !== "onTable") return false;
    const targets = [];
    for (let i = 0; i < bars.length; i += 1) {
      if (bars[i].state === "wrapped" || bars[i].state === "picked") targets.push(i);
    }
    if (!targets.length) return false;
    for (const index of targets) {
      if (bars[index].state === "wrapped") pickBar(index);
    }
    if (GW.world.fx) {
      const stations = worldStations();
      GW.world.fx.burst("foil", new THREE.Vector3(stations.tearPad.x, tableTop() + 0.3, stations.tearPad.z), 8);
    }
    const pickMs = scaled(T.pickMs);
    const tearMs = scaled(T.tearMs);
    later(pickMs * 0.85, () => {
      for (const index of targets) {
        if (bars[index].state === "picked") tearBar(index);
      }
    });
    later(pickMs * 0.85 + tearMs * 0.9, () => {
      for (const index of targets) {
        if (bars[index].state === "torn") dropChocolate(index);
      }
    });
    return true;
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
    buildM2();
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
    const pulse = 0.5 + 0.5 * Math.sin(elapsed * 2.6);
    golden.rotation.y += dt * 1.15;
    golden.position.y = M3.goldenBaseY + Math.sin(elapsed * 2.2) * 0.022;
    golden.scale.setScalar(1 + pulse * 0.07);
    if (goldenGlow) {
      goldenGlow.material.opacity = 0.3 + pulse * 0.22;
      const glowScale = 0.34 + pulse * 0.16;
      goldenGlow.scale.set(glowScale, glowScale, 1);
    }
    if (goldenHalo) {
      goldenHalo.material.opacity = 0.05 + pulse * 0.09;
      const haloScale = 0.75 + pulse * 0.3;
      goldenHalo.scale.set(haloScale, haloScale, 1);
    }
  }

  /* ------------------------------------------------------------------ *
   * six actions
   * ------------------------------------------------------------------ */

  function openCrate() {
    if (!built || rig.lidOpen || rig.lidOpening) return false;
    rig.lidOpening = true;
    if (GW.world.fx) {
      /* a crowbar makes a noisier, bigger pry: more wood chips */
      const chips = M2.flags[M2_NODES.crowbar] ? 22 : 14;
      GW.world.fx.burst("woodchips", new THREE.Vector3(crate.position.x, crate.position.y + CRATE.h, crate.position.z), chips);
    }
    tween(
      scaled(T.pryMs),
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
      scaled(T.liftMs),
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
      scaled(T.pickMs),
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
      GW.world.fx.burst("sparkle", bar.mesh.position, M2.flags[M2_NODES.tongs] ? 7 : 4);
      if (M2.flags[M2_NODES.peeler]) GW.world.fx.burst("glint", bar.mesh.position, 3);
    }
    /* tiny settle bounce on the pad */
    tmpStart.copy(bar.mesh.position);
    tween(
      scaled(T.tearMs),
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
    const duration = scaled(380);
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
          const barState = bars[i].state;
          if (barState === "dropped" || barState === "torn" || barState === "picked") {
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
    M2.delayed.length = 0;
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
      bar.mesh.scale.setScalar(1);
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

  /* ------------------------------------------------------------------ *
   * M3 inspection / golden-wrapper presentation
   * ------------------------------------------------------------------ */

  function updateM3(dt, state, events) {
    const data = state && state.data ? state.data : null;
    const ended = !!(state && state.ended);
    M3.inspecting = !!(data && data.challenge === 3 && !ended);
    M3.goldenActive = !!(data && data.huntGolden === 1 && !ended);
    M3.lineScale = M3.goldenActive ? 0.12 : 1;
    if (events && events.length) {
      for (const event of events) {
        if (!event || !event.type) continue;
        if (event.type === "goldenSpawn") {
          if (golden && !golden.visible) spawnGolden(state);
        } else if (event.type === "goldenClaimed") {
          if (golden && golden.visible) goldenBurst();
        }
      }
    }
  }

  /* T3 detector presentation: they only come alive once the inspection line is
   * running (challenge 3) and show visible scanning/attraction behaviour. */
  function updateDetectors(dt, top, stations) {
    if (M3.magnetEntry) M3.magnetEntry.spinSpeed = M3.inspecting ? 3.4 : 0.7;
    if (M3.ratchetEntry) M3.ratchetEntry.spinSpeed = M3.inspecting && M2.flags[M2_NODES.ratchet] ? 1.8 : 0;
    if (M3.xraySweep) {
      if (M3.inspecting && M2.flags[M2_NODES.xray]) {
        M3.xraySweep.visible = true;
        const sweep = Math.sin(M2.elapsed * 0.9);
        M3.xraySweep.position.set(
          stations.tearPad.x + sweep * 0.55,
          top + (M3.goldenActive ? 0.62 : 0.5),
          stations.tearPad.z + 0.08
        );
        M3.xraySweep.material.opacity = 0.2 + Math.abs(Math.sin(M2.elapsed * 5.2)) * 0.12;
      } else {
        M3.xraySweep.visible = false;
      }
    }
    if (!M3.inspecting) {
      M3.detectorTimer = 0;
      M3.ratchetTimer = 0;
      M3.tongsTimer = 0;
      return;
    }
    const fx = GW.world.fx;
    if (M2.flags[M2_NODES.magnet]) {
      M3.detectorTimer += dt;
      if (M3.detectorTimer > 1.5) {
        M3.detectorTimer = 0;
        if (fx) fx.burst("goldRise", new THREE.Vector3(stations.tearPad.x, top + 0.3, stations.tearPad.z), 2);
      }
    }
    if (M2.flags[M2_NODES.ratchet]) {
      M3.ratchetTimer += dt;
      if (M3.ratchetTimer > 2.2) {
        M3.ratchetTimer = 0;
        if (fx) fx.burst("glint", new THREE.Vector3(2.72, top + 0.34, -0.18), 2);
      }
    }
    if (M2.flags[M2_NODES.goldenTongs]) {
      M3.tongsTimer += dt;
      if (M3.tongsTimer > 2.8) {
        M3.tongsTimer = 0;
        if (fx) fx.burst("sparkle", new THREE.Vector3(3.4, 1.65, 2.9), 2);
      }
    }
  }

  function update(dt, state, events) {
    if (!built) return;
    elapsed += dt;
    const dtMs = dt * 1000;
    updateM3(dt, state, events);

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
    updateM2(dt);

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
      actionSpeed: M2.speed,
      automation: getAutomationState(),
      golden: {
        visible: !!(golden && golden.visible),
        active: M3.goldenActive,
        inspecting: M3.inspecting,
        lineScale: M3.lineScale,
      },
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
    /* Deliberately RAW: interaction.js applies GW.core.actionDuration (gloves /
     * Sugar Rush) once when it builds its input lock. World tweens are scaled
     * separately through setActionSpeed(mult) so both stay in sync without
     * double scaling. */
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
    if (!built || !golden) return false;
    if (golden.visible) return false;
    /* Safe inspection position: centre of the lifted chocolate tray if one is
     * on the table, otherwise hovering just above the tear pad. Both are free
     * crosshair targets from the walkable near side of the table (< 2.4 m). */
    const stations = worldStations();
    if (tray && tray.visible && rig.trayState === "onTable") {
      barSlotWorld(1, tmpVector);
      golden.position.set(tmpVector.x, tmpVector.y + 0.05, tmpVector.z);
    } else {
      golden.position.set(stations.tearPad.x, tableTop() + 0.1, stations.tearPad.z + 0.02);
    }
    M3.goldenBaseY = golden.position.y;
    golden.visible = true;
    golden.rotation.set(0, 0, 0);
    golden.scale.setScalar(1);
    if (golden.userData.outline) golden.userData.outline.visible = false;
    if (GW.world.fx) {
      if (GW.world.fx.goldenBeam) GW.world.fx.goldenBeam(golden.position);
      if (GW.world.fx.burst) GW.world.fx.burst("goldRise", golden.position, 8);
    }
    return true;
  }

  function setGoldenHighlight(on) {
    return setHighlight(golden, on);
  }

  function clearGolden() {
    if (!golden) return;
    golden.visible = false;
    if (golden.userData.outline) golden.userData.outline.visible = false;
    golden.position.set(0, -5, 0);
    golden.scale.setScalar(1);
    M3.goldenBaseY = 0;
    if (GW.world.fx && GW.world.fx.clearGolden) GW.world.fx.clearGolden();
  }

  /* Claim / end-page particle burst hook (visual only, state is core/boot-owned).
   * Safe to call twice or from interaction right after GW.core.claimGolden ok. */
  function goldenBurst() {
    if (!built || !golden) return false;
    const position = golden.visible ? golden.position.clone() : new THREE.Vector3(worldStations().tearPad.x, tableTop() + 0.12, worldStations().tearPad.z);
    if (GW.world.fx && GW.world.fx.goldenBurst) GW.world.fx.goldenBurst(position);
    clearGolden();
    return true;
  }

  function getGoldenPosition() {
    if (!golden || !golden.visible) return null;
    return { x: golden.position.x, y: golden.position.y, z: golden.position.z };
  }

  function isGoldenActive() {
    return !!(M3.goldenActive && golden && golden.visible);
  }

  function getInspectionState() {
    return {
      inspecting: M3.inspecting,
      goldenActive: M3.goldenActive,
      lineScale: M3.lineScale,
      goldenVisible: !!(golden && golden.visible),
      goldenPosition: getGoldenPosition(),
      beamActive: !!(GW.world.fx && GW.world.fx.isGoldenBeamActive && GW.world.fx.isGoldenBeamActive()),
      dim: GW.world.refs && GW.world.refs.inspection ? GW.world.refs.inspection.dim : 1,
    };
  }

  /* M2 hook (kept for compatibility): the owned-node visuals live in setAutomation. */
  GW.world.objects = {
    init(state) {
      buildRig();
      if (state) setAutomation(state);
    },
    reset(state) {
      buildRig();
      if (!built) return;
      resetRig();
      clearGolden();
      M3.inspecting = false;
      M3.goldenActive = false;
      M3.lineScale = 1;
      M2.lineElapsed = 0;
      if (GW.world.fx && GW.world.fx.clearGolden) GW.world.fx.clearGolden();
      if (state) setAutomation(state);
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
    eatChocolate,
    peelTray,
    setActionSpeed,
    getAutomationState,
    spawnGolden,
    clearGolden,
    setGoldenHighlight,
    goldenBurst,
    isGoldenActive,
    getGoldenPosition,
    getInspectionState,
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
    getActionSpeed() {
      return M2.speed;
    },
    isAutomationNode(nodeId) {
      return !!M2.flags[nodeId];
    },
    getGoldenState() {
      return {
        visible: !!(golden && golden.visible),
        active: !!(M3.goldenActive && golden && golden.visible),
        inspecting: M3.inspecting,
        position: getGoldenPosition(),
      };
    },
    isBuilt() {
      return built;
    },
  };
})();
