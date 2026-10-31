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
    takeWrapped: "takeWrappedMs",
    unwrap: "unwrapMs",
    takeAndUnwrap: "takeAndUnwrapMs",
    unwrapLayer: "unwrapLayerMs",
    takeChocolate: "takeChocolateMs",
    takeTwo: "takeTwoMs",
    takeLayer: "takeLayerMs",
    press: "pressMs",
    eat: "eatMs",
    buy: "buyMs",
  };

  /* ------------------------------------------------------------------ *
   * v0.7.1 layout: independent tear pad, multi-open crate rendering caps
   * ------------------------------------------------------------------ */

  const LAYOUT = T.layout || {};
  const TEAR_PAD = (() => {
    const spot = (LAYOUT.table && LAYOUT.table.tearPad) || LAYOUT.tearPad || {};
    const cap = (LAYOUT.pad && LAYOUT.pad.capacity) || spot.capacity || 12;
    return {
      x: typeof spot.x === "number" ? spot.x : 2.45,
      z: typeof spot.z === "number" ? spot.z : 0.45,
      capacity: Math.max(1, Math.floor(Number(cap) || 12)),
    };
  })();
  const PAD = { w: 0.42, d: 0.34, h: 0.018 };
  const PAD_COLS = 3;
  const PAD_ROWS = 4;
  const TRAY_CAPACITY = Math.max(1, Math.floor((LAYOUT.tray && LAYOUT.tray.capacity) || 24));
  const TRAY_COLS = Math.min(6, Math.max(1, Math.ceil(Math.sqrt(TRAY_CAPACITY * 1.5))));
  const TRAY_ROWS = Math.max(1, Math.ceil(TRAY_CAPACITY / TRAY_COLS));
  const OPEN_SHELL_CAP = 50;
  const OPEN_BOX_CAP = 400;
  const PANEL_POOL = 6;
  const PANEL_TOSS_MS = 1200;
  const PANEL_FADE_MS = 400;

  const PRESS_STRIKE_DELAY = 350;
  const PRESS_STRIKE_MS = PRESS_STRIKE_DELAY + 180;
  const GHOST_MS = 800;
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

  /* synced logical state (v0.7.1: multiple open crates + tear pad) */
  let pile = new Array(PILE_CRATES).fill(8);
  let prevPile = pile.slice();
  let openCrates = [];
  let openCrateSet = Object.create(null);
  let openCrateIndex = -1; // legacy last-opened index (kept for API compat)
  let panelTossed = Object.create(null);
  let tableData = [null, null, null, null, null];
  let openTableBoxIndex = -1;
  let handCount = 0;
  let trayTarget = 0;
  let trayShown = 0;
  let padTarget = 0;
  let padShown = 0;
  let challenge = 1;
  let huntGolden = 0;
  let nodes = [];

  /* visual objects */
  let crateMesh = null;
  let crateLabelMesh = null;
  let pileShadow = null;
  let openShellMesh = null;
  let openShellMap = []; // instance -> crate index
  let openBoxesMesh = null;
  let openBoxCrateList = []; // instance -> crate index
  let openBoxIndexList = []; // instance -> box index inside that crate
  let openVisualDirty = true;
  let panels = [];
  let tableBodies = [];
  let tableChocolates = [];
  let boxInteriorLiner = null;
  let boxInteriorRim = null;
  let layerSprite = null;
  let layerTexture = null;
  let layerTextCache = "";
  let tearPadGroup = null;
  let tearPadBase = null;
  let tearPadSurface = null;
  let padChocolates = [];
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
  let heldGroup = null;
  let heldMesh = null;

  /* runtime */
  const tweens = [];
  const crateFades = [];
  const boxFades = [];
  let actionSpeed = 1;
  let crateDirty = true;
  let labelDirty = true;
  let lastOpenForInstance = -1;
  let pressState = "idle"; // idle | pressing | striking | returning
  let trayState = "idle"; // idle | pressing | returning
  let trayDragging = false;
  let autoStampLeft = 0;
  let highlightTargetKey = "";
  let goldenBurstFlash = 0;
  let heldBobPhase = 0;
  let tableOpenLidIndex = -1;
  let lastLayerLabel = "";
  let openShellInstances = 0;
  let openBoxInstances = 0;
  let panelActiveCount = 0;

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
    /* v0.7.1: openCrates[] (fallback to the v0.7 single openCrate for
     * transitional builds / old saves restored through v2 migration). */
    const nextOpen = [];
    if (Array.isArray(data.openCrates)) {
      for (const value of data.openCrates) {
        const index = Math.floor(Number(value));
        if (Number.isInteger(index) && index >= 0 && index < cells.length && nextOpen.indexOf(index) < 0) {
          nextOpen.push(index);
        }
      }
    } else if (Number.isInteger(data.openCrate) && data.openCrate >= 0) {
      nextOpen.push(data.openCrate);
    }
    let openChanged = nextOpen.length !== openCrates.length;
    if (!openChanged) {
      for (let i = 0; i < nextOpen.length; i += 1) {
        if (nextOpen[i] !== openCrates[i]) {
          openChanged = true;
          break;
        }
      }
    }
    if (openChanged) {
      crateDirty = true;
      openVisualDirty = true;
    }
    openCrates = nextOpen;
    openCrateSet = Object.create(null);
    for (const index of openCrates) openCrateSet[index] = true;
    openCrateIndex = openCrates.length ? openCrates[openCrates.length - 1] : -1;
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
    padTarget =
      data.tearPad && typeof data.tearPad === "object"
        ? Math.max(0, Math.floor(Number(data.tearPad.wrapped) || 0))
        : 0;
    challenge = Number(data.challenge) || 1;
    huntGolden = data.huntGolden === 1 ? 1 : 0;
    nodes = Array.isArray(data.nodes) ? data.nodes : [];
    return true;
  }

  function applyDefaults() {
    pile = freshPile();
    prevPile = pile.slice();
    openCrates = [];
    openCrateSet = Object.create(null);
    openCrateIndex = -1;
    panelTossed = Object.create(null);
    openVisualDirty = true;
    data = null;
    stateRef = null;
    tableData = [null, null, null, null, null];
    openTableBoxIndex = -1;
    handCount = 0;
    trayTarget = 0;
    trayShown = 0;
    padTarget = 0;
    padShown = 0;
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
      /* closed-crate instances are hidden while their crate is open (docs/10
       * §3.2: opened shells replace them and persist across save/load), and
       * once a crate empties its instance stays hidden after the ghost fade. */
      if (pile[i] > 0 && !crateFadeByIndex[i] && !openCrateSet[i]) instanceMatrixForCrate(i);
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
   * build: multi-open crate visuals (docs/10 §3.2)
   *   1 InstancedMesh closed crates (crateMesh above, hidden while open),
   *   1 InstancedMesh open shells (<=50, 5 boards + dark inner lining),
   *   1 InstancedMesh of all open-crate chocolate boxes (<=400) with
   *   instanceId -> {crateIndex, boxIndex}, plus a small pooled set of
   *   scripted ballistic side panels that fly off when a crate is opened.
   * ------------------------------------------------------------------ */

  function addQuad(target, a, b, c, d, normal, color) {
    /* a,b,c,d = four corners in counter-clockwise order; non-indexed triangles
     * keep the shell a single BufferGeometry for one InstancedMesh. */
    const verts = [a, b, c, a, c, d];
    const uvs = [
      [0, 0],
      [0, 1],
      [1, 1],
      [0, 0],
      [1, 1],
      [1, 0],
    ];
    for (let i = 0; i < 6; i += 1) {
      target.positions.push(verts[i][0], verts[i][1], verts[i][2]);
      target.normals.push(normal[0], normal[1], normal[2]);
      target.uvs.push(uvs[i][0], uvs[i][1]);
      target.colors.push(color[0], color[1], color[2]);
    }
  }

  function buildOpenShellGeometry() {
    const hx = crateSize.d / 2;
    const hy = crateSize.h / 2;
    const hz = crateSize.w / 2;
    const t = 0.03;
    const wood = [1, 1, 1];
    const dark = [0.19, 0.14, 0.1];
    const cut = [0.72, 0.6, 0.46];
    const target = { positions: [], normals: [], uvs: [], colors: [] };
    /* outer boards (no +x face: that is the pried-open front) */
    addQuad(target, [-hx, -hy, -hz], [hx, -hy, -hz], [hx, -hy, hz], [-hx, -hy, hz], [0, -1, 0], wood);
    addQuad(target, [-hx, hy, hz], [hx, hy, hz], [hx, hy, -hz], [-hx, hy, -hz], [0, 1, 0], wood);
    addQuad(target, [-hx, -hy, hz], [-hx, hy, hz], [-hx, hy, -hz], [-hx, -hy, -hz], [-1, 0, 0], wood);
    addQuad(target, [-hx, -hy, -hz], [-hx, hy, -hz], [hx, hy, -hz], [hx, -hy, -hz], [0, 0, -1], wood);
    addQuad(target, [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz], [-hx, -hy, hz], [0, 0, 1], wood);
    /* dark inner lining faces (normals point into the cavity) */
    addQuad(target, [-hx + t, -hy + t, hz - t], [hx - t, -hy + t, hz - t], [hx - t, -hy + t, -hz + t], [-hx + t, -hy + t, -hz + t], [0, 1, 0], dark);
    addQuad(target, [-hx + t, hy - t, -hz + t], [hx - t, hy - t, -hz + t], [hx - t, hy - t, hz - t], [-hx + t, hy - t, hz - t], [0, -1, 0], dark);
    addQuad(target, [-hx + t, -hy + t, -hz + t], [-hx + t, hy - t, -hz + t], [-hx + t, hy - t, hz - t], [-hx + t, -hy + t, hz - t], [1, 0, 0], dark);
    addQuad(target, [hx - t, -hy + t, -hz + t], [hx - t, hy - t, -hz + t], [hx - t, hy - t, hz - t], [hx - t, -hy + t, hz - t], [-1, 0, 0], dark);
    /* thin cut edges around the open front */
    addQuad(target, [hx, hy, -hz], [hx, hy, hz], [hx, hy - t, hz], [hx, hy - t, -hz], [1, 0, 0], cut);
    addQuad(target, [hx, -hy + t, hz], [hx, -hy + t, -hz], [hx, -hy, -hz], [hx, -hy, hz], [1, 0, 0], cut);
    addQuad(target, [hx, -hy + t, -hz], [hx, hy - t, -hz], [hx, hy, -hz], [hx, -hy, -hz], [1, 0, 0], cut);
    addQuad(target, [hx, -hy, hz], [hx, hy, hz], [hx, hy - t, hz], [hx, -hy + t, hz], [1, 0, 0], cut);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(target.positions, 3));
    geometry.setAttribute("normal", new THREE.Float32BufferAttribute(target.normals, 3));
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(target.uvs, 2));
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(target.colors, 3));
    return geometry;
  }

  function openBoxLocalPosition(boxIndex, out) {
    /* 8 chocolate boxes in a 2 (x) x 2 (z) x 2 (y) stack; boxIndex order is
     * layer*4 + bx*2 + bz (the same order the v0.7 rig used). */
    const layer = boxIndex >= 4 ? 1 : 0;
    const rem = boxIndex % 4;
    const bx = rem >= 2 ? 1 : 0;
    const bz = rem % 2;
    out.set(
      (bx === 0 ? -1 : 1) * (BOX.d / 2 + 0.005),
      -crateSize.h / 2 + 0.03 + BOX.h / 2 + layer * (BOX.h + 0.005),
      (bz === 0 ? -1 : 1) * (BOX.w / 2 + 0.005)
    );
    return out;
  }

  function hideInstancedSlot(mesh, index) {
    dummy.position.set(0, -80, 0);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(0.001, 0.001, 0.001);
    dummy.updateMatrix();
    mesh.setMatrixAt(index, dummy.matrix);
  }

  function buildOpenVisuals() {
    const shellGeometry = buildOpenShellGeometry();
    const shellMaterial = new THREE.MeshLambertMaterial({
      map: MAT.repeated("wood", 1, 1),
      vertexColors: true,
    });
    openShellMesh = new THREE.InstancedMesh(shellGeometry, shellMaterial, OPEN_SHELL_CAP);
    openShellMesh.name = "openCrateShells";
    openShellMesh.frustumCulled = false;
    openShellMesh.raycast = () => {};
    openShellMesh.visible = false;
    openShellMesh.count = 0;
    scene.add(openShellMesh);

    openBoxesMesh = new THREE.InstancedMesh(
      MAT.box(BOX.d, BOX.h, BOX.w),
      MAT.get("chocolateBox"),
      OPEN_BOX_CAP
    );
    openBoxesMesh.name = "openCrateBoxes";
    openBoxesMesh.userData.type = "crate-box";
    openBoxesMesh.userData.instancedOpenBoxes = true;
    openBoxesMesh.frustumCulled = false;
    openBoxesMesh.visible = false;
    openBoxesMesh.count = 0;
    const color = new THREE.Color();
    for (let i = 0; i < OPEN_BOX_CAP; i += 1) {
      const shade = 0.88 + ((i * 29) % 13) / 100;
      color.setRGB(shade, shade * 0.96, shade * 0.9);
      openBoxesMesh.setColorAt(i, color);
      hideInstancedSlot(openBoxesMesh, i);
    }
    openBoxesMesh.instanceMatrix.needsUpdate = true;
    if (openBoxesMesh.instanceColor) openBoxesMesh.instanceColor.needsUpdate = true;
    scene.add(openBoxesMesh);

    /* pooled side panels: scripted ballistic toss + fade, never a physics engine */
    panels = [];
    const panelGeometry = MAT.box(0.03, crateSize.h - 0.06, crateSize.w - 0.04);
    for (let i = 0; i < PANEL_POOL; i += 1) {
      const material = MAT.clone("woodDark", { transparent: true, opacity: 1, depthWrite: false });
      const mesh = new THREE.Mesh(panelGeometry, material);
      mesh.name = "tossPanel" + i;
      mesh.visible = false;
      mesh.raycast = () => {};
      mesh.renderOrder = 3;
      scene.add(mesh);
      panels.push({
        mesh,
        material,
        active: false,
        age: 0,
        velocity: new THREE.Vector3(),
        spin: new THREE.Vector3(),
      });
    }
  }

  function syncOpenVisuals() {
    if (!openShellMesh || !openBoxesMesh) return;
    let shellCount = 0;
    openShellMap = [];
    for (const index of openCrates) {
      if (!(pile[index] > 0) || crateFadeByIndex[index]) continue;
      if (shellCount >= OPEN_SHELL_CAP) break;
      const center = centers[index];
      dummy.position.set(center.x, center.y, center.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      openShellMesh.setMatrixAt(shellCount, dummy.matrix);
      openShellMap[shellCount] = index;
      shellCount += 1;
    }
    for (let i = shellCount; i < OPEN_SHELL_CAP; i += 1) hideInstancedSlot(openShellMesh, i);
    openShellMesh.count = shellCount;
    openShellMesh.visible = shellCount > 0;
    openShellMesh.instanceMatrix.needsUpdate = true;
    openShellInstances = shellCount;

    let boxCount = 0;
    openBoxCrateList = [];
    openBoxIndexList = [];
    for (const index of openCrates) {
      const boxesLeft = Math.max(0, Math.min(8, pile[index] || 0));
      if (boxesLeft <= 0) continue;
      const center = centers[index];
      for (let boxIndex = 0; boxIndex < boxesLeft && boxCount < OPEN_BOX_CAP; boxIndex += 1) {
        openBoxLocalPosition(boxIndex, tmpVec);
        dummy.position.set(center.x + tmpVec.x, center.y + tmpVec.y, center.z + tmpVec.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        openBoxesMesh.setMatrixAt(boxCount, dummy.matrix);
        openBoxCrateList[boxCount] = index;
        openBoxIndexList[boxCount] = boxIndex;
        boxCount += 1;
      }
    }
    for (let i = boxCount; i < OPEN_BOX_CAP; i += 1) hideInstancedSlot(openBoxesMesh, i);
    openBoxesMesh.count = boxCount;
    openBoxesMesh.visible = boxCount > 0;
    openBoxesMesh.instanceMatrix.needsUpdate = true;
    openBoxInstances = boxCount;
    openVisualDirty = false;
  }

  /* Toss one pooled side panel for a crate that just opened. The motion is a
   * scripted ballistic arc + rotation; later it fades and is recycled. */
  function tossPanelsForOpen(index) {
    if (!built || !Number.isInteger(index) || index < 0 || index >= cells.length) return false;
    if (!(pile[index] > 0)) return false;
    if (!panels.length) return false;
    let panel = null;
    for (const entry of panels) {
      if (!entry.active) {
        panel = entry;
        break;
      }
    }
    if (!panel) {
      panel = panels[0];
      let age = -1;
      for (const entry of panels) {
        if (entry.age > age && entry.active) {
          age = entry.age;
          panel = entry;
        }
      }
    }
    if (!panel) return false;
    const center = centers[index];
    panel.active = true;
    panel.age = 0;
    panel.mesh.visible = true;
    panel.mesh.position.set(center.x + crateSize.d / 2 + 0.03, center.y + 0.02, center.z);
    panel.mesh.rotation.set(0, 0, 0);
    panel.velocity.set(1.2 + Math.random() * 0.9, 1.4 + Math.random() * 0.9, (Math.random() - 0.5) * 0.8);
    panel.spin.set((Math.random() - 0.5) * 7, (Math.random() - 0.5) * 11, (Math.random() - 0.5) * 7);
    panel.material.opacity = 1;
    panelActiveCount += 1;
    return true;
  }

  function updatePanels(dt) {
    if (!panels.length) return;
    const tossSeconds = PANEL_TOSS_MS / 1000;
    const fadeSeconds = PANEL_FADE_MS / 1000;
    let active = 0;
    for (const panel of panels) {
      if (!panel.active) continue;
      active += 1;
      panel.age += dt;
      const mesh = panel.mesh;
      if (mesh.position.y > 0.032) {
        panel.velocity.y -= 9.8 * dt;
        mesh.position.addScaledVector(panel.velocity, dt);
        mesh.rotation.x += panel.spin.x * dt;
        mesh.rotation.y += panel.spin.y * dt;
        mesh.rotation.z += panel.spin.z * dt;
        if (mesh.position.y <= 0.032) {
          mesh.position.y = 0.032;
          panel.velocity.y = Math.abs(panel.velocity.y) * 0.26;
          panel.velocity.x *= 0.45;
          panel.velocity.z *= 0.45;
          panel.spin.multiplyScalar(0.35);
        }
      } else {
        panel.velocity.y -= 9.8 * dt;
        panel.velocity.multiplyScalar(Math.max(0, 1 - dt * 5));
        mesh.position.addScaledVector(panel.velocity, dt);
        if (mesh.position.y < 0.032) {
          mesh.position.y = 0.032;
          panel.velocity.y = 0;
          panel.velocity.x *= 0.8;
          panel.velocity.z *= 0.8;
        }
        mesh.rotation.x += panel.spin.x * dt * 0.2;
        mesh.rotation.z += panel.spin.z * dt * 0.2;
      }
      if (panel.age > tossSeconds) {
        panel.material.opacity = Math.max(0, 1 - (panel.age - tossSeconds) / fadeSeconds);
      }
      if (panel.age >= tossSeconds + fadeSeconds) {
        panel.active = false;
        panel.mesh.visible = false;
        panel.material.opacity = 1;
      }
    }
    panelActiveCount = active;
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

    /* one reusable opened interior: paper liner + raised rim + dividers (docs/10
     * §3.3) so the open box is a lined tray instead of a dark blob. */
    boxInteriorLiner = new THREE.Mesh(MAT.box(BOX.w - 0.05, 0.012, BOX.d - 0.05), MAT.get("boxLiner"));
    boxInteriorLiner.visible = false;
    boxInteriorLiner.raycast = () => {};
    scene.add(boxInteriorLiner);

    boxInteriorRim = new THREE.InstancedMesh(MAT.box(1, 1, 1), MAT.get("padding"), 6);
    boxInteriorRim.name = "tableBoxInterior";
    boxInteriorRim.frustumCulled = false;
    boxInteriorRim.raycast = () => {};
    boxInteriorRim.visible = false;
    scene.add(boxInteriorRim);

    /* one reusable opened lid, hinged on the far (+z) edge so it opens away
     * from the player and never covers the six top-layer chocolates */
    openBoxLidPivot = new THREE.Group();
    openBoxLidPivot.visible = false;
    tableBoxLid = new THREE.Mesh(MAT.box(BOX.w, 0.02, BOX.d), MAT.get("chocolateBox"));
    tableBoxLid.position.set(0, 0, -BOX.d / 2);
    tableBoxLid.raycast = () => {};
    openBoxLidPivot.add(tableBoxLid);
    scene.add(openBoxLidPivot);

    /* top-layer indicator: a small billboard showing LAYER n/10 */
    layerTexture = MAT.canvasTexture(256, 64, (ctx, w, h) => {
      paintLayerLabel(ctx, w, h, "LAYER 1/10");
    });
    const layerMaterial = new THREE.SpriteMaterial({
      map: layerTexture,
      transparent: true,
      depthWrite: false,
      opacity: 0.95,
    });
    layerSprite = new THREE.Sprite(layerMaterial);
    layerSprite.scale.set(0.54, 0.135, 1);
    layerSprite.visible = false;
    layerSprite.renderOrder = 5;
    layerSprite.raycast = () => {};
    scene.add(layerSprite);

    /* 6 WRAPPED chocolates of the open box's top layer (3 x 2, docs/10 §3.3) */
    const chocoGeometry = MAT.box(CHOCO.w * 1.12, CHOCO.h * 1.5, CHOCO.d * 1.12);
    const chocoMaterial = MAT.get("wrappedChocolate");
    for (let i = 0; i < 6; i += 1) {
      const mesh = new THREE.Mesh(chocoGeometry, chocoMaterial);
      mesh.userData.type = "chocolate";
      mesh.userData.slot = -1;
      mesh.userData.index = i;
      mesh.userData.wrapped = true;
      mesh.visible = false;
      scene.add(mesh);
      tableChocolates.push(mesh);
    }
  }

  function paintLayerLabel(ctx, w, h, text) {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "rgba(10,12,16,0.82)";
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = "rgba(255,215,106,0.9)";
    ctx.lineWidth = 4;
    ctx.strokeRect(3, 3, w - 6, h - 6);
    ctx.fillStyle = "#ffd76a";
    ctx.font = "700 30px 'Segoe UI', system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, w / 2, h / 2 + 1);
  }

  function setLayerLabel(text) {
    if (text === lastLayerLabel) return;
    lastLayerLabel = text;
    if (!layerTexture || !layerTexture.image || typeof layerTexture.image.getContext !== "function") return;
    paintLayerLabel(layerTexture.image.getContext("2d"), layerTexture.image.width, layerTexture.image.height, text);
    layerTexture.needsUpdate = true;
  }

  function layerVisibleCount(chocolates) {
    if (!(chocolates > 0)) return 0;
    return ((chocolates - 1) % 6) + 1;
  }

  function layerIndex(chocolates) {
    if (!(chocolates > 0)) return -1;
    return 10 - Math.ceil(chocolates / 6);
  }

  function tableBoxTop() {
    return tableTop() + BOX.h;
  }

  function positionTableChocolates(slot) {
    const body = tableBodies[slot];
    const entry = tableData[slot];
    const top = tableBoxTop() + 0.026;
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
        body.position.x + (col - 1) * (CHOCO.w + 0.006),
        top,
        body.position.z + (row - 0.5) * (CHOCO.d + 0.01)
      );
      mesh.rotation.set(0, 0, 0);
    }
  }

  function positionBoxInterior(slot) {
    const body = tableBodies[slot];
    const top = tableBoxTop();
    if (boxInteriorLiner) {
      boxInteriorLiner.position.set(body.position.x, top + 0.006, body.position.z);
    }
    if (boxInteriorRim) {
      const specs = [
        { x: body.position.x, z: body.position.z + BOX.d / 2 - 0.03, sx: BOX.w - 0.04, sz: 0.03, sy: 0.05 },
        { x: body.position.x, z: body.position.z - BOX.d / 2 + 0.03, sx: BOX.w - 0.04, sz: 0.03, sy: 0.05 },
        { x: body.position.x + BOX.w / 2 - 0.025, z: body.position.z, sx: 0.04, sz: BOX.d - 0.04, sy: 0.05 },
        { x: body.position.x - BOX.w / 2 + 0.025, z: body.position.z, sx: 0.04, sz: BOX.d - 0.04, sy: 0.05 },
        { x: body.position.x - BOX.w / 6, z: body.position.z, sx: 0.02, sz: BOX.d - 0.08, sy: 0.022 },
        { x: body.position.x + BOX.w / 6, z: body.position.z, sx: 0.02, sz: BOX.d - 0.08, sy: 0.022 },
      ];
      for (let i = 0; i < specs.length; i += 1) {
        const spec = specs[i];
        dummy.position.set(spec.x, top + 0.026, spec.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(spec.sx, spec.sy, spec.sz);
        dummy.updateMatrix();
        boxInteriorRim.setMatrixAt(i, dummy.matrix);
      }
      boxInteriorRim.instanceMatrix.needsUpdate = true;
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
      const entry = tableData[open];
      positionBoxInterior(open);
      if (boxInteriorLiner) boxInteriorLiner.visible = true;
      if (boxInteriorRim) boxInteriorRim.visible = true;
      openBoxLidPivot.visible = true;
      openBoxLidPivot.position.set(body.position.x, tableBoxTop() + 0.002, body.position.z + BOX.d / 2);
      openBoxLidPivot.rotation.set(0, 0, 0);
      openBoxLidPivot.rotation.x = 1.8;
      if (layerSprite) {
        const layerNo = layerIndex(entry.chocolates) + 1;
        setLayerLabel("LAYER " + Math.max(1, layerNo) + "/10");
        layerSprite.visible = true;
        layerSprite.position.set(body.position.x, tableBoxTop() + 0.34, body.position.z);
      }
      positionTableChocolates(open);
    } else {
      openBoxLidPivot.visible = false;
      if (boxInteriorLiner) boxInteriorLiner.visible = false;
      if (boxInteriorRim) boxInteriorRim.visible = false;
      if (layerSprite) layerSprite.visible = false;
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
      TRAY_CAPACITY
    );
    trayChocoMesh.name = "trayChocolates";
    trayChocoMesh.frustumCulled = false;
    trayChocoMesh.raycast = () => {};
    for (let i = 0; i < TRAY_CAPACITY; i += 1) {
      dummy.position.set(0, -80, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      trayChocoMesh.setMatrixAt(i, dummy.matrix);
    }
    trayChocoMesh.instanceMatrix.needsUpdate = true;
    scene.add(trayChocoMesh);
  }

  function updateTrayChocolateInstances() {
    const capacity = TRAY_CAPACITY;
    const shown = Math.round(trayShown);
    const colStep = 0.108;
    const rowStep = 0.1;
    for (let i = 0; i < capacity; i += 1) {
      const col = i % TRAY_COLS;
      const row = Math.floor(i / TRAY_COLS);
      if (i >= shown) {
        dummy.position.set(0, -80, 0);
        dummy.scale.set(0.001, 0.001, 0.001);
      } else {
        dummy.position.set(
          (col - (TRAY_COLS - 1) / 2) * colStep,
          0.06,
          (row - (TRAY_ROWS - 1) / 2) * rowStep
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
   * build: independent tear pad (docs/10 §2) - felt pad + upturned rim on the
   * table with up to 12 WRAPPED chocolates (silver/multicolour) ready to
   * unwrap. Targets: 'tear-pad' (body) and 'wrapped-chocolate' (each choco).
   * ------------------------------------------------------------------ */

  function buildTearPad() {
    tearPadGroup = new THREE.Group();
    tearPadGroup.name = "tearPad";
    tearPadGroup.position.set(TEAR_PAD.x, tableTop(), TEAR_PAD.z);
    tearPadGroup.userData.type = "tear-pad";

    tearPadBase = new THREE.Mesh(MAT.box(PAD.w, PAD.h, PAD.d), MAT.get("felt"));
    tearPadBase.position.y = PAD.h / 2;
    tearPadBase.userData.type = "tear-pad";
    tearPadBase.userData.id = "tear-pad";
    tearPadGroup.add(tearPadBase);

    tearPadSurface = new THREE.Mesh(MAT.box(PAD.w - 0.05, 0.006, PAD.d - 0.05), MAT.get("boxLiner"));
    tearPadSurface.position.y = PAD.h + 0.003;
    tearPadSurface.userData.type = "tear-pad";
    tearPadSurface.raycast = () => {};
    tearPadGroup.add(tearPadSurface);

    /* low stitched rim so the pad reads as a tray to unwrap on */
    const rim = new THREE.InstancedMesh(MAT.box(1, 1, 1), MAT.get("felt"), 4);
    const rimSpecs = [
      { x: 0, z: PAD.d / 2 - 0.012, sx: PAD.w, sz: 0.024, sy: 0.045 },
      { x: 0, z: -PAD.d / 2 + 0.012, sx: PAD.w, sz: 0.024, sy: 0.045 },
      { x: PAD.w / 2 - 0.012, z: 0, sx: 0.024, sz: PAD.d, sy: 0.045 },
      { x: -PAD.w / 2 + 0.012, z: 0, sx: 0.024, sz: PAD.d, sy: 0.045 },
    ];
    for (let i = 0; i < rimSpecs.length; i += 1) {
      const spec = rimSpecs[i];
      dummy.position.set(spec.x, 0.028, spec.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(spec.sx, spec.sy, spec.sz);
      dummy.updateMatrix();
      rim.setMatrixAt(i, dummy.matrix);
    }
    rim.instanceMatrix.needsUpdate = true;
    rim.raycast = () => {};
    rim.userData.type = "tear-pad";
    tearPadGroup.add(rim);

    /* wardrobe of wrapped chocolates; each is an individual target carrying
     * userData.slot/index as frozen for interaction (<= 12 visible) */
    padChocolates = [];
    const padChocoGeometry = MAT.box(CHOCO.w * 1.12, CHOCO.h * 1.5, CHOCO.d * 1.12);
    const padChocoMaterial = MAT.get("wrappedChocolate");
    for (let i = 0; i < TEAR_PAD.capacity; i += 1) {
      const mesh = new THREE.Mesh(padChocoGeometry, padChocoMaterial);
      const col = i % PAD_COLS;
      const row = Math.floor(i / PAD_COLS);
      mesh.position.set(
        (col - (PAD_COLS - 1) / 2) * (CHOCO.w + 0.012),
        PAD.h + 0.016,
        (row - (PAD_ROWS - 1) / 2) * (CHOCO.d + 0.012)
      );
      mesh.rotation.y = (col % 2 === 0 ? 1 : -1) * 0.06;
      mesh.userData.type = "wrapped-chocolate";
      mesh.userData.slot = i;
      mesh.userData.index = i;
      mesh.visible = false;
      tearPadGroup.add(mesh);
      padChocolates.push(mesh);
    }

    scene.add(tearPadGroup);
  }

  function updatePadVisuals() {
    const capacity = padChocolates.length;
    const shown = clamp(Math.round(padShown), 0, Math.min(capacity, TEAR_PAD.capacity));
    for (let i = 0; i < capacity; i += 1) {
      const mesh = padChocolates[i];
      mesh.visible = i < shown;
      if (mesh.visible) {
        mesh.userData.type = "wrapped-chocolate";
        mesh.userData.slot = i;
        mesh.userData.index = i;
      } else {
        mesh.userData.slot = -1;
        mesh.userData.index = -1;
      }
    }
  }

  function setPadCount(n) {
    padTarget = clamp(Math.floor(Number(n) || 0), 0, TEAR_PAD.capacity);
    padShown = padTarget;
    updatePadVisuals();
    return true;
  }

  function getTearPadObject() {
    return tearPadGroup;
  }

  function getTearPadPosition() {
    if (!tearPadGroup) return null;
    return { x: tearPadGroup.position.x, y: tearPadGroup.position.y, z: tearPadGroup.position.z };
  }

  /* ------------------------------------------------------------------ *
   * build: held chocolate boxes (camera hint, no raycast, 0-3 stacked)
   * ------------------------------------------------------------------ */

  function buildHeldBoxes() {
    heldGroup = new THREE.Group();
    heldGroup.name = "heldBoxes";
    heldGroup.visible = false;
    const geometry = MAT.box(0.22, 0.14, 0.17);
    const material = MAT.get("chocolateBox");
    heldMesh = new THREE.InstancedMesh(geometry, material, 3);
    heldMesh.name = "heldBoxesMesh";
    heldMesh.frustumCulled = false;
    heldMesh.raycast = () => {};
    for (let i = 0; i < 3; i += 1) {
      dummy.position.set(0, -i * 0.145, 0);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      heldMesh.setMatrixAt(i, dummy.matrix);
    }
    heldMesh.instanceMatrix.needsUpdate = true;
    heldMesh.count = 0;
    heldGroup.add(heldMesh);
    if (GW.world.scene) GW.world.scene.add(heldGroup);
    else if (scene) scene.add(heldGroup);
  }

  function setHandCount(n) {
    handCount = clamp(Math.floor(Number(n) || 0), 0, 3);
    if (heldMesh) heldMesh.count = handCount;
    if (heldGroup) heldGroup.visible = handCount > 0;
    return true;
  }

  function getHeldState() {
    return {
      count: handCount,
      visible: !!(heldGroup && heldGroup.visible && handCount > 0),
      capacity: (T.hand && T.hand.stackCapacity) || 3,
      baseCapacity: (T.hand && T.hand.baseCapacity) || 1,
    };
  }

  function updateHeldBoxes(dt) {
    if (!heldGroup || !heldMesh) return;
    const camera = GW.world.camera;
    const count = clamp(handCount, 0, 3);
    heldGroup.visible = count > 0;
    heldMesh.count = count;
    if (!camera || count <= 0) return;
    heldBobPhase += dt;
    const bob = Math.sin(heldBobPhase * 2.1) * 0.006;
    camera.updateMatrixWorld();
    tmpVec.set(0.17, -0.31 + bob, -0.52).applyQuaternion(camera.quaternion);
    heldGroup.position.copy(camera.position).add(tmpVec);
    heldGroup.quaternion.copy(camera.quaternion);
    for (let i = 0; i < 3; i += 1) {
      dummy.position.set(0.012 * (i % 2 === 0 ? 1 : -1), -i * 0.145 + (1 - i) * 0.004, i * 0.006);
      dummy.rotation.set(0, (i - 1) * 0.06, i % 2 === 0 ? 0.035 : -0.03);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      heldMesh.setMatrixAt(i, dummy.matrix);
    }
    heldMesh.instanceMatrix.needsUpdate = true;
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
    openVisualDirty = true;
    delete panelTossed[index];
    if (GW.world.fx && GW.world.fx.burst) {
      const center = centers[index];
      GW.world.fx.burst("woodchips", new THREE.Vector3(center.x, center.y, center.z), 16, 0.02);
    }
    return true;
  }

  function addOpenCrateVisual(index) {
    if (openCrateSet[index]) return false;
    openCrates.push(index);
    openCrateSet[index] = true;
    openCrateIndex = index;
    crateDirty = true;
    openVisualDirty = true;
    return true;
  }

  function openCrate(index) {
    refreshFromState();
    if (!Number.isInteger(index) || index < 0 || index >= cells.length) return false;
    if (pile[index] <= 0) return false;
    const already = !!openCrateSet[index];
    if (!already) addOpenCrateVisual(index);
    openCrateIndex = index;
    /* one scripted panel toss per opening action (docs/10 §3.2); restored
     * saves show shells only and never re-toss panels */
    if (!panelTossed[index]) {
      panelTossed[index] = true;
      tossPanelsForOpen(index);
    }
    if (GW.world.fx && GW.world.fx.burst) {
      const center = centers[index];
      GW.world.fx.burst(
        "woodchips",
        new THREE.Vector3(center.x + crateSize.d / 2, center.y + crateSize.h / 2, center.z),
        12,
        0.02
      );
    }
    syncOpenVisuals();
    return true;
  }

  /* v0.7.1 has no close action (pried panels are gone for good); keep the old
   * API as a visual-only helper so any stale caller cannot crash. */
  function closeCrate(index) {
    refreshFromState();
    if (!openCrates.length) return false;
    let removed = false;
    if (Number.isInteger(index)) {
      if (openCrateSet[index]) {
        openCrates = openCrates.filter((value) => value !== index);
        delete openCrateSet[index];
        delete panelTossed[index];
        removed = true;
      }
    } else {
      openCrates = [];
      openCrateSet = Object.create(null);
      removed = true;
    }
    if (removed) {
      openCrateIndex = openCrates.length ? openCrates[openCrates.length - 1] : -1;
      crateDirty = true;
      openVisualDirty = true;
      syncOpenVisuals();
    }
    return removed;
  }

  function takeBoxVisual(crateIndex, boxIndex) {
    refreshFromState();
    if (!Number.isInteger(crateIndex) || crateIndex < 0 || crateIndex >= cells.length) return false;
    if (!openCrateSet[crateIndex]) return false;
    const remaining = pile[crateIndex] || 0;
    /* the removed box is the highest local index that is no longer counted */
    let localBox = Number.isInteger(boxIndex) && boxIndex >= 0 ? boxIndex : remaining;
    localBox = Math.max(0, Math.min(7, localBox));
    const center = centers[crateIndex];
    openBoxLocalPosition(localBox, tmpVec);
    if (GW.world.fx && GW.world.fx.burst) {
      GW.world.fx.burst(
        "sparkle",
        new THREE.Vector3(center.x + tmpVec.x, center.y + tmpVec.y, center.z + tmpVec.z),
        4
      );
    }
    if (remaining <= 0) {
      fadeEmptyCrate(crateIndex);
    }
    openVisualDirty = true;
    syncOpenVisuals();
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
      /* one InstancedMesh covers every open crate's boxes: use the hit's
       * instanceId to place the highlight on the right box. */
      let center = null;
      const mapped = Number.isInteger(instanceId) ? boxFromOpenInstance(instanceId) : null;
      if (mapped) {
        const crateCenter = centers[mapped.crateIndex];
        if (crateCenter) {
          openBoxLocalPosition(mapped.boxIndex, tmpVec);
          center = { x: crateCenter.x + tmpVec.x, y: crateCenter.y + tmpVec.y, z: crateCenter.z + tmpVec.z };
        }
      }
      if (!center) {
        object.getWorldPosition(tmpVec);
        center = { x: tmpVec.x, y: tmpVec.y, z: tmpVec.z };
      }
      highlightTargetKey = "crate-box:" + (mapped ? mapped.crateIndex + ":" + mapped.boxIndex : instanceId);
      setHighlightBox(center, { x: BOX.d + 0.04, y: BOX.h + 0.04, z: BOX.w + 0.04 });
    } else if (type === "table-box") {
      highlightTargetKey = "table-box:" + userData.slot;
      setHighlightBox(object.position, { x: BOX.w + 0.05, y: BOX.h + 0.05, z: BOX.d + 0.05 });
    } else if (type === "chocolate" || type === "wrapped-chocolate") {
      highlightTargetKey = type + ":" + userData.slot + ":" + userData.index;
      setHighlightBox(object.position, { x: CHOCO.w * 1.5, y: CHOCO.h * 4, z: CHOCO.d * 1.5 });
    } else if (type === "tear-pad") {
      highlightTargetKey = "tear-pad";
      setHighlightBox(
        { x: TEAR_PAD.x, y: tableTop() + PAD.h + 0.03, z: TEAR_PAD.z },
        { x: PAD.w + 0.08, y: 0.16, z: PAD.d + 0.08 }
      );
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
    /* ONE InstancedMesh carries every chocolate box inside every open crate;
     * interaction maps hit.instanceId through rig.boxFromOpenInstance(). */
    if (openBoxesMesh && openBoxesMesh.count > 0) list.push(openBoxesMesh);
    for (let slot = 0; slot < 5; slot += 1) {
      const body = tableBodies[slot];
      if (body && body.visible) list.push(body);
    }
    if (openTableBoxIndex >= 0) {
      for (const mesh of tableChocolates) if (mesh.visible) list.push(mesh);
    }
    if (tearPadBase) list.push(tearPadBase);
    for (const mesh of padChocolates) if (mesh.visible) list.push(mesh);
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
    const held = getHeldState();
    return {
      openCrates: openCrates.slice(),
      openCrateCount: openCrates.length,
      openCrate: openCrateIndex,
      openShellInstances,
      openBoxInstances,
      openShellCap: OPEN_SHELL_CAP,
      openBoxCap: OPEN_BOX_CAP,
      instancedCrateMeshes: 1,
      exposed,
      exposedCount: exposed.length,
      handCount,
      held,
      heldVisual: held,
      table,
      openTableBox: openTableBoxIndex,
      layer,
      padCount: padTarget,
      pad: { wrapped: padTarget, capacity: TEAR_PAD.capacity },
      padVisible: padShown,
      padCapacity: TEAR_PAD.capacity,
      tray: { chocolates: trayTarget, capacity: TRAY_CAPACITY },
      trayCount: trayTarget,
      trayCapacity: TRAY_CAPACITY,
      golden: getGoldenState(),
      visibleCrates,
      closedCrateInstances: Math.max(0, visibleCrates - openShellInstances),
      cells: cells.length,
      pileRemainingBoxes: pile.reduce((sum, value) => sum + value, 0),
      challenge,
      huntGolden,
      busy: isBusy(),
      actionSpeed,
      pressState,
      trayState,
      trayDragging,
      panels: { active: panelActiveCount, total: panels.length },
      panelPool: PANEL_POOL,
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
    /* multi-open shells + open-crate box instances (docs/10 §3.2) */
    if (openVisualDirty) syncOpenVisuals();
    /* state-driven openings (e.g. core openCrate without an explicit rig call)
     * still toss exactly one scripted panel per crate and never on restore */
    for (const index of openCrates) {
      if (!panelTossed[index]) {
        panelTossed[index] = true;
        tossPanelsForOpen(index);
      }
    }
    syncTableBoxes();
    if (trayTarget !== trayShown) {
      trayShown = trayTarget;
      updateTrayChocolateInstances();
    }
    if (padTarget !== padShown) {
      padShown = padTarget;
      updatePadVisuals();
    }
    if (heldMesh && heldMesh.count !== clamp(handCount, 0, 3)) {
      setHandCount(handCount);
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
    updatePanels(delta);
    updateAutoStamp(delta);
    updateGolden(delta);
    updateHighlight(delta);
    updateHeldBoxes(delta);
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
    if (openShellMesh) {
      openShellMesh.count = 0;
      openShellMesh.visible = false;
    }
    if (openBoxesMesh) {
      openBoxesMesh.count = 0;
      openBoxesMesh.visible = false;
    }
    for (const panel of panels) {
      panel.active = false;
      panel.mesh.visible = false;
      panel.material.opacity = 1;
    }
    panelActiveCount = 0;
    openShellInstances = 0;
    openBoxInstances = 0;
    openVisualDirty = true;
    if (ghostMesh) ghostMesh.visible = false;
    for (const body of tableBodies) {
      body.userData.pickingUp = false;
      body.userData.animating = false;
      body.scale.setScalar(1);
    }
    setHandCount(0);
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

  function reset(state) {
    if (!built) init(GW.world.scene || scene);
    if (!built) return false;
    applyDefaults();
    if (state) readState(state);
    prevPile = pile.slice();
    resetVisuals();
    /* restored saves show already-open shells only: never re-toss panels */
    for (const index of openCrates) panelTossed[index] = true;
    rebuildColliders();
    crateDirty = true;
    openVisualDirty = true;
    flushCrateInstances();
    syncOpenVisuals();
    trayShown = trayTarget;
    padShown = padTarget;
    updateTrayChocolateInstances();
    updatePadVisuals();
    syncTableBoxes();
    setHandCount(handCount);
    updateHeldBoxes(0);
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
    buildOpenVisuals();
    buildTableBoxes();
    buildTearPad();
    buildTray();
    buildPress();
    buildGolden();
    buildHighlight();
    buildGhost();
    buildHeldBoxes();
    applyDefaults();
    prevPile = pile.slice();
    crateDirty = true;
    labelDirty = true;
    openVisualDirty = true;
    flushCrateInstances();
    syncOpenVisuals();
    updateTrayChocolateInstances();
    updatePadVisuals();
    syncTableBoxes();
    setHandCount(0);
    updateHeldBoxes(0);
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
    if (openShellInstances > 0 && openShellMesh) return openShellMesh;
    return crateMesh;
  }

  function getPressObject() {
    return pressGroup;
  }

  /* ------------------------------------------------------------------ *
   * v0.7.1 mappings + API helpers (docs/10 §5)
   * ------------------------------------------------------------------ */

  function crateIndexFromOpenInstance(instanceId) {
    if (!Number.isInteger(instanceId) || instanceId < 0 || instanceId >= openShellMap.length) return -1;
    return Number.isInteger(openShellMap[instanceId]) ? openShellMap[instanceId] : -1;
  }

  function boxFromOpenInstance(instanceId) {
    if (!Number.isInteger(instanceId) || instanceId < 0 || instanceId >= openBoxCrateList.length) return null;
    const crateIndex = openBoxCrateList[instanceId];
    const boxIndex = openBoxIndexList[instanceId];
    if (!Number.isInteger(crateIndex) || !Number.isInteger(boxIndex)) return null;
    return { crateIndex, boxIndex };
  }

  function getOpenCrates() {
    return openCrates.slice();
  }

  function getPadState() {
    return { wrapped: padTarget, capacity: TEAR_PAD.capacity, visible: padShown };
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
    crateIndexFromOpenInstance,
    boxFromOpenInstance,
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
    setPadCount,
    getPadState,
    setHandCount,
    getHeldState,
    pressTray,
    getPressStrikeMs,
    eatFromTrayVisual,
    tossPanelsForOpen,
    updatePanels,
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
    getTearPadObject,
    getTearPadPosition,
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
  /* QA/frozen API: rig.openCrates is a function returning the current list. */
  GW.world.rig.openCrates = getOpenCrates;
  Object.defineProperty(GW.world.rig, "openShellMesh", {
    get() {
      return openShellMesh;
    },
    configurable: true,
  });
  Object.defineProperty(GW.world.rig, "openBoxesMesh", {
    get() {
      return openBoxesMesh;
    },
    configurable: true,
  });
})();
