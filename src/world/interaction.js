/* OWNER: interaction-dev —v0.7.2 interaction: same-frame dispatch, 1-frame
 * debounce, per-target settle, occlusion selection and the pour/drag/unwrap flow.
 *
 * Rules live in GW.core.pile (v4), pure picking policy in GW.core.select and
 * visuals in GW.world.rig (docs/12 §2/§3/§4/§5).  This module only decides:
 *
 *   LEFT  pry an exposed crate (crowbar also takes the first box)
 *         unwrap a wrapped chocolate from the tear pad -> tray
 *         eat a bare tray chocolate
 *         buy a board node / claim the golden wrapper
 *   RIGHT pour a closed table box onto the tabletop heap
 *         take a chocolate box from an open crate into the hand
 *         place the carried box on a free tabletop slot
 *         hold-drag tabletop chocolates to the pad/tray (Tongs/Peeler unwrap)
 *         hold-drag the tray to the press (FOIL is credited at the piston strike)
 *
 * v0.7.2 rules of engagement (docs/12 §1.4/§4.1):
 *   - clicking dispatches into the core in the SAME frame; animations never gate
 *     input.  The old global action-lock timer and the global busy gate are
 *     gone entirely;
 *   - a second left/right press inside the same RAF frame is ignored (1-frame
 *     debounce);
 *   - only per-target settle rejects that target: a pouring slot ignores its own
 *     heap drag for 1.4 s (scaled by core.actionDuration), the press rejects a
 *     second press while its piston cycle runs —nothing else;
 *   - raycast/hover/prompt keep running during all animations;
 *   - picking uses GW.core.select.pick/classify when present (rules-dev), with an
 *     identical local fallback (contract §5) so the layer stays correct while
 *     select.js lands: the first target wins, the first blocker stops the ray.
 */
(() => {
  const GW = window.GW;
  const COPY = GW.COPY;
  const T = GW.TUNING;
  const L = T.layout;
  const I = (L && L.interact) || {};
  const RANGE = typeof I.range === "number" ? I.range : 2.6;
  const PITCH_LIMIT = ((L.look && L.look.pitchLimitDeg) || 80) * (Math.PI / 180);
  const CENTER = new THREE.Vector2(0, 0);
  const TABLE_SLOTS = 5;
  const TRAY_CAPACITY = (L.tray && L.tray.capacity) || 24;
  const PAD_CAPACITY = (L.pad && L.pad.capacity) || 12;
  const TIMINGS = T.timings || {};
  const MAX_HIT_ORDER = 5;
  const MAX_RAY_HITS = 96;

  // v0.7.2 timing names (docs/12 §1.4) with v0.7.1 aliases so the module stays
  // correct while tuning.json is mid-landing.  actionDuration still applies the
  // Work Gloves / Sugar Rush multipliers in GW.core.actionDuration.
  const TIMING_KEYS = {
    pryPanel: ["pryPanelMs", "pryMs", "pryAndTakeMs"],
    takeBox: ["takeBoxMs"],
    placeBox: ["placeBoxMs"],
    pour: ["pourMs"],
    dropArc: ["dropArcMs"],
    unwrap: ["unwrapMs"],
    tongsMerge: ["tongsMergeMs", "takeAndUnwrapMs"],
    peelerMerge: ["peelerMergeMs", "unwrapLayerMs"],
    press: ["pressMs"],
    eat: ["eatMs"],
    buy: ["buyMs"],
  };

  // English fallbacks for the six new COPY.prompt keys (Lead ships them in
  // copy.json; the fallbacks only protect the build while copy lands).
  const NEW_PROMPTS = {
    pourBox: "POUR THE CHOCOLATES",
    dragChocolate: "HOLD RIGHT TO DRAG",
    dropPad: "DROP ON THE TEAR PAD",
    dropTray: "DROP IN THE TRAY",
    boxPouring: "POURING",
    pileEmpty: "EMPTY PILE",
  };

  GW.world = GW.world || {};
  GW.interaction = {};

  let camera = null;
  let state = null;
  let ready = false;
  const raycaster = new THREE.Raycaster();
  const timers = [];
  let frame = 0;
  let hit = null; // final (first actionable) target
  let hitOrder = []; // first MAX_HIT_ORDER raw hits for getDebug()
  let blocked = false; // a blocker stopped the ray before any target
  let blockedBy = "";
  let occluderType = "";
  let hovered = null;
  let hoveredInstance = -1;
  let yaw = Math.PI;
  let pitch = -0.06;
  let prompt = "";
  let dragging = false;
  let dragKind = "";
  let dragPayload = null;
  let pouring = []; // [{slot, leftMs, durationMs}] per-target pour settle
  let pressInFlight = false;
  let pressCredited = false;
  let pressEndsAt = 0;
  let forcedRay = true;
  let rayCount = 0;
  let lastBoardHover = null;
  let lastSpeedMult = -1;
  let lastHeldCount = -1;
  let goldenClaimed = false;
  let phase = "idle";
  let lastDispatchFrame = -1;
  let lastClickLatencyMs = -1;
  let lastActionFrame = -1;
  let debounceDrops = 0;
  let rigStateCache = null;
  let rigStateFrame = -1;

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

  function invoke(api, name, args) {
    if (!api || typeof api[name] !== "function") return null;
    try {
      return api[name].apply(api, args || []);
    } catch (error) {
      return null;
    }
  }

  // Try several rig method names in order (docs/12 §3.3 leaves the animation
  // names to the rig owner; interaction degrades gracefully if one is missing).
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
    const info = derived();
    if (typeof info.has === "function") {
      try {
        return !!info.has(id);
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
    const info = derived();
    return typeof info.handCapacity === "number" ? info.handCapacity : (L.hand && L.hand.baseCapacity) || 1;
  }

  function trayCapacity() {
    const info = derived();
    return typeof info.trayCapacity === "number" ? info.trayCapacity : TRAY_CAPACITY;
  }

  function padCapacity() {
    const info = derived();
    return typeof info.padCapacity === "number" ? info.padCapacity : PAD_CAPACITY;
  }

  // Bare (unwrapped) chocolates in the tray.
  function trayCount() {
    const info = derived();
    if (typeof info.trayCount === "number") return info.trayCount;
    return call(pileApi(), "trayCount", state) || 0;
  }

  // Wrapped chocolates waiting on the tear pad.
  function padCount() {
    const info = derived();
    if (typeof info.padCount === "number") return info.padCount;
    const d = data();
    if (d && d.tearPad && typeof d.tearPad.wrapped === "number") return d.tearPad.wrapped;
    return call(pileApi(), "padCount", state) || 0;
  }

  function tableCount() {
    const info = derived();
    return typeof info.tableCount === "number" ? info.tableCount : 0;
  }

  function tongsMerge() {
    const info = derived();
    return typeof info.tongsMerge === "boolean" ? info.tongsMerge : hasNode("t1-tongs");
  }

  function peelerMerge() {
    const info = derived();
    return typeof info.peelerMerge === "boolean" ? info.peelerMerge : hasNode("t1-peeler");
  }

  // Chocolates taken per pick gesture: the Peeler takes 6 (one layer), otherwise
  // 1 (base flow and Tongs both pick 1 per drag).
  function pickSize() {
    return peelerMerge() ? 6 : 1;
  }

  function takeSize() {
    const info = derived();
    if (typeof info.takeSize === "number") return info.takeSize;
    return peelerMerge() ? 6 : 1;
  }

  function isCoreV4() {
    const pile = pileApi();
    if (pile && typeof pile.pourBox === "function") return true;
    return !!(GW.core && typeof GW.core.SAVE_VERSION === "number" && GW.core.SAVE_VERSION >= 4);
  }

  function sugarActive() {
    const info = derived();
    if (typeof info.sugarActive === "boolean") return info.sugarActive;
    const d = data();
    return !!(d && d.sugarRushMsLeft > 0);
  }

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

  function isCrateExposed(index) {
    if (!Number.isInteger(index) || index < 0) return false;
    const rigExposed = call(rigApi(), "isCrateExposed", index);
    if (typeof rigExposed === "boolean") return rigExposed;
    const pile = pileApi();
    if (pile && typeof pile.isExposed === "function") {
      const value = call(pile, "isExposed", state, index);
      if (typeof value === "boolean") return value;
    }
    return false;
  }

  // Crate boxes left in pile cell `index` (data.pile; this is NOT the tabletop
  // heap count —v4 GW.core.pile.pileCount(state, slot) counts heap chocolates).
  function crateBoxCount(index) {
    if (!Number.isInteger(index) || index < 0) return 0;
    const d = data();
    if (!d || !Array.isArray(d.pile)) return 0;
    return typeof d.pile[index] === "number" ? d.pile[index] : 0;
  }

  // Chocolates left on the tabletop heap in table slot `slot` (v4).
  function tablePileCount(slot) {
    if (!Number.isInteger(slot) || slot < 0) return 0;
    const pile = pileApi();
    if (pile && typeof pile.pileCount === "function") {
      const value = call(pile, "pileCount", state, slot);
      if (typeof value === "number") return value;
    }
    const entry = tablePilesEntry(slot);
    if (!entry) return 0;
    if (typeof entry.remaining === "string") return popcountHex(entry.remaining);
    if (Array.isArray(entry.remaining)) return entry.remaining.filter(Boolean).length;
    return 0;
  }

  // v4 table heap: data.tablePiles[slot] = {seed, remaining:"<60-bit hex>"}.
  function tablePilesEntry(slot) {
    const d = data();
    if (!d || !Array.isArray(d.tablePiles)) return null;
    return d.tablePiles[slot] || null;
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

  // Bit i == 1 means heap position i still holds a chocolate (docs/12 §2.1).
  // Returns null when the encoding is unknown so callers can stay permissive.
  function pileHasBit(slot, bit) {
    if (!Number.isInteger(slot) || !Number.isInteger(bit) || slot < 0 || bit < 0 || bit > 59) return false;
    const pile = pileApi();
    if (pile && typeof pile.pileBits === "function") {
      const bits = call(pile, "pileBits", state, slot);
      if (Array.isArray(bits)) {
        if (bits.length > bit && typeof bits[bit] === "boolean") return bits[bit];
        return bits.indexOf(bit) >= 0;
      }
      if (typeof bits === "string") return bitSetIn(bits, bit);
      if (typeof bits === "number") return !!(bits & (1 << bit));
    }
    const entry = tablePilesEntry(slot);
    if (!entry) return false;
    if (typeof entry.remaining === "string") return bitSetIn(entry.remaining, bit);
    if (Array.isArray(entry.remaining)) return !!entry.remaining[bit];
    if (typeof entry.remaining === "number") return !!(entry.remaining & (1 << bit));
    return true;
  }

  function bitSetIn(hex, bit) {
    try {
      return ((BigInt("0x" + hex) >> BigInt(bit)) & BigInt(1)) === BigInt(1);
    } catch (error) {
      return true; // encoding unknown while core lands: allow the attempt
    }
  }

  function padSlotsArray() {
    const d = data();
    if (d && d.tearPad && Array.isArray(d.tearPad.slots)) return d.tearPad.slots.slice();
    const count = padCount();
    const out = [];
    for (let i = 0; i < count; i += 1) out.push(i);
    return out;
  }

  function padHasSlot(padSlot) {
    if (!Number.isInteger(padSlot) || padSlot < 0) return false;
    return padSlotsArray().indexOf(padSlot) >= 0;
  }

  function firstPadSlot() {
    const slots = padSlotsArray();
    return slots.length ? slots[0] : -1;
  }

  function pileCountsArray() {
    const out = [];
    for (let slot = 0; slot < TABLE_SLOTS; slot += 1) out.push(tablePileCount(slot));
    return out;
  }

  function refreshRigState(force) {
    if (!force && rigStateCache && rigStateFrame === frame) return rigStateCache;
    const value = call(rigApi(), "getRigState");
    rigStateCache = value && typeof value === "object" ? value : {};
    rigStateFrame = frame;
    return rigStateCache;
  }

  function rigPouringSlots() {
    const info = refreshRigState();
    const list = info && info.pouring;
    if (!Array.isArray(list)) return [];
    const out = [];
    for (const item of list) {
      if (typeof item === "number" && Number.isInteger(item)) out.push(item);
      else if (item && typeof item.slot === "number") out.push(item.slot);
    }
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
    return rigPouringSlots().indexOf(slot) >= 0;
  }

  function pouringSlots() {
    const out = [];
    for (const entry of pouring) if (out.indexOf(entry.slot) < 0) out.push(entry.slot);
    for (const slot of rigPouringSlots()) if (out.indexOf(slot) < 0) out.push(slot);
    out.sort((a, b) => a - b);
    return out;
  }

  function toast(text) {
    if (text && GW.hud && typeof GW.hud.toast === "function") GW.hud.toast(text, 1600);
  }

  function flash(text) {
    if (text && GW.hud && typeof GW.hud.flash === "function") GW.hud.flash(text, 1400);
  }

  // COPY.prompt with English fallbacks for the six new v0.7.2 keys.
  function P(key) {
    const prompts = (COPY && COPY.prompt) || {};
    const value = prompts[key];
    if (typeof value === "string" && value) return value;
    return NEW_PROMPTS[key] || "";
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
  // Timing: frozen v0.7.2 keys, scaled by GW.core.actionDuration (gloves/sugar).
  // ---------------------------------------------------------------------------

  function rawTiming(name, fallback) {
    const keys = TIMING_KEYS[name] || [name + "Ms"];
    for (const key of keys) {
      const value = TIMINGS[key];
      if (typeof value === "number" && isFinite(value) && value >= 0) return value;
    }
    const fromRig = call(rigApi(), "getActionDuration", name);
    if (typeof fromRig === "number" && fromRig > 0) return fromRig;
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

  // The held-box model is a rig overlay driven by the hand count (docs/10 §4).
  function syncHeldVisual() {
    const count = handCount();
    if (count === lastHeldCount) return;
    lastHeldCount = count;
    call(rigApi(), "setHandCount", count);
  }

  function getPressStrikeRaw() {
    const value = call(rigApi(), "getPressStrikeMs");
    if (typeof value === "number" && value > 0) return value;
    return rawTiming("press", 1050);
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
        pitch: typeof spawn.pitch === "number" ? spawn.pitch : -0.06,
      };
    }
    return { x: 0.9, z: -1.9, yaw: Math.PI, pitch: -0.06 };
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
  // Crosshair raycast + occlusion picking (docs/12 §5)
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
    if (instanceId >= 0 && typeof rigApi().boxFromOpenInstance === "function") {
      const mapped = call(rigApi(), "boxFromOpenInstance", instanceId);
      if (mapped && Number.isInteger(mapped.crateIndex)) {
        crateIndex = mapped.crateIndex;
        if (Number.isInteger(mapped.boxIndex)) boxIndex = mapped.boxIndex;
      }
    }
    return { crateIndex, boxIndex };
  }

  function pileMapping(instanceId, userData) {
    let slot = Number.isInteger(userData.slot) ? userData.slot : -1;
    let bit = Number.isInteger(userData.bit) ? userData.bit : Number.isInteger(userData.index) ? userData.index : -1;
    if (instanceId >= 0 && typeof rigApi().pileFromInstance === "function") {
      const mapped = call(rigApi(), "pileFromInstance", instanceId);
      if (mapped && Number.isInteger(mapped.slot)) {
        slot = mapped.slot;
        if (Number.isInteger(mapped.bit)) bit = mapped.bit;
      }
    }
    return { slot, bit };
  }

  function padMapping(instanceId, userData) {
    let padSlot = Number.isInteger(userData.padSlot)
      ? userData.padSlot
      : Number.isInteger(userData.slot)
        ? userData.slot
        : -1;
    if (instanceId >= 0 && typeof rigApi().padSlotFromInstance === "function") {
      const mapped = call(rigApi(), "padSlotFromInstance", instanceId);
      if (Number.isInteger(mapped)) padSlot = mapped;
    }
    return padSlot;
  }

  function normalizeHit(entry) {
    if (!entry || !entry.object) return null;
    const info = resolveRoot(entry.object);
    if (!info.type) return null;
    const node = info.node;
    const userData = (node && node.userData) || (entry.object && entry.object.userData) || {};
    const instanceId = Number.isInteger(entry.instanceId) ? entry.instanceId : -1;
    const d = data();
    let type = info.type;
    // v0.7.1 rig calls the tabletop heap "chocolate"; v4 data only exists with
    // tablePiles, so map the legacy type only when the v4 heap data is present.
    if (type === "chocolate" && !(d && Array.isArray(d.tablePiles))) return null;
    if (type === "chocolate") type = "pile-chocolate";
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
      slot: -1,
      bit: -1,
      padSlot: -1,
      nodeId: null,
      exposed: false,
      crateOpen: false,
      occluderType: "",
      verdict: "",
    };
    if (type === "tech-board") {
      value.nodeId = call(boardApi(), "hitFromUV", entry.uv) || null;
    } else if (type === "crate-pile") {
      const mapped = call(rigApi(), "crateIndexFromInstance", instanceId);
      const index = Number.isInteger(mapped) ? mapped : -1;
      value.crateIndex = index;
      if (index >= 0) {
        value.exposed = isCrateExposed(index);
        value.crateOpen = isCrateOpen(index);
      }
    } else if (type === "crate-box") {
      const mapping = openBoxMapping(instanceId, userData);
      value.crateIndex = mapping.crateIndex;
      value.boxIndex = mapping.boxIndex;
      // The select policy reads these flags off the hit first; an open crate's
      // box is only a target while that crate is actually open and non-empty.
      if (mapping.crateIndex >= 0) {
        value.exposed = true;
        value.crateOpen = isCrateOpen(mapping.crateIndex);
      }
    } else if (type === "table-box") {
      value.slot = Number.isInteger(userData.slot) ? userData.slot : -1;
    } else if (type === "pile-chocolate") {
      const mapping = pileMapping(instanceId, userData);
      value.slot = mapping.slot;
      value.bit = mapping.bit;
    } else if (type === "wrapped-chocolate") {
      value.padSlot = padMapping(instanceId, userData);
    } else if (type === "tear-pad") {
      value.slot = 0;
    } else if (type === "occluder") {
      value.occluderType = typeof userData.occluder === "string" ? userData.occluder : "";
    }
    return value;
  }

  function selectionContext() {
    const d = data() || {};
    const info = derived();
    const hand = handCount();
    const trayNow = trayCount();
    const padNow = padCount();
    return {
      state,
      data: d,
      derived: info,
      hand,
      handCount: hand,
      handCapacity: handCapacity(),
      handFull: hand >= handCapacity(),
      table: Array.isArray(d.table) ? d.table : [],
      tablePiles: Array.isArray(d.tablePiles) ? d.tablePiles : [],
      tearPad: d.tearPad || null,
      padSlots: padSlotsArray(),
      pile: Array.isArray(d.pile) ? d.pile : [],
      openCrates: openCrateList(),
      trayCount: trayNow,
      trayCapacity: trayCapacity(),
      trayFull: trayNow >= trayCapacity(),
      padCount: padNow,
      padCapacity: padCapacity(),
      padFull: padNow >= padCapacity(),
      pouring: pouringSlots(),
      pouringSlots: pouringSlots(),
      isSlotPouring,
      isCrateOpen,
      isExposed: isCrateExposed,
      pileCount: tablePileCount,
      crateBoxCount,
      pileCounts: pileCountsArray(),
      pileHasBit,
      padHasSlot,
      // Instance mappers for GW.core.select when a hit has no resolved ids.
      crateIndexFromInstance: function (id) {
        return call(rigApi(), "crateIndexFromInstance", id);
      },
      boxFromOpenInstance: function (id) {
        return call(rigApi(), "boxFromOpenInstance", id);
      },
      pileFromInstance: function (id) {
        return call(rigApi(), "pileFromInstance", id);
      },
      padSlotFromInstance: function (id) {
        return call(rigApi(), "padSlotFromInstance", id);
      },
      goldenVisible: goldenVisible(),
      goldenSpawned: goldenSpawned(),
      goldenClaimed,
      pressInFlight,
      sugarActive: sugarActive(),
      challenge: d.challenge,
      nodes: Array.isArray(d.nodes) ? d.nodes : [],
      hasNode,
      has: hasNode,
      mode: "look",
    };
  }

  // Local fallback of docs/12 §5 exactly: target / blocker / ignore per hit.
  function classifyLocal(item) {
    const type = item.type;
    const d = data() || {};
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
        crateBoxCount(item.crateIndex) > 0;
      return valid ? "target" : "blocker";
    }
    if (type === "table-box") {
      const box = Array.isArray(d.table) && item.slot >= 0 ? d.table[item.slot] : null;
      return box ? "target" : "blocker";
    }
    if (type === "pile-chocolate") {
      if (item.slot < 0 || item.bit < 0) return "ignore";
      if (!pileHasBit(item.slot, item.bit)) return "ignore";
      if (isSlotPouring(item.slot)) return "ignore"; // pouring heaps are inert
      return "target";
    }
    if (type === "wrapped-chocolate") {
      return item.padSlot >= 0 && padHasSlot(item.padSlot) ? "target" : "ignore";
    }
    if (type === "tear-pad" || type === "tray" || type === "press" || type === "tech-board") {
      return "target";
    }
    if (type === "golden") return goldenSpawned() ? "target" : "ignore";
    if (type === "table") return handCount() > 0 ? "target" : "blocker";
    if (type === "occluder") return "blocker";
    return "ignore";
  }

  function classifyVerdict(item, ctx) {
    const select = GW.core && GW.core.select;
    if (select && typeof select.classify === "function") {
      const value = call(select, "classify", item, ctx || selectionContext());
      if (value === "target" || value === "blocker" || value === "ignore") return value;
      if (value && typeof value === "object") {
        const verdict = typeof value.verdict === "string" ? value.verdict : value.kind;
        if (verdict === "target" || verdict === "blocker" || verdict === "ignore") return verdict;
        if (value.target === true) return "target";
      }
    }
    return classifyLocal(item);
  }

  function selectionFromIndex(index, hits) {
    if (!Number.isInteger(index)) return null;
    if (index === -1) return { hit: null, index: -1, blocked: false, blockedBy: "", occluderType: "" };
    if (index < 0 || index >= hits.length) return null;
    return { hit: hits[index], index, blocked: false, blockedBy: "", occluderType: "" };
  }

  // Accept whatever shape GW.core.select.pick() returns (rules-dev owns it):
  // number, {index}, {hit}, or the landed v4 shape
  // {verdict:"target"|"blocked"|"none", index, hit, target, blocked, blockedBy,
  //  occluderType} where blockedBy is a classify object.
  function interpretSelection(result, hits) {
    if (result === null || result === undefined) return null;
    if (typeof result === "number") {
      return selectionFromIndex(result, hits);
    }
    if (typeof result !== "object") return null;
    const verdict =
      typeof result.verdict === "string"
        ? result.verdict
        : typeof result.kind === "string"
          ? result.kind
          : typeof result.blocked === "boolean"
            ? result.blocked
              ? "blocked"
              : "target"
            : "";
    let built = null;
    if (verdict === "target") {
      const candidate = result.hit || null;
      if (typeof result.index === "number" && result.index >= 0) {
        built = selectionFromIndex(result.index, hits);
      }
      if (!built && candidate && typeof candidate === "object") {
        const index = hits.indexOf(candidate);
        if (index >= 0) built = { hit: candidate, index, blocked: false, blockedBy: "", occluderType: "" };
      }
      if (!built || !built.hit) return null;
      built.blocked = false;
    } else if (verdict === "blocked") {
      built = {
        hit: null,
        index: typeof result.index === "number" ? result.index : -1,
        blocked: true,
        blockedBy: "",
        occluderType: "",
      };
    } else if (verdict === "none") {
      return { hit: null, index: -1, blocked: false, blockedBy: "", occluderType: "" };
    } else {
      // Legacy {index} / {hit} payloads without an explicit verdict.
      if (typeof result.index === "number") built = selectionFromIndex(result.index, hits);
      if (!built && result.hit && typeof result.hit === "object") {
        const index = hits.indexOf(result.hit);
        built = { hit: result.hit, index, blocked: !!result.blocked, blockedBy: "", occluderType: "" };
      }
      if (!built) return null;
      if (typeof result.blocked === "boolean") built.blocked = result.blocked && !built.hit;
    }
    if (built.blocked) {
      built.hit = null;
      const blockedBy = result.blockedBy;
      if (blockedBy && typeof blockedBy === "object") {
        built.blockedBy = String(blockedBy.type || blockedBy.verdict || blockedBy.reason || "");
        if (typeof blockedBy.occluderType === "string" && blockedBy.occluderType) {
          built.occluderType = blockedBy.occluderType;
        }
      } else if (typeof blockedBy === "string") {
        built.blockedBy = blockedBy;
      }
      if (!built.occluderType && typeof result.occluderType === "string" && result.occluderType) {
        built.occluderType = result.occluderType;
      }
    }
    return built;
  }

  function selectHit(hits, ctx) {
    const select = GW.core && GW.core.select;
    if (select && typeof select.pick === "function") {
      const result = call(select, "pick", hits, ctx);
      const interpreted = interpretSelection(result, hits);
      if (interpreted) return interpreted;
    }
    // Pure fallback loop (identical to contract §5).
    for (let index = 0; index < hits.length; index += 1) {
      const item = hits[index];
      item.verdict = classifyVerdict(item, ctx);
      if (item.verdict === "target") {
        return { hit: item, index, blocked: false, blockedBy: "", occluderType: "" };
      }
      if (item.verdict === "blocker") {
        return {
          hit: null,
          index,
          blocked: true,
          blockedBy: item.type,
          occluderType: item.occluderType || "",
        };
      }
    }
    return { hit: null, index: -1, blocked: false, blockedBy: "", occluderType: "" };
  }

  function raycastNow() {
    if (!camera) return null;
    camera.position.y = L.player.eyeY;
    camera.updateMatrixWorld();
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
    // hitOrder = the first 5 ray hits with their verdicts (docs/12 §5).
    for (let i = 0; i < hits.length && hitOrder.length < MAX_HIT_ORDER; i += 1) {
      const item = hits[i];
      item.verdict = classifyVerdict(item, ctx);
      hitOrder.push({
        type: item.type,
        distance: typeof item.distance === "number" ? Math.round(item.distance * 1000) / 1000 : 0,
        instanceId: item.instanceId,
        slot: item.slot,
        bit: item.bit,
        padSlot: item.padSlot,
        crateIndex: item.crateIndex,
        boxIndex: item.boxIndex,
        exposed: item.exposed,
        crateOpen: item.crateOpen,
        pileCount: item.crateIndex >= 0 ? crateBoxCount(item.crateIndex) : -1,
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
    else if (type === "press") call(rig, "setPressHighlight", on);
    else if (type === "golden") call(rig, "setGoldenHighlight", on);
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
    if (found.type === "pile-chocolate" || found.type === "wrapped-chocolate") return found.instanceId;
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
  // Timers + per-target settle (pour slot, press piston)
  // ---------------------------------------------------------------------------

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

  function creditPress() {
    if (pressCredited) return;
    pressCredited = true;
    const result = call(pileApi(), "recycleTray", state);
    if (!result || !result.ok) {
      const viaEconomy = call(GW.core, "recycleTray", state);
      if (viaEconomy && viaEconomy.ok) call(rigApi(), "setTrayCount", 0);
      forcedRay = true;
      return;
    }
    call(rigApi(), "setTrayCount", 0);
    forcedRay = true;
  }

  // ---------------------------------------------------------------------------
  // LEFT actions —dispatched synchronously into the core (same frame)
  // ---------------------------------------------------------------------------

  function startPry(crateIndex) {
    if (!state) return false;
    if (!Number.isInteger(crateIndex) || crateIndex < 0) return false;
    const pile = pileApi();
    if (!pile || typeof pile.openCrate !== "function") return false;
    if (isCrateOpen(crateIndex)) return false; // already open: no auto-close, no re-open
    const opened = call(pile, "openCrate", state, crateIndex);
    if (!opened || !opened.ok) return false;
    noteAction();
    call(rigApi(), "openCrate", crateIndex);
    syncHeldVisual();
    const crowbar = hasNode("t1-crowbar");
    if (crowbar && handCount() < handCapacity()) {
      const taken = call(pile, "takeBox", state, crateIndex);
      if (taken && taken.ok) {
        syncHeldVisual();
        const delay = Math.max(120, scaledMs(rawTiming("pryPanel", 1200)) * 0.45);
        schedule(delay, () => {
          rigCall(["takeBoxVisual"], [crateIndex, -1]);
          forcedRay = true;
        });
      } else if (taken && taken.reason === "handFull") {
        toast(P("handFull"));
      }
    }
    forcedRay = true;
    return true;
  }

  // Left click on wrapped chocolate / tear pad: pad slot -> bare tray (640 ms tear).
  function startUnwrapFromPad(fresh) {
    if (!state) return false;
    if (padCount() <= 0) return false;
    if (trayCount() >= trayCapacity()) {
      toast(P("trayFull"));
      return false;
    }
    const padSlot = fresh && fresh.padSlot >= 0 ? fresh.padSlot : firstPadSlot();
    if (padSlot < 0) return false;
    const pile = pileApi();
    if (!pile || typeof pile.unwrapFromPad !== "function") return false;
    let result;
    if (isCoreV4()) {
      result = call(pile, "unwrapFromPad", state, padSlot);
    } else {
      // Transitional v0.7.1 shape (count) until rules-dev lands v4: unwrap one.
      result = call(pile, "unwrapFromPad", state, 1);
    }
    if (!result || !result.ok) {
      if (result && result.reason === "trayFull") toast(P("trayFull"));
      return false;
    }
    noteAction();
    const info = {
      padSlot,
      trayCount: typeof result.tray === "number" ? result.tray : trayCount(),
      golden: !!result.golden,
      count: 1,
    };
    const handled = rigCall(["unwrapFromPadVisual", "tearFromPad", "startUnwrapFromPad"], [info]);
    if (handled !== true) {
      rigCall(["setPadSlots"], [padSlotsArray()]);
      call(rigApi(), "setTrayCount", trayCount());
    }
    forcedRay = true;
    return true;
  }

  function startEat() {
    if (!state) return false;
    if (sugarActive()) {
      toast(P("eatBlocked"));
      return false;
    }
    if (trayCount() <= 0) return false;
    const result = call(GW.core, "eat", state) || call(pileApi(), "eatFromTray", state);
    if (!result || !result.ok) {
      if (result && result.reason === "sugarActive") toast(P("eatBlocked"));
      return false;
    }
    noteAction();
    rigCall(["eatFromTrayVisual"]);
    forcedRay = true;
    return true;
  }

  function buyTechBoard(nodeId) {
    if (!nodeId || !state) return false;
    const core = GW.core;
    if (!core || typeof core.buyNode !== "function") return false;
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
  // RIGHT actions —take box, pour, place box, drags
  // ---------------------------------------------------------------------------

  function startTakeBox(crateIndex, boxIndex) {
    if (!state) return false;
    const pile = pileApi();
    if (!pile || typeof pile.takeBox !== "function") return false;
    let crate = Number.isInteger(crateIndex) && crateIndex >= 0 ? crateIndex : -1;
    if (crate < 0) {
      const list = openCrateList();
      crate = list.length ? list[0] : -1;
    }
    if (crate < 0) return false;
    const result = call(pile, "takeBox", state, crate);
    if (!result || !result.ok) {
      if (result && result.reason === "handFull") toast(P("handFull"));
      return false;
    }
    noteAction();
    syncHeldVisual();
    rigCall(["takeBoxVisual"], [crate, Number.isInteger(boxIndex) ? boxIndex : -1]);
    forcedRay = true;
    return true;
  }

  function startPourBox(slot) {
    if (!state) return false;
    if (!Number.isInteger(slot) || slot < 0 || slot >= TABLE_SLOTS) return false;
    if (isSlotPouring(slot)) return false;
    const d = data();
    const box = d && Array.isArray(d.table) ? d.table[slot] : null;
    if (!box) return false;
    const pile = pileApi();
    if (!pile || typeof pile.pourBox !== "function") return false;
    const result = call(pile, "pourBox", state, slot);
    if (!result || !result.ok) return false;
    noteAction();
    rigCall(["pourBox", "beginPour", "pourVisual"], [slot]);
    beginPourSettle(slot);
    forcedRay = true;
    return true;
  }

  function freeSlot() {
    const pile = pileApi();
    const result = call(pile, "freeSlot", state);
    if (Number.isInteger(result)) return result;
    const d = data();
    if (!d || !Array.isArray(d.table)) return null;
    for (let slot = 0; slot < TABLE_SLOTS; slot += 1) if (!d.table[slot]) return slot;
    return null;
  }

  function startPlaceBox() {
    if (!state) return false;
    if (handCount() <= 0) return false;
    const slot = freeSlot();
    if (slot === null || slot === undefined) {
      toast(P("tableFull"));
      return false;
    }
    const result = call(pileApi(), "placeBox", state, slot);
    if (!result || !result.ok) {
      if (result && (result.reason === "occupied" || result.reason === "slot")) {
        toast(P("tableFull"));
      }
      return false;
    }
    noteAction();
    syncHeldVisual();
    const handled = rigCall(["placeBoxVisual", "placeBox"], [slot]);
    if (handled !== true) call(rigApi(), "syncTable", state);
    forcedRay = true;
    return true;
  }

  // Right press on a tabletop heap: pick 1 (base/Tongs) or 6 (Peeler) and start
  // the camera-relative hold-and-carry drag.
  function startChocolateDrag(fresh) {
    if (!state || !fresh) return false;
    if (!Number.isInteger(fresh.slot) || fresh.slot < 0) return false;
    if (!Number.isInteger(fresh.bit) || fresh.bit < 0) return false;
    if (isSlotPouring(fresh.slot)) return false;
    if (!pileHasBit(fresh.slot, fresh.bit)) return false;
    const pile = pileApi();
    if (!pile || typeof pile.pickPile !== "function") return false;
    const want = pickSize();
    const result = call(pile, "pickPile", state, fresh.slot, fresh.bit, want);
    if (!result || !result.ok) return false;
    const bits = Array.isArray(result.picked) ? result.picked.slice() : [fresh.bit];
    if (!bits.length) return false;
    noteAction();
    const drag = dragApi();
    if (!drag || typeof drag.begin !== "function") {
      call(pile, "returnPile", state, fresh.slot, bits);
      return false;
    }
    const payload = { slot: fresh.slot, bits, count: bits.length };
    const held = rigCall(["beginChocolateDrag", "beginChocolateHold", "holdChocolate"], [payload]);
    const heldObject = objectFromRig(held);
    if (!drag.begin(heldObject, "chocolate", { mode: "camera", slot: fresh.slot, bits, count: bits.length })) {
      call(pile, "returnPile", state, fresh.slot, bits);
      rigCall(["returnChocolate", "dropChocolate"], [payload]);
      return false;
    }
    dragging = true;
    dragKind = "chocolate";
    dragPayload = payload;
    phase = "dragging";
    prompt = "";
    clearHover();
    forcedRay = true;
    return true;
  }

  function objectFromRig(value) {
    if (!value || typeof value !== "object") return null;
    if (value.position && typeof value.position.set === "function") return value;
    if (value.object && value.object.position) return value.object;
    if (value.mesh && value.mesh.position) return value.mesh;
    return null;
  }

  function startTrayDrag() {
    if (!state) return false;
    if (trayCount() <= 0) return false;
    const tray = call(rigApi(), "getTrayObject");
    if (!tray) return false;
    const drag = dragApi();
    if (!drag || typeof drag.begin !== "function") return false;
    if (!drag.begin(tray, "tray", { mode: "table" })) return false;
    dragging = true;
    dragKind = "tray";
    dragPayload = null;
    phase = "dragging";
    prompt = "";
    clearHover();
    forcedRay = true;
    return true;
  }

  // ---------------------------------------------------------------------------
  // Press: FOIL is credited at the piston strike, never as a global lock
  // ---------------------------------------------------------------------------

  function startPress() {
    if (!state) return false;
    if (pressInFlight) return false; // only repeated press entry is rejected
    if (trayCount() <= 0) return false;
    const rig = rigApi();
    pressCredited = false;
    // The rig fires the strike callback when the piston lands; the scheduled
    // timer below is only a fallback for a rig that does not call it.  The
    // pressCredited guard makes the double path safe.
    let started = true;
    if (typeof rig.pressTray === "function") {
      const value = invoke(rig, "pressTray", [creditPress]);
      if (value === false) started = false;
    }
    if (!started) {
      pressCredited = false;
      return false;
    }
    pressInFlight = true;
    noteAction();
    phase = "pressing";
    const strikeRaw = getPressStrikeRaw();
    const strikeMs = scaledMs(strikeRaw);
    const endRaw = Math.max(rawTiming("press", 1050), strikeRaw + 300);
    const endMs = Math.max(scaledMs(endRaw), strikeMs + 80);
    pressEndsAt = performance.now() + endMs;
    schedule(strikeMs, () => {
      if (!pressCredited) creditPress();
    });
    schedule(endMs, () => {
      if (!pressCredited) creditPress();
      pressInFlight = false;
      forcedRay = true;
    });
    forcedRay = true;
    return true;
  }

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

  // ---------------------------------------------------------------------------
  // Drag release resolution (docs/12 §4.1)
  // ---------------------------------------------------------------------------

  function finishDrag(cancelled) {
    if (!dragging) return;
    const kind = dragKind;
    const payload = dragPayload;
    const drag = dragApi();
    dragging = false;
    dragKind = "";
    dragPayload = null;
    if (phase === "dragging") phase = "idle";
    forcedRay = true;
    if (kind === "tray") {
      finishTrayDrag(drag, cancelled);
      return;
    }
    finishChocolateDrag(drag, payload, cancelled);
  }

  function finishTrayDrag(drag, cancelled) {
    if (!drag) return;
    if (cancelled || pressInFlight) {
      call(drag, "cancel");
      return;
    }
    const target = call(drag, "getTarget");
    const plane = call(drag, "getPlanePoint") || (target && target.position ? { x: target.position.x, z: target.position.z } : null);
    const zone = pressZone();
    const inside = plane ? inZone(plane.x, plane.z, zone, 0.12) : false;
    if (inside && trayCount() > 0) {
      call(drag, "end");
      if (!startPress()) rigCall(["returnTray", "resetTrayVisual"]);
    } else {
      call(drag, "cancel");
    }
    forcedRay = true;
  }

  function finishChocolateDrag(drag, payload, cancelled) {
    if (!payload) {
      call(drag, "cancel");
      return;
    }
    if (!cancelled && state && !state.ended) {
      const fresh = raycastNow();
      applyHover();
      if (fresh && (fresh.type === "tear-pad" || fresh.type === "wrapped-chocolate")) {
        if (dropChocolateOnPad(drag, payload, fresh)) return;
      } else if (fresh && fresh.type === "tray" && (tongsMerge() || peelerMerge())) {
        if (dropChocolateInTray(drag, payload)) return;
      }
    }
    returnChocolate(drag, payload, cancelled);
    forcedRay = true;
  }

  function detachDrag(drag, cancelled) {
    if (!drag) return;
    if (cancelled) call(drag, "cancel");
    else call(drag, "end");
  }

  function dropChocolateOnPad(drag, payload, fresh) {
    if (padCount() >= padCapacity()) {
      toast(P("padFull"));
      return false;
    }
    const pile = pileApi();
    if (!pile || typeof pile.placePickedOnPad !== "function") return false;
    const result = call(pile, "placePickedOnPad", state, payload.bits);
    if (!result || !result.ok) {
      if (result && result.reason === "padFull") toast(P("padFull"));
      return false;
    }
    detachDrag(drag, false);
    noteAction();
    const padSlots = Array.isArray(result.slots) ? result.slots.slice() : padSlotsArray();
    const info = {
      target: "pad",
      slot: payload.slot,
      bits: payload.bits,
      count: payload.count,
      padSlots,
      padSlot: padSlots.length ? padSlots[0] : fresh && fresh.padSlot >= 0 ? fresh.padSlot : -1,
      trayCount: trayCount(),
    };
    const handled = rigCall(["dropChocolate", "dropHeldChocolate"], [info]);
    if (handled !== true) {
      rigCall(["setPadSlots"], [padSlots]);
      call(rigApi(), "setPadCount", padCount());
    }
    forcedRay = true;
    return true;
  }

  function dropChocolateInTray(drag, payload) {
    if (trayCount() >= trayCapacity()) {
      toast(P("trayFull"));
      return false;
    }
    const pile = pileApi();
    if (!pile || typeof pile.unwrapPickedToTray !== "function") return false;
    const result = call(pile, "unwrapPickedToTray", state, payload.bits);
    if (!result || !result.ok) {
      if (result && result.reason === "trayFull") toast(P("trayFull"));
      return false;
    }
    detachDrag(drag, false);
    noteAction();
    const info = {
      target: "tray",
      slot: payload.slot,
      bits: payload.bits,
      count: payload.count,
      trayCount: typeof result.tray === "number" ? result.tray : trayCount(),
      golden: !!result.golden,
      tool: peelerMerge() ? "peeler" : "tongs",
    };
    const handled = rigCall(["autoUnwrapVisual", "autoUnwrap", "unwrapPickedToTrayVisual"], [info]);
    if (handled !== true) {
      call(rigApi(), "setTrayCount", trayCount());
      rigCall(["setPileBits"], [payload.slot, pileBits(payload.slot), pileSeed(payload.slot)]);
    }
    forcedRay = true;
    return true;
  }

  function returnChocolate(drag, payload, cancelled) {
    detachDrag(drag, !!cancelled);
    const pile = pileApi();
    if (pile && typeof pile.returnPile === "function") {
      const result = call(pile, "returnPile", state, payload.slot, payload.bits);
      if (result && result.ok) noteAction();
    }
    const info = { target: "return", slot: payload.slot, bits: payload.bits, count: payload.count };
    let handled = rigCall(["returnChocolate"], [info]);
    if (handled !== true) handled = rigCall(["dropChocolate", "dropHeldChocolate"], [info]);
    if (handled !== true) {
      rigCall(["setPileBits"], [payload.slot, pileBits(payload.slot), pileSeed(payload.slot)]);
      forcedRay = true;
    } else {
      forcedRay = true;
    }
    return true;
  }

  function pileBits(slot) {
    const entry = tablePilesEntry(slot);
    if (!entry) return null;
    return typeof entry.remaining !== "undefined" ? entry.remaining : null;
  }

  function pileSeed(slot) {
    const entry = tablePilesEntry(slot);
    return entry && typeof entry.seed === "number" ? entry.seed : -1;
  }

  // ---------------------------------------------------------------------------
  // Prompt table (COPY only; new keys via P() fallbacks)
  // ---------------------------------------------------------------------------

  function pressPrompt() {
    if (trayCount() > 0) return P("dragTray");
    if (padCount() > 0) return P("pressWrapped");
    return "";
  }

  function padPrompt() {
    if (padCount() <= 0) return "";
    if (trayCount() >= trayCapacity()) return P("trayFull");
    return P("unwrap");
  }

  function trayPrompt() {
    if (sugarActive()) return P("eatBlocked");
    if (trayCount() > 0) return P("eat");
    return "";
  }

  function cratePrompt(found) {
    if (!found.exposed || found.crateIndex < 0 || found.crateOpen) return "";
    if (crateBoxCount(found.crateIndex) <= 0) return "";
    if (hasNode("t1-crowbar") && handCount() < handCapacity()) return P("pryAndTake");
    return P("pryPanel");
  }

  function tableBoxPrompt(found) {
    if (!Number.isInteger(found.slot) || found.slot < 0) return "";
    const d = data();
    const box = d && Array.isArray(d.table) ? d.table[found.slot] : null;
    if (!box) return "";
    return P("pourBox");
  }

  function pilePrompt(found) {
    if (isSlotPouring(found.slot)) return P("boxPouring");
    if (!pileHasBit(found.slot, found.bit)) return "";
    if (tongsMerge() || peelerMerge()) {
      // Tongs/Peeler drags can unload straight into the tray, so a full pad is
      // not a dead end; only a full tray blocks the gesture.
      return trayCount() >= trayCapacity() ? P("trayFull") : P("dragChocolate");
    }
    if (padCount() >= padCapacity()) return P("padFull");
    return P("dragChocolate");
  }

  // The select policy ignores a pouring heap (the ray continues past it), so the
  // POURING prompt is driven by the ignored hit itself (docs/12 §4.2).
  function pouringAtAim() {
    for (const item of hitOrder) {
      if (item.type === "pile-chocolate") {
        if (item.verdict === "target") return false;
        if (isSlotPouring(item.slot)) return true;
      } else if (item.type === "table-box" && isSlotPouring(item.slot)) {
        // The tipping box body is still a blocker while its heap pours.
        return true;
      }
    }
    return false;
  }

  function computePrompt() {
    if (!state) return "";
    if (!hit) {
      if (blocked) {
        const first = hitOrder.length ? hitOrder[0] : null;
        if (first && first.type === "table-box" && isSlotPouring(first.slot)) return P("boxPouring");
        if (blockedBy === "occluder" && occluderType === "empty-box") return P("pileEmpty");
        return "";
      }
      return pouringAtAim() ? P("boxPouring") : "";
    }
    const type = hit.type;
    if (type === "tech-board") return boardPromptFor(hit.nodeId);
    if (type === "golden") {
      if (goldenClaimed || state.ended) return "";
      return goldenSpawned() ? P("claim") : "";
    }
    if (type === "crate-pile") return cratePrompt(hit);
    if (type === "crate-box") {
      return handCount() >= handCapacity() ? P("handFull") : P("takeBox");
    }
    if (type === "table-box") return tableBoxPrompt(hit);
    if (type === "pile-chocolate") return pilePrompt(hit);
    if (type === "tear-pad" || type === "wrapped-chocolate") return padPrompt();
    if (type === "tray") return trayPrompt();
    if (type === "press") return pressPrompt();
    if (type === "table") {
      if (handCount() <= 0) return "";
      return freeSlot() === null ? P("tableFull") : P("placeBox");
    }
    return "";
  }

  function computeDragPrompt() {
    if (!dragging) return "";
    if (dragKind === "tray") return "";
    const fresh = hit;
    if (!fresh) {
      if (blocked && occluderType) return "";
      return "";
    }
    if (fresh.type === "tear-pad" || fresh.type === "wrapped-chocolate") {
      return padCount() >= padCapacity() ? P("padFull") : P("dropPad");
    }
    if (fresh.type === "tray") {
      if (!tongsMerge() && !peelerMerge()) return "";
      return trayCount() >= trayCapacity() ? P("trayFull") : P("dropTray");
    }
    return "";
  }

  // ---------------------------------------------------------------------------
  // Dispatch entry points (same frame, 1-frame debounce)
  // ---------------------------------------------------------------------------

  function stampDispatch() {
    const now = performance.now();
    if (frame === lastActionFrame) {
      debounceDrops += 1;
      return false;
    }
    lastActionFrame = frame;
    lastDispatchFrame = frame;
    const at = GW.input && typeof GW.input.getLastActionAt === "function" ? GW.input.getLastActionAt() : 0;
    lastClickLatencyMs = at > 0 ? Math.max(0, Math.round((now - at) * 10) / 10) : 0;
    return true;
  }

  function dispatchTarget() {
    const fresh = raycastNow();
    applyHover();
    return fresh;
  }

  // ---------------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------------

  function cycleReset() {
    pouring = [];
    pressInFlight = false;
    pressCredited = false;
    pressEndsAt = 0;
    dragging = false;
    dragKind = "";
    dragPayload = null;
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
    lastHeldCount = -1;
    timers.length = 0;
    goldenClaimed = false;
    lastBoardHover = null;
    lastDispatchFrame = -1;
    lastClickLatencyMs = -1;
    lastActionFrame = -1;
    debounceDrops = 0;
    rigStateCache = null;
    rigStateFrame = -1;
    clearHover();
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
    syncHeldVisual();
    resetPlayer();
  };

  GW.interaction.update = function update(dt) {
    if (!ensureCamera()) return;
    if (state && state.ended) {
      if (dragging) finishDrag(true);
      return;
    }
    if (!GW.input || typeof GW.input.canControl !== "function" || !GW.input.canControl()) {
      if (dragging) finishDrag(true);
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
    updateTimers(dtMs);
    updatePouring(dtMs);
    syncWorldSpeed();
    syncHeldVisual();
    refreshRigState(true);

    if (dragging) {
      call(dragApi(), "update", dt || 0);
      raycastNow();
      applyHover();
      prompt = computeDragPrompt();
      return;
    }

    const everyN = Math.max(1, (I.raycastEveryNFrames | 0) || 2);
    if (frame % everyN === 0 || forcedRay || turn > 0.035) {
      forcedRay = false;
      raycastNow();
      applyHover();
    }
    prompt = computePrompt();
  };

  GW.interaction.onPrimary = function onPrimary() {
    if (!ensureCamera() || !state || state.ended) return;
    if (dragging) return; // no new action while carrying (docs/12 §4.1)
    if (!stampDispatch()) return;
    const fresh = dispatchTarget();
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
    if (type === "table-box") return; // closed boxes are poured with the right button
    if (type === "pile-chocolate") return; // heaps are right-drag targets
    if (type === "wrapped-chocolate" || type === "tear-pad") {
      startUnwrapFromPad(fresh);
      return;
    }
    if (type === "tray") {
      startEat();
      return;
    }
    // press: the tray is dragged into it; table: right-click places the box.
  };

  GW.interaction.onSecondaryDown = function onSecondaryDown() {
    if (!ensureCamera() || !state || state.ended) return;
    if (dragging) return;
    if (!stampDispatch()) return;
    const fresh = dispatchTarget();
    if (fresh) {
      if (fresh.type === "crate-box") {
        startTakeBox(fresh.crateIndex, fresh.boxIndex);
        return;
      }
      if (fresh.type === "table-box") {
        startPourBox(fresh.slot);
        return;
      }
      if (fresh.type === "pile-chocolate") {
        startChocolateDrag(fresh);
        return;
      }
      if (fresh.type === "tray") {
        startTrayDrag();
        return;
      }
      if (fresh.type === "table") {
        startPlaceBox();
        return;
      }
    }
    if (handCount() > 0) toast(P("tableOnly"));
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

  // QA-only summary: no global busy gate exists any more (docs/12 §4.1).
  GW.interaction.isBusy = function isBusy() {
    return !!dragging || !!pressInFlight || pouring.length > 0;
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
        slot: -1,
        bit: -1,
        padSlot: -1,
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
      slot: hit.slot,
      bit: hit.bit,
      padSlot: hit.padSlot,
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

  function tableSnapshot() {
    const rigState = refreshRigState(true);
    if (Array.isArray(rigState.table)) return rigState.table;
    const d = data();
    const table = [];
    for (let slot = 0; slot < TABLE_SLOTS; slot += 1) {
      const entry = d && Array.isArray(d.table) ? d.table[slot] : null;
      table.push(
        entry
          ? { slot, chocolates: entry.chocolates, open: !!entry.open, poured: false }
          : { slot, chocolates: 0, open: false, empty: true }
      );
    }
    return table;
  }

  function pilesSnapshot() {
    const d = data();
    const out = [];
    if (!d) return out;
    const tablePiles = Array.isArray(d.tablePiles) ? d.tablePiles : [];
    for (let slot = 0; slot < TABLE_SLOTS; slot += 1) {
      const entry = tablePiles[slot];
      if (!entry) continue;
      out.push({
        slot,
        count: tablePileCount(slot),
        seed: typeof entry.seed === "number" ? entry.seed : -1,
      });
    }
    return out;
  }

  function heldChocolateSnapshot() {
    const out = { count: 0, visible: false, bits: [], slot: -1 };
    if (dragging && dragKind === "chocolate" && dragPayload) {
      out.count = dragPayload.count;
      out.visible = true;
      out.bits = dragPayload.bits.slice();
      out.slot = dragPayload.slot;
      return out;
    }
    const rigState = refreshRigState(true);
    const held = rigState && rigState.heldChocolate;
    if (held && typeof held === "object") {
      if (typeof held.count === "number") out.count = held.count;
      if (typeof held.visible === "boolean") out.visible = held.visible;
      if (Array.isArray(held.bits)) out.bits = held.bits.slice();
      if (typeof held.slot === "number") out.slot = held.slot;
    }
    return out;
  }

  function dragSnapshot() {
    if (!dragging) return null;
    if (dragKind === "chocolate" && dragPayload) {
      return {
        kind: "chocolate",
        slot: dragPayload.slot,
        bits: dragPayload.bits.slice(),
        count: dragPayload.count,
      };
    }
    return {
      kind: dragKind || "tray",
      moved: !!call(dragApi(), "isMoved"),
    };
  }

  function exposedCount() {
    const rigState = refreshRigState();
    if (typeof rigState.exposedCount === "number") return rigState.exposedCount;
    if (Array.isArray(rigState.exposed)) return rigState.exposed.length;
    const pile = pileApi();
    if (pile && typeof pile.exposedIndices === "function") {
      const list = call(pile, "exposedIndices", state);
      if (Array.isArray(list)) return list.length;
    }
    return 0;
  }

  function openTableBoxField() {
    const d = data();
    return d && Number.isInteger(d.openTableBox) ? d.openTableBox : -1;
  }

  // Compact QA snapshot for the v0.7.2 manual flow (docs/12 §4.1).
  GW.interaction.getManualState = function getManualState() {
    const info = derived();
    const rigState = refreshRigState(true);
    const openCrates = openCrateList();
    return {
      phase: state && state.ended ? "ended" : dragging ? "dragging" : pressInFlight ? "pressing" : pouring.length ? "pouring" : "idle",
      prompt,
      hand: handCount(),
      handCapacity: handCapacity(),
      handFree: Math.max(0, handCapacity() - handCount()),
      heldVisual: heldVisual(),
      openCrates: openCrates.slice(),
      // Compatibility alias from v0.7 (first open crate; QA may still read it).
      openCrate: openCrates.length ? openCrates[0] : -1,
      table: tableSnapshot(),
      pad: padCount(),
      padCapacity: padCapacity(),
      padSlots: padSlotsArray(),
      tray: trayCount(),
      trayCapacity: trayCapacity(),
      openTableBox: openTableBoxField(),
      exposed: exposedCount(),
      busy: !!dragging || !!pressInFlight || pouring.length > 0,
      dragging,
      sugarActive: sugarActive(),
      takeSize: takeSize(),
      tongsMerge: tongsMerge(),
      peelerMerge: peelerMerge(),
      remainingBoxes: typeof info.pileRemainingBoxes === "number" ? info.pileRemainingBoxes : 0,
      remainingChocolates: typeof info.pileRemainingChocolates === "number" ? info.pileRemainingChocolates : 0,
      visibleCrates: typeof rigState.visibleCrates === "number" ? rigState.visibleCrates : -1,
      cratesOpened: data() ? data().cratesOpened : 0,
      foil: data() ? Math.floor(data().foil || 0) : 0,
      challenge: data() ? data().challenge : 0,
      action: pressInFlight ? "press" : pouring.length ? "pour" : dragging ? dragKind : "",
      actionLeftMs: pressInFlight
        ? Math.max(0, Math.round(pressEndsAt - performance.now()))
        : pouring.length
          ? Math.max(0, Math.round(pouring[0].leftMs))
          : 0,
      golden: goldenSnapshot(),
      // v0.7.2 additions (docs/12 §4.1).
      piles: pilesSnapshot(),
      pileCounts: pileCountsArray(),
      heldChocolate: heldChocolateSnapshot(),
      drag: dragSnapshot(),
      pouring: pouringSlots(),
      blocked: !!blocked,
      blockedBy: blocked ? blockedBy : "",
      occluderType: blocked ? occluderType : "",
      lastDispatchFrame,
      lastClickLatencyMs,
      pressInFlight: !!pressInFlight,
    };
  };

  // Kept for older QA helpers: interaction state + the rig summary.
  GW.interaction.getRig = function getRig() {
    const rigState = refreshRigState(true);
    const openCrates = openCrateList();
    const phaseName = state && state.ended
      ? "ENDED"
      : dragging
        ? "DRAGGING"
        : pressInFlight
          ? "PRESSING"
          : pouring.length
            ? "POURING"
            : "MANUAL";
    return {
      phase: phaseName,
      busy: pressInFlight ? "press" : pouring.length ? "pour" : dragging ? dragKind : "",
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
      exposed: exposedCount(),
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
      hitBit: hit ? hit.bit : -1,
      hitPadSlot: hit ? hit.padSlot : -1,
      hitNodeId: hit ? hit.nodeId || "" : "",
      boardHover: lastBoardHover,
      speedMult: lastSpeedMult,
      busy: pressInFlight ? "press" : pouring.length ? "pour" : dragging ? dragKind : "",
      dragging,
      phase,
      prompt,
      hand: handCount(),
      pad: padCount(),
      tray: trayCount(),
      openCrates: openCrateList(),
      openTableBox: openTableBoxField(),
      goldenVisible: goldenVisible(),
      goldenSpawned: goldenSpawned(),
      goldenClaimed,
      linePaused: linePaused(),
      // v0.7.2 QA facts (docs/12 §4.1/§5).
      hitOrder: hitOrder.slice(),
      blocked: !!blocked,
      blockedBy: blocked ? blockedBy : "",
      occluderType: blocked ? occluderType : "",
      pouring: pouringSlots(),
      pressInFlight: !!pressInFlight,
      piles: pileCountsArray(),
      padSlots: padSlotsArray(),
      heldChocolate: heldChocolateSnapshot(),
      drag: dragSnapshot(),
      lastDispatchFrame,
      lastClickLatencyMs,
      debounceDrops,
      rigBusy: !!call(rigApi(), "isBusy"),
    };
  };
})();

