/* OWNER: rules-dev - inspection mode: golden-wrapper probability per chocolate
 * piece, safety guard and per-piece search resolution. */
/* Pure rules: no THREE / DOM / browser globals. Attaches to globalThis.GW. */
(() => {
  const GW = globalThis.GW;
  GW.core = GW.core || {};

  function hasNode(state, id) {
    return !!state && state.data && Array.isArray(state.data.nodes) && state.data.nodes.indexOf(id) >= 0;
  }

  function dataOf(stateOrData) {
    return stateOrData && stateOrData.data ? stateOrData.data : stateOrData;
  }

  function ensureEvents(state) {
    if (!Array.isArray(state.events)) state.events = [];
    return state.events;
  }

  // p(n) = min(pBase * XRayMult * (1 + GrowthMult * n / growthDivisor), cap)
  // The inspection unit is a chocolate piece (contract 1.3): n = huntPieces.
  function goldenChance(state, n) {
    const config = GW.TUNING.golden;
    const data = dataOf(state);
    const fallback = data && Number.isFinite(data.huntPieces) ? data.huntPieces : 0;
    const pieces = Number.isFinite(n) ? n : fallback;
    const xray = hasNode(state, "t3-xray") ? config.xrayMult : 1;
    const growth = hasNode(state, "t3-ratchet") ? config.ratchetGrowthMult : 1;
    const p = config.pBase * xray * (1 + (growth * pieces) / config.growthDivisor);
    return Math.min(p, config.cap);
  }

  // Hard safety net: the golden wrapper is guaranteed after this many inspected
  // chocolates (Golden Tongs lower it). Keeps a run from dragging past ~5 min.
  function goldenGuard(stateOrData) {
    const config = GW.TUNING.golden;
    return hasNode(stateOrData, "t3-goldentongs") ? config.goldenTongsGuard : config.guard;
  }

  function spawnGolden(state) {
    if (!state || !state.data || state.ended) return false;
    const data = state.data;
    if (data.challenge !== 3 || data.huntGolden) return false;
    data.huntGolden = 1;
    state.goldenNotified = true;
    ensureEvents(state).push({ type: "goldenSpawn", pieces: data.huntPieces });
    return true;
  }

  // Resolves `pieces` newly inspected chocolate pieces. Only runs in inspection
  // mode and only until the golden wrapper has spawned (it then waits for the
  // player to claim it with the crosshair).
  function huntTick(state, pieces) {
    if (!state || !state.data || state.ended) return false;
    const data = state.data;
    if (data.challenge !== 3 || data.huntGolden) return false;
    const total = Math.max(0, Math.floor(Number(pieces) || 0));
    const rng = typeof state.rng === "function" ? state.rng : Math.random;
    const guard = goldenGuard(state);
    let spawned = false;
    for (let i = 0; i < total; i += 1) {
      data.huntPieces += 1;
      const forced = data.huntPieces >= guard;
      let rolled = false;
      if (!forced) {
        try {
          rolled = rng() < goldenChance(state, data.huntPieces);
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
