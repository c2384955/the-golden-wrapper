/* OWNER: interaction-dev — player controller, crosshair raycast, six-action state machine.
 *
 * Interaction rules live here (never in world/): the world owns visuals, the
 * core owns resources.  This module drives one crate rig through the manual
 * shift:
 *
 *   drag crate to pry zone -> PRY OPEN -> LIFT TRAY -> PICK BAR x3 -> TEAR
 *   WRAPPER x3 -> drag tray into the press -> +3 FOIL -> resetRig() -> repeat
 *
 * Prompts come from COPY.prompt only; there are no in-game buttons.
 */
(() => {
  const GW = window.GW;
  const COPY = GW.COPY;
  const T = GW.TUNING;
  const L = T.layout;
  const I = L.interact;
  const PITCH_LIMIT = (L.look.pitchLimitDeg * Math.PI) / 180;
  const CENTER = new THREE.Vector2(0, 0);
  const SNAP_MS = 380; // world tween crate to pry zone is 350ms
  const DROP_DELAY_MS = 560; // naked chocolate lands after the tear animation (tearMs=520)

  // Used only if world-dev's zones are not registered yet; matches the frozen
  // layout contract so the slice is testable before scene.js lands.
  const DEFAULT_ZONES = {
    pallet: { minX: -2.65, maxX: -1.85, minZ: -0.35, maxZ: 0.35 },
    pry: { minX: -1.5, maxX: -0.8, minZ: -0.35, maxZ: 0.35 },
    tear: { minX: 0.0, maxX: 0.95, minZ: -0.4, maxZ: 0.4 },
    press: { minX: 1.95, maxX: 2.65, minZ: -0.4, maxZ: 0.4 },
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
  let yaw = Math.PI;
  let pitch = -0.08;
  let prompt = "";
  let busy = null; // { kind, leftMs, onDone }
  let dragging = false;
  let forcedRay = true;
  let rayCount = 0;
  let pressAwait = null; // { leftMs } - waiting for the world press animation to finish

  const rig = {
    phase: "PALLET", // PALLET | PRY_ZONE | LID_OPEN | TRAY_ON_TABLE | PRESSING
    bars: [newBar(), newBar(), newBar()],
    cycle: 0,
    lastAction: "",
  };

  function newBar() {
    return { picked: false, torn: false };
  }

  function objectsApi() {
    return (GW.world && GW.world.objects) || {};
  }

  function worldBusy() {
    const api = objectsApi();
    if (typeof api.isBusy === "function" && call(api, "isBusy")) return true;
    if (GW.world && typeof GW.world.isBusy === "function" && call(GW.world, "isBusy")) return true;
    return false;
  }

  function call(api, name) {
    if (!api || typeof api[name] !== "function") return null;
    const args = Array.prototype.slice.call(arguments, 2);
    try {
      return api[name].apply(api, args);
    } catch (error) {
      return null;
    }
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

  function hasNode(id) {
    const d = derived();
    if (typeof d.has === "function") {
      try {
        return !!d.has(id);
      } catch (error) {
        return false;
      }
    }
    return !!(state && state.data && Array.isArray(state.data.nodes) && state.data.nodes.indexOf(id) >= 0);
  }

  function noteAction() {
    if (GW.core && typeof GW.core.noteAction === "function") {
      try {
        GW.core.noteAction(state);
      } catch (error) {
        // Timer bookkeeping is core-owned; interaction never writes state.data.
      }
    }
  }

  function actionMs(name, fallback) {
    const api = objectsApi();
    if (typeof api.getActionDuration === "function") {
      const value = call(api, "getActionDuration", name);
      if (typeof value === "number" && value > 0) return value;
    }
    const value = T.timings[name + "Ms"];
    return typeof value === "number" ? value : fallback;
  }

  // The press award must happen exactly on the piston strike, which the world
  // reports separately from the generic 'press' action duration.
  function pressStrikeMs() {
    const api = objectsApi();
    if (typeof api.getPressStrikeMs === "function") {
      const value = call(api, "getPressStrikeMs");
      if (typeof value === "number" && value > 0) return value;
    }
    return actionMs("press", T.timings.pressMs);
  }

  function scaledMs(baseMs, withLock) {
    let ms = baseMs;
    if (GW.core && typeof GW.core.actionDuration === "function") {
      try {
        const value = GW.core.actionDuration(state, baseMs);
        if (typeof value === "number" && isFinite(value) && value > 0) ms = value;
      } catch (error) {
        ms = baseMs;
      }
    }
    if (withLock !== false) ms += T.timings.actionLockMs;
    return Math.max(60, ms);
  }

  // ---------------------------------------------------------------------------
  // Player controller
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
    const table = L.table;
    return { x: 0, z: -(table.width / 2 + 1.2), yaw: Math.PI, pitch: -0.08 };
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
      GW.world.setView(yaw, pitch);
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

  // Axis-separated AABB resolution gives wall/table sliding without physics.
  function movePlayer(dx, dz) {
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
  // Zones (world-dev contract; local fallback keeps the slice testable)
  // ---------------------------------------------------------------------------

  function zoneFor(name) {
    const world = GW.world || {};
    const zones = world.zones || {};
    if (name === "pry") return zones.pry || world.pryZone || DEFAULT_ZONES.pry;
    if (name === "press") return zones.press || world.pressZone || DEFAULT_ZONES.press;
    if (name === "pallet") return zones.pallet || world.palletZone || DEFAULT_ZONES.pallet;
    if (name === "tear") return zones.tear || world.tearZone || DEFAULT_ZONES.tear;
    return null;
  }

  function inZone(x, z, name, margin) {
    const world = GW.world || {};
    const zone = zoneFor(name);
    if (!zone) return false;
    const m = margin || 0;
    if (typeof world.isInZone === "function") {
      try {
        return !!world.isInZone(x, z, zone, m);
      } catch (error) {
        // fall through to the local rect test
      }
    }
    return x >= zone.minX - m && x <= zone.maxX + m && z >= zone.minZ - m && z <= zone.maxZ + m;
  }

  function setZoneHighlight(name, on) {
    const api = objectsApi();
    const method = name === "pry" ? "setPryZoneHighlight" : name === "press" ? "setPressZoneHighlight" : "";
    if (method) call(api, method, on);
  }

  // ---------------------------------------------------------------------------
  // Crosshair raycast (every N frames, cached hit, immediate re-ray on actions)
  // ---------------------------------------------------------------------------

  function interactables() {
    const api = objectsApi();
    if (typeof api.getInteractables !== "function") return [];
    let list = null;
    try {
      list = api.getInteractables();
    } catch (error) {
      list = null;
    }
    return Array.isArray(list) ? list : [];
  }

  // Walk up until the first userData.type so a crate plank / bar wrapper still
  // resolves to its logical interactable.
  function resolveRoot(object) {
    let node = object;
    let type = "";
    let index = -1;
    let id = "";
    while (node) {
      const data = node.userData;
      if (data) {
        if (!type && data.type) type = data.type;
        if (index < 0 && typeof data.index === "number") index = data.index;
        if (!id && data.id) id = data.id;
      }
      if (type) return { node, type, index, id };
      node = node.parent;
    }
    return { node: object, type: "", index: -1, id: "" };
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
      found = {
        object: entry.object,
        node: info.node,
        point: entry.point,
        distance: entry.distance,
        type: info.type,
        index: info.index,
        id: info.id,
        uv: entry.uv || null,
      };
      break;
    }
    hit = found;
    return hit;
  }

  function setHighlight(node, on) {
    if (!node) return;
    const api = objectsApi();
    if (typeof api.setHighlight === "function") {
      call(api, "setHighlight", node, on);
      return;
    }
    const type = (node.userData && node.userData.type) || "";
    if (type === "crate") call(api, "setCrateHighlight", on);
    else if (type === "tray") call(api, "setTrayHighlight", on);
    else if (type === "press") call(api, "setPressHighlight", on);
  }

  function applyHover(freshHit) {
    const node = freshHit ? freshHit.node : null;
    if (node === hovered) return;
    if (hovered) setHighlight(hovered, false);
    hovered = node;
    if (hovered) setHighlight(hovered, true);
  }

  function clearHover() {
    if (!hovered) return;
    setHighlight(hovered, false);
    hovered = null;
  }

  // ---------------------------------------------------------------------------
  // Rig helpers
  // ---------------------------------------------------------------------------

  function resetRigState() {
    rig.phase = "PALLET";
    rig.bars = [newBar(), newBar(), newBar()];
    rig.lastAction = "";
    timers.length = 0;
  }

  function allTorn() {
    return rig.bars.every((bar) => bar.torn);
  }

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

  // ---------------------------------------------------------------------------
  // Action lock state machine
  // ---------------------------------------------------------------------------

  function beginAction(kind, durationMs, onDone, withLock) {
    if (busy) return false;
    busy = {
      kind,
      leftMs: scaledMs(durationMs, withLock),
      onDone: typeof onDone === "function" ? onDone : null,
    };
    rig.lastAction = kind;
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
    forcedRay = true;
    if (done) {
      try {
        done();
      } catch (error) {
        // Keep the slice alive even if a world callback throws once.
      }
    }
  }

  // ---------------------------------------------------------------------------
  // The six actions
  // ---------------------------------------------------------------------------

  function startPry() {
    if (busy || dragging) return;
    const api = objectsApi();
    if (call(api, "openCrate") === false) return;
    noteAction();
    if (hasNode("t1-crowbar")) {
      // Crowbar merges actions 2+3: the tray lift starts once the lid is open.
      // +100ms absorbs the frame boundary between the interaction timer and the
      // world tween that flips lidOpen.
      const pryMs = actionMs("pry", T.timings.pryMs);
      schedule(pryMs + 100, () => {
        call(objectsApi(), "liftTray");
      });
      beginAction("pry", pryMs + actionMs("lift", T.timings.liftMs), () => {
        rig.phase = "TRAY_ON_TABLE";
      });
      return;
    }
    beginAction("pry", actionMs("pry", T.timings.pryMs), () => {
      rig.phase = "LID_OPEN";
    });
  }

  function startLift() {
    if (busy || dragging) return;
    if (call(objectsApi(), "liftTray") === false) return;
    noteAction();
    beginAction("lift", actionMs("lift", T.timings.liftMs), () => {
      rig.phase = "TRAY_ON_TABLE";
    });
  }

  function startPick(index) {
    if (busy || dragging) return;
    if (call(objectsApi(), "pickBar", index) === false) return;
    noteAction();
    beginAction("pick", actionMs("pick", T.timings.pickMs), () => {
      const bar = rig.bars[index];
      if (bar) bar.picked = true;
      if (hasNode("t1-tongs")) startTearAfterPick(index);
    });
  }

  // Tongs merges pick + tear into one click (M2); inert in M1 because no tool
  // can be bought yet.
  function startTearAfterPick(index) {
    if (call(objectsApi(), "tearBar", index) === false) return;
    schedule(DROP_DELAY_MS, () => {
      if (rig.phase === "TRAY_ON_TABLE") call(objectsApi(), "dropChocolate", index);
    });
    beginAction("pickTear", actionMs("tear", T.timings.tearMs), () => {
      markTorn(index);
    });
  }

  function startTear(index) {
    if (busy || dragging) return;
    if (call(objectsApi(), "tearBar", index) === false) return;
    noteAction();
    // The world separates "wrapper flies" from "chocolate lands in the tray";
    // schedule the landing just after the tear animation finishes.
    schedule(DROP_DELAY_MS, () => {
      if (rig.phase === "TRAY_ON_TABLE") call(objectsApi(), "dropChocolate", index);
    });
    beginAction("tear", actionMs("tear", T.timings.tearMs), () => {
      markTorn(index);
    });
  }

  function markTorn(index) {
    const bar = rig.bars[index];
    if (bar) {
      bar.picked = true;
      bar.torn = true;
    }
  }

  function recycleTray() {
    if (!state) return null;
    const core = GW.core || {};
    const count = T.crateBars;
    try {
      if (typeof core.recycleTray === "function") return core.recycleTray(state, count);
      if (typeof core.recycle === "function") return core.recycle(state, count, { fullTray: true });
      if (core.economy && typeof core.economy.recycle === "function") {
        return core.economy.recycle(state, count, { fullTray: true });
      }
    } catch (error) {
      return null;
    }
    return null;
  }

  function startPress() {
    if (rig.phase === "PRESSING") return false;
    const api = objectsApi();
    if (call(api, "pressTray") === false) return false;
    noteAction();
    rig.phase = "PRESSING";
    prompt = "";
    clearHover();
    setZoneHighlight("press", false);
    // Piston strike happens at pressStrikeMs(); the foil is awarded on the strike.
    beginAction(
      "press",
      pressStrikeMs(),
      () => {
        recycleTray();
        pressAwait = { leftMs: 3000 };
      },
      false
    );
    return true;
  }

  // After the strike the world returns the tray to the work spot; reset the rig
  // only once its tweens settle (resetRig would otherwise cut the press short).
  function updatePressAwait(dtMs) {
    if (!pressAwait) return;
    pressAwait.leftMs -= dtMs;
    const busyNow = worldBusy();
    if (busyNow && pressAwait.leftMs > 0) return;
    pressAwait = null;
    call(objectsApi(), "resetRig");
    resetRigState();
    rig.cycle += 1;
    rig.phase = "PALLET";
    forcedRay = true;
  }

  // ---------------------------------------------------------------------------
  // Drag (right mouse) glue
  // ---------------------------------------------------------------------------

  function startDrag(kind) {
    if (dragging) return false;
    const api = objectsApi();
    const obj = kind === "crate" ? call(api, "getCrate") : call(api, "getTray");
    if (!obj || !obj.position) return false;
    const drag = GW.world && GW.world.drag;
    if (!drag || typeof drag.begin !== "function") return false;
    if (!drag.begin(obj, kind)) return false;
    dragging = true;
    prompt = "";
    clearHover();
    setZoneHighlight(kind === "crate" ? "pry" : "press", true);
    return true;
  }

  function finishDrag(cancelled) {
    if (!dragging) return;
    dragging = false;
    setZoneHighlight("pry", false);
    setZoneHighlight("press", false);
    const drag = GW.world && GW.world.drag;
    if (!drag) return;
    if (cancelled) {
      if (typeof drag.cancel === "function") drag.cancel();
      return;
    }
    const result = typeof drag.end === "function" ? drag.end() : null;
    if (!result) return;
    if (result.kind === "crate") {
      if (inZone(result.x, result.z, "pry", 0.12)) {
        rig.phase = "PRY_ZONE";
        call(objectsApi(), "moveCrateToPryZone");
        beginAction("snap", SNAP_MS, () => {}, false);
      } else {
        rig.phase = "PALLET";
      }
      forcedRay = true;
      return;
    }
    if (result.kind === "tray") {
      if (inZone(result.x, result.z, "press", 0.12)) {
        startPress();
      } else {
        rig.phase = "TRAY_ON_TABLE";
      }
      forcedRay = true;
    }
  }

  // ---------------------------------------------------------------------------
  // Prompt table (COPY only)
  // ---------------------------------------------------------------------------

  function computePrompt() {
    if (busy || dragging) return "";
    if (!hit) return "";
    const type = hit.type;
    if (type === "crate" || type === "lid") {
      if (rig.phase === "PRY_ZONE") {
        return hasNode("t1-crowbar") ? COPY.prompt.openAndLift : COPY.prompt.pry;
      }
      if (rig.phase === "LID_OPEN") return COPY.prompt.lift;
      if (rig.phase === "PALLET") return COPY.prompt.drag;
      return "";
    }
    if (type === "tray") {
      if (rig.phase === "LID_OPEN") return COPY.prompt.lift;
      if (rig.phase === "TRAY_ON_TABLE" && allTorn()) return COPY.prompt.recycle;
      return "";
    }
    if (type === "bar") {
      if (rig.phase !== "TRAY_ON_TABLE") return "";
      const bar = rig.bars[hit.index];
      if (!bar || bar.torn) return "";
      if (bar.picked) return COPY.prompt.tear;
      return hasNode("t1-tongs") ? COPY.prompt.pickAndTear : COPY.prompt.pick;
    }
    if (type === "chocolate") {
      if (rig.phase === "TRAY_ON_TABLE" && allTorn()) return COPY.prompt.recycle;
      return "";
    }
    if (type === "press") {
      if (rig.phase === "TRAY_ON_TABLE" && allTorn()) return COPY.prompt.press;
      return "";
    }
    return "";
  }

  // ---------------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------------

  GW.interaction.init = function init(opts) {
    camera = (opts && opts.camera) || (GW.world && GW.world.camera) || null;
    ready = !!camera;
    resetPlayer();
    resetRigState();
  };

  GW.interaction.reset = function reset(nextState) {
    state = nextState || null;
    dragging = false;
    busy = null;
    pressAwait = null;
    hit = null;
    frame = 0;
    forcedRay = true;
    prompt = "";
    resetRigState();
    clearHover();
    if (GW.world && GW.world.drag && typeof GW.world.drag.cancel === "function") {
      try {
        GW.world.drag.cancel();
      } catch (error) {
        // Nothing to cancel.
      }
    }
    resetPlayer();
  };

  GW.interaction.update = function update(dt) {
    if (!ready || !camera) return;
    const dtMs = Math.max(0, Math.min((dt || 0) * 1000, 100));
    if (!GW.input.canControl()) {
      if (dragging) finishDrag(true);
      return;
    }

    // Look + WASD movement.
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

    if (dragging) {
      if (GW.world && GW.world.drag) {
        try {
          GW.world.drag.update(dt || 0);
        } catch (error) {
          // Keep dragging even if the world tween helper fails once.
        }
      }
      prompt = "";
      return;
    }
    if (busy) {
      prompt = "";
      return;
    }

    // Raycast every 2 frames, but re-ray immediately after fast looks so the
    // prompt/pulse can never describe the pre-turn view.
    const everyNFrames = Math.max(1, I.raycastEveryNFrames | 0);
    if (frame % everyNFrames === 0 || forcedRay || turn > 0.035) {
      forcedRay = false;
      raycastNow();
      applyHover(hit);
    }
    prompt = computePrompt();
  };

  GW.interaction.onPrimary = function onPrimary() {
    if (!ready || !state) return;
    if (busy || dragging) return;
    const fresh = raycastNow();
    if (!fresh) return;
    const type = fresh.type;
    if (type === "crate" || type === "lid") {
      if (rig.phase === "PRY_ZONE") startPry();
      else if (rig.phase === "LID_OPEN") startLift();
      return;
    }
    if (type === "tray") {
      if (rig.phase === "LID_OPEN") startLift();
      return;
    }
    if (type === "bar") {
      if (rig.phase !== "TRAY_ON_TABLE") return;
      const index = fresh.index;
      if (index < 0 || index >= rig.bars.length) return;
      const bar = rig.bars[index];
      if (!bar || bar.torn) return;
      if (bar.picked) startTear(index);
      else startPick(index);
    }
  };

  GW.interaction.onSecondaryDown = function onSecondaryDown() {
    if (!ready || !state) return;
    if (busy || dragging) return;
    const fresh = raycastNow();
    if (!fresh) return;
    const type = fresh.type;
    if (type === "crate" || type === "lid") {
      if (rig.phase === "PALLET" || rig.phase === "PRY_ZONE") startDrag("crate");
      return;
    }
    if (type === "tray" || (type === "chocolate" && rig.phase === "TRAY_ON_TABLE")) {
      if (rig.phase === "TRAY_ON_TABLE" && allTorn()) startDrag("tray");
    }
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
      distance: hit.distance,
      x: hit.point ? hit.point.x : 0,
      y: hit.point ? hit.point.y : 0,
      z: hit.point ? hit.point.z : 0,
    };
  };

  GW.interaction.getRig = function getRig() {
    return {
      phase: rig.phase,
      bars: rig.bars.map((bar) => ({ picked: !!bar.picked, torn: !!bar.torn })),
      cycle: rig.cycle,
      busy: busy ? busy.kind : "",
      dragging,
      prompt,
    };
  };

  GW.interaction.getDebug = function getDebug() {
    return {
      frame,
      rayCount,
      hitType: hit ? hit.type : "",
      hitIndex: hit ? hit.index : -1,
      busy: busy ? busy.kind : "",
      dragging,
      phase: rig.phase,
      prompt,
    };
  };
})();
