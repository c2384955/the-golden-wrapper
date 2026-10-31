/* OWNER: interaction-dev — v0.7.3 interaction layer (docs/14 contract).
 *
 * v0.7.3 flow (docs/14 §2):
 *   LEFT   press: immediate action (pry crate, buy board, claim golden, eat a
 *          bare chocolate from tray/stack).  While the hand holds WRAPPED
 *          chocolate, holding LEFT for holdUnwrapMs (700 ms) fills the shell's
 *          crosshair ring and calls core.unwrapHeld ONCE; releasing / focus
 *          loss / pause / hand change cancels.  Pointing at tech-board/golden
 *          still executes immediately even with wrapped chocolate in hand.
 *   RIGHT  crate-box -> take 1 box; table-box -> pour; table-stack -> pick the
 *          whole stack into free capacity (same wrapped state) or put the held
 *          chocolate stack back/merge; table -> place box (empty slot) or place
 *          the held chocolate stack; tray -> hold-drag the tray anywhere valid
 *          on the table (release over the conveyor dock to dock); conveyor ->
 *          deposit held BARE chocolates (wrapped is rejected).
 *
 * Only the tray is draggable.  Input adds onPrimaryUp/onPrimaryCancel (see
 * src/input/input.js) and nothing else about mouse look/lock changes.
 *
 * Rules live in GW.core v5 (hand/stacks/tray/pry), picking policy in
 * GW.core.select when present (with an identical local fallback), visuals in
 * GW.world.rig.  This module only decides what happens and keeps the v0.7.2
 * invariants: same-frame dispatch, 1-frame debounce, per-target settle only, no
 * global lock, raycast/hover/prompt keep running during animations.
 */
(() => {
  const GW = window.GW;
  const COPY = GW.COPY;
  const T = GW.TUNING || {};
  const L = T.layout || {};
  const I = L.interact || {};
  const SIM = T.sim || {};
  const TIMINGS = T.timings || {};
  const RANGE = typeof I.range === "number" ? I.range : 2.6;
  const PITCH_LIMIT = ((L.look && L.look.pitchLimitDeg) || 80) * (Math.PI / 180);
  const INSET = typeof I.dragInset === "number" ? I.dragInset : 0.06;
  const CENTER = new THREE.Vector2(0, 0);
  const TABLE_SLOTS = 5;
  const TRAY_CAPACITY = (L.tray && typeof L.tray.capacity === "number" && L.tray.capacity) || 24;
  const CONVEYOR = L.conveyor || { x: 4.6, z: 0.6, dock: { w: 0.9, d: 0.56 } };
  const MAX_HIT_ORDER = 5;
  const MAX_RAY_HITS = 96;
  const BOXES_PER_CRATE = (T.pile && typeof T.pile.boxesPerCrate === "number" && T.pile.boxesPerCrate) || 8;
  // HOLD_UNWRAP_MS is a read-bar duration, not an animation: docs/14 freezes
  // 700 ms and the balance model uses the same number, so it is NOT scaled by
  // Sugar Rush (the unwrap animation itself is scaled by the rig/core).
  const HOLD_UNWRAP_MS = numOr(SIM.holdUnwrapMs, numOr(TIMINGS.holdUnwrapMs, 700));

  // English fallbacks for prompt keys; COPY v5 ships all of them, these only
  // protect the build while copy.json is mid-landing.
  const NEW_PROMPTS = {
    pryPanel: "PRY THE PANEL",
    pryMore: "PRY THE PANEL · {n} MORE",
    pryOpen: "PRY OPEN",
    takeBox: "TAKE CHOCOLATE BOX",
    handFull: "HAND FULL",
    placeBox: "PLACE BOX ON THE TABLE",
    tableFull: "TABLE FULL",
    pourBox: "POUR THE CHOCOLATES",
    boxPouring: "POURING",
    pickChocolate: "PICK UP CHOCOLATE",
    pickChocolateStack: "PICK UP {n} CHOCOLATES",
    placeChocolate: "PUT DOWN CHOCOLATES",
    placeOnTable: "DROP THE CHOCOLATES ON THE TABLE",
    holdUnwrap: "HOLD LEFT TO UNWRAP",
    unwrapBatch: "UNWRAPPING",
    unwrapFirst: "UNWRAP FIRST",
    trayOnlyBare: "ONLY UNWRAPPED CHOCOLATES",
    stateMismatch: "FINISH THIS STACK FIRST",
    stackFull: "STACK FULL",
    dragTray: "DRAG THE TRAY",
    dockTray: "DROP THE TRAY ON THE CONVEYOR",
    depositChocolate: "SEND TO THE CONVEYOR",
    conveyorRunning: "CONVEYOR RUNNING",
    trayDocked: "TRAY DOCKED",
    trayLocked: "TRAY LOCKED",
    trayFull: "TRAY FULL · RECYCLE",
    eat: "EAT (+SUGAR RUSH)",
    eatBlocked: "SUGAR RUSH ACTIVE",
    claim: "CLAIM THE GOLDEN WRAPPER",
    pileEmpty: "EMPTY PILE",
    crateEmpty: "EMPTY",
  };

  function numOr(value, fallback) {
    return typeof value === "number" && isFinite(value) ? value : fallback;
  }

  function okResult(result) {
    if (result === true) return true;
    return !!(result && typeof result === "object" && result.ok === true);
  }

  function reasonOf(result) {
    return result && typeof result === "object" && typeof result.reason === "string" ? result.reason : "";
  }

  GW.world = GW.world || {};
  GW.interaction = {};

  let camera = null;
  let state = null;
  let ready = false;
  const raycaster = new THREE.Raycaster();
  const aimPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.95);
  const aimPoint = new THREE.Vector3();
  const timers = [];
  let frame = 0;
  let hit = null;
  let hitOrder = [];
  let blocked = false;
  let blockedBy = "";
  let occluderType = "";
  let hovered = null;
  let hoveredInstance = -1;
  let yaw = Math.PI;
  let pitch = -0.06;
  let prompt = "";
  let dragging = false;
  let dragKind = "";
  let pouring = []; // [{slot, leftMs}] per-target pour settle
  let prySettles = []; // [{crateIndex, leftMs}] per-crate pry settle
  const hold = { active: false, elapsedMs: 0, ratio: 0, sig: "", completed: false, targetType: "" };
  let forcedRay = true;
  let rayCount = 0;
  let lastBoardHover = null;
  let lastSpeedMult = -1;
  let goldenClaimed = false;
  let phase = "idle";
  let lastDispatchFrame = -1;
  let lastClickLatencyMs = -1;
  let lastActionFrame = -1;
  let debounceDrops = 0;
  let rigStateCache = null;
  let rigStateFrame = -1;
  const apiGaps = Object.create(null);

  // ---------------------------------------------------------------------------
  // Safe API access helpers (rules/rig layers land independently; never throw)
  // ---------------------------------------------------------------------------

  function call(api, name) {
    if (!api || typeof api[name] !== "function") return null;
    const args = Array.prototype.slice.call(arguments, 2);
    try {
      return api[name].apply(api, args);
    } catch (error) {
      return null;
    }
  }

  function invoke(api, name, args) {
    if (!api || typeof api[name] !== "function") return null;
    try {
      return api[name].apply(api, args || []);
    } catch (error) {
      return null;
    }
  }

  function noteApiGap(name) {
    if (!name) return;
    apiGaps[name] = (apiGaps[name] || 0) + 1;
  }

  function coreCall(name) {
    const args = Array.prototype.slice.call(arguments, 1);
    const api = GW.core || {};
    const value = invoke(api, name, args);
    if (value === null) noteApiGap("core." + name);
    return value;
  }

  // Try several rig method names in order (the rig owner may rename a polish
  // helper; interaction never crashes when one is missing).
  function rigCall(names, args) {
    const rig = rigApi();
    for (let i = 0; i < names.length; i += 1) {
      const name = names[i];
      if (typeof rig[name] !== "function") continue;
      const value = invoke(rig, name, args || []);
      if (value !== null && value !== undefined) return value;
    }
    return null;
  }

  function rigApi() {
    return (GW.world && GW.world.rig) || {};
  }

  function boardApi() {
    return (GW.world && GW.world.board) || {};
  }

  function objectsApi() {
    return (GW.world && GW.world.objects) || {};
  }

  function dragApi() {
    return (GW.world && GW.world.drag) || {};
  }

  function derived() {
    if (GW.core && typeof GW.core.derived === "function") {
      try {
        return GW.core.derived(state) || {};
      } catch (error) {
        return {};
      }
    }
    return {};
  }

  function data() {
    return (state && state.data) || null;
  }

  function hasNode(id) {
    const info = derived();
    if (typeof info.has === "function") {
      try {
        return !!info.has(id);
      } catch (error) {
        return false;
      }
    }
    const d = data();
    return !!(d && Array.isArray(d.nodes) && d.nodes.indexOf(id) >= 0);
  }

  function noteAction() {
    const api = GW.core || {};
    if (typeof api.noteAction === "function") call(api, "noteAction", state);
  }

  function toast(text) {
    if (text && GW.hud && typeof GW.hud.toast === "function") GW.hud.toast(text, 1600);
  }

  function flash(text) {
    if (text && GW.hud && typeof GW.hud.flash === "function") GW.hud.flash(text, 1400);
  }

  // COPY.prompt with the local fallbacks above.
  function P(key) {
    const prompts = (COPY && COPY.prompt) || {};
    const value = prompts[key];
    if (typeof value === "string" && value) return value;
    return NEW_PROMPTS[key] || "";
  }

  function Pn(key, n) {
    const text = P(key);
    return text.replace("{n}", String(n));
  }

  // ---------------------------------------------------------------------------
  // Hand / stacks / tray / pry (data v5 reads; rules remain in GW.core)
  // ---------------------------------------------------------------------------

  function handItems() {
    const d = data();
    return d && Array.isArray(d.hand) ? d.hand : [];
  }

  function handCount() {
    const info = derived();
    if (typeof info.handCount === "number") return info.handCount;
    return handItems().length;
  }

  function handCapacity() {
    const info = derived();
    if (typeof info.handCapacity === "number") return info.handCapacity;
    const coreHand = GW.core && GW.core.hand;
    if (coreHand && typeof coreHand.capacity === "function") {
      const value = call(coreHand, "capacity", state);
      if (typeof value === "number" && isFinite(value)) return value;
    }
    // v5 fallback: base 1 + Stack I/II/III cumulative +1/+3/+5.
    const nodes = (data() && data().nodes) || [];
    let bonus = 0;
    if (nodes.indexOf("t1-stack1") >= 0) bonus = 1;
    if (nodes.indexOf("t1-stack2") >= 0) bonus = 3;
    if (nodes.indexOf("t1-stack3") >= 0) bonus = 5;
    return 1 + bonus;
  }

  function chocolateItems() {
    const out = [];
    for (const item of handItems()) if (item && item.kind === "chocolate") out.push(item);
    return out;
  }

  function handBoxCount() {
    let count = 0;
    for (const item of handItems()) if (item && item.kind === "box") count += 1;
    return count;
  }

  function handChocolateCount() {
    return chocolateItems().length;
  }

  function handChocolateState() {
    const items = chocolateItems();
    if (!items.length) return null;
    return items[0].wrapped === true;
  }

  function handWrappedCount() {
    let count = 0;
    for (const item of chocolateItems()) if (item.wrapped === true) count += 1;
    return count;
  }

  function handSignature() {
    return handCount() + ":" + handChocolateCount() + ":" + handWrappedCount() + ":" + handBoxCount();
  }

  function trayInfo() {
    const d = data();
    return d && d.tray && typeof d.tray === "object" ? d.tray : null;
  }

  function trayUnlocked() {
    const info = derived();
    if (typeof info.trayUnlocked === "boolean") return info.trayUnlocked;
    const coreTray = GW.core && GW.core.tray;
    if (coreTray && typeof coreTray.unlocked === "function") {
      const value = call(coreTray, "unlocked", state);
      if (typeof value === "boolean") return value;
    }
    if (trayInfo()) return true;
    return hasNode("t1-tray");
  }

  function trayCount() {
    const info = derived();
    if (typeof info.trayCount === "number") return info.trayCount;
    const tray = trayInfo();
    if (!tray) return 0;
    return Math.max(0, Math.floor(numOr(tray.chocolates, 0)));
  }

  function trayCapacity() {
    const info = derived();
    return typeof info.trayCapacity === "number" ? info.trayCapacity : TRAY_CAPACITY;
  }

  function trayPos() {
    const tray = trayInfo();
    if (!tray) return null;
    if (typeof tray.x !== "number" || typeof tray.z !== "number") return null;
    return { x: tray.x, z: tray.z };
  }

  function stacksList() {
    const d = data();
    return d && Array.isArray(d.stacks) ? d.stacks : [];
  }

  function stackById(stackId) {
    if (!Number.isInteger(stackId) || stackId < 0) return null;
    const list = stacksList();
    return list[stackId] && typeof list[stackId] === "object" ? list[stackId] : null;
  }

  function stackCount(stackId) {
    const st = stackById(stackId);
    if (!st) return 0;
    const coreStacks = GW.core && GW.core.stacks;
    if (coreStacks && typeof coreStacks.stackCount === "function") {
      const value = call(coreStacks, "stackCount", state, stackId);
      if (typeof value === "number" && isFinite(value)) return Math.max(0, Math.floor(value));
    }
    return popcountHex(st.remaining);
  }

  function stackWrapped(stackId) {
    const st = stackById(stackId);
    return !!(st && st.wrapped === true);
  }

  function stacksSnapshot() {
    const list = stacksList();
    const out = [];
    for (let i = 0; i < list.length; i += 1) {
      const st = list[i];
      if (!st || typeof st !== "object") continue;
      const count = stackCount(i);
      if (count <= 0) continue;
      out.push({
        stackId: i,
        slot: Number.isInteger(st.slot) ? st.slot : -1,
        x: numOr(st.x, 0),
        z: numOr(st.z, 0),
        count,
        wrapped: st.wrapped === true,
        seed: numOr(st.seed, -1),
      });
    }
    return out;
  }

  function popcountHex(value) {
    if (typeof value === "number" && isFinite(value)) {
      let n = value;
      let count = 0;
      while (n > 0) {
        count += n & 1;
        n >>>= 1;
      }
      return count;
    }
    if (typeof value !== "string") return 0;
    let count = 0;
    for (let i = 0; i < value.length; i += 1) {
      const nibble = parseInt(value.charAt(i), 16);
      if (Number.isNaN(nibble)) continue;
      count += (nibble & 1 ? 1 : 0) + (nibble & 2 ? 1 : 0) + (nibble & 4 ? 1 : 0) + (nibble & 8 ? 1 : 0);
    }
    return count;
  }

  function pryNeeded() {
    if (hasNode("t1-crowbar")) return Math.max(1, Math.floor(numOr(SIM.pryCrowbarNeeded, 1)));
    return Math.max(1, Math.floor(numOr(SIM.pryNeeded, 4)));
  }

  function pryProgress(crateIndex) {
    const d = data();
    if (!d || !d.pry || typeof d.pry !== "object") return 0;
    const value = d.pry[String(crateIndex)];
    return typeof value === "number" && isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
  }

  function sugarActive() {
    const info = derived();
    if (typeof info.sugarActive === "boolean") return info.sugarActive;
    const d = data();
    return !!(d && d.sugarRushMsLeft > 0);
  }

  function openCrateList() {
    const d = data();
    if (GW.core && typeof GW.core.openCrates === "function") {
      const list = call(GW.core, "openCrates", d);
      if (Array.isArray(list)) return list.slice();
    }
    if (d && Array.isArray(d.openCrates)) return d.openCrates.slice();
    return [];
  }

  function isCrateOpen(index) {
    if (!Number.isInteger(index) || index < 0) return false;
    if (GW.core && typeof GW.core.isCrateOpen === "function") {
      const value = call(GW.core, "isCrateOpen", data(), index);
      if (typeof value === "boolean") return value;
    }
    return openCrateList().indexOf(index) >= 0;
  }

  function isCrateExposed(index) {
    if (!Number.isInteger(index) || index < 0) return false;
    if (GW.core && typeof GW.core.isExposed === "function") {
      const value = call(GW.core, "isExposed", data(), index);
      if (typeof value === "boolean") return value;
    }
    const rig = rigApi();
    if (typeof rig.isCrateExposed === "function") {
      const value = call(rig, "isCrateExposed", index);
      if (typeof value === "boolean") return value;
    }
    return false;
  }

  function crateBoxCount(index) {
    const d = data();
    if (!Number.isInteger(index) || index < 0 || !d || !Array.isArray(d.pile)) return 0;
    const value = d.pile[index];
    return typeof value === "number" && isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
  }

  function tableBoxAt(slot) {
    const d = data();
    if (!Number.isInteger(slot) || slot < 0 || !d || !Array.isArray(d.table)) return null;
    return d.table[slot] && typeof d.table[slot] === "object" ? d.table[slot] : null;
  }

  function freeTableSlot() {
    if (GW.core && typeof GW.core.freeSlot === "function") {
      const value = call(GW.core, "freeSlot", state);
      if (Number.isInteger(value)) return value;
      if (value === null) return null;
    }
    const d = data();
    if (!d || !Array.isArray(d.table)) return null;
    const stacks = stacksList();
    for (let slot = 0; slot < TABLE_SLOTS; slot += 1) {
      if (d.table[slot]) continue;
      let occupied = false;
      for (let i = 0; i < stacks.length; i += 1) {
        const st = stacks[i];
        if (st && st.slot === slot && stackCount(i) > 0) {
          occupied = true;
          break;
        }
      }
      if (!occupied) return slot;
    }
    return null;
  }

  function goldenVisible() {
    const status = call(rigApi(), "getGoldenState");
    if (status && typeof status.visible === "boolean") return status.visible;
    const golden = call(rigApi(), "getGolden");
    return !!(golden && golden.visible);
  }

  function goldenSpawned() {
    const d = data();
    if (d && d.huntGolden === 1) return true;
    return goldenVisible();
  }

  // ---------------------------------------------------------------------------
  // Layout helpers (table plane, conveyor dock, tray validity)
  // ---------------------------------------------------------------------------

  function tableRect() {
    const world = GW.world || {};
    if (world.tableRect) return world.tableRect;
    const table = L.table || { length: 8.4, width: 1.6 };
    const center = table.center || { x: 0.9, z: 0.6 };
    return {
      minX: center.x - table.length / 2,
      maxX: center.x + table.length / 2,
      minZ: center.z - table.width / 2,
      maxZ: center.z + table.width / 2,
    };
  }

  function tableTopY() {
    const world = GW.world || {};
    if (typeof world.tableTopY === "number") return world.tableTopY;
    return (L.table && typeof L.table.topY === "number" && L.table.topY) || 0.95;
  }

  function inZone(x, z, zone, margin) {
    if (!zone || typeof x !== "number" || typeof z !== "number") return false;
    const m = margin || 0;
    return x >= zone.minX - m && x <= zone.maxX + m && z >= zone.minZ - m && z <= zone.maxZ + m;
  }

  function conveyorZone() {
    const rig = rigApi();
    if (typeof rig.getConveyorZone === "function") {
      const zone = call(rig, "getConveyorZone");
      if (zone && typeof zone.minX === "number") return zone;
    }
    const world = GW.world || {};
    if (world.zones && world.zones.conveyor) return world.zones.conveyor;
    if (world.conveyorZone) return world.conveyorZone;
    const dock = CONVEYOR.dock || { w: 0.9, d: 0.56 };
    const w = numOr(dock.w, 0.9);
    const d = numOr(dock.d, 0.56);
    const cx = numOr(CONVEYOR.x, 4.6);
    const cz = numOr(CONVEYOR.z, 0.6);
    return { minX: cx - w / 2, maxX: cx + w / 2, minZ: cz - d / 2, maxZ: cz + d / 2 };
  }

  function dockCenter() {
    const rig = rigApi();
    if (typeof rig.getConveyorDockPosition === "function") {
      const pos = call(rig, "getConveyorDockPosition");
      if (pos && typeof pos.x === "number" && typeof pos.z === "number") return { x: pos.x, z: pos.z };
    }
    return { x: numOr(CONVEYOR.x, 4.6), z: numOr(CONVEYOR.z, 0.6) };
  }

  function trayDocked() {
    const rig = rigApi();
    if (typeof rig.isTrayDocked === "function") {
      const value = call(rig, "isTrayDocked");
      if (typeof value === "boolean") return value;
    }
    const pos = trayPos();
    if (!pos) return false;
    return inZone(pos.x, pos.z, conveyorZone(), 0.02);
  }

  function aimTablePoint(fresh) {
    if (fresh && fresh.point && typeof fresh.point.x === "number" && typeof fresh.point.z === "number") {
      return { x: fresh.point.x, z: fresh.point.z };
    }
    if (!camera) return null;
    if (typeof camera.updateMatrixWorld === "function") camera.updateMatrixWorld();
    raycaster.setFromCamera(CENTER, camera);
    aimPlane.constant = -tableTopY();
    const point = raycaster.ray.intersectPlane(aimPlane, aimPoint);
    if (!point) return null;
    return { x: aimPoint.x, z: aimPoint.z };
  }

  function clampTablePoint(point) {
    if (!point) return null;
    const rect = tableRect();
    return {
      x: Math.max(rect.minX + INSET, Math.min(rect.maxX - INSET, point.x)),
      z: Math.max(rect.minZ + INSET, Math.min(rect.maxZ - INSET, point.z)),
    };
  }

  // ---------------------------------------------------------------------------
  // Player controller (same movement model as v0.7.2)
  // ---------------------------------------------------------------------------

  function spawnPoint() {
    const spawn = GW.world && GW.world.spawn;
    if (spawn && typeof spawn.x === "number" && typeof spawn.z === "number") {
      return {
        x: spawn.x,
        z: spawn.z,
        yaw: typeof spawn.yaw === "number" ? spawn.yaw : Math.PI,
        pitch: typeof spawn.pitch === "number" ? spawn.pitch : -0.06,
      };
    }
    return { x: 0.9, z: -1.9, yaw: Math.PI, pitch: -0.06 };
  }

  function resetPlayer() {
    if (!camera) return;
    const spawn = spawnPoint();
    const eyeY = (L.player && L.player.eyeY) || 1.6;
    camera.position.set(spawn.x, eyeY, spawn.z);
    yaw = spawn.yaw;
    pitch = spawn.pitch;
    applyView();
  }

  function applyView() {
    const eyeY = (L.player && L.player.eyeY) || 1.6;
    if (camera) camera.position.y = eyeY;
    if (GW.world && typeof GW.world.setView === "function") {
      call(GW.world, "setView", yaw, pitch);
    } else if (camera) {
      camera.rotation.set(pitch, yaw, 0, "YXZ");
    }
  }

  function worldBounds() {
    const world = GW.world || {};
    if (world.bounds) return world.bounds;
    const room = L.room;
    const inset = L.player.boundsInset;
    return {
      minX: -room.width / 2 + inset,
      maxX: room.width / 2 - inset,
      minZ: -room.depth / 2 + inset,
      maxZ: room.depth / 2 - inset,
    };
  }

  function colliders() {
    const world = GW.world || {};
    return Array.isArray(world.colliders) ? world.colliders : [];
  }

  function blockedAt(x, z) {
    const radius = L.player.radius;
    for (const collider of colliders()) {
      if (!collider) continue;
      if (
        x > collider.minX - radius &&
        x < collider.maxX + radius &&
        z > collider.minZ - radius &&
        z < collider.maxZ + radius
      ) {
        return true;
      }
    }
    return false;
  }

  function movePlayer(dx, dz) {
    if (!camera) return;
    const bounds = worldBounds();
    let x = camera.position.x;
    let z = camera.position.z;
    if (!blockedAt(x + dx, z)) x += dx;
    if (!blockedAt(x, z + dz)) z += dz;
    x = Math.max(bounds.minX, Math.min(bounds.maxX, x));
    z = Math.max(bounds.minZ, Math.min(bounds.maxZ, z));
    camera.position.x = x;
    camera.position.z = z;
  }

  function wrapYaw(value) {
    const twoPi = Math.PI * 2;
    let next = value % twoPi;
    if (next > Math.PI) next -= twoPi;
    if (next < -Math.PI) next += twoPi;
    return next;
  }

  // ---------------------------------------------------------------------------
  // Crosshair raycast + occlusion picking (docs/14 §6)
  // ---------------------------------------------------------------------------

  function interactables() {
    const list = [];
    const rig = rigApi();
    if (typeof rig.getInteractables === "function") {
      const rigList = call(rig, "getInteractables");
      if (Array.isArray(rigList)) for (const item of rigList) if (item) list.push(item);
    }
    const board = boardApi();
    if (typeof board.getInteractables === "function") {
      const boardList = call(board, "getInteractables");
      if (Array.isArray(boardList)) for (const item of boardList) if (item) list.push(item);
    }
    return list;
  }

  // Walk up from the intersected object to the first node carrying userData.type.
  function resolveRoot(object) {
    let node = object;
    let type = "";
    let index = -1;
    let id = "";
    while (node) {
      const info = node.userData;
      if (info) {
        if (!type && info.type) type = info.type;
        if (index < 0 && typeof info.index === "number") index = info.index;
        if (!id && info.id) id = info.id;
      }
      if (type) return { node, type, index, id };
      node = node.parent;
    }
    return { node: object, type: "", index: -1, id: "" };
  }

  function openBoxMapping(instanceId, userData) {
    let crateIndex = Number.isInteger(userData.crateIndex) ? userData.crateIndex : -1;
    let boxIndex = Number.isInteger(userData.boxIndex) ? userData.boxIndex : -1;
    const rig = rigApi();
    if (instanceId >= 0 && typeof rig.boxFromOpenInstance === "function") {
      const mapped = call(rig, "boxFromOpenInstance", instanceId);
      if (mapped && Number.isInteger(mapped.crateIndex)) {
        crateIndex = mapped.crateIndex;
        if (Number.isInteger(mapped.boxIndex)) boxIndex = mapped.boxIndex;
      }
    }
    // docs/14 §6: the invisible crate-box proxy uses the stable id
    // instanceId = crateIndex * boxesPerCrate + boxIndex.
    if ((crateIndex < 0 || boxIndex < 0) && instanceId >= 0) {
      crateIndex = Math.floor(instanceId / BOXES_PER_CRATE);
      boxIndex = instanceId % BOXES_PER_CRATE;
    }
    return { crateIndex, boxIndex };
  }

  function stackIdOf(instanceId, userData) {
    let id = Number.isInteger(userData.stackId) ? userData.stackId : -1;
    if (id < 0 && Number.isInteger(userData.id)) id = userData.id;
    const rig = rigApi();
    if (id < 0 && instanceId >= 0) {
      const names = ["stackFromInstance", "stackIdFromInstance", "stackFromProxy"];
      for (const name of names) {
        if (typeof rig[name] !== "function") continue;
        const mapped = call(rig, name, instanceId);
        if (Number.isInteger(mapped)) {
          id = mapped;
          break;
        }
        if (mapped && Number.isInteger(mapped.stackId)) {
          id = mapped.stackId;
          break;
        }
      }
    }
    if (id < 0 && Number.isInteger(userData.index)) id = userData.index;
    return id;
  }

  function crateFromShell(instanceId, userData) {
    const rig = rigApi();
    if (instanceId >= 0 && typeof rig.crateIndexFromOpenInstance === "function") {
      const mapped = call(rig, "crateIndexFromOpenInstance", instanceId);
      if (Number.isInteger(mapped)) return mapped;
    }
    if (Number.isInteger(userData.crateIndex)) return userData.crateIndex;
    return -1;
  }

  function normalizeHit(entry) {
    if (!entry || !entry.object) return null;
    const info = resolveRoot(entry.object);
    if (!info.type) return null;
    const node = info.node;
    const userData = (node && node.userData) || (entry.object && entry.object.userData) || {};
    const instanceId = Number.isInteger(entry.instanceId) ? entry.instanceId : -1;
    const type = info.type;
    const value = {
      object: entry.object,
      node,
      userData,
      point: entry.point || null,
      distance: typeof entry.distance === "number" ? entry.distance : 0,
      type,
      instanceId,
      index: Number.isInteger(userData.index) ? userData.index : info.index,
      id: userData.id || info.id || "",
      uv: entry.uv || null,
      crateIndex: -1,
      boxIndex: -1,
      stackId: -1,
      slot: -1,
      nodeId: null,
      exposed: false,
      crateOpen: false,
      couldLookahead: false,
      occluderType: "",
      verdict: "",
    };
    if (type === "tech-board") {
      value.nodeId = call(boardApi(), "hitFromUV", entry.uv) || null;
    } else if (type === "crate-pile") {
      const rig = rigApi();
      const mapped = typeof rig.crateIndexFromInstance === "function"
        ? call(rig, "crateIndexFromInstance", instanceId)
        : null;
      value.crateIndex = Number.isInteger(mapped) ? mapped : instanceId;
      if (value.crateIndex >= 0) {
        value.exposed = isCrateExposed(value.crateIndex);
        value.crateOpen = isCrateOpen(value.crateIndex);
      }
    } else if (type === "crate-box") {
      const mapping = openBoxMapping(instanceId, userData);
      value.crateIndex = mapping.crateIndex;
      value.boxIndex = mapping.boxIndex;
      if (mapping.crateIndex >= 0) {
        value.exposed = true;
        value.crateOpen = isCrateOpen(mapping.crateIndex);
      }
    } else if (type === "table-box") {
      value.slot = Number.isInteger(userData.slot) ? userData.slot : -1;
    } else if (type === "table-stack") {
      value.stackId = stackIdOf(instanceId, userData);
      const st = stackById(value.stackId);
      if (st) value.slot = Number.isInteger(st.slot) ? st.slot : -1;
    } else if (type === "occluder") {
      value.occluderType = typeof userData.occluder === "string" ? userData.occluder : "";
      if (value.occluderType === "shell") {
        value.crateIndex = crateFromShell(instanceId, userData);
        value.couldLookahead = value.crateIndex >= 0;
      }
    }
    return value;
  }

  function selectionContext() {
    const d = data() || {};
    const info = derived();
    const handNow = handCount();
    const trayNow = trayCount();
    return {
      state,
      data: d,
      derived: info,
      hand: handNow,
      handCount: handNow,
      handCapacity: handCapacity(),
      handFull: handNow >= handCapacity(),
      handChocolates: { count: handChocolateCount(), wrapped: handWrappedCount() },
      handChocolateState: handChocolateState(),
      handItems: handItems().slice(),
      trayUnlocked: trayUnlocked(),
      trayCount: trayNow,
      trayCapacity: trayCapacity(),
      trayFull: trayNow >= trayCapacity(),
      trayDocked: trayDocked(),
      table: Array.isArray(d.table) ? d.table : [],
      stacks: stacksSnapshot(),
      stackList: stacksList(),
      stackCount: function (stackId) {
        return stackCount(stackId);
      },
      stackExists: function (stackId) {
        return !!stackById(stackId) && stackCount(stackId) > 0;
      },
      stackWrapped: function (stackId) {
        return stackWrapped(stackId);
      },
      stackAt: function (stackId) {
        const st = stackById(stackId);
        if (!st) return null;
        return { slot: st.slot, wrapped: st.wrapped, count: stackCount(stackId) };
      },
      pile: Array.isArray(d.pile) ? d.pile : [],
      openCrates: openCrateList(),
      pouring: pouringSlots(),
      pouringSlots: pouringSlots(),
      isSlotPouring,
      isCrateOpen,
      isExposed: isCrateExposed,
      crateBoxCount,
      pileHasBit: function () {
        return false; // v0.7.3 stacks are addressed by stackId, not per-bit
      },
      pryProgress,
      pryNeeded: pryNeeded(),
      crowbar: hasNode("t1-crowbar"),
      canPry: true,
      goldenVisible: goldenVisible(),
      goldenSpawned: goldenSpawned(),
      goldenClaimed,
      sugarActive: sugarActive(),
      challenge: d.challenge,
      nodes: Array.isArray(d.nodes) ? d.nodes : [],
      hasNode,
      has: hasNode,
      mode: "look",
      crateIndexFromInstance: function (id) {
        const rig = rigApi();
        return typeof rig.crateIndexFromInstance === "function" ? call(rig, "crateIndexFromInstance", id) : id;
      },
      boxFromOpenInstance: function (id) {
        return openBoxMapping(id, {});
      },
      stackFromInstance: function (id) {
        const rig = rigApi();
        if (typeof rig.stackFromInstance === "function") return call(rig, "stackFromInstance", id);
        return null;
      },
    };
  }

  // Local fallback of docs/14 §6: first target wins, first blocker stops, shell
  // lookahead prefers a crate-box proxy inside the same crate.
  function classifyLocal(item) {
    const type = item.type;
    if (type === "crate-pile") {
      if (!Number.isInteger(item.crateIndex) || item.crateIndex < 0) return "blocker";
      if (item.crateOpen || isCrateOpen(item.crateIndex)) return "blocker";
      if (!item.exposed) return "blocker";
      return crateBoxCount(item.crateIndex) > 0 ? "target" : "blocker";
    }
    if (type === "crate-box") {
      const valid =
        item.crateIndex >= 0 &&
        item.boxIndex >= 0 &&
        isCrateOpen(item.crateIndex) &&
        crateBoxCount(item.crateIndex) > item.boxIndex;
      return valid ? "target" : "blocker";
    }
    if (type === "table-box") {
      if (!Number.isInteger(item.slot) || item.slot < 0) return "blocker";
      if (isSlotPouring(item.slot)) return "ignore"; // docs/14 §6: pouring boxes are inert
      return tableBoxAt(item.slot) ? "target" : "blocker";
    }
    if (type === "table-stack") {
      if (!Number.isInteger(item.stackId) || item.stackId < 0) return "ignore";
      const st = stackById(item.stackId);
      if (st && Number.isInteger(st.slot) && isSlotPouring(st.slot)) return "ignore";
      return stackCount(item.stackId) > 0 ? "target" : "ignore";
    }
    if (type === "tray") return "target";
    if (type === "conveyor") return "target";
    if (type === "golden") return goldenSpawned() ? "target" : "ignore";
    if (type === "tech-board") return "target";
    if (type === "table") return handCount() > 0 ? "target" : "blocker";
    if (type === "occluder") return "blocker";
    return "ignore";
  }

  function verdictOf(result) {
    if (typeof result === "string") return result;
    if (result && typeof result === "object") {
      const verdict = typeof result.verdict === "string" ? result.verdict : result.kind;
      if (verdict === "target" || verdict === "blocker" || verdict === "ignore") return verdict;
      if (verdict === "blocked") return "blocker";
      if (verdict === "none") return "ignore";
      if (result.target === true) return "target";
    }
    return "";
  }

  // docs/14 §4: GW.core.select owns the v0.7.3 policy; the local fallback above
  // is only used while the rules layer is absent so the layer never goes inert.
  function classifyVerdict(item, ctx) {
    const select = GW.core && GW.core.select;
    if (select && typeof select.classify === "function") {
      const verdict = verdictOf(call(select, "classify", item, ctx || selectionContext()));
      if (verdict === "target" || verdict === "blocker" || verdict === "ignore") return verdict;
    }
    return classifyLocal(item);
  }

  function selectionFromIndex(index, hits) {
    if (!Number.isInteger(index)) return null;
    if (index === -1) return { hit: null, index: -1, blocked: false, blockedBy: "", occluderType: "" };
    if (index < 0 || index >= hits.length) return null;
    return { hit: hits[index], index, blocked: false, blockedBy: "", occluderType: "" };
  }

  function interpretSelection(result, hits) {
    if (result === null || result === undefined) return null;
    if (typeof result === "number") return selectionFromIndex(result, hits);
    if (typeof result !== "object") return null;
    const verdict = verdictOf(result);
    let built = null;
    if (verdict === "target") {
      const candidate = result.hit || null;
      if (typeof result.index === "number" && result.index >= 0) built = selectionFromIndex(result.index, hits);
      if (!built && candidate && typeof candidate === "object") {
        const index = hits.indexOf(candidate);
        if (index >= 0) built = { hit: candidate, index, blocked: false, blockedBy: "", occluderType: "" };
      }
      if (!built || !built.hit) return null;
      built.blocked = false;
    } else if (verdict === "blocker") {
      built = {
        hit: null,
        index: typeof result.index === "number" ? result.index : -1,
        blocked: true,
        blockedBy: "",
        occluderType: "",
      };
    } else if (verdict === "ignore") {
      return null;
    } else {
      if (typeof result.index === "number") built = selectionFromIndex(result.index, hits);
      if (!built) return null;
      if (typeof result.blocked === "boolean") built.blocked = result.blocked && !built.hit;
    }
    if (built.blocked) {
      built.hit = null;
      const blockedByValue = result.blockedBy;
      if (blockedByValue && typeof blockedByValue === "object") {
        built.blockedBy = String(blockedByValue.type || blockedByValue.verdict || blockedByValue.reason || "");
        if (typeof blockedByValue.occluderType === "string" && blockedByValue.occluderType) {
          built.occluderType = blockedByValue.occluderType;
        }
      } else if (typeof blockedByValue === "string") {
        built.blockedBy = blockedByValue;
      }
      if (!built.occluderType && typeof result.occluderType === "string" && result.occluderType) {
        built.occluderType = result.occluderType;
      }
    }
    return built;
  }

  function selectLocal(hits, ctx) {
    for (let index = 0; index < hits.length; index += 1) {
      const item = hits[index];
      item.verdict = classifyVerdict(item, ctx);
      if (item.verdict === "target") {
        return { hit: item, index, blocked: false, blockedBy: "", occluderType: "" };
      }
      if (item.verdict === "blocker") {
        // docs/14 §6 shell lookahead: if this shell is the nearest hit but a
        // crate-box proxy of the SAME crate follows, prefer the box.
        if (item.type === "occluder" && item.occluderType === "shell" && item.couldLookahead) {
          for (let next = index + 1; next < hits.length; next += 1) {
            const candidate = hits[next];
            if (candidate.type !== "crate-box") continue;
            if (candidate.crateIndex !== item.crateIndex) continue;
            candidate.verdict = classifyVerdict(candidate, ctx);
            if (candidate.verdict === "target") {
              return { hit: candidate, index: next, blocked: false, blockedBy: "", occluderType: "" };
            }
          }
        }
        return {
          hit: null,
          index,
          blocked: true,
          blockedBy: item.occluderType || item.type,
          occluderType: item.occluderType || "",
        };
      }
    }
    return { hit: null, index: -1, blocked: false, blockedBy: "", occluderType: "" };
  }

  function selectHit(hits, ctx) {
    const select = GW.core && GW.core.select;
    if (select && typeof select.pick === "function") {
      const interpreted = interpretSelection(call(select, "pick", hits, ctx), hits);
      if (interpreted && (interpreted.hit || interpreted.blocked)) return interpreted;
    }
    return selectLocal(hits, ctx);
  }

  function raycastNow() {
    if (!camera) return null;
    const eyeY = (L.player && L.player.eyeY) || 1.6;
    camera.position.y = eyeY;
    if (typeof camera.updateMatrixWorld === "function") camera.updateMatrixWorld();
    raycaster.setFromCamera(CENTER, camera);
    raycaster.far = RANGE;
    refreshRigState(true);
    const list = interactables();
    hitOrder = [];
    if (!list.length) {
      hit = null;
      blocked = false;
      blockedBy = "";
      occluderType = "";
      return null;
    }
    let raw = [];
    try {
      raw = raycaster.intersectObjects(list, true);
    } catch (error) {
      raw = [];
    }
    rayCount += 1;
    const hits = [];
    for (const entry of raw) {
      if (!entry || (typeof entry.distance === "number" && entry.distance > RANGE)) continue;
      const value = normalizeHit(entry);
      if (!value) continue;
      hits.push(value);
      if (hits.length >= MAX_RAY_HITS) break;
    }
    const ctx = selectionContext();
    for (let i = 0; i < hits.length && hitOrder.length < MAX_HIT_ORDER; i += 1) {
      const item = hits[i];
      item.verdict = classifyVerdict(item, ctx);
      hitOrder.push({
        type: item.type,
        distance: typeof item.distance === "number" ? Math.round(item.distance * 1000) / 1000 : 0,
        instanceId: item.instanceId,
        stackId: item.stackId,
        slot: item.slot,
        crateIndex: item.crateIndex,
        boxIndex: item.boxIndex,
        exposed: item.exposed,
        crateOpen: item.crateOpen,
        occluder: item.occluderType,
        verdict: item.verdict,
      });
    }
    const selection = selectHit(hits, ctx);
    hit = selection.hit || null;
    blocked = !hit && !!selection.blocked;
    blockedBy = blocked ? selection.blockedBy || "" : "";
    occluderType = blocked ? selection.occluderType || "" : "";
    return hit;
  }

  function syncBoardHover(nodeId) {
    const next = nodeId || null;
    if (next === lastBoardHover) return;
    lastBoardHover = next;
    call(boardApi(), "setHover", next);
  }

  function setHighlight(node, on, instanceId) {
    if (!node) return;
    const rig = rigApi();
    const handled = invoke(rig, "setHighlight", [node, on, instanceId]);
    if (handled === true) return;
    if (!on) {
      call(rig, "clearHighlights");
      return;
    }
    const userData = node.userData || {};
    const type = userData.type || "";
    if (type === "crate-pile") call(rig, "setCrateHighlight", instanceId, on);
    else if (type === "table-box") call(rig, "setTableBoxHighlight", userData.slot, on);
    else if (type === "tray") call(rig, "setTrayHighlight", on);
    else if (type === "golden") call(rig, "setGoldenHighlight", on);
  }

  function hoverInstanceOf(found) {
    if (!found) return -1;
    if (found.type === "crate-pile" || found.type === "crate-box") return found.instanceId;
    if (found.type === "table-stack") return found.instanceId;
    return -1;
  }

  function applyHover() {
    const type = hit ? hit.type : "";
    if (type === "tech-board") {
      syncBoardHover(hit.nodeId);
      if (hovered) {
        setHighlight(hovered, false, hoveredInstance);
        hovered = null;
        hoveredInstance = -1;
      }
      return;
    }
    syncBoardHover(null);
    const node = hit ? hit.node : null;
    const instanceId = hoverInstanceOf(hit);
    if (node === hovered && instanceId === hoveredInstance) return;
    if (hovered) setHighlight(hovered, false, hoveredInstance);
    hovered = node;
    hoveredInstance = instanceId;
    if (hovered) setHighlight(hovered, true, instanceId);
  }

  function clearHover() {
    syncBoardHover(null);
    if (!hovered) return;
    setHighlight(hovered, false, hoveredInstance);
    hovered = null;
    hoveredInstance = -1;
  }

  // ---------------------------------------------------------------------------
  // Timers + per-target settle (pour slot, pry crate).  No global action lock.
  // ---------------------------------------------------------------------------

  const TIMING_KEYS = {
    pryPanel: ["pryPanelMs"],
    pryShake: ["pryShakeMs"],
    prySettle: ["prySettleMs"],
    pour: ["pourMs"],
    takeBox: ["takeBoxMs"],
    placeBox: ["placeBoxMs"],
    unwrap: ["unwrapMs"],
    dropArc: ["dropArcMs"],
    eat: ["eatMs"],
    buy: ["buyMs"],
    trayDock: ["trayDockMs"],
    conveyorOpen: ["conveyorOpenMs"],
    conveyorRun: ["conveyorRunMs"],
  };

  function schedule(delayMs, callback) {
    timers.push({ leftMs: Math.max(0, delayMs || 0), callback });
  }

  function updateTimers(dtMs) {
    for (let i = timers.length - 1; i >= 0; i -= 1) {
      const timer = timers[i];
      timer.leftMs -= dtMs;
      if (timer.leftMs > 0) continue;
      timers.splice(i, 1);
      try {
        timer.callback();
      } catch (error) {
        // A late callback must never break the frame loop.
      }
    }
  }

  function rawTiming(name, fallback) {
    const keys = TIMING_KEYS[name] || [name + "Ms"];
    for (const key of keys) {
      const value = TIMINGS[key];
      if (typeof value === "number" && isFinite(value) && value >= 0) return value;
    }
    return typeof fallback === "number" ? fallback : 400;
  }

  function scaledMs(baseMs) {
    let ms = baseMs;
    if (GW.core && typeof GW.core.actionDuration === "function") {
      const value = call(GW.core, "actionDuration", state, baseMs);
      if (typeof value === "number" && isFinite(value) && value > 0) ms = value;
    }
    return Math.max(60, ms);
  }

  function worldActionMult() {
    const info = derived();
    const anim = typeof info.animTimeMult === "number" ? info.animTimeMult : 1;
    const action = typeof info.actionTimeMult === "number" ? info.actionTimeMult : 1;
    return Math.max(0.05, anim * action);
  }

  function syncWorldSpeed() {
    const mult = worldActionMult();
    if (Math.abs(mult - lastSpeedMult) < 0.005) return;
    lastSpeedMult = mult;
    call(rigApi(), "setActionSpeed", mult);
    const api = objectsApi();
    if (typeof api.setActionTimeScale === "function") call(api, "setActionTimeScale", mult);
  }

  function beginPourSettle(slot) {
    if (!Number.isInteger(slot) || slot < 0) return;
    const ms = scaledMs(rawTiming("pour", 1400));
    let entry = null;
    for (const item of pouring) if (item.slot === slot) entry = item;
    if (!entry) {
      entry = { slot, leftMs: ms, durationMs: ms };
      pouring.push(entry);
    } else {
      entry.leftMs = ms;
      entry.durationMs = ms;
    }
  }

  function updatePouring(dtMs) {
    if (!pouring.length) return;
    for (let i = pouring.length - 1; i >= 0; i -= 1) {
      const entry = pouring[i];
      entry.leftMs -= dtMs;
      if (entry.leftMs > 0) continue;
      pouring.splice(i, 1);
      forcedRay = true;
    }
  }

  function pouringSlots() {
    const out = [];
    for (const entry of pouring) if (out.indexOf(entry.slot) < 0) out.push(entry.slot);
    const info = refreshRigState();
    const list = info && Array.isArray(info.pouring) ? info.pouring : [];
    for (const item of list) {
      const slot = typeof item === "number" ? item : item && item.slot;
      if (Number.isInteger(slot) && out.indexOf(slot) < 0) out.push(slot);
    }
    out.sort((a, b) => a - b);
    return out;
  }

  function isSlotPouring(slot) {
    if (!Number.isInteger(slot) || slot < 0) return false;
    for (const entry of pouring) if (entry.slot === slot) return true;
    const rig = rigApi();
    if (typeof rig.isSlotPouring === "function") {
      const value = call(rig, "isSlotPouring", slot);
      if (typeof value === "boolean") return value;
    }
    return pouringSlots().indexOf(slot) >= 0;
  }

  function beginPrySettle(crateIndex) {
    if (!Number.isInteger(crateIndex) || crateIndex < 0) return;
    const ms = scaledMs(rawTiming("prySettle", 300));
    let entry = null;
    for (const item of prySettles) if (item.crateIndex === crateIndex) entry = item;
    if (!entry) prySettles.push({ crateIndex, leftMs: ms });
    else entry.leftMs = ms;
  }

  function updatePrySettles(dtMs) {
    if (!prySettles.length) return;
    for (let i = prySettles.length - 1; i >= 0; i -= 1) {
      const entry = prySettles[i];
      entry.leftMs -= dtMs;
      if (entry.leftMs > 0) continue;
      prySettles.splice(i, 1);
      forcedRay = true;
    }
  }

  function isPrySettling(crateIndex) {
    for (const entry of prySettles) if (entry.crateIndex === crateIndex) return true;
    return false;
  }

  // ---------------------------------------------------------------------------
  // LEFT actions — dispatched synchronously into the core (same frame)
  // ---------------------------------------------------------------------------

  function startPry(crateIndex) {
    if (!state) return false;
    if (!Number.isInteger(crateIndex) || crateIndex < 0) return false;
    if (isCrateOpen(crateIndex)) return false;
    if (isPrySettling(crateIndex)) return false;
    const needed = pryNeeded();
    const result = coreCall("pryCrate", state, crateIndex);
    if (!okResult(result)) {
      const reason = reasonOf(result);
      if (reason === "settle" || reason === "busy") return false;
      return false;
    }
    noteAction();
    forcedRay = true;
    beginPrySettle(crateIndex);
    const opened = !!(result && result.opened === true) || isCrateOpen(crateIndex);
    const progress = Math.max(
      1,
      Math.floor(numOr(result && result.progress, numOr(result && result.hits, opened ? needed : pryProgress(crateIndex) + 1)))
    );
    const need = Math.max(1, Math.floor(numOr(result && result.needed, needed)));
    if (opened) {
      rigCall(["openCrate"], [crateIndex]);
    } else {
      rigCall(["rattlePanelVisual", "rattlePanel", "pryPanelVisual"], [crateIndex, progress, need]);
    }
    return true;
  }

  function startTakeBox(crateIndex, boxIndex) {
    if (!state) return false;
    if (handCount() >= handCapacity()) {
      toast(P("handFull"));
      return false;
    }
    const result = coreCall("takeBox", state, crateIndex);
    if (!okResult(result)) {
      if (reasonOf(result) === "handFull") toast(P("handFull"));
      return false;
    }
    noteAction();
    forcedRay = true;
    rigCall(["takeBoxVisual"], [crateIndex, Number.isInteger(boxIndex) ? boxIndex : -1]);
    return true;
  }

  function startPourBox(slot) {
    if (!state) return false;
    if (!Number.isInteger(slot) || slot < 0 || slot >= TABLE_SLOTS) return false;
    if (isSlotPouring(slot)) return false;
    if (!tableBoxAt(slot)) return false;
    const result = coreCall("pourBox", state, slot);
    if (!okResult(result)) return false;
    noteAction();
    rigCall(["pourBox", "pourBoxVisual", "pourTableBox"], [slot]);
    beginPourSettle(slot);
    forcedRay = true;
    return true;
  }

  function startPlaceBox() {
    if (!state) return false;
    if (handBoxCount() <= 0) return false;
    const slot = freeTableSlot();
    if (slot === null || slot === undefined) {
      toast(P("tableFull"));
      return false;
    }
    const result = coreCall("placeBox", state, slot);
    if (!okResult(result)) {
      const reason = reasonOf(result);
      if (reason === "occupied" || reason === "slot") toast(P("tableFull"));
      return false;
    }
    noteAction();
    forcedRay = true;
    const handled = rigCall(["placeBoxVisual"], [slot]);
    if (handled !== true) call(rigApi(), "syncTable", state);
    return true;
  }

  function startEat(kind, stackId) {
    if (!state) return false;
    if (sugarActive()) {
      toast(P("eatBlocked"));
      return false;
    }
    if (kind === "tray" && (!trayUnlocked() || trayCount() <= 0)) return false;
    if (kind === "stack" && stackCount(stackId) <= 0) return false;
    const source = kind === "stack" ? { kind: "stack", stackId } : { kind: "tray" };
    const result = coreCall("eatChocolate", state, source);
    if (!okResult(result)) {
      const reason = reasonOf(result);
      if (reason === "sugarActive") toast(P("eatBlocked"));
      else if (reason === "wrapped") toast(P("unwrapFirst"));
      return false;
    }
    noteAction();
    forcedRay = true;
    rigCall(["eatChocolateVisual"], [{ source: kind, stackId: Number.isInteger(stackId) ? stackId : -1 }]);
    return true;
  }

  function buyTechBoard(nodeId) {
    if (!nodeId || !state) return false;
    const core = GW.core;
    if (!core || typeof core.buyNode !== "function") {
      noteApiGap("core.buyNode");
      return false;
    }
    const failText = boardPromptFor(nodeId);
    const result = call(core, "buyNode", state, nodeId);
    if (result && result.ok) {
      const label = COPY.nodes && COPY.nodes[nodeId] ? COPY.nodes[nodeId].label : nodeId;
      const installed = (COPY.board && COPY.board.installed) || "INSTALLED";
      flash(`${installed} · ${label}`);
      forcedRay = true;
      return true;
    }
    if (failText) toast(failText);
    return false;
  }

  function boardPromptFor(nodeId) {
    if (!nodeId || !state) return "";
    const board = boardApi();
    if (typeof board.promptFor !== "function") return "";
    return call(board, "promptFor", state, nodeId) || "";
  }

  function claimGolden() {
    if (!state || goldenClaimed) return false;
    if (state.ended) return false;
    if (!goldenSpawned()) return false;
    const core = GW.core;
    if (!core || typeof core.claimGolden !== "function") return false;
    const result = call(core, "claimGolden", state);
    if (!result || !result.ok) return false;
    goldenClaimed = true;
    rigCall(["goldenBurst"]);
    forcedRay = true;
    return true;
  }

  // ---------------------------------------------------------------------------
  // RIGHT actions — pick/place chocolate stacks, boxes, pour, tray drag, conveyor
  // ---------------------------------------------------------------------------

  function pickStack(stackId) {
    if (!state) return false;
    const st = stackById(stackId);
    if (!st || stackCount(stackId) <= 0) return false;
    const wrapped = st.wrapped === true;
    const heldState = handChocolateState();
    if (heldState !== null && heldState !== wrapped) {
      toast(P("stateMismatch"));
      return false;
    }
    if (handCount() >= handCapacity()) {
      toast(P("handFull"));
      return false;
    }
    const result = coreCall("pickChocolate", state, stackId);
    if (!okResult(result)) {
      const reason = reasonOf(result);
      if (reason === "handFull") toast(P("handFull"));
      else if (reason === "state" || reason === "stateMismatch") toast(P("stateMismatch"));
      return false;
    }
    noteAction();
    forcedRay = true;
    const count = Math.max(1, Math.floor(numOr(result && result.count, 1)));
    const pickedWrapped = result && typeof result.wrapped === "boolean" ? result.wrapped : wrapped;
    rigCall(["pickChocolateVisual"], [{ source: "stack", stackId, count, wrapped: pickedWrapped }]);
    return true;
  }

  function pickFromTray() {
    if (!state) return false;
    if (!trayUnlocked() || trayCount() <= 0) return false;
    if (handChocolateState() === true) {
      toast(P("stateMismatch"));
      return false;
    }
    if (handCount() >= handCapacity()) {
      toast(P("handFull"));
      return false;
    }
    const result = coreCall("pickTrayChocolate", state);
    if (!okResult(result)) {
      const reason = reasonOf(result);
      if (reason === "handFull") toast(P("handFull"));
      else if (reason === "state") toast(P("stateMismatch"));
      return false;
    }
    noteAction();
    forcedRay = true;
    const count = Math.max(1, Math.floor(numOr(result && result.count, 1)));
    rigCall(["pickChocolateVisual"], [{ source: "tray", stackId: -1, count, wrapped: false }]);
    return true;
  }

  // Core validates hand state and placement; this layer only routes the toast.
  function placeHeldChocolates(target) {
    if (!state) return false;
    const total = handChocolateCount();
    if (total <= 0) return false;
    const wrapped = handWrappedCount();
    if (wrapped > 0 && wrapped < total) {
      toast(P("stateMismatch"));
      return false;
    }
    if (target.kind === "tray" && !trayUnlocked()) {
      toast(P("trayLocked"));
      return false;
    }
    const result = coreCall("placeChocolates", state, target);
    if (!okResult(result)) {
      const reason = reasonOf(result);
      if (reason === "trayFull") toast(P("trayFull"));
      else if (reason === "wrapped") toast(P("trayOnlyBare"));
      else if (reason === "locked") toast(P("trayLocked"));
      else if (reason === "stacksFull" || reason === "stackFull") toast(P("stackFull"));
      else if (reason === "tableFull") toast(P("tableFull"));
      else if (reason === "state") toast(P("stateMismatch"));
      return false;
    }
    noteAction();
    forcedRay = true;
    const count = Math.max(1, Math.floor(numOr(result && result.count, total)));
    const docked = !!(result && result.docked);
    rigCall(["placeChocolatesVisual", "placeChocolateVisual"], [{ target, count, docked }]);
    if (docked) rigCall(["beginConveyorDeposit", "conveyorDepositVisual"], [{ count }]);
    return true;
  }

  function depositHeldChocolates() {
    if (!state) return false;
    const total = handChocolateCount();
    if (total <= 0) return false;
    if (handWrappedCount() > 0) {
      toast(P("unwrapFirst"));
      return false;
    }
    const result = coreCall("depositHeldChocolates", state);
    if (!okResult(result)) {
      if (reasonOf(result) === "wrapped") toast(P("unwrapFirst"));
      return false;
    }
    noteAction();
    forcedRay = true;
    const count = Math.max(1, Math.floor(numOr(result && result.count, total)));
    rigCall(["beginConveyorDeposit", "conveyorDepositVisual"], [{ count }]);
    return true;
  }

  // Tray movement: core.setTrayPosition is the authoritative validator (table
  // footprint, box/stack overlaps, dock overhang); the rig then follows the
  // committed position.  Returns the core result so the caller can decide
  // between commit (drag.end) and restore (drag.cancel).
  function commitTrayPosition(x, z) {
    if (!state) return { ok: false, reason: "noState" };
    const result = coreCall("setTrayPosition", state, x, z);
    if (!okResult(result)) return result || { ok: false, reason: "unavailable" };
    rigCall(["setTrayPositionVisual"], [result.x, result.z, { docked: !!result.docked }]);
    noteAction();
    forcedRay = true;
    return result;
  }

  // Dock arrival: hatch opens + belt runs; every bare chocolate is credited once
  // (docs/14 §2.4).  The tray stays docked and empty.
  function depositDockedTray() {
    if (!state || !trayDocked()) return false;
    const count = trayCount();
    let result = null;
    if (count > 0) {
      result = coreCall("recycleTray", state);
      if (!okResult(result)) noteApiGap("core.recycleTray");
    }
    const credited = okResult(result) ? Math.max(1, Math.floor(numOr(result && result.count, count))) : count;
    rigCall(["beginConveyorDeposit", "conveyorDepositVisual"], [{ count: credited }]);
    noteAction();
    forcedRay = true;
    return okResult(result);
  }

  function startTrayDrag() {
    if (!state) return false;
    if (!trayUnlocked()) return false;
    const tray = call(rigApi(), "getTrayObject");
    if (!tray) return false;
    const drag = dragApi();
    if (!drag || typeof drag.begin !== "function") return false;
    if (!drag.begin(tray, "tray", { mode: "table" })) return false;
    dragging = true;
    dragKind = "tray";
    phase = "dragging";
    prompt = "";
    clearHover();
    forcedRay = true;
    return true;
  }

  // ---------------------------------------------------------------------------
  // Long-press unwrap (docs/14 §2.2)
  // ---------------------------------------------------------------------------

  function canHoldUnwrap() {
    return handWrappedCount() > 0;
  }

  function startUnwrapHold(fresh) {
    if (!state || hold.active) return false;
    if (!canHoldUnwrap()) return false;
    if (handChocolateState() !== true) return false;
    hold.active = true;
    hold.elapsedMs = 0;
    hold.ratio = 0;
    hold.sig = handSignature();
    hold.completed = false;
    hold.targetType = fresh && fresh.type ? fresh.type : "";
    if (GW.hud && typeof GW.hud.setUnwrapProgress === "function") GW.hud.setUnwrapProgress(0);
    forcedRay = true;
    return true;
  }

  function cancelUnwrapHold() {
    hold.active = false;
    hold.elapsedMs = 0;
    hold.ratio = 0;
    hold.sig = "";
    if (GW.hud && typeof GW.hud.setUnwrapProgress === "function") GW.hud.setUnwrapProgress(0);
    if (prompt === P("holdUnwrap")) prompt = "";
    forcedRay = true;
  }

  // core.unwrapHeld owns the whole outcome (docs/14 §2.2/§4): batch unwrap,
  // all-or-nothing auto-place on the tray, docked auto-recycle, hunt ticks.
  // This layer only forwards audio/visual state and the ring reset.
  function completeUnwrapHold() {
    if (!state) return false;
    const wrapped = handWrappedCount();
    const trayUnlockedNow = trayUnlocked();
    const docked = trayDocked();
    if (wrapped <= 0) {
      cancelUnwrapHold();
      return false;
    }
    const result = coreCall("unwrapHeld", state);
    if (!okResult(result)) {
      if (reasonOf(result) === "trayFull") toast(P("trayFull"));
      cancelUnwrapHold();
      return false;
    }
    noteAction();
    forcedRay = true;
    hold.active = false;
    hold.elapsedMs = 0;
    hold.ratio = 0;
    hold.completed = true;
    if (GW.hud && typeof GW.hud.setUnwrapProgress === "function") GW.hud.setUnwrapProgress(0);
    const count = Math.max(1, Math.floor(numOr(result && result.count, wrapped)));
    const target = typeof result.target === "string" ? result.target : "hand";
    rigCall(["unwrapHeldVisual"], [
      {
        count,
        wrapped: true,
        trayUnlocked: target !== "hand" || trayUnlockedNow,
        trayCount: Math.floor(numOr(result && result.trayCount, trayCount())),
        trayCapacity: trayCapacity(),
        docked,
        target,
      },
    ]);
    if (target === "conveyor" || (okResult(result) && result.docked)) {
      rigCall(["beginConveyorDeposit", "conveyorDepositVisual"], [{ count }]);
    }
    return true;
  }

  function updateUnwrapHold(dtMs) {
    if (!hold.active) return;
    if (state && state.ended) {
      cancelUnwrapHold();
      return;
    }
    if (GW.input && typeof GW.input.canControl === "function" && !GW.input.canControl()) {
      cancelUnwrapHold();
      return;
    }
    // Physical-release fallback: if the input layer exposes button state and the
    // button is already up (some synthetic harnesses never deliver mouseup),
    // cancel instead of completing.
    if (GW.input && typeof GW.input.isPrimaryHeld === "function") {
      const held = GW.input.isPrimaryHeld();
      if (held === false) {
        cancelUnwrapHold();
        return;
      }
    }
    if (handSignature() !== hold.sig || !canHoldUnwrap()) {
      cancelUnwrapHold();
      return;
    }
    hold.elapsedMs += Math.max(0, Math.min(dtMs, 100));
    hold.ratio = Math.max(0, Math.min(1, hold.elapsedMs / HOLD_UNWRAP_MS));
    if (GW.hud && typeof GW.hud.setUnwrapProgress === "function") GW.hud.setUnwrapProgress(hold.ratio);
    if (hold.ratio >= 1) completeUnwrapHold();
  }

  // ---------------------------------------------------------------------------
  // Drag release resolution (tray only)
  // ---------------------------------------------------------------------------

  function finishDrag(cancelled) {
    if (!dragging) return;
    dragging = false;
    dragKind = "";
    if (phase === "dragging") phase = "idle";
    forcedRay = true;
    const drag = dragApi();
    if (cancelled || !drag || typeof drag.cancel !== "function") {
      if (drag && typeof drag.cancel === "function") call(drag, "cancel");
      return;
    }
    const moved = !!call(drag, "isMoved");
    if (!moved) {
      // RMB click on the tray: put the held chocolate stack on it / pick from it.
      call(drag, "end");
      if (handChocolateCount() > 0) placeHeldChocolates({ kind: "tray" });
      else if (handBoxCount() === 0) pickFromTray();
      return;
    }
    // Dock first: when the tray is dragged over the conveyor dock it snaps to the
    // dock centre (docs/14 §2.4).  Everywhere else core.setTrayPosition is the
    // validator: on reject the drag restores the previous valid position.
    const plane = call(drag, "getPlanePoint") || null;
    if (!plane) {
      call(drag, "cancel");
      return;
    }
    const dockedNow = inZone(plane.x, plane.z, conveyorZone(), 0.10);
    const destination = dockedNow ? dockCenter() : plane;
    const result = commitTrayPosition(destination.x, destination.z);
    if (!result || !okResult(result)) {
      call(drag, "cancel");
      return;
    }
    call(drag, "end");
    if (result.docked) depositDockedTray();
  }

  // ---------------------------------------------------------------------------
  // Prompt table (COPY v5)
  // ---------------------------------------------------------------------------

  function cratePrompt(found) {
    if (!found.exposed || !Number.isInteger(found.crateIndex) || found.crateIndex < 0) return "";
    if (found.crateOpen || isCrateOpen(found.crateIndex)) return "";
    if (crateBoxCount(found.crateIndex) <= 0) return "";
    if (isPrySettling(found.crateIndex)) return P("pryPanel");
    const needed = pryNeeded();
    const progress = pryProgress(found.crateIndex);
    if (needed <= 1) return P("pryOpen");
    if (progress > 0) return Pn("pryMore", Math.max(0, needed - progress));
    return P("pryPanel");
  }

  function stackPrompt(found) {
    const sid = found.stackId;
    if (!Number.isInteger(sid) || sid < 0) return "";
    const count = stackCount(sid);
    if (count <= 0) return "";
    const wrapped = stackWrapped(sid);
    const free = Math.max(0, handCapacity() - handCount());
    const heldState = handChocolateState();
    if (heldState === null) {
      if (!wrapped) return P("eat");
      if (free <= 0) return P("handFull");
      return Pn("pickChocolateStack", Math.min(free, count));
    }
    if (heldState !== wrapped) return P("stateMismatch");
    return P("placeChocolate");
  }

  function trayPrompt() {
    if (!trayUnlocked()) return P("trayLocked");
    if (trayDocked()) return trayCount() > 0 ? P("conveyorRunning") : P("trayDocked");
    const heldState = handChocolateState();
    if (heldState === true) return P("trayOnlyBare");
    if (heldState === false) {
      if (trayCount() + handChocolateCount() > trayCapacity()) return P("trayFull");
      return P("placeChocolate");
    }
    if (trayCount() > 0) return P("eat");
    return "";
  }

  function conveyorPrompt() {
    if (trayDocked()) return trayCount() > 0 ? P("conveyorRunning") : P("trayDocked");
    const heldState = handChocolateState();
    if (heldState === false) return P("depositChocolate");
    if (heldState === true) return P("unwrapFirst");
    return P("dockTray");
  }

  function tablePrompt() {
    if (handBoxCount() > 0) return freeTableSlot() === null ? P("tableFull") : P("placeBox");
    if (handChocolateCount() > 0) return P("placeOnTable");
    return "";
  }

  function pouringAtAim() {
    for (const item of hitOrder) {
      if (item.type === "table-stack" && Number.isInteger(item.stackId)) {
        const st = stackById(item.stackId);
        if (st && Number.isInteger(st.slot) && isSlotPouring(st.slot)) return true;
      }
      if (item.type === "table-box" && isSlotPouring(item.slot)) return true;
    }
    return false;
  }

  function computePrompt() {
    if (!state) return "";
    if (hold.active) return P("holdUnwrap");
    if (!hit) {
      if (blocked) {
        if (blockedBy === "occluder" && occluderType === "empty-box") return P("pileEmpty");
        return "";
      }
      if (pouringAtAim()) return P("boxPouring");
      // docs/14 §2.2: holding LMB is the wrapped-hand action even on empty air.
      return handWrappedCount() > 0 ? P("holdUnwrap") : "";
    }
    const type = hit.type;
    if (type === "tech-board") return boardPromptFor(hit.nodeId);
    if (type === "golden") {
      if (goldenClaimed || state.ended) return "";
      return goldenSpawned() ? P("claim") : "";
    }
    // Board/golden stay immediate; every other target would start the 700 ms
    // ring while the hand holds wrapped chocolate.
    if (handWrappedCount() > 0) return P("holdUnwrap");
    if (type === "crate-pile") return cratePrompt(hit);
    if (type === "crate-box") {
      return handCount() >= handCapacity() ? P("handFull") : P("takeBox");
    }
    if (type === "table-box") {
      if (!Number.isInteger(hit.slot) || hit.slot < 0) return "";
      if (isSlotPouring(hit.slot)) return P("boxPouring");
      return tableBoxAt(hit.slot) ? P("pourBox") : "";
    }
    if (type === "table-stack") return stackPrompt(hit);
    if (type === "tray") return trayPrompt();
    if (type === "conveyor") return conveyorPrompt();
    if (type === "table") return tablePrompt();
    return "";
  }

  function computeDragPrompt() {
    if (!dragging) return "";
    if (dragKind !== "tray") return "";
    if (hit && hit.type === "conveyor") return P("dockTray");
    return "";
  }

  // ---------------------------------------------------------------------------
  // Dispatch entry points (same frame, 1-frame debounce)
  // ---------------------------------------------------------------------------

  function stampDispatch() {
    const now = typeof performance !== "undefined" ? performance.now() : 0;
    if (frame === lastActionFrame) {
      debounceDrops += 1;
      return false;
    }
    lastActionFrame = frame;
    lastDispatchFrame = frame;
    const api = GW.input;
    const at = api && typeof api.getLastActionAt === "function" ? api.getLastActionAt() : 0;
    lastClickLatencyMs = at > 0 ? Math.max(0, Math.round((now - at) * 10) / 10) : 0;
    return true;
  }

  // Fresh click dispatch: re-sync the rig proxies first so a click that follows a
  // same-frame core mutation (pick/place/pour) can never address a stale
  // stackId/boxIndex, then raycast fresh (never the hover cache).
  function dispatchTarget() {
    rigCall(["syncStacks"], [state]);
    rigCall(["syncTable"], [state]);
    const fresh = raycastNow();
    applyHover();
    return fresh;
  }

  function buyOrClaim(fresh) {
    if (!fresh) return false;
    if (fresh.type === "tech-board") {
      buyTechBoard(fresh.nodeId);
      forcedRay = true;
      return true;
    }
    if (fresh.type === "golden") {
      claimGolden();
      forcedRay = true;
      return true;
    }
    return false;
  }

  // ---------------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------------

  function cycleReset() {
    pouring = [];
    prySettles = [];
    dragging = false;
    dragKind = "";
    hit = null;
    hitOrder = [];
    blocked = false;
    blockedBy = "";
    occluderType = "";
    frame = 0;
    forcedRay = true;
    prompt = "";
    phase = "idle";
    lastSpeedMult = -1;
    timers.length = 0;
    goldenClaimed = false;
    lastBoardHover = null;
    lastDispatchFrame = -1;
    lastClickLatencyMs = -1;
    lastActionFrame = -1;
    debounceDrops = 0;
    rigStateCache = null;
    rigStateFrame = -1;
    hold.active = false;
    hold.completed = false;
    hold.elapsedMs = 0;
    hold.ratio = 0;
    hold.sig = "";
    hold.targetType = "";
    clearHover();
    if (GW.hud && typeof GW.hud.setUnwrapProgress === "function") GW.hud.setUnwrapProgress(0);
  }

  GW.interaction.init = function init(opts) {
    camera = (opts && opts.camera) || (GW.world && GW.world.camera) || null;
    ready = !!camera;
    resetPlayer();
    cycleReset();
  };

  // Defensive: the browser boot always calls init({camera}) before play, but a
  // headless harness may load this module before assigning GW.world.camera.  The
  // layer resolves it lazily on the first update/click instead of going inert.
  function ensureCamera() {
    if (ready && camera) return true;
    camera = camera || (GW.world && GW.world.camera) || null;
    ready = !!camera;
    if (ready) resetPlayer();
    return ready;
  }

  GW.interaction.reset = function reset(nextState) {
    state = nextState || null;
    cycleReset();
    call(dragApi(), "cancel");
    syncWorldSpeed();
    resetPlayer();
  };

  GW.interaction.update = function update(dt) {
    if (!ensureCamera()) return;
    if (state && state.ended) {
      if (dragging) finishDrag(true);
      cancelUnwrapHold();
      phase = "ended";
      return;
    }
    if (!GW.input || typeof GW.input.canControl !== "function" || !GW.input.canControl()) {
      if (dragging) finishDrag(true);
      cancelUnwrapHold();
      return;
    }
    const dtMs = Math.max(0, Math.min((dt || 0) * 1000, 100));
    const look = GW.input.consumeLook();
    const turn = Math.abs(look.yaw) + Math.abs(look.pitch);
    yaw = wrapYaw(yaw + look.yaw);
    pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, pitch + look.pitch));
    const move = GW.input.consumeMove();
    if (move && (move.x || move.z)) {
      const length = Math.hypot(move.x, move.z) || 1;
      const distance = ((L.player && L.player.speed) || 3.0) * (dt || 0);
      const forwardX = -Math.sin(yaw);
      const forwardZ = -Math.cos(yaw);
      const rightX = Math.cos(yaw);
      const rightZ = -Math.sin(yaw);
      movePlayer(
        ((forwardX * move.z + rightX * move.x) / length) * distance,
        ((forwardZ * move.z + rightZ * move.x) / length) * distance
      );
    }
    applyView();

    frame += 1;
    updateTimers(dtMs);
    updatePouring(dtMs);
    updatePrySettles(dtMs);
    syncWorldSpeed();
    refreshRigState(true);

    updateUnwrapHold(dtMs);
    if (hold.active && phase !== "holding") phase = "holding";
    if (!hold.active && phase === "holding") phase = "idle";

    if (dragging) {
      call(dragApi(), "update", dt || 0);
      raycastNow();
      applyHover();
      prompt = computeDragPrompt();
      return;
    }

    const everyN = Math.max(1, (I.raycastEveryNFrames | 0) || 2);
    if (frame % everyN === 0 || forcedRay || turn > 0.005) {
      forcedRay = false;
      raycastNow();
      applyHover();
    }
    prompt = computePrompt();
  };

  GW.interaction.onPrimary = function onPrimary() {
    if (!ensureCamera() || !state || state.ended) return;
    if (dragging) return;
    if (hold.completed) return; // latch until the physical button is released
    if (!stampDispatch()) return;
    const fresh = dispatchTarget();
    // Wrapped chocolate in hand: board/golden stay immediate; everything else
    // (including empty air) starts the 700 ms ring.
    if (handWrappedCount() > 0) {
      if (buyOrClaim(fresh)) return;
      startUnwrapHold(fresh);
      forcedRay = true;
      return;
    }
    if (hold.active) return;
    if (!fresh) {
      forcedRay = true;
      return;
    }
    if (buyOrClaim(fresh)) return;
    const type = fresh.type;
    if (type === "crate-pile") {
      if (fresh.exposed && !fresh.crateOpen && fresh.crateIndex >= 0) startPry(fresh.crateIndex);
      forcedRay = true;
      return;
    }
    if (type === "tray") {
      startEat("tray");
      forcedRay = true;
      return;
    }
    if (type === "table-stack") {
      if (fresh.stackId >= 0 && !stackWrapped(fresh.stackId)) startEat("stack", fresh.stackId);
      forcedRay = true;
      return;
    }
    // crate-box / table-box / table / conveyor: right-click targets, no LMB act.
    forcedRay = true;
  };

  GW.interaction.onPrimaryUp = function onPrimaryUp() {
    if (hold.active) cancelUnwrapHold();
    hold.completed = false;
  };

  GW.interaction.onPrimaryCancel = function onPrimaryCancel() {
    cancelUnwrapHold();
    hold.completed = false;
  };

  GW.interaction.onSecondaryDown = function onSecondaryDown() {
    if (!ensureCamera() || !state || state.ended) return;
    if (dragging || hold.active) return;
    if (!stampDispatch()) return;
    const fresh = dispatchTarget();
    if (fresh) {
      const type = fresh.type;
      if (type === "crate-box") {
        startTakeBox(fresh.crateIndex, fresh.boxIndex);
        forcedRay = true;
        return;
      }
      if (type === "table-box") {
        startPourBox(fresh.slot);
        forcedRay = true;
        return;
      }
      if (type === "table-stack") {
        if (handChocolateCount() > 0) {
          const point = clampTablePoint(aimTablePoint(fresh)) || { x: 0, z: 0 };
          placeHeldChocolates({ kind: "stack", stackId: fresh.stackId, x: point.x, z: point.z });
        } else {
          pickStack(fresh.stackId);
        }
        forcedRay = true;
        return;
      }
      if (type === "tray") {
        if (!trayUnlocked()) {
          toast(P("trayLocked"));
          return;
        }
        startTrayDrag();
        forcedRay = true;
        return;
      }
      if (type === "conveyor") {
        if (handChocolateCount() > 0) depositHeldChocolates();
        forcedRay = true;
        return;
      }
      if (type === "table") {
        if (handBoxCount() > 0) {
          startPlaceBox();
          forcedRay = true;
          return;
        }
        if (handChocolateCount() > 0) {
          const point = clampTablePoint(aimTablePoint(fresh));
          if (point) placeHeldChocolates({ kind: "table", x: point.x, z: point.z });
        }
        forcedRay = true;
        return;
      }
    }
    forcedRay = true;
  };

  GW.interaction.onSecondaryUp = function onSecondaryUp() {
    if (!ensureCamera()) return;
    if (dragging) finishDrag(false);
  };

  GW.interaction.getPrompt = function getPrompt() {
    return prompt;
  };

  GW.interaction.getPlayer = function getPlayer() {
    if (!camera) return { x: 0, z: 0, yaw, pitch };
    return { x: camera.position.x, z: camera.position.z, yaw, pitch };
  };

  GW.interaction.isBusy = function isBusy() {
    return !!dragging || hold.active || pouring.length > 0 || prySettles.length > 0;
  };

  GW.interaction.isDragging = function isDragging() {
    return dragging;
  };

  GW.interaction.getHit = function getHit() {
    if (!hit && !blocked) return null;
    const base = {
      blocked: !!blocked,
      blockedBy: blocked ? blockedBy : "",
      occluderType: blocked ? occluderType : "",
    };
    if (!hit) {
      return {
        type: "",
        id: "",
        index: -1,
        crateIndex: -1,
        boxIndex: -1,
        stackId: -1,
        slot: -1,
        instanceId: -1,
        exposed: false,
        crateOpen: false,
        nodeId: null,
        distance: -1,
        x: 0,
        y: 0,
        z: 0,
        blocked: base.blocked,
        blockedBy: base.blockedBy,
        occluderType: base.occluderType,
      };
    }
    return {
      type: hit.type,
      id: hit.id,
      index: hit.index,
      crateIndex: hit.crateIndex,
      boxIndex: hit.boxIndex,
      stackId: hit.stackId,
      slot: hit.slot,
      instanceId: hit.instanceId,
      exposed: hit.exposed,
      crateOpen: hit.crateOpen,
      nodeId: hit.nodeId || null,
      distance: hit.distance,
      x: hit.point ? hit.point.x : 0,
      y: hit.point ? hit.point.y : 0,
      z: hit.point ? hit.point.z : 0,
      blocked: false,
      blockedBy: "",
      occluderType: "",
    };
  };

  function refreshRigState(force) {
    if (!force && rigStateCache && rigStateFrame === frame) return rigStateCache;
    const value = call(rigApi(), "getRigState");
    rigStateCache = value && typeof value === "object" ? value : {};
    rigStateFrame = frame;
    return rigStateCache;
  }

  function linePaused() {
    const inspection = call(objectsApi(), "getInspectionState");
    if (inspection && typeof inspection.lineScale === "number") return inspection.lineScale < 0.5;
    const visual = GW.world && call(GW.world, "getInspectionVisual");
    if (visual && typeof visual.lineScale === "number") return visual.lineScale < 0.5;
    return false;
  }

  function goldenSnapshot() {
    const status = call(rigApi(), "getGoldenState") || {};
    const d = data();
    return {
      visible: !!status.visible,
      active: !!status.active,
      spawned: goldenSpawned(),
      claimed: goldenClaimed || !!(state && state.ended),
      huntGolden: d ? d.huntGolden : 0,
      challenge: d ? d.challenge : 0,
      linePaused: linePaused(),
    };
  }

  function holdSnapshot() {
    return {
      active: !!hold.active,
      ratio: Math.round(hold.ratio * 1000) / 1000,
      elapsedMs: Math.round(hold.elapsedMs),
      durationMs: HOLD_UNWRAP_MS,
      completed: !!hold.completed,
      targetType: hold.targetType || "",
    };
  }

  function conveyorSnapshot() {
    const info = refreshRigState(true);
    const conveyor = info && info.conveyor && typeof info.conveyor === "object" ? info.conveyor : {};
    return {
      docked: trayDocked(),
      running: !!conveyor.running,
      hatchOpen: !!conveyor.hatchOpen,
      phase: typeof conveyor.phase === "string" ? conveyor.phase : "",
      dock: dockCenter(),
      zone: conveyorZone(),
      position: { x: numOr(CONVEYOR.x, 4.6), z: numOr(CONVEYOR.z, 0.6) },
    };
  }

  function handSnapshot() {
    const items = [];
    for (const item of handItems()) {
      if (!item || typeof item !== "object") continue;
      if (item.kind === "box") items.push({ kind: "box", chocolates: numOr(item.chocolates, 0) });
      else items.push({ kind: "chocolate", wrapped: item.wrapped === true });
    }
    return {
      count: handCount(),
      capacity: handCapacity(),
      free: Math.max(0, handCapacity() - handCount()),
      boxes: handBoxCount(),
      chocolates: handChocolateCount(),
      wrapped: handWrappedCount(),
      state: handChocolateState(),
      items,
    };
  }

  function traySnapshot() {
    const tray = trayInfo();
    return {
      unlocked: trayUnlocked(),
      count: trayCount(),
      capacity: trayCapacity(),
      x: tray ? numOr(tray.x, 0) : numOr(L.tray && L.tray.x, 3.35),
      z: tray ? numOr(tray.z, 0) : numOr(L.tray && L.tray.z, 0.45),
      visible: !!tray,
      docked: trayDocked(),
    };
  }

  function prySnapshot() {
    let crateIndex = hit && hit.type === "crate-pile" ? hit.crateIndex : -1;
    let progress = crateIndex >= 0 ? pryProgress(crateIndex) : 0;
    if (crateIndex < 0) {
      const d = data();
      const pry = d && d.pry && typeof d.pry === "object" ? d.pry : null;
      if (pry) {
        let best = -1;
        let bestValue = 0;
        for (const key of Object.keys(pry)) {
          const index = Math.floor(Number(key));
          if (!Number.isInteger(index) || index < 0) continue;
          const value = Math.max(0, Math.floor(Number(pry[key]) || 0));
          if (value > bestValue) {
            bestValue = value;
            best = index;
          }
        }
        if (best >= 0) {
          crateIndex = best;
          progress = bestValue;
        }
      }
    }
    return {
      crateIndex,
      progress,
      needed: pryNeeded(),
      crowbar: hasNode("t1-crowbar"),
      settling: crateIndex >= 0 ? isPrySettling(crateIndex) : false,
    };
  }

  // Compact QA snapshot for the v0.7.3 manual flow (docs/14 §2).
  GW.interaction.getManualState = function getManualState() {
    const info = derived();
    const handInfo = handSnapshot();
    const trayInfoSnap = traySnapshot();
    const stackInfo = stacksSnapshot();
    const d = data();
    const pourLeft = pouring.length ? Math.max(0, Math.round(pouring[0].leftMs)) : 0;
    const pryLeft = prySettles.length ? Math.max(0, Math.round(prySettles[0].leftMs)) : 0;
    const holdLeft = hold.active ? Math.max(0, Math.round(HOLD_UNWRAP_MS - hold.elapsedMs)) : 0;
    let activePhase = "idle";
    if (state && state.ended) activePhase = "ended";
    else if (dragging) activePhase = "dragging";
    else if (hold.active) activePhase = "holding";
    else if (pouring.length) activePhase = "pouring";
    else if (prySettles.length) activePhase = "prying";
    return {
      phase: activePhase,
      prompt,
      hand: handInfo.count,
      handCount: handInfo.count,
      handCapacity: handInfo.capacity,
      handFree: handInfo.free,
      handItems: handInfo.items,
      handState: handInfo.state,
      handInfo,
      stacks: stackInfo,
      stackCount: stackInfo.length,
      tray: trayInfoSnap.count,
      trayCount: trayInfoSnap.count,
      trayCapacity: trayInfoSnap.capacity,
      trayUnlocked: trayInfoSnap.unlocked,
      trayInfo: {
        unlocked: trayInfoSnap.unlocked,
        x: trayInfoSnap.x,
        z: trayInfoSnap.z,
        count: trayInfoSnap.count,
        capacity: trayInfoSnap.capacity,
        visible: trayInfoSnap.visible,
        docked: trayInfoSnap.docked,
      },
      trayDocked: trayInfoSnap.docked,
      conveyor: conveyorSnapshot(),
      hold: holdSnapshot(),
      pry: prySnapshot(),
      dragging,
      drag: dragging ? { kind: dragKind || "tray", moved: !!call(dragApi(), "isMoved") } : null,
      busy: !!dragging || hold.active || pouring.length > 0 || prySettles.length > 0,
      openCrates: openCrateList(),
      openCrate: openCrateList().length ? openCrateList()[0] : -1,
      exposed: exposedCount(),
      pouring: pouringSlots(),
      food: {
        remainingBoxes: typeof info.pileRemainingBoxes === "number" ? info.pileRemainingBoxes : 0,
        remainingChocolates: typeof info.pileRemainingChocolates === "number" ? info.pileRemainingChocolates : 0,
      },
      sugarActive: sugarActive(),
      golden: goldenSnapshot(),
      // docs/14 §2.3 QA: pry capability facts also exposed top-level (e2e reads
      // manualState.canPry/crowbar directly).
      canPry: typeof info.canPry === "boolean" ? info.canPry : true,
      crowbar: typeof info.crowbar === "boolean" ? info.crowbar : hasNode("t1-crowbar"),
      pryNeeded: typeof info.pryNeeded === "number" ? info.pryNeeded : pryNeeded(),
      foil: d ? Math.floor(d.foil || 0) : 0,
      challenge: d ? d.challenge : 0,
      action: hold.active ? "hold" : pouring.length ? "pour" : prySettles.length ? "pry" : dragging ? "tray" : "",
      actionLeftMs: hold.active ? holdLeft : pouring.length ? pourLeft : pryLeft,
      blocked: !!blocked,
      blockedBy: blocked ? blockedBy : "",
      occluderType: blocked ? occluderType : "",
      lastDispatchFrame,
      lastClickLatencyMs,
      debounceDrops,
      apiGaps: Object.keys(apiGaps),
    };
  };

  function exposedCount() {
    const rigState = refreshRigState();
    if (typeof rigState.exposedCount === "number") return rigState.exposedCount;
    if (Array.isArray(rigState.exposed)) return rigState.exposed.length;
    if (GW.core && typeof GW.core.exposedIndices === "function") {
      const list = call(GW.core, "exposedIndices", data());
      if (Array.isArray(list)) return list.length;
    }
    return 0;
  }

  // Kept for older QA helpers: interaction state + the rig summary.
  GW.interaction.getRig = function getRig() {
    const rigState = refreshRigState(true);
    return {
      phase: state && state.ended ? "ENDED" : dragging ? "DRAGGING" : hold.active ? "HOLDING" : "MANUAL",
      busy: dragging ? "tray" : hold.active ? "hold" : pouring.length ? "pour" : "",
      dragging,
      hold: holdSnapshot(),
      prompt,
      boardHover: lastBoardHover,
      linePaused: linePaused(),
      sugarActive: sugarActive(),
      goldenClaimed,
      goldenSpawned: goldenSpawned(),
      goldenVisible: goldenVisible(),
      hand: handCount(),
      handCapacity: handCapacity(),
      tray: trayCount(),
      trayUnlocked: trayUnlocked(),
      trayDocked: trayDocked(),
      openCrates: openCrateList(),
      exposed: exposedCount(),
      stacks: stacksSnapshot(),
      rig: rigState,
    };
  };

  GW.interaction.getGolden = goldenSnapshot;

  GW.interaction.getDebug = function getDebug() {
    const handInfo = handSnapshot();
    const trayInfoSnap = traySnapshot();
    return {
      frame,
      rayCount,
      hitType: hit ? hit.type : "",
      hitIndex: hit ? hit.index : -1,
      hitCrate: hit ? hit.crateIndex : -1,
      hitBox: hit ? hit.boxIndex : -1,
      hitStack: hit ? hit.stackId : -1,
      hitSlot: hit ? hit.slot : -1,
      hitNodeId: hit ? hit.nodeId || "" : "",
      boardHover: lastBoardHover,
      speedMult: lastSpeedMult,
      busy: dragging ? "tray" : hold.active ? "hold" : pouring.length ? "pour" : prySettles.length ? "pry" : "",
      dragging,
      phase,
      prompt,
      hand: handInfo.count,
      handCapacity: handInfo.capacity,
      handInfo,
      stacks: stacksSnapshot(),
      stackCounts: (function () {
        const list = stacksList();
        const out = [];
        for (let i = 0; i < list.length; i += 1) out.push(stackCount(i));
        return out;
      })(),
      tray: trayInfoSnap.count,
      trayUnlocked: trayInfoSnap.unlocked,
      trayInfo: trayInfoSnap,
      trayDocked: trayInfoSnap.docked,
      conveyor: conveyorSnapshot(),
      hold: holdSnapshot(),
      pry: prySnapshot(),
      openCrates: openCrateList(),
      goldenVisible: goldenVisible(),
      goldenSpawned: goldenSpawned(),
      goldenClaimed,
      linePaused: linePaused(),
      hitOrder: hitOrder.slice(),
      blocked: !!blocked,
      blockedBy: blocked ? blockedBy : "",
      occluderType: blocked ? occluderType : "",
      pouring: pouringSlots(),
      drag: dragging ? { kind: dragKind || "tray", moved: !!call(dragApi(), "isMoved") } : null,
      canPry: !!derived().canPry,
      crowbar: hasNode("t1-crowbar"),
      pryNeeded: pryNeeded(),
      lastDispatchFrame,
      lastClickLatencyMs,
      debounceDrops,
      rigBusy: !!call(rigApi(), "isBusy"),
      apiGaps: Object.keys(apiGaps),
    };
  };
})();
