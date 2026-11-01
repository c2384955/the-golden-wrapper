/* OWNER: interaction-dev — v0.7.4 text-only HUD. No clickable elements.
 *
 * docs/16 §9.4:
 *   - the v0.7.3 "auto rate" line is gone; #hud-rate is repurposed to one
 *     automation state line: AUTO · RUNNING / PAUSED / IDLE read from
 *     GW.core.automation.status(state);
 *   - FOIL supports x.5 (2 FOIL/bar economy + free taste +0.5);
 *   - C1 progress is manualUnwrapped/15, C2 is n/3 AUTOMATIONS, C3 is the
 *     objective hint (buy the detector / clear 50 crates / aim at the detector /
 *     claim the wrapper);
 *   - +FOIL flashes on unwrap/export/auto pieces/free taste; banners for
 *     autoPaused / goldenReveal / detectorInstalled;
 *   - hand/tray/sugar lines are unchanged.
 *
 * docs/19 §5.3 (v0.7.6): #hud-detector is a HAND-ONLY line — visible only while
 * GW.interaction.getDetectorHeld() is true, refreshed every frame from
 * world.magic.getDetectorHint() with COPY.detector.hint ({arrow}/{range}).
 * GW.hud.getDetectorText() exposes the line for QA.  Still no new buttons.
 *
 * The shell owns the crosshair ring markup/CSS (#crosshair-ring /
 * #crosshair-ring-progress); this module only writes the SVG dash offset and the
 * .active class.  Text stays COPY-driven; no new DOM elements or buttons.
 */
(() => {
  const GW = window.GW;
  GW.hud = GW.hud || {};
  const COPY = GW.COPY;
  const T = GW.TUNING;
  const TRAY_CAPACITY = (T.layout && T.layout.tray && T.layout.tray.capacity) || 72;
  const CHALLENGE1_BARS = typeof T.challenge1Bars === "number" ? T.challenge1Bars : 15;
  const CHALLENGE2_NODES =
    (Array.isArray(T.challenge2Nodes) && T.challenge2Nodes.length
      ? T.challenge2Nodes
      : ["t2-auto-pry", "t2-auto-unwrap", "t2-auto-export"]);
  // 2 * PI * r with r = 16 (the circle in shell.html); the CSS dasharray is the
  // same number so progress is a pure offset write (no layout, no new assets).
  const RING_CIRCUMFERENCE = 100.53;

  let elements = null;
  let last = {};
  let bannerUntil = 0;
  let foilPulseUntil = 0;
  let flashUntil = 0;
  let promptPulseUntil = 0;
  let lastFoil = 0;
  let foilPrimed = false;
  let lastAutoText = "";
  let toastTimer = 0;
  let unwrapRatio = 0;
  let lastDetectorText = "";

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

  // FOIL is a half-integer currency in v0.7.4 (free taste +0.5): print whole
  // values with thousands separators and the half as ".5" (never ".0").
  function formatFoil(value) {
    const number = typeof value === "number" && isFinite(value) ? value : 0;
    const rounded = Math.round(number * 10) / 10;
    const whole = Math.floor(rounded);
    const fraction = Math.round((rounded - whole) * 10) / 10;
    if (fraction >= 0.5) return whole.toLocaleString("en-GB") + ".5";
    return whole.toLocaleString("en-GB");
  }

  function showBanner(text, durationMs) {
    if (!elements || !elements.banner || !text) return;
    setText(elements.banner, text);
    elements.banner.classList.add("visible");
    bannerUntil = performance.now() + (durationMs || 1600);
  }

  // One small line just under the crosshair: +N FOIL, tool installed, etc.
  function showFlash(text, durationMs) {
    if (!elements || !text) return;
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
      tray: el("hud-tray"),
      detector: el("hud-detector"),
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
      ring: el("crosshair-ring"),
      ringProgress: el("crosshair-ring-progress"),
      demoBadge: el("hud-demo-badge"),
      flash: null,
    };
    if (elements.ringProgress && !elements.ringProgress.style.strokeDasharray) {
      elements.ringProgress.style.strokeDasharray = String(RING_CIRCUMFERENCE);
    }
    if (elements.hud) elements.flash = makeFlash();
    last = {};
    unwrapRatio = 0;
    lastFoil = 0;
    foilPrimed = false;
    lastAutoText = "";
    lastDetectorText = "";
  };

  GW.hud.setVisible = function setVisible(visible) {
    if (!elements || !elements.hud) return;
    elements.hud.hidden = !visible;
    if (!visible) GW.hud.setUnwrapProgress(0);
  };

  /* Hold ring (docs/16 §9.4 generalised hold): ratio 0..1 fills the ring
   * clockwise.  Used by BOTH the unwrap hold and the 700 ms pour hold.
   * 0 hides the ring.  Pure style writes, no layout reads. */
  GW.hud.setUnwrapProgress = function setUnwrapProgress(ratio) {
    const value = Math.max(0, Math.min(1, typeof ratio === "number" && isFinite(ratio) ? ratio : 0));
    unwrapRatio = value;
    if (!elements) return;
    const ring = elements.ring;
    const progress = elements.ringProgress;
    if (ring) {
      const active = value > 0.001;
      if (ring.classList.contains("active") !== active) ring.classList.toggle("active", active);
    }
    if (progress) {
      const offset = RING_CIRCUMFERENCE * (1 - value);
      progress.style.strokeDashoffset = offset.toFixed(2);
    }
  };

  // v0.7.4 alias: the ring is no longer unwrap-only (it also times the pour).
  GW.hud.setHoldProgress = GW.hud.setUnwrapProgress;

  GW.hud.getUnwrapProgress = function getUnwrapProgress() {
    return unwrapRatio;
  };

  GW.hud.getHoldProgress = GW.hud.getUnwrapProgress;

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

  function automationStatus(state) {
    const automation = GW.core && GW.core.automation;
    if (!automation || typeof automation.status !== "function") return null;
    try {
      const status = automation.status(state);
      return status && typeof status === "object" ? status : null;
    } catch (error) {
      return null;
    }
  }

  function automationText(status) {
    if (!status || status.installed !== true) {
      return (COPY.hud && COPY.hud.autoIdle) || "AUTO · IDLE";
    }
    if (status.paused === true) return (COPY.hud && COPY.hud.autoPaused) || "AUTO · PAUSED";
    return (COPY.hud && COPY.hud.autoRunning) || "AUTO · RUNNING";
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

  function trayUnlocked(data, derived) {
    if (typeof derived.trayUnlocked === "boolean") return derived.trayUnlocked;
    if (data && data.tray) return true;
    const nodes = data && Array.isArray(data.nodes) ? data.nodes : [];
    return nodes.indexOf("t1-tray") >= 0;
  }

  function ownsNode(data, derived, id) {
    if (derived && Array.isArray(derived.nodes)) return derived.nodes.indexOf(id) >= 0;
    const nodes = data && Array.isArray(data.nodes) ? data.nodes : [];
    return nodes.indexOf(id) >= 0;
  }

  function updateHandAndTray(state, derived) {
    const hand = elements.hand;
    const tray = elements.tray;
    const data = state.data;
    const items = Array.isArray(data.hand) ? data.hand : [];
    const handCount = typeof derived.handCount === "number" ? derived.handCount : items.length;
    const handMax = typeof derived.handCapacity === "number" ? derived.handCapacity : 1;
    const trayInfo = data.tray && typeof data.tray === "object" ? data.tray : null;
    const trayCount =
      typeof derived.trayCount === "number" ? derived.trayCount : trayInfo ? Math.max(0, Math.floor(trayInfo.chocolates || 0)) : 0;
    const trayMax = typeof derived.trayCapacity === "number" ? derived.trayCapacity : TRAY_CAPACITY;
    if (hand) {
      hand.hidden = false;
      setText(hand, COPY.hud.hand.replace("{n}", String(handCount)).replace("{max}", String(handMax)));
    }
    if (tray) {
      if (trayUnlocked(data, derived)) {
        tray.hidden = false;
        setText(tray, COPY.hud.tray.replace("{n}", String(trayCount)).replace("{max}", String(trayMax)));
      } else {
        tray.hidden = true;
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Carried detector line (docs/19 §5.3): #hud-detector is HAND-ONLY and shows
  // the live COPY.detector.hint template with world.magic's arrow/range.  The
  // line is refreshed every frame while held and hidden otherwise.
  // ---------------------------------------------------------------------------

  function detectorHeldNow() {
    const interaction = GW.interaction;
    if (interaction && typeof interaction.getDetectorHeld === "function") {
      try {
        return !!interaction.getDetectorHeld();
      } catch (error) {
        // fall through to magic
      }
    }
    const magic = GW.world && GW.world.magic;
    if (magic && typeof magic.isDetectorCarried === "function") {
      try {
        return !!magic.isDetectorCarried();
      } catch (error) {
        // fall through
      }
    }
    if (magic && typeof magic.getDetectorState === "function") {
      try {
        const value = magic.getDetectorState();
        return !!(value && value.carried);
      } catch (error) {
        return false;
      }
    }
    return false;
  }

  function detectorHintNow(state) {
    const magic = GW.world && GW.world.magic;
    if (!magic || typeof magic.getDetectorHint !== "function") return null;
    let player = null;
    if (GW.interaction && typeof GW.interaction.getPlayer === "function") {
      try {
        player = GW.interaction.getPlayer();
      } catch (error) {
        player = null;
      }
    }
    try {
      return magic.getDetectorHint(state, player) || null;
    } catch (error) {
      return null;
    }
  }

  function detectorLineText(state) {
    const copy = (COPY && COPY.detector) || {};
    const hint = detectorHintNow(state);
    if (!hint || hint.available === false) return copy.noSignal || "DETECTOR · NO SIGNAL";
    const template = copy.hint || "DETECTOR · {arrow} · {range}";
    const arrow = typeof hint.arrow === "string" && hint.arrow ? hint.arrow : "·";
    let range = typeof hint.range === "string" && hint.range ? hint.range : "";
    if (!range && typeof hint.near === "boolean") range = hint.near ? copy.near || "NEAR" : copy.far || "FAR";
    if (!range && typeof hint.distance === "number") range = hint.distance <= 3 ? copy.near || "NEAR" : copy.far || "FAR";
    if (!range) range = copy.far || "FAR";
    return template.replace("{arrow}", arrow).replace("{range}", range);
  }

  function updateDetectorLine(state) {
    if (!elements) return;
    const node = elements.detector;
    if (!detectorHeldNow()) {
      lastDetectorText = "";
      if (node && !node.hidden) node.hidden = true;
      return;
    }
    const text = detectorLineText(state);
    lastDetectorText = text;
    if (!node) return;
    node.hidden = false;
    setText(node, text);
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
    if (data) last.foil = Number(data.foil) || 0;
  }

  // C1/C2/C3 progress lines (docs/16 §4/§9.4).  The data fields are
  // authoritative; core.challengeProgress is only the fallback while the v6
  // rules are mid-landing.
  function updateChallengeProgress(state, data, derived) {
    const node = elements.challengeProgress;
    if (!node) return;
    const challenge = Math.floor(Number(data.challenge) || 1);
    const progress = readProgress(state);
    if (challenge === 1) {
      const manual = Number.isFinite(Number(data.manualUnwrapped))
        ? Number(data.manualUnwrapped)
        : Number.isFinite(Number(derived.manualUnwrapped))
          ? Number(derived.manualUnwrapped)
          : Math.floor(Number(progress.n) || 0);
      setText(node, `${Math.max(0, Math.floor(manual))}/${CHALLENGE1_BARS}`);
      return;
    }
    if (challenge === 2) {
      let count = 0;
      for (const id of CHALLENGE2_NODES) if (ownsNode(data, derived, id)) count += 1;
      if (!count && Number.isFinite(Number(progress.n))) count = Math.max(0, Math.floor(progress.n));
      const template = (COPY.hud && COPY.hud.automationsProgress) || (COPY.challenge && COPY.challenge.automations) || "{n}/3 AUTOMATIONS";
      setText(node, template.replace("{n}", String(Math.min(count, CHALLENGE2_NODES.length))));
      return;
    }
    setText(node, goldenObjective(data, derived));
  }

  // C3 objective hint: detector/clear-50/aim/claim (docs/16 §7/§9.4).
  function goldenObjective(data, derived) {
    const golden = data.golden && typeof data.golden === "object" ? data.golden : null;
    const goldenState = golden ? String(golden.state || "") : "";
    const detectorOwned =
      typeof derived.detectorOwned === "boolean" ? derived.detectorOwned : ownsNode(data, derived, "t3-detector");
    const promptCopy = COPY.prompt || {};
    const detectorCopy = COPY.detector || {};
    if (goldenState === "revealed") {
      return promptCopy.goldenRevealed || promptCopy.claim || "CLAIM THE GOLDEN WRAPPER";
    }
    if (goldenState === "claimed") return promptCopy.goldenRevealed || "CLAIM THE GOLDEN WRAPPER";
    if (goldenState === "hidden") return promptCopy.goldenClose || "THE GOLDEN WRAPPER IS CLOSE";
    if (detectorOwned) {
      if (goldenState === "pending") return promptCopy.goldenSearch || "SEARCH THE PILE FOR THE GOLDEN WRAPPER";
      return detectorCopy.noSignal || promptCopy.goldenSearch || "SEARCH THE PILE";
    }
    return promptCopy.goldenClear || "BUY THE FOIL DETECTOR · OR CLEAR ALL 50 CRATES";
  }

  function pauseReasonText(reason) {
    const reasons = (COPY.auto && COPY.auto.reasons) || {};
    return typeof reasons[reason] === "string" ? reasons[reason] : "";
  }

  GW.hud.update = function update(state, prompt, events) {
    if (!elements || !state || !state.data) return;
    const nowMs = performance.now();
    const data = state.data;
    const derived = readDerived(state);

    // ---- FOIL (x.5 formatting + delta flash) ----
    const foil = Number(data.foil) || 0;
    setText(elements.foil, formatFoil(foil));
    let foilGain = 0;
    if (!foilPrimed) {
      // CONTINUE/DEMO may start with FOIL already banked: do not flash it.
      foilPrimed = true;
      lastFoil = foil;
    } else if (foil > lastFoil + 1e-9) {
      foilGain = Math.round((foil - lastFoil) * 10) / 10;
      lastFoil = foil;
      foilPulseUntil = nowMs + 260;
    } else if (foil < lastFoil) {
      lastFoil = foil;
    }

    // ---- AUTO line: #hud-rate is the automation status, not a rate ----
    const auto = automationStatus(state);
    const autoText = automationText(auto);
    lastAutoText = autoText;
    setText(elements.rate, autoText);
    updateHandAndTray(state, derived);
    updateDetectorLine(state);

    const challengeName = readChallengeName(data.challenge);
    setText(
      elements.challengeTitle,
      COPY.hud.challenge.replace("{n}", data.challenge).replace("{name}", challengeName)
    );
    updateChallengeProgress(state, data, derived);

    setText(elements.time, formatTime(data.elapsedMs || 0));
    setText(elements.prompt, prompt || "");
    updateCrosshair(prompt || "", nowMs);

    const sugarRushMsLeft = Math.max(0, Number(data.sugarRushMsLeft) || 0);
    const sugarActive = typeof derived.sugarActive === "boolean" ? derived.sugarActive : sugarRushMsLeft > 0;
    if (sugarActive) {
      if (elements.sugar) elements.sugar.hidden = false;
      setText(elements.sugarLabel, COPY.hud.sugarRush.replace("{time}", formatCountdown(sugarRushMsLeft)));
      const sugarTotal = Number(T.sugarRushMs) > 0 ? Number(T.sugarRushMs) : 120000;
      const ratio = Math.max(0, Math.min(1, sugarRushMsLeft / sugarTotal));
      if (elements.sugarFill) elements.sugarFill.style.transform = `scaleX(${ratio.toFixed(3)})`;
    } else if (elements.sugar) {
      elements.sugar.hidden = true;
    }

    // ---- events: +FOIL fallbacks, banners (docs/16 §6.3/§9.4) ----
    if (events && events.length) {
      for (const event of events) {
        if (!event || !event.type) continue;
        if (event.type === "freeTaste" && !(foilGain > 0)) {
          showFlash(`+${formatFoil(0.5)} ${COPY.hud.foil}`, 1200);
        } else if (event.type === "unwrap" || event.type === "export" || event.type === "trayPour") {
          // The authoritative gain is the data.foil delta above (per-piece
          // v6 transactions); these events only keep the "+FOIL" feedback
          // alive when a harness applies the event without a foil delta.
          if (!(foilGain > 0) && Number.isFinite(Number(event.foilGain ?? event.gained))) {
            const gain = Math.max(0, Number(event.foilGain ?? event.gained));
            if (gain > 0) showFlash(`+${formatFoil(gain)} ${COPY.hud.foil}`, 1200);
          }
        } else if (event.type === "autoPaused") {
          const reason = pauseReasonText(event.reason);
          const text = ((COPY.auto && COPY.auto.paused) || "AUTOMATION PAUSED") + (reason ? " · " + reason : "");
          showBanner(text, 1800);
        } else if (event.type === "goldenReveal") {
          showBanner((COPY.prompt && COPY.prompt.goldenRevealed) || "THE GOLDEN WRAPPER", 2200);
        } else if (event.type === "detectorInstalled") {
          showBanner((COPY.detector && COPY.detector.installed) || "FOIL DETECTOR INSTALLED", 2200);
        } else if (event.type === "sugarStart") {
          showBanner("SUGAR RUSH", 1200);
        } else if (event.type === "challenge" && event.text) {
          showBanner(event.text);
        } else if (event.type === "goldenSpawn") {
          if (event.state === "revealed") {
            showBanner((COPY.prompt && COPY.prompt.goldenRevealed) || "THE GOLDEN WRAPPER", 2200);
          } else if (event.state === undefined) {
            showBanner(COPY.prompt.goldenClose, 2000);
          }
        } else if (event.type === "crateEmptied") {
          showFlash(COPY.prompt.crateEmpty, 900);
        }
      }
    }

    // Foil-gain flash is applied after events so a same-frame banner never
    // starves the small +N line (events and delta can both describe the gain).
    if (foilGain > 0) showFlash(`+${formatFoil(foilGain)} ${COPY.hud.foil}`, 1200);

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

  // Small crosshair-adjacent line: "+3 FOIL", "+0.5 FOIL", "INSTALLED · CROWBAR".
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

  // QA helpers (pure reads; docs/16 §9.4 new HUD facts).
  GW.hud.getAutoText = function getAutoText() {
    return lastAutoText;
  };
  GW.hud.formatFoil = formatFoil;
  GW.hud.getFlashText = function getFlashText() {
    return elements && elements.flash ? elements.flash.textContent : "";
  };
  GW.hud.getBannerText = function getBannerText() {
    return elements && elements.banner ? elements.banner.textContent : "";
  };
  GW.hud.getPromptText = function getPromptText() {
    return elements && elements.prompt ? elements.prompt.textContent : "";
  };
  GW.hud.getChallengeProgressText = function getChallengeProgressText() {
    return elements && elements.challengeProgress ? elements.challengeProgress.textContent : "";
  };
  // docs/19 §5.3/§6: text of the #hud-detector line ("" while not carried).
  GW.hud.getDetectorText = function getDetectorText() {
    return lastDetectorText;
  };
})();
