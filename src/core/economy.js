/* OWNER: rules-dev — economy, Sugar Rush, time, auto production. No THREE/DOM. */
(() => {
  const GW = globalThis.GW;

  function emit(state, event) {
    state.events.push(event);
  }

  GW.core.tick = function tick(state, dtMs) {
    const dt = Math.max(0, Math.min(dtMs, 100));
    if (state.paused || state.ended) return state.events;
    if (state.data.started) state.data.elapsedMs += dt;
    if (state.data.sugarRushMsLeft > 0) {
      state.data.sugarRushMsLeft = Math.max(0, state.data.sugarRushMsLeft - dt);
      if (state.data.sugarRushMsLeft === 0) emit(state, { type: "sugarEnd" });
    }
    return state.events;
  };

  GW.core.recycle = function recycle(state, count) {
    const n = Math.max(0, count | 0);
    if (!n) return { ok: false };
    state.data.chocolatesRecycled += n;
    state.data.foil += n;
    state.data.started = true;
    emit(state, { type: "recycle", count: n });
    return { ok: true, count: n };
  };

  GW.core.eat = function eat(state) {
    if (state.data.sugarRushMsLeft > 0) return { ok: false, reason: "sugarActive" };
    state.data.sugarRushMsLeft = GW.TUNING.sugarRushMs;
    state.data.started = true;
    emit(state, { type: "sugarStart" });
    return { ok: true };
  };

  GW.core.buyNode = function buyNode(state, id) {
    return { ok: false, reason: "notImplemented" };
  };

  GW.core.claimGolden = function claimGolden(state) {
    return { ok: false, reason: "notImplemented" };
  };
})();
