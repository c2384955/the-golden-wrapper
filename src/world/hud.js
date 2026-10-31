/* OWNER: interaction-dev — text-only HUD. No clickable elements. */
(() => {
  const GW = window.GW;
  GW.hud = GW.hud || {};
  const COPY = GW.COPY;

  let elements = null;
  let last = {};
  let bannerTimer = 0;
  let bannerUntil = 0;

  function el(id) {
    return document.getElementById(id);
  }

  function setText(node, value) {
    if (!node) return;
    const text = String(value);
    if (node.textContent !== text) node.textContent = text;
  }

  let previousToastTimer = 0;

  function formatTime(ms) {
    const total = Math.max(0, Math.floor(ms / 1000));
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
  }

  function formatCountdown(ms) {
    const total = Math.max(0, Math.ceil(ms / 1000));
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
  }

  function showBanner(text, durationMs) {
    if (!elements) return;
    setText(elements.banner, text);
    elements.banner.classList.add("visible");
    bannerUntil = performance.now() + (durationMs || 1600);
  }

  GW.hud.init = function init() {
    elements = {
      hud: el("hud"),
      foil: el("hud-foil-value"),
      rate: el("hud-rate"),
      challengeTitle: el("hud-challenge-title"),
      challengeProgress: el("hud-challenge-progress"),
      time: el("hud-time-value"),
      prompt: el("hud-prompt"),
      sugar: el("hud-sugar"),
      sugarLabel: el("hud-sugar-label"),
      sugarFill: el("hud-sugar-fill"),
      banner: el("hud-banner"),
      crosshair: el("crosshair"),
      demoBadge: el("hud-demo-badge"),
    };
  };

  GW.hud.setVisible = function setVisible(visible) {
    if (!elements) return;
    elements.hud.hidden = !visible;
  };

  GW.hud.update = function update(state, prompt, events) {
    if (!elements) return;
    const data = state.data;
    const derived = GW.core.derived(state);
    setText(elements.foil, Math.floor(data.foil).toLocaleString("en-GB"));
    setText(elements.rate, derived.autoRate > 0 ? COPY.hud.rate.replace("{rate}", derived.autoRate.toFixed(1).replace(/\.0$/, "")) : "");
    const challengeName = GW.core.challengeName ? GW.core.challengeName(data.challenge) : COPY.challenge[String(data.challenge)] || "";
    setText(elements.challengeTitle, COPY.hud.challenge.replace("{n}", data.challenge).replace("{name}", challengeName));
    const progress = GW.core.challengeProgress ? GW.core.challengeProgress(state) : { n: 0, total: 0 };
    if (data.challenge === 1) {
      setText(elements.challengeProgress, `${progress.n}/${progress.total}`);
    } else if (data.challenge === 2) {
      setText(elements.challengeProgress, COPY.challenge.machines.replace("{n}", progress.n));
    } else {
      setText(elements.challengeProgress, COPY.prompt.goldenClose);
    }
    setText(elements.time, formatTime(data.elapsedMs));
    setText(elements.prompt, prompt || "");
    if (elements.crosshair) elements.crosshair.classList.toggle("hit", !!prompt);

    if (derived.sugarActive) {
      elements.sugar.hidden = false;
      setText(elements.sugarLabel, COPY.hud.sugarRush.replace("{time}", formatCountdown(data.sugarRushMsLeft)));
      const ratio = Math.max(0, Math.min(1, data.sugarRushMsLeft / GW.TUNING.sugarRushMs));
      if (elements.sugarFill) elements.sugarFill.style.transform = `scaleX(${ratio.toFixed(3)})`;
    } else {
      elements.sugar.hidden = true;
    }

    if (events && events.length) {
      for (const event of events) {
        if (event.type === "challenge" && event.text) showBanner(event.text);
        if (event.type === "sugarStart") showBanner("SUGAR RUSH", 1200);
        if (event.type === "goldenSpawn") showBanner(COPY.prompt.goldenClose, 2000);
      }
    }

    if (bannerUntil && performance.now() > bannerUntil) {
      elements.banner.classList.remove("visible");
      bannerUntil = 0;
    }
    if (elements.demoBadge) elements.demoBadge.hidden = state.mode !== "demo";
  };

  GW.hud.banner = function banner(text, durationMs) {
    showBanner(text, durationMs);
  };

  GW.hud.toast = function toast(text, durationMs) {
    const node = el("toast");
    if (!node) return;
    setText(node, text);
    node.classList.add("visible");
    clearTimeout(previousToastTimer);
    previousToastTimer = setTimeout(() => node.classList.remove("visible"), durationMs || 2600);
  };
})();
