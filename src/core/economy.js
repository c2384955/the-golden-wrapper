/* OWNER: rules-dev - authoritative clock, automatic production, FOIL economy,
 * Sugar Rush, node purchases and the golden-wrapper claim. */
/* Pure rules: no THREE / DOM / browser globals. Attaches to globalThis.GW. */
(() => {
  const GW = globalThis.GW;
  GW.core = GW.core || {};
  const T = GW.TUNING;
  const MAX_STEP_MS = 100; // same clamp the boot loop applies; keeps rules stable.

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

  // Passive production outside inspection mode keeps the old smooth fractional
  // accumulation (1 chocolate = 1 FOIL). It deliberately does NOT consume the
  // crate pile and does NOT increment cratesOpened - the v0.7 automation->pile
  // mapping is a documented deferred limitation (contract 1.3).
  function produceBars(state, bars) {
    if (!(bars > 0)) return 0;
    state.data.foil += bars;
    state.data.chocolatesRecycled += bars;
    return bars;
  }

  // Inspection mode (challenge 3): the automatic line is capped at
  // checkPiecesPerSec (6, or 10.5 with the Foil Magnet) and every produced
  // chocolate piece is one hunt unit (contract 1.3 / 2.2).
  function producePieces(state, pieces) {
    if (!(pieces > 0)) return 0;
    state.data.foil += pieces;
    state.data.chocolatesRecycled += pieces;
    return pieces;
  }

  // The clock only runs after the shift's first successful action (GDD 12.3).
  function noteAction(state) {
    if (!state || !state.data || state.ended) return false;
    if (state.data.started) return false;
    state.data.started = true;
    return true;
  }

  function spawnGoldenIfSafe(state, data) {
    if (data.huntGolden || !GW.core.spawnGolden) return false;
    const guard = typeof GW.core.goldenGuard === "function" ? GW.core.goldenGuard(state) : 660;
    let stockEmpty = false;
    if (GW.core.pile && typeof GW.core.pile.totalChocolates === "function") {
      stockEmpty = GW.core.pile.totalChocolates(state) <= 0;
    }
    if (data.huntPieces >= guard || stockEmpty) return !!GW.core.spawnGolden(state);
    return false;
  }

  function tick(state, dtMs) {
    if (!state || !state.data) return [];
    const events = eventsOf(state);
    if (state.paused || state.ended) return events;
    const dt = stepMs(dtMs);
    if (dt <= 0) return events;
    const data = state.data;

    if (data.started) {
      data.elapsedMs += dt;

      if (data.sugarRushMsLeft > 0) {
        data.sugarRushMsLeft = Math.max(0, data.sugarRushMsLeft - dt);
        if (data.sugarRushMsLeft === 0) emit(state, { type: "sugarEnd" });
      }

      // A CONTINUE load can restore a golden wrapper that had already spawned
      // (huntGolden=1). The presentation layer is stateless across reloads, so
      // re-announce it once on the first tick after the load (GDD 12.1: the
      // golden wrapper must reappear instead of being lost).
      if (data.challenge === 3 && data.huntGolden === 1 && !state.goldenNotified) {
        state.goldenNotified = true;
        emit(state, { type: "goldenSpawn", pieces: data.huntPieces, restored: true });
      }

      const info = GW.core.derived(state);
      const seconds = dt / 1000;
      if (info.challenge === 3) {
        // Inspection mode: the automatic line produces chocolate pieces at the
        // capped rate; each piece is one hunt unit.
        const rate = info.autoRateEffective;
        if (rate > 0) {
          state.checkPieceRemainder = (state.checkPieceRemainder || 0) + rate * seconds;
          const pieces = Math.floor(state.checkPieceRemainder);
          if (pieces > 0) {
            state.checkPieceRemainder -= pieces;
            producePieces(state, pieces);
            if (GW.core.huntTick) GW.core.huntTick(state, pieces);
          }
        }
        // Safety: the guard (or an empty world) always resolves the hunt.
        if (!data.huntGolden) spawnGoldenIfSafe(state, data);
      } else if (info.autoRate > 0) {
        produceBars(state, info.autoRate * seconds);
      }

      if (GW.core.evaluateChallenges) GW.core.evaluateChallenges(state);
    }

    // DEMO slot: force the golden wrapper after a fixed delay so a live demo
    // always reaches the search beat (GDD 12.2). Never written to saves.
    if (state.mode === "demo" && state.goldenAfterMs > 0) {
      state.demoElapsedMs += dt;
      if (!data.huntGolden && data.challenge === 3 && state.demoElapsedMs >= state.goldenAfterMs) {
        if (GW.core.spawnGolden) GW.core.spawnGolden(state);
      }
    }

    return events;
  }

  // GW.core.recycle(state, count) - legacy generic FOIL credit, kept only for
  // compatibility. It never increments cratesOpened in v0.7: manual crates are
  // counted when the last box is taken (GW.core.pile.takeBox), not per tray.
  function recycle(state, countOrOptions, maybeOptions) {
    if (!state || !state.data) return { ok: false, reason: "noState" };
    if (state.ended) return { ok: false, reason: "ended" };
    let count = countOrOptions;
    let options = maybeOptions;
    if (countOrOptions && typeof countOrOptions === "object") {
      options = countOrOptions;
      count = options.count;
    }
    options = options || {};
    const amount = Math.floor(Number(count));
    if (!Number.isFinite(amount) || amount <= 0) return { ok: false, reason: "count" };
    const data = state.data;
    data.foil += amount;
    data.chocolatesRecycled += amount;
    data.started = true;
    const completed = GW.core.evaluateChallenges ? GW.core.evaluateChallenges(state) : [];
    emit(state, { type: "recycle", count: amount, crates: 0, totalFoil: data.foil, completed });
    return {
      ok: true,
      count: amount,
      crates: 0,
      completed,
      foil: data.foil,
      challenge: data.challenge,
    };
  }

  function recycleTray(state) {
    if (!GW.core.pile || typeof GW.core.pile.recycleTray !== "function") {
      return { ok: false, reason: "unavailable" };
    }
    return GW.core.pile.recycleTray(state);
  }

  function eat(state) {
    if (!GW.core.pile || typeof GW.core.pile.eatFromTray !== "function") {
      return { ok: false, reason: "unavailable" };
    }
    return GW.core.pile.eatFromTray(state);
  }

  function buyNode(state, id) {
    if (!state || !state.data) return { ok: false, reason: "noState" };
    if (state.paused) return { ok: false, reason: "paused" };
    if (state.ended) return { ok: false, reason: "ended" };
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
    emit(state, { type: "nodeBought", id, cost: status.cost });
    const completed = GW.core.evaluateChallenges ? GW.core.evaluateChallenges(state) : [];
    return { ok: true, id, cost: status.cost, node: GW.core.getNode(id), completed };
  }

  // The golden wrapper can only be claimed by the player's own crosshair click,
  // after it has spawned and the hunt is open (challenge 3).
  function claimGolden(state) {
    if (!state || !state.data) return { ok: false, reason: "noState" };
    if (state.ended) return { ok: false, reason: "ended" };
    const data = state.data;
    if (data.challenge !== 3) return { ok: false, reason: "locked" };
    if (!data.huntGolden) return { ok: false, reason: "notSpawned" };
    data.huntGolden = 0;
    state.ended = true;
    emit(state, { type: "goldenClaimed", elapsedMs: data.elapsedMs });
    return {
      ok: true,
      elapsedMs: data.elapsedMs,
      chocolates: Math.floor(data.chocolatesRecycled),
      crates: Math.floor(data.cratesOpened),
      pieces: Math.floor(data.huntPieces),
    };
  }

  GW.core.tick = tick;
  GW.core.noteAction = noteAction;
  GW.core.recycle = recycle;
  GW.core.recycleTray = recycleTray;
  GW.core.eat = eat;
  GW.core.buyNode = buyNode;
  GW.core.claimGolden = claimGolden;
  // Namespaced aliases: both spellings stay identical forever.
  GW.core.economy = {
    tick,
    noteAction,
    recycle,
    recycleTray,
    eat,
    buyNode,
    claimGolden,
    produceBars,
    producePieces,
  };
})();
