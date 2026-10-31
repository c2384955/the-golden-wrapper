/* OWNER: rules-dev - authoritative clock, auto production, FOIL economy,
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

  // Auto production pays FOIL directly (1 chocolate = 1 FOIL). Crates opened
  // are tracked from the same stream so the end-screen "Crates" figure always
  // matches the recycled chocolates for a clean line.
  function addCratesOpened(state, crates) {
    if (crates > 0) state.data.cratesOpened += crates;
  }

  function produceBars(state, bars) {
    if (!(bars > 0)) return 0;
    state.data.foil += bars;
    state.data.chocolatesRecycled += bars;
    state.autoBarRemainder += bars;
    const whole = Math.floor(state.autoBarRemainder / T.crateBars);
    if (whole > 0) {
      state.autoBarRemainder -= whole * T.crateBars;
      addCratesOpened(state, whole);
    }
    return whole;
  }

  function produceCrates(state, crates) {
    if (!(crates > 0)) return 0;
    const bars = crates * T.crateBars;
    state.data.foil += bars;
    state.data.chocolatesRecycled += bars;
    addCratesOpened(state, crates);
    return crates;
  }

  // The clock only runs after the shift's first successful action (GDD 12.3).
  function noteAction(state) {
    if (!state || !state.data || state.ended) return false;
    if (state.data.started) return false;
    state.data.started = true;
    return true;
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
      // golden wrapper must reappear on a safe tray instead of being lost).
      if (data.challenge === 3 && data.huntGolden === 1 && !state.goldenNotified) {
        state.goldenNotified = true;
        emit(state, { type: "goldenSpawn", crates: data.huntCrates, restored: true });
      }

      const info = GW.core.derived(state);
      const seconds = dt / 1000;
      if (info.challenge === 3) {
        // Inspection mode: the line runs on crates, not on raw bars, so every
        // processed crate can be checked for the golden wrapper (GDD 8.2).
        state.checkCrateRemainder += info.cratesPerSecond * seconds;
        const crates = Math.floor(state.checkCrateRemainder);
        if (crates > 0) {
          state.checkCrateRemainder -= crates;
          produceCrates(state, crates);
          if (GW.core.huntTick) GW.core.huntTick(state, crates);
        }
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

  // GW.core.recycle(state, count, opts)
  //   count : number of chocolates going into the press (each is +1 FOIL).
  //   opts  : { fullTray: true } marks the crate as fully processed and bumps
  //           cratesOpened by one even if a chocolate was eaten (+2 bars).
  // Back-compat behaviour: a plain recycle(state, crateBars) is treated as a
  // clean full tray, so older callers still count crates correctly.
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
    let crates = 0;
    if (options.fullTray === true || options.trayComplete === true || options.crate === true) {
      crates = 1;
    } else if (options.crates) {
      crates = Math.max(0, Math.floor(Number(options.crates) || 0));
    } else if (amount === T.crateBars) {
      crates = 1;
    }
    data.foil += amount;
    data.chocolatesRecycled += amount;
    data.cratesOpened += crates;
    data.started = true;
    const completed = GW.core.evaluateChallenges ? GW.core.evaluateChallenges(state) : [];
    emit(state, { type: "recycle", count: amount, crates, totalFoil: data.foil, completed });
    return {
      ok: true,
      count: amount,
      crates,
      completed,
      foil: data.foil,
      challenge: data.challenge,
    };
  }

  function recycleTray(state, count) {
    const amount = count === undefined ? T.crateBars : count;
    return recycle(state, amount, { fullTray: true });
  }

  function eat(state) {
    if (!state || !state.data) return { ok: false, reason: "noState" };
    if (state.ended) return { ok: false, reason: "ended" };
    const data = state.data;
    if (data.sugarRushMsLeft > 0) return { ok: false, reason: "sugarActive" };
    data.sugarRushMsLeft = T.sugarRushMs;
    data.started = true;
    emit(state, { type: "sugarStart", durationMs: T.sugarRushMs });
    return { ok: true, durationMs: T.sugarRushMs };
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
    };
  }

  GW.core.tick = tick;
  GW.core.noteAction = noteAction;
  GW.core.recycle = recycle;
  GW.core.recycleTray = recycleTray;
  GW.core.eat = eat;
  GW.core.buyNode = buyNode;
  GW.core.claimGolden = claimGolden;
  // Namespaced aliases: task-2 expected GW.core.economy.recycle historically;
  // both spellings stay identical forever.
  GW.core.economy = {
    tick,
    noteAction,
    recycle,
    recycleTray,
    eat,
    buyNode,
    claimGolden,
    produceBars,
    produceCrates,
  };
})();
