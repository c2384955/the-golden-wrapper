/* OWNER: interaction-dev — text-only HUD. No clickable elements.
 *
 * v0.7.1 additions (docs/10 §2.3): "PAD n/12" (wrapped chocolates on the tear
 * pad), "IN HAND n/max" and "TRAY n/24" (bare chocolates) text lines under the
 * FOIL counter, and a single-dot crosshair (the shell owns the dot CSS; this
 * module only toggles .hit and the subtle focus pulse).
 */
(() => {
  const GW = window.GW;
  GW.hud = GW.hud || {};
  const COPY = GW.COPY;
  const T = GW.TUNING;
  const TRAY_CAPACITY = (T.layout && T.layout.tray && T.layout.tray.capacity) || 24;
  const PAD_CAPACITY = (T.layout && T.layout.pad && T.layout.pad.capacity) || 12;

  let elements = null;
  let last = {};
  let bannerUntil = 0;
  let foilPulseUntil = 0;
  let flashUntil = 0;
  let promptPulseUntil = 0;
  let lastFoil = 0;
  let toastTimer = 0;

  function el(id) {
    return document.getElementById(id);
  }

  function setText(node, value) {
    if (!node) return;
    const text = String(value);
    if (node.textContent !== text) node.textContent = text;
  }

  function formatTime(ms) {
    const total = Math.max(0, Math.floor(ms / 1000));
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
  }

  function formatCountdown(ms) {
    const total = Math.max(0, Math.ceil(ms / 1000));
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
  }

  function showBanner(text, durationMs) {
    if (!elements || !elements.banner) return;
    setText(elements.banner, text);
    elements.banner.classList.add("visible");
    bannerUntil = performance.now() + (durationMs || 1600);
  }

  // One small line just under the crosshair: +N FOIL, tool installed, etc.
  function showFlash(text, durationMs) {
    if (!elements) return;
    if (elements.flash) setText(elements.flash, text);
    flashUntil = performance.now() + (durationMs || 1200);
    promptPulseUntil = performance.now() + 400;
  }

  // A small "+3 FOIL" line under the crosshair prompt; inline styles keep the
  // shell untouched (the HUD must not add clickable elements).
  function makeFlash() {
    const node = document.createElement("div");
    node.id = "hud-foil-flash";
    node.setAttribute("aria-live", "polite");
    Object.assign(node.style, {
      position: "absolute",
      left: "50%",
      top: "calc(50% + 52px)",
      transform: "translateX(-50%)",
      color: "#ffd76a",
      fontFamily: "system-ui, sans-serif",
      fontSize: "12px",
      letterSpacing: "0.18em",
      textShadow: "0 1px 10px #000",
      opacity: "0",
      transition: "opacity 160ms ease",
      pointerEvents: "none",
      whiteSpace: "nowrap",
    });
    const hud = elements.hud || document.body;
    hud.appendChild(node);
    return node;
  }

  GW.hud.init = function init() {
    elements = {
      hud: el("hud"),
      foil: el("hud-foil-value"),
      rate: el("hud-rate"),
      hand: el("hud-hand"),
      pad: el("hud-pad"),
      tray: el("hud-tray"),
      challengeTitle: el("hud-challenge-title"),
      challengeProgress: el("hud-challenge-progress"),
      time: el("hud-time-value"),
      prompt: el("hud-prompt"),
      sugar: el("hud-sugar"),
      sugarLabel: el("hud-sugar-label"),
      sugarFill: el("hud-sugar-fill"),
      banner: el("hud-banner"),
      crosshair: el("crosshair"),
      crosshairDot: el("crosshair-dot"),
      demoBadge: el("hud-demo-badge"),
      flash: null,
    };
    if (elements.hud) elements.flash = makeFlash();
    last = {};
  };

  GW.hud.setVisible = function setVisible(visible) {
    if (!elements || !elements.hud) return;
    elements.hud.hidden = !visible;
  };

  function readDerived(state) {
    if (GW.core && typeof GW.core.derived === "function") {
      try {
        return GW.core.derived(state) || {};
      } catch (error) {
        return {};
      }
    }
    return {};
  }

  function readChallengeName(challenge) {
    if (GW.core && typeof GW.core.challengeName === "function") {
      const name = GW.core.challengeName(challenge);
      if (name) return name;
    }
    return (COPY.challenge && COPY.challenge[String(challenge)]) || "";
  }

  function readProgress(state) {
    if (GW.core && typeof GW.core.challengeProgress === "function") {
      try {
        return GW.core.challengeProgress(state) || { n: 0, total: 0 };
      } catch (error) {
        return { n: 0, total: 0 };
      }
    }
    return { n: 0, total: 0 };
  }

  function updateCrosshair(prompt, nowMs) {
    const crosshair = elements.crosshair;
    if (!crosshair) return;
    const hit = !!prompt;
    if (crosshair.classList.contains("hit") !== hit) crosshair.classList.toggle("hit", hit);
    if (hit) {
      // Single dot: the shell draws the dot; a tiny pulse is the only feedback.
      const pulse = 1 + 0.12 * (0.5 + 0.5 * Math.sin(nowMs / 140));
      crosshair.style.transform = `translate(-50%, -50%) scale(${pulse.toFixed(3)})`;
    } else {
      crosshair.style.transform = "";
    }
  }

  function updateHandAndTray(state, derived) {
    const hand = elements.hand;
    const pad = elements.pad;
    const tray = elements.tray;
    const data = state.data;
    const handCount =
      typeof derived.handCount === "number"
        ? derived.handCount
        : Array.isArray(data.hand)
          ? data.hand.length
          : 0;
    const handMax = typeof derived.handCapacity === "number" ? derived.handCapacity : 1;
    const trayCount = typeof derived.trayCount === "number" ? derived.trayCount : 0;
    const trayMax = typeof derived.trayCapacity === "number" ? derived.trayCapacity : TRAY_CAPACITY;
    const padCount =
      typeof derived.padCount === "number"
        ? derived.padCount
        : data.tearPad && typeof data.tearPad.wrapped === "number"
          ? data.tearPad.wrapped
          : 0;
    const padMax = typeof derived.padCapacity === "number" ? derived.padCapacity : PAD_CAPACITY;
    if (hand) {
      hand.hidden = false;
      setText(hand, COPY.hud.hand.replace("{n}", String(handCount)).replace("{max}", String(handMax)));
    }
    if (pad) {
      pad.hidden = false;
      setText(pad, COPY.hud.pad.replace("{n}", String(padCount)).replace("{max}", String(padMax)));
    }
    if (tray) {
      tray.hidden = false;
      setText(tray, COPY.hud.tray.replace("{n}", String(trayCount)).replace("{max}", String(trayMax)));
    }
  }

  function updateFoilFlash(data, nowMs) {
    if (elements.flash) {
      elements.flash.style.opacity = nowMs < flashUntil ? "1" : "0";
    }
    if (elements.foil) {
      if (nowMs < foilPulseUntil) {
        const t = (foilPulseUntil - nowMs) / 260;
        elements.foil.style.transform = `scale(${(1 + 0.18 * t).toFixed(3)})`;
        elements.foil.style.color = "#ffe9a8";
      } else {
        elements.foil.style.transform = "";
        elements.foil.style.color = "";
      }
    }
    if (elements.prompt && nowMs < promptPulseUntil) {
      elements.prompt.style.color = "#ffe9a8";
    } else if (elements.prompt) {
      elements.prompt.style.color = "";
    }
    if (data) last.foil = Math.floor(data.foil);
  }

  GW.hud.update = function update(state, prompt, events) {
    if (!elements || !state || !state.data) return;
    const nowMs = performance.now();
    const data = state.data;
    const derived = readDerived(state);

    const foil = Math.floor(data.foil || 0);
    setText(elements.foil, foil.toLocaleString("en-GB"));
    if (foil > lastFoil) {
      foilPulseUntil = nowMs + 260;
    }
    const rateText =
      derived.autoRate > 0 ? COPY.hud.rate.replace("{rate}", derived.autoRate.toFixed(1).replace(/\.0$/, "")) : "";
    setText(elements.rate, rateText);
    updateHandAndTray(state, derived);

    const challengeName = readChallengeName(data.challenge);
    setText(
      elements.challengeTitle,
      COPY.hud.challenge.replace("{n}", data.challenge).replace("{name}", challengeName)
    );
    const progress = readProgress(state);
    if (data.challenge === 1) {
      setText(elements.challengeProgress, `${progress.n}/${progress.total}`);
    } else if (data.challenge === 2) {
      setText(elements.challengeProgress, COPY.challenge.machines.replace("{n}", progress.n));
    } else {
      setText(elements.challengeProgress, COPY.prompt.goldenClose);
    }

    setText(elements.time, formatTime(data.elapsedMs || 0));
    setText(elements.prompt, prompt || "");
    updateCrosshair(prompt || "", nowMs);

    if (derived.sugarActive) {
      if (elements.sugar) elements.sugar.hidden = false;
      setText(
        elements.sugarLabel,
        COPY.hud.sugarRush.replace("{time}", formatCountdown(data.sugarRushMsLeft || 0))
      );
      const ratio = Math.max(0, Math.min(1, (data.sugarRushMsLeft || 0) / T.sugarRushMs));
      if (elements.sugarFill) elements.sugarFill.style.transform = `scaleX(${ratio.toFixed(3)})`;
    } else if (elements.sugar) {
      elements.sugar.hidden = true;
    }

    if (events && events.length) {
      for (const event of events) {
        if (!event || !event.type) continue;
        if (event.type === "recycle" && event.count) {
          showFlash(`+${event.count} ${COPY.hud.foil}`, 1200);
        } else if (event.type === "sugarStart") {
          showBanner("SUGAR RUSH", 1200);
        } else if (event.type === "challenge" && event.text) {
          showBanner(event.text);
        } else if (event.type === "goldenSpawn") {
          showBanner(COPY.prompt.goldenClose, 2000);
        } else if (event.type === "crateEmptied") {
          showFlash(COPY.prompt.crateEmpty, 900);
        }
      }
    }

    if (bannerUntil && nowMs > bannerUntil) {
      if (elements.banner) elements.banner.classList.remove("visible");
      bannerUntil = 0;
    }
    if (elements.demoBadge) elements.demoBadge.hidden = state.mode !== "demo";
    updateFoilFlash(data, nowMs);
  };

  GW.hud.banner = function banner(text, durationMs) {
    showBanner(text, durationMs);
  };

  // Small crosshair-adjacent line: "+3 FOIL", "INSTALLED · CROWBAR", ...
  GW.hud.flash = function flash(text, durationMs) {
    showFlash(text, durationMs);
  };

  GW.hud.toast = function toast(text, durationMs) {
    const node = el("toast");
    if (!node) return;
    setText(node, text);
    node.classList.add("visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => node.classList.remove("visible"), durationMs || 2600);
  };
})();
