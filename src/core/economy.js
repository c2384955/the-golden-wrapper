/* OWNER: auto-rules - authoritative v0.7.4 clock, FOIL economy, Sugar Rush,
 * node purchases, the magic automatic line and the golden-wrapper claim
 * (docs/16 §4/§6/§7, save v6).
 *
 * There is NO passive FOIL production in v0.7.4: FOIL is only credited inside
 * the real inventory primitives (manual unwrap +1/+2, export +1, automatic
 * unwrap/export +1) and by the free-taste node (+0.5). The clock only advances
 * elapsed/sugar time after the first successful action (GDD 12.3), ticks the
 * automation state machine and evaluates C1/C2.
 *
 * No THREE / DOM / browser globals. Attaches to globalThis.GW.
 */
(() => {
  const GW = globalThis.GW;
  GW.core = GW.core || {};
  const T = GW.TUNING || {};
  const MAX_STEP_MS = 100; // same clamp the boot loop applies; keeps rules stable.

  const DETECTOR_NODE = "t3-detector";
  const AUTO_NODES = ["t2-auto-pry", "t2-auto-unwrap", "t2-auto-export"];

  function finiteNumber(value, fallback) {
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
  }

  function asData(stateOrData) {
    return stateOrData && stateOrData.data ? stateOrData.data : stateOrData;
  }

  function eventsOf(state) {
    if (!Array.isArray(state.events)) state.events = [];
    return state.events;
  }

  function emit(state, event) {
    eventsOf(state).push(event);
  }

  function stepMs(dtMs) {
    const value = Number(dtMs);
    if (!Number.isFinite(value) || value <= 0) return 0;
    return Math.min(value, MAX_STEP_MS);
  }

  function hasNode(stateOrData, id) {
    const data = asData(stateOrData);
    return !!data && Array.isArray(data.nodes) && data.nodes.indexOf(id) >= 0;
  }

  function goldenOf(stateOrData) {
    const data = asData(stateOrData);
    return data && data.golden && typeof data.golden === "object" ? data.golden : null;
  }

  function goldenSpot() {
    if (GW.core.golden && typeof GW.core.golden.goldenSpot === "function") return GW.core.golden.goldenSpot();
    const spot = (T.layout && T.layout.goldenSpot) || {};
    return { x: finiteNumber(spot.x, 2.0), y: 1.0, z: finiteNumber(spot.z, 0.2) };
  }

  function totalChocolates(stateOrData) {
    if (typeof GW.core.totalChocolates === "function") return GW.core.totalChocolates(stateOrData);
    return 0;
  }

  // Resume / CONTINUE presentation: re-announce a persisted golden (or the
  // pending-C3 state) exactly once per state object, never re-creating stock.
  function announceGolden(state) {
    const data = state && state.data;
    if (!data || state.mode === "demo") return;
    const golden = data.golden;
    if (golden && typeof golden === "object") {
      if (golden.state === "revealed") {
        const position = (GW.core.golden && GW.core.golden.positionOf && GW.core.golden.positionOf(data)) || goldenSpot();
        emit(state, { type: "goldenReveal", mode: golden.mode, source: golden.source, x: position.x, y: position.y, z: position.z });
      } else if (golden.state === "hidden" || golden.state === "pending") {
        emit(state, { type: "goldenSpawn", state: golden.state, source: golden.source, crate: golden.crate, boxIndex: golden.boxIndex });
      }
      return;
    }
    if (data.challenge >= 3 && GW.core.golden) {
      if (hasNode(data, DETECTOR_NODE) && typeof GW.core.golden.ensureDetector === "function") {
        GW.core.golden.ensureDetector(state);
      } else if (typeof GW.core.golden.onChallengeThree === "function") {
        GW.core.golden.onChallengeThree(state);
      }
    }
  }

  function tick(state, dtMs) {
    if (!state || !state.data) return [];
    const events = eventsOf(state);
    if (state.paused || state.ended) return events;
    const dt = stepMs(dtMs);
    if (dt <= 0) return events;
    const data = state.data;

    if (data.started) {
      data.elapsedMs = Math.max(0, finiteNumber(data.elapsedMs, 0) + dt);
      if (data.sugarRushMsLeft > 0) {
        data.sugarRushMsLeft = Math.max(0, finiteNumber(data.sugarRushMsLeft, 0) - dt);
        if (data.sugarRushMsLeft === 0) emit(state, { type: "sugarEnd" });
      }
      if (!state.goldenNotified) {
        state.goldenNotified = true;
        announceGolden(state);
      }
      if (GW.core.automation && typeof GW.core.automation.tick === "function") {
        GW.core.automation.tick(state, dt);
      }
      if (typeof GW.core.evaluateChallenges === "function") GW.core.evaluateChallenges(state);
    }

    // DEMO slot: force the golden wrapper reveal after the fixed delay so a
    // live demo always reaches the search/claim beat. Never written to saves.
    if (state.mode === "demo" && state.goldenAfterMs > 0) {
      state.demoElapsedMs = Math.max(0, finiteNumber(state.demoElapsedMs, 0) + dt);
      if (state.demoElapsedMs >= state.goldenAfterMs && finiteNumber(data.challenge, 1) >= 3) {
        const golden = goldenOf(data);
        if (!golden || (golden.state !== "revealed" && golden.state !== "claimed")) {
          if (GW.core.golden && typeof GW.core.golden.reveal === "function") {
            const spot = goldenSpot();
            GW.core.golden.reveal(state, { x: spot.x, y: spot.y, z: spot.z, source: "detector" });
          }
        }
      }
    }

    return events;
  }

  // Kept from the v0.7.3 API set; the clock only runs after the first action.
  function noteAction(state) {
    if (!state || !state.data || state.ended) return false;
    if (state.data.started) return false;
    state.data.started = true;
    return true;
  }

  // Legacy generic FOIL credit alias (state.js owns the real primitive). It is
  // never used by the v0.7.4 flow, which credits FOIL per piece.
  const coreRecycle = GW.core.recycle;
  function recycle(state, countOrOptions, maybeOptions) {
    if (typeof coreRecycle !== "function") return { ok: false, reason: "unsupported" };
    return coreRecycle.call(null, state, countOrOptions, maybeOptions);
  }

  const coreDepositHeld = GW.core.depositHeldChocolates;
  function depositHeldChocolates(state) {
    if (typeof coreDepositHeld !== "function") return { ok: false, reason: "unsupported" };
    return coreDepositHeld.call(null, state);
  }

  const coreEat = GW.core.eatChocolate;
  function eat(state) {
    if (typeof coreEat !== "function") return { ok: false, reason: "unsupported" };
    return coreEat.call(null, state, { kind: "tray" });
  }

  function buyNode(state, id) {
    if (!state || !state.data) return { ok: false, reason: "noState" };
    if (state.paused) return { ok: false, reason: "paused" };
    if (state.ended) return { ok: false, reason: "ended" };
    if (typeof GW.core.nodeStatus !== "function") return { ok: false, reason: "noState" };
    const status = GW.core.nodeStatus(state, id);
    if (!status.known) return { ok: false, reason: "unknown" };
    if (status.owned) return { ok: false, reason: "owned" };
    if (!status.unlocked) return { ok: false, reason: "locked" };
    if (status.missingRequirements.length > 0) {
      return { ok: false, reason: "requires", missing: status.missingRequirements };
    }
    if (!status.affordable) return { ok: false, reason: "foil", cost: status.cost };
    const data = state.data;
    data.foil -= status.cost;
    data.nodes.push(id);
    data.started = true;
    // Buying the Recycle Tray materialises the tray at its home position.
    if (typeof GW.core.ensureTray === "function") GW.core.ensureTray(data);
    emit(state, { type: "nodeBought", id, cost: status.cost });
    // Node hooks: the detector immediately marks a shallow golden; the magic
    // line starts its matching stage (docs/16 §6.2/§7).
    let detector = null;
    if (id === DETECTOR_NODE && GW.core.golden && typeof GW.core.golden.ensureDetector === "function") {
      detector = GW.core.golden.ensureDetector(state);
    }
    let automationStarted = false;
    if (AUTO_NODES.indexOf(id) >= 0 && GW.core.automation && typeof GW.core.automation.onNodeBought === "function") {
      automationStarted = GW.core.automation.onNodeBought(state, id) === true;
    }
    const completed = typeof GW.core.evaluateChallenges === "function" ? GW.core.evaluateChallenges(state) : [];
    return {
      ok: true,
      id,
      cost: status.cost,
      node: typeof GW.core.getNode === "function" ? GW.core.getNode(id) : null,
      completed,
      detector,
      automationStarted,
      foil: data.foil,
      status: GW.core.automation && typeof GW.core.automation.status === "function" ? GW.core.automation.status(state) : null,
    };
  }

  // The golden wrapper can only be claimed by the player's own crosshair click
  // after it has been revealed and while challenge 3 is running.
  function claimGolden(state) {
    if (!state || !state.data) return { ok: false, reason: "noState" };
    if (state.ended) return { ok: false, reason: "ended" };
    const data = state.data;
    if (finiteNumber(data.challenge, 1) !== 3) return { ok: false, reason: "locked" };
    const golden = goldenOf(data);
    if (!golden) return { ok: false, reason: "noGolden" };
    if (golden.state !== "revealed") {
      return { ok: false, reason: golden.state === "claimed" ? "claimed" : "notRevealed" };
    }
    let result;
    if (GW.core.golden && typeof GW.core.golden.claim === "function") result = GW.core.golden.claim(state);
    else {
      golden.state = "claimed";
      result = { ok: true };
    }
    if (!result || result.ok !== true) return result || { ok: false, reason: "claim" };
    state.ended = true;
    const stats = {
      elapsedMs: Math.max(0, finiteNumber(data.elapsedMs, 0)),
      chocolates: Math.max(0, Math.floor(finiteNumber(data.chocolatesUnwrapped, 0))),
      crates: Math.max(0, Math.floor(finiteNumber(data.cratesOpened, 0))),
      exported: Math.max(0, Math.floor(finiteNumber(data.chocolatesExported, 0))),
      manualUnwrapped: Math.max(0, Math.floor(finiteNumber(data.manualUnwrapped, 0))),
      foil: finiteNumber(data.foil, 0),
      mode: result.mode || golden.mode,
      source: result.source || golden.source,
      remainingChocolates: totalChocolates(data),
    };
    emit(state, {
      type: "goldenClaimed",
      elapsedMs: stats.elapsedMs,
      mode: stats.mode,
      source: stats.source,
      chocolates: stats.chocolates,
      crates: stats.crates,
    });
    return Object.assign({ ok: true }, stats);
  }

  GW.core.tick = tick;
  GW.core.noteAction = noteAction;
  GW.core.buyNode = buyNode;
  GW.core.claimGolden = claimGolden;

  // Namespaced aliases: both spellings stay identical forever.
  GW.core.economy = {
    tick,
    noteAction,
    recycle,
    depositHeldChocolates,
    eat,
    buyNode,
    claimGolden,
    announceGolden,
  };
})();
