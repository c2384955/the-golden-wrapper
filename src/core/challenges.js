/* OWNER: core-rules (rules) - three challenge gates and completion events
 * (docs/16 §4/§5/§9.1).
 *
 *   C1 First Shift: manualUnwrapped >= challenge1Bars (15). Automation cannot
 *      complete it (T2 is still locked), so the counter is manual-only.
 *   C2 Automate the Line: own the three magic nodes (auto-pry / auto-unwrap /
 *      auto-export); the automatic line keeps running after completion.
 *   C3: owning t3-detector + claiming the revealed golden wrapper, or clearing
 *      all 50 crates and claiming the last-box golden. The reveal/claim rules
 *      live in core/golden.js; this module only reports progress and fires the
 *      frozen golden.onChallengeThree hook once when challenge 3 starts.
 */
/* Pure rules: no THREE / DOM / browser globals. Attaches to globalThis.GW. */
(() => {
  const GW = globalThis.GW;
  GW.core = GW.core || {};
  const T = GW.TUNING || {};

  function challengeName(n) {
    const copy = (GW.COPY && GW.COPY.challenge) || {};
    return copy[String(n)] || "";
  }

  function goldenStateOf(data) {
    const golden = data && data.golden && typeof data.golden === "object" ? data.golden : null;
    return golden ? golden.state : null;
  }

  function challengeProgress(state) {
    const data = state && state.data ? state.data : state;
    if (!data) return { n: 0, total: 1, ratio: 0 };
    if (data.challenge === 1) {
      const bars = Math.max(1, Number(T.challenge1Bars) || 15);
      const manual = Math.max(0, Math.floor(Number(data.manualUnwrapped) || 0));
      return { n: Math.min(manual, bars), total: bars, ratio: Math.min(1, manual / bars) };
    }
    if (data.challenge === 2) {
      const ids = Array.isArray(T.challenge2Nodes) ? T.challenge2Nodes : [];
      const owned = ids.filter((id) => Array.isArray(data.nodes) && data.nodes.indexOf(id) >= 0).length;
      return { n: owned, total: ids.length, ratio: ids.length ? owned / ids.length : 0 };
    }
    const stateName = goldenStateOf(data);
    const resolved = stateName === "revealed" || stateName === "claimed";
    return { n: resolved ? 1 : 0, total: 1, ratio: resolved ? 1 : 0, goldenState: stateName };
  }

  function ensureEvents(state) {
    if (!Array.isArray(state.events)) state.events = [];
    return state.events;
  }

  // Evaluates challenge 1 and 2 completions in order. Challenge 3 is only
  // completed by claiming the golden wrapper (economy.claimGolden). Returns the
  // challenge numbers completed by this call; every completion is also pushed
  // to state.events as {type:'challengeComplete', challenge:n}. Entering
  // challenge 3 calls the frozen golden hook exactly once.
  function evaluateChallenges(state) {
    if (!state || !state.data) return [];
    const data = state.data;
    const events = ensureEvents(state);
    const completed = [];
    const bars = Math.max(1, Number(T.challenge1Bars) || 15);

    if (data.challenge === 1 && Number(data.manualUnwrapped || 0) >= bars) {
      data.challenge = Number(T.challenge1UnlockChallenge) || 2;
      completed.push(1);
      events.push({ type: "challengeComplete", challenge: 1 });
    }
    if (data.challenge === 2) {
      const ids = Array.isArray(T.challenge2Nodes) ? T.challenge2Nodes : [];
      const allInstalled = ids.length > 0 && ids.every((id) => Array.isArray(data.nodes) && data.nodes.indexOf(id) >= 0);
      if (allInstalled) {
        data.challenge = Number(T.challenge2UnlockChallenge) || 3;
        completed.push(2);
        events.push({ type: "challengeComplete", challenge: 2 });
        const golden = GW.core.golden;
        if (golden && typeof golden.onChallengeThree === "function") {
          try {
            golden.onChallengeThree(state);
          } catch (error) {
            // The golden hook must never break challenge progression.
          }
        }
      }
    }
    return completed;
  }

  GW.core.challengeName = challengeName;
  GW.core.challengeProgress = challengeProgress;
  GW.core.evaluateChallenges = evaluateChallenges;
})();
