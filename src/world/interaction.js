/* OWNER: interaction-dev — v0.7.5 interaction layer (docs/17 polish contract).
 *
 * v0.7.5 keeps the v0.7.4 holds/claim/automation rules and changes ONLY the tray
 * flow (docs/17 §4):
 *   LEFT   unchanged: board/revealed-golden immediate; 700 ms POUR hold on a
 *          closed table box (pour wins over wrapped hand); otherwise 700 ms
 *          UNWRAP hold when the hand holds wrapped chocolate; without wrapped
 *          chocolate a crate-pile pry or a tray/stack eat.  No global lock.
 *   RIGHT  crate-box -> take 1 box; table-box -> core.takeTableBox + rig
 *          takeTableBoxVisual; table-stack -> pick/place; tray -> HAND CARRY
 *          (drag.js, no belt/table-plane clamp); window target (the east iron
 *          window, internal type "conveyor") -> deposit held BARE chocolates;
 *          table -> place a box or the held chocolate stack.
 *   TRAY   RMB down carries the tray in a lower-right camera-space hand pose.
 *          Release over the east window with a non-empty tray = core.exportTray
 *          once + rig.pourTrayToWindow({count, from: carriedPosition}) and the
 *          data tray position never moves.  Release over the tabletop =
 *          core.setTrayPosition (table only) and the visual lowers smoothly.
 *          Release elsewhere = smooth restore.  A quick tap keeps the old tray
 *          place/pick semantics.  No belt exists any more.
 *
 * The hold state is {active, mode:"unwrap"|"pour", slot, elapsedMs, ratio, sig,
 * targetType, completed}.  Input only reuses onPrimaryUp/onPrimaryCancel/
 * isPrimaryHeld plus a secondary-interruption channel for focus/lock loss (see
 * src/input/input.js); mouse look/lock behaviour is untouched.
 *
 * Rules live in GW.core v6 (hand/stacks/tray/pry/pour/take-table-box/export-tray),
 * automation status in GW.core.automation, golden state in data.golden,
 * detector hint in GW.world.magic, window pick targets in
 * GW.world.getHatchInteractables(), picking policy in GW.core.select when
 * present (with an identical local fallback), visuals in GW.world.rig.  This
 * module only decides what happens and keeps the invariants: same-frame
 * dispatch, 1-frame debounce, per-target settle only, no global lock,
 * raycast/hover/prompt keep running during animations.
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
  const TRAY_CAPACITY = (L.tray && typeof L.tray.capacity === "number" && L.tray.capacity) || 72;
  // Frozen v0.7.5 east-window fallbacks (docs/16 §2 + docs/17 §3): the belt is
  // gone; the pick target is the iron window.  GW.world.hatchOpening /
  // GW.world.hatch are authoritative once the scene owner lands its file.
  const WINDOW_DEFAULTS = { x: 7.49, y: 1.45, z: 0.6, width: 1.2, height: 0.95 };
  const MAX_HIT_ORDER = 5;
  const MAX_RAY_HITS = 96;
  const BOXES_PER_CRATE = (T.pile && typeof T.pile.boxesPerCrate === "number" && T.pile.boxesPerCrate) || 8;
  // The hold is a read-bar duration, not an animation: docs/16 freezes 700 ms
  // for BOTH the unwrap and the pour hold, so it is NOT scaled by Sugar Rush
  // (the animations themselves are scaled by the rig/core).
  const HOLD_MS = numOr(SIM.holdUnwrapMs, numOr(TIMINGS.holdUnwrapMs, numOr(SIM.holdPourMs, 700)));

  // English fallbacks for prompt keys; COPY v6 ships all of them, these only
  // protect the build while copy.json is mid-landing.
  const NEW_PROMPTS = {
    pryPanel: "PRY THE PANEL",
    pryMore: "PRY THE PANEL · {n} MORE",
    pryOpen: "PRY OPEN",
    takeBox: "TAKE CHOCOLATE BOX",
    takeTableBox: "TAKE THE BOX BACK",
    handFull: "HAND FULL",
    placeBox: "PLACE BOX ON THE TABLE",
    tableFull: "TABLE FULL",
    holdPour: "HOLD LEFT TO POUR",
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
    carryTray: "CARRYING THE TRAY",
    placeTray: "DROP THE TRAY BACK ON THE TABLE",
    pourTray: "DROP THE TRAY ON THE WINDOW",
    depositChocolate: "SEND TO THE WINDOW",
    windowRunning: "WINDOW RUNNING",
    trayFull: "TRAY FULL · SEND TO THE WINDOW",
    trayEmpty: "TRAY EMPTY",
    eat: "EAT (+SUGAR RUSH)",
    eatFree: "EAT (+0.5 FOIL)",
    eatBlocked: "SUGAR RUSH ACTIVE",
    claim: "CLAIM THE GOLDEN WRAPPER",
    goldenClose: "THE GOLDEN WRAPPER IS CLOSE",
    pileEmpty: "EMPTY PILE",
    crateEmpty: "EMPTY",
    // v0.7.6 (docs/19 §5.3/§5.4): carried-detector prompts + auto-tray flash.
    putDetectorDown: "PUT THE DETECTOR DOWN",
    detectorHandsFull: "HANDS FULL · PUT IT DOWN FIRST",
    autoTray: "TO THE TRAY",
  };
  const DETECTOR_FALLBACKS = {
    hint: "DETECTOR · {arrow} · {range}",
    searching: "DETECTOR · SEARCHING",
    noSignal: "DETECTOR · NO SIGNAL",
    near: "NEAR",
    far: "FAR",
    installed: "FOIL DETECTOR INSTALLED",
    carry: "DETECTOR IN HAND",
    stow: "DETECTOR BACK ON THE TABLE",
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
  // v0.7.5 hand carry release plan: {kind:"table"|"restore", x, z} while the
  // drag layer plays its continuous lower animation; null when not releasing.
  let pendingRelease = null;
  let lastReleaseZone = "";
  let pouring = []; // [{slot, leftMs}] per-target pour settle
  let prySettles = []; // [{crateIndex, leftMs}] per-crate pry settle
  // Generalised 700 ms hold (docs/16 §9.4): mode "unwrap" (wrapped hand) or
  // "pour" (closed table box).  sig is the cancellation signature: for unwrap
  // the hand shape, for pour the addressed box; slot is the pour slot.
  const hold = {
    active: false,
    mode: "",
    slot: -1,
    elapsedMs: 0,
    ratio: 0,
    sig: "",
    targetType: "",
    completed: false,
  };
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
  let lastAutoStatus = null;
  let lastDetectorHint = null;
  // v0.7.6 (docs/19 §5.3): the detector is carried in the lower-right camera
  // hand pose but never occupies hand capacity and never touches save data.
  // magic owns the model/proxy/hint; this layer owns the input state machine,
  // the prompts and the HUD routing.
  let detectorHeld = false;
  let lastAutoDeposit = null; // {ok,moved,reason} of the last auto-tray attempt (QA)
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

  function magicApi() {
    return (GW.world && GW.world.magic) || {};
  }

  function automationApi() {
    return (GW.core && GW.core.automation) || {};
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

  // ---------------------------------------------------------------------------
  // Golden / detector / automation reads (docs/16 §4/§6.3/§7)
  // ---------------------------------------------------------------------------

  // v6 golden is data.golden = {mode, state:"pending"|"hidden"|"revealed"|
  // "claimed", source,...}; only "revealed" is claimable (docs/16 §7).
  function goldenInfo() {
    const d = data();
    const golden = d && d.golden && typeof d.golden === "object" ? d.golden : null;
    const rigState = call(rigApi(), "getGoldenState") || {};
    if (golden) {
      return {
        state: typeof golden.state === "string" ? golden.state : "",
        mode: typeof golden.mode === "string" ? golden.mode : "",
        source: typeof golden.source === "string" ? golden.source : "",
        visible: golden.state === "revealed",
        revealed: golden.state === "revealed",
        claimed: golden.state === "claimed",
      };
    }
    // Tolerant fallback while the v6 core is mid-landing / for rig-only rigs.
    const revealed = rigState.revealed === true || rigState.state === "revealed";
    return {
      state: typeof rigState.state === "string" ? rigState.state : revealed ? "revealed" : "",
      mode: typeof rigState.mode === "string" ? rigState.mode : "",
      source: "",
      visible: rigState.visible === true && (revealed || rigState.visible !== false),
      revealed,
      claimed: rigState.claimed === true,
    };
  }

  function goldenRevealed() {
    if (goldenClaimed) return false;
    return goldenInfo().revealed;
  }

  function goldenVisible() {
    const info = goldenInfo();
    if (info.visible || info.revealed) return true;
    const status = call(rigApi(), "getGoldenState");
    return !!(status && status.visible);
  }

  function goldenSpawned() {
    return goldenRevealed();
  }

  function detectorOwned() {
    const info = derived();
    if (typeof info.detectorOwned === "boolean") return info.detectorOwned;
    return hasNode("t3-detector");
  }

  function playerSnapshot() {
    if (!camera) return { x: 0, y: 1.6, z: 0, yaw, pitch };
    return {
      x: camera.position.x,
      y: camera.position.y,
      z: camera.position.z,
      yaw,
      pitch,
    };
  }

  function detectorHint() {
    const magic = magicApi();
    let hint = null;
    if (typeof magic.getDetectorHint === "function") {
      hint = call(magic, "getDetectorHint", state, playerSnapshot());
    }
    // Integration fallback: the frozen rules hint lives in core.golden.hint and
    // magic only adapts it; if world.magic has not landed yet, read it directly.
    if (!hint && GW.core && GW.core.golden && typeof GW.core.golden.hint === "function") {
      hint = call(GW.core.golden, "hint", state, playerSnapshot());
    }
    lastDetectorHint = hint && typeof hint === "object" ? hint : null;
    return lastDetectorHint;
  }

  function detectorHintText(hint) {
    const copy = (COPY && COPY.detector) || {};
    const fallback = DETECTOR_FALLBACKS;
    if (!hint || hint.available === false) {
      return copy.noSignal || fallback.noSignal;
    }
    const template = copy.hint || fallback.hint;
    const arrow = typeof hint.arrow === "string" && hint.arrow ? hint.arrow : "·";
    let range = typeof hint.range === "string" && hint.range ? hint.range : "";
    if (!range && typeof hint.near === "boolean") range = hint.near ? copy.near || fallback.near : copy.far || fallback.far;
    if (!range && typeof hint.distance === "number") range = hint.distance <= 3 ? copy.near || fallback.near : copy.far || fallback.far;
    if (typeof hint.text === "string" && hint.text) return hint.text;
    return template.replace("{arrow}", arrow).replace("{range}", range || fallback.far);
  }

  // ---------------------------------------------------------------------------
  // Carried detector state machine (docs/19 §5.3)
  // ---------------------------------------------------------------------------

  // COPY.detector.carry/stow with the local fallbacks above (copy.json may be
  // mid-landing while this file is tested in isolation).
  function detectorCopy(key) {
    const copy = (COPY && COPY.detector) || {};
    const value = copy[key];
    if (typeof value === "string" && value) return value;
    return DETECTOR_FALLBACKS[key] || "";
  }

  // world-scene's QA facts (carried/mode/handPose/needle...); {} until it lands.
  function magicDetectorState() {
    const magic = magicApi();
    if (typeof magic.getDetectorState === "function") {
      const value = call(magic, "getDetectorState");
      if (value && typeof value === "object") return value;
    }
    return {};
  }

  // magic is authoritative once it lands (boot/magic can stow the detector
  // without going through this layer); until then the local flag is the truth.
  function syncDetectorCarried() {
    const magic = magicApi();
    if (typeof magic.isDetectorCarried === "function") {
      const carried = call(magic, "isDetectorCarried");
      if (typeof carried === "boolean") detectorHeld = carried;
    }
    return detectorHeld;
  }

  function detectorCarriedNow() {
    const magic = magicApi();
    if (typeof magic.isDetectorCarried === "function") {
      const carried = call(magic, "isDetectorCarried");
      if (typeof carried === "boolean") return carried;
    }
    return detectorHeld;
  }

  // docs/19 §5.3: RMB on the owned detector picks it up when the hands are
  // empty.  The detector is NOT a hand item: core data/derived are untouched.
  function startDetectorCarry() {
    if (!state || state.ended) return false;
    if (detectorHeld) return false;
    if (handCount() > 0) {
      toast(P("detectorHandsFull"));
      return false;
    }
    const magic = magicApi();
    if (typeof magic.setDetectorCarry !== "function") {
      // world-scene has not landed yet: never fake a carried detector.
      noteApiGap("magic.setDetectorCarry");
      return false;
    }
    const result = call(magic, "setDetectorCarry", state, true);
    if (!(result === true || (result && result.ok === true))) return false;
    detectorHeld = true;
    forcedRay = true;
    prompt = "";
    clearHover();
    flash(detectorCopy("carry"));
    return true;
  }

  // Put the detector back on its table pose.  RMB anywhere consumes the click
  // and flashes COPY.detector.stow; pause/reset/end-of-run pass quiet:true.
  function stowDetector(options) {
    const quiet = !!(options && options.quiet);
    const wasCarried = detectorCarriedNow();
    const magic = magicApi();
    if (typeof magic.setDetectorCarry === "function") {
      call(magic, "setDetectorCarry", state, false);
    }
    detectorHeld = false;
    forcedRay = true;
    prompt = "";
    if (wasCarried && !quiet) flash(detectorCopy("stow"));
    return wasCarried;
  }

  function automationStatus() {
    const automation = automationApi();
    if (typeof automation.status !== "function") {
      lastAutoStatus = null;
      return null;
    }
    const status = call(automation, "status", state);
    lastAutoStatus = status && typeof status === "object" ? status : null;
    return lastAutoStatus;
  }

  function automationPaused() {
    const status = automationStatus();
    return !!(status && status.paused === true);
  }

  // ---------------------------------------------------------------------------
  // Layout helpers (table plane, east iron window, tray validity)
  // ---------------------------------------------------------------------------

  function tableRect() {
    const world = GW.world || {};
    if (world.tableRect) return world.tableRect;
    const table = L.table || { length: 7.4, width: 1.6, center: { x: 0.4, z: 0.6 } };
    const center = table.center || { x: 0.4, z: 0.6 };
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

  // East iron-window opening (docs/17 §3): the belt is GONE; the internal target
  // type stays "conveyor" for tolerance but the pick target is the window.
  // GW.world.hatchOpening / GW.world.hatch (frozen metadata) are authoritative.
  function windowInfo() {
    const world = GW.world || {};
    const hatch = world.hatch && typeof world.hatch === "object" ? world.hatch : {};
    const opening =
      (world.hatchOpening && typeof world.hatchOpening === "object" ? world.hatchOpening : null) ||
      (hatch.opening && typeof hatch.opening === "object" ? hatch.opening : null);
    const tuningHatch = (L.conveyor && L.conveyor.hatch) || {};
    const centerX = numOr(hatch.x, numOr(tuningHatch.x, WINDOW_DEFAULTS.x));
    const centerY = numOr(hatch.y, numOr(tuningHatch.y, WINDOW_DEFAULTS.y));
    const centerZ = numOr(hatch.z, numOr(tuningHatch.z, WINDOW_DEFAULTS.z));
    const width = numOr(hatch.width, numOr(tuningHatch.width, WINDOW_DEFAULTS.width));
    const height = numOr(hatch.height, numOr(tuningHatch.height, WINDOW_DEFAULTS.height));
    const planeX = numOr(
      opening && opening.wallX,
      numOr(opening && opening.minX, numOr(opening && opening.maxX, numOr(hatch.wallX, numOr(hatch.x, centerX))))
    );
    const minX = numOr(opening && opening.minX, planeX);
    const maxX = numOr(opening && opening.maxX, planeX);
    const minZ = numOr(opening && opening.minZ, centerZ - width / 2);
    const maxZ = numOr(opening && opening.maxZ, centerZ + width / 2);
    const minY = numOr(opening && opening.minY, centerY - height / 2);
    const maxY = numOr(opening && opening.maxY, centerY + height / 2);
    const pour = {
      x: numOr(world.hatchPour && world.hatchPour.x, centerX - 0.28),
      y: numOr(world.hatchPour && world.hatchPour.y, centerY - 0.1),
      z: numOr(world.hatchPour && world.hatchPour.z, centerZ),
    };
    return {
      id: "east-window",
      kind: "window",
      beltRemoved: true,
      planeX,
      minX,
      maxX,
      minZ,
      maxZ,
      minY,
      maxY,
      width,
      height,
      center: { x: centerX, y: centerY, z: centerZ },
      pour,
      zone: { minX, maxX, minZ, maxZ, minY, maxY, planeX },
    };
  }

  // Window pour point (docs/17 §3): the window mouth, never a belt.  The rig is
  // authoritative once it lands; hatch metadata is the shared fallback.  The
  // legacy core.conveyorPour() value is only a tolerant last resort (the v0.7.4
  // belt pour point is not a valid window target any more).
  function windowPourPoint() {
    const window = windowInfo();
    const rig = rigApi();
    if (typeof rig.getConveyorPourPosition === "function") {
      const pos = call(rig, "getConveyorPourPosition");
      if (pos && typeof pos.x === "number" && typeof pos.z === "number") {
        return { x: pos.x, y: numOr(pos.y, window.pour.y), z: pos.z };
      }
    }
    if (window.pour && typeof window.pour.x === "number" && typeof window.pour.z === "number") {
      return { x: window.pour.x, y: numOr(window.pour.y, window.center.y - 0.1), z: window.pour.z };
    }
    const core = GW.core || {};
    if (typeof core.conveyorPour === "function") {
      const pos = call(core, "conveyorPour");
      if (pos && typeof pos.x === "number" && typeof pos.z === "number") {
        return { x: pos.x, y: numOr(pos.y, window.pour.y), z: pos.z };
      }
    }
    return window.pour;
  }

  // Crosshair window aim (docs/17 §4): drag.js owns the camera-ray math while it
  // is loaded; this local fallback keeps the prompt/QA facts alive if the drag
  // layer is absent.
  function windowAimInfo() {
    const drag = dragApi();
    if (typeof drag.getWindowAim === "function") {
      const aim = call(drag, "getWindowAim");
      if (aim && typeof aim === "object") return aim;
    }
    const window = windowInfo();
    return {
      on: false,
      zone: "window",
      point: null,
      aimPoint: null,
      distance: -1,
      opening: window,
      beltRemoved: true,
    };
  }

  function currentDragState() {
    const drag = dragApi();
    if (typeof drag.getState === "function") {
      const info = call(drag, "getState");
      if (info && typeof info === "object") return info;
    }
    return null;
  }

  function draggedPosition() {
    const drag = dragApi();
    if (typeof drag.getCarriedPosition === "function") {
      const pos = call(drag, "getCarriedPosition");
      if (pos && typeof pos.x === "number") return { x: pos.x, y: numOr(pos.y, tableTopY()), z: pos.z };
    }
    if (!camera) return null;
    return { x: camera.position.x, y: camera.position.y, z: camera.position.z };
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
  // Crosshair raycast + occlusion picking (docs/14 §6 / docs/17 §3)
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
    // docs/16 §9.3/§9.4: the fixed detector lives in GW.world.magic and exposes
    // one invisible/transparent target proxy (userData.type="detector").
    const magic = magicApi();
    if (typeof magic.getInteractables === "function") {
      const magicList = call(magic, "getInteractables");
      if (Array.isArray(magicList)) for (const item of magicList) if (item) list.push(item);
    }
    // docs/17 §3 seam (window-dev): the east iron window itself is the pick
    // target now that the belt proxy is deleted; scene exposes the frame /
    // housing / padded opening proxy through GW.world.getHatchInteractables()
    // (userData.type="conveyor", kind="window", id="east-window").  These are
    // NOT duplicated by the rig.
    const world = GW.world || {};
    if (typeof world.getHatchInteractables === "function") {
      const hatchList = call(world, "getHatchInteractables");
      if (Array.isArray(hatchList)) for (const item of hatchList) if (item) list.push(item);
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
    } else if (type === "detector") {
      // magic owns the fixed brass detector; interaction only exposes it as a
      // crosshair target whose prompt is magic.getDetectorHint (docs/16 §7).
      value.detector = true;
    } else if (type === "conveyor") {
      // docs/17 §3: the internal tolerant target type stays "conveyor", but it
      // is now the east iron window (userData.kind="window", id="east-window").
      value.kind = typeof userData.kind === "string" ? userData.kind : "";
      value.id = userData.id || value.id || "";
      value.window = value.kind === "window" || value.id === "east-window";
    } else if (type === "golden") {
      value.goldenRevealed = goldenRevealed();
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
        return false; // v0.7.4 stacks are addressed by stackId, not per-bit
      },
      pryProgress,
      pryNeeded: pryNeeded(),
      crowbar: hasNode("t1-crowbar"),
      canPry: true,
      // docs/16 §7: only a revealed golden is claimable; hidden/pending markers
      // are not crosshair targets.  select v6 reads goldenRevealed/goldenState.
      goldenVisible: goldenRevealed(),
      goldenSpawned: goldenRevealed(),
      goldenRevealed: goldenRevealed(),
      goldenState: goldenInfo().state,
      goldenClaimed,
      automationPaused: automationPaused(),
      automation: automationStatus(),
      detectorOwned: detectorOwned(),
      detector: detectorHint(),
      window: windowAimInfo(),
      sugarActive: sugarActive(),
      challenge: d.challenge,
      nodes: Array.isArray(d.nodes) ? d.nodes : [],
      hasNode,
      has: hasNode,
      mode: "look",
      // v0.7.6 (docs/19 §5.1): the open crate now has a REAL front opening and
      // solid back/side walls, so the v0.7.4 through-shell lookahead must be
      // disabled in production.  core/select.js reads this flag (absent/true
      // keeps its v0.7.4 unit-test behaviour) — a player must never take a box
      // through a solid side/back wall.
      shellLookahead: false,
      crateIndexFromInstance: function (id) {
        const rig = rigApi();
        return typeof rig.crateIndexFromInstance === "function" ? call(rig, "crateIndexFromInstance", id) : id;
      },
      boxFromOpenInstance: function (id) {
        return openBoxMapping(id, {});
      },
      // docs/19 §5.1 (2x2x2 = 8 physical slots): pile[crate] is a COUNT, not a
      // high-water slot index.  Expose the rig's per-slot presence so
      // core/select.js can classify crate-box proxies truthfully.  undefined
      // (rig not landed) lets select.js keep its old count-based fallback.
      isCrateBoxPresent: function (crateIndex, boxIndex) {
        const rig = rigApi();
        if (!rig || typeof rig.isCrateBoxPresent !== "function") return undefined;
        return call(rig, "isCrateBoxPresent", crateIndex, boxIndex);
      },
      stackFromInstance: function (id) {
        const rig = rigApi();
        if (typeof rig.stackFromInstance === "function") return call(rig, "stackFromInstance", id);
        return null;
      },
    };
  }

  // Local fallback of docs/16 §7: first target wins, first blocker stops, shell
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
      // docs/19 §5.1: pile[crate] is a COUNT, not a high-water slot index (the
      // open crate has 8 real slots).  Prefer the rig's authoritative per-slot
      // presence; fall back to "count > 0" only while the rig has not landed.
      const rig = rigApi();
      const rigPresent =
        rig && typeof rig.isCrateBoxPresent === "function"
          ? call(rig, "isCrateBoxPresent", item.crateIndex, item.boxIndex)
          : null;
      const valid =
        item.crateIndex >= 0 &&
        item.boxIndex >= 0 &&
        isCrateOpen(item.crateIndex) &&
        (rigPresent === true || (rigPresent === null && crateBoxCount(item.crateIndex) > 0));
      return valid ? "target" : "blocker";
    }
    if (type === "table-box") {
      if (!Number.isInteger(item.slot) || item.slot < 0) return "blocker";
      if (isSlotPouring(item.slot)) return "ignore"; // pouring boxes are inert
      const box = tableBoxAt(item.slot);
      return box && box.open !== true ? "target" : "blocker";
    }
    if (type === "table-stack") {
      if (!Number.isInteger(item.stackId) || item.stackId < 0) return "ignore";
      const st = stackById(item.stackId);
      if (st && Number.isInteger(st.slot) && isSlotPouring(st.slot)) return "ignore";
      return stackCount(item.stackId) > 0 ? "target" : "ignore";
    }
    if (type === "tray") return "target";
    if (type === "conveyor") return "target";
    // docs/16 §7: hidden/pending golden markers are not crosshair targets.
    if (type === "golden") return goldenRevealed() ? "target" : "ignore";
    if (type === "detector") return detectorOwned() ? "target" : "ignore";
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
        // v0.7.6 (docs/19 §5.1): the open crate now has a REAL front opening and
        // solid shell/panels, so the lookahead is only a tolerant fallback — it
        // must honour the production ctx.shellLookahead:false switch AND never
        // pick a box that is actually BEHIND the occluding shell hit.
        const lookaheadAllowed = !(ctx && ctx.shellLookahead === false);
        if (
          lookaheadAllowed &&
          item.type === "occluder" &&
          item.occluderType === "shell" &&
          item.couldLookahead
        ) {
          for (let next = index + 1; next < hits.length; next += 1) {
            const candidate = hits[next];
            if (candidate.type !== "crate-box") continue;
            if (candidate.crateIndex !== item.crateIndex) continue;
            const behindShell =
              typeof candidate.distance === "number" &&
              typeof item.distance === "number" &&
              candidate.distance > item.distance + 1e-6;
            if (behindShell) continue;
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
    const magic = magicApi();
    if (typeof magic.setActionTimeScale === "function") call(magic, "setActionTimeScale", mult);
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

  // Pour completion (docs/16 §3/§9.4): the 700 ms hold already validated the
  // addressed closed table box; core.pourBox is the atomic commit.  The rig
  // plays the 1.4 s pour, and this layer only locks that table slot for the
  // settle window (never the whole game).
  function pourTableBox(slot) {
    if (!state) return false;
    if (!Number.isInteger(slot) || slot < 0 || slot >= TABLE_SLOTS) return false;
    if (isSlotPouring(slot)) return false;
    const box = tableBoxAt(slot);
    if (!box || box.open === true) return false;
    const result = coreCall("pourBox", state, slot);
    if (!okResult(result)) {
      const reason = reasonOf(result);
      if (reason === "trayOverlap" || reason === "occupied" || reason === "slot") toast(P("tableFull"));
      return false;
    }
    noteAction();
    rigCall(["pourBox", "pourBoxVisual", "pourTableBox"], [slot]);
    beginPourSettle(slot);
    forcedRay = true;
    return true;
  }

  // Right click closed table box -> back into the hand (docs/16 §3/§9.4); the
  // hand-full rejection keeps the box on the table.
  function startTakeTableBox(slot) {
    if (!state) return false;
    if (!Number.isInteger(slot) || slot < 0 || slot >= TABLE_SLOTS) return false;
    if (handCount() >= handCapacity()) {
      toast(P("handFull"));
      return false;
    }
    const result = coreCall("takeTableBox", state, slot);
    if (!okResult(result)) {
      const reason = reasonOf(result);
      if (reason === "handFull") toast(P("handFull"));
      else if (reason === "empty" || reason === "slot" || reason === "noBox") toast(P("crateEmpty"));
      return false;
    }
    noteAction();
    forcedRay = true;
    const handled = rigCall(["takeTableBoxVisual"], [slot]);
    if (handled !== true) call(rigApi(), "syncTable", state);
    flash(P("takeTableBox"), 1000);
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

  // v0.7.4 eating (docs/16 §4): without t2-free-taste Sugar Rush blocks eating;
  // with it the eat is always allowed (+0.5 FOIL and a refreshed 120 s rush).
  function startEat(kind, stackId) {
    if (!state) return false;
    const freeTaste = hasNode("t2-free-taste");
    if (sugarActive() && !freeTaste) {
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

  // v0.7.7 (docs/20 §3/§4): the revealed golden is now presented in camera space
  // in FRONT of the player and boot auto-claims it after the goldenViewMs view.
  // This is the SAME settlement as the crosshair click claim: economy.claimGolden
  // + goldenBurst + the local goldenClaimed latch + a forced ray refresh.  It is
  // idempotent (already claimed / game over -> false) so boot's timer and an
  // early left-click can never claim twice.
  function claimGoldenNow() {
    if (!state || goldenClaimed) return false;
    if (state.ended) return false;
    if (!goldenSpawned()) return false;
    const core = GW.core;
    if (!core || typeof core.claimGolden !== "function") {
      noteApiGap("core.claimGolden");
      return false;
    }
    const result = call(core, "claimGolden", state);
    if (!result || result.ok !== true) return false;
    goldenClaimed = true;
    rigCall(["goldenBurst"]);
    forcedRay = true;
    return true;
  }

  // Kept as the internal click-claim name; onPrimary's golden branch uses it.
  function claimGolden() {
    return claimGoldenNow();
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
    // docs/19 §5.2/§5.3: a BARE stack picked into the hand flies on into an
    // unlocked tray with room.  The wrapped pick stays manual (toggle + hold).
    if (pickedWrapped !== true) autoDepositHeldBare();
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
    rigCall(["placeChocolatesVisual", "placeChocolateVisual"], [{ target, count }]);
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

  // docs/19 §5.2/§5.3 auto-tray QoL: any time the hand holds BARE chocolate and
  // the tray is unlocked with room, the core primitive moves it over.  This
  // layer only routes the visual ("placeChocolatesVisual" target tray) and the
  // single COPY.prompt.autoTray flash.  Failure is SILENT on purpose (the
  // manual RMB paths already explain tray locked/full), and it never adds FOIL.
  function autoDepositHeldBare() {
    if (!state || state.ended) return false;
    const core = GW.core || {};
    if (typeof core.autoDepositHeldBare !== "function") {
      // core-rules has not landed yet: quiet no-op (never fake the hand move).
      noteApiGap("core.autoDepositHeldBare");
      lastAutoDeposit = { ok: false, moved: 0, reason: "unavailable" };
      return false;
    }
    const result = call(core, "autoDepositHeldBare", state);
    const ok = okResult(result);
    const moved = ok ? Math.max(0, Math.floor(numOr(result && result.moved, numOr(result && result.count, 0)))) : 0;
    lastAutoDeposit = { ok: ok && moved > 0, moved, reason: reasonOf(result) };
    if (!ok || moved <= 0) return false;
    noteAction();
    forcedRay = true;
    rigCall(["placeChocolatesVisual", "placeChocolateVisual"], [
      { target: { kind: "tray" }, count: moved, wrapped: false, auto: true },
    ]);
    flash(P("autoTray"));
    return true;
  }

  // Tray table release (docs/17 §4): core.setTrayPosition only accepts a TABLE
  // position in v6.  The data commit is immediate; the visual is settled back by
  // drag.beginReturnTo + interaction.update (continuous lower animation), never
  // a telekinetic table-plane drag.
  function commitTrayPosition(x, z) {
    if (!state) return { ok: false, reason: "noState" };
    const result = coreCall("setTrayPosition", state, x, z);
    if (!okResult(result)) return result || { ok: false, reason: "unavailable" };
    noteAction();
    forcedRay = true;
    return result;
  }

  // Window tray pour (docs/17 §4): the data tray position never moves; the rig
  // starts from the carried hand transform (`from`), arcs to the window mouth,
  // tips and returns to the data table position.  core.exportTray settles every
  // bare chocolate ONCE (+1 FOIL each, chocolatesExported += n).
  function pourTrayAtWindow(from) {
    if (!state) return false;
    const count = trayCount();
    const result = coreCall("exportTray", state);
    if (!okResult(result)) {
      noteApiGap("core.exportTray");
      return false;
    }
    const credited = Math.max(0, Math.floor(numOr(result && result.count, count)));
    noteAction();
    forcedRay = true;
    const dataTray = trayInfo();
    const source = {
      x: numOr(from && from.x, numOr(dataTray && dataTray.x, numOr(L.tray && L.tray.x, 3.35))),
      y: numOr(from && from.y, tableTopY()),
      z: numOr(from && from.z, numOr(dataTray && dataTray.z, numOr(L.tray && L.tray.z, 0.45))),
    };
    const handled = rigCall(["pourTrayToWindow"], [{ count: credited, from: source, onDone: null }]);
    if (handled !== true) {
      // Rig not landed yet: never leave the visual in the hand; settle it back
      // to the authoritative data table position.
      rigCall(["setTrayPositionVisual", "setTrayPosition"], [
        numOr(dataTray && dataTray.x, numOr(L.tray && L.tray.x, 3.35)),
        numOr(dataTray && dataTray.z, numOr(L.tray && L.tray.z, 0.45)),
      ]);
    }
    call(rigApi(), "syncTray", state);
    return true;
  }

  // RMB down on the tray (docs/17 §4): start the hand carry.  No belt, no
  // table-plane clamp; drag.js lifts the tray into the lower-right camera pose.
  function startTrayDrag() {
    if (!state) return false;
    if (!trayUnlocked()) return false;
    if (trayPouring()) return false;
    const tray = call(rigApi(), "getTrayObject");
    if (!tray) return false;
    const drag = dragApi();
    if (!drag || typeof drag.begin !== "function") return false;
    if (!drag.begin(tray, "tray", { mode: "hand" })) return false;
    dragging = true;
    dragKind = "tray";
    pendingRelease = null;
    hold.completed = false;
    phase = "dragging";
    prompt = "";
    clearHover();
    forcedRay = true;
    return true;
  }

  // ---------------------------------------------------------------------------
  // Generalised 700 ms hold (docs/16 §3/§9.4): unwrap | pour
  // ---------------------------------------------------------------------------

  function ring(ratio) {
    if (GW.hud && typeof GW.hud.setUnwrapProgress === "function") GW.hud.setUnwrapProgress(ratio);
  }

  function canHoldUnwrap() {
    return handWrappedCount() > 0 && handChocolateState() === true;
  }

  // Pour identity signature: the table slot + its auto/golden flags.  If the box
  // disappears / becomes open / the automation replaces it, the hold cancels.
  function pourSig(slot) {
    const box = tableBoxAt(slot);
    if (!box) return "none";
    return (
      "pour:" +
      slot +
      ":" +
      (box.open === true ? "open" : "closed") +
      ":" +
      (box.auto === true ? "auto" : "manual") +
      ":" +
      (box.golden === true ? "golden" : "plain")
    );
  }

  function startHold(mode, targetType, slot) {
    if (!state || hold.active) return false;
    if (mode === "pour") {
      if (!Number.isInteger(slot) || slot < 0 || slot >= TABLE_SLOTS) return false;
      const box = tableBoxAt(slot);
      if (!box || box.open === true) return false;
      if (isSlotPouring(slot)) return false;
      hold.sig = pourSig(slot);
    } else {
      if (!canHoldUnwrap()) return false;
      hold.sig = "unwrap:" + handSignature();
    }
    hold.active = true;
    hold.mode = mode;
    hold.slot = mode === "pour" ? slot : -1;
    hold.elapsedMs = 0;
    hold.ratio = 0;
    hold.completed = false;
    hold.targetType = targetType || "";
    ring(0);
    forcedRay = true;
    return true;
  }

  function startUnwrapHold(fresh) {
    if (hold.active) return false;
    if (!canHoldUnwrap()) return false;
    return startHold("unwrap", fresh && fresh.type ? fresh.type : "", -1);
  }

  function startPourHold(fresh) {
    if (hold.active) return false;
    if (!fresh || fresh.type !== "table-box" || !Number.isInteger(fresh.slot) || fresh.slot < 0) return false;
    const ok = startHold("pour", "table-box", fresh.slot);
    if (ok) prompt = P("holdPour");
    return ok;
  }

  function resetHold() {
    hold.active = false;
    hold.mode = "";
    hold.slot = -1;
    hold.elapsedMs = 0;
    hold.ratio = 0;
    hold.sig = "";
    hold.completed = false;
    ring(0);
  }

  function cancelHold() {
    resetHold();
    if (prompt === P("holdUnwrap") || prompt === P("holdPour")) prompt = "";
    forcedRay = true;
  }

  // Kept as the v0.7.3 name: boot/QA cancel the ring through this alias.
  const cancelUnwrapHold = cancelHold;

  // core.unwrapHeld owns the whole v6 outcome: per-piece FOIL (1 or 2 with
  // t2-double), manualUnwrapped/chocolatesUnwrapped counters, golden reveal,
  // and the bare-hand/tray placement.  This layer only forwards the visual.
  function completeUnwrapHold() {
    if (!state) return false;
    const wrapped = handWrappedCount();
    if (wrapped <= 0) {
      cancelHold();
      return false;
    }
    const trayUnlockedNow = trayUnlocked();
    const result = coreCall("unwrapHeld", state);
    if (!okResult(result)) {
      if (reasonOf(result) === "trayFull") toast(P("trayFull"));
      cancelHold();
      return false;
    }
    noteAction();
    forcedRay = true;
    hold.active = false;
    hold.elapsedMs = HOLD_MS;
    hold.ratio = 1;
    hold.completed = true;
    ring(0);
    const count = Math.max(1, Math.floor(numOr(result && result.count, wrapped)));
    const target = typeof result.target === "string" ? result.target : "hand";
    rigCall(["unwrapHeldVisual", "unwrapBatchVisual"], [
      {
        count,
        wrapped: true,
        trayUnlocked: trayUnlockedNow,
        trayCount: Math.floor(numOr(result && result.trayCount, trayCount())),
        trayCapacity: trayCapacity(),
        target,
        golden: !!(result && result.golden),
      },
    ]);
    // docs/19 §5.2/§5.3: bare chocolate that stayed in hand auto-flies into a
    // free tray; locked/full/golden stay quiet and keep the manual RMB flow.
    autoDepositHeldBare();
    return true;
  }

  // The 700 ms pour hold already validated the box; pourTableBox commits it.
  function completePourHold() {
    if (!state) return false;
    const slot = hold.slot;
    const box = tableBoxAt(slot);
    if (!box || box.open === true) {
      cancelHold();
      return false;
    }
    const poured = pourTableBox(slot);
    hold.active = false;
    hold.elapsedMs = HOLD_MS;
    hold.ratio = 1;
    hold.completed = poured;
    ring(0);
    if (!poured) {
      hold.mode = "";
      hold.slot = -1;
      hold.sig = "";
    }
    forcedRay = true;
    return poured;
  }

  function completeHold() {
    if (!hold.mode) return false;
    if (hold.mode === "pour") return completePourHold();
    return completeUnwrapHold();
  }

  function updateHold(dtMs) {
    if (!hold.active) return;
    if (state && state.ended) {
      cancelHold();
      return;
    }
    if (!GW.input || typeof GW.input.canControl !== "function" || !GW.input.canControl()) {
      cancelHold();
      return;
    }
    // Physical-release fallback: if the input layer exposes button state and the
    // button is already up (some synthetic harnesses never deliver mouseup),
    // cancel instead of completing.
    if (typeof GW.input.isPrimaryHeld === "function") {
      const held = GW.input.isPrimaryHeld();
      if (held === false) {
        cancelHold();
        return;
      }
    }
    if (hold.mode === "pour") {
      if (pourSig(hold.slot) !== hold.sig || isSlotPouring(hold.slot)) {
        cancelHold();
        return;
      }
    } else if (hold.mode === "unwrap") {
      if ("unwrap:" + handSignature() !== hold.sig || !canHoldUnwrap()) {
        cancelHold();
        return;
      }
    } else {
      cancelHold();
      return;
    }
    hold.elapsedMs += Math.max(0, Math.min(dtMs, 100));
    hold.ratio = Math.max(0, Math.min(1, hold.elapsedMs / HOLD_MS));
    ring(hold.ratio);
    if (hold.ratio >= 1) completeHold();
  }

  // ---------------------------------------------------------------------------
  // Tray hand-carry release resolution (docs/17 §4)
  // ---------------------------------------------------------------------------

  function trayPouring() {
    const rig = rigApi();
    if (typeof rig.isTrayPouring === "function") {
      const value = call(rig, "isTrayPouring");
      if (typeof value === "boolean") return value;
    }
    if (typeof rig.getTrayPourState === "function") {
      const pour = call(rig, "getTrayPourState");
      if (pour && pour.active === true) return true;
      if (pour && typeof pour.phase === "string" && pour.phase && pour.phase !== "idle") return true;
    }
    return false;
  }

  function detachDragState() {
    dragging = false;
    dragKind = "";
    pendingRelease = null;
    if (phase === "dragging" || phase === "releasing") phase = "idle";
    forcedRay = true;
  }

  // Hand the visual back to drag.js for its continuous lower animation.  The
  // object stays "dragging" until interaction.update sees isReturning() clear;
  // then completePendingRelease() ends it.  Data is already committed for a
  // table release; a restore leaves the data position untouched.
  function beginDragRelease(kind, x, z) {
    const drag = dragApi();
    const dest = kind === "table" ? { x: numOr(x, 0), y: tableTopY(), z: numOr(z, 0) } : null;
    pendingRelease = { kind, x: dest ? dest.x : null, z: dest ? dest.z : null };
    phase = "releasing";
    forcedRay = true;
    if (!drag || typeof drag.beginReturnTo !== "function") {
      // Legacy/absent drag layer: release immediately and sync the rig visual.
      call(drag, "end");
      detachDragState();
      if (dest) rigCall(["setTrayPositionVisual"], [dest.x, dest.z]);
      return;
    }
    call(drag, "beginReturnTo", dest);
  }

  function completePendingRelease() {
    if (!pendingRelease) return;
    const plan = pendingRelease;
    const drag = dragApi();
    call(drag, "end");
    detachDragState();
    if (plan.kind === "table") {
      // The core data commit already happened; only the rig visual/mirror syncs.
      rigCall(["setTrayPositionVisual"], [plan.x, plan.z]);
    }
    forcedRay = true;
  }

  // Focus/lock loss sets this through input.js so a carried tray is RESTORED
  // (never released/poured) when the player alt-tabs or Escs mid-carry.
  function inputInterrupted() {
    const input = GW.input;
    if (!input || typeof input.consumeSecondaryInterrupt !== "function") return false;
    return call(input, "consumeSecondaryInterrupt") === true;
  }

  function finishDrag(cancelled) {
    if (!dragging) return;
    const drag = dragApi();
    if (cancelled) {
      // Pause / focus loss / end of run during the lower animation: settle the
      // committed data position immediately (if any) and drop the drag.
      const plan = pendingRelease;
      pendingRelease = null;
      if (drag && typeof drag.cancel === "function") call(drag, "cancel");
      detachDragState();
      if (plan && plan.kind === "table" && plan.x !== null && plan.z !== null) {
        rigCall(["setTrayPositionVisual"], [plan.x, plan.z]);
      }
      return;
    }
    if (pendingRelease) return;
    if (!drag || typeof drag.end !== "function") {
      detachDragState();
      return;
    }
    // Quick tap (released before drag.js CARRY_TAP_MS): keep the old tray
    // place/pick semantics — it must not feel like a dead click.
    const tap = typeof drag.isTap === "function" ? !!call(drag, "isTap") : !call(drag, "isMoved");
    if (tap) {
      if (handChocolateCount() > 0) placeHeldChocolates({ kind: "tray" });
      else if (handBoxCount() === 0) pickFromTray();
      lastReleaseZone = "tap";
      beginDragRelease("restore");
      return;
    }
    const drop = call(drag, "getDropZone") || null;
    const zone = drop && typeof drop.zone === "string" ? drop.zone : "none";
    lastReleaseZone = zone;
    if (zone === "window") {
      const count = trayCount();
      if (count <= 0) {
        // Empty tray: restore, settle nothing (docs/17 §4).
        toast(P("trayEmpty"), 1200);
        beginDragRelease("restore");
        return;
      }
      const from = draggedPosition();
      call(drag, "end");
      detachDragState();
      const poured = pourTrayAtWindow(from);
      if (!poured) {
        const tray = trayInfo();
        rigCall(["setTrayPositionVisual"], [
          numOr(tray && tray.x, numOr(L.tray && L.tray.x, 3.35)),
          numOr(tray && tray.z, numOr(L.tray && L.tray.z, 0.45)),
        ]);
      }
      return;
    }
    if (zone === "table") {
      const x = numOr(drop && drop.x, NaN);
      const z = numOr(drop && drop.z, NaN);
      const result = commitTrayPosition(x, z);
      if (!okResult(result)) {
        beginDragRelease("restore");
        return;
      }
      beginDragRelease("table", numOr(result.x, x), numOr(result.z, z));
      return;
    }
    // Aimed at nothing: continuous restore to the table pose, data untouched.
    beginDragRelease("restore");
  }

  // ---------------------------------------------------------------------------
  // Prompt table (COPY v6, docs/16 §9.4)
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

  function eatPrompt() {
    if (hasNode("t2-free-taste")) return P("eatFree");
    if (sugarActive()) return P("eatBlocked");
    return P("eat");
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
      if (!wrapped) return eatPrompt();
      if (free <= 0) return P("handFull");
      return Pn("pickChocolateStack", Math.min(free, count));
    }
    if (heldState !== wrapped) return P("stateMismatch");
    return P("placeChocolate");
  }

  function trayPrompt() {
    if (!trayUnlocked()) return P("trayLocked");
    if (trayPouring()) return P("windowRunning");
    const heldState = handChocolateState();
    if (heldState === true) return P("trayOnlyBare");
    if (heldState === false) {
      if (trayCount() + handChocolateCount() > trayCapacity()) return P("trayFull");
      return P("placeChocolate");
    }
    if (trayCount() > 0) return eatPrompt();
    return "";
  }

  // East iron window (internal tolerant type "conveyor", docs/17 §3): only bare
  // chocolates can be sent; the window itself is the pick target, no belt.
  function conveyorPrompt() {
    if (trayPouring()) return P("windowRunning");
    const heldState = handChocolateState();
    if (heldState === false) return P("depositChocolate");
    if (heldState === true) return P("unwrapFirst");
    if (trayUnlocked() && trayCount() > 0) return P("pourTray");
    return "";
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

  // docs/19 §5.3: while the detector is carried the LMB targets keep their
  // original prompt; RMB-only targets read PUT THE DETECTOR DOWN; empty air has
  // no prompt (the #hud-detector line shows the arrow/range instead).
  function detectorHeldPrompt() {
    if (!hit) {
      // docs/19 §5.3: with an empty hand the tabletop classifies as a blocker,
      // but RMB there still stows the carried detector, so say so explicitly.
      if (blocked && blockedBy === "table") return P("putDetectorDown");
      return "";
    }
    const type = hit.type;
    if (type === "tech-board") return boardPromptFor(hit.nodeId);
    if (type === "golden") {
      if (goldenClaimed || state.ended) return "";
      return goldenRevealed() ? P("claim") : "";
    }
    if (type === "table-box") {
      if (!Number.isInteger(hit.slot) || hit.slot < 0) return "";
      if (isSlotPouring(hit.slot)) return P("boxPouring");
      const box = tableBoxAt(hit.slot);
      return box && box.open !== true ? P("holdPour") : "";
    }
    if (type === "table-stack") return stackPrompt(hit);
    if (type === "tray") return trayPrompt();
    if (type === "crate-pile") return cratePrompt(hit);
    if (type === "crate-box" || type === "table" || type === "conveyor" || type === "detector") {
      return P("putDetectorDown");
    }
    return "";
  }

  function computePrompt() {
    if (!state) return "";
    if (hold.active) return hold.mode === "pour" ? P("holdPour") : P("holdUnwrap");
    if (detectorHeld) return detectorHeldPrompt();
    if (trayPouring()) {
      const type = hit ? hit.type : "";
      if (!hit || type === "tray" || type === "conveyor") return P("windowRunning");
    }
    if (!hit) {
      if (blocked) {
        if (blockedBy === "occluder" && occluderType === "empty-box") return P("pileEmpty");
        return "";
      }
      if (pouringAtAim()) return P("boxPouring");
      // docs/16 §9.4: holding LMB is the wrapped-hand action even on empty air.
      return handWrappedCount() > 0 ? P("holdUnwrap") : "";
    }
    const type = hit.type;
    if (type === "tech-board") return boardPromptFor(hit.nodeId);
    if (type === "detector") {
      const hint = detectorHint();
      if (!hint && !detectorOwned()) return "";
      const copy = (COPY && COPY.detector) || {};
      if (!hint) return copy.searching || DETECTOR_FALLBACKS.searching;
      return detectorHintText(hint);
    }
    if (type === "golden") {
      if (goldenClaimed || state.ended) return "";
      return goldenRevealed() ? P("claim") : "";
    }
    if (type === "table-box") {
      if (!Number.isInteger(hit.slot) || hit.slot < 0) return "";
      if (isSlotPouring(hit.slot)) return P("boxPouring");
      const box = tableBoxAt(hit.slot);
      return box && box.open !== true ? P("holdPour") : "";
    }
    // Board/golden/detector stay immediate; every other target would start the
    // 700 ms ring while the hand holds wrapped chocolate.
    if (handWrappedCount() > 0) return P("holdUnwrap");
    if (type === "crate-pile") return cratePrompt(hit);
    if (type === "crate-box") {
      return handCount() >= handCapacity() ? P("handFull") : P("takeBox");
    }
    if (type === "table-stack") return stackPrompt(hit);
    if (type === "tray") return trayPrompt();
    if (type === "conveyor") return conveyorPrompt();
    if (type === "table") return tablePrompt();
    return "";
  }

  // While the tray is carried (or lowering) the crosshair zone drives the copy
  // (docs/17 §4): window = pour prompt, tabletop = place/restore prompt, other =
  // carry prompt.  Empty tray over the window warns TRAY EMPTY.
  function computeDragPrompt() {
    if (!dragging) return "";
    if (dragKind !== "tray") return "";
    if (pendingRelease) return "";
    const drag = dragApi();
    const drop = typeof drag.getDropZone === "function" ? call(drag, "getDropZone") : null;
    const zone = drop && typeof drop.zone === "string" ? drop.zone : "none";
    if (zone === "window") return trayCount() > 0 ? P("pourTray") : P("trayEmpty");
    if (zone === "table") return P("placeTray");
    return P("carryTray");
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
    pendingRelease = null;
    lastReleaseZone = "";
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
    lastAutoStatus = null;
    lastDetectorHint = null;
    detectorHeld = false;
    lastAutoDeposit = null;
    resetHold();
    hold.targetType = "";
    clearHover();
    ring(0);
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
    // docs/19 §5.3: a new game / CONTINUE never inherits a carried detector; the
    // reset is silent (no toast/flash, no save write).
    stowDetector({ quiet: true });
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
    // docs/19 §5.3: magic owns the carried pose; mirror its flag so an external
    // reset/stow can never leave the interaction layer believing it is held.
    syncDetectorCarried();

    updateHold(dtMs);
    if (hold.active && phase !== "holding") phase = "holding";
    if (!hold.active && phase === "holding") phase = "idle";

    if (dragging) {
      const drag = dragApi();
      call(drag, "update", dt || 0);
      raycastNow();
      applyHover();
      if (pendingRelease) {
        // Continuous lower animation in progress: end the drag only when the
        // drag layer reports the return finished.
        const returning = typeof drag.isReturning === "function" ? !!call(drag, "isReturning") : false;
        prompt = "";
        if (!returning) completePendingRelease();
        return;
      }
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
    // 1) Board and revealed golden stay immediate in every hand state.
    if (buyOrClaim(fresh)) return;
    if (hold.active) return;
    // 2) Aiming at a closed TABLE BOX starts the POUR hold and wins even while
    //    the hand holds wrapped chocolate (docs/16 §3/§9.4).
    if (fresh && fresh.type === "table-box" && Number.isInteger(fresh.slot) && fresh.slot >= 0) {
      const box = tableBoxAt(fresh.slot);
      if (box && box.open !== true && !isSlotPouring(fresh.slot)) {
        startPourHold(fresh);
        forcedRay = true;
        return;
      }
    }
    // 3) Wrapped chocolate in hand: every other target (including empty air)
    //    starts the 700 ms unwrap hold.
    if (handWrappedCount() > 0) {
      startUnwrapHold(fresh);
      forcedRay = true;
      return;
    }
    if (!fresh) {
      forcedRay = true;
      return;
    }
    // 4) No wrapped chocolate: pry exposed crates, eat from the tray/bare stack.
    const type = fresh.type;
    if (type === "crate-pile") {
      if (fresh.exposed && !fresh.crateOpen && fresh.crateIndex >= 0) startPry(fresh.crateIndex);
      forcedRay = true;
      return;
    }
    if (type === "tray") {
      if (!trayPouring()) startEat("tray");
      forcedRay = true;
      return;
    }
    if (type === "table-stack") {
      if (fresh.stackId >= 0 && !stackWrapped(fresh.stackId)) startEat("stack", fresh.stackId);
      forcedRay = true;
      return;
    }
    // crate-box / table / conveyor / detector: right-click targets or no action;
    // a short press never performs any other action (docs/16 §3).
    forcedRay = true;
  };

  function releaseHoldState() {
    hold.completed = false;
    hold.mode = "";
    hold.slot = -1;
    hold.sig = "";
    hold.elapsedMs = 0;
    hold.ratio = 0;
    ring(0);
  }

  GW.interaction.onPrimaryUp = function onPrimaryUp() {
    if (hold.active) cancelHold();
    releaseHoldState();
  };

  GW.interaction.onPrimaryCancel = function onPrimaryCancel() {
    cancelHold();
    releaseHoldState();
  };

  GW.interaction.onSecondaryDown = function onSecondaryDown() {
    if (!ensureCamera() || !state || state.ended) return;
    // A stale focus/lock-loss interruption must never leak into a fresh drag.
    inputInterrupted();
    if (dragging || hold.active) return;
    if (!stampDispatch()) return;
    // docs/19 §5.3 (a): while the detector is carried, RMB ANYWHERE stows it and
    // consumes this click (it must never fall through to the aimed target).
    if (detectorHeld || syncDetectorCarried()) {
      stowDetector();
      return;
    }
    const fresh = dispatchTarget();
    // docs/19 §5.3 (b): RMB on the detector picks it up; hands must be empty
    // (the detector never occupies hand capacity itself).
    if (fresh && fresh.type === "detector") {
      startDetectorCarry();
      forcedRay = true;
      return;
    }
    if (fresh) {
      const type = fresh.type;
      if (type === "crate-box") {
        startTakeBox(fresh.crateIndex, fresh.boxIndex);
        forcedRay = true;
        return;
      }
      if (type === "table-box") {
        // docs/16 §3/§9.4: right click a closed table box = take it back.
        startTakeTableBox(fresh.slot);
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
        if (trayPouring()) {
          toast(P("windowRunning"));
          return;
        }
        // docs/17 §4: RMB down on the tray starts the hand carry.
        startTrayDrag();
        forcedRay = true;
        return;
      }
      if (type === "conveyor") {
        // East iron window (internal type "conveyor"): only bare chocolates can
        // be sent (docs/17 §3).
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
    if (!dragging || pendingRelease) return;
    // Focus / pointer-lock loss mid-carry must RESTORE the tray, never release
    // it over whatever the frozen crosshair happened to point at.
    if (inputInterrupted()) {
      finishDrag(true);
      return;
    }
    if (GW.input && typeof GW.input.canControl === "function" && !GW.input.canControl()) {
      finishDrag(true);
      return;
    }
    finishDrag(false);
  };

  GW.interaction.getPrompt = function getPrompt() {
    return prompt;
  };

  GW.interaction.getPlayer = function getPlayer() {
    if (!camera) return { x: 0, z: 0, yaw, pitch };
    return { x: camera.position.x, z: camera.position.z, yaw, pitch };
  };

  GW.interaction.isBusy = function isBusy() {
    return !!dragging || hold.active || pouring.length > 0 || prySettles.length > 0 || trayPouring();
  };

  GW.interaction.isTrayPouring = function isTrayPouring() {
    return trayPouring();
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
        kind: "",
        id: "",
        window: false,
        index: -1,
        crateIndex: -1,
        boxIndex: -1,
        stackId: -1,
        slot: -1,
        instanceId: -1,
        exposed: false,
        crateOpen: false,
        nodeId: null,
        detector: false,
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
      kind: typeof hit.kind === "string" ? hit.kind : "",
      id: hit.id,
      window: !!(hit.window || hit.kind === "window"),
      index: hit.index,
      crateIndex: hit.crateIndex,
      boxIndex: hit.boxIndex,
      stackId: hit.stackId,
      slot: hit.slot,
      instanceId: hit.instanceId,
      exposed: hit.exposed,
      crateOpen: hit.crateOpen,
      nodeId: hit.nodeId || null,
      detector: !!hit.detector,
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

  // docs/16 §9.4: linePaused now means "the magic automation line is paused",
  // read from GW.core.automation.status(state).  It is informational only — it
  // never gates player movement or actions (no global lock).
  function linePaused() {
    return automationPaused();
  }

  function autoSnapshot() {
    const status = automationStatus();
    if (!status) {
      return {
        available: false,
        installed: false,
        paused: false,
        reason: "",
        job: null,
        oneBox: 0,
        completedBoxes: 0,
        text: "",
      };
    }
    return {
      available: true,
      installed: status.installed === true,
      paused: status.paused === true,
      reason: typeof status.reason === "string" ? status.reason : "",
      job: status.job || null,
      oneBox: numOr(status.oneBox, 0),
      completedBoxes: numOr(status.completedBoxes, 0),
      text: "",
    };
  }

  // v0.7.7 (docs/20 §3/§4): the rig presents the revealed ticket in camera space
  // in FRONT of the player.  Normalise its QA facts without assuming the old
  // table safe spot: presentation.mode === "front", onTable false, the live
  // world position, the camera-space offset and the view timings.
  function goldenPresentationFacts(status) {
    const raw = status && status.presentation && typeof status.presentation === "object" ? status.presentation : {};
    const mode = typeof raw.mode === "string" && raw.mode ? raw.mode : "";
    const rawCamera = raw.cameraSpace && typeof raw.cameraSpace === "object" ? raw.cameraSpace : null;
    const cameraSpace = rawCamera
      ? { x: numOr(rawCamera.x, 0), y: numOr(rawCamera.y, 0), z: numOr(rawCamera.z, 0) }
      : null;
    let position = null;
    if (typeof raw.x === "number" && typeof raw.z === "number") {
      position = { x: raw.x, y: numOr(raw.y, 0), z: raw.z };
    } else if (raw.position && typeof raw.position === "object") {
      position = copyPoint(raw.position);
    } else if (status && status.position && typeof status.position === "object") {
      position = copyPoint(status.position);
    }
    let onTable = false;
    if (raw.onTable === true) onTable = true;
    else if (raw.onTable === false) onTable = false;
    else if (status && typeof status.onTable === "boolean") onTable = status.onTable;
    return {
      mode,
      front: mode === "front",
      riseMs: numOr(raw.riseMs, -1),
      viewMs: numOr(raw.viewMs, numOr(TIMINGS.goldenViewMs, 1500)),
      cameraSpace,
      position,
      onTable,
      riseActive: raw.riseActive === true,
      halo: raw.halo === true,
      facingCamera: raw.facingCamera === true,
      cameraDistance: numOr(raw.cameraDistance, -1),
    };
  }

  function goldenSnapshot() {
    const info = goldenInfo();
    const status = call(rigApi(), "getGoldenState") || {};
    const d = data();
    const presentation = goldenPresentationFacts(status);
    const claimed = goldenClaimed || info.claimed || !!(state && state.ended);
    return {
      visible: !!status.visible || info.visible,
      active: !!status.active,
      revealed: info.revealed,
      claimed,
      state: info.state,
      mode: info.mode,
      source: info.source,
      spawned: goldenSpawned(),
      challenge: d ? d.challenge : 0,
      linePaused: linePaused(),
      // v0.7.7 (docs/20 §3): front-of-camera view facts; no table safe-spot.
      presentation,
      frontView: presentation.front,
      onTable: presentation.onTable,
      position: presentation.position,
      cameraSpace: presentation.cameraSpace,
      riseMs: presentation.riseMs,
      viewMs: presentation.viewMs,
      // Only "viewing" while something is actually on screen in front (the rig
      // may report revealed before spawnGolden ran; false then is truthful).
      viewing: presentation.front && info.revealed && !claimed && status.visible !== false,
    };
  }

  function detectorSnapshot() {
    const hint = detectorHint();
    const magicState = magicDetectorState();
    const carried = detectorHeld || magicState.carried === true;
    // world-scene exposes the live held pose as {position,quaternion,cameraSpace,
    // distance,carried,mode}; tolerate a flat {x,y,z} pose too (QA stubs).
    const pose = magicState.handPose && typeof magicState.handPose === "object" ? magicState.handPose : null;
    let handPose = null;
    if (pose) {
      if (typeof pose.x === "number" && typeof pose.y === "number" && typeof pose.z === "number") {
        handPose = copyPoint(pose);
      } else {
        handPose = {
          position: copyPoint(pose.position),
          cameraSpace: pose.cameraSpace ? copyPoint(pose.cameraSpace) : null,
          distance: numOr(pose.distance, -1),
          quaternion: pose.quaternion && typeof pose.quaternion === "object" ? pose.quaternion : null,
          carried: pose.carried === true,
          mode: typeof pose.mode === "string" ? pose.mode : "",
        };
      }
    }
    return {
      owned: detectorOwned(),
      available: !!(hint && hint.available !== false),
      arrow: hint && typeof hint.arrow === "string" ? hint.arrow : "",
      range: hint && typeof hint.range === "string" ? hint.range : "",
      distance: hint && typeof hint.distance === "number" ? hint.distance : -1,
      text: detectorHintText(hint),
      onDetector: !!(hit && hit.type === "detector"),
      // v0.7.6 (docs/19 §5.3): held facts for QA + the HUD line.
      held: detectorHeld,
      carried,
      mode: typeof magicState.mode === "string" ? magicState.mode : carried ? "hand" : "table",
      handPose,
      needleScreenAngle: magicState.needleScreenAngle,
      targetBearing: magicState.targetBearing,
      targetDistance: magicState.targetDistance,
      targetKnown: magicState.targetKnown === true,
      carryBlend: magicState.carryBlend,
      stowBlend: magicState.stowBlend,
    };
  }

  function tableBoxSnapshot() {
    const out = [];
    const d = data();
    const table = d && Array.isArray(d.table) ? d.table : [];
    for (let slot = 0; slot < TABLE_SLOTS; slot += 1) {
      const box = table[slot];
      if (!box || typeof box !== "object") continue;
      out.push({
        slot,
        chocolates: Math.max(0, Math.floor(numOr(box.chocolates, 0))),
        open: box.open === true,
        auto: box.auto === true,
        golden: box.golden === true,
        pouring: isSlotPouring(slot),
      });
    }
    return out;
  }

  function holdSnapshot() {
    return {
      active: !!hold.active,
      mode: hold.mode || "",
      slot: Number.isInteger(hold.slot) ? hold.slot : -1,
      sig: hold.sig || "",
      ratio: Math.round(hold.ratio * 1000) / 1000,
      elapsedMs: Math.round(hold.elapsedMs),
      leftMs: hold.active ? Math.max(0, Math.round(HOLD_MS - hold.elapsedMs)) : 0,
      durationMs: HOLD_MS,
      completed: !!hold.completed,
      targetType: hold.targetType || "",
    };
  }

  // Table-box pour QA facts: the hold plus the per-slot 1.4 s settle window.
  function pourSnapshot() {
    const rigState = call(rigApi(), "getPourState");
    const slots = pouringSlots();
    return {
      active: slots.length > 0,
      slots,
      settleMs: pouring.length ? Math.max(0, Math.round(pouring[0].leftMs)) : 0,
      hold: holdSnapshot(),
      rig: rigState && typeof rigState === "object" ? rigState : null,
    };
  }

  // East-window target facts (docs/17 §3): the belt is gone; the target is the
  // direct iron window opening.  `beltRemoved` stays true for QA.
  function conveyorSnapshot() {
    const info = refreshRigState(true);
    const conveyor = info && info.conveyor && typeof info.conveyor === "object" ? info.conveyor : {};
    const windowInfoSnap = windowInfo();
    const pour = windowPourPoint();
    return {
      target: "east-window",
      kind: "window",
      id: windowInfoSnap.id,
      beltRemoved: true,
      running: !!conveyor.running,
      hatchOpen: !!conveyor.hatchOpen,
      phase: typeof conveyor.phase === "string" ? conveyor.phase : "",
      zone: {
        minZ: windowInfoSnap.minZ,
        maxZ: windowInfoSnap.maxZ,
        minY: windowInfoSnap.minY,
        maxY: windowInfoSnap.maxY,
        planeX: windowInfoSnap.planeX,
      },
      opening: {
        minX: windowInfoSnap.minX,
        maxX: windowInfoSnap.maxX,
        minY: windowInfoSnap.minY,
        maxY: windowInfoSnap.maxY,
        minZ: windowInfoSnap.minZ,
        maxZ: windowInfoSnap.maxZ,
      },
      position: { x: pour.x, y: pour.y, z: pour.z },
      pour: { x: pour.x, y: pour.y, z: pour.z },
      aim: windowAimInfo(),
      trayPouring: trayPouring(),
      trayPour: call(rigApi(), "getTrayPourState") || null,
      mask: !!(conveyor.maskVisible || (conveyor.mask && conveyor.mask.visible)),
    };
  }

  function handSnapshot() {
    const items = [];
    for (const item of handItems()) {
      if (!item || typeof item !== "object") continue;
      if (item.kind === "box") items.push({ kind: "box", chocolates: numOr(item.chocolates, 0) });
      else items.push({ kind: "chocolate", wrapped: item.wrapped === true });
    }
    const rigHand = call(rigApi(), "getHandState");
    let visibleMesh = "";
    if (rigHand && typeof rigHand.visibleMesh === "string") visibleMesh = rigHand.visibleMesh;
    else if (handWrappedCount() > 0) visibleMesh = "wrapped";
    else if (handChocolateCount() > 0) visibleMesh = "bare";
    else visibleMesh = handCount() > 0 ? "box" : "none";
    return {
      count: handCount(),
      capacity: handCapacity(),
      free: Math.max(0, handCapacity() - handCount()),
      boxes: handBoxCount(),
      chocolates: handChocolateCount(),
      wrapped: handWrappedCount(),
      state: handChocolateState(),
      visibleMesh,
      items,
    };
  }

  function traySnapshot() {
    const tray = trayInfo();
    const x = tray ? numOr(tray.x, 0) : numOr(L.tray && L.tray.x, 3.35);
    const z = tray ? numOr(tray.z, 0) : numOr(L.tray && L.tray.z, 0.45);
    const drag = currentDragState();
    return {
      unlocked: trayUnlocked(),
      count: trayCount(),
      capacity: trayCapacity(),
      x,
      z,
      visible: !!tray,
      // No belt / permanent tray station in v0.7.5: data coordinates stay on
      // the table; only the HELD visual can be up at the window (docs/17 §4).
      carried: !!(drag && drag.carried),
      dragZone: drag && typeof drag.zone === "string" ? drag.zone : "none",
      windowAim: windowAimInfo(),
      pouring: trayPouring(),
      pourState: call(rigApi(), "getTrayPourState") || null,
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

  function dataCounts(d) {
    const source = d || {};
    return {
      foil: Number(source.foil) || 0,
      manualUnwrapped: Math.max(0, Math.floor(numOr(source.manualUnwrapped, 0))),
      chocolatesUnwrapped: Math.max(0, Math.floor(numOr(source.chocolatesUnwrapped, 0))),
      chocolatesExported: Math.max(0, Math.floor(numOr(source.chocolatesExported, 0))),
      cratesOpened: Math.max(0, Math.floor(numOr(source.cratesOpened, 0))),
      cratesCleared: Math.max(0, Math.floor(numOr(source.cratesCleared, 0))),
      challenge: Math.max(0, Math.floor(numOr(source.challenge, 0))),
    };
  }

  function busyKind() {
    if (dragging) return "tray";
    if (hold.active) return hold.mode || "hold";
    if (trayPouring()) return "trayPour";
    if (pouring.length) return "pour";
    if (prySettles.length) return "pry";
    return "";
  }

  function copyPoint(value) {
    return {
      x: numOr(value && value.x, 0),
      y: numOr(value && value.y, 0),
      z: numOr(value && value.z, 0),
    };
  }

  // v0.7.5 tray hand-carry facts (docs/17 §4 / task-10 item 4): dragZone,
  // dragMode, trayCarried, dragPose, lastReleaseZone, windowAim.
  function dragSnapshot() {
    const drag = currentDragState();
    const position = draggedPosition();
    return {
      active: !!dragging,
      kind: dragKind || "",
      mode: drag && typeof drag.mode === "string" ? drag.mode : dragging ? "hand" : "",
      zone: drag && typeof drag.zone === "string" ? drag.zone : "none",
      carried: !!(drag && drag.carried),
      returning: !!(drag && drag.returning),
      releasing: !!pendingRelease,
      tap: !!(drag && drag.tap),
      moved: !!(drag && drag.moved),
      pose: drag && drag.pose ? copyPoint(drag.pose) : position,
      position,
      aimMoved: drag && typeof drag.aimMoved === "number" ? drag.aimMoved : 0,
      pendingRelease: pendingRelease
        ? { kind: pendingRelease.kind, x: numOr(pendingRelease.x, 0), z: numOr(pendingRelease.z, 0) }
        : null,
      windowAim: windowAimInfo(),
      lastReleaseZone,
    };
  }

  // Compact QA snapshot for the v0.7.5 manual flow (docs/17 §4).
  GW.interaction.getManualState = function getManualState() {
    const info = derived();
    const handInfo = handSnapshot();
    const trayInfoSnap = traySnapshot();
    const stackInfo = stacksSnapshot();
    const dragInfo = dragSnapshot();
    const detectorInfo = detectorSnapshot();
    const d = data();
    const counts = dataCounts(d);
    const pourLeft = pouring.length ? Math.max(0, Math.round(pouring[0].leftMs)) : 0;
    const pryLeft = prySettles.length ? Math.max(0, Math.round(prySettles[0].leftMs)) : 0;
    const holdLeft = hold.active ? Math.max(0, Math.round(HOLD_MS - hold.elapsedMs)) : 0;
    let activePhase = "idle";
    if (state && state.ended) activePhase = "ended";
    else if (pendingRelease) activePhase = "releasing";
    else if (dragging) activePhase = "dragging";
    else if (hold.active) activePhase = "holding";
    else if (trayPouring()) activePhase = "trayPouring";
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
      handVisibleMesh: handInfo.visibleMesh,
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
        carried: trayInfoSnap.carried,
        dragZone: trayInfoSnap.dragZone,
        pouring: trayInfoSnap.pouring,
      },
      conveyor: conveyorSnapshot(),
      hold: holdSnapshot(),
      pour: pourSnapshot(),
      auto: autoSnapshot(),
      automationPaused: automationPaused(),
      linePaused: linePaused(),
      detector: detectorInfo,
      detectorHeld,
      detectorText: detectorInfo.text,
      autoDeposit: lastAutoDeposit,
      pry: prySnapshot(),
      dragging,
      drag: dragInfo,
      // v0.7.5 top-level QA facts (docs/17 §4 / task-10 item 4).
      dragZone: dragInfo.zone,
      dragMode: dragInfo.mode,
      trayCarried: dragInfo.carried,
      dragPose: dragInfo.pose,
      lastReleaseZone,
      windowAim: windowAimInfo(),
      busy: !!dragging || hold.active || pouring.length > 0 || prySettles.length > 0 || trayPouring(),
      openCrates: openCrateList(),
      openCrate: openCrateList().length ? openCrateList()[0] : -1,
      exposed: exposedCount(),
      pouring: pouringSlots(),
      tableBoxes: tableBoxSnapshot(),
      food: {
        remainingBoxes: typeof info.pileRemainingBoxes === "number" ? info.pileRemainingBoxes : 0,
        remainingChocolates: typeof info.pileRemainingChocolates === "number" ? info.pileRemainingChocolates : 0,
      },
      sugarActive: sugarActive(),
      golden: goldenSnapshot(),
      goldenRevealed: goldenRevealed(),
      goldenClaimed,
      detectorOwned: detectorOwned(),
      counts,
      foil: counts.foil,
      manualUnwrapped: counts.manualUnwrapped,
      chocolatesUnwrapped: counts.chocolatesUnwrapped,
      chocolatesExported: counts.chocolatesExported,
      cratesOpened: counts.cratesOpened,
      cratesCleared: counts.cratesCleared,
      challenge: counts.challenge,
      // QA: pry capability facts also exposed top-level (e2e reads these).
      canPry: typeof info.canPry === "boolean" ? info.canPry : true,
      crowbar: typeof info.crowbar === "boolean" ? info.crowbar : hasNode("t1-crowbar"),
      pryNeeded: typeof info.pryNeeded === "number" ? info.pryNeeded : pryNeeded(),
      action: hold.active ? "hold" : trayPouring() ? "trayPour" : pouring.length ? "pour" : prySettles.length ? "pry" : dragging ? "tray" : "",
      actionLeftMs: hold.active ? holdLeft : pouring.length ? pourLeft : pryLeft,
      blocked: !!blocked,
      blockedBy: blocked ? blockedBy : "",
      occluderType: blocked ? occluderType : "",
      lastDispatchFrame,
      lastClickLatencyMs,
      debounceDrops,
      frame,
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
    const dragInfo = dragSnapshot();
    return {
      phase: state && state.ended ? "ENDED" : dragging ? "DRAGGING" : hold.active ? "HOLDING" : "MANUAL",
      busy: busyKind(),
      dragging,
      hold: holdSnapshot(),
      drag: dragInfo,
      dragZone: dragInfo.zone,
      dragMode: dragInfo.mode,
      trayCarried: dragInfo.carried,
      dragPose: dragInfo.pose,
      lastReleaseZone,
      windowAim: windowAimInfo(),
      prompt,
      boardHover: lastBoardHover,
      linePaused: linePaused(),
      automationPaused: automationPaused(),
      auto: autoSnapshot(),
      sugarActive: sugarActive(),
      goldenClaimed,
      goldenRevealed: goldenRevealed(),
      goldenSpawned: goldenSpawned(),
      goldenVisible: goldenVisible(),
      detector: detectorSnapshot(),
      hand: handCount(),
      handCapacity: handCapacity(),
      tray: trayCount(),
      trayUnlocked: trayUnlocked(),
      trayPouring: trayPouring(),
      openCrates: openCrateList(),
      exposed: exposedCount(),
      stacks: stacksSnapshot(),
      rig: rigState,
    };
  };

  GW.interaction.getGolden = goldenSnapshot;
  GW.interaction.getAuto = autoSnapshot;
  GW.interaction.getDetector = detectorSnapshot;
  GW.interaction.getWindowAim = windowAimInfo;
  GW.interaction.getWindow = conveyorSnapshot;

  // v0.7.7 (docs/20 §3/§4): boot calls this when the goldenViewMs front-view
  // timer expires; the crosshair click path can still claim early.  Idempotent:
  // false when already claimed / the run has ended / no revealed ticket.
  GW.interaction.claimGoldenNow = claimGoldenNow;
  // docs/20 §3 keeps the historical "interaction.claimGolden" name tolerant.
  GW.interaction.claimGolden = claimGoldenNow;

  // v0.7.6 public API (docs/19 §6).
  GW.interaction.getDetectorHeld = function getDetectorHeld() {
    return detectorHeld;
  };

  // boot calls this on pointer-lock loss / visibility change / showEnd; a held
  // detector goes back to its table pose (presentation only, no save write).
  GW.interaction.onPause = function onPause() {
    if (detectorHeld || detectorCarriedNow()) stowDetector();
  };

  // boot calls this after buying t1-tray and after CONTINUE starts (docs/19
  // §5.4); returns true only when bare chocolate actually moved into the tray.
  GW.interaction.autoDepositHeldBare = autoDepositHeldBare;

  GW.interaction.getDebug = function getDebug() {
    const handInfo = handSnapshot();
    const trayInfoSnap = traySnapshot();
    const dragInfo = dragSnapshot();
    const counts = dataCounts(data());
    const detectorInfo = detectorSnapshot();
    return {
      frame,
      rayCount,
      hitType: hit ? hit.type : "",
      hitKind: hit && typeof hit.kind === "string" ? hit.kind : "",
      hitWindow: !!(hit && (hit.window || (hit.kind === "window"))),
      hitIndex: hit ? hit.index : -1,
      hitCrate: hit ? hit.crateIndex : -1,
      hitBox: hit ? hit.boxIndex : -1,
      hitStack: hit ? hit.stackId : -1,
      hitSlot: hit ? hit.slot : -1,
      hitNodeId: hit ? hit.nodeId || "" : "",
      hitDetector: !!(hit && hit.type === "detector"),
      boardHover: lastBoardHover,
      speedMult: lastSpeedMult,
      busy: busyKind(),
      dragging,
      phase: pendingRelease ? "releasing" : phase,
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
      conveyor: conveyorSnapshot(),
      hold: holdSnapshot(),
      pour: pourSnapshot(),
      auto: autoSnapshot(),
      automationPaused: automationPaused(),
      linePaused: linePaused(),
      detector: detectorInfo,
      detectorHeld,
      detectorText: detectorInfo.text,
      autoDeposit: lastAutoDeposit,
      pry: prySnapshot(),
      openCrates: openCrateList(),
      golden: goldenSnapshot(),
      goldenVisible: goldenVisible(),
      goldenRevealed: goldenRevealed(),
      goldenSpawned: goldenSpawned(),
      goldenClaimed,
      counts,
      foil: counts.foil,
      manualUnwrapped: counts.manualUnwrapped,
      chocolatesUnwrapped: counts.chocolatesUnwrapped,
      chocolatesExported: counts.chocolatesExported,
      cratesCleared: counts.cratesCleared,
      hitOrder: hitOrder.slice(),
      blocked: !!blocked,
      blockedBy: blocked ? blockedBy : "",
      occluderType: blocked ? occluderType : "",
      pouring: pouringSlots(),
      tableBoxes: tableBoxSnapshot(),
      trayPouring: trayPouring(),
      drag: dragInfo,
      // v0.7.5 top-level hand-carry QA facts (docs/17 §4).
      dragZone: dragInfo.zone,
      dragMode: dragInfo.mode,
      trayCarried: dragInfo.carried,
      dragPose: dragInfo.pose,
      lastReleaseZone,
      windowAim: windowAimInfo(),
      window: conveyorSnapshot(),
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

  // v0.7.5 aliases: task/tests may read interaction.getState() and the carry flag.
  GW.interaction.getState = GW.interaction.getManualState;
  GW.interaction.isTrayCarried = function isTrayCarried() {
    return !!dragging && !pendingRelease;
  };
  GW.interaction.getDragZone = function getDragZone() {
    return dragSnapshot().zone;
  };
})();
