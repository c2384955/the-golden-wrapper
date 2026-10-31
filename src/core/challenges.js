/* OWNER: rules-dev — challenge gates and completion events. No THREE/DOM. */
(() => {
  const GW = globalThis.GW;

  GW.core.challengeName = function challengeName(n) {
    return GW.COPY.challenge[String(n)] || "";
  };

  GW.core.challengeProgress = function challengeProgress(state) {
    const data = state.data;
    if (data.challenge === 1) {
      return { n: Math.min(data.chocolatesRecycled, GW.TUNING.challenge1Bars), total: GW.TUNING.challenge1Bars };
    }
    if (data.challenge === 2) {
      const ids = GW.TUNING.challenge2Nodes;
      const n = ids.filter((id) => data.nodes.indexOf(id) >= 0).length;
      return { n, total: ids.length };
    }
    return { n: 0, total: 0 };
  };
})();
