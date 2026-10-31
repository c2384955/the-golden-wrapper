/* OWNER: world-dev — v0.7 manual rig (docs/09 §3.2/§3.3).
 *
 * Everything the player manually works on in v0.7 is built here, in one
 * instanced/visible-only visual layer (no 24,000 meshes):
 *   - 50 closed crates in ONE InstancedMesh forming a stepped pile against the
 *     west wall (positions/order from GW.core.pile.cells(), docs/09 §1.1)
 *   - one open crate group at a time: shell + hinged pried-off side panel +
 *     8 chocolate boxes (2x2x2)
 *   - <=5 chocolate boxes on the table slots, one open box showing only the
 *     top 6 chocolates (3x2 of 10 layers)
 *   - one tray with <=24 instanced chocolates, one press, one golden wrapper
 *     in the safe tray position, one reusable highlight box, one ghost for
 *     0.8 s empty-crate / empty-box fades
 *   - per-crate 2D AABB colliders registered in GW.world.colliders while the
 *     crate is non-empty; removed once its ghost fade finishes
 *
 * The rig only animates; it never mutates game rules. Interaction calls the
 * visual API after the matching GW.core result. `update(dt, state, events)`
 * syncs visuals to state for load/demo/QA and advances animations.
 *
 * Public API (docs/09 §3.2):
 *   init(scene), reset(state), update(dt, state, events)
 *   getInteractables()
 *   crateIndexFromInstance(instanceId), isCrateExposed(index), getCrateCell(index)
 *   openCrate(index), closeCrate(), takeBoxVisual(crateIndex, boxIndex), fadeEmptyCrate(index)
 *   syncTable(state), openTableBox(slot), takeChocolateVisual(slot, count),
 *   fadeEmptyTableBox(slot), pickupBoxVisual(slot)
 *   setTrayCount(n), pressTray(), getPressStrikeMs(), eatFromTrayVisual()
 *   spawnGolden(state), getGoldenState(), getGolden(), clearGolden(),
 *   getGoldenPosition(), goldenBurst()
 *   getRigState(), setActionSpeed(mult), getActionDuration(name), isBusy()
 *   getTableObject(), getTrayObject(), getCrateObject(), getPressObject(), getPressZone()
 *   setDragState(object, dragging), setHighlight(object, on, instanceId), clearHighlights()
 *   setCrateHighlight(index, on), setTableBoxHighlight(slot, on), setChocolateHighlight(slot,index,on),
 *   setTrayHighlight(on), setPressHighlight(on), setGoldenHighlight(on)
 *   autoPressStamp() (cosmetic auto-chute piston beat; never blocks actions)
 */
(() => {
  const GW = window.GW;
  GW.world = GW.world || {};
  const MAT = GW.world.materials;
  const T = (GW.TUNING && GW.TUNING) || {};

  const CRATE = T.crate || { w: 0.84, h: 0.56, d: 0.62 };
  const BOX = T.chocolateBox || { w: 0.38, h: 0.24, d: 0.28 };
  const CHOCO = T.chocolate || { w: 0.11, h: 0.018, d: 0.09 };
  const PILE_CRATES = (T.pile && T.pile.crates) || 50;
  const PILE_X0 = -4.6;
  const PILE_Z0 = -2.1;
  const PILE_Y0 = CRATE.h / 2;
  const TIMINGS = T.timings || {};

  const ACTION_KEYS = {
    pry: "pryMs",
    pryAndTake: "pryAndTakeMs",
    takeBox: "takeBoxMs",
    placeBox: "placeBoxMs",
    openBox: "openBoxMs",
    takeChocolate: "takeChocolateMs",
    takeTwo: "takeTwoMs",
    takeLayer: "takeLayerMs",
    press: "pressMs",
    eat: "eatMs",
    buy: "buyMs",
  };

  const PRESS_STRIKE_DELAY = 350;
  const PRESS_STRIKE_MS = PRESS_STRIKE_DELAY + 180;
  const GHOST_MS = 800;
  const PANEL_OPEN_ANGLE = 1.5;
  const PISTON_TRAVEL = 0.145;

  let built = false;
  let scene = null;
  let elapsed = 0;

  let stateRef = null;
  let data = null;

  /* canonical pile cells (from GW.core.pile when available) */
  let cells = [];
  let centers = [];
  let aboveOf = [];
  let frontOf = [];
  let crateSize = { d: CRATE.d, h: CRATE.h, w: CRATE.w };

  /* synced logical state */
  let pile = new Array(PILE_CRATES).fill(8);
  let prevPile = pile.slice();
  let openCrateIndex = -1;
  let tableData = [null, null, null, null, null];
  let openTableBoxIndex = -1;
  let handCount = 0;
  let trayTarget = 0;
  let trayShown = 0;
  let challenge = 1;
  let huntGolden = 0;
  let nodes = [];

  /* visual objects */
  let crateMesh = null;
  let crateLabelMesh = null;
  let pileShadow = null;
  let openCrateGroup = null;
  let openShell = null;
  let panelPivot = null;
  let openBoxes = [];
  let tableBodies = [];
  let openBoxLidPivot = null;
  let tableBoxLid = null;
  let tableChocolates = [];
  let trayGroup = null;
  let trayBase = null;
  let trayLiner = null;
  let trayRim = null;
  let trayChocoMesh = null;
  let pressGroup = null;
  let pressPiston = null;
  let pressHitObjects = [];
  let trayHitObjects = [];
  let golden = null;
  let goldenGlow = null;
  let goldenHalo = null;
  let goldenBaseY = 0;
  let highlightBox = null;
  let ghostMesh = null;
  let ghostMaterial = null;
  let ghostBoxMaterial = null;

  /* runtime */
  const tweens = [];
  const crateFades = [];
  const boxFades = [];
  let actionSpeed = 1;
  let crateDirty = true;
  let labelDirty = true;
  let lastOpenForInstance = -1;
  let closedOpenCrate = -1;
  let pressState = "idle"; // idle | pressing | striking | returning
  let trayState = "idle"; // idle | pressing | returning
  let trayDragging = false;
  let autoStampLeft = 0;
  let highlightTargetKey = "";
  let goldenBurstFlash = 0;

  const dummy = new THREE.Object3D();
  const tmpStart = new THREE.Vector3();
  const tmpEnd = new THREE.Vector3();
  const tmpVec = new THREE.Vector3();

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

  function tableTop() {
    return typeof GW.world.tableTopY === "number" ? GW.world.tableTopY : 0.95;
  }

  function stations() {
    return GW.world.stations || { tray: { x: 2.8, z: 0.45 }, press: { x: 3.8, z: 0.45 }, pile: { x: -5.5, z: 0 } };
  }

  function scaled(ms) {
    return Math.max(80, (typeof ms === "number" ? ms : 400) * actionSpeed);
  }

  function getActionDuration(name) {
    /* Deliberately RAW: interaction applies gloves / Sugar Rush once when it
     * builds its action lock; rig tweens are scaled via setActionSpeed. */
    const key = ACTION_KEYS[name] || name;
    return typeof TIMINGS[key] === "number" ? TIMINGS[key] : 400;
  }

  function setActionSpeed(mult) {
    const value = typeof mult === "number" && isFinite(mult) && mult > 0 ? mult : 1;
    actionSpeed = clamp(value, 0.25, 1.5);
    return actionSpeed;
  }

  /* ------------------------------------------------------------------ *
   * tweens (rig-local, never rule-visible)
   * ------------------------------------------------------------------ */

  function tween(durationMs, onUpdate, onDone, easeName) {
    const item = {
      elapsed: 0,
      duration: Math.max(1, durationMs || 1),
      onUpdate,
      onDone,
      ease: EASE[easeName] || EASE.outCubic,
    };
    tweens.push(item);
    return item;
  }

  function cancelTweens() {
    tweens.length = 0;
    pressState = "idle";
    trayState = "idle";
  }

  function isBusy() {
    return tweens.length > 0;
  }

  /* ------------------------------------------------------------------ *
   * pile cell table (canonical t asc, r asc, c asc; docs/09 §1.1)
   * ------------------------------------------------------------------ */

  function fallbackCells() {
    const tiers = (T.pile && T.pile.tiers) || [
      { rows: [0, 3], cols: [0, 5] },
      { rows: [1, 3], cols: [0, 4] },
      { rows: [2, 3], cols: [0, 3] },
      { rows: [3, 3], cols: [0, 2] },
    ];
    const out = [];
    for (let t = 0; t < tiers.length; t += 1) {
      const tier = tiers[t];
      for (let r = tier.rows[0]; r <= tier.rows[1]; r += 1) {
        for (let c = tier.cols[0]; c <= tier.cols[1]; c += 1) {
          out.push({ i: out.length, t, r, c });
        }
      }
    }
    return out;
  }

  function buildCells() {
    let list = null;
    if (GW.core && GW.core.pile && typeof GW.core.pile.cells === "function") {
      try {
        list = GW.core.pile.cells();
      } catch (error) {
        list = null;
      }
    }
    if (!Array.isArray(list) || list.length !== PILE_CRATES) list = fallbackCells();
    cells = list.map((cell, index) => ({
      i: typeof cell.i === "number" ? cell.i : index,
      t: cell.t | 0,
      r: cell.r | 0,
      c: cell.c | 0,
    }));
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
      let center = null;
      if (GW.core && GW.core.pile && typeof GW.core.pile.cellCenter === "function") {
        try {
          center = GW.core.pile.cellCenter(cell);
        } catch (error) {
          center = null;
        }
      }
      if (!center) {
        center = {
          x: PILE_X0 - cell.r * CRATE.d,
          y: PILE_Y0 + cell.t * CRATE.h,
          z: PILE_Z0 + cell.c * CRATE.w,
        };
      }
      centers[i] = { x: center.x, y: center.y, z: center.z };
    }
  }

  function cellIndexFromKey(t, r, c) {
    for (let i = 0; i < cells.length; i += 1) {
      const cell = cells[i];
      if (cell.t === t && cell.r === r && cell.c === c) return i;
    }
    return -1;
  }

  function isCrateExposed(index) {
    if (!Number.isInteger(index) || index < 0 || index >= cells.length) return false;
    if (!(pile[index] > 0)) return false;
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
      i: index,
      t: cell.t,
      r: cell.r,
      c: cell.c,
      x: center.x,
      y: center.y,
      z: center.z,
      exposed: isCrateExposed(index),
      boxesLeft: pile[index] || 0,
    };
  }

  function crateIndexFromInstance(instanceId) {
    if (!Number.isInteger(instanceId) || instanceId < 0 || instanceId >= cells.length) return -1;
    return cells[instanceId] ? cells[instanceId].i : instanceId;
  }

  /* ------------------------------------------------------------------ *
   * state sync
   * ------------------------------------------------------------------ */

  function freshPile() {
    return new Array(cells.length).fill(T.pile && T.pile.boxesPerCrate ? T.pile.boxesPerCrate : 8);
  }

  function readState(state) {
    if (!state || !state.data) return false;
    stateRef = state;
    data = state.data;
    const nextPile = Array.isArray(data.pile) ? data.pile : null;
    if (nextPile && nextPile.length === cells.length) {
      for (let i = 0; i < cells.length; i += 1) {
        const value = Math.max(0, Math.floor(Number(nextPile[i]) || 0));
        pile[i] = value;
      }
    }
    const coreOpen = Number.isInteger(data.openCrate) ? data.openCrate : -1;
    if (closedOpenCrate >= 0 && coreOpen !== closedOpenCrate) closedOpenCrate = -1;
    const nextOpen = closedOpenCrate >= 0 ? -1 : coreOpen;
    const previousOpen = openCrateIndex;
    openCrateIndex = nextOpen;
    if (openCrateIndex !== previousOpen) crateDirty = true;
    if (Array.isArray(data.table)) {
      for (let slot = 0; slot < 5; slot += 1) {
        const entry = data.table[slot];
        tableData[slot] =
          entry && typeof entry === "object"
            ? { chocolates: Math.max(0, Math.floor(Number(entry.chocolates) || 0)), open: !!entry.open }
            : null;
      }
    }
    openTableBoxIndex = Number.isInteger(data.openTableBox) ? data.openTableBox : -1;
    handCount = Array.isArray(data.hand) ? data.hand.length : 0;
    trayTarget = data.tray && typeof data.tray === "object" ? Math.max(0, Math.floor(Number(data.tray.chocolates) || 0)) : 0;
    challenge = Number(data.challenge) || 1;
    huntGolden = data.huntGolden === 1 ? 1 : 0;
    nodes = Array.isArray(data.nodes) ? data.nodes : [];
    return true;
  }

  function applyDefaults() {
    pile = freshPile();
    prevPile = pile.slice();
    openCrateIndex = -1;
    closedOpenCrate = -1;
    data = null;
    stateRef = null;
    tableData = [null, null, null, null, null];
    openTableBoxIndex = -1;
    handCount = 0;
    trayTarget = 0;
    trayShown = 0;
    challenge = 1;
    huntGolden = 0;
    nodes = [];
  }

  /* ------------------------------------------------------------------ *
   * build: closed crates + labels + pile shadow
   * ------------------------------------------------------------------ */

  function buildCrates() {
    const material = MAT.get("wood");
    crateMesh = new THREE.InstancedMesh(MAT.box(crateSize.d, crateSize.h, crateSize.w), material, cells.length);
    crateMesh.name = "cratePile";
    crateMesh.userData.type = "crate-pile";
    crateMesh.frustumCulled = false;
    const color = new THREE.Color();
    for (let i = 0; i < cells.length; i += 1) {
      const shade = 0.84 + ((i * 37) % 17) / 100;
      color.setRGB(shade, shade * 0.94, shade * 0.86);
      crateMesh.setColorAt(i, color);
      dummy.position.set(0, -80, 0);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(0.001, 0.001, 0.001);
      dummy.updateMatrix();
      crateMesh.setMatrixAt(i, dummy.matrix);
    }
    crateMesh.instanceMatrix.needsUpdate = true;
    if (crateMesh.instanceColor) crateMesh.instanceColor.needsUpdate = true;
    scene.add(crateMesh);

    const labelMaterial = MAT.get("crateLabel");
    crateLabelMesh = new THREE.InstancedMesh(MAT.plane(0.44, 0.24), labelMaterial, cells.length);
    crateLabelMesh.name = "crateLabels";
    crateLabelMesh.frustumCulled = false;
    crateLabelMesh.raycast = () => {};
    for (let i = 0; i < cells.length; i += 1) {
      dummy.position.set(0, -80, 0);
      dummy.rotation.set(0, Math.PI / 2, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      crateLabelMesh.setMatrixAt(i, dummy.matrix);
    }
    crateLabelMesh.instanceMatrix.needsUpdate = true;
    scene.add(crateLabelMesh);

    pileShadow = new THREE.Mesh(MAT.plane(1, 1), MAT.clone("shadow", { opacity: 0.5 }));
    pileShadow.rotation.x = -Math.PI / 2;
    pileShadow.scale.set(3.2, 5.6, 1);
    pileShadow.position.set(-5.55, 0.005, 0);
    pileShadow.renderOrder = 2;
    pileShadow.raycast = () => {};
    scene.add(pileShadow);
  }

  function instanceMatrixForCrate(index) {
    const center = centers[index];
    dummy.position.set(center.x, center.y, center.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    crateMesh.setMatrixAt(index, dummy.matrix);
    /* label on the +x (open) face, 1 mm proud */
    dummy.position.set(center.x + crateSize.d / 2 + 0.002, center.y, center.z);
    dummy.rotation.set(0, Math.PI / 2, 0);
    dummy.scale.set(1, 1, 1);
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
    for (let i = 0; i < cells.length; i += 1) {
      /* the open crate is drawn by the open-crate group, so its closed-crate
       * instance is hidden; empty crates are hidden once their ghost fades. */
      if (pile[i] > 0 && !crateFadeByIndex[i] && i !== openCrateIndex) instanceMatrixForCrate(i);
      else hideCrateInstance(i);
    }
    crateMesh.instanceMatrix.needsUpdate = true;
    crateLabelMesh.instanceMatrix.needsUpdate = true;
    lastOpenForInstance = openCrateIndex;
    crateDirty = false;
  }

  function buildCrateColliders() {
    const colliders = GW.world.colliders;
    if (!Array.isArray(colliders)) return;
    for (let i = colliders.length - 1; i >= 0; i -= 1) {
      if (colliders[i] && colliders[i].kind === "crate") colliders.splice(i, 1);
    }
    for (let i = 0; i < cells.length; i += 1) {
      if (pile[i] > 0 && !crateFades[i]) addCrateCollider(i);
    }
  }

  function addCrateCollider(index) {
    const colliders = GW.world.colliders;
    if (!Array.isArray(colliders)) return;
    if (!colliders.__crateColliders) colliders.__crateColliders = Object.create(null);
    if (colliders.__crateColliders[index]) return;
    const center = centers[index];
    const collider = {
      kind: "crate",
      crateIndex: index,
      minX: center.x - crateSize.d / 2,
      maxX: center.x + crateSize.d / 2,
      minZ: center.z - crateSize.w / 2,
      maxZ: center.z + crateSize.w / 2,
    };
    colliders.push(collider);
    colliders.__crateColliders[index] = collider;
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

  /* ------------------------------------------------------------------ *
   * build: open crate (shell + hinged panel + 8 chocolate boxes)
   * ------------------------------------------------------------------ */

  function buildOpenCrate() {
    openCrateGroup = new THREE.Group();
    openCrateGroup.name = "openCrate";
    openCrateGroup.visible = false;

    openShell = new THREE.InstancedMesh(MAT.box(1, 1, 1), MAT.get("wood"), 5);
    openShell.frustumCulled = false;
    openShell.raycast = () => {};
    const d = crateSize.d;
    const h = crateSize.h;
    const w = crateSize.w;
    const boards = [
      { x: 0, y: -h / 2 + 0.015, z: 0, sx: d - 0.02, sy: 0.03, sz: w - 0.02 },
      { x: 0, y: h / 2 - 0.015, z: 0, sx: d - 0.02, sy: 0.03, sz: w - 0.02 },
      { x: -d / 2 + 0.015, y: 0, z: 0, sx: 0.03, sy: h, sz: w },
      { x: 0, y: 0, z: -w / 2 + 0.015, sx: d, sy: h, sz: 0.03 },
      { x: 0, y: 0, z: w / 2 - 0.015, sx: d, sy: h, sz: 0.03 },
    ];
    for (let i = 0; i < boards.length; i += 1) {
      const board = boards[i];
      dummy.position.set(board.x, board.y, board.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(board.sx, board.sy, board.sz);
      dummy.updateMatrix();
      openShell.setMatrixAt(i, dummy.matrix);
    }
    openShell.instanceMatrix.needsUpdate = true;
    openCrateGroup.add(openShell);

    /* hinged side panel: pried on its +z edge and swung out toward the room
     * (+x/+z) so it never eclipses the boxes when the player stands at the pile
     * front (+x side). */
    panelPivot = new THREE.Group();
    panelPivot.position.set(d / 2 - 0.02, 0, w / 2 - 0.02);
    const panel = new THREE.Mesh(MAT.box(0.03, h - 0.06, w - 0.04), MAT.get("woodDark"));
    panel.position.set(0, 0, -(w - 0.04) / 2);
    panel.raycast = () => {};
    panelPivot.add(panel);
    openCrateGroup.add(panelPivot);

    /* 8 chocolate boxes, 2 (x) x 2 (z) x 2 (y) */
    const boxGeometry = MAT.box(BOX.d, BOX.h, BOX.w);
    const boxMaterial = MAT.get("chocolateBox");
    openBoxes = [];
    for (let layer = 0; layer < 2; layer += 1) {
      for (let bx = 0; bx < 2; bx += 1) {
        for (let bz = 0; bz < 2; bz += 1) {
          const boxIndex = layer * 4 + bx * 2 + bz;
          const mesh = new THREE.Mesh(boxGeometry, boxMaterial);
          mesh.position.set(
            (bx === 0 ? -1 : 1) * (BOX.d / 2 + 0.005),
            -h / 2 + 0.03 + BOX.h / 2 + layer * (BOX.h + 0.005),
            (bz === 0 ? -1 : 1) * (BOX.w / 2 + 0.005)
          );
          mesh.userData.type = "crate-box";
          mesh.userData.crateIndex = -1;
          mesh.userData.boxIndex = boxIndex;
          mesh.userData.index = boxIndex;
          mesh.visible = false;
          openCrateGroup.add(mesh);
          openBoxes.push(mesh);
        }
      }
    }

    scene.add(openCrateGroup);
  }

  function positionOpenCrate(index) {
    const center = centers[index];
    openCrateGroup.position.set(center.x, center.y, center.z);
    for (const mesh of openBoxes) mesh.userData.crateIndex = index;
  }

  function syncOpenCrateBoxes() {
    const remaining = openCrateIndex >= 0 ? pile[openCrateIndex] || 0 : 0;
    for (const mesh of openBoxes) {
      if (mesh.userData.animating) continue;
      const boxIndex = mesh.userData.boxIndex;
      mesh.visible = openCrateIndex >= 0 && boxIndex < remaining;
    }
  }

  /* ------------------------------------------------------------------ *
   * build: table chocolate boxes + open-box chocolates + lid
   * ------------------------------------------------------------------ */

  const TABLE_SLOTS = (T.layout && T.layout.table && Array.isArray(T.layout.table.boxSlots) && T.layout.table.boxSlots.length === 5)
    ? T.layout.table.boxSlots.map((slot) => ({ x: slot.x, z: slot.z }))
    : [
        { x: -1.5, z: 0.45 },
        { x: -0.6, z: 0.45 },
        { x: 0.3, z: 0.45 },
        { x: 1.2, z: 0.45 },
        { x: 2.1, z: 0.45 },
      ];

  function buildTableBoxes() {
    const bodyGeometry = MAT.box(BOX.w, BOX.h, BOX.d);
    const bodyMaterial = MAT.get("chocolateBox");
    for (let slot = 0; slot < 5; slot += 1) {
      const body = new THREE.Mesh(bodyGeometry, bodyMaterial);
      body.position.set(TABLE_SLOTS[slot].x, tableTop() + BOX.h / 2 + 0.001, TABLE_SLOTS[slot].z);
      body.userData.type = "table-box";
      body.userData.slot = slot;
      body.userData.open = false;
      body.visible = false;
      scene.add(body);
      tableBodies.push(body);
    }

    /* one reusable opened lid, hinged on the far (+z) edge so it opens away
     * from the player and never covers the six top-layer chocolates */
    openBoxLidPivot = new THREE.Group();
    openBoxLidPivot.visible = false;
    tableBoxLid = new THREE.Mesh(MAT.box(BOX.w, 0.02, BOX.d), MAT.get("chocolateBox"));
    tableBoxLid.position.set(0, 0, -BOX.d / 2);
    tableBoxLid.raycast = () => {};
    openBoxLidPivot.add(tableBoxLid);
    scene.add(openBoxLidPivot);

    /* 6 chocolates of the open box's top layer (3 x 2) */
    const chocoGeometry = MAT.box(CHOCO.w, CHOCO.h, CHOCO.d);
    const chocoMaterial = MAT.get("chocolate");
    for (let i = 0; i < 6; i += 1) {
      const mesh = new THREE.Mesh(chocoGeometry, chocoMaterial);
      mesh.userData.type = "chocolate";
      mesh.userData.slot = -1;
      mesh.userData.index = i;
      mesh.visible = false;
      scene.add(mesh);
      tableChocolates.push(mesh);
    }
  }

  function layerVisibleCount(chocolates) {
    if (!(chocolates > 0)) return 0;
    return ((chocolates - 1) % 6) + 1;
  }

  function layerIndex(chocolates) {
    if (!(chocolates > 0)) return -1;
    return 10 - Math.ceil(chocolates / 6);
  }

  function positionTableChocolates(slot) {
    const body = tableBodies[slot];
    const entry = tableData[slot];
    const top = tableTop() + BOX.h + 0.012;
    const visible = entry && openTableBoxIndex === slot ? layerVisibleCount(entry.chocolates) : 0;
    for (let i = 0; i < tableChocolates.length; i += 1) {
      const mesh = tableChocolates[i];
      const on = i < visible;
      mesh.visible = on;
      mesh.userData.slot = on ? slot : -1;
      if (!on) continue;
      const col = i % 3;
      const row = Math.floor(i / 3);
      mesh.position.set(
        body.position.x + (col - 1) * (CHOCO.w + 0.004),
        top,
        body.position.z + (row - 0.5) * (CHOCO.d + 0.008)
      );
      mesh.rotation.set(0, 0, 0);
    }
  }

  function syncTableBoxes() {
    for (let slot = 0; slot < 5; slot += 1) {
      const body = tableBodies[slot];
      const entry = tableData[slot];
      const fading = boxFades.some((fade) => fade.slot === slot);
      body.visible = (!!entry && !fading) || !!body.userData.pickingUp;
      body.userData.open = !!(entry && openTableBoxIndex === slot);
      if (body.visible && !body.userData.animating) {
        body.position.set(TABLE_SLOTS[slot].x, tableTop() + BOX.h / 2 + 0.001, TABLE_SLOTS[slot].z);
      }
    }
    const open = openTableBoxIndex;
    if (open >= 0 && tableData[open] && open < 5) {
      const body = tableBodies[open];
      openBoxLidPivot.visible = true;
      openBoxLidPivot.position.set(body.position.x, tableTop() + BOX.h + 0.002, body.position.z + BOX.d / 2);
      openBoxLidPivot.rotation.set(0, 0, 0);
      openBoxLidPivot.rotation.x = 1.8;
      positionTableChocolates(open);
    } else {
      openBoxLidPivot.visible = false;
      for (const mesh of tableChocolates) {
        mesh.visible = false;
        mesh.userData.slot = -1;
      }
    }
  }

  /* ------------------------------------------------------------------ *
   * build: tray + tray chocolates
   * ------------------------------------------------------------------ */

  const TRAY = { w: 0.68, h: 0.075, d: 0.46 };

  function buildTray() {
    const spot = stations().tray;
    trayGroup = new THREE.Group();
    trayGroup.name = "tray";
    trayGroup.position.set(spot.x, tableTop(), spot.z);
    trayGroup.userData.type = "tray";
    trayGroup.userData.draggable = true;

    trayBase = new THREE.Mesh(MAT.box(TRAY.w, 0.035, TRAY.d), MAT.get("steel"));
    trayBase.position.y = 0.0175;
    trayGroup.add(trayBase);

    trayLiner = new THREE.Mesh(MAT.box(TRAY.w - 0.06, 0.008, TRAY.d - 0.06), MAT.get("interior"));
    trayLiner.position.y = 0.039;
    trayGroup.add(trayLiner);

    trayRim = new THREE.InstancedMesh(MAT.box(1, 1, 1), MAT.get("steel"), 4);
    const rimSpecs = [
      { x: 0, z: TRAY.d / 2 - 0.01, sx: TRAY.w, sz: 0.02 },
      { x: 0, z: -TRAY.d / 2 + 0.01, sx: TRAY.w, sz: 0.02 },
      { x: TRAY.w / 2 - 0.01, z: 0, sx: 0.02, sz: TRAY.d },
      { x: -TRAY.w / 2 + 0.01, z: 0, sx: 0.02, sz: TRAY.d },
    ];
    for (let i = 0; i < rimSpecs.length; i += 1) {
      const rim = rimSpecs[i];
      dummy.position.set(rim.x, 0.0575, rim.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(rim.sx, 0.035, rim.sz);
      dummy.updateMatrix();
      trayRim.setMatrixAt(i, dummy.matrix);
    }
    trayRim.instanceMatrix.needsUpdate = true;
    trayRim.raycast = () => {};
    trayGroup.add(trayRim);

    trayHitObjects = [trayBase, trayLiner, trayRim];
    for (const mesh of trayHitObjects) {
      mesh.userData.type = "tray";
      mesh.userData.id = "tray";
    }
    scene.add(trayGroup);

    trayChocoMesh = new THREE.InstancedMesh(
      MAT.box(CHOCO.w, CHOCO.h, CHOCO.d),
      MAT.get("chocolate"),
      24
    );
    trayChocoMesh.name = "trayChocolates";
    trayChocoMesh.frustumCulled = false;
    trayChocoMesh.raycast = () => {};
    for (let i = 0; i < 24; i += 1) {
      dummy.position.set(0, -80, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      trayChocoMesh.setMatrixAt(i, dummy.matrix);
    }
    trayChocoMesh.instanceMatrix.needsUpdate = true;
    scene.add(trayChocoMesh);
  }

  function updateTrayChocolateInstances() {
    const shown = Math.round(trayShown);
    for (let i = 0; i < 24; i += 1) {
      const col = i % 6;
      const row = Math.floor(i / 6);
      if (i >= shown) {
        dummy.position.set(0, -80, 0);
        dummy.scale.set(0.001, 0.001, 0.001);
      } else {
        dummy.position.set(
          (col - 2.5) * 0.108,
          0.06,
          (row - 1.5) * 0.1
        );
        dummy.scale.set(1, 1, 1);
      }
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      trayChocoMesh.setMatrixAt(i, dummy.matrix);
    }
    trayChocoMesh.instanceMatrix.needsUpdate = true;
    trayChocoMesh.visible = shown > 0;
    trayChocoMesh.position.set(trayGroup.position.x, trayGroup.position.y, trayGroup.position.z);
    trayChocoMesh.rotation.set(0, 0, 0);
  }

  /* ------------------------------------------------------------------ *
   * build: press
   * ------------------------------------------------------------------ */

  function buildPress() {
    const spot = stations().press;
    const top = tableTop();
    pressGroup = new THREE.Group();
    pressGroup.name = "press";
    pressGroup.position.set(spot.x, top, spot.z);
    pressGroup.userData.type = "press";

    const addPart = (geometry, material, x, y, z, rx, ry, rz) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(x, y, z);
      if (rx || ry || rz) mesh.rotation.set(rx || 0, ry || 0, rz || 0);
      mesh.userData.type = "press";
      pressGroup.add(mesh);
      pressHitObjects.push(mesh);
      return mesh;
    };

    addPart(MAT.box(0.7, 0.07, 0.56), MAT.get("steelDark"), 0, 0.035, 0);
    addPart(MAT.box(0.16, 0.82, 0.5), MAT.get("steelDark"), 0.24, 0.48, 0);
    addPart(MAT.box(0.7, 0.16, 0.52), MAT.get("steelDark"), -0.05, 0.9, 0);
    addPart(MAT.cylinder(0.045, 0.055, 0.5, 10), MAT.get("steelDark"), 0.24, 1.18, 0.14);
    const rails = new THREE.InstancedMesh(MAT.box(1, 1, 1), MAT.get("steel"), 2);
    for (let i = 0; i < 2; i += 1) {
      dummy.position.set(-0.06, 0.36, i === 0 ? -0.24 : 0.24);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(0.055, 0.52, 0.055);
      dummy.updateMatrix();
      rails.setMatrixAt(i, dummy.matrix);
    }
    rails.instanceMatrix.needsUpdate = true;
    rails.userData.type = "press";
    pressGroup.add(rails);
    pressHitObjects.push(rails);

    const gauge = addPart(MAT.cylinder(0.085, 0.085, 0.03, 16), MAT.get("paper"), 0.24, 0.64, -0.265, Math.PI / 2);
    gauge.rotation.x = Math.PI / 2;
    const needle = addPart(MAT.box(0.008, 0.062, 0.008), MAT.get("brass"), 0.24, 0.655, -0.284);
    needle.rotation.z = 0.5;
    const hazard = addPart(MAT.plane(0.5, 0.055), MAT.get("hazard"), -0.05, 0.045, -0.285);
    hazard.rotation.y = Math.PI;

    pressPiston = new THREE.Group();
    pressPiston.position.set(-0.16, 0, 0);
    const rod = new THREE.Mesh(MAT.cylinder(0.045, 0.045, 0.3, 10), MAT.get("steel"));
    rod.position.y = 0.72;
    rod.userData.type = "press";
    pressPiston.add(rod);
    pressHitObjects.push(rod);
    const pistonHead = new THREE.Mesh(MAT.box(0.36, 0.09, 0.34), MAT.get("hazard"));
    pistonHead.position.y = 0.55;
    pistonHead.userData.type = "press";
    pressPiston.add(pistonHead);
    pressHitObjects.push(pistonHead);
    pressGroup.add(pressPiston);

    scene.add(pressGroup);
  }

  /* ------------------------------------------------------------------ *
   * build: golden wrapper, highlight box, fade ghost
   * ------------------------------------------------------------------ */

  function buildGolden() {
    golden = new THREE.Mesh(MAT.box(0.22, 0.03, 0.11), MAT.get("goldWrapper"));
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
    goldenGlow.scale.set(0.42, 0.42, 1);
    golden.add(goldenGlow);
    goldenHalo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: MAT.texture("glow"),
        color: 0xffb84a,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        opacity: 0.1,
      })
    );
    goldenHalo.scale.set(0.9, 0.9, 1);
    golden.add(goldenHalo);
    scene.add(golden);
  }

  function buildHighlight() {
    highlightBox = new THREE.LineSegments(MAT.unitBoxEdges(), MAT.outlineMaterial());
    highlightBox.visible = false;
    highlightBox.renderOrder = 6;
    highlightBox.raycast = () => {};
    scene.add(highlightBox);
  }

  function buildGhost() {
    ghostMaterial = MAT.clone("wood", { transparent: true, opacity: 1, depthWrite: false });
    ghostBoxMaterial = MAT.clone("chocolateBox", { transparent: true, opacity: 1, depthWrite: false });
    ghostMesh = new THREE.Mesh(MAT.box(1, 1, 1), ghostMaterial);
    ghostMesh.visible = false;
    ghostMesh.renderOrder = 4;
    ghostMesh.raycast = () => {};
    scene.add(ghostMesh);
  }

  /* ------------------------------------------------------------------ *
   * public visual actions
   * ------------------------------------------------------------------ */

  const crateFadeByIndex = Object.create(null);

  /* Visual APIs may be called by interaction immediately after the matching
   * GW.core result but before the next rig.update(), so refresh the cached
   * state first. This keeps the visual API usable in the same frame. */
  function refreshFromState() {
    if (stateRef) readState(stateRef);
  }

  function fadeEmptyCrate(index) {
    refreshFromState();
    if (!Number.isInteger(index) || index < 0 || index >= cells.length) return false;
    if (crateFadeByIndex[index]) return false;
    if (pile[index] > 0) return false;
    crateFadeByIndex[index] = true;
    crateFades.push({ index, age: 0, colliderRemoved: false });
    crateDirty = true;
    if (openCrateGroup.visible && openCrateIndex === index) {
      openCrateGroup.visible = false;
    }
    if (GW.world.fx && GW.world.fx.burst) {
      const center = centers[index];
      GW.world.fx.burst("woodchips", new THREE.Vector3(center.x, center.y, center.z), 16, 0.02);
    }
    return true;
  }

  function openCrate(index) {
    refreshFromState();
    if (!Number.isInteger(index) || index < 0 || index >= cells.length) return false;
    if (pile[index] <= 0) return false;
    const wasOpen = openCrateIndex;
    closedOpenCrate = -1;
    openCrateIndex = index;
    crateDirty = true;
    positionOpenCrate(index);
    openCrateGroup.visible = true;
    syncOpenCrateBoxes();
    if (panelPivot) panelPivot.rotation.y = 0;
    if (GW.world.fx && GW.world.fx.burst) {
      const center = centers[index];
      GW.world.fx.burst("woodchips", new THREE.Vector3(center.x, center.y + crateSize.h / 2, center.z), 14, center.y - crateSize.h / 2 + 0.02);
    }
    if (wasOpen !== index && panelPivot) {
      tween(scaled(getActionDuration("pry")), (k) => {
        if (!panelPivot) return;
        panelPivot.rotation.y = -PANEL_OPEN_ANGLE * k;
        if (Math.random() < 0.08 && GW.world.fx && GW.world.fx.burst) {
          const center = centers[index];
          GW.world.fx.burst("woodchips", new THREE.Vector3(center.x + 0.4, center.y, center.z), 2, 0.02);
        }
      }, null, "outBack");
    } else if (panelPivot) {
      panelPivot.rotation.y = -PANEL_OPEN_ANGLE;
    }
    return true;
  }

  function closeCrate() {
    if (openCrateIndex < 0) return false;
    closedOpenCrate = openCrateIndex;
    openCrateIndex = -1;
    crateDirty = true;
    if (panelPivot && Math.abs(panelPivot.rotation.y) > 0.05) {
      const from = panelPivot.rotation.y;
      tween(scaled(220), (k) => {
        if (panelPivot) panelPivot.rotation.y = from * (1 - k);
      }, () => {
        if (openCrateGroup && openCrateIndex < 0) openCrateGroup.visible = false;
      }, "inCubic");
    } else if (openCrateGroup) {
      openCrateGroup.visible = false;
    }
    return true;
  }

  function takeBoxVisual(crateIndex, boxIndex) {
    refreshFromState();
    if (!Number.isInteger(crateIndex) || crateIndex !== openCrateIndex) return false;
    const remaining = pile[crateIndex] || 0;
    let target = null;
    /* Prefer the exact box the player hit; otherwise animate out the box that
     * just left the logical count (highest now-removed index), even if the
     * per-frame sync already hid it, so the visible removal matches the rule. */
    if (Number.isInteger(boxIndex) && boxIndex >= 0) {
      for (const mesh of openBoxes) {
        if (mesh.userData.boxIndex === boxIndex && !mesh.userData.animating) {
          target = mesh;
          break;
        }
      }
    }
    if (!target) {
      for (const mesh of openBoxes) {
        if (mesh.userData.boxIndex === remaining && !mesh.userData.animating) {
          target = mesh;
          break;
        }
      }
    }
    if (!target) {
      for (let i = openBoxes.length - 1; i >= 0; i -= 1) {
        const mesh = openBoxes[i];
        if (mesh.visible && !mesh.userData.animating) {
          target = mesh;
          break;
        }
      }
    }
    if (!target) return false;
    target.userData.animating = true;
    target.visible = true;
    target.scale.setScalar(1);
    if (GW.world.fx && GW.world.fx.burst) {
      const world = new THREE.Vector3();
      target.getWorldPosition(world);
      GW.world.fx.burst("sparkle", world, 4);
    }
    const localStart = target.position.clone();
    tween(scaled(getActionDuration("takeBox")), (k) => {
      target.position.y = localStart.y + k * 0.12;
      target.position.x = localStart.x + k * 0.18;
      const s = Math.max(0.01, 1 - k * 0.85);
      target.scale.setScalar(s);
    }, () => {
      target.visible = false;
      target.userData.animating = false;
      target.position.copy(localStart);
      target.scale.setScalar(1);
      syncOpenCrateBoxes();
    }, "outCubic");
    if (remaining <= 0) fadeEmptyCrate(crateIndex);
    return true;
  }

  function syncTable(state) {
    if (state) readState(state);
    syncTableBoxes();
    return true;
  }

  function openTableBox(slot) {
    refreshFromState();
    if (!Number.isInteger(slot) || slot < 0 || slot >= 5) return false;
    const entry = tableData[slot];
    if (!entry) return false;
    openTableBoxIndex = slot;
    syncTableBoxes();
    if (GW.world.fx && GW.world.fx.burst) {
      const body = tableBodies[slot];
      GW.world.fx.burst("foil", new THREE.Vector3(body.position.x, tableTop() + BOX.h + 0.05, body.position.z), 6);
    }
    return true;
  }

  function takeChocolateVisual(slot, count) {
    refreshFromState();
    const entry = tableData[slot];
    if (!entry || openTableBoxIndex !== slot) return false;
    const taken = Math.max(0, Math.floor(Number(count) || 0));
    if (taken <= 0) return false;
    positionTableChocolates(slot);
    if (GW.world.fx && GW.world.fx.burst) {
      const body = tableBodies[slot];
      GW.world.fx.burst("sparkle", new THREE.Vector3(body.position.x, tableTop() + BOX.h + 0.05, body.position.z), 4);
    }
    return true;
  }

  function fadeEmptyTableBox(slot) {
    refreshFromState();
    if (!Number.isInteger(slot) || slot < 0 || slot >= 5) return false;
    if (boxFades.some((fade) => fade.slot === slot)) return false;
    if (tableData[slot]) return false;
    const body = tableBodies[slot];
    if (body && body.userData.pickingUp) return false;
    boxFades.push({ slot, age: 0 });
    syncTableBoxes();
    return true;
  }

  function pickupBoxVisual(slot) {
    refreshFromState();
    if (!Number.isInteger(slot) || slot < 0 || slot >= 5) return false;
    const body = tableBodies[slot];
    if (!body || !body.visible || body.userData.animating) return false;
    body.userData.pickingUp = true;
    body.userData.animating = true;
    const start = body.position.clone();
    tween(scaled(getActionDuration("takeBox")), (k) => {
      body.position.y = start.y + k * 0.14;
      body.scale.setScalar(Math.max(0.02, 1 - k * 0.9));
    }, () => {
      body.visible = false;
      body.userData.pickingUp = false;
      body.userData.animating = false;
      body.position.copy(start);
      body.scale.setScalar(1);
    }, "outCubic");
    return true;
  }

  function setTrayCount(n) {
    const next = clamp(Math.floor(Number(n) || 0), 0, 24);
    trayTarget = next;
    trayShown = next;
    updateTrayChocolateInstances();
    if (next > 0 && GW.world.fx && GW.world.fx.burst) {
      GW.world.fx.burst("sparkle", new THREE.Vector3(trayGroup.position.x, tableTop() + 0.15, trayGroup.position.z), 3);
    }
    return true;
  }

  function eatFromTrayVisual() {
    if (trayShown <= 0) return false;
    trayShown = Math.max(0, trayShown - 1);
    updateTrayChocolateInstances();
    if (GW.world.fx && GW.world.fx.burst) {
      GW.world.fx.burst("sparkle", new THREE.Vector3(trayGroup.position.x, tableTop() + 0.2, trayGroup.position.z), 5);
    }
    return true;
  }

  function getPressZone() {
    const world = GW.world || {};
    if (world.zones && world.zones.press) return world.zones.press;
    const spot = stations().press;
    return { minX: spot.x - 0.36, maxX: spot.x + 0.32, minZ: spot.z - 0.3, maxZ: spot.z + 0.3 };
  }

  function getPressStrikeMs() {
    return PRESS_STRIKE_MS;
  }

  function pressPistonStrike(onStrike) {
    pressState = "striking";
    tween(180, (k) => {
      pressPiston.position.y = -PISTON_TRAVEL * k;
    }, () => {
      pressState = "struck";
      if (GW.world.fx && GW.world.fx.burst) {
        const point = new THREE.Vector3(pressGroup.position.x - 0.16, tableTop() + 0.14, pressGroup.position.z);
        GW.world.fx.burst("glint", point, 14);
        GW.world.fx.burst("foil", point, 8);
      }
      trayShown = 0;
      updateTrayChocolateInstances();
      if (typeof onStrike === "function") onStrike();
      tween(220, (k) => {
        pressPiston.position.y = -PISTON_TRAVEL * (1 - k);
      }, () => {
        pressPiston.position.y = 0;
        pressState = "returning";
        const from = trayGroup.position.clone();
        const to = new THREE.Vector3(stations().tray.x, tableTop(), stations().tray.z);
        trayState = "returning";
        tween(420, (k) => {
          trayGroup.position.lerpVectors(from, to, k);
          updateTrayChocolateInstances();
        }, () => {
          trayGroup.position.copy(to);
          updateTrayChocolateInstances();
          trayState = "idle";
          pressState = "idle";
        }, "inOutQuad");
      }, "outCubic");
    }, "inCubic");
  }

  function pressTray() {
    if (pressState !== "idle") return false;
    const spot = stations().press;
    const from = trayGroup.position.clone();
    const to = new THREE.Vector3(spot.x - 0.16, tableTop(), spot.z);
    trayState = "pressing";
    pressState = "pressing";
    tween(PRESS_STRIKE_DELAY, (k) => {
      trayGroup.position.x = from.x + (to.x - from.x) * k;
      trayGroup.position.z = from.z + (to.z - from.z) * k;
      updateTrayChocolateInstances();
    }, () => {
      pressPistonStrike(null);
    }, "inOutQuad");
    return true;
  }

  function autoPressStamp() {
    if (!pressPiston || pressState !== "idle" || autoStampLeft > 0) return false;
    autoStampLeft = 0.28;
    return true;
  }

  /* ------------------------------------------------------------------ *
   * golden wrapper
   * ------------------------------------------------------------------ */

  function goldenSafePosition() {
    const tray = stations().tray || { x: 2.8, z: 0.45 };
    return { x: tray.x, y: tableTop() + 0.085, z: tray.z };
  }

  function spawnGolden(state) {
    if (!built || !golden) return false;
    if (state) readState(state);
    if (golden.visible) return false;
    const position = goldenSafePosition();
    golden.position.set(position.x, position.y, position.z);
    goldenBaseY = position.y;
    golden.rotation.set(0, 0, 0);
    golden.scale.setScalar(1);
    golden.visible = true;
    if (GW.world.fx) {
      if (GW.world.fx.goldenBeam) GW.world.fx.goldenBeam(golden.position);
      if (GW.world.fx.burst) GW.world.fx.burst("goldRise", golden.position, 8);
    }
    return true;
  }

  function getGolden() {
    return golden;
  }

  function getGoldenState() {
    return {
      visible: !!(golden && golden.visible),
      active: !!(golden && golden.visible && huntGolden === 1),
      inspecting: challenge === 3,
      position: getGoldenPosition(),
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
    if (GW.world.fx && GW.world.fx.clearGolden) GW.world.fx.clearGolden();
  }

  function goldenBurst() {
    if (!built || !golden) return false;
    const position = golden.visible
      ? golden.position.clone()
      : new THREE.Vector3(goldenSafePosition().x, goldenSafePosition().y, goldenSafePosition().z);
    if (GW.world.fx && GW.world.fx.goldenBurst) GW.world.fx.goldenBurst(position);
    clearGolden();
    return true;
  }

  /* ------------------------------------------------------------------ *
   * highlight box (one reusable mesh, docs/09 §3.2)
   * ------------------------------------------------------------------ */

  function setHighlightBox(center, size) {
    if (!highlightBox) return;
    if (!center) {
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
      const id = Number.isInteger(instanceId)
        ? instanceId
        : Number.isInteger(object.__instanceId)
          ? object.__instanceId
          : Number.isInteger(userData.instanceId)
            ? userData.instanceId
            : -1;
      const index = crateIndexFromInstance(id);
      if (index < 0) return false;
      const center = centers[index];
      highlightTargetKey = "crate:" + index;
      setHighlightBox(
        { x: center.x, y: center.y, z: center.z },
        { x: crateSize.d + 0.06, y: crateSize.h + 0.06, z: crateSize.w + 0.06 }
      );
    } else if (type === "crate-box") {
      object.getWorldPosition(tmpVec);
      highlightTargetKey = "crate-box:" + userData.crateIndex + ":" + userData.boxIndex;
      setHighlightBox(tmpVec, { x: BOX.d + 0.04, y: BOX.h + 0.04, z: BOX.w + 0.04 });
    } else if (type === "table-box") {
      highlightTargetKey = "table-box:" + userData.slot;
      setHighlightBox(object.position, { x: BOX.w + 0.05, y: BOX.h + 0.05, z: BOX.d + 0.05 });
    } else if (type === "chocolate") {
      highlightTargetKey = "chocolate:" + userData.slot + ":" + userData.index;
      setHighlightBox(object.position, { x: CHOCO.w * 1.5, y: CHOCO.h * 3.5, z: CHOCO.d * 1.5 });
    } else if (type === "tray") {
      highlightTargetKey = "tray";
      setHighlightBox(
        { x: trayGroup.position.x, y: tableTop() + 0.08, z: trayGroup.position.z },
        { x: TRAY.w + 0.08, y: 0.2, z: TRAY.d + 0.08 }
      );
    } else if (type === "press") {
      highlightTargetKey = "press";
      const spot = stations().press;
      setHighlightBox({ x: spot.x, y: tableTop() + 0.5, z: spot.z }, { x: 0.8, y: 1.04, z: 0.64 });
    } else if (type === "golden") {
      highlightTargetKey = "golden";
      setHighlightBox(golden.position, { x: 0.32, y: 0.16, z: 0.22 });
    } else {
      handled = false;
    }
    return handled;
  }

  function highlightIndexed(index, on) {
    if (!on) {
      clearHighlights();
      return true;
    }
    const center = centers[index];
    if (!center) return false;
    highlightTargetKey = "crate:" + index;
    setHighlightBox(center, { x: crateSize.d + 0.06, y: crateSize.h + 0.06, z: crateSize.w + 0.06 });
    return true;
  }

  function setCrateHighlight(index, on) {
    return highlightIndexed(index, on);
  }

  function setTableBoxHighlight(slot, on) {
    if (!on) {
      clearHighlights();
      return true;
    }
    const body = tableBodies[slot];
    if (!body) return false;
    highlightTargetKey = "table-box:" + slot;
    setHighlightBox(body.position, { x: BOX.w + 0.05, y: BOX.h + 0.05, z: BOX.d + 0.05 });
    return true;
  }

  function setChocolateHighlight(slot, index, on) {
    if (!on) {
      clearHighlights();
      return true;
    }
    const mesh = tableChocolates[index];
    if (!mesh || !mesh.visible) return false;
    highlightTargetKey = "chocolate:" + slot + ":" + index;
    setHighlightBox(mesh.position, { x: CHOCO.w * 1.5, y: CHOCO.h * 3.5, z: CHOCO.d * 1.5 });
    return true;
  }

  function setTrayHighlight(on) {
    if (!on) {
      clearHighlights();
      return true;
    }
    highlightTargetKey = "tray";
    setHighlightBox(
      { x: trayGroup.position.x, y: tableTop() + 0.08, z: trayGroup.position.z },
      { x: TRAY.w + 0.08, y: 0.2, z: TRAY.d + 0.08 }
    );
    return true;
  }

  function setPressHighlight(on) {
    if (!on) {
      clearHighlights();
      return true;
    }
    const spot = stations().press;
    highlightTargetKey = "press";
    setHighlightBox({ x: spot.x, y: tableTop() + 0.5, z: spot.z }, { x: 0.8, y: 1.04, z: 0.64 });
    return true;
  }

  function setGoldenHighlight(on) {
    if (!on) {
      clearHighlights();
      return true;
    }
    if (!golden || !golden.visible) return false;
    highlightTargetKey = "golden";
    setHighlightBox(golden.position, { x: 0.32, y: 0.16, z: 0.22 });
    return true;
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
   * interactables (docs/09 §3.3)
   * ------------------------------------------------------------------ */

  function getInteractables() {
    if (!built) return [];
    const list = [];
    if (crateMesh) list.push(crateMesh);
    if (openCrateGroup && openCrateGroup.visible) {
      for (const mesh of openBoxes) if (mesh.visible) list.push(mesh);
    }
    for (let slot = 0; slot < 5; slot += 1) {
      const body = tableBodies[slot];
      if (body && body.visible) list.push(body);
    }
    if (openTableBoxIndex >= 0) {
      for (const mesh of tableChocolates) if (mesh.visible) list.push(mesh);
    }
    if (trayGroup) for (const mesh of trayHitObjects) list.push(mesh);
    if (pressGroup) for (const mesh of pressHitObjects) list.push(mesh);
    if (golden && golden.visible) list.push(golden);
    if (handCount > 0 && GW.world.refs && GW.world.refs.table) list.push(GW.world.refs.table);
    return list;
  }

  /* ------------------------------------------------------------------ *
   * QA state
   * ------------------------------------------------------------------ */

  function getRigState() {
    const exposed = exposedIndices();
    const table = [];
    for (let slot = 0; slot < 5; slot += 1) {
      const entry = tableData[slot];
      table.push(
        entry
          ? { slot, chocolates: entry.chocolates, open: openTableBoxIndex === slot }
          : { slot, chocolates: 0, open: false, empty: true }
      );
    }
    let layer = -1;
    if (openTableBoxIndex >= 0 && tableData[openTableBoxIndex]) {
      layer = layerIndex(tableData[openTableBoxIndex].chocolates);
    }
    let visibleCrates = 0;
    for (let i = 0; i < cells.length; i += 1) if (pile[i] > 0) visibleCrates += 1;
    return {
      openCrate: openCrateIndex,
      exposed,
      exposedCount: exposed.length,
      handCount,
      table,
      openTableBox: openTableBoxIndex,
      layer,
      tray: { chocolates: trayTarget },
      golden: getGoldenState(),
      visibleCrates,
      instancedCrateMeshes: 1,
      cells: cells.length,
      pileRemainingBoxes: pile.reduce((sum, value) => sum + value, 0),
      challenge,
      huntGolden,
      busy: isBusy(),
      actionSpeed,
      pressState,
      trayState,
      trayDragging,
      crateFades: crateFades.length,
      boxFades: boxFades.length,
      nodes: nodes.slice(),
    };
  }

  /* ------------------------------------------------------------------ *
   * update
   * ------------------------------------------------------------------ */

  function detectPileChanges() {
    for (let i = 0; i < cells.length; i += 1) {
      const before = prevPile[i] || 0;
      const now = pile[i] || 0;
      if (before > 0 && now <= 0) {
        fadeEmptyCrate(i);
      } else if (before !== now) {
        crateDirty = true;
      }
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
    /* the single reusable ghost follows the first active fade */
    const active = crateFades[0] || null;
    if (active) {
      const center = centers[active.index];
      const k = clamp(active.age / (GHOST_MS / 1000), 0, 1);
      ghostMesh.visible = true;
      ghostMesh.material = ghostMaterial;
      ghostMesh.position.set(center.x, center.y, center.z);
      ghostMesh.scale.set(crateSize.d, crateSize.h, crateSize.w);
      ghostMaterial.opacity = 1 - k;
      ghostMaterial.transparent = true;
    } else if (!boxFades.length) {
      ghostMesh.visible = false;
    }
  }

  function updateBoxFades(dt) {
    const active = boxFades[0] || null;
    if (!active) return;
    active.age += dt;
    const body = tableBodies[active.slot];
    const k = clamp(active.age / 0.6, 0, 1);
    if (!crateFades.length) {
      ghostMesh.visible = true;
      ghostMesh.material = ghostBoxMaterial;
      ghostMesh.position.copy(body.position);
      ghostMesh.scale.set(BOX.w, BOX.h, BOX.d);
      ghostMaterialOpacity(ghostBoxMaterial, 1 - k);
    }
    if (k >= 1) {
      boxFades.shift();
      ghostMesh.visible = false;
      syncTableBoxes();
    }
  }

  function ghostMaterialOpacity(material, value) {
    material.opacity = value;
    material.transparent = true;
  }

  function updateAutoStamp(dt) {
    if (autoStampLeft <= 0) return;
    autoStampLeft = Math.max(0, autoStampLeft - dt);
    const k = 1 - autoStampLeft / 0.28;
    const bump = Math.sin(Math.PI * clamp(k, 0, 1));
    if (pressState === "idle" && pressPiston) pressPiston.position.y = -PISTON_TRAVEL * 0.6 * bump;
  }

  function updateGolden(dt) {
    if (!golden || !golden.visible) return;
    const pulse = 0.5 + 0.5 * Math.sin(elapsed * 2.6);
    golden.rotation.y += dt * 1.1;
    golden.position.y = goldenBaseY + Math.sin(elapsed * 2.2) * 0.02;
    golden.scale.setScalar(1 + pulse * 0.06);
    if (goldenGlow) {
      goldenGlow.material.opacity = 0.32 + pulse * 0.24;
      const glowScale = 0.36 + pulse * 0.16;
      goldenGlow.scale.set(glowScale, glowScale, 1);
    }
    if (goldenHalo) {
      goldenHalo.material.opacity = 0.06 + pulse * 0.1;
      const haloScale = 0.8 + pulse * 0.3;
      goldenHalo.scale.set(haloScale, haloScale, 1);
    }
  }

  function updateHighlight(dt) {
    if (!highlightBox || !highlightBox.visible) return;
    const material = MAT.outlineMaterial();
    material.opacity = 0.55 + 0.32 * Math.sin(elapsed * 7.5);
  }

  function syncGoldenFromState() {
    if (!golden) return;
    if (huntGolden === 1 && !golden.visible) {
      spawnGolden(null);
    } else if (huntGolden !== 1 && golden.visible) {
      clearGolden();
    }
  }

  function syncFromData() {
    if (openCrateIndex >= 0 && pile[openCrateIndex] > 0) {
      if (!openCrateGroup.visible || openCrateGroup.position.x !== centers[openCrateIndex].x) {
        positionOpenCrate(openCrateIndex);
        openCrateGroup.visible = true;
      }
      syncOpenCrateBoxes();
    } else if (openCrateIndex < 0 || pile[openCrateIndex] <= 0) {
      if (openCrateGroup && openCrateGroup.visible && !tweens.length) openCrateGroup.visible = false;
    }
    syncTableBoxes();
    if (trayTarget !== trayShown) {
      trayShown = trayTarget;
      updateTrayChocolateInstances();
    }
    /* table empty fades are normally triggered by interaction; detect too */
    for (let slot = 0; slot < 5; slot += 1) {
      if (!tableData[slot] && tableBodies[slot].visible && !boxFades.some((fade) => fade.slot === slot)) {
        fadeEmptyTableBox(slot);
      }
    }
    syncGoldenFromState();
  }

  function update(dt, state, events) {
    if (!built) return;
    const delta = Math.max(0, Math.min(dt || 0, 0.1));
    elapsed += delta;
    if (state) readState(state);
    detectPileChanges();
    if (crateDirty) flushCrateInstances();
    for (let i = tweens.length - 1; i >= 0; i -= 1) {
      const item = tweens[i];
      item.elapsed += delta * 1000;
      const k = Math.min(1, item.elapsed / item.duration);
      item.onUpdate(item.ease(k), k);
      if (k >= 1) {
        tweens.splice(i, 1);
        if (item.onDone) item.onDone();
      }
    }
    updateCrateFades(delta);
    updateBoxFades(delta);
    updateAutoStamp(delta);
    updateGolden(delta);
    updateHighlight(delta);
    syncFromData();
    /* tray visual position (lift 2 cm while dragging, sit on the table otherwise) */
    if (trayGroup) {
      const baseY = tableTop() + (trayDragging ? 0.022 : 0);
      trayGroup.position.y += (baseY - trayGroup.position.y) * Math.min(1, delta * 14);
      trayChocoMesh.position.set(trayGroup.position.x, trayGroup.position.y, trayGroup.position.z);
    }
  }

  /* ------------------------------------------------------------------ *
   * reset / init
   * ------------------------------------------------------------------ */

  function resetVisuals() {
    cancelTweens();
    crateFades.length = 0;
    boxFades.length = 0;
    for (const key of Object.keys(crateFadeByIndex)) delete crateFadeByIndex[key];
    autoStampLeft = 0;
    if (pressPiston) pressPiston.position.y = 0;
    if (panelPivot) panelPivot.rotation.y = 0;
    if (openCrateGroup) openCrateGroup.visible = false;
    if (ghostMesh) ghostMesh.visible = false;
    for (const body of tableBodies) {
      body.userData.pickingUp = false;
      body.userData.animating = false;
      body.scale.setScalar(1);
    }
    for (const mesh of openBoxes) {
      mesh.userData.animating = false;
      mesh.scale.setScalar(1);
    }
    clearHighlights();
    clearGolden();
    trayDragging = false;
    if (trayGroup) {
      trayGroup.position.set(stations().tray.x, tableTop(), stations().tray.z);
    }
  }

  function rebuildColliders() {
    const colliders = GW.world.colliders;
    if (Array.isArray(colliders) && colliders.__crateColliders) colliders.__crateColliders = Object.create(null);
    buildCrateColliders();
  }

  function showOpenCrateInstant(index) {
    openCrateIndex = index;
    crateDirty = true;
    positionOpenCrate(index);
    openCrateGroup.visible = true;
    if (panelPivot) panelPivot.rotation.y = -PANEL_OPEN_ANGLE;
    syncOpenCrateBoxes();
  }

  function reset(state) {
    if (!built) init(GW.world.scene || scene);
    if (!built) return false;
    applyDefaults();
    if (state) readState(state);
    prevPile = pile.slice();
    resetVisuals();
    rebuildColliders();
    crateDirty = true;
    labelDirty = true;
    flushCrateInstances();
    trayShown = trayTarget;
    updateTrayChocolateInstances();
    syncTableBoxes();
    if (openCrateIndex >= 0 && pile[openCrateIndex] > 0) {
      showOpenCrateInstant(openCrateIndex);
    }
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
    buildOpenCrate();
    buildTableBoxes();
    buildTray();
    buildPress();
    buildGolden();
    buildHighlight();
    buildGhost();
    applyDefaults();
    prevPile = pile.slice();
    crateDirty = true;
    labelDirty = true;
    flushCrateInstances();
    updateTrayChocolateInstances();
    syncTableBoxes();
    buildCrateColliders();
    built = true;
    return true;
  }

  /* ------------------------------------------------------------------ *
   * object getters (interaction/QA)
   * ------------------------------------------------------------------ */

  function getTableObject() {
    return GW.world.refs ? GW.world.refs.table : null;
  }

  function getTrayObject() {
    return trayGroup;
  }

  function getTrayPosition() {
    if (!trayGroup) return null;
    return { x: trayGroup.position.x, y: trayGroup.position.y, z: trayGroup.position.z };
  }

  function getCratePosition() {
    if (openCrateIndex < 0) return null;
    const center = centers[openCrateIndex];
    return center ? { x: center.x, y: center.y, z: center.z } : null;
  }

  function getPressPosition() {
    const spot = stations().press || { x: 3.8, z: 0.45 };
    return { x: spot.x, y: tableTop(), z: spot.z };
  }

  function getCrateObject() {
    return openCrateGroup && openCrateGroup.visible ? openCrateGroup : crateMesh;
  }

  function getPressObject() {
    return pressGroup;
  }

  /* ------------------------------------------------------------------ *
   * public API
   * ------------------------------------------------------------------ */

  GW.world.rig = {
    init,
    reset,
    update,
    getInteractables,
    crateIndexFromInstance,
    isCrateExposed,
    exposedIndices,
    getCrateCell,
    openCrate,
    closeCrate,
    takeBoxVisual,
    fadeEmptyCrate,
    syncTable,
    openTableBox,
    takeChocolateVisual,
    fadeEmptyTableBox,
    pickupBoxVisual,
    setTrayCount,
    pressTray,
    getPressStrikeMs,
    eatFromTrayVisual,
    spawnGolden,
    getGoldenState,
    getGolden,
    clearGolden,
    getGoldenPosition,
    goldenBurst,
    getRigState,
    setActionSpeed,
    getActionDuration,
    isBusy,
    getTableObject,
    getTrayObject,
    getTrayPosition,
    getCratePosition,
    getPressPosition,
    getCrateObject,
    getPressObject,
    getPressZone,
    setDragState,
    setHighlight,
    clearHighlights,
    setCrateHighlight,
    setTableBoxHighlight,
    setChocolateHighlight,
    setTrayHighlight,
    setPressHighlight,
    setGoldenHighlight,
    autoPressStamp,
    isBuilt() {
      return built;
    },
  };
})();
