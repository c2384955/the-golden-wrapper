/* OWNER: auto-rules - golden wrapper / foil detector / last-box pure rules and
 * the hidden-container marker model for v0.7.4 (save v6, docs/16 §7/§9.1).
 *
 * One golden chocolate exists at most once per run. While hidden it lives
 * inside a real container (crate inner box, hand item, table box, poured stack)
 * and the container carries the marker:
 *   crate  -> data.golden.crate/boxIndex                (no container flag)
 *   hand   -> item.golden === true                      (box or chocolate)
 *   table  -> box.golden === true + data.golden.slot
 *   stack  -> stack.goldenBit = highest set bit         (picked first)
 * Movement hooks migrate the marker on every transfer; normalize() is the
 * authoritative de-duplicator (exactly one marker, fill lost markers, safe
 * fallbacks). The golden is revealed only by a manual/automatic unwrap or by
 * a forced fallback; the player claims it with the crosshair.
 *
 * No THREE / DOM / browser globals. Attaches to globalThis.GW.
 *
 * Events emitted here (boot/HUD presentation):
 *   detectorInstalled {goldenPending}, goldenSpawn {state,source,crate?,boxIndex?},
 *   goldenReveal {mode,source,x,y,z}. economy.js emits goldenClaimed.
 */
(() => {
  const GW = globalThis.GW;
  GW.core = GW.core || {};
  const T = GW.TUNING || {};

  const DETECTOR_NODE = "t3-detector";
  const GOLDEN_MODES = ["detector", "lastBox"];
  const GOLDEN_STATES = ["pending", "hidden", "revealed", "claimed"];
  const NEAR_METERS = 3.0;
  // Screen-relative 8 directions: 0 = ahead, then clockwise (positive bearing).
  const ARROWS = ["\u2191", "\u2197", "\u2192", "\u2198", "\u2193", "\u2199", "\u2190", "\u2196"];
  const TABLE_SLOTS = 5;

  function finiteNumber(value, fallback) {
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
  }

  function isObject(value) {
    return !!value && typeof value === "object" && !Array.isArray(value);
  }

  function asData(stateOrData) {
    return stateOrData && stateOrData.data ? stateOrData.data : stateOrData;
  }

  function eventsOf(state) {
    if (!state || typeof state !== "object") return null;
    if (!Array.isArray(state.events)) state.events = [];
    return state.events;
  }

  function emit(state, event) {
    const events = eventsOf(state);
    if (events) events.push(event);
  }

  function hasNode(data, id) {
    return !!data && Array.isArray(data.nodes) && data.nodes.indexOf(id) >= 0;
  }

  function detectorOwned(stateOrData) {
    return hasNode(asData(stateOrData), DETECTOR_NODE);
  }

  function tableTopY() {
    const table = T.layout && T.layout.table;
    return finiteNumber(table && table.topY, 0.95);
  }

  function goldenSpot() {
    const spot = (T.layout && T.layout.goldenSpot) || {};
    return {
      x: finiteNumber(spot.x, 2.0),
      y: tableTopY() + 0.05,
      z: finiteNumber(spot.z, 0.2),
    };
  }

  function heapBits() {
    if (GW.core.stacks && Number.isFinite(Number(GW.core.stacks.heapBits))) {
      return Math.max(0, Math.floor(Number(GW.core.stacks.heapBits)));
    }
    const pile = T.pile || {};
    const layers = Array.isArray(pile.heapLayers) ? pile.heapLayers : null;
    if (layers && layers.length) {
      return layers.reduce((sum, value) => sum + Math.max(0, Math.floor(finiteNumber(value, 0))), 0);
    }
    return 60;
  }

  function handOf(data) {
    return data && Array.isArray(data.hand) ? data.hand : [];
  }

  function tableOf(data) {
    return data && Array.isArray(data.table) ? data.table : [];
  }

  function stacksOf(data) {
    return data && Array.isArray(data.stacks) ? data.stacks : [];
  }

  function pileOf(data) {
    return data && Array.isArray(data.pile) ? data.pile : [];
  }

  function goldenOf(data) {
    return isObject(data) && isObject(data.golden) ? data.golden : null;
  }

  function boxesRemaining(data) {
    if (typeof GW.core.boxesRemainingInWorld === "function") {
      return Math.max(0, Math.floor(finiteNumber(GW.core.boxesRemainingInWorld(data), 0)));
    }
    return 0;
  }

  function totalChocolateCount(data) {
    if (typeof GW.core.totalChocolates === "function") {
      return Math.max(0, finiteNumber(GW.core.totalChocolates(data), 0));
    }
    return 0;
  }

  function cellCenterOf(crate) {
    if (typeof GW.core.cellCenter === "function") {
      const center = GW.core.cellCenter(crate);
      if (center && Number.isFinite(Number(center.x)) && Number.isFinite(Number(center.z))) {
        return center;
      }
    }
    return null;
  }

  function boxSlotPosition(slot) {
    let slots = null;
    if (typeof GW.core.boxSlots === "function") slots = GW.core.boxSlots();
    if (!Array.isArray(slots) || !slots.length) {
      const table = T.layout && T.layout.table;
      slots = Array.isArray(table && table.boxSlots) ? table.boxSlots : [];
    }
    const entry = slots[slot];
    if (!entry) return null;
    return { x: finiteNumber(entry.x, 0), z: finiteNumber(entry.z, 0.95) };
  }

  function clampSlot(value) {
    const slot = Math.floor(finiteNumber(value, -1));
    return slot >= 0 && slot < TABLE_SLOTS ? slot : -1;
  }

  function stackCount(stack) {
    if (!stack || typeof stack.remaining !== "string") return 0;
    if (GW.core.stacks && typeof GW.core.stacks.popcount === "function") {
      return Math.max(0, Math.floor(finiteNumber(GW.core.stacks.popcount(stack.remaining), 0)));
    }
    return 0;
  }

  function stackHasBit(bits, bit) {
    if (typeof bits !== "string" || !bits) return false;
    const index = bits.length - 1 - Math.floor(bit / 4);
    if (index < 0 || index >= bits.length) return false;
    const value = parseInt(bits[index], 16);
    if (!Number.isFinite(value)) return false;
    return ((value >> (bit % 4)) & 1) === 1;
  }

  function highestSetBit(bits) {
    const bitsCount = heapBits();
    for (let bit = bitsCount - 1; bit >= 0; bit -= 1) {
      if (stackHasBit(bits, bit)) return bit;
    }
    return -1;
  }

  function highestBitIndex(data, crateIndex) {
    const crate = Math.floor(finiteNumber(crateIndex, -1));
    const pile = pileOf(data);
    if (crate < 0 || !(pile[crate] > 0)) return 0;
    return Math.max(0, Math.floor(pile[crate]) - 1);
  }

  // --------------------------------------------------------------------- //
  // marker bookkeeping                                                    //
  // --------------------------------------------------------------------- //
  function collectMarkers(data) {
    const marks = [];
    stacksOf(data).forEach((stack, index) => {
      if (!stack) return;
      const bit = Number(stack.goldenBit);
      if (Number.isInteger(bit) && bit >= 0 && bit < heapBits() && stackHasBit(stack.remaining, bit)) {
        marks.push({ kind: "stack", stackId: index, bit });
      }
    });
    tableOf(data).forEach((box, slot) => {
      if (box && box.golden === true) marks.push({ kind: "slot", slot });
    });
    handOf(data).forEach((item, index) => {
      if (item && item.golden === true) marks.push({ kind: "held", index });
    });
    return marks;
  }

  function clearMarkerFlags(data) {
    for (const stack of stacksOf(data)) {
      if (stack && stack.goldenBit !== undefined) delete stack.goldenBit;
    }
    for (const box of tableOf(data)) {
      if (box && box.golden !== undefined) delete box.golden;
    }
    for (const item of handOf(data)) {
      if (item && item.golden !== undefined) delete item.golden;
    }
  }

  function applyMarker(data, marker) {
    if (!marker || !isObject(data)) return false;
    if (marker.kind === "slot") {
      const box = tableOf(data)[marker.slot];
      if (!box) return false;
      box.golden = true;
      return true;
    }
    if (marker.kind === "stack") {
      const stack = stacksOf(data)[marker.stackId];
      if (!stack) return false;
      stack.goldenBit = marker.bit;
      return true;
    }
    if (marker.kind === "held") {
      const item = handOf(data)[marker.index];
      if (!item) return false;
      item.golden = true;
      return true;
    }
    // "crate" markers live only in the golden record.
    return marker.kind === "crate";
  }

  function markerFields(marker) {
    if (!marker) return {};
    if (marker.kind === "crate") return { crate: marker.crate, boxIndex: marker.boxIndex };
    if (marker.kind === "slot") return { slot: marker.slot };
    if (marker.kind === "stack") return { stackId: marker.stackId, bit: marker.bit };
    return {};
  }

  function markerIsValid(data, marker) {
    if (!marker) return false;
    if (marker.kind === "crate") {
      const crate = Math.floor(finiteNumber(marker.crate, -1));
      const pile = pileOf(data);
      if (crate < 0 || !Number.isFinite(Number(marker.boxIndex))) return false;
      if (!(pile[crate] > 0)) return false;
      const boxIndex = Math.floor(Number(marker.boxIndex));
      return boxIndex >= 0 && boxIndex < Math.floor(pile[crate]);
    }
    if (marker.kind === "slot") {
      const slot = clampSlot(marker.slot);
      return slot >= 0 && !!tableOf(data)[slot];
    }
    if (marker.kind === "stack") {
      const stackId = Math.floor(finiteNumber(marker.stackId, -1));
      const bit = Math.floor(finiteNumber(marker.bit, -1));
      const stack = stacksOf(data)[stackId];
      if (!stack || bit < 0 || bit >= heapBits()) return false;
      return stackHasBit(stack.remaining, bit);
    }
    if (marker.kind === "held") {
      const index = Math.floor(finiteNumber(marker.index, -1));
      return index >= 0 && !!handOf(data)[index];
    }
    return false;
  }

  function markerFromRecord(data, golden) {
    if (!isObject(golden)) return null;
    const candidates = [];
    if (golden.stackId !== undefined && golden.bit !== undefined) {
      candidates.push({ kind: "stack", stackId: Math.floor(finiteNumber(golden.stackId, -1)), bit: Math.floor(finiteNumber(golden.bit, -1)) });
    }
    if (golden.slot !== undefined) candidates.push({ kind: "slot", slot: clampSlot(golden.slot) });
    if (golden.crate !== undefined && golden.boxIndex !== undefined) {
      candidates.push({ kind: "crate", crate: Math.floor(finiteNumber(golden.crate, -1)), boxIndex: Math.floor(finiteNumber(golden.boxIndex, -1)) });
    }
    for (const marker of candidates) {
      if (markerIsValid(data, marker)) return marker;
    }
    return null;
  }

  function findWrappedStackMarker(data) {
    const stacks = stacksOf(data);
    let best = null;
    for (let index = 0; index < stacks.length; index += 1) {
      const stack = stacks[index];
      if (!stack || stack.wrapped !== true) continue;
      const bit = highestSetBit(stack.remaining);
      if (bit < 0) continue;
      const count = stackCount(stack);
      if (!best || count > best.count) best = { kind: "stack", stackId: index, bit, count };
    }
    return best;
  }

  function heldMarker(data) {
    const hand = handOf(data);
    // Prefer golden boxes (they still hold 60 chocolates), then single chocolates.
    for (let index = 0; index < hand.length; index += 1) {
      if (hand[index] && hand[index].golden === true && hand[index].kind === "box") return { kind: "held", index };
    }
    for (let index = 0; index < hand.length; index += 1) {
      if (hand[index] && hand[index].golden === true) return { kind: "held", index };
    }
    return null;
  }

  function slotMarker(data) {
    const table = tableOf(data);
    for (let slot = 0; slot < table.length; slot += 1) {
      if (table[slot] && table[slot].golden === true) return { kind: "slot", slot };
    }
    return null;
  }

  function crateMarker(data) {
    const pile = pileOf(data);
    for (let crate = 0; crate < pile.length; crate += 1) {
      if (pile[crate] > 0) return { kind: "crate", crate, boxIndex: Math.floor(pile[crate]) - 1 };
    }
    return null;
  }

  // Preferred recovery order when the primary marker is lost: poured stack,
  // table box, hand item, then the front box of the first non-empty crate.
  function recoverMarker(data, mode) {
    const stack = findWrappedStackMarker(data);
    if (stack) return stack;
    const held = heldMarker(data);
    if (held) return held;
    const slot = slotMarker(data);
    if (slot) return slot;
    if (mode === "detector") {
      const pile = pileOf(data);
      const open = Array.isArray(data.openCrates) ? data.openCrates : [];
      for (const value of open) {
        const crate = Math.floor(finiteNumber(value, -1));
        if (crate >= 0 && pile[crate] > 0) return { kind: "crate", crate, boxIndex: Math.floor(pile[crate]) - 1 };
      }
    }
    return null;
  }

  function cleanMode(mode, data) {
    if (GOLDEN_MODES.indexOf(mode) >= 0) return mode;
    return hasNode(data, DETECTOR_NODE) ? "detector" : "lastBox";
  }

  function cleanSource(source, mode, legacy) {
    if (typeof source === "string" && source) return source;
    if (legacy) return "migration";
    return mode === "lastBox" ? "lastBox" : "detector";
  }

  function cleanPosition(raw) {
    if (!isObject(raw)) return null;
    const x = Number(raw.x);
    const y = Number(raw.y);
    const z = Number(raw.z);
    if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
    return { x, y: Number.isFinite(y) ? y : tableTopY() + 0.05, z };
  }

  function positionOfMarker(data, marker) {
    if (!marker) return null;
    if (marker.kind === "stack") {
      const stack = stacksOf(data)[marker.stackId];
      if (!stack) return null;
      return { x: finiteNumber(stack.x, 0), y: tableTopY() + 0.05, z: finiteNumber(stack.z, 0) };
    }
    if (marker.kind === "slot") {
      const position = boxSlotPosition(marker.slot);
      if (!position) return null;
      return { x: position.x, y: tableTopY() + 0.05, z: position.z };
    }
    if (marker.kind === "held") {
      const stack = findWrappedStackMarker(data);
      if (stack) return positionOfMarker(data, stack);
      return null;
    }
    if (marker.kind === "crate") {
      const center = cellCenterOf(marker.crate);
      if (!center) return null;
      return { x: finiteNumber(center.x, 2.0), y: finiteNumber(center.y, tableTopY()) + 0.3, z: finiteNumber(center.z, 0.2) };
    }
    return null;
  }

  function revealPositionFor(data, golden, options) {
    if (isObject(options)) {
      const explicit = cleanPosition(options);
      if (explicit) return explicit;
    }
    const marker = markerFromRecord(data, golden);
    if (marker) {
      const position = positionOfMarker(data, marker);
      // A crate is not a safe pickable spot: the source point becomes the
      // frozen table safe spot instead (docs/16 §2).
      if (position && marker.kind !== "crate") return position;
    }
    const tray = data && data.tray;
    if (tray && Number.isFinite(Number(tray.x)) && Number.isFinite(Number(tray.z))) {
      return { x: Number(tray.x), y: tableTopY() + 0.05, z: Number(tray.z) };
    }
    return goldenSpot();
  }

  // Forced reveals (demo / migration / fallback) must not duplicate chocolate:
  // when a container still owns the marked piece, remove that one piece.
  function removeOneFromContainer(data, golden) {
    if (!data) return false;
    if (golden && golden.stackId !== undefined && golden.bit !== undefined) {
      const stackId = Math.floor(finiteNumber(golden.stackId, -1));
      const stack = stacksOf(data)[stackId];
      if (!stack) return false;
      const bit = Math.floor(finiteNumber(golden.bit, highestSetBit(stack.remaining)));
      if (!stackHasBit(stack.remaining, bit)) return false;
      const chars = String(stack.remaining).split("");
      const index = chars.length - 1 - Math.floor(bit / 4);
      chars[index] = (parseInt(chars[index], 16) & ~(1 << (bit % 4))).toString(16);
      stack.remaining = chars.join("");
      if (stackCount(stack) <= 0) {
        data.stacks.splice(stackId, 1);
        if (GW.core.stacks && typeof GW.core.stacks.sort === "function") GW.core.stacks.sort(data);
      }
      return true;
    }
    if (golden && golden.slot !== undefined) {
      const slot = clampSlot(golden.slot);
      const box = tableOf(data)[slot];
      if (!box) return false;
      box.chocolates = Math.max(0, Math.floor(finiteNumber(box.chocolates, 0)) - 1);
      if (box.chocolates <= 0) data.table[slot] = null;
      return true;
    }
    if (golden && golden.crate === undefined) {
      const held = heldMarker(data);
      if (held) {
        data.hand.splice(held.index, 1);
        return true;
      }
    }
    return false;
  }

  // --------------------------------------------------------------------- //
  // save normalization                                                    //
  // --------------------------------------------------------------------- //
  function normalize(raw, data, legacy) {
    const target = isObject(data) ? data : {};
    const isLegacy = legacy === true;
    const marks = collectMarkers(target);
    const rawGolden = isObject(raw) ? raw : null;
    const challenge = finiteNumber(target.challenge, 1);

    if (!rawGolden && !marks.length && !(isLegacy && challenge >= 3)) return null;

    let mode = rawGolden ? cleanMode(rawGolden.mode, target) : cleanMode(undefined, target);
    let source = cleanSource(rawGolden && rawGolden.source, mode, isLegacy);
    let state = rawGolden && GOLDEN_STATES.indexOf(rawGolden.state) >= 0 ? rawGolden.state : "hidden";
    if (rawGolden && rawGolden.state === undefined) {
      state = markerFromRecord(target, rawGolden) || marks.length ? "hidden" : "pending";
    }

    if (state === "claimed") {
      clearMarkerFlags(target);
      return { mode, state: "claimed", source };
    }

    if (state === "revealed") {
      clearMarkerFlags(target);
      const position = cleanPosition(rawGolden) || goldenSpot();
      const revealed = { mode, state: "revealed", source, x: position.x, y: position.y, z: position.z };
      if (rawGolden && rawGolden.noStock === true) revealed.noStock = true;
      return revealed;
    }

    if (state === "pending") {
      clearMarkerFlags(target);
      return { mode, state: "pending", source };
    }

    // state === "hidden": exactly one surviving container marker, in priority
    // order: record fields, then discovered container flags, then a safe
    // reassignment / fallback (docs/16 §7 "读档去重，绝不多生成").
    let marker = markerFromRecord(target, rawGolden);
    if (!marker) {
      for (const candidate of marks) {
        if (markerIsValid(target, candidate)) {
          marker = candidate;
          break;
        }
      }
    }
    if (!marker) marker = recoverMarker(target, mode);

    clearMarkerFlags(target);

    if (marker) {
      applyMarker(target, marker);
      const golden = Object.assign(
        { mode, state: "hidden", source },
        markerFields(marker),
      );
      return golden;
    }

    // Nothing locatable. If the world still has chocolate, wait for the next
    // container event (next crate open / last box take); if it has none, hand
    // out the pure-gold wrapper so the run can never soft-lock.
    if (boxesRemaining(target) > 0 || totalChocolateCount(target) > 0) {
      return { mode, state: "pending", source: "migration" };
    }
    const position = goldenSpot();
    const fallback = { mode, state: "revealed", source: "fallback", x: position.x, y: position.y, z: position.z, noStock: true };
    return fallback;
  }

  // --------------------------------------------------------------------- //
  // detector / last-box assignment                                        //
  // --------------------------------------------------------------------- //
  function firstOpenCrateWithBoxes(data) {
    const pile = pileOf(data);
    const open = Array.isArray(data.openCrates) ? data.openCrates : [];
    for (const value of open) {
      const crate = Math.floor(finiteNumber(value, -1));
      if (crate >= 0 && crate < pile.length && pile[crate] > 0) return crate;
    }
    return -1;
  }

  function markCrateGolden(state, data, golden, crate) {
    const pile = pileOf(data);
    if (!(pile[crate] > 0)) return false;
    golden.mode = "detector";
    golden.state = "hidden";
    golden.source = golden.source || "detector";
    golden.crate = crate;
    golden.boxIndex = Math.floor(pile[crate]) - 1;
    delete golden.slot;
    delete golden.stackId;
    delete golden.bit;
    emit(state, {
      type: "goldenSpawn",
      state: "hidden",
      source: golden.source,
      crate,
      boxIndex: golden.boxIndex,
    });
    return true;
  }

  // Called by economy.buyNode when t3-detector is installed (and re-entrantly
  // on CONTINUE/migration). Never creates a second golden.
  function ensureDetector(state) {
    const data = asData(state);
    if (!isObject(data)) return { ok: false, reason: "noState" };
    const existing = goldenOf(data);
    if (existing && existing.state === "claimed") return { ok: false, reason: "claimed" };
    if (existing && existing.state === "pending" && existing.mode === "lastBox") {
      // Buying the detector takes over the route while the golden is still
      // unplaced: convert to the detector mode and mark an open crate if any.
      clearMarkerFlags(data);
      existing.mode = "detector";
      existing.source = "detector";
      const crate = firstOpenCrateWithBoxes(data);
      if (crate >= 0 && markCrateGolden(state, data, existing, crate)) {
        return { ok: true, converted: true, pending: false, golden: existing };
      }
      existing.state = "pending";
      emit(state, { type: "goldenSpawn", state: "pending", source: "detector" });
      return { ok: true, converted: true, pending: true, golden: existing };
    }
    if (existing && existing.state !== "claimed") {
      if (existing.state === "pending" && existing.mode === "detector") {
        clearMarkerFlags(data);
        const crate = firstOpenCrateWithBoxes(data);
        if (crate >= 0 && markCrateGolden(state, data, existing, crate)) {
          return { ok: true, already: true, pending: false, golden: existing };
        }
      }
      return { ok: true, already: true, pending: existing.state === "pending", golden: existing };
    }
    const crate = firstOpenCrateWithBoxes(data);
    const golden = { mode: "detector", state: "pending", source: "detector" };
    if (crate >= 0) {
      golden.state = "hidden";
      golden.crate = crate;
      golden.boxIndex = Math.floor(pileOf(data)[crate]) - 1;
    }
    data.golden = golden;
    emit(state, { type: "detectorInstalled", goldenPending: golden.state === "pending" });
    emit(state, {
      type: "goldenSpawn",
      state: golden.state === "pending" ? "pending" : "hidden",
      source: "detector",
      crate: golden.crate,
      boxIndex: golden.boxIndex,
    });
    return { ok: true, pending: golden.state === "pending", golden };
  }

  // Last-box recovery: there are no unprocessed crates left, so mark the
  // highest wrapped stack (picked first), then a hand box, then a table box,
  // then fall back to the pure-gold wrapper.
  function assignLastBoxRecovery(state, data, golden) {
    clearMarkerFlags(data);
    const stack = findWrappedStackMarker(data);
    if (stack) {
      applyMarker(data, stack);
      golden.state = "hidden";
      golden.stackId = stack.stackId;
      golden.bit = stack.bit;
      emit(state, { type: "goldenSpawn", state: "hidden", source: golden.source, stackId: stack.stackId, bit: stack.bit });
      return { ok: true, pending: false, recovered: true, golden };
    }
    const held = heldMarker(data);
    if (held) {
      applyMarker(data, held);
      golden.state = "hidden";
      emit(state, { type: "goldenSpawn", state: "hidden", source: golden.source });
      return { ok: true, pending: false, recovered: true, golden };
    }
    const slot = slotMarker(data);
    if (slot) {
      applyMarker(data, slot);
      golden.state = "hidden";
      golden.slot = slot.slot;
      emit(state, { type: "goldenSpawn", state: "hidden", source: golden.source, slot: slot.slot });
      return { ok: true, pending: false, recovered: true, golden };
    }
    const position = goldenSpot();
    data.golden = { mode: golden.mode, state: "revealed", source: "fallback", x: position.x, y: position.y, z: position.z, noStock: true };
    emit(state, { type: "goldenReveal", mode: golden.mode, source: "fallback", x: position.x, y: position.y, z: position.z });
    return { ok: true, pending: false, revealed: true, golden: data.golden };
  }

  // Called by challenges.js exactly once when data.challenge becomes 3.
  function onChallengeThree(state) {
    const data = asData(state);
    if (!isObject(data)) return { ok: false, reason: "noState" };
    const existing = goldenOf(data);
    if (existing && existing.state !== "claimed") return { ok: true, already: true, golden: existing };
    if (hasNode(data, DETECTOR_NODE)) return ensureDetector(state);
    const golden = { mode: "lastBox", state: "pending", source: "lastBox" };
    data.golden = golden;
    emit(state, { type: "goldenSpawn", state: "pending", source: "lastBox" });
    // Edge case: C3 starts with no unprocessed boxes at all - resolve now so
    // the route can never soft-lock (docs/16 §7).
    if (boxesRemaining(data) <= 0) return assignLastBoxRecovery(state, data, golden);
    return { ok: true, pending: true, golden };
  }

  // Called by state.js when a crate's panel opens. Marks the shallowest inner
  // box (next one to be taken) of an already-open crate.
  function onCrateOpened(state, crate) {
    const data = asData(state);
    const golden = goldenOf(data);
    const index = Math.floor(finiteNumber(crate, -1));
    if (!isObject(data) || !golden) return { ok: false, moved: false };
    if (golden.state === "pending" && golden.mode === "detector") {
      const pile = pileOf(data);
      if (index < 0 || !(pile[index] > 0)) return { ok: false, moved: false };
      return markCrateGolden(state, data, golden, index)
        ? { ok: true, assigned: true, golden }
        : { ok: false, moved: false };
    }
    return { ok: true, assigned: false, golden };
  }

  function tableSlotOfBox(data, boxRecord) {
    const table = tableOf(data);
    for (let slot = 0; slot < table.length; slot += 1) {
      if (table[slot] === boxRecord) return slot;
    }
    return -1;
  }

  function handGoldenBoxExists(data) {
    const hand = handOf(data);
    for (const item of hand) {
      if (item && item.kind === "box" && item.golden === true) return true;
    }
    return false;
  }

  function handGoldenChocolateExists(data) {
    const hand = handOf(data);
    for (const item of hand) {
      if (item && item.kind === "chocolate" && item.golden === true) return true;
    }
    return false;
  }

  // Drops any stale container bookkeeping before the golden moves into a new
  // container (a later onTakeBox from the old crate must not re-mark a box).
  function clearStaleContainerFields(golden) {
    delete golden.crate;
    delete golden.boxIndex;
    delete golden.slot;
    delete golden.stackId;
    delete golden.bit;
    delete golden.held;
  }

  function rememberHandContainer(data, golden, boxRecord) {
    if (isObject(boxRecord)) boxRecord.golden = true;
    const slot = tableSlotOfBox(data, boxRecord);
    if (slot >= 0) golden.slot = slot;
    else golden.held = true;
  }

  // state.js: a manual or automatic box left a crate (boxIndex = pile value
  // AFTER the decrement, 8 -> 7 for the first box; isLastBox = the world had
  // exactly one box BEFORE the take).
  function onTakeBox(state, crate, boxIndex, boxRecord, isLastBox) {
    const data = asData(state);
    const golden = goldenOf(data);
    if (!isObject(data) || !golden || !isObject(boxRecord)) return { ok: false, moved: false };
    const index = Math.floor(finiteNumber(boxIndex, -1));
    if (golden.state === "hidden" && golden.crate !== undefined) {
      const targetCrate = Math.floor(finiteNumber(golden.crate, -1));
      const targetIndex = Math.floor(finiteNumber(golden.boxIndex, -1));
      const sameCrate = targetCrate >= 0 && targetCrate === Math.floor(finiteNumber(crate, -1));
      // The marked inner box is normally the next one taken (index === target);
      // the <= guard keeps the golden alive if a save ever skipped it.
      if (sameCrate && index >= 0 && index <= targetIndex) {
        clearStaleContainerFields(golden);
        rememberHandContainer(data, golden, boxRecord);
        return { ok: true, moved: true, golden };
      }
    }
    if (golden.state === "pending" && golden.mode === "lastBox" && isLastBox === true) {
      clearStaleContainerFields(golden);
      golden.state = "hidden";
      rememberHandContainer(data, golden, boxRecord);
      emit(state, { type: "goldenSpawn", state: "hidden", source: golden.source || "lastBox" });
      return { ok: true, moved: true, assigned: true, golden };
    }
    return { ok: true, moved: false, golden };
  }

  // state.js: takeTableBox moved data.table[slot] into the hand.
  function onTakeTableBox(state, slot, boxRecord) {
    const data = asData(state);
    const golden = goldenOf(data);
    if (!isObject(data) || !golden || golden.state !== "hidden") return { ok: false, moved: false };
    const index = clampSlot(slot);
    if (index >= 0 && golden.slot !== undefined && Number(golden.slot) === index) {
      clearStaleContainerFields(golden);
      rememberHandContainer(data, golden, boxRecord);
      return { ok: true, moved: true, golden };
    }
    return { ok: true, moved: false, golden };
  }

  // state.js: placeBox placed a hand box on data.table[slot].
  function onPlaceBox(state, slot, boxRecord) {
    const data = asData(state);
    const golden = goldenOf(data);
    if (!isObject(data) || !golden || golden.state !== "hidden") return { ok: false, moved: false };
    const index = clampSlot(slot);
    if (index < 0) return { ok: false, moved: false };
    const isGolden = (isObject(boxRecord) && boxRecord.golden === true) || golden.held === true || handGoldenBoxExists(data);
    if (!isGolden) return { ok: true, moved: false, golden };
    clearStaleContainerFields(golden);
    if (isObject(boxRecord)) boxRecord.golden = true;
    golden.slot = index;
    return { ok: true, moved: true, golden };
  }

  // state.js: pourBox poured data.table[slot] into a new fixed stack record.
  function onPourBox(state, slot, stack, count) {
    const data = asData(state);
    const golden = goldenOf(data);
    if (!isObject(data) || !golden || golden.state !== "hidden" || !isObject(stack)) return { ok: false, moved: false };
    const index = clampSlot(slot);
    const ownedSlot = index >= 0 && golden.slot !== undefined && Number(golden.slot) === index;
    const stackMarked = stack.goldenBit !== undefined;
    if (!ownedSlot && !stackMarked) return { ok: true, moved: false, golden };
    const total = Math.max(0, Math.floor(finiteNumber(count, stackCount(stack))));
    const bit = Math.max(0, Math.min(heapBits() - 1, total - 1));
    stack.goldenBit = bit;
    clearStaleContainerFields(golden);
    const stackId = stacksOf(data).indexOf(stack);
    if (stackId >= 0) {
      golden.stackId = stackId;
      golden.bit = bit;
    }
    return { ok: true, moved: true, golden };
  }

  // state.js: pickChocolate moved `bits` from a stack to the hand (hand items
  // are appended in bits order, so the golden bit maps to the same offset).
  function onPick(state, stackId, bits) {
    const data = asData(state);
    const golden = goldenOf(data);
    if (!isObject(data) || !golden || golden.state !== "hidden") return { ok: false, moved: false };
    if (!Array.isArray(bits)) return { ok: false, moved: false };
    const id = Math.floor(finiteNumber(stackId, -1));
    const stack = stacksOf(data)[id];
    // Prefer the live stack marker (survives a normalize that lost the golden
    // bookkeeping fields); fall back to golden.stackId/bit.
    let bit = -1;
    if (stack && Number.isInteger(stack.goldenBit) && stackHasBit(stack.remaining, stack.goldenBit)) {
      bit = Math.floor(stack.goldenBit);
    } else if (golden.stackId !== undefined && golden.bit !== undefined && Math.floor(finiteNumber(golden.stackId, -1)) === id) {
      bit = Math.floor(finiteNumber(golden.bit, -1));
    }
    if (bit < 0) return { ok: true, moved: false, golden };
    const pickedIndex = bits.map((value) => Math.floor(finiteNumber(value, -1))).indexOf(bit);
    if (pickedIndex < 0) return { ok: true, moved: false, golden };
    const hand = handOf(data);
    const base = hand.length - bits.length;
    const item = hand[base + pickedIndex];
    if (!item) return { ok: false, moved: false, golden };
    item.golden = true;
    if (stack && Number(stack.goldenBit) === bit && !stackHasBit(stack.remaining, bit)) delete stack.goldenBit;
    if (stack && Number(stack.goldenBit) === bit) delete stack.goldenBit;
    clearStaleContainerFields(golden);
    golden.held = true;
    return { ok: true, moved: true, golden };
  }

  // state.js: placeChocolates placed the held wrapped/bare chocolates into a
  // stack (merge or new record). A held golden chocolate rides along.
  function onPlaceChocolates(state, target, stack, heldItems) {
    const data = asData(state);
    const golden = goldenOf(data);
    if (!isObject(data) || !golden || golden.state !== "hidden") return { ok: false, moved: false };
    const items = Array.isArray(heldItems) ? heldItems : handOf(data);
    let goldenHeld = golden.held === true;
    for (const item of items) {
      if (item && item.kind === "chocolate" && item.golden === true) {
        goldenHeld = true;
        break;
      }
    }
    let record = isObject(stack) ? stack : null;
    if (!record && isObject(target) && target.stackId !== undefined) {
      record = stacksOf(data)[Math.floor(finiteNumber(target.stackId, -1))] || null;
    }
    const trayTarget = isObject(target) && (target.type === "tray" || target.kind === "tray");
    if (trayTarget) {
      // A tray placement can only carry bare normal chocolates; clear a stale
      // hand marker if the golden was somehow resolved elsewhere.
      if (goldenHeld) delete golden.held;
      return { ok: true, moved: false, golden };
    }
    if (!record) return { ok: false, moved: false, golden };
    if (!goldenHeld && record.goldenBit === undefined) return { ok: true, moved: false, golden };
    const bit = Math.max(0, highestSetBit(record.remaining));
    record.goldenBit = bit;
    clearStaleContainerFields(golden);
    const stackId = stacksOf(data).indexOf(record);
    if (stackId >= 0) {
      golden.stackId = stackId;
      golden.bit = bit;
    }
    return { ok: true, moved: true, golden };
  }

  // state.js: manual unwrap completed. called AFTER normal bare pieces have
  // been placed to tray/hand and the golden item excluded; heldItems is the
  // original held array. The hook only reveals + validates markers.
  function onUnwrapHeld(state, heldItems) {
    const data = asData(state);
    const golden = goldenOf(data);
    if (!isObject(data)) return { revealed: false };
    const items = Array.isArray(heldItems) ? heldItems : [];
    let goldenHeld = false;
    for (const item of items) {
      if (item && item.golden === true) {
        goldenHeld = true;
        break;
      }
    }
    if (!goldenHeld && (!golden || golden.state !== "hidden")) return { revealed: false };
    if (!golden || golden.state === "claimed") return { revealed: false };
    // state.js already removed the held chocolates and excluded the golden item
    // from normal placement: reveal only, never remove another container piece.
    const result = reveal(state, { source: golden.source, skipContainerRemoval: true });
    return { revealed: !!result.ok, golden: result.ok ? data.golden : golden };
  }

  // --------------------------------------------------------------------- //
  // reveal / claim / position / hint                                      //
  // --------------------------------------------------------------------- //
  function reveal(state, options) {
    const data = asData(state);
    if (!isObject(data)) return { ok: false, reason: "noState" };
    const opts = isObject(options) ? options : {};
    const current = goldenOf(data);
    if (current && current.state === "claimed") return { ok: false, reason: "claimed" };
    if (current && current.state === "revealed") {
      const position = positionOf(data) || goldenSpot();
      return {
        ok: true,
        already: true,
        x: position.x,
        y: position.y,
        z: position.z,
        mode: current.mode,
        source: current.source,
      };
    }
    const mode = cleanMode(current && current.mode, data);
    const source = opts.source || (current && current.source) || (mode === "lastBox" ? "lastBox" : "detector");
    // Resolve the presentation point BEFORE the marker/container piece is
    // cleared (a stack/table marker is only valid while its bit/box exists).
    const position = revealPositionFor(data, current, opts);
    if (opts.skipContainerRemoval !== true) removeOneFromContainer(data, current);
    clearMarkerFlags(data);
    const next = { mode, state: "revealed", source, x: position.x, y: position.y, z: position.z };
    if (opts.noStock === true || (current && current.noStock === true)) next.noStock = true;
    data.golden = next;
    emit(state, { type: "goldenReveal", mode, source, x: next.x, y: next.y, z: next.z });
    return { ok: true, revealed: true, x: next.x, y: next.y, z: next.z, mode, source };
  }

  function claim(state) {
    const data = asData(state);
    if (!isObject(data)) return { ok: false, reason: "noState" };
    const golden = goldenOf(data);
    if (!golden) return { ok: false, reason: "noGolden" };
    if (golden.state === "claimed") return { ok: false, reason: "claimed" };
    if (golden.state !== "revealed") return { ok: false, reason: "notRevealed" };
    golden.state = "claimed";
    return {
      ok: true,
      mode: golden.mode,
      source: golden.source,
      elapsedMs: Math.max(0, finiteNumber(data.elapsedMs, 0)),
      chocolates: Math.max(0, Math.floor(finiteNumber(data.chocolatesUnwrapped, 0))),
      crates: Math.max(0, Math.floor(finiteNumber(data.cratesOpened, 0))),
      exported: Math.max(0, Math.floor(finiteNumber(data.chocolatesExported, 0))),
      foil: finiteNumber(data.foil, 0),
    };
  }

  function positionOf(stateOrData) {
    const data = asData(stateOrData);
    const golden = goldenOf(data);
    if (!golden || golden.state !== "revealed") return null;
    const x = Number(golden.x);
    const y = Number(golden.y);
    const z = Number(golden.z);
    if (!Number.isFinite(x) || !Number.isFinite(z)) return goldenSpot();
    return { x, y: Number.isFinite(y) ? y : tableTopY() + 0.05, z };
  }

  function playerPosition(player) {
    if (!isObject(player)) {
      const spot = (T.layout && T.layout.spawn) || {};
      return { x: finiteNumber(spot.x, 0.9), z: finiteNumber(spot.z, -1.9), yaw: finiteNumber(spot.yaw, Math.PI) };
    }
    const position = isObject(player.position) ? player.position : player;
    return {
      x: finiteNumber(position.x, 0.9),
      z: finiteNumber(position.z, -1.9),
      yaw: finiteNumber(player.yaw, finiteNumber(position.yaw, Math.PI)),
    };
  }

  // Target used by the detector: the revealed golden, else the hidden container.
  function detectorTarget(data) {
    const golden = goldenOf(data);
    if (!golden || golden.state === "claimed") return null;
    if (golden.state === "revealed") return positionOf(data);
    const marker = markerFromRecord(data, golden) || heldMarker(data) || slotMarker(data) || findWrappedStackMarker(data);
    if (!marker) return null;
    return positionOfMarker(data, marker);
  }

  // One HUD line of detector guidance (docs/16 §7): 8 screen-relative
  // directions, NEAR within 3 m. Returns null when the detector is not owned.
  function hint(state, player) {
    const data = asData(state);
    if (!isObject(data) || !hasNode(data, DETECTOR_NODE)) return null;
    const golden = goldenOf(data);
    if (golden && golden.state === "claimed") {
      return { available: true, known: false, arrow: "", arrowIndex: -1, bearing: 0, distance: null, range: "", mode: golden.mode, state: "claimed" };
    }
    const eye = playerPosition(player);
    const target = detectorTarget(data);
    if (!target) {
      return {
        available: true,
        known: false,
        arrow: "",
        arrowIndex: -1,
        bearing: 0,
        distance: null,
        range: "FAR",
        mode: golden ? golden.mode : null,
        state: golden ? golden.state : "none",
      };
    }
    const dx = target.x - eye.x;
    const dz = target.z - eye.z;
    const distance = Math.hypot(dx, dz);
    const forwardX = -Math.sin(eye.yaw);
    const forwardZ = -Math.cos(eye.yaw);
    const rightX = Math.cos(eye.yaw);
    const rightZ = -Math.sin(eye.yaw);
    const bearing = Math.atan2(dx * rightX + dz * rightZ, dx * forwardX + dz * forwardZ);
    const arrowIndex = ((Math.round(bearing / (Math.PI / 4)) % 8) + 8) % 8;
    return {
      available: true,
      known: true,
      arrow: ARROWS[arrowIndex],
      arrowIndex,
      bearing,
      distance,
      range: distance <= NEAR_METERS ? "NEAR" : "FAR",
      mode: golden ? golden.mode : null,
      state: golden ? golden.state : "hidden",
      x: target.x,
      z: target.z,
    };
  }

  function stateOf(stateOrData) {
    const data = asData(stateOrData);
    const golden = goldenOf(data);
    if (!golden) return null;
    return { mode: golden.mode, state: golden.state, source: golden.source };
  }

  GW.core.golden = {
    normalize,
    ensureDetector,
    onChallengeThree,
    onCrateOpened,
    onTakeBox,
    onTakeTableBox,
    onPlaceBox,
    onPourBox,
    onPick,
    onPlaceChocolates,
    onUnwrapHeld,
    reveal,
    claim,
    positionOf,
    hint,
    stateOf,
    goldenSpot,
    tableTopY,
    detectorOwned,
    detectorTarget,
    markerFromRecord,
    collectMarkers,
    clearMarkerFlags,
    DETECTOR_NODE,
    ARROWS,
    NEAR_METERS,
  };
})();
