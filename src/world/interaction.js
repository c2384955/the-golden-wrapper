/* OWNER: interaction-dev — v0.7 player controller, crosshair raycast, manual flow.
 *
 * Rules live in GW.core.pile, visuals in GW.world.rig; this module only decides
 * which of them runs on a click and when the input lock releases:
 *
 *   LEFT  pry an exposed crate panel (crowbar also takes the first box)
 *         open a table box, take chocolates (peeler 6 / tongs 2 / hands 1),
 *         eat a tray chocolate, buy a board node, claim the golden wrapper.
 *   RIGHT take a chocolate box from the open crate into the hand (1/3 via
 *         t1-stack), pick up a table box, place the carried box on a free
 *         tabletop slot (TABLE ONLY / TABLE FULL), drag the tray to the press.
 *
 * One open crate and one open chocolate box at a time (core-enforced).  No box
 * dragging in v0.7.  Prompt strings come from COPY.prompt only.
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
  const TIMINGS = T.timings || {};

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

  function trayCount() {
    const d = derived();
    if (typeof d.trayCount === "number") return d.trayCount;
    return call(pileApi(), "trayCount", state) || 0;
  }

  function tableCount() {
    const d = derived();
    return typeof d.tableCount === "number" ? d.tableCount : 0;
  }

  function takeSize() {
    const d = derived();
    return typeof d.takeSize === "number" ? d.takeSize : 1;
  }

  function openCrateIndex() {
    const d = data();
    return d && Number.isInteger(d.openCrate) ? d.openCrate : -1;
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
  // Action timing: raw names come from TUNING/rig, scale via core.actionDuration.
  // ---------------------------------------------------------------------------

  function actionDurationRaw(name) {
    const value = call(rigApi(), "getActionDuration", name);
    if (typeof value === "number" && value > 0) return value;
    const key = name + "Ms";
    return typeof TIMINGS[key] === "number" ? TIMINGS[key] : 400;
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
  // Crosshair raycast + hover highlight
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
        }
      } else if (info.type === "crate-box") {
        foundHit.crateIndex = Number.isInteger(ud.crateIndex) ? ud.crateIndex : openCrateIndex();
        foundHit.boxIndex = Number.isInteger(ud.boxIndex) ? ud.boxIndex : -1;
      } else if (info.type === "table-box") {
        foundHit.slot = Number.isInteger(ud.slot) ? ud.slot : -1;
      } else if (info.type === "chocolate") {
        foundHit.slot = Number.isInteger(ud.slot) ? ud.slot : -1;
        foundHit.index = Number.isInteger(ud.index) ? ud.index : -1;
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
    const instanceId = hit && hit.type === "crate-pile" ? hit.instanceId : -1;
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

  // After the press strike the rig animates the tray home; wait for it so the
  // next prompt only appears when the station is usable again.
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
    if (crateIndex === openCrateIndex()) return false;
    const opened = call(pile, "openCrate", state, crateIndex);
    if (!opened || !opened.ok) return false;
    noteAction();
    call(rigApi(), "openCrate", crateIndex);
    const crowbar = hasNode("t1-crowbar");
    const duration = crowbar ? actionDurationRaw("pryAndTake") : actionDurationRaw("pry");
    if (crowbar && handCount() < handCapacity()) {
      const taken = call(pile, "takeBox", state, crateIndex);
      if (taken && taken.ok) {
        // The box leaves the open crate after the panel swings open.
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

  function startTakeChocolates(slot) {
    if (busy || dragging || !state) return false;
    const pile = pileApi();
    if (!pile) return false;
    if (trayCount() >= TRAY_CAPACITY) {
      toast(COPY.prompt.trayFull);
      return false;
    }
    const wanted = takeSize();
    const result = call(pile, "takeChocolates", state, slot, wanted);
    if (!result || !result.ok) {
      if (result && result.reason === "trayFull") toast(COPY.prompt.trayFull);
      return false;
    }
    noteAction();
    const rig = rigApi();
    call(rig, "takeChocolateVisual", slot, result.taken);
    call(rig, "setTrayCount", result.tray);
    if (result.empty) {
      call(rig, "syncTable", state);
      call(rig, "fadeEmptyTableBox", slot);
    }
    const kind = wanted >= 6 ? "takeLayer" : wanted >= 2 ? "takeTwo" : "takeChocolate";
    beginAction(kind, actionDurationRaw(kind), null, true);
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
    if (trayCount() <= 0) return false;
    const rig = rigApi();
    if (call(rig, "pressTray") === false) return false;
    noteAction();
    phase = "pressing";
    // The FOIL is awarded exactly on the piston strike (raw timing: gloves and
    // Sugar Rush speed manual work, not the machine animation).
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
      flash(`${COPY.board.installed} · ${label}`);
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
    const crate = Number.isInteger(crateIndex) && crateIndex >= 0 ? crateIndex : openCrateIndex();
    if (crate < 0) return false;
    const result = call(pile, "takeBox", state, crate);
    if (!result || !result.ok) {
      if (result && result.reason === "handFull") toast(COPY.prompt.handFull);
      return false;
    }
    noteAction();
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
    call(rigApi(), "pickupBoxVisual", slot);
    call(rigApi(), "syncTable", state);
    beginAction("takeBox", actionDurationRaw("takeBox"), null, true);
    forcedRay = true;
    return true;
  }

  // ---------------------------------------------------------------------------
  // Tray drag (right mouse on the tray -> press zone)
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
    if (trayCount() <= 0) return false; // nothing to press: keep the tray at its station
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
      // Not the press (or an empty tray): snap back to the grabbed start
      // position so the tray can never be stranded on the press station.
      call(drag, "cancel");
    }
    forcedRay = true;
  }

  // ---------------------------------------------------------------------------
  // Prompt table (COPY only)
  // ---------------------------------------------------------------------------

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
      if (!hit.exposed || hit.crateIndex < 0) return "";
      if (hit.crateIndex === openCrateIndex()) return "";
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
    if (type === "chocolate") {
      if (openTableBox() !== hit.slot) return "";
      if (trayCount() >= TRAY_CAPACITY) return COPY.prompt.trayFull;
      const size = takeSize();
      return size >= 6 ? COPY.prompt.takeLayer : size >= 2 ? COPY.prompt.takeTwo : COPY.prompt.takeOne;
    }
    if (type === "tray") {
      if (sugarActive()) return COPY.prompt.eatBlocked;
      if (trayCount() > 0) return COPY.prompt.eat;
      return "";
    }
    if (type === "press") return trayCount() > 0 ? COPY.prompt.dragTray : "";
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
      if (fresh.exposed && fresh.crateIndex >= 0) startPry(fresh.crateIndex);
      return;
    }
    if (type === "crate-box") return; // boxes are right-click targets
    if (type === "table-box") {
      if (fresh.slot >= 0) startOpenBox(fresh.slot);
      return;
    }
    if (type === "chocolate") {
      if (fresh.slot >= 0) startTakeChocolates(fresh.slot);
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
    // Carrying a box but the crosshair is not on a valid placement target.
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

  // Compact QA snapshot for the v0.7 manual flow (docs/09 §4).
  GW.interaction.getManualState = function getManualState() {
    const d = derived();
    const rigState = call(rigApi(), "getRigState") || {};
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
      table,
      tray: trayCount(),
      trayCapacity: TRAY_CAPACITY,
      openCrate: openCrateIndex(),
      openTableBox: openTableBox(),
      exposed: typeof rigState.exposedCount === "number" ? rigState.exposedCount : 0,
      busy: !!busy || worldBusy(),
      dragging,
      sugarActive: sugarActive(),
      takeSize: takeSize(),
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

  // Kept for older QA helpers: interaction state + the v0.7 rig summary.
  GW.interaction.getRig = function getRig() {
    const rigState = call(rigApi(), "getRigState") || {};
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
      hitSlot: hit ? hit.slot : -1,
      hitNodeId: hit ? hit.nodeId || "" : "",
      boardHover: lastBoardHover,
      speedMult: lastSpeedMult,
      busy: busy ? busy.kind : "",
      dragging,
      phase,
      prompt,
      hand: handCount(),
      tray: trayCount(),
      openCrate: openCrateIndex(),
      openTableBox: openTableBox(),
      goldenVisible: goldenVisible(),
      goldenSpawned: goldenSpawned(),
      goldenClaimed,
      linePaused: linePaused(),
    };
  };
})();
