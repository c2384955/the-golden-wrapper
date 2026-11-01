/* OWNER: auto-rules - the v0.7.7 magic automatic line (docs/16 §6, docs/20 §2,
 * save v6).
 *
 * Three stages against the SAME real inventory as the player:
 *   1 auto-pry   (t2-auto-pry,   3000 ms): open an exposed crate + move one box
 *                to a free table slot (state.autoTakeBoxToTable).
 *   2 auto-unwrap(t2-auto-unwrap,  380 ms/piece): the v0.7.7 "invisible player"
 *                flow - POUR the selected normal closed table box with the real
 *                manual primitive (state.pourBox -> fixed wrapped heap), then
 *                take one chocolate at a time from that heap top
 *                (state.autoUnwrapStackPiece, +1 FOIL + chocolatesUnwrapped).
 *                The box is never opened to show its contents; a golden
 *                box/heap is never poured or unwrapped (docs/20 §3 protection).
 *   3 auto-export(t2-auto-export,  420 ms/piece): send one bare chocolate from a
 *                bare stack/tray to the window (state.autoExportPiece, +1 FOIL).
 * Only ONE box is on the line at a time; stages 2 and 3 run concurrently.
 * Everything is committed atomically at tick decision points, so the player
 * can steal any box/heap between ticks: the next tick revalidates and cancels
 * (no duplicated or swallowed chocolate, no FOIL lost or double-paid).
 *
 * Runtime (never serialized): state.auto = {stage1Acc, unwrapAcc, exportAcc,
 * job, lastReason, completedBoxes}. data.automation = {jobs, reservations}
 * persists only committed targets: the stage-2 job is
 * {stage:2, slot, phase:"pour"|"unwrap", stackId} (nested shape evolved in
 * v0.7.7 while save v6 stays v6; an old v0.7.4/v0.7.6 {stage:2,slot} job is
 * read as a "pour" for the box at that slot, otherwise dropped and reselected).
 *
 * Events emitted here: automationStarted, autoPryDone, autoBoxPlaced, autoPaused,
 * autoPourBox (boot plays the rig pour animation; core already committed the
 * data). State primitives emit autoUnwrapPiece / autoExportPiece + inventory
 * events.
 *
 * No THREE / DOM / browser globals. Attaches to globalThis.GW.
 */
(() => {
  const GW = globalThis.GW;
  GW.core = GW.core || {};
  const T = GW.TUNING || {};
  const TIMINGS = T.timings || {};

  const PRY_NODE = "t2-auto-pry";
  const UNWRAP_NODE = "t2-auto-unwrap";
  const EXPORT_NODE = "t2-auto-export";
  const TABLE_SLOTS = 5;

  const STAGE1_MS = nonNegative(TIMINGS.autoStage1Ms, 3000);
  const UNWRAP_MS = nonNegative(TIMINGS.autoUnwrapMs, 380);
  const EXPORT_MS = nonNegative(TIMINGS.autoExportMs, 420);
  const POUR_MS = nonNegative(TIMINGS.pourMs, 1400);
  const SUGAR_AUTO_MULT = nonNegative(T.sugarAutoMult, 1.25);
  // docs/20 §2.2: the pour wait scales with the MANUAL sugar multiplier (the
  // rig pour animation is the player's own pour), not the automation one.
  const SUGAR_ACTION_MULT = nonNegative(T.sugarActionMult, 1.6);
  const MAX_STEPS_PER_TICK = 3;

  function nonNegative(value, fallback) {
    const number = Number(value);
    if (!Number.isFinite(number) || number < 0) return fallback;
    return number;
  }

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
    if (!state || typeof state !== "object" || !state.data) return null;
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

  function tableOf(data) {
    return data && Array.isArray(data.table) ? data.table : [];
  }

  function stacksOf(data) {
    return data && Array.isArray(data.stacks) ? data.stacks : [];
  }

  function stackAt(data, stackId) {
    const stacks = stacksOf(data);
    const index = Math.floor(finiteNumber(stackId, -1));
    if (!Number.isInteger(index) || index < 0 || index >= stacks.length) return null;
    return stacks[index] || null;
  }

  function pileOf(data) {
    return data && Array.isArray(data.pile) ? data.pile : [];
  }

  function handOf(data) {
    return data && Array.isArray(data.hand) ? data.hand : [];
  }

  function boxesRemainingInWorld(data) {
    if (typeof GW.core.boxesRemainingInWorld === "function") {
      return Math.max(0, Math.floor(finiteNumber(GW.core.boxesRemainingInWorld(data), 0)));
    }
    let total = 0;
    for (const value of pileOf(data)) total += Math.max(0, Math.floor(finiteNumber(value, 0)));
    for (const item of handOf(data)) {
      if (item && item.kind === "box") total += 1;
    }
    for (const box of tableOf(data)) if (box) total += 1;
    return total;
  }

  function trayInfo(data) {
    if (!data || !data.tray) return { count: 0, capacity: 0, unlocked: false };
    // v0.7.6 (docs/19 §4): frozen tray capacity is 72; the dynamic read below
    // is authoritative once state.js is loaded, this is only a safe fallback.
    let capacity = 72;
    if (GW.core.tray && Number.isFinite(Number(GW.core.tray.capacity))) capacity = Math.floor(Number(GW.core.tray.capacity));
    const count = Math.max(0, Math.floor(finiteNumber(data.tray.chocolates, 0)));
    return { count, capacity, unlocked: true };
  }

  function stackCapacity() {
    if (GW.core.stacks && Number.isFinite(Number(GW.core.stacks.capacity))) return Math.max(1, Math.floor(Number(GW.core.stacks.capacity)));
    return 60;
  }

  function maxFreeStacks() {
    if (GW.core.stacks && Number.isFinite(Number(GW.core.stacks.maxFree))) return Math.max(0, Math.floor(Number(GW.core.stacks.maxFree)));
    return 8;
  }

  function freeStackCount(data) {
    return stacksOf(data).reduce((sum, stack) => sum + (Number(stack && stack.slot) < 0 ? 1 : 0), 0);
  }

  function bareStackIds(data) {
    const result = [];
    const stacks = stacksOf(data);
    for (let index = 0; index < stacks.length; index += 1) {
      const stack = stacks[index];
      if (!stack || stack.wrapped === true) continue;
      if (stack.goldenBit !== undefined) continue;
      if (popcount(stack.remaining) <= 0) continue;
      result.push(index);
    }
    return result;
  }

  function popcount(bits) {
    if (typeof bits !== "string") return 0;
    if (GW.core.stacks && typeof GW.core.stacks.popcount === "function") {
      return Math.max(0, Math.floor(finiteNumber(GW.core.stacks.popcount(bits), 0)));
    }
    return 0;
  }

  function sugarMultiplier(data) {
    return data && data.sugarRushMsLeft > 0 ? SUGAR_AUTO_MULT : 1;
  }

  function intervalOf(baseMs, data) {
    return Math.max(1, baseMs * sugarMultiplier(data));
  }

  function autoBoxCount(data) {
    let count = 0;
    for (const box of tableOf(data)) {
      if (box && box.auto === true) count += 1;
    }
    return count;
  }

  function closedTableBoxes(data) {
    const result = [];
    const table = tableOf(data);
    for (let slot = 0; slot < table.length && slot < TABLE_SLOTS; slot += 1) {
      const box = table[slot];
      if (!box || box.open === true) continue;
      result.push({ slot, box });
    }
    return result;
  }

  function goldenStateOf(data) {
    return data && isObject(data.golden) ? data.golden : null;
  }

  function goldenRevealed(data) {
    const golden = goldenStateOf(data);
    return !!golden && golden.state === "revealed";
  }

  function findCrateForAuto(state) {
    const data = asData(state);
    if (!isObject(data)) return -1;
    if (typeof GW.core.exposedIndices !== "function") return -1;
    const exposed = GW.core.exposedIndices(state);
    if (!Array.isArray(exposed) || !exposed.length) return -1;
    const open = Array.isArray(data.openCrates) ? data.openCrates : [];
    for (const value of exposed) {
      if (open.indexOf(value) >= 0) return value;
    }
    return exposed[0];
  }

  function freeSlotForAuto(state) {
    if (typeof GW.core.freeSlot === "function") {
      const slot = GW.core.freeSlot(state);
      return slot === null || slot === undefined ? -1 : Math.floor(Number(slot));
    }
    return -1;
  }

  function boxSlotSpot(slot) {
    let slots = null;
    if (typeof GW.core.boxSlots === "function") slots = GW.core.boxSlots();
    const entry = Array.isArray(slots) ? slots[slot] : null;
    const x = entry && Number.isFinite(Number(entry.x)) ? Number(entry.x) : 0;
    const z = entry && Number.isFinite(Number(entry.z)) ? Number(entry.z) : 0.95;
    const index = entry && Number.isFinite(Number(entry.index)) ? Math.floor(Number(entry.index)) : -1;
    return { x, z, slot: index };
  }

  // docs/20 §2.1: a fixed poured heap (slot 0..4) feeds a bare stack at the
  // ORIGINAL table-box slot position; a free heap feeds its own position.
  function stackOutputSpotOf(stack) {
    const slot = Math.floor(finiteNumber(stack && stack.slot, -1));
    if (slot >= 0 && slot < TABLE_SLOTS) {
      const spot = boxSlotSpot(slot);
      spot.slot = slot;
      return spot;
    }
    return {
      x: finiteNumber(stack && stack.x, 0.45),
      z: finiteNumber(stack && stack.z, 0.45),
      slot: -1,
    };
  }

  // Mirrors the v0.7.7 core output priority (docs/20 §2.1, state.js
  // findStackOutputTarget): BARE FREE heap merge within merge radius -> new free
  // heap at the spot (free-slot count/table rect/tray/box-slot allowing) ->
  // tray -> no space. Automation only peeks to choose targets and pause reasons;
  // state.autoUnwrapStackPiece stays authoritative.
  function hasBareOutputSpace(data, spot, ignoreBoxAtSpot) {
    const mergeRadius = GW.core.stacks && Number.isFinite(Number(GW.core.stacks.mergeRadius))
      ? Number(GW.core.stacks.mergeRadius)
      : 0.4;
    const capacity = stackCapacity();
    const stacks = stacksOf(data);
    for (const stack of stacks) {
      if (!stack || stack.wrapped === true) continue;
      if (Number(stack.slot) >= 0) continue;
      if (popcount(stack.remaining) >= capacity) continue;
      if (Math.hypot(finiteNumber(stack.x, 1e9) - spot.x, finiteNumber(stack.z, 1e9) - spot.z) <= mergeRadius + 1e-9) return true;
    }
    // Before the pour the selected box still occupies its slot; after the pour
    // (the real primitive) the slot is free, so selection must look past it.
    const slotOccupied = !ignoreBoxAtSpot && spot.slot >= 0 && tableOf(data)[spot.slot];
    if (!slotOccupied && freeStackCount(data) < maxFreeStacks()) {
      let inside = true;
      if (typeof GW.core.tableRect === "function") {
        const rect = GW.core.tableRect();
        const inset = 0.12;
        inside =
          Number.isFinite(Number(rect.minX)) &&
          spot.x >= Number(rect.minX) + inset &&
          spot.x <= Number(rect.maxX) - inset &&
          spot.z >= Number(rect.minZ) + inset &&
          spot.z <= Number(rect.maxZ) - inset;
      }
      let blocked = false;
      if (inside) {
        for (const stack of stacks) {
          if (Math.hypot(finiteNumber(stack.x, 1e9) - spot.x, finiteNumber(stack.z, 1e9) - spot.z) <= mergeRadius) {
            blocked = true;
            break;
          }
        }
      }
      if (inside && !blocked) return true;
    }
    const tray = trayInfo(data);
    if (tray.unlocked && tray.count < tray.capacity) return true;
    return false;
  }

  function hasStackOutputSpace(data, stack) {
    return hasBareOutputSpace(data, stackOutputSpotOf(stack), false);
  }

  function hasUnwrapOutputSpaceForSlot(state, data, slot) {
    return hasBareOutputSpace(data, boxSlotSpot(slot), true);
  }

  function hasUnwrapOutputSpaceAny(state, data) {
    for (const entry of closedTableBoxes(data)) {
      if (entry.box.golden === true) continue;
      if (hasUnwrapOutputSpaceForSlot(state, data, entry.slot)) return true;
    }
    return false;
  }

  function selectUnwrapTarget(state, data, rt) {
    const boxes = closedTableBoxes(data);
    for (const entry of boxes) {
      if (entry.box.golden === true) continue;
      if (entry.box.auto === true) return entry;
    }
    for (const entry of boxes) {
      if (entry.box.golden === true) continue;
      return entry;
    }
    return null;
  }

  function selectExportSource(data) {
    const tray = trayInfo(data);
    if (tray.unlocked && tray.count > 0) return { kind: "tray" };
    const ids = bareStackIds(data);
    let best = -1;
    let bestCount = -1;
    for (const stackId of ids) {
      const stack = stacksOf(data)[stackId];
      const count = popcount(stack.remaining);
      if (count > bestCount) {
        best = stackId;
        bestCount = count;
      }
    }
    if (best >= 0) return { kind: "stack", stackId: best };
    return null;
  }

  // --------------------------------------------------------------------- //
  // runtime / persisted automation data                                   //
  // --------------------------------------------------------------------- //
  function ensureRuntime(state) {
    if (!state || typeof state !== "object") return null;
    if (!isObject(state.auto)) {
      state.auto = {
        stage1Acc: 0,
        unwrapAcc: 0,
        exportAcc: 0,
        job: null,
        lastReason: "",
        completedBoxes: 0,
      };
    }
    const rt = state.auto;
    if (!Number.isFinite(rt.stage1Acc)) rt.stage1Acc = 0;
    if (!Number.isFinite(rt.unwrapAcc)) rt.unwrapAcc = 0;
    if (!Number.isFinite(rt.exportAcc)) rt.exportAcc = 0;
    if (!("job" in rt)) rt.job = null;
    if (typeof rt.lastReason !== "string") rt.lastReason = "";
    if (!Number.isFinite(rt.completedBoxes)) rt.completedBoxes = 0;
    return rt;
  }

  function ensureAutomationData(data) {
    if (!isObject(data)) return { jobs: [], reservations: [] };
    if (!isObject(data.automation)) data.automation = { jobs: [], reservations: [] };
    if (!Array.isArray(data.automation.jobs)) data.automation.jobs = [];
    if (!Array.isArray(data.automation.reservations)) data.automation.reservations = [];
    return data.automation;
  }

  function setJobs(data, jobs) {
    const automation = ensureAutomationData(data);
    const next = Array.isArray(jobs) ? jobs.slice(0, 1) : [];
    const current = automation.jobs;
    const same = current.length === next.length && current.every((job, index) => samePersistedJob(job, next[index]));
    if (!same) automation.jobs = next;
  }

  function setReservations(data, reservations) {
    const automation = ensureAutomationData(data);
    automation.reservations = Array.isArray(reservations) ? reservations.slice(0, 2) : [];
  }

  // Persist only {stage,slot,phase,stackId}; waitMs/unwrapAcc stay runtime-only.
  function persistStage2Job(data, job) {
    if (!job || job.stage !== 2) {
      setJobs(data, []);
      return;
    }
    const persisted = { stage: 2, slot: job.slot, phase: job.phase === "unwrap" ? "unwrap" : "pour" };
    if (persisted.phase === "unwrap" && Number.isInteger(job.stackId) && job.stackId >= 0) persisted.stackId = job.stackId;
    setJobs(data, [persisted]);
  }

  function samePersistedJob(left, right) {
    if (!isObject(left) || !isObject(right)) return false;
    const leftPhase = left.phase === "unwrap" ? "unwrap" : "pour";
    const rightPhase = right.phase === "unwrap" ? "unwrap" : "pour";
    if (left.stage !== right.stage || left.slot !== right.slot || leftPhase !== rightPhase) return false;
    return Math.floor(finiteNumber(left.stackId, -1)) === Math.floor(finiteNumber(right.stackId, -1));
  }

  // v0.7.7: the stage-2 heap is always the FIXED wrapped stack owned by the job
  // slot. Stack array indices shift when the player adds/removes other stacks,
  // so resolve the heap by slot every tick instead of trusting a stale id.
  function heapStackIdForSlot(data, slot) {
    const stacks = stacksOf(data);
    for (let index = 0; index < stacks.length; index += 1) {
      const record = stacks[index];
      if (!record || record.wrapped !== true) continue;
      if (Math.floor(finiteNumber(record.slot, -1)) !== slot) continue;
      return index;
    }
    return -1;
  }

  function jobIsValid(state, data, rt) {
    if (!rt.job || rt.job.stage !== 2) return false;
    const slot = Math.floor(finiteNumber(rt.job.slot, -1));
    if (slot < 0 || slot >= TABLE_SLOTS) return false;
    rt.job.slot = slot;
    if (rt.job.phase !== "unwrap") {
      // Pour phase: the selected normal closed table box must still be there.
      const box = tableOf(data)[slot];
      if (!box || box.open === true || box.golden === true) return false;
      rt.job.phase = "pour";
      rt.job.stackId = -1;
      rt.job.waitMs = 0;
      return true;
    }
    // Unwrap phase: the poured fixed wrapped heap must still exist and never be
    // golden. Resolve by slot (indices shift) and refresh the runtime stackId.
    const stackId = heapStackIdForSlot(data, slot);
    if (stackId < 0) return false;
    const stack = stackAt(data, stackId);
    if (!stack || stack.wrapped !== true) return false;
    if (Number.isInteger(stack.goldenBit)) return false; // player-only reveal
    rt.job.stackId = stackId;
    if (!Number.isFinite(Number(rt.job.waitMs))) rt.job.waitMs = 0;
    return true;
  }

  function cancelJob(data, rt) {
    if (rt) {
      rt.job = null;
      rt.unwrapAcc = 0;
    }
    setJobs(data, []);
  }

  function restoreJob(state, data, rt) {
    if (rt.job) return;
    const automation = ensureAutomationData(data);
    for (const job of automation.jobs) {
      if (!isObject(job) || Math.floor(finiteNumber(job.stage, -1)) !== 2) continue;
      const slot = Math.floor(finiteNumber(job.slot, -1));
      if (slot < 0 || slot >= TABLE_SLOTS) continue;
      const phase = job.phase === "unwrap" ? "unwrap" : "pour";
      if (phase === "pour") {
        // Old v0.7.4/v0.7.6 jobs have no phase -> treat as "pour" (docs/20 §2.2):
        // re-pour the box if it is still present, otherwise drop and reselect.
        const box = tableOf(data)[slot];
        if (box && box.open !== true && box.golden !== true) {
          rt.job = { stage: 2, slot, phase: "pour", stackId: -1, waitMs: 0 };
          return;
        }
        continue;
      }
      const stackId = heapStackIdForSlot(data, slot);
      const stack = stackId >= 0 ? stackAt(data, stackId) : null;
      if (stack && stack.wrapped === true && !Number.isInteger(stack.goldenBit)) {
        // The pour already committed before the save; skip the animation wait.
        rt.job = { stage: 2, slot, phase: "unwrap", stackId, waitMs: 0 };
        return;
      }
    }
    if (automation.jobs.length) setJobs(data, []);
  }

  // --------------------------------------------------------------------- //
  // stage 1: auto-pry + one box to a free table slot                      //
  // --------------------------------------------------------------------- //
  function stage1Eligible(state, data, rt, flags) {
    if (!flags.pry) return false;
    if (rt.job) return false;
    if (autoBoxCount(data) > 0) return false;
    if (goldenRevealed(data)) return false;
    return true;
  }

  function tickStage1(state, data, rt, dt, flags) {
    if (!stage1Eligible(state, data, rt, flags)) {
      rt.stage1Acc = 0;
      setReservations(data, []);
      return false;
    }
    rt.stage1Acc += dt;
    const interval = intervalOf(STAGE1_MS, data);
    if (rt.stage1Acc < interval) {
      const crate = findCrateForAuto(state);
      const slot = freeSlotForAuto(state);
      if (crate >= 0 && slot >= 0) setReservations(data, [{ kind: "crate", crate, slot }]);
      return false;
    }
    rt.stage1Acc = 0;
    const slot = freeSlotForAuto(state);
    if (slot < 0) {
      setReservations(data, []);
      return false;
    }
    const crate = findCrateForAuto(state);
    if (crate < 0) {
      setReservations(data, []);
      return false;
    }
    setReservations(data, [{ kind: "crate", crate, slot }]);
    if (typeof GW.core.autoTakeBoxToTable !== "function") return false;
    const result = GW.core.autoTakeBoxToTable(state, crate, slot);
    if (!result || result.ok !== true) return false;
    setReservations(data, []);
    emit(state, { type: "autoPryDone", crate, slot });
    emit(state, { type: "autoBoxPlaced", slot, crate });
    return true;
  }

  // --------------------------------------------------------------------- //
  // stage 2: invisible-player pour -> unwrap-from-heap                     //
  // --------------------------------------------------------------------- //
  function stage2CanWork(state, data, rt, flags) {
    if (!flags.unwrap) return false;
    if (goldenRevealed(data)) return false;
    return true;
  }

  // docs/20 §2.2: pour wait = pourMs / sugarActionMult during Sugar Rush (the
  // animation is the player's own pour), otherwise the full pour animation.
  function pourWaitMs(data) {
    const mult = data && data.sugarRushMsLeft > 0 ? SUGAR_ACTION_MULT : 1;
    return Math.max(1, POUR_MS / mult);
  }

  function startStage2Job(state, data, rt) {
    const target = selectUnwrapTarget(state, data, rt);
    if (!target) return false;
    // Do not pour a box whose heap could not be unwrapped anywhere: keeps the
    // data unchanged while the table/tray output is full (pause "outputFull").
    if (!hasUnwrapOutputSpaceForSlot(state, data, target.slot)) return false;
    rt.job = { stage: 2, slot: target.slot, phase: "pour", stackId: -1, waitMs: 0 };
    rt.unwrapAcc = 0;
    persistStage2Job(data, rt.job);
    return true;
  }

  function stage2Pour(state, data, rt) {
    const slot = Math.floor(finiteNumber(rt.job.slot, -1));
    const box = tableOf(data)[slot];
    if (!box || box.open === true || box.golden === true) {
      // A golden box is never poured by the line (docs/20 §3 protection).
      cancelJob(data, rt);
      return false;
    }
    if (typeof GW.core.pourBox !== "function") return false;
    // The player's own pour primitive: the data commits here as a fixed wrapped
    // heap. autoPourBox lets boot replay the same pour animation on the rig.
    const result = GW.core.pourBox(state, slot);
    if (!result || result.ok !== true) {
      // trayOverlap/occupied: pourBox is atomic; keep the box, retry later.
      cancelJob(data, rt);
      return false;
    }
    const stackId = Math.floor(finiteNumber(result.stackId, -1));
    const waitMs = pourWaitMs(data);
    rt.job = { stage: 2, slot, phase: "unwrap", stackId, waitMs };
    rt.unwrapAcc = 0;
    persistStage2Job(data, rt.job);
    emit(state, {
      type: "autoPourBox",
      slot,
      stackId,
      count: Math.floor(finiteNumber(result.count, 0)),
      waitMs,
    });
    return true;
  }

  function stage2Unwrap(state, data, rt, dt) {
    let stackId = heapStackIdForSlot(data, rt.job.slot);
    let stack = stackId >= 0 ? stackAt(data, stackId) : null;
    if (!stack) {
      // The player stole/emptied the heap between ticks: reselect safely.
      cancelJob(data, rt);
      return false;
    }
    rt.job.stackId = stackId;
    // The rig pour animation must finish before the first piece is taken.
    let remainingDt = dt;
    const wait = Math.max(0, finiteNumber(rt.job.waitMs, 0));
    if (wait > 0) {
      const used = Math.min(wait, remainingDt);
      rt.job.waitMs = wait - used;
      remainingDt -= used;
      if (rt.job.waitMs > 0) {
        rt.unwrapAcc = 0;
        return false;
      }
    }
    if (!hasStackOutputSpace(data, stack)) {
      rt.unwrapAcc = 0;
      return false;
    }
    rt.unwrapAcc += remainingDt;
    const interval = intervalOf(UNWRAP_MS, data);
    let acted = false;
    let steps = 0;
    while (rt.unwrapAcc >= interval && steps < MAX_STEPS_PER_TICK) {
      steps += 1;
      if (typeof GW.core.autoUnwrapStackPiece !== "function") break;
      // Re-resolve by slot: the output stack may have shifted array indices.
      stackId = heapStackIdForSlot(data, rt.job.slot);
      if (stackId < 0) {
        cancelJob(data, rt);
        break;
      }
      rt.job.stackId = stackId;
      const result = GW.core.autoUnwrapStackPiece(state, stackId);
      if (!result || result.ok !== true) {
        const reason = result && result.reason;
        if (reason === "golden") {
          // Defensive: only the player unwraps a golden heap.
          cancelJob(data, rt);
        } else if (reason === "outputFull") {
          rt.unwrapAcc = 0;
        } else {
          cancelJob(data, rt);
        }
        break;
      }
      rt.unwrapAcc -= interval;
      acted = true;
      if (result.emptied === true || Number(result.remaining) <= 0) {
        rt.completedBoxes += 1;
        cancelJob(data, rt);
        break;
      }
    }
    return acted;
  }

  function tickStage2(state, data, rt, dt, flags) {
    if (!stage2CanWork(state, data, rt, flags)) {
      rt.unwrapAcc = 0;
      return false;
    }
    if (rt.job && !jobIsValid(state, data, rt)) cancelJob(data, rt);
    if (!rt.job && !startStage2Job(state, data, rt)) {
      rt.unwrapAcc = 0;
      return false;
    }
    return rt.job.phase === "pour" ? stage2Pour(state, data, rt) : stage2Unwrap(state, data, rt, dt);
  }

  // --------------------------------------------------------------------- //
  // stage 3: per-piece auto export                                        //
  // --------------------------------------------------------------------- //
  function tickStage3(state, data, rt, dt, flags) {
    if (!flags.export || goldenRevealed(data)) {
      rt.exportAcc = 0;
      return false;
    }
    rt.exportAcc += dt;
    const interval = intervalOf(EXPORT_MS, data);
    let acted = false;
    let steps = 0;
    while (rt.exportAcc >= interval && steps < MAX_STEPS_PER_TICK) {
      steps += 1;
      const source = selectExportSource(data);
      if (!source) {
        rt.exportAcc = 0;
        break;
      }
      if (typeof GW.core.autoExportPiece !== "function") break;
      const result = GW.core.autoExportPiece(state, source);
      if (!result || result.ok !== true) {
        // Player stole the stack/tray between ticks: re-select next tick.
        rt.exportAcc = 0;
        break;
      }
      rt.exportAcc -= interval;
      acted = true;
    }
    return acted;
  }

  // --------------------------------------------------------------------- //
  // pause reasons / tick / status                                         //
  // --------------------------------------------------------------------- //
  function stageFlags(state) {
    const data = asData(state);
    return {
      pry: hasNode(data, PRY_NODE),
      unwrap: hasNode(data, UNWRAP_NODE),
      export: hasNode(data, EXPORT_NODE),
    };
  }

  function pauseReason(state) {
    const data = asData(state);
    if (!isObject(data)) return "";
    const flags = stageFlags(state);
    const rt = ensureRuntime(state);
    if (goldenRevealed(data)) return "golden";
    if (flags.unwrap) {
      const boxes = closedTableBoxes(data);
      const goldenBoxes = boxes.filter((entry) => entry.box.golden === true);
      const normalBoxes = boxes.filter((entry) => entry.box.golden !== true);
      const goldenHeaps = stacksOf(data).filter(
        (stack) => stack && stack.wrapped === true && Number.isInteger(stack.goldenBit)
      );
      // docs/20 §2.2/§3: pause when only golden work is left (a golden box or a
      // golden wrapped heap) and the line has no normal job to finish.
      if (!rt.job && normalBoxes.length === 0 && (goldenBoxes.length > 0 || goldenHeaps.length > 0)) return "golden";
      if (rt.job && rt.job.phase === "unwrap") {
        const stack = stackAt(data, rt.job.stackId);
        if (stack && !hasStackOutputSpace(data, stack)) return "outputFull";
      } else if (normalBoxes.length && !hasUnwrapOutputSpaceAny(state, data)) {
        return "outputFull";
      }
    }
    if (flags.pry && !rt.job && autoBoxCount(data) === 0 && !goldenRevealed(data)) {
      const crate = findCrateForAuto(state);
      const slot = freeSlotForAuto(state);
      if (crate < 0) {
        if (boxesRemainingInWorld(data) > 0) return "noCrate";
      } else if (slot < 0) {
        return "tableFull";
      }
    }
    return "";
  }

  function tick(state, dtMs) {
    const data = asData(state);
    if (!isObject(data)) return false;
    if (state && (state.ended || state.paused)) return false;
    const dt = nonNegative(dtMs, 0);
    if (dt <= 0) return false;
    const rt = ensureRuntime(state);
    if (!rt) return false;
    const flags = stageFlags(state);
    if (!flags.pry && !flags.unwrap && !flags.export) {
      rt.lastReason = "";
      return false;
    }
    const automation = ensureAutomationData(data);
    if (flags.unwrap) {
      restoreJob(state, data, rt);
    } else if (rt.job) {
      // A persisted stage-2 job without the unwrap node installed (corrupt or
      // edited save) must not block stage 1 forever.
      cancelJob(data, rt);
    }
    let acted = false;
    if (flags.pry) acted = tickStage1(state, data, rt, dt, flags) || acted;
    if (flags.unwrap) acted = tickStage2(state, data, rt, dt, flags) || acted;
    if (flags.export) acted = tickStage3(state, data, rt, dt, flags) || acted;
    const reason = pauseReason(state);
    if (reason) {
      if (reason !== rt.lastReason) emit(state, { type: "autoPaused", reason });
      rt.lastReason = reason;
    } else {
      rt.lastReason = "";
    }
    if (automation.jobs.length > 1) setJobs(data, automation.jobs);
    return acted;
  }

  function status(state) {
    const data = asData(state);
    const flags = stageFlags(state);
    const rt = isObject(data) ? ensureRuntime(state) : null;
    const reason = isObject(data) ? pauseReason(state) : "";
    const installed = flags.pry || flags.unwrap || flags.export;
    return {
      installed,
      stages: { pry: flags.pry, unwrap: flags.unwrap, export: flags.export },
      allInstalled: flags.pry && flags.unwrap && flags.export,
      job: rt && rt.job
        ? {
          stage: 2,
          slot: rt.job.slot,
          phase: rt.job.phase === "unwrap" ? "unwrap" : "pour",
          stackId: rt.job.phase === "unwrap" ? Math.floor(finiteNumber(rt.job.stackId, -1)) : -1,
          waitMs: Math.max(0, finiteNumber(rt.job.waitMs, 0)),
        }
        : null,
      paused: !!reason,
      reason,
      oneBox: isObject(data) ? autoBoxCount(data) <= 1 : true,
      autoBoxes: isObject(data) ? autoBoxCount(data) : 0,
      completedBoxes: rt ? rt.completedBoxes : 0,
      idle: !installed,
      running: installed && !reason,
      lastReason: rt ? rt.lastReason : "",
    };
  }

  function reset(state) {
    if (!state || typeof state !== "object") return false;
    state.auto = {
      stage1Acc: 0,
      unwrapAcc: 0,
      exportAcc: 0,
      job: null,
      lastReason: "",
      completedBoxes: 0,
    };
    return true;
  }

  // Save deserialization: jobs are only committed targets; keep at most one
  // nested stage-2 job ({stage,slot,phase,stackId}) and a couple of advisory
  // reservations. An old v0.7.4/v0.7.6 {stage:2,slot} job becomes "pour"
  // (docs/20 §2.2) and is revalidated/dropped by restoreJob on load.
  function normalize(raw) {
    const result = { jobs: [], reservations: [] };
    if (!isObject(raw)) return result;
    const jobs = Array.isArray(raw.jobs) ? raw.jobs : [];
    for (const job of jobs) {
      if (!isObject(job)) continue;
      const stage = Math.floor(finiteNumber(job.stage, -1));
      const slot = Math.floor(finiteNumber(job.slot, -1));
      if (stage !== 2 || slot < 0 || slot >= TABLE_SLOTS) continue;
      const persisted = { stage: 2, slot, phase: job.phase === "unwrap" ? "unwrap" : "pour" };
      if (persisted.phase === "unwrap") {
        const stackId = Math.floor(finiteNumber(job.stackId, -1));
        if (stackId >= 0) persisted.stackId = stackId;
        else persisted.phase = "pour";
      }
      result.jobs.push(persisted);
      break;
    }
    const reservations = Array.isArray(raw.reservations) ? raw.reservations : [];
    for (const entry of reservations) {
      if (!isObject(entry)) continue;
      const kind = typeof entry.kind === "string" ? entry.kind : "";
      if (kind === "crate") {
        const crate = Math.floor(finiteNumber(entry.crate, -1));
        const slot = Math.floor(finiteNumber(entry.slot, -1));
        if (crate >= 0) result.reservations.push(slot >= 0 ? { kind: "crate", crate, slot } : { kind: "crate", crate });
      } else if (kind === "slot") {
        const slot = Math.floor(finiteNumber(entry.slot, -1));
        if (slot >= 0 && slot < TABLE_SLOTS) result.reservations.push({ kind: "slot", slot });
      } else if (kind === "source") {
        result.reservations.push({ kind: "source" });
      }
      if (result.reservations.length >= 2) break;
    }
    return result;
  }

  function onNodeBought(state, id) {
    const data = asData(state);
    if (!isObject(data)) return false;
    const rt = ensureRuntime(state);
    if (id === PRY_NODE) {
      rt.stage1Acc = 0;
      emit(state, { type: "automationStarted", stage: 1 });
      return true;
    }
    if (id === UNWRAP_NODE) {
      rt.unwrapAcc = 0;
      emit(state, { type: "automationStarted", stage: 2 });
      return true;
    }
    if (id === EXPORT_NODE) {
      rt.exportAcc = 0;
      emit(state, { type: "automationStarted", stage: 3 });
      return true;
    }
    return false;
  }

  GW.core.automation = {
    tick,
    status,
    reset,
    normalize,
    onNodeBought,
    pauseReason,
    stageFlags,
    // frozen node ids for tests/board copy
    nodes: { pry: PRY_NODE, unwrap: UNWRAP_NODE, export: EXPORT_NODE },
    timings: { stage1Ms: STAGE1_MS, unwrapMs: UNWRAP_MS, exportMs: EXPORT_MS, pourMs: POUR_MS },
  };
})();
