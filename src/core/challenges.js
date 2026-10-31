/* OWNER: rules-dev - three challenge gates and completion events. */
/* Pure rules: no THREE / DOM / browser globals. Attaches to globalThis.GW. */
(() => {
  const GW = globalThis.GW;
  GW.core = GW.core || {};
  const T = GW.TUNING;

  function challengeName(n) {
    return GW.COPY.challenge[String(n)] || "";
  }

  function challengeProgress(state) {
    const data = state.data;
    if (data.challenge === 1) {
      return {
        n: Math.min(data.chocolatesRecycled, T.challenge1Bars),
        total: T.challenge1Bars,
        ratio: Math.min(1, data.chocolatesRecycled / T.challenge1Bars),
      };
    }
    if (data.challenge === 2) {
      const ids = T.challenge2Nodes;
      const n = ids.filter((id) => data.nodes.indexOf(id) >= 0).length;
      return { n, total: ids.length, ratio: ids.length ? n / ids.length : 0 };
    }
    return { n: data.huntGolden ? 1 : 0, total: 1, ratio: data.huntGolden ? 1 : 0 };
  }

  function ensureEvents(state) {
    if (!Array.isArray(state.events)) state.events = [];
    return state.events;
  }

  // Evaluates challenge 1 and 2 completions in order. Challenge 3 is only
  // completed by claiming the golden wrapper (economy.claimGolden). Returns
  // the list of challenge numbers completed by this call; every completion is
  // also pushed to state.events as {type:'challengeComplete', challenge:n}.
  function evaluateChallenges(state) {
    if (!state || !state.data) return [];
    const data = state.data;
    const events = ensureEvents(state);
    const completed = [];

    if (data.challenge === 1 && data.chocolatesRecycled >= T.challenge1Bars) {
      data.challenge = T.challenge1UnlockChallenge;
      completed.push(1);
      events.push({ type: "challengeComplete", challenge: 1 });
    }
    if (data.challenge === 2) {
      const allMachines = T.challenge2Nodes.every((id) => data.nodes.indexOf(id) >= 0);
      if (allMachines) {
        data.challenge = T.challenge2UnlockChallenge;
        completed.push(2);
        events.push({ type: "challengeComplete", challenge: 2 });
      }
    }
    return completed;
  }

  GW.core.challengeName = challengeName;
  GW.core.challengeProgress = challengeProgress;
  GW.core.evaluateChallenges = evaluateChallenges;
})();
