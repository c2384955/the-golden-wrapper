/* OWNER: rules-dev - pure crosshair hit classification / pick policy (v0.7.2).
 *
 * Contract docs/12 section 5: interaction walks the nearest-first raycast hits
 * and asks this pure module which hit wins:
 *   - the FIRST hit that classifies as "target" is adopted;
 *   - the FIRST hit that classifies as "blocker" stops the walk (no target);
 *   - "ignore" hits are skipped (stale / flying / pouring-heap instances).
 *
 * No THREE / DOM / window: hits are plain objects supplied by interaction and
 * every rig mapping is either already resolved on the hit or passed through a
 * pure callback on `ctx`.
 *
 * Hit shape (all optional except `type`; nearest-first list):
 *   { type, instanceId, distance, index, crateIndex, boxIndex, slot, bit,
 *     padSlot, nodeId, exposed, crateOpen, occluderType, userData, object, point }
 *
 * Mappings resolve in order: hit field -> hit.userData field -> ctx callback ->
 * GW.core.pile/data fallback.
 *
 * Context shape (all optional):
 *   { state, data, derived, hand, handCount, handCapacity,
 *     pileCount(slot), pileHasBit(slot,bit), padHasSlot(padSlot),
 *     isExposed(index), isCrateOpen(index), isSlotPouring(slot),
 *     pouring: [slot,...] | {slot:true,...}, has(nodeId), phase }
 *
 * Result shape:
 *   { verdict: "target"|"blocker"|"ignore", kind: same string, target: bool,
 *     type, reason, action,
 *     crateIndex, boxIndex, slot, bit, padSlot, nodeId, occluderType }
 *
 * pick(hits, ctx) result:
 *   { verdict: "target"|"blocked"|"none", kind, index, hit, target, blocked,
 *     blockedBy, occluderType, result }
 */
/* Pure rules: no THREE / DOM / browser globals. Attaches to globalThis.GW. */
(() => {
  const GW = globalThis.GW;
  GW.core = GW.core || {};

  const TARGET = "target";
  const BLOCKER = "blocker";
  const IGNORE = "ignore";
  const BLOCKED = "blocked";
  const NONE = "none";

  const HEAP_HEX_CHARS = 15;
  const NIBBLE_POPCOUNT = [0, 1, 1, 2, 1, 2, 2, 3, 1, 2, 2, 3, 2, 3, 3, 4];

  function isObject(value) {
    return !!value && typeof value === "object";
  }

  function toInt(value, fallback) {
    const number = Math.floor(Number(value));
    return Number.isFinite(number) ? number : fallback;
  }

  function valueOf(hit, key) {
    if (!isObject(hit)) return undefined;
    if (hit[key] !== undefined && hit[key] !== null) return hit[key];
    const userData = isObject(hit.userData) ? hit.userData : hit.object && hit.object.userData;
    if (isObject(userData) && userData[key] !== undefined && userData[key] !== null) return userData[key];
    return undefined;
  }

  function callOr(fn, fallback, args) {
    if (typeof fn !== "function") return fallback;
    try {
      return fn.apply(null, args || []);
    } catch (error) {
      return fallback;
    }
  }

  function dataOf(ctx) {
    if (!isObject(ctx)) return null;
    if (isObject(ctx.data)) return ctx.data;
    if (isObject(ctx.state)) {
      if (isObject(ctx.state.data)) return ctx.state.data;
      return ctx.state;
    }
    // A bare data snapshot may be passed directly as the context.
    if (Array.isArray(ctx.pile) || Array.isArray(ctx.table) || Array.isArray(ctx.tablePiles)) return ctx;
    return null;
  }

  function typeOf(hit) {
    if (!isObject(hit)) return "";
    if (typeof hit.type === "string" && hit.type) return hit.type;
    const userData = isObject(hit.userData) ? hit.userData : hit.object && hit.object.userData;
    return userData && typeof userData.type === "string" ? userData.type : "";
  }

  function userDataOf(hit) {
    if (!isObject(hit)) return {};
    if (isObject(hit.userData)) return hit.userData;
    if (isObject(hit.node && hit.node.userData)) return hit.node.userData;
    if (isObject(hit.object && hit.object.userData)) return hit.object.userData;
    return {};
  }

  function occluderTypeOf(hit) {
    const direct = valueOf(hit, "occluderType");
    if (typeof direct === "string" && direct) return direct;
    const flag = valueOf(hit, "occluder");
    return typeof flag === "string" && flag ? flag : "occluder";
  }

  // ------------------------------------------------------------------- //
  // 60-bit heap helpers (fallback when ctx/state.js do not provide them)  //
  // ------------------------------------------------------------------- //
  function normalizeBits(raw) {
    if (typeof raw !== "string") return "";
    let text = raw.trim().toLowerCase();
    if (!/^[0-9a-f]+$/.test(text)) return "";
    if (text.length > HEAP_HEX_CHARS) text = text.slice(text.length - HEAP_HEX_CHARS);
    return text.padStart(HEAP_HEX_CHARS, "0");
  }

  function popcount(bits) {
    if (typeof bits !== "string" || !bits) return 0;
    let total = 0;
    for (let i = 0; i < bits.length; i += 1) {
      const value = parseInt(bits[i], 16);
      total += Number.isFinite(value) ? NIBBLE_POPCOUNT[value] : 0;
    }
    return total;
  }

  function hasBit(bits, bit) {
    if (typeof bits !== "string" || !bits) return false;
    if (!Number.isInteger(bit) || bit < 0) return false;
    const hexIndex = bits.length - 1 - Math.floor(bit / 4);
    if (hexIndex < 0 || hexIndex >= bits.length) return false;
    const value = parseInt(bits[hexIndex], 16);
    return ((value >> bit % 4) & 1) === 1;
  }

  function tablePilesOf(ctx, data) {
    if (Array.isArray(ctx && ctx.tablePiles)) return ctx.tablePiles;
    if (data && Array.isArray(data.tablePiles)) return data.tablePiles;
    return null;
  }

  function padSlotsOf(ctx, data) {
    if (isObject(ctx) && Array.isArray(ctx.padSlots)) return ctx.padSlots;
    const pad = isObject(ctx) && isObject(ctx.tearPad) ? ctx.tearPad : data && data.tearPad;
    if (isObject(pad) && Array.isArray(pad.slots)) return pad.slots;
    return null;
  }

  // ------------------------------------------------------------------- //
  // Resolution helpers                                                  //
  // ------------------------------------------------------------------- //
  function resolveCrateIndex(hit, ctx) {
    const direct = toInt(valueOf(hit, "crateIndex"), -1);
    if (direct >= 0) return direct;
    const mapped = callOr(ctx && ctx.crateIndexFromInstance, undefined, [hit && hit.instanceId]);
    return toInt(mapped, -1);
  }

  function resolveOpenBoxIndex(hit, ctx) {
    const crateIndex = toInt(valueOf(hit, "crateIndex"), -1);
    const boxIndex = toInt(valueOf(hit, "boxIndex"), -1);
    if (crateIndex >= 0 && boxIndex >= 0) return { crateIndex, boxIndex };
    if (hit && Number.isInteger(hit.instanceId) && hit.instanceId >= 0) {
      const mapped = callOr(ctx && ctx.boxFromOpenInstance, null, [hit.instanceId]);
      if (isObject(mapped)) {
        return {
          crateIndex: toInt(mapped.crateIndex, -1),
          boxIndex: toInt(mapped.boxIndex, -1),
        };
      }
    }
    return { crateIndex, boxIndex };
  }

  function resolvePileTarget(hit, ctx) {
    const slot = toInt(valueOf(hit, "slot"), -1);
    const bit = toInt(valueOf(hit, "bit"), -1);
    if (slot >= 0 && bit >= 0) return { slot, bit };
    if (hit && Number.isInteger(hit.instanceId) && hit.instanceId >= 0) {
      const mapped = callOr(ctx && ctx.pileFromInstance, null, [hit.instanceId]);
      if (isObject(mapped)) return { slot: toInt(mapped.slot, -1), bit: toInt(mapped.bit, -1) };
    }
    return { slot, bit };
  }

  function resolvePadSlot(hit, ctx) {
    const direct = toInt(valueOf(hit, "padSlot"), -1);
    if (direct >= 0) return direct;
    if (hit && Number.isInteger(hit.instanceId) && hit.instanceId >= 0) {
      return toInt(callOr(ctx && ctx.padSlotFromInstance, -1, [hit.instanceId]), -1);
    }
    return -1;
  }

  function resolveHandCount(ctx) {
    if (!isObject(ctx)) return 0;
    if (Number.isInteger(ctx.handCount)) return ctx.handCount;
    if (Array.isArray(ctx.hand)) return ctx.hand.length;
    if (isObject(ctx.derived) && Number.isInteger(ctx.derived.handCount)) return ctx.derived.handCount;
    const data = dataOf(ctx);
    return data && Array.isArray(data.hand) ? data.hand.length : 0;
  }

  function isCrateExposed(index, hit, ctx) {
    const flag = valueOf(hit, "exposed");
    if (typeof flag === "boolean") return flag;
    const fromContext = callOr(ctx && ctx.isExposed, undefined, [index]);
    if (typeof fromContext === "boolean") return fromContext;
    if (GW.core.pile && typeof GW.core.pile.isExposed === "function") {
      const data = dataOf(ctx);
      if (data) return !!GW.core.pile.isExposed(data, index);
    }
    return false;
  }

  function isCrateOpenByIndex(index, hit, ctx) {
    const flag = valueOf(hit, "crateOpen");
    if (typeof flag === "boolean") return flag;
    const fromContext = callOr(ctx && ctx.isCrateOpen, undefined, [index]);
    if (typeof fromContext === "boolean") return fromContext;
    const data = dataOf(ctx);
    if (data && Array.isArray(data.openCrates)) return data.openCrates.indexOf(index) >= 0;
    return false;
  }

  function isPouringSlot(slot, ctx) {
    const fromContext = callOr(ctx && ctx.isSlotPouring, undefined, [slot]);
    if (typeof fromContext === "boolean") return fromContext;
    if (isObject(ctx)) {
      if (Array.isArray(ctx.pouring)) return ctx.pouring.indexOf(slot) >= 0;
      if (isObject(ctx.pouring)) return ctx.pouring[slot] === true || ctx.pouring[String(slot)] === true;
    }
    return false;
  }

  function pileHasBitAt(slot, bit, ctx, data) {
    const fromContext = callOr(ctx && ctx.pileHasBit, undefined, [slot, bit]);
    if (typeof fromContext === "boolean") return fromContext;
    const piles = tablePilesOf(ctx, data);
    if (!piles) return false;
    const pile = piles[slot];
    return isObject(pile) && hasBit(normalizeBits(pile.remaining), bit);
  }

  function pileCountAt(slot, ctx, data) {
    if (isObject(ctx)) {
      if (typeof ctx.pileCount === "function") {
        const value = callOr(ctx.pileCount, undefined, [slot]);
        if (Number.isFinite(Number(value))) return Math.max(0, Math.floor(Number(value)));
      }
      if (Array.isArray(ctx.piles) && Number.isFinite(Number(ctx.piles[slot]))) {
        return Math.max(0, Math.floor(Number(ctx.piles[slot])));
      }
    }
    const piles = tablePilesOf(ctx, data);
    if (!piles) return 0;
    const pile = piles[slot];
    return isObject(pile) ? popcount(normalizeBits(pile.remaining)) : 0;
  }

  function padHasSlot(padSlot, ctx, data) {
    const fromContext = callOr(ctx && ctx.padHasSlot, undefined, [padSlot]);
    if (typeof fromContext === "boolean") return fromContext;
    const slots = padSlotsOf(ctx, data);
    return Array.isArray(slots) ? slots.indexOf(padSlot) >= 0 : false;
  }

  // ------------------------------------------------------------------- //
  // classify / pick                                                     //
  // ------------------------------------------------------------------- //
  function baseResult(type) {
    return {
      verdict: IGNORE,
      kind: IGNORE,
      target: false,
      type: type || "",
      reason: "",
      action: "",
      crateIndex: -1,
      boxIndex: -1,
      slot: -1,
      bit: -1,
      padSlot: -1,
      nodeId: null,
      occluderType: "",
    };
  }

  function setTarget(result, action) {
    result.verdict = result.kind = TARGET;
    result.target = true;
    result.reason = "ok";
    result.action = action || "";
    return result;
  }

  function setBlocker(result, reason) {
    result.verdict = result.kind = BLOCKER;
    result.target = false;
    result.reason = reason || "";
    return result;
  }

  function setIgnore(result, reason) {
    result.verdict = result.kind = IGNORE;
    result.target = false;
    result.reason = reason || "";
    return result;
  }

  function classify(hit, ctx) {
    const type = typeOf(hit);
    const result = baseResult(type);
    const data = dataOf(ctx);
    switch (type) {
      case "crate-pile": {
        const crateIndex = resolveCrateIndex(hit, ctx);
        result.crateIndex = crateIndex;
        if (crateIndex < 0) return setBlocker(result, "badMapping");
        if (!isCrateExposed(crateIndex, hit, ctx)) return setBlocker(result, "notExposed");
        if (isCrateOpenByIndex(crateIndex, hit, ctx)) return setBlocker(result, "crateOpen");
        const pile = data && Array.isArray(data.pile) ? data.pile : null;
        const boxes = pile ? Math.max(0, Math.floor(Number(pile[crateIndex]) || 0)) : 0;
        if (boxes <= 0) return setBlocker(result, "crateEmpty");
        return setTarget(result, "pry");
      }
      case "crate-box": {
        const mapped = resolveOpenBoxIndex(hit, ctx);
        result.crateIndex = mapped.crateIndex;
        result.boxIndex = mapped.boxIndex;
        if (mapped.crateIndex < 0 || mapped.boxIndex < 0) return setBlocker(result, "badMapping");
        const open = isCrateOpenByIndex(mapped.crateIndex, hit, ctx);
        const pile = data && Array.isArray(data.pile) ? data.pile : null;
        const boxes = pile ? Math.max(0, Math.floor(Number(pile[mapped.crateIndex]) || 0)) : 0;
        if (!open) return setBlocker(result, "crateClosed");
        if (!(boxes > mapped.boxIndex)) return setBlocker(result, "boxEmpty");
        return setTarget(result, "takeBox");
      }
      case "table-box": {
        const slot = toInt(valueOf(hit, "slot"), -1);
        result.slot = slot;
        if (slot < 0) return setBlocker(result, "badSlot");
        const table = data && Array.isArray(data.table) ? data.table : null;
        const box = table ? table[slot] : null;
        if (!isObject(box) || box.open === true) return setBlocker(result, "noClosedBox");
        return setTarget(result, "pour");
      }
      case "pile-chocolate": {
        const target = resolvePileTarget(hit, ctx);
        result.slot = target.slot;
        result.bit = target.bit;
        if (target.slot < 0 || target.bit < 0) return setIgnore(result, "badMapping");
        if (isPouringSlot(target.slot, ctx)) return setIgnore(result, "pouring");
        if (!pileHasBitAt(target.slot, target.bit, ctx, data)) return setIgnore(result, "emptyBit");
        return setTarget(result, "drag");
      }
      case "wrapped-chocolate": {
        const padSlot = resolvePadSlot(hit, ctx);
        result.padSlot = padSlot;
        if (padSlot < 0) return setIgnore(result, "badMapping");
        if (!padHasSlot(padSlot, ctx, data)) return setIgnore(result, "stalePad");
        return setTarget(result, "unwrap");
      }
      case "tear-pad":
        return setTarget(result, "dropPad");
      case "tray":
        return setTarget(result, "tray");
      case "press":
        return setTarget(result, "press");
      case "golden":
        return setTarget(result, "golden");
      case "tech-board": {
        result.nodeId = valueOf(hit, "nodeId") || null;
        return setTarget(result, "buy");
      }
      case "table": {
        if (resolveHandCount(ctx) > 0) return setTarget(result, "placeBox");
        return setBlocker(result, "handEmpty");
      }
      case "occluder": {
        result.occluderType = occluderTypeOf(hit);
        return setBlocker(result, "occluder");
      }
      default:
        return setIgnore(result, "unknownType");
    }
  }

  function pick(hits, ctx) {
    if (!Array.isArray(hits) || hits.length === 0) return noneResult();
    for (let index = 0; index < hits.length; index += 1) {
      const hit = hits[index];
      if (!isObject(hit)) continue;
      const result = classify(hit, ctx);
      if (result.verdict === TARGET) {
        return {
          verdict: TARGET,
          kind: TARGET,
          index,
          hit,
          target: result,
          result,
          blocked: false,
          blockedBy: null,
          occluderType: "",
        };
      }
      if (result.verdict === BLOCKER) {
        return {
          verdict: BLOCKED,
          kind: BLOCKED,
          index,
          hit,
          target: null,
          result,
          blocked: true,
          blockedBy: result,
          occluderType: result.occluderType || result.type,
        };
      }
    }
    return noneResult();
  }

  function noneResult() {
    return {
      verdict: NONE,
      kind: NONE,
      index: -1,
      hit: null,
      target: null,
      result: null,
      blocked: false,
      blockedBy: null,
      occluderType: "",
    };
  }

  // Debug helper: classify every hit (interaction uses this for hitOrder logs).
  function classifyAll(hits, ctx) {
    if (!Array.isArray(hits)) return [];
    return hits.map((hit) => classify(hit, ctx));
  }

  GW.core.select = {
    TARGET,
    BLOCKER,
    IGNORE,
    BLOCKED,
    NONE,
    classify,
    pick,
    classifyAll,
    // exposed for tests/tools; keeps the policy testable without meshes
    helpers: { typeOf, dataOf, normalizeBits, popcount, hasBit },
  };
})();
