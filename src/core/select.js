/* OWNER: core-rules (rules) - pure crosshair hit classification / pick policy
 * (v0.7.6).
 *
 * Contract docs/16 §7/§9.4: interaction walks the nearest-first raycast hits
 * and asks this pure module which hit wins:
 *   - the FIRST hit that classifies as "target" is adopted;
 *   - the FIRST hit that classifies as "blocker" stops the walk (no target),
 *     EXCEPT the shell same-crate lookahead below;
 *   - "ignore" hits are skipped (stale / pouring / invalid-proxy instances).
 *
 * v0.7.6 fix (docs/19 §5.1/§5.2): a crate holds 8 physical box slots but
 * data.pile[crate] is only the remaining box COUNT, not a high-water slot
 * index. The old `boxes > boxIndex` rule therefore hid rear slots once the
 * front slots were taken (a crate with 6 boxes left still has slots 6,7). A
 * "crate-box" hit now prefers the rig's real slot-presence callback
 * ctx.isCrateBoxPresent(crateIndex, boxIndex) when the caller supplies it, so
 * every remaining slot stays takeable; without the callback the old count
 * heuristic stays as the backwards-compatible fallback for pure/unit callers.
 *
 * v0.7.4 types: crate-pile, crate-box, table-box (long-hold pour), table-stack,
 * tray, conveyor (the SHORT belt / window), golden (only while revealed),
 * detector (the fixed desk prop: prompt-only, no left-click action), tech-board,
 * table, occluder. Removed: tear-pad, wrapped-chocolate, press, pile-chocolate.
 *
 * Shell lookahead (docs/14 §6): when the nearest hit is the open-shell occluder
 * of crate C, and a later crate-box proxy of the SAME crate C classifies as a
 * target within the lookahead window, that box wins (the legacy fake-shell fix
 * for "right-click always picks the inner crate instead of the box inside the
 * opened crate"). v0.7.6 (docs/19 §5.1) makes the open crate REAL: a solid
 * back/side shell must never be transparent to a box behind it (the "透视"
 * complaint), so pick() runs the lookahead only when ctx.shellLookahead is not
 * explicitly false. Absent flag = legacy true for pure/unit callers and
 * backward compatibility; production interaction passes shellLookahead:false.
 *
 * No THREE / DOM / window: hits are plain objects supplied by interaction and
 * every rig mapping is either already resolved on the hit or passed through a
 * pure callback on `ctx`.
 *
 * Hit shape (all optional except `type`; nearest-first list):
 *   { type, instanceId, distance, index, crateIndex, boxIndex, slot, stackId,
 *     nodeId, exposed, crateOpen, occluderType, userData, object, point }
 *
 * Context shape (all optional):
 *   { state, data, derived, hand, handCount, handItems, handCapacity,
 *     trayUnlocked, trayCount, golden: {state}, goldenRevealed,
 *     stackCount(stackId), stackExists(stackId), stackAt(stackId),
 *     isExposed(index), isCrateOpen(index), isCrateBoxPresent(crateIndex, boxIndex),
 *     isSlotPouring(slot), pouring,
 *     shellLookahead (boolean: false disables the legacy shell through-lookahead,
 *                     absent/true keeps it; production passes false),
 *     crateIndexFromInstance(id), boxFromOpenInstance(id),
 *     stackFromInstance(id), detectorAvailable(), has(nodeId), phase }
 *
 * Result shape:
 *   { verdict: "target"|"blocker"|"ignore", kind: same string, target: bool,
 *     type, reason, action, crateIndex, boxIndex, slot, stackId, nodeId,
 *     occluderType }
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
  const SHELL_LOOKAHEAD = 12;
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
    if (Array.isArray(ctx.pile) || Array.isArray(ctx.table) || Array.isArray(ctx.stacks)) return ctx;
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

  // ------------------------------------------------------------------- //
  // resolution helpers                                                  //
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
        return { crateIndex: toInt(mapped.crateIndex, -1), boxIndex: toInt(mapped.boxIndex, -1) };
      }
    }
    return { crateIndex, boxIndex };
  }

  function resolveStackId(hit, ctx) {
    const direct = toInt(valueOf(hit, "stackId"), -1);
    if (direct >= 0) return direct;
    if (hit && Number.isInteger(hit.instanceId) && hit.instanceId >= 0) {
      const mapped = callOr(ctx && ctx.stackFromInstance, undefined, [hit.instanceId]);
      if (isObject(mapped)) return toInt(mapped.stackId, -1);
      return toInt(mapped, -1);
    }
    return -1;
  }

  function resolveHandCount(ctx) {
    if (!isObject(ctx)) return 0;
    if (Number.isInteger(ctx.handCount)) return ctx.handCount;
    if (Array.isArray(ctx.handItems)) return ctx.handItems.length;
    if (Array.isArray(ctx.hand)) {
      return ctx.hand.length;
    }
    if (isObject(ctx.derived) && Number.isInteger(ctx.derived.handCount)) return ctx.derived.handCount;
    const data = dataOf(ctx);
    return data && Array.isArray(data.hand) ? data.hand.length : 0;
  }

  function trayUnlocked(ctx, data) {
    if (isObject(ctx)) {
      if (typeof ctx.trayUnlocked === "boolean") return ctx.trayUnlocked;
      if (typeof ctx.has === "function" && ctx.has("t1-tray")) return true;
      if (isObject(ctx.derived) && typeof ctx.derived.trayUnlocked === "boolean") return ctx.derived.trayUnlocked;
    }
    return !!(data && Array.isArray(data.nodes) && data.nodes.indexOf("t1-tray") >= 0);
  }

  function stackInfo(stackId, ctx, data) {
    if (isObject(ctx)) {
      if (typeof ctx.stackAt === "function") {
        const found = callOr(ctx.stackAt, null, [stackId]);
        if (found && isObject(found)) return found;
      }
      if (Array.isArray(ctx.stacks)) {
        const record = ctx.stacks[stackId];
        if (isObject(record)) return record;
      }
    }
    if (data && Array.isArray(data.stacks)) {
      const record = data.stacks[stackId];
      if (isObject(record)) return record;
    }
    return null;
  }

  function stackExistsAt(stackId, ctx, data) {
    if (stackId < 0) return false;
    if (isObject(ctx) && typeof ctx.stackExists === "function") {
      return !!callOr(ctx.stackExists, false, [stackId]);
    }
    return !!stackInfo(stackId, ctx, data);
  }

  function stackCountAt(stackId, ctx, data) {
    if (isObject(ctx)) {
      if (typeof ctx.stackCount === "function") {
        const value = callOr(ctx.stackCount, undefined, [stackId]);
        if (Number.isFinite(Number(value))) return Math.max(0, Math.floor(Number(value)));
      }
      if (Array.isArray(ctx.stackCounts) && Number.isFinite(Number(ctx.stackCounts[stackId]))) {
        return Math.max(0, Math.floor(Number(ctx.stackCounts[stackId])));
      }
    }
    const record = stackInfo(stackId, ctx, data);
    if (!record) return 0;
    return popcount(normalizeBits(record.remaining));
  }

  function isCrateExposed(index, hit, ctx) {
    const flag = valueOf(hit, "exposed");
    if (typeof flag === "boolean") return flag;
    const fromContext = callOr(ctx && ctx.isExposed, undefined, [index]);
    if (typeof fromContext === "boolean") return fromContext;
    if (GW.core.isExposed) {
      const data = dataOf(ctx);
      if (data) return !!GW.core.isExposed(data, index);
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

  function goldenRevealed(ctx, data) {
    if (isObject(ctx)) {
      if (typeof ctx.goldenRevealed === "function") return !!callOr(ctx.goldenRevealed, false, []);
      if (typeof ctx.goldenRevealed === "boolean") return ctx.goldenRevealed;
      if (isObject(ctx.golden)) {
        if (typeof ctx.golden.state === "string") return ctx.golden.state === "revealed";
        if (typeof ctx.golden.revealed === "boolean") return ctx.golden.revealed;
      }
      // v0.7.3 compatibility for callers that still pass a boolean callback.
      if (typeof ctx.goldenSpawned === "function") return !!callOr(ctx.goldenSpawned, false, []);
      if (typeof ctx.goldenSpawned === "boolean") return ctx.goldenSpawned;
    }
    if (isObject(data) && isObject(data.golden) && typeof data.golden.state === "string") {
      return data.golden.state === "revealed";
    }
    return false;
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
      stackId: -1,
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
        const pile = data && Array.isArray(data.pile) ? data.pile : null;
        const boxes = pile ? Math.max(0, Math.floor(Number(pile[crateIndex]) || 0)) : 0;
        if (boxes <= 0) return setBlocker(result, "crateEmpty");
        if (!isCrateExposed(crateIndex, hit, ctx)) return setBlocker(result, "notExposed");
        if (isCrateOpenByIndex(crateIndex, hit, ctx)) return setBlocker(result, "crateOpen");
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
        // docs/19 §5.1: `boxes` is a COUNT, not a high-water slot index. Prefer
        // the rig's physical-slot truth; only fall back to the old count rule
        // when the callback is absent (or returns undefined/null) so pure
        // callers and older tests keep working.
        const present = isObject(ctx) && typeof ctx.isCrateBoxPresent === "function"
          ? callOr(ctx.isCrateBoxPresent, null, [mapped.crateIndex, mapped.boxIndex])
          : null;
        if (present === false) return setBlocker(result, "boxEmpty");
        if (present === true) return setTarget(result, "takeBox");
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
      case "table-stack": {
        const stackId = resolveStackId(hit, ctx);
        result.stackId = stackId;
        if (stackId < 0) return setIgnore(result, "badMapping");
        const record = stackInfo(stackId, ctx, data);
        if (!record) return setIgnore(result, "staleStack");
        const slot = toInt(toInt(valueOf(hit, "slot"), -1) >= 0 ? valueOf(hit, "slot") : record.slot, -1);
        result.slot = slot;
        if (isPouringSlot(slot, ctx)) return setIgnore(result, "pouring");
        if (stackCountAt(stackId, ctx, data) <= 0) return setIgnore(result, "emptyStack");
        return setTarget(result, "pick");
      }
      case "tray":
        if (!trayUnlocked(ctx, data)) return setIgnore(result, "locked");
        return setTarget(result, "tray");
      case "conveyor":
        // Short belt + east window: right-click sends bare chocolates, the
        // player never docks the tray here any more (docs/16 §3/§9.4).
        return setTarget(result, "deposit");
      case "detector": {
        // Fixed brass detector on the table: prompt-only target (magic owns the
        // mesh and getDetectorHint); there is no left-click action.
        if (isObject(ctx) && typeof ctx.detectorAvailable === "function" && !callOr(ctx.detectorAvailable, true, [])) {
          return setIgnore(result, "locked");
        }
        return setTarget(result, "detector");
      }
      case "golden": {
        if (!goldenRevealed(ctx, data)) return setIgnore(result, "notRevealed");
        return setTarget(result, "golden");
      }
      case "tech-board": {
        result.nodeId = valueOf(hit, "nodeId") || null;
        return setTarget(result, "buy");
      }
      case "table": {
        if (resolveHandCount(ctx) > 0) return setTarget(result, "place");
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

  function isShellBlocker(hit, result) {
    if (!result || result.verdict !== BLOCKER) return false;
    if (result.type !== "occluder") return false;
    return occluderTypeOf(hit) === "shell";
  }

  // v0.7.6 (docs/19 §5.1): the open crate now has a real solid shell, so
  // production must not look a box through a wall. The flag is opt-out only:
  // absent/true keeps the legacy lookahead (pure/unit callers), false blocks.
  function shellLookaheadEnabled(ctx) {
    return !(isObject(ctx) && ctx.shellLookahead === false);
  }

  // docs/14 §6: a shell hit does not stop the walk while a same-crate box proxy
  // is still ahead in the window; otherwise the shell keeps occluding.
  function shellLookaheadIndex(hits, startIndex, hit, ctx) {
    const crateIndex = resolveCrateIndex(hit, ctx);
    if (crateIndex < 0) return -1;
    const end = Math.min(hits.length, startIndex + 1 + SHELL_LOOKAHEAD);
    for (let index = startIndex + 1; index < end; index += 1) {
      const candidate = hits[index];
      if (!isObject(candidate)) continue;
      if (typeOf(candidate) !== "crate-box") continue;
      const mapped = resolveOpenBoxIndex(candidate, ctx);
      if (mapped.crateIndex !== crateIndex || mapped.boxIndex < 0) continue;
      const classified = classify(candidate, ctx);
      if (classified.verdict === TARGET) return index;
    }
    return -1;
  }

  function targetResult(index, hit, result) {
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

  function blockedResult(index, hit, result) {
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

  function pick(hits, ctx) {
    if (!Array.isArray(hits) || hits.length === 0) return noneResult();
    for (let index = 0; index < hits.length; index += 1) {
      const hit = hits[index];
      if (!isObject(hit)) continue;
      const result = classify(hit, ctx);
      if (result.verdict === TARGET) return targetResult(index, hit, result);
      if (result.verdict === BLOCKER) {
        if (shellLookaheadEnabled(ctx) && isShellBlocker(hit, result)) {
          const boxIndex = shellLookaheadIndex(hits, index, hit, ctx);
          if (boxIndex >= 0) {
            const boxHit = hits[boxIndex];
            return targetResult(boxIndex, boxHit, classify(boxHit, ctx));
          }
        }
        return blockedResult(index, hit, result);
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
    SHELL_LOOKAHEAD,
    classify,
    pick,
    classifyAll,
    // exposed for tests/tools; keeps the policy testable without meshes
    helpers: { typeOf, dataOf, normalizeBits, popcount, hasBit, resolveStackId, resolveOpenBoxIndex, resolveCrateIndex, goldenRevealed },
  };
})();
