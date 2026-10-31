/* OWNER: rules-dev - inspection mode: golden-wrapper probability, safety guard
 * and per-crate search resolution. */
/* Pure rules: no THREE / DOM / browser globals. Attaches to globalThis.GW. */
(() => {
  const GW = globalThis.GW;
  GW.core = GW.core || {};

  function hasNode(state, id) {
    return state.data.nodes.indexOf(id) >= 0;
  }

  // p(n) = min(pBase * XRayMult * (1 + GrowthMult * n / growthDivisor), cap)
  function goldenChance(state, n) {
    const config = GW.TUNING.golden;
    const crates = Number.isFinite(n) ? n : state.data.huntCrates;
    const xray = hasNode(state, "t3-xray") ? config.xrayMult : 1;
    const growth = hasNode(state, "t3-ratchet") ? config.ratchetGrowthMult : 1;
    const p = config.pBase * xray * (1 + (growth * crates) / config.growthDivisor);
    return Math.min(p, config.cap);
  }

  // Hard safety net: the golden wrapper is guaranteed by this many inspected
  // crates (Golden Tongs lower it). Keeps a run from dragging past ~5 minutes.
  function goldenGuard(state) {
    const config = GW.TUNING.golden;
    return hasNode(state, "t3-goldentongs") ? config.goldenTongsGuard : config.guard;
  }

  function ensureEvents(state) {
    if (!Array.isArray(state.events)) state.events = [];
    return state.events;
  }

  function spawnGolden(state) {
    if (!state || !state.data || state.ended) return false;
    const data = state.data;
    if (data.challenge !== 3 || data.huntGolden) return false;
    data.huntGolden = 1;
    state.goldenNotified = true;
    ensureEvents(state).push({ type: "goldenSpawn", crates: data.huntCrates });
    return true;
  }

  // Resolves `crates` newly inspected crates. Only runs in inspection mode and
  // only until the golden wrapper has spawned (it then waits for a player claim).
  function huntTick(state, crates) {
    if (!state || !state.data || state.ended) return false;
    const data = state.data;
    if (data.challenge !== 3 || data.huntGolden) return false;
    const total = Math.max(0, Math.floor(Number(crates) || 0));
    const rng = typeof state.rng === "function" ? state.rng : Math.random;
    let spawned = false;
    for (let i = 0; i < total; i += 1) {
      data.huntCrates += 1;
      const forced = data.huntCrates >= goldenGuard(state);
      let rolled = false;
      if (!forced) {
        try {
          rolled = rng() < goldenChance(state, data.huntCrates);
        } catch (error) {
          rolled = false;
        }
      }
      if (forced || rolled) {
        spawned = spawnGolden(state) || spawned;
        break;
      }
    }
    return spawned;
  }

  GW.core.goldenChance = goldenChance;
  GW.core.goldenGuard = goldenGuard;
  GW.core.spawnGolden = spawnGolden;
  GW.core.huntTick = huntTick;
})();
