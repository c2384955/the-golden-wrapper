/* OWNER: interaction-dev 鈥?v0.7.1 player controller, crosshair raycast, manual flow.
 *
 * Rules live in GW.core.pile, visuals in GW.world.rig; this module only decides
 * which of them runs on a click and when the input lock releases (docs/10):
 *
 *   LEFT  pry an exposed crate panel (crowbar also takes the first box)
 *         open a table box
 *         take a WRAPPED chocolate from the open box top layer -> tear pad
 *         unwrap a wrapped chocolate from the tear pad -> bare chocolate -> tray
 *         eat a bare tray chocolate, buy a board node, claim the golden wrapper
 *   RIGHT take a chocolate box from any open crate into the hand (1/3 via
 *         t1-stack), pick up a table box, place the carried box on a free
 *         tabletop slot (TABLE ONLY / TABLE FULL), drag the tray to the press.
 *
 * Tools: t1-tongs takes+wraps 1 in one action, t1-peeler takes+unwraps a whole
 * layer (6) in one action, both bypassing the tear pad.  Multiple crates can be
 * open at once (core openCrates); no auto-close.  The press only converts bare
 * tray chocolates (UNWRAP FIRST otherwise).  Prompt strings come from COPY.
 */
(() => {
  const GW = window.GW;
  const COPY = GW.COPY;
  const T = GW.TUNING;
  const L = T.layout;
  const I = L.interact;
  const PITCH_LIMIT = (L.look.pitchLimitDeg * Math.PI) / 180;
  const CENTER = new THREE.Vector2(0, 0);
  const TABLE_SLOTS = 5;
  const TRAY_CAPACITY = (L.tray && L.tray.capacity) || 24;
  const PAD_CAPACITY = (L.pad && L.pad.capacity) || 12;
  const TIMINGS = T.timings || {};
  // Frozen v0.7.1 timing keys (Lead/rules-dev 2026-10-31).
  const TIMING_KEYS = {
    pry: "pryMs",
    pryAndTake: "pryAndTakeMs",
    takeBox: "takeBoxMs",
    placeBox: "placeBoxMs",
    openBox: "openBoxMs",
    takeWrapped: "takeWrappedMs",
    unwrap: "unwrapMs",
    tongsMerge: "takeAndUnwrapMs",
    peelerMerge: "unwrapLayerMs",
    press: "pressMs",
    eat: "eatMs",
    buy: "buyMs",
  };

  GW.world = GW.world || {};
  GW.interaction = {};

  let camera = null;
  let state = null;
  let ready = false;
  const raycaster = new THREE.Raycaster();
  const timers = [];
  let frame = 0;
  let hit = null;
  let hovered = null;
  let hoveredInstance = -1;
  let yaw = Math.PI;
  let pitch = -0.08;
  let prompt = "";
  let busy = null; // { kind, leftMs, onDone }
  let dragging = false;
  let forcedRay = true;
  let rayCount = 0;
  let pressAwait = null;
  let lastBoardHover = null;
  let lastSpeedMult = -1;
  let lastHeldCount = -1;
  let goldenClaimed = false;
  let phase = "idle";

  // ---------------------------------------------------------------------------
  // Safe API access helpers (the layers land independently; never throw)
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

  function rigApi() {
    return (GW.world && GW.world.rig) || {};
  }

  function boardApi() {
    return (GW.world && GW.world.board) || {};
  }

  function objectsApi() {
    return (GW.world && GW.world.objects) || {};
  }

  function pileApi() {
    return (GW.core && GW.core.pile) || null;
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
    const d = derived();
    if (typeof d.has === "function") {
      try {
        return !!d.has(id);
      } catch (error) {
        return false;
      }
    }
    const d2 = data();
    return !!(d2 && Array.isArray(d2.nodes) && d2.nodes.indexOf(id) >= 0);
  }

  function noteAction() {
    call(GW.core, "noteAction", state);
  }

  function handCount() {
    const d = data();
    return d && Array.isArray(d.hand) ? d.hand.length : 0;
  }

  function handCapacity() {
    const d = derived();
    return typeof d.handCapacity === "number" ? d.handCapacity : L.hand.baseCapacity || 1;
  }

  function trayCapacity() {
    const d = derived();
    return typeof d.trayCapacity === "number" ? d.trayCapacity : TRAY_CAPACITY;
  }

  function padCapacity() {
    const d = derived();
    return typeof d.padCapacity === "number" ? d.padCapacity : PAD_CAPACITY;
  }

  // Bare (unwrapped) chocolates in the tray.
  function trayCount() {
    const d = derived();
    if (typeof d.trayCount === "number") return d.trayCount;
    return call(pileApi(), "trayCount", state) || 0;
  }

  // Wrapped chocolates waiting on the tear pad.
  function padCount() {
    const d = derived();
    if (typeof d.padCount === "number") return d.padCount;
    const d2 = data();
    if (d2 && d2.tearPad && typeof d2.tearPad.wrapped === "number") return d2.tearPad.wrapped;
    return call(pileApi(), "padCount", state) || 0;
  }

  function tableCount() {
    const d = derived();
    return typeof d.tableCount === "number" ? d.tableCount : 0;
  }

  function tongsMerge() {
    const d = derived();
    return typeof d.tongsMerge === "boolean" ? d.tongsMerge : hasNode("t1-tongs");
  }

  function peelerMerge() {
    const d = derived();
    return typeof d.peelerMerge === "boolean" ? d.peelerMerge : hasNode("t1-peeler");
  }

  // Base take size (6 with the peeler, otherwise 1); Tongs is an action merge.
  function takeSize() {
    const d = derived();
    if (typeof d.takeSize === "number") return d.takeSize;
    return hasNode("t1-peeler") ? 6 : 1;
  }

  // Multiple crates can be open at once (v0.7.1); fall back to the v0.7 single
  // field only while the core layer is mid-landing.
  function openCrateList() {
    const pile = pileApi();
    const d = data();
    if (pile && typeof pile.openCrates === "function") {
      const fromData = call(pile, "openCrates", d);
      if (Array.isArray(fromData)) return fromData.slice();
      const fromState = call(pile, "openCrates", state);
      if (Array.isArray(fromState)) return fromState.slice();
    }
    if (d && Array.isArray(d.openCrates)) return d.openCrates.slice();
    if (d && Number.isInteger(d.openCrate) && d.openCrate >= 0) return [d.openCrate];
    return [];
  }

  function isCrateOpen(index) {
    if (!Number.isInteger(index) || index < 0) return false;
    const pile = pileApi();
    if (pile && typeof pile.isCrateOpen === "function") {
      const value = call(pile, "isCrateOpen", state, index);
      if (typeof value === "boolean") return value;
    }
    return openCrateList().indexOf(index) >= 0;
  }

  function openTableBox() {
    const d = data();
    return d && Number.isInteger(d.openTableBox) ? d.openTableBox : -1;
  }

  function sugarActive() {
    const d = derived();
    if (typeof d.sugarActive === "boolean") return d.sugarActive;
    const d2 = data();
    return !!(d2 && d2.sugarRushMsLeft > 0);
  }

  function toast(text) {
    if (text && GW.hud && typeof GW.hud.toast === "function") GW.hud.toast(text, 1600);
  }

  function flash(text) {
    if (text && GW.hud && typeof GW.hud.flash === "function") GW.hud.flash(text, 1400);
  }

  // ---------------------------------------------------------------------------
  // Tech board (Lead-owned canvas): prompts come from COPY through the board.
  // ---------------------------------------------------------------------------

  function boardPromptFor(nodeId) {
    if (!nodeId || !state) return "";
    const board = boardApi();
    if (typeof board.promptFor !== "function") return "";
    return call(board, "promptFor", state, nodeId) || "";
  }

  // ---------------------------------------------------------------------------
  // Action timing: frozen T.timings keys, scaled by the core work-speed mult.
  // ---------------------------------------------------------------------------

  function actionDurationRaw(name) {
    const key = TIMING_KEYS[name] || name + "Ms";
    if (typeof TIMINGS[key] === "number") return TIMINGS[key];
    const value = call(rigApi(), "getActionDuration", name);
    if (typeof value === "number" && value > 0) return value;
    return 400;
  }

  function scaledMs(baseMs, withLock) {
    let ms = baseMs;
    if (GW.core && typeof GW.core.actionDuration === "function") {
      const value = call(GW.core, "actionDuration", state, baseMs);
      if (typeof value === "number" && isFinite(value) && value > 0) ms = value;
    }
    if (withLock !== false) ms += TIMINGS.actionLockMs || 120;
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

  // The held-box model is a rig overlay driven by the hand count (docs/10 搂4).
  function syncHeldVisual() {
    const count = handCount();
    if (count === lastHeldCount) return;
    lastHeldCount = count;
    call(rigApi(), "setHandCount", count);
  }

  function getPressStrikeMs() {
    const value = call(rigApi(), "getPressStrikeMs");
    if (typeof value === "number" && value > 0) return value;
    return actionDurationRaw("press");
  }

  function worldBusy() {
    if (call(rigApi(), "isBusy")) return true;
    if (call(objectsApi(), "isBusy")) return true;
    if (GW.world && typeof GW.world.isBusy === "function" && call(GW.world, "isBusy")) return true;
    return false;
  }

  // ---------------------------------------------------------------------------
  // Player controller (same movement model as M1-M3)
  // ---------------------------------------------------------------------------

  function spawnPoint() {
    const spawn = GW.world && GW.world.spawn;
    if (spawn && typeof spawn.x === "number" && typeof spawn.z === "number") {
      return {
        x: spawn.x,
        z: spawn.z,
        yaw: typeof spawn.yaw === "number" ? spawn.yaw : Math.PI,
        pitch: typeof spawn.pitch === "number" ? spawn.pitch : -0.08,
      };
    }
    return { x: 0.9, z: -1.9, yaw: Math.PI, pitch: -0.08 };
  }

  function resetPlayer() {
    if (!camera) return;
    const spawn = spawnPoint();
    camera.position.set(spawn.x, L.player.eyeY, spawn.z);
    yaw = spawn.yaw;
    pitch = spawn.pitch;
    applyView();
  }

  function applyView() {
    if (camera) camera.position.y = L.player.eyeY;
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

  function blocked(x, z) {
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
    if (!blocked(x + dx, z)) x += dx;
    if (!blocked(x, z + dz)) z += dz;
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
  // Crosshair raycast + hover highlight (v0.7.1 target types, docs/10 搂2.3/搂5)
  // ---------------------------------------------------------------------------

  function interactables() {
    const list = [];
    const rig = rigApi();
    if (typeof rig.getInteractables === "function") {
      const rigList = call(rig, "getInteractables");
      if (Array.isArray(rigList)) for (const item of rigList) list.push(item);
    }
    const board = boardApi();
    if (typeof board.getInteractables === "function") {
      const boardList = call(board, "getInteractables");
      if (Array.isArray(boardList)) for (const item of boardList) list.push(item);
    }
    return list;
  }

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

  function userDataOf(entry, info) {
    return (info && info.node && info.node.userData) || (entry.object && entry.object.userData) || {};
  }

  function openBoxMapping(instanceId, ud) {
    // v0.7.1: one InstancedMesh holds the boxes of ALL open crates; map the hit
    // instance back to {crateIndex, boxIndex}.  Per-mesh userData from v0.7 is
    // kept as a fallback while the rig lands.
    let crateIndex = Number.isInteger(ud.crateIndex) ? ud.crateIndex : -1;
    let boxIndex = Number.isInteger(ud.boxIndex) ? ud.boxIndex : -1;
    if (instanceId >= 0 && typeof rigApi().boxFromOpenInstance === "function") {
      const mapped = call(rigApi(), "boxFromOpenInstance", instanceId);
      if (mapped && Number.isInteger(mapped.crateIndex)) {
        crateIndex = mapped.crateIndex;
        if (Number.isInteger(mapped.boxIndex)) boxIndex = mapped.boxIndex;
      }
    }
    return { crateIndex, boxIndex };
  }

  function raycastNow() {
    if (!camera) return null;
    camera.position.y = L.player.eyeY;
    camera.updateMatrixWorld();
    raycaster.setFromCamera(CENTER, camera);
    raycaster.far = I.range;
    const list = interactables();
    if (!list.length) {
      hit = null;
      return null;
    }
    let hits = [];
    try {
      hits = raycaster.intersectObjects(list, true);
    } catch (error) {
      hits = [];
    }
    rayCount += 1;
    let found = null;
    for (const entry of hits) {
      if (!entry || entry.distance > I.range) continue;
      const info = resolveRoot(entry.object);
      if (!info.type) continue;
      const ud = userDataOf(entry, info);
      const foundHit = {
        object: entry.object,
        node: info.node,
        point: entry.point,
        distance: entry.distance,
        type: info.type,
        index: info.index,
        id: info.id,
        uv: entry.uv || null,
        instanceId: Number.isInteger(entry.instanceId) ? entry.instanceId : -1,
        crateIndex: -1,
        boxIndex: -1,
        slot: -1,
        nodeId: null,
        exposed: false,
        crateOpen: false,
      };
      if (info.type === "tech-board") {
        foundHit.nodeId = call(boardApi(), "hitFromUV", entry.uv) || null;
      } else if (info.type === "crate-pile") {
        const mapped = call(rigApi(), "crateIndexFromInstance", foundHit.instanceId);
        const index = Number.isInteger(mapped) ? mapped : -1;
        foundHit.crateIndex = index;
        if (index >= 0) {
          const rigExposed = call(rigApi(), "isCrateExposed", index);
          foundHit.exposed =
            typeof rigExposed === "boolean"
              ? rigExposed
              : !!call(pileApi(), "isExposed", state, index);
          foundHit.crateOpen = isCrateOpen(index);
        }
      } else if (info.type === "crate-box") {
        const mapping = openBoxMapping(foundHit.instanceId, ud);
        foundHit.crateIndex = mapping.crateIndex;
        foundHit.boxIndex = mapping.boxIndex;
      } else if (info.type === "table-box") {
        foundHit.slot = Number.isInteger(ud.slot) ? ud.slot : -1;
      } else if (info.type === "chocolate") {
        foundHit.slot = Number.isInteger(ud.slot) ? ud.slot : -1;
        foundHit.index = Number.isInteger(ud.index) ? ud.index : -1;
      } else if (info.type === "wrapped-chocolate") {
        foundHit.slot = Number.isInteger(ud.slot) ? ud.slot : -1;
        foundHit.index = Number.isInteger(ud.index) ? ud.index : -1;
      } else if (info.type === "tear-pad") {
        foundHit.slot = Number.isInteger(ud.slot) ? ud.slot : 0;
      }
      found = foundHit;
      break;
    }
    hit = found;
    return hit;
  }

  function setHighlight(node, on, instanceId) {
    if (!node) return;
    if (call(rigApi(), "setHighlight", node, on, instanceId) !== null) return;
    const type = (node.userData && node.userData.type) || "";
    if (type === "crate-pile") call(rigApi(), "setCrateHighlight", instanceId, on);
    else if (type === "table-box") call(rigApi(), "setTableBoxHighlight", node.userData.slot, on);
    else if (type === "tray") call(rigApi(), "setTrayHighlight", on);
    else if (type === "press") call(rigApi(), "setPressHighlight", on);
    else if (type === "golden") call(rigApi(), "setGoldenHighlight", on);
  }

  function syncBoardHover(nodeId) {
    const next = nodeId || null;
    if (next === lastBoardHover) return;
    lastBoardHover = next;
    call(boardApi(), "setHover", next);
  }

  function hoverInstanceOf(found) {
    if (!found) return -1;
    if (found.type === "crate-pile" || found.type === "crate-box") return found.instanceId;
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
  // Action lock + timers
  // ---------------------------------------------------------------------------

  function schedule(delayMs, callback) {
    timers.push({ leftMs: delayMs, callback });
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

  function beginAction(kind, durationMs, onDone, withLock, raw) {
    if (busy) return false;
    let leftMs;
    if (raw === true) {
      leftMs = Math.max(60, durationMs + (withLock === false ? 0 : TIMINGS.actionLockMs || 120));
    } else {
      leftMs = scaledMs(durationMs, withLock);
    }
    busy = {
      kind,
      leftMs,
      onDone: typeof onDone === "function" ? onDone : null,
    };
    phase = "busy:" + kind;
    prompt = "";
    clearHover();
    return true;
  }

  function updateAction(dtMs) {
    if (!busy) return;
    busy.leftMs -= dtMs;
    if (busy.leftMs > 0) return;
    const done = busy.onDone;
    busy = null;
    phase = "idle";
    forcedRay = true;
    if (done) {
      try {
        done();
      } catch (error) {
        // Never let a follow-up visual callback break the loop.
      }
    }
  }

  function updatePressAwait(dtMs) {
    if (!pressAwait) return;
    pressAwait.leftMs -= dtMs;
    if (worldBusy() && pressAwait.leftMs > 0) return;
    pressAwait = null;
    forcedRay = true;
  }

  // ---------------------------------------------------------------------------
  // LEFT actions
  // ---------------------------------------------------------------------------

  function startPry(crateIndex) {
    if (busy || dragging || !state) return false;
    const pile = pileApi();
    if (!pile) return false;
    if (isCrateOpen(crateIndex)) return false; // already open: no auto-close, no re-open
    const opened = call(pile, "openCrate", state, crateIndex);
    if (!opened || !opened.ok) return false;
    noteAction();
    call(rigApi(), "openCrate", crateIndex);
    syncHeldVisual();
    const crowbar = hasNode("t1-crowbar");
    const duration = crowbar ? actionDurationRaw("pryAndTake") : actionDurationRaw("pry");
    if (crowbar && handCount() < handCapacity()) {
      const taken = call(pile, "takeBox", state, crateIndex);
      if (taken && taken.ok) {
        const delay = Math.max(120, scaledMs(actionDurationRaw("pry"), false) + 40);
        schedule(delay, () => {
          const rig = rigApi();
          call(rig, "takeBoxVisual", crateIndex, -1);
          call(rig, "syncTable", state);
          forcedRay = true;
        });
      } else if (taken && taken.reason === "handFull") {
        toast(COPY.prompt.handFull);
      }
    }
    beginAction(crowbar ? "pryAndTake" : "pry", duration, null, true);
    forcedRay = true;
    return true;
  }

  function startOpenBox(slot) {
    if (busy || dragging || !state) return false;
    if (!Number.isInteger(slot) || slot < 0 || slot >= TABLE_SLOTS) return false;
    const result = call(pileApi(), "openBox", state, slot);
    if (!result || !result.ok) return false;
    noteAction();
    call(rigApi(), "openTableBox", slot);
    call(rigApi(), "syncTable", state);
    beginAction("openBox", actionDurationRaw("openBox"), null, true);
    forcedRay = true;
    return true;
  }

  // Base flow: one wrapped chocolate from the box top layer -> tear pad.
  function startTakeWrapped(slot) {
    if (busy || dragging || !state) return false;
    if (!Number.isInteger(slot) || slot < 0) return false;
    if (padCount() >= padCapacity()) {
      toast(COPY.prompt.padFull);
      return false;
    }
    const result = call(pileApi(), "takeChocolates", state, slot, 1);
    if (!result || !result.ok) {
      if (result && result.reason === "padFull") toast(COPY.prompt.padFull);
      return false;
    }
    noteAction();
    const rig = rigApi();
    call(rig, "takeChocolateVisual", slot, result.taken || 1);
    call(rig, "setPadCount", typeof result.pad === "number" ? result.pad : padCount());
    if (result.empty) {
      call(rig, "syncTable", state);
      call(rig, "fadeEmptyTableBox", slot);
    }
    beginAction("takeWrapped", actionDurationRaw("takeWrapped"), null, true);
    forcedRay = true;
    return true;
  }

  // Pad -> bare tray (hunt is counted by the core on unwrap).
  function startUnwrap() {
    if (busy || dragging || !state) return false;
    if (padCount() <= 0) return false;
    if (trayCount() >= trayCapacity()) {
      toast(COPY.prompt.trayFull);
      return false;
    }
    const result = call(pileApi(), "unwrapFromPad", state, 1);
    if (!result || !result.ok) {
      if (result && result.reason === "trayFull") toast(COPY.prompt.trayFull);
      return false;
    }
    noteAction();
    const rig = rigApi();
    call(rig, "setPadCount", padCount());
    call(rig, "setTrayCount", typeof result.tray === "number" ? result.tray : trayCount());
    beginAction("unwrap", actionDurationRaw("unwrap"), null, true);
    forcedRay = true;
    return true;
  }

  // Tongs (1) / Peeler (one layer of 6): take + unwrap in one action.
  function startTakeAndUnwrap(slot, size, kind) {
    if (busy || dragging || !state) return false;
    if (!Number.isInteger(slot) || slot < 0) return false;
    if (trayCount() >= trayCapacity()) {
      toast(COPY.prompt.trayFull);
      return false;
    }
    const result = call(pileApi(), "takeAndUnwrap", state, slot, size);
    if (!result || !result.ok) {
      if (result && result.reason === "trayFull") toast(COPY.prompt.trayFull);
      return false;
    }
    noteAction();
    const rig = rigApi();
    const taken = typeof result.taken === "number" ? result.taken
      : typeof result.unwrapped === "number" ? result.unwrapped : size;
    call(rig, "takeChocolateVisual", slot, taken);
    call(rig, "setTrayCount", typeof result.tray === "number" ? result.tray : trayCount());
    if (result.empty) {
      call(rig, "syncTable", state);
      call(rig, "fadeEmptyTableBox", slot);
    }
    const timingName = kind === "peelerMerge" ? "peelerMerge" : "tongsMerge";
    beginAction(kind, actionDurationRaw(timingName), null, true);
    forcedRay = true;
    return true;
  }

  function startEat() {
    if (busy || dragging || !state) return false;
    if (sugarActive()) {
      toast(COPY.prompt.eatBlocked);
      return false;
    }
    if (trayCount() <= 0) return false;
    const result = call(GW.core, "eat", state) || null;
    if (!result || !result.ok) {
      if (result && result.reason === "sugarActive") toast(COPY.prompt.eatBlocked);
      return false;
    }
    noteAction();
    call(rigApi(), "eatFromTrayVisual");
    beginAction("eat", actionDurationRaw("eat"), null, true);
    forcedRay = true;
    return true;
  }

  function startPress() {
    if (busy || dragging || !state) return false;
    if (trayCount() <= 0) return false; // the press only converts bare chocolates
    const rig = rigApi();
    if (call(rig, "pressTray") === false) return false;
    noteAction();
    phase = "pressing";
    beginAction(
      "press",
      getPressStrikeMs(),
      () => {
        const result = call(pileApi(), "recycleTray", state);
        if (result && result.ok) {
          call(rigApi(), "setTrayCount", 0);
        }
        pressAwait = { leftMs: 3000 };
        forcedRay = true;
      },
      false,
      true
    );
    return true;
  }

  function buyTechBoard(nodeId) {
    if (!nodeId || busy || dragging || !state) return false;
    const core = GW.core;
    if (!core || typeof core.buyNode !== "function") return false;
    const failText = boardPromptFor(nodeId);
    beginAction("buy", actionDurationRaw("buy"), null, false);
    const result = call(core, "buyNode", state, nodeId);
    if (result && result.ok) {
      const label = COPY.nodes && COPY.nodes[nodeId] ? COPY.nodes[nodeId].label : nodeId;
      flash(`${COPY.board.installed} 路 ${label}`);
      forcedRay = true;
      return true;
    }
    if (failText) toast(failText);
    return false;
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

  function claimGolden() {
    if (busy || dragging || !state || goldenClaimed) return false;
    if (state.ended) return false;
    if (!goldenSpawned()) return false;
    const core = GW.core;
    if (!core || typeof core.claimGolden !== "function") return false;
    const result = call(core, "claimGolden", state);
    if (!result || !result.ok) return false;
    goldenClaimed = true;
    call(rigApi(), "goldenBurst");
    beginAction("claim", actionDurationRaw("buy"), null, false);
    forcedRay = true;
    return true;
  }

  // ---------------------------------------------------------------------------
  // RIGHT actions (boxes are carried with clicks, never dragged)
  // ---------------------------------------------------------------------------

  function startTakeBox(crateIndex) {
    if (busy || dragging || !state) return false;
    const pile = pileApi();
    if (!pile) return false;
    let crate = Number.isInteger(crateIndex) && crateIndex >= 0 ? crateIndex : -1;
    if (crate < 0) {
      const list = openCrateList();
      crate = list.length ? list[0] : -1;
    }
    if (crate < 0) return false;
    const result = call(pile, "takeBox", state, crate);
    if (!result || !result.ok) {
      if (result && result.reason === "handFull") toast(COPY.prompt.handFull);
      return false;
    }
    noteAction();
    syncHeldVisual();
    const rig = rigApi();
    call(rig, "takeBoxVisual", crate, -1);
    call(rig, "syncTable", state);
    beginAction("takeBox", actionDurationRaw("takeBox"), null, true);
    forcedRay = true;
    return true;
  }

  function freeSlot() {
    const pile = pileApi();
    const result = call(pile, "freeSlot", state);
    if (result === null) return null;
    if (Number.isInteger(result)) return result;
    const d = data();
    if (!d || !Array.isArray(d.table)) return null;
    for (let slot = 0; slot < TABLE_SLOTS; slot += 1) if (!d.table[slot]) return slot;
    return null;
  }

  function startPlaceBox() {
    if (busy || dragging || !state) return false;
    if (handCount() <= 0) return false;
    const slot = freeSlot();
    if (slot === null || slot === undefined) {
      toast(COPY.prompt.tableFull);
      return false;
    }
    const result = call(pileApi(), "placeBox", state, slot);
    if (!result || !result.ok) {
      if (result && (result.reason === "occupied" || result.reason === "slot")) {
        toast(COPY.prompt.tableFull);
      }
      return false;
    }
    noteAction();
    syncHeldVisual();
    call(rigApi(), "syncTable", state);
    beginAction("placeBox", actionDurationRaw("placeBox"), null, true);
    forcedRay = true;
    return true;
  }

  function startPickupBox(slot) {
    if (busy || dragging || !state) return false;
    if (!Number.isInteger(slot) || slot < 0 || slot >= TABLE_SLOTS) return false;
    const result = call(pileApi(), "pickupBox", state, slot);
    if (!result || !result.ok) {
      if (result && result.reason === "handFull") toast(COPY.prompt.handFull);
      return false;
    }
    noteAction();
    syncHeldVisual();
    call(rigApi(), "pickupBoxVisual", slot);
    call(rigApi(), "syncTable", state);
    beginAction("takeBox", actionDurationRaw("takeBox"), null, true);
    forcedRay = true;
    return true;
  }

  // ---------------------------------------------------------------------------
  // Tray drag (right mouse on the tray -> press; bare宸у厠erolates only)
  // ---------------------------------------------------------------------------

  function pressZone() {
    const zone = call(rigApi(), "getPressZone");
    if (zone) return zone;
    return (GW.world && (GW.world.pressZone || (GW.world.zones && GW.world.zones.press))) || null;
  }

  function inZone(x, z, zone, margin) {
    if (!zone) return false;
    if (GW.world && typeof GW.world.isInZone === "function") {
      const value = call(GW.world, "isInZone", x, z, zone, margin || 0);
      if (typeof value === "boolean") return value;
    }
    const m = margin || 0;
    return x >= zone.minX - m && x <= zone.maxX + m && z >= zone.minZ - m && z <= zone.maxZ + m;
  }

  function startDragTray() {
    if (busy || dragging || !state) return false;
    if (trayCount() <= 0) return false; // nothing bare to press
    const drag = GW.world && GW.world.drag;
    if (!drag || typeof drag.begin !== "function") return false;
    const tray = call(rigApi(), "getTrayObject");
    if (!tray) return false;
    if (!call(drag, "begin", tray, "tray")) return false;
    dragging = true;
    phase = "dragging";
    prompt = "";
    clearHover();
    return true;
  }

  function finishDrag(cancelled) {
    if (!dragging) return;
    dragging = false;
    if (phase === "dragging") phase = "idle";
    const drag = GW.world && GW.world.drag;
    if (!drag) return;
    if (cancelled) {
      call(drag, "cancel");
      forcedRay = true;
      return;
    }
    const target = call(drag, "getTarget");
    const zone = pressZone();
    const inside =
      target && target.position ? inZone(target.position.x, target.position.z, zone, 0.12) : false;
    if (inside && trayCount() > 0) {
      call(drag, "end");
      startPress();
    } else {
      call(drag, "cancel");
    }
    forcedRay = true;
  }

  // ---------------------------------------------------------------------------
  // Prompt table (COPY only)
  // ---------------------------------------------------------------------------

  function pressPrompt() {
    if (trayCount() > 0) return COPY.prompt.dragTray;
    if (padCount() > 0) return COPY.prompt.pressWrapped;
    return "";
  }

  function chocolatePrompt() {
    if (peelerMerge()) {
      if (trayCount() >= trayCapacity()) return COPY.prompt.trayFull;
      return COPY.prompt.unwrapLayer;
    }
    if (tongsMerge()) {
      if (trayCount() >= trayCapacity()) return COPY.prompt.trayFull;
      return COPY.prompt.takeAndUnwrap;
    }
    if (padCount() >= padCapacity()) return COPY.prompt.padFull;
    return COPY.prompt.takeWrapped;
  }

  function unwrapPrompt() {
    if (padCount() <= 0) return "";
    if (trayCount() >= trayCapacity()) return COPY.prompt.trayFull;
    return COPY.prompt.unwrap;
  }

  function computePrompt() {
    if (busy || dragging || !state) return "";
    if (!hit) return "";
    const type = hit.type;
    if (type === "tech-board") return boardPromptFor(hit.nodeId);
    if (type === "golden") {
      if (goldenClaimed || state.ended) return "";
      return goldenSpawned() ? COPY.prompt.claim : "";
    }
    if (type === "crate-pile") {
      if (!hit.exposed || hit.crateIndex < 0 || hit.crateOpen) return "";
      if (hasNode("t1-crowbar") && handCount() < handCapacity()) return COPY.prompt.pryAndTake;
      return COPY.prompt.pryPanel;
    }
    if (type === "crate-box") {
      if (handCount() >= handCapacity()) return COPY.prompt.handFull;
      return COPY.prompt.takeBox;
    }
    if (type === "table-box") {
      const d = data();
      const box = d && Array.isArray(d.table) && hit.slot >= 0 ? d.table[hit.slot] : null;
      if (!box) return "";
      return box.open ? "" : COPY.prompt.openBox;
    }
    if (type === "chocolate") return chocolatePrompt();
    if (type === "tear-pad" || type === "wrapped-chocolate") return unwrapPrompt();
    if (type === "tray") {
      if (sugarActive()) return COPY.prompt.eatBlocked;
      if (trayCount() > 0) return COPY.prompt.eat;
      return "";
    }
    if (type === "press") return pressPrompt();
    if (type === "table") {
      if (handCount() <= 0) return "";
      return freeSlot() === null ? COPY.prompt.tableFull : COPY.prompt.placeBox;
    }
    return "";
  }

  // ---------------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------------

  function cycleReset() {
    busy = null;
    pressAwait = null;
    dragging = false;
    hit = null;
    frame = 0;
    forcedRay = true;
    prompt = "";
    lastSpeedMult = -1;
    lastHeldCount = -1;
    timers.length = 0;
    goldenClaimed = false;
    phase = "idle";
    lastBoardHover = null;
    clearHover();
  }

  GW.interaction.init = function init(opts) {
    camera = (opts && opts.camera) || (GW.world && GW.world.camera) || null;
    ready = !!camera;
    resetPlayer();
    cycleReset();
  };

  GW.interaction.reset = function reset(nextState) {
    state = nextState || null;
    cycleReset();
    call(GW.world && GW.world.drag, "cancel");
    syncWorldSpeed();
    syncHeldVisual();
    resetPlayer();
  };

  GW.interaction.update = function update(dt) {
    if (!ready || !camera) return;
    if (state && state.ended) {
      if (dragging) finishDrag(true);
      return;
    }
    const dtMs = Math.max(0, Math.min((dt || 0) * 1000, 100));
    if (!GW.input.canControl()) {
      if (dragging) finishDrag(true);
      return;
    }

    const look = GW.input.consumeLook();
    const turn = Math.abs(look.yaw) + Math.abs(look.pitch);
    yaw = wrapYaw(yaw + look.yaw);
    pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, pitch + look.pitch));
    const move = GW.input.consumeMove();
    if (move && (move.x || move.z)) {
      const length = Math.hypot(move.x, move.z) || 1;
      const distance = L.player.speed * (dt || 0);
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
    updateAction(dtMs);
    updateTimers(dtMs);
    updatePressAwait(dtMs);
    syncWorldSpeed();
    syncHeldVisual();

    if (dragging) {
      call(GW.world.drag, "update", dt || 0);
      prompt = "";
      return;
    }
    if (busy) {
      prompt = "";
      return;
    }
    if (worldBusy()) {
      prompt = "";
      return;
    }

    const everyN = Math.max(1, I.raycastEveryNFrames | 0);
    if (frame % everyN === 0 || forcedRay || turn > 0.035) {
      forcedRay = false;
      raycastNow();
      applyHover();
    }
    prompt = computePrompt();
  };

  GW.interaction.onPrimary = function onPrimary() {
    if (!ready || !state || state.ended) return;
    if (busy || dragging) return;
    if (worldBusy()) return;
    const fresh = raycastNow();
    applyHover();
    if (!fresh) return;
    const type = fresh.type;
    if (type === "tech-board") {
      buyTechBoard(fresh.nodeId);
      return;
    }
    if (type === "golden") {
      claimGolden();
      return;
    }
    if (type === "crate-pile") {
      if (fresh.exposed && !fresh.crateOpen && fresh.crateIndex >= 0) startPry(fresh.crateIndex);
      return;
    }
    if (type === "crate-box") return; // boxes are right-click targets
    if (type === "table-box") {
      if (fresh.slot >= 0) startOpenBox(fresh.slot);
      return;
    }
    if (type === "chocolate") {
      if (fresh.slot < 0) return;
      if (peelerMerge()) startTakeAndUnwrap(fresh.slot, takeSize(), "peelerMerge");
      else if (tongsMerge()) startTakeAndUnwrap(fresh.slot, 1, "tongsMerge");
      else startTakeWrapped(fresh.slot);
      return;
    }
    if (type === "tear-pad" || type === "wrapped-chocolate") {
      startUnwrap();
      return;
    }
    if (type === "tray") {
      startEat();
      return;
    }
    // press: the tray is dragged into it, left click does nothing.
  };

  GW.interaction.onSecondaryDown = function onSecondaryDown() {
    if (!ready || !state || state.ended) return;
    if (busy || dragging) return;
    if (worldBusy()) return;
    const fresh = raycastNow();
    applyHover();
    if (fresh) {
      if (fresh.type === "crate-box") {
        startTakeBox(fresh.crateIndex);
        return;
      }
      if (fresh.type === "table-box") {
        startPickupBox(fresh.slot);
        return;
      }
      if (fresh.type === "table") {
        startPlaceBox();
        return;
      }
      if (fresh.type === "tray") {
        startDragTray();
        return;
      }
    }
    if (handCount() > 0) toast(COPY.prompt.tableOnly);
  };

  GW.interaction.onSecondaryUp = function onSecondaryUp() {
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
    if (busy || dragging || pressAwait) return true;
    return worldBusy();
  };

  GW.interaction.isDragging = function isDragging() {
    return dragging;
  };

  GW.interaction.getHit = function getHit() {
    if (!hit) return null;
    return {
      type: hit.type,
      id: hit.id,
      index: hit.index,
      crateIndex: hit.crateIndex,
      boxIndex: hit.boxIndex,
      slot: hit.slot,
      instanceId: hit.instanceId,
      exposed: hit.exposed,
      crateOpen: hit.crateOpen,
      nodeId: hit.nodeId || null,
      distance: hit.distance,
      x: hit.point ? hit.point.x : 0,
      y: hit.point ? hit.point.y : 0,
      z: hit.point ? hit.point.z : 0,
    };
  };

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

  function heldVisual() {
    const held = call(rigApi(), "getHeldState");
    if (held && typeof held === "object") {
      return {
        count: typeof held.count === "number" ? held.count : handCount(),
        visible: typeof held.visible === "boolean" ? held.visible : handCount() > 0,
      };
    }
    return { count: handCount(), visible: handCount() > 0 };
  }

  // Compact QA snapshot for the v0.7.1 manual flow (docs/10 搂5).
  GW.interaction.getManualState = function getManualState() {
    const d = derived();
    const rigState = call(rigApi(), "getRigState") || {};
    const openCrates = openCrateList();
    let table = [];
    if (Array.isArray(rigState.table)) {
      table = rigState.table;
    } else if (data() && Array.isArray(data().table)) {
      for (let slot = 0; slot < TABLE_SLOTS; slot += 1) {
        const entry = data().table[slot];
        table.push(
          entry
            ? { slot, chocolates: entry.chocolates, open: openTableBox() === slot }
            : { slot, chocolates: 0, open: false, empty: true }
        );
      }
    }
    return {
      phase: state && state.ended ? "ended" : dragging ? "dragging" : busy ? "busy:" + busy.kind : "idle",
      prompt,
      hand: handCount(),
      handCapacity: handCapacity(),
      handFree: Math.max(0, handCapacity() - handCount()),
      heldVisual: heldVisual(),
      openCrates: openCrates.slice(),
      // Compatibility alias from v0.7 (first open crate; QA may still read it).
      openCrate: openCrates.length ? openCrates[0] : -1,
      table,
      pad: padCount(),
      padCapacity: padCapacity(),
      tray: trayCount(),
      trayCapacity: trayCapacity(),
      openTableBox: openTableBox(),
      exposed: typeof rigState.exposedCount === "number" ? rigState.exposedCount : 0,
      busy: !!busy || worldBusy(),
      dragging,
      sugarActive: sugarActive(),
      takeSize: takeSize(),
      tongsMerge: tongsMerge(),
      peelerMerge: peelerMerge(),
      remainingBoxes: typeof d.pileRemainingBoxes === "number" ? d.pileRemainingBoxes : 0,
      remainingChocolates: typeof d.pileRemainingChocolates === "number" ? d.pileRemainingChocolates : 0,
      visibleCrates: typeof rigState.visibleCrates === "number" ? rigState.visibleCrates : -1,
      cratesOpened: data() ? data().cratesOpened : 0,
      foil: data() ? Math.floor(data().foil || 0) : 0,
      challenge: data() ? data().challenge : 0,
      action: busy ? busy.kind : "",
      actionLeftMs: busy ? Math.max(0, Math.ceil(busy.leftMs)) : 0,
      golden: goldenSnapshot(),
    };
  };

  // Kept for older QA helpers: interaction state + the rig summary.
  GW.interaction.getRig = function getRig() {
    const rigState = call(rigApi(), "getRigState") || {};
    const openCrates = openCrateList();
    return {
      phase: state && state.ended ? "ENDED" : dragging ? "DRAGGING" : busy ? busy.kind.toUpperCase() : "MANUAL",
      busy: busy ? busy.kind : "",
      dragging,
      prompt,
      boardHover: lastBoardHover,
      linePaused: linePaused(),
      sugarActive: sugarActive(),
      goldenClaimed,
      goldenSpawned: goldenSpawned(),
      goldenVisible: goldenVisible(),
      remainingChocolates: trayCount(),
      hand: handCount(),
      pad: padCount(),
      tray: trayCount(),
      openCrates: openCrates.slice(),
      tableCount: tableCount(),
      exposed: typeof rigState.exposedCount === "number" ? rigState.exposedCount : 0,
      rig: rigState,
    };
  };

  GW.interaction.getGolden = goldenSnapshot;

  GW.interaction.getDebug = function getDebug() {
    return {
      frame,
      rayCount,
      hitType: hit ? hit.type : "",
      hitIndex: hit ? hit.index : -1,
      hitCrate: hit ? hit.crateIndex : -1,
      hitBox: hit ? hit.boxIndex : -1,
      hitSlot: hit ? hit.slot : -1,
      hitNodeId: hit ? hit.nodeId || "" : "",
      boardHover: lastBoardHover,
      speedMult: lastSpeedMult,
      busy: busy ? busy.kind : "",
      dragging,
      phase,
      prompt,
      hand: handCount(),
      pad: padCount(),
      tray: trayCount(),
      openCrates: openCrateList(),
      openTableBox: openTableBox(),
      goldenVisible: goldenVisible(),
      goldenSpawned: goldenSpawned(),
      goldenClaimed,
      linePaused: linePaused(),
    };
  };
})();
