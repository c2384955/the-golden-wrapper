/* OWNER: world-scene-dev — v0.7.2 owned-node automation visuals only.
 *
 * The old manual crate/pallet/tray/bars/press/tear-pad/golden rig lived here in
 * M1-M3; v0.7 moved every manual visual into `src/world/pile.js` (GW.world.rig)
 * per docs/09 §3.2. What remains here is the automation presentation layer,
 * kept visually and behaviourally as it was, just re-anchored for the v0.7.2
 * 15x10x5 warehouse and the new 8.4x1.6 table (docs/12 §1.2 / §6.2):
 *
 *   - tool rack on the north wall x~3.9 (T1 tools, incl. the v0.7 box-stack node)
 *   - conveyor belt + winder on the table's east storage bay at z=1.25
 *   - auto chute over the table press (-0.55, 0.60)
 *   - turbo pulley on the east wall at x=7.35
 *   - second line on the floor north of the table at (2.2, 3.2)
 *   - T3 foil magnet / ratchet oil / X-ray lamp / golden tongs detectors
 *     above the tray and press stations
 *   - AUTO badges + status indicator lights + scrolling belt textures
 *
 * Behaviour, rates and stock are untouched (autoRates/autoMultipliers still
 * come from GW.TUNING); this module only animates. Public API (interaction and
 * core own the rules):
 *   objects.init(state) / reset(state) / update(dt, state, events)
 *   objects.setAutomation(state) / getAutomationState() / isAutomationNode(id)
 *   objects.getInspectionState()   -> {inspecting, goldenActive, lineScale}
 *   objects.getInteractables()     -> [] (manual targets are rig-owned now)
 *   objects.isBusy()               -> false (the automation layer never tweens)
 */
(() => {
  const GW = window.GW;
  GW.world = GW.world || {};
  const MAT = GW.world.materials;

  /* ------------------------------------------------------------------ *
   * M2/M3 owned-node visual state
   * ------------------------------------------------------------------ */

  const M2 = {
    built: false,
    flags: Object.create(null),
    kits: Object.create(null),
    belts: Object.create(null),
    badges: Object.create(null),
    xrayGlow: null,
    elapsed: 0,
    lineElapsed: 0,
    chuteTimer: 0,
    autoStampTimer: 0,
    speed: 1,
    scene: null,
  };

  /* M3 inspection/golden presentation: `lineScale` slows every automation
   * animation while a golden wrapper is on the line. Dim/beam effects live in
   * scene/fx and are per-frame lerps, never world tweens. */
  const M3 = {
    inspecting: false,
    goldenActive: false,
    lineScale: 1,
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
    stack: "t1-stack",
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

  const dummy = new THREE.Object3D();

  /* v0.7.2 automation anchors (docs/12 §6.2). The conveyors/winder sit on the
   * table's east storage bay at z=1.25 (clear of the box stations and the tear
   * pad at z=0.95); the chute hangs over the press; the pulley is on the east
   * wall at x=7.35; the second line stands on the floor at (2.2, 3.2). */
  const ANCHOR = {
    conveyor: { x: 3.05, z: 1.25 },
    winder: { x: 4.62, z: 1.25 },
    chute: { x: -0.55, z: 0.6 },
    pulley: { wallX: 7.35, y: 2.35, z: 0.4 },
    secondLine: { x: 2.2, z: 3.2 },
    toolRack: { x: 3.9, wallZ: 4.94 },
  };

  function tableTop() {
    return typeof GW.world.tableTopY === "number" ? GW.world.tableTopY : 0.95;
  }

  function stations() {
    return (
      GW.world.stations || {
        tray: { x: -1.75, z: 0.45 },
        press: { x: -0.55, z: 0.6 },
        pile: { x: -7.005, z: -3.0 },
      }
    );
  }

  function instanceMatrix(mesh, index, x, y, z, sx, sy, sz) {
    dummy.position.set(x, y, z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    mesh.setMatrixAt(index, dummy.matrix);
  }

  /* ------------------------------------------------------------------ *
   * instanced kit: pools of box/cyl/cone/torus primitives with per-instance
   * colour and per-node visibility (one draw call per primitive type)
   * ------------------------------------------------------------------ */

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
        scale: new THREE.Vector3(
          opts.sx == null ? 0.1 : opts.sx,
          opts.sy == null ? 0.1 : opts.sy,
          opts.sz == null ? 0.1 : opts.sz
        ),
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
          const progress = (((M2.lineElapsed * travel.speed + entry.phase) % 1) + 1) % 1;
          entry.position[travel.axis] = travel.from + (travel.to - travel.from) * progress;
        }
        writeEntry(entry, i);
        touched = true;
      }
      if (touched) mesh.instanceMatrix.needsUpdate = true;
    }

    function applyNodes() {
      for (const entry of entries) entry.visible = !entry.node || !!M2.flags[entry.node];
      flush();
    }

    M2.scene.add(mesh);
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

  /* ------------------------------------------------------------------ *
   * static automation props (all gated per node)
   * ------------------------------------------------------------------ */

  function buildToolRack(box, cyl) {
    const wallZ = ANCHOR.toolRack.wallZ;
    const cx = ANCHOR.toolRack.x;
    /* rack backing always visible, tools gated per node */
    box.add({ x: cx, y: 1.66, z: wallZ, sx: 1.78, sy: 0.92, sz: 0.045, color: M2_COLORS.woodDark });
    for (const x of [-0.62, -0.31, 0, 0.31, 0.62]) {
      box.add({ x: cx + x, y: 1.98, z: wallZ - 0.035, sx: 0.018, sy: 0.09, sz: 0.02, color: M2_COLORS.steel });
    }
    /* crowbar */
    box.add({ x: cx - 0.55, y: 1.52, z: wallZ - 0.07, sx: 0.73, sy: 0.038, sz: 0.022, rz: 0.07, color: M2_COLORS.red, node: M2_NODES.crowbar });
    box.add({ x: cx - 0.9, y: 1.73, z: wallZ - 0.07, sx: 0.09, sy: 0.05, sz: 0.026, rz: 0.6, color: M2_COLORS.red, node: M2_NODES.crowbar });
    /* tongs */
    for (const lean of [-0.1, 0.1]) {
      box.add({ x: cx - 0.2 + lean * 0.28, y: 1.54, z: wallZ - 0.07, sx: 0.02, sy: 0.36, sz: 0.02, rz: lean, color: M2_COLORS.steel, node: M2_NODES.tongs });
    }
    box.add({ x: cx - 0.2, y: 1.74, z: wallZ - 0.075, sx: 0.05, sy: 0.05, sz: 0.03, color: M2_COLORS.steelDark, node: M2_NODES.tongs });
    /* peeler drum */
    cyl.add({ x: cx + 0.12, y: 1.55, z: wallZ - 0.07, sx: 0.11, sy: 0.2, sz: 0.11, rz: Math.PI / 2, color: M2_COLORS.brass, node: M2_NODES.peeler });
    box.add({ x: cx + 0.12, y: 1.34, z: wallZ - 0.07, sx: 0.04, sy: 0.18, sz: 0.03, color: M2_COLORS.wood, node: M2_NODES.peeler });
    /* work gloves */
    box.add({ x: cx + 0.38, y: 1.76, z: wallZ - 0.065, sx: 0.1, sy: 0.17, sz: 0.025, color: M2_COLORS.leather, node: M2_NODES.gloves });
    box.add({ x: cx + 0.51, y: 1.76, z: wallZ - 0.065, sx: 0.1, sy: 0.17, sz: 0.025, color: M2_COLORS.leather, node: M2_NODES.gloves });
    /* v0.7 box-stack gadget (t1-stack): a small hopper with three box slots */
    box.add({ x: cx + 0.72, y: 1.45, z: wallZ - 0.07, sx: 0.3, sy: 0.1, sz: 0.16, color: M2_COLORS.wood, node: M2_NODES.stack });
    for (let i = 0; i < 3; i += 1) {
      box.add({
        x: cx + 0.72 - 0.09 + i * 0.09,
        y: 1.56 + i * 0.1,
        z: wallZ - 0.07,
        sx: 0.085,
        sy: 0.085,
        sz: 0.085,
        color: i === 0 ? M2_COLORS.brass : M2_COLORS.wood,
        node: M2_NODES.stack,
      });
    }
    /* golden tongs (T3) */
    for (const lean of [-0.08, 0.08]) {
      box.add({ x: cx + 0.55 + lean * 0.24, y: 1.5, z: wallZ - 0.07, sx: 0.026, sy: 0.3, sz: 0.022, rz: lean, color: M2_COLORS.brass, node: M2_NODES.goldenTongs });
    }
    box.add({ x: cx + 0.55, y: 1.66, z: wallZ - 0.075, sx: 0.055, sy: 0.055, sz: 0.03, color: 0xd9a23f, node: M2_NODES.goldenTongs });
  }

  function buildConveyor(box, cyl) {
    const top = tableTop();
    const railZ = ANCHOR.conveyor.z;
    const x = ANCHOR.conveyor.x;
    const beltMaterial = makeBeltMaterial(8);
    const belt = new THREE.Mesh(MAT.box(2.2, 0.028, 0.32), beltMaterial.material);
    belt.position.set(x, top + 0.085, railZ);
    belt.visible = false;
    belt.raycast = () => {};
    M2.scene.add(belt);
    M2.belts.conveyor = { mesh: belt, texture: beltMaterial.texture };
    for (const z of [railZ - 0.17, railZ + 0.17]) {
      box.add({ x, y: top + 0.095, z, sx: 2.2, sy: 0.05, sz: 0.03, color: M2_COLORS.steelDark, node: M2_NODES.conveyor });
    }
    for (const dx of [-1.04, 1.04]) {
      cyl.add({
        x: x + dx,
        y: top + 0.09,
        z: railZ,
        sx: 0.1,
        sy: 0.32,
        sz: 0.1,
        rx: Math.PI / 2,
        color: M2_COLORS.steel,
        node: M2_NODES.conveyor,
        dynamic: true,
        spin: "y",
        spinSpeed: 4.2,
      });
    }
    box.add({ x: x - 0.5, y: top + 0.208, z: railZ, sx: 0.22, sy: 0.22, sz: 0.22, color: M2_COLORS.wood, node: M2_NODES.conveyor, dynamic: true, travel: { axis: "x", from: x - 1.0, to: x + 1.0, speed: 0.2 }, phase: 0 });
    box.add({ x: x + 0.4, y: top + 0.208, z: railZ, sx: 0.22, sy: 0.22, sz: 0.22, color: M2_COLORS.wood, node: M2_NODES.conveyor, dynamic: true, travel: { axis: "x", from: x - 1.0, to: x + 1.0, speed: 0.2 }, phase: 0.5 });
  }

  function buildWinder(box, cyl) {
    const top = tableTop();
    const x = ANCHOR.winder.x;
    const z = ANCHOR.winder.z;
    box.add({ x, y: top + 0.13, z, sx: 0.44, sy: 0.22, sz: 0.2, color: M2_COLORS.steelDark, node: M2_NODES.winder });
    box.add({ x, y: top + 0.255, z, sx: 0.3, sy: 0.025, sz: 0.16, color: M2_COLORS.steel, node: M2_NODES.winder });
    for (const dx of [-0.12, 0.12]) {
      cyl.add({ x: x + dx, y: top + 0.2, z: z - 0.02, sx: 0.12, sy: 0.26, sz: 0.12, rz: Math.PI / 2, color: M2_COLORS.rubber, node: M2_NODES.winder, dynamic: true, spin: "y", spinSpeed: 7.5 });
    }
  }

  function buildChute(box, cyl, cone) {
    const top = tableTop();
    const mouth = stations().press || ANCHOR.chute;
    const z = mouth.z;
    cone.add({ x: mouth.x - 0.1, y: top + 1.16, z, sx: 0.5, sy: 0.4, sz: 0.5, rz: Math.PI, color: M2_COLORS.tin, node: M2_NODES.chute });
    cyl.add({ x: mouth.x + 0.13, y: top + 1.4, z, sx: 0.11, sy: 0.6, sz: 0.11, color: M2_COLORS.steel, node: M2_NODES.chute });
    box.add({ x: mouth.x + 0.13, y: top + 1.72, z, sx: 0.18, sy: 0.09, sz: 0.18, color: M2_COLORS.steelDark, node: M2_NODES.chute });
    box.add({ x: mouth.x - 0.1, y: top + 1.34, z, sx: 0.52, sy: 0.045, sz: 0.045, color: M2_COLORS.hazard, node: M2_NODES.chute });
    box.add({ x: mouth.x - 0.1, y: top + 0.99, z, sx: 0.22, sy: 0.02, sz: 0.22, color: M2_COLORS.steelDark, node: M2_NODES.chute });
  }

  function buildPulley(box, cyl) {
    const wallX = ANCHOR.pulley.wallX;
    const pulleyY = ANCHOR.pulley.y;
    const pulleyZ = ANCHOR.pulley.z;
    box.add({ x: wallX, y: pulleyY, z: pulleyZ, sx: 0.1, sy: 0.56, sz: 0.56, color: M2_COLORS.steelDark, node: M2_NODES.pulley });
    box.add({ x: wallX - 0.12, y: pulleyY, z: pulleyZ, sx: 0.14, sy: 0.1, sz: 0.1, color: M2_COLORS.steel, node: M2_NODES.pulley });
    cyl.add({ x: wallX - 0.24, y: pulleyY, z: pulleyZ, sx: 0.62, sy: 0.07, sz: 0.62, rz: Math.PI / 2, color: M2_COLORS.brass, node: M2_NODES.pulley, dynamic: true, spin: "y", spinSpeed: 2.2 });
    cyl.add({ x: wallX - 0.29, y: pulleyY, z: pulleyZ, sx: 0.16, sy: 0.12, sz: 0.16, rz: Math.PI / 2, color: M2_COLORS.steel, node: M2_NODES.pulley });
  }

  function buildSecondLine(box, cyl) {
    const z = ANCHOR.secondLine.z;
    const x = ANCHOR.secondLine.x;
    box.add({ x, y: 0.93, z, sx: 2.4, sy: 0.07, sz: 0.6, color: M2_COLORS.wood, node: M2_NODES.secondLine });
    for (const dx of [-1.1, 1.1]) {
      for (const dz of [-0.24, 0.24]) {
        box.add({ x: x + dx, y: 0.455, z: z + dz, sx: 0.07, sy: 0.86, sz: 0.07, color: M2_COLORS.steelDark, node: M2_NODES.secondLine });
      }
    }
    for (const dz of [-0.27, 0.27]) {
      box.add({ x, y: 1.0, z: z + dz, sx: 2.3, sy: 0.045, sz: 0.028, color: M2_COLORS.steel, node: M2_NODES.secondLine });
    }
    const beltMaterial = makeBeltMaterial(6);
    const belt = new THREE.Mesh(MAT.box(2.26, 0.028, 0.34), beltMaterial.material);
    belt.position.set(x, 1.0, z);
    belt.visible = false;
    belt.raycast = () => {};
    M2.scene.add(belt);
    M2.belts.second = { mesh: belt, texture: beltMaterial.texture };
    for (let i = 0; i < 3; i += 1) {
      box.add({
        x: x - 0.9,
        y: 1.114,
        z,
        sx: 0.18,
        sy: 0.18,
        sz: 0.18,
        color: M2_COLORS.wood,
        node: M2_NODES.secondLine,
        dynamic: true,
        travel: { axis: "x", from: x - 1.0, to: x + 1.0, speed: 0.17 },
        phase: i / 3,
      });
    }
    cyl.add({ x: x - 1.0, y: 1.02, z, sx: 0.08, sy: 0.34, sz: 0.08, rx: Math.PI / 2, color: M2_COLORS.steel, node: M2_NODES.secondLine, dynamic: true, spin: "y", spinSpeed: 3.6 });
    cyl.add({ x: x + 1.0, y: 1.02, z, sx: 0.08, sy: 0.34, sz: 0.08, rx: Math.PI / 2, color: M2_COLORS.steel, node: M2_NODES.secondLine, dynamic: true, spin: "y", spinSpeed: 3.6 });
  }

  function buildDetectors(box, cyl, torus) {
    const top = tableTop();
    const spots = stations();
    const tray = spots.tray || { x: -1.75, z: 0.45 };
    const press = spots.press || ANCHOR.chute;

    /* foil magnet hanging above the tray station */
    cyl.add({ x: tray.x, y: 3.2, z: tray.z, sx: 0.03, sy: 1.55, sz: 0.03, color: M2_COLORS.steelDark, node: M2_NODES.magnet });
    M3.magnetEntry = torus.add({
      x: tray.x,
      y: 2.42,
      z: tray.z,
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
    box.add({ x: tray.x - 0.13, y: 2.29, z: tray.z, sx: 0.07, sy: 0.13, sz: 0.07, color: M2_COLORS.tin, node: M2_NODES.magnet });
    box.add({ x: tray.x + 0.13, y: 2.29, z: tray.z, sx: 0.07, sy: 0.13, sz: 0.07, color: M2_COLORS.tin, node: M2_NODES.magnet });

    /* ratchet oil can beside the press base */
    M3.ratchetEntry = cyl.add({
      x: press.x - 0.42,
      y: top + 0.16,
      z: press.z - 0.16,
      sx: 0.16,
      sy: 0.2,
      sz: 0.16,
      color: M2_COLORS.red,
      node: M2_NODES.ratchet,
      dynamic: true,
      spin: "y",
      spinSpeed: 0,
    });
    box.add({ x: press.x - 0.42, y: top + 0.29, z: press.z - 0.16, sx: 0.07, sy: 0.06, sz: 0.07, color: M2_COLORS.brass, node: M2_NODES.ratchet });
    box.add({ x: press.x - 0.42, y: top + 0.31, z: press.z - 0.24, sx: 0.022, sy: 0.022, sz: 0.16, color: M2_COLORS.brass, node: M2_NODES.ratchet });

    /* X-ray lamp clamped to the press column */
    cyl.add({ x: press.x - 0.05, y: top + 1.18, z: press.z - 0.26, sx: 0.05, sy: 0.36, sz: 0.05, color: M2_COLORS.steelDark, node: M2_NODES.xray });
    box.add({ x: press.x - 0.16, y: top + 1.34, z: press.z - 0.26, sx: 0.13, sy: 0.07, sz: 0.13, color: M2_COLORS.steel, node: M2_NODES.xray });
    box.add({ x: press.x - 0.22, y: top + 1.28, z: press.z - 0.26, sx: 0.2, sy: 0.18, sz: 0.2, color: M2_COLORS.steelDark, node: M2_NODES.xray });
    box.add({ x: press.x - 0.22, y: top + 1.6, z: press.z - 0.26, sx: 0.09, sy: 0.09, sz: 0.09, color: 0xdcecff, node: M2_NODES.xray });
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
    M2.xrayGlow.position.set(press.x - 0.22, top + 1.6, press.z - 0.26);
    M2.xrayGlow.scale.set(1.5, 1.5, 1);
    M2.xrayGlow.visible = false;
    M2.scene.add(M2.xrayGlow);

    /* M3 inspection scanner: a broad cool glow sweeping over the tray station */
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
    M3.xraySweep.position.set(tray.x, top + 0.5, tray.z);
    M3.xraySweep.scale.set(2.2, 1.1, 1);
    M3.xraySweep.visible = false;
    M2.scene.add(M3.xraySweep);
  }

  function buildIndicators() {
    const top = tableTop();
    const spots = stations();
    const press = spots.press || ANCHOR.chute;
    const material = new THREE.MeshBasicMaterial({ color: 0x7dffa8 });
    const kit = createKit(MAT.sphere(0.5, 8), 6, "m2-indicators", material);
    kit.add({ x: ANCHOR.conveyor.x + 0.98, y: top + 0.16, z: ANCHOR.conveyor.z, sx: 0.06, sy: 0.06, sz: 0.06, color: 0x7dffa8, node: M2_NODES.conveyor });
    kit.add({ x: ANCHOR.winder.x, y: top + 0.29, z: ANCHOR.winder.z, sx: 0.06, sy: 0.06, sz: 0.06, color: 0x7dffa8, node: M2_NODES.winder });
    kit.add({ x: press.x, y: top + 0.95, z: press.z, sx: 0.07, sy: 0.07, sz: 0.07, color: 0xffd76a, node: M2_NODES.chute });
    kit.add({ x: ANCHOR.pulley.wallX - 0.42, y: 1.98, z: ANCHOR.pulley.z, sx: 0.06, sy: 0.06, sz: 0.06, color: 0x7dffa8, node: M2_NODES.pulley });
    kit.add({ x: ANCHOR.secondLine.x + 1.02, y: 1.012, z: ANCHOR.secondLine.z, sx: 0.06, sy: 0.06, sz: 0.06, color: 0x7dffa8, node: M2_NODES.secondLine });
    M2.kits.indicators = kit;
    return kit;
  }

  /* Small floating "AUTO" badges mark the automated stations (GDD section 4.4).
   * Sprites (not meshes) keep the mesh budget intact. */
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
    const spots = stations();
    const press = spots.press || ANCHOR.chute;
    const specs = [
      { id: M2_NODES.conveyor, x: ANCHOR.conveyor.x, y: top + 0.52, z: ANCHOR.conveyor.z },
      { id: M2_NODES.winder, x: ANCHOR.winder.x, y: top + 0.62, z: ANCHOR.winder.z },
      { id: M2_NODES.chute, x: press.x, y: top + 1.35, z: press.z },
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
      M2.scene.add(sprite);
      M2.badges[spec.id] = sprite;
    }
  }

  /* ------------------------------------------------------------------ *
   * build / node gating
   * ------------------------------------------------------------------ */

  function build() {
    if (M2.built || !M2.scene) return;
    M2.built = true;
    M2.kits.box = createKit(MAT.box(1, 1, 1), 56, "m2-boxkit");
    M2.kits.cyl = createKit(MAT.cylinder(0.5, 0.5, 1, 12), 16, "m2-cylkit");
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
    if (!M2.built) build();
    if (!M2.built) return false;
    const nodes = state && state.data && Array.isArray(state.data.nodes) ? state.data.nodes : [];
    for (const key of Object.keys(M2_NODES)) {
      M2.flags[M2_NODES[key]] = nodes.indexOf(M2_NODES[key]) >= 0;
    }
    for (const key of ["box", "cyl", "cone", "torus", "indicators"]) {
      const kit = M2.kits[key];
      if (kit) kit.applyNodes();
    }
    if (M2.belts.conveyor) M2.belts.conveyor.mesh.visible = !!M2.flags[M2_NODES.conveyor];
    if (M2.belts.second) M2.belts.second.mesh.visible = !!M2.flags[M2_NODES.secondLine];
    if (M2.xrayGlow) M2.xrayGlow.visible = !!M2.flags[M2_NODES.xray];
    for (const nodeId of Object.keys(M2.badges)) {
      M2.badges[nodeId].visible = !!M2.flags[nodeId] && !M3.goldenActive;
    }
    return true;
  }

  function getAutomationState() {
    const state = {};
    for (const key of Object.keys(M2_NODES)) state[key] = !!M2.flags[M2_NODES[key]];
    state.built = M2.built;
    state.speed = M2.speed;
    return state;
  }

  /* ------------------------------------------------------------------ *
   * animation
   * ------------------------------------------------------------------ */

  function updateDetectors(dt, top, spots) {
    if (M3.magnetEntry) M3.magnetEntry.spinSpeed = M3.inspecting ? 3.4 : 0.7;
    if (M3.ratchetEntry) M3.ratchetEntry.spinSpeed = M3.inspecting && M2.flags[M2_NODES.ratchet] ? 1.8 : 0;
    if (M3.xraySweep) {
      if (M3.inspecting && M2.flags[M2_NODES.xray]) {
        M3.xraySweep.visible = true;
        const sweep = Math.sin(M2.elapsed * 0.9);
        M3.xraySweep.position.set(
          spots.tray.x + sweep * 0.55,
          top + (M3.goldenActive ? 0.62 : 0.5),
          spots.tray.z + 0.08
        );
        M3.xraySweep.material.opacity = M3.goldenActive ? 0 : 0.2 + Math.abs(Math.sin(M2.elapsed * 5.2)) * 0.12;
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
        if (fx) fx.burst("goldRise", new THREE.Vector3(spots.tray.x, top + 0.3, spots.tray.z), 2);
      }
    }
    if (M2.flags[M2_NODES.ratchet]) {
      M3.ratchetTimer += dt;
      if (M3.ratchetTimer > 2.2) {
        M3.ratchetTimer = 0;
        const press = spots.press || ANCHOR.chute;
        if (fx) fx.burst("glint", new THREE.Vector3(press.x - 0.42, top + 0.34, press.z - 0.16), 2);
      }
    }
    if (M2.flags[M2_NODES.goldenTongs]) {
      M3.tongsTimer += dt;
      if (M3.tongsTimer > 2.8) {
        M3.tongsTimer = 0;
        if (fx) fx.burst("sparkle", new THREE.Vector3(ANCHOR.toolRack.x + 0.55, 1.66, ANCHOR.toolRack.wallZ - 0.08), 2);
      }
    }
  }

  function updateM2(dt) {
    if (!M2.built) return;
    M2.elapsed += dt;
    const lineScale = M3.lineScale;
    M2.lineElapsed += dt * lineScale;
    const top = tableTop();
    const spots = stations();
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
          const press = spots.press || ANCHOR.chute;
          GW.world.fx.burst("glint", new THREE.Vector3(press.x, top + 0.55, press.z), 3);
        }
      }
    }
    /* AUTO badges bob gently so the automated stations read at a glance. */
    for (const nodeId of Object.keys(M2.badges)) {
      const badge = M2.badges[nodeId];
      const on = !!M2.flags[nodeId] && !M3.goldenActive;
      badge.visible = on;
      if (!on) continue;
      badge.position.y += Math.sin(M2.elapsed * 2.2 + badge.position.x) * 0.0004;
      badge.material.opacity = 0.8 + Math.sin(M2.elapsed * 3.1 + badge.position.z) * 0.12;
    }
    /* Auto chute idle stamp: cosmetic only. The manual press is rig-owned now,
     * so the world asks the rig for the little piston beat (never its busy flag). */
    if (M2.flags[M2_NODES.chute] && !M3.goldenActive) {
      M2.autoStampTimer += dt;
      if (M2.autoStampTimer > 3.6) {
        M2.autoStampTimer = 0;
        if (GW.world.rig && typeof GW.world.rig.autoPressStamp === "function") {
          GW.world.rig.autoPressStamp();
        }
      }
    } else {
      M2.autoStampTimer = 0;
    }
    updateDetectors(dt, top, spots);
    for (const key of ["box", "cyl", "cone", "torus", "indicators"]) {
      const kit = M2.kits[key];
      if (kit) kit.flushDynamic(dt * lineScale);
    }
  }

  function updateM3(dt, state) {
    const data = state && state.data ? state.data : null;
    const ended = !!(state && state.ended);
    M3.inspecting = !!(data && data.challenge === 3 && !ended);
    M3.goldenActive = !!(data && data.huntGolden === 1 && !ended);
    M3.lineScale = M3.goldenActive ? 0.12 : 1;
  }

  function update(dt, state, events) {
    if (!M2.built) return;
    const delta = Math.max(0, Math.min(dt || 0, 0.1));
    updateM3(delta, state);
    updateM2(delta);
  }

  function getInspectionState() {
    return {
      inspecting: M3.inspecting,
      goldenActive: M3.goldenActive,
      lineScale: M3.lineScale,
      dim: GW.world.refs && GW.world.refs.inspection ? GW.world.refs.inspection.dim : 1,
    };
  }

  /* ------------------------------------------------------------------ *
   * public API
   * ------------------------------------------------------------------ */

  GW.world.objects = {
    init(state) {
      M2.scene = GW.world.scene || M2.scene;
      build();
      if (state) setAutomation(state);
    },
    reset(state) {
      M2.scene = GW.world.scene || M2.scene;
      build();
      if (!M2.built) return;
      M3.inspecting = false;
      M3.goldenActive = false;
      M3.lineScale = 1;
      M2.lineElapsed = 0;
      M2.autoStampTimer = 0;
      if (state) setAutomation(state);
    },
    update,
    setAutomation,
    getAutomationState,
    isAutomationNode(nodeId) {
      return !!M2.flags[nodeId];
    },
    /* The old manual targets are rig-owned in v0.7; keep the empty list so old
     * callers cannot pick up a stale automation prop by mistake. */
    getInteractables() {
      return [];
    },
    getInspectionState,
    isBusy() {
      return false;
    },
    isBuilt() {
      return M2.built;
    },
  };
})();
