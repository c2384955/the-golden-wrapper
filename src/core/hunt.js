/* OWNER: rules-dev — inspection mode, golden wrapper probability/guard. No THREE/DOM. */
(() => {
  const GW = globalThis.GW;

  GW.core.goldenChance = function goldenChance(state, n) {
    const config = GW.TUNING.golden;
    const has = (id) => state.data.nodes.indexOf(id) >= 0;
    const xray = has("t3-xray") ? config.xrayMult : 1;
    const growth = has("t3-ratchet") ? config.ratchetGrowthMult : 1;
    return Math.min(config.pBase * xray * (1 + (growth * n) / config.growthDivisor), config.cap);
  };

  GW.core.goldenGuard = function goldenGuard(state) {
    const config = GW.TUNING.golden;
    return state.data.nodes.indexOf("t3-goldentongs") >= 0 ? config.goldenTongsGuard : config.guard;
  };
})();
