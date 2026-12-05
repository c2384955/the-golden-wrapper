/* OWNER: lead — boot, menus, save modes, main loop, performance governance. */
(() => {
  const GW = window.GW;
  const COPY = GW.COPY;
  const T = GW.TUNING;
  const $ = (id) => document.getElementById(id);
  /* v0.7.8: the mobile build sets GW.MOBILE before this module runs and loads
   * src/input/touch.js instead of src/input/input.js.  Desktop stays on the
   * pointer-lock input layer and keeps the exact v0.7.7 behaviour.  The build
   * header owns the mobile flag so the desktop artifact never carries it. */
  const MOBILE = !!(GW && GW.MOBILE === true);

  let renderer = null;
  let state = null;
  let playing = false;
  let paused = false;
  let ended = false;
  let lastMobileTouchAt = 0;
  let lastTime = 0;
  let saveAccumulator = 0;
  let lastDprCheck = 0;
  let fpsFrames = 0;
  let fpsTime = 0;
  let diagEnabled = false;
  let diagLastAt = 0;
  let animScaleUntil = 0;
  let lastAutoSaveAt = 0;
  let lastAutoPauseReason = "";
  /* v0.7.7 (docs/20 §3): once the golden is manually unwrapped the rig presents
   * it in front of the camera and the game auto-claims it into the settlement
   * screen after goldenViewMs. The timer only advances while actually playing
   * (pause/lock loss freeze it); an early left-click claim ends it immediately. */
  const GOLDEN_VIEW_FALLBACK_MS = 1500;
  let goldenView = { active: false, elapsed: 0, duration: GOLDEN_VIEW_FALLBACK_MS, done: false };

  function setText(id, value) {
    const node = $(id);
    if (node) node.textContent = value;
  }

  function fillStaticCopy() {
    setText("title-name", COPY.title.name);
    setText("title-subtitle", COPY.title.subtitle);
    setText("title-hint", COPY.title.hint);
    setText("title-controls", COPY.title.controls);
    setText("btn-play", COPY.title.play);
    setText("btn-continue", COPY.title.continue);
    setText("btn-demo", COPY.title.demo);
    setText("btn-again", COPY.end.playAgain);
    setText("title-fact-date", COPY.facts.date);
    setText("title-fact-venue", COPY.facts.venue);
    setText("title-fact-event", COPY.facts.event);
    setText("title-fact-theme", COPY.facts.theme);
    setText("title-fact-tickets", COPY.facts.tickets);
    setText("end-fact-date", COPY.facts.date);
    setText("end-fact-venue", COPY.facts.venue);
    setText("end-fact-event", COPY.facts.event);
    setText("end-fact-theme", COPY.facts.theme);
    setText("end-fact-tickets", COPY.facts.tickets);
    setText("webgl-message", COPY.errors.webgl);
    setText("title-ticket", COPY.facts.tickets);
    setText("credit-design", COPY.credits.design);
    setText("credit-ai-tools", COPY.credits.aiTools);
    setText("credit-engine", COPY.credits.engine);
    setText("credit-art", COPY.credits.art);
    setText("credit-no-copyright", COPY.credits.noCopyright);
    setText("credit-fonts", COPY.credits.fonts);
    if (COPY.diag) {
      setText("diag-title", COPY.diag.title);
      setText("diag-hint", COPY.diag.hint);
    }
    if (MOBILE && COPY.touch) {
      const touch = COPY.touch;
      setText("touch-work-label", touch.work);
      setText("touch-use-label", touch.use);
      setText("touch-work-sub", touch.workSub || touch.hold);
      setText("touch-use-sub", touch.useSub || touch.hold);
      setText("pause-title", touch.paused);
      setText("pause-hint", touch.resume);
      setText("rotate-title", touch.rotateTitle);
      setText("rotate-body", touch.rotateBody);
      setText("btn-fullscreen-title", touch.fullscreen);
      setText("btn-fullscreen-pause", touch.fullscreen);
      setText("btn-debug", touch.debug);
      setText("debug-heading", touch.debugHeading);
      setText("look-sensitivity-label", touch.sensitivity);
      const debugClose = $("btn-debug-close");
      if (debugClose) debugClose.setAttribute("aria-label", touch.debugClose || "CLOSE");
      const pauseButton = $("btn-pause");
      if (pauseButton) pauseButton.setAttribute("aria-label", touch.pause || "PAUSE");
    }
  }

  function applyPixelRatio() {
    if (!renderer) return;
    const ratio = Math.min(window.devicePixelRatio || 1, T.render.pixelRatioCap);
    renderer.setPixelRatio(ratio);
    renderer.setSize(window.innerWidth, window.innerHeight, false);
  }

  function updateContinueButton() {
    const button = $("btn-continue");
    if (!button) return;
    const hasSave = !!(GW.core && GW.core.save && GW.core.save.load());
    button.hidden = !hasSave;
  }

  function makeState(mode) {
    if (mode === "continue") {
      const data = GW.core.save.load();
      if (!data) return null;
      return GW.core.createState({ mode: "continue", data });
    }
    if (mode === "demo") {
      const demo = GW.core.createState({ mode: "demo" });
      demo.data.started = true;
      demo.demoStartedAt = performance.now();
      return demo;
    }
    return GW.core.createState({ mode: "new" });
  }

  /* v0.7.8: one pause/resume path for pointer-lock loss, visibility loss, the
   * mobile pause button and portrait rotation.  On the desktop the observable
   * behaviour is unchanged; on mobile interruptHolds() restores a carried tray
   * and cancels a WORK hold before the overlay freezes the loop. */
  function pauseGame() {
    if (!playing || ended) return;
    if (MOBILE && GW.input && typeof GW.input.interruptHolds === "function") {
      try { GW.input.interruptHolds(); } catch (error) { /* input layer is optional */ }
    }
    if (GW.interaction && GW.interaction.onPrimaryCancel) GW.interaction.onPrimaryCancel();
    if (GW.interaction && typeof GW.interaction.onPause === "function") {
      try { GW.interaction.onPause(); } catch (error) { /* presentation only */ }
    }
    document.body.classList.remove("is-locked");
    document.body.classList.add("is-paused");
    paused = true;
    debugLog("boot", { stage: "pause", viewport: [window.innerWidth, window.innerHeight], visual: window.visualViewport ? [Math.round(window.visualViewport.width), Math.round(window.visualViewport.height)] : null });
    const screen = $("pause-screen");
    if (screen) screen.hidden = false;
  }

  function resumeGame() {
    if (!playing || ended) return;
    paused = false;
    debugLog("boot", { stage: "resume" });
    document.body.classList.remove("is-paused");
    const screen = $("pause-screen");
    if (screen) screen.hidden = true;
    if (GW.input.isFallback && GW.input.isFallback()) return;
    GW.input.enterGame($("game-canvas"));
  }

  function mobilePortrait() {
    return MOBILE && window.innerHeight > window.innerWidth;
  }

  function syncMobileOrientation() {
    if (!MOBILE) return;
    const portrait = mobilePortrait();
    document.body.classList.toggle("is-portrait", portrait);
    if (portrait) {
      debugLog("boot", { stage: "portrait-pause", viewport: [window.innerWidth, window.innerHeight] });
      pauseGame();
    }
  }

  /* ------------------------------------------------------------------ *
   * v0.7.8 on-screen debug log (mobile Safari has no visible console).
   * Enabled by ?debug=1 / ?touchdiag=1 or the title-screen DEBUG LOG button.
   * It records pointer events from touch.js plus boot/loop/error state; it is
   * not part of the game UI and is inert unless enabled.
   * ------------------------------------------------------------------ */
  let debugEnabled = false;
  const debugLines = [];
  const DEBUG_LINE_CAP = 220;
  let debugLastHeartbeat = 0;

  function debugLog(topic, data) {
    if (!debugEnabled) return;
    const now = typeof performance !== "undefined" ? performance.now() / 1000 : 0;
    let detail = "";
    if (data !== undefined) {
      try {
        detail = typeof data === "string" ? data : JSON.stringify(data);
      } catch (error) {
        detail = String(data);
      }
    }
    const line = (now.toFixed(2) + " " + topic + (detail ? " " + detail : "")).slice(0, 600);
    debugLines.push(line);
    if (debugLines.length > DEBUG_LINE_CAP) debugLines.splice(0, debugLines.length - DEBUG_LINE_CAP);
    const body = $("debug-body");
    if (body) body.textContent = debugLines.join("\n");
    const panel = $("debug-panel");
    if (panel) panel.scrollTop = panel.scrollHeight;
  }

  function setDebugEnabled(enabled) {
    debugEnabled = !!enabled;
    const panel = $("debug-panel");
    if (panel) panel.hidden = !debugEnabled;
    if (debugEnabled) {
      debugLines.length = 0;
      debugLog("debug", {
        on: true,
        mobile: MOBILE,
        userAgent: navigator.userAgent,
        viewport: [window.innerWidth, window.innerHeight],
        visualViewport: window.visualViewport
          ? [Math.round(window.visualViewport.width), Math.round(window.visualViewport.height)]
          : null,
        dpr: window.devicePixelRatio,
        pointerEvents: typeof window.PointerEvent,
        touchEvents: "ontouchstart" in window,
      });
    }
  }

  function installDebug() {
    const panel = $("debug-panel");
    if (!panel) return;
    const button = $("btn-debug");
    if (button) button.addEventListener("click", () => setDebugEnabled(!debugEnabled));
    const close = $("btn-debug-close");
    if (close) close.addEventListener("click", () => setDebugEnabled(false));
    window.addEventListener("error", (event) => {
      debugLog("ERROR", {
        message: event && event.message,
        source: event && event.filename,
        line: event && event.lineno,
        col: event && event.colno,
        stack: event && event.error && event.error.stack,
      });
    });
    window.addEventListener("unhandledrejection", (event) => {
      const reason = event && event.reason;
      debugLog("REJECTION", {
        message: reason && reason.message ? reason.message : String(reason),
        stack: reason && reason.stack,
      });
    });
    GW.debug = { log: debugLog, isEnabled: () => debugEnabled };
    if (/(?:\?|&)(debug|touchdiag)=1(?:&|$)/.test(location.search)) setDebugEnabled(true);
  }

  /* Mobile look sensitivity is a device/presentation setting, not part of
   * save v6.  It is stored under its own key so the game save schema is
   * untouched. */
  const MOBILE_SETTINGS_KEY = "golden-wrapper-mobile-settings";

  function readMobileSettings() {
    try {
      const raw = window.localStorage.getItem(MOBILE_SETTINGS_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch (error) {
      return {};
    }
  }

  function writeMobileSettings(settings) {
    try {
      window.localStorage.setItem(MOBILE_SETTINGS_KEY, JSON.stringify(settings));
    } catch (error) {
      /* private mode/storage denial is a silent degradation */
    }
  }

  function installLookSensitivity() {
    const slider = $("look-sensitivity-slider");
    const valueNode = $("look-sensitivity-value");
    if (!slider || !GW.input || typeof GW.input.setLookSensitivity !== "function") return;
    const touch = T.touch || {};
    const num = (value, fallback) => (typeof value === "number" && isFinite(value) ? value : fallback);
    const min = num(touch.lookSensitivityMin, 0.0012);
    const max = num(touch.lookSensitivityMax, 0.008);
    const step = num(touch.lookSensitivityStep, 0.0002);
    const base = num(touch.lookSensitivity, 0.0036);
    slider.min = String(min);
    slider.max = String(max);
    slider.step = String(step);
    const stored = readMobileSettings();
    const initial = GW.input.setLookSensitivity(num(stored.lookSensitivity, base));
    slider.value = String(initial);
    const renderValue = () => {
      if (valueNode) valueNode.textContent = Math.round((GW.input.getLookSensitivity() / base) * 100) + "%";
    };
    renderValue();
    const stop = (event) => { if (event && event.stopPropagation) event.stopPropagation(); };
    const row = $("look-sensitivity");
    if (row) {
      row.addEventListener("pointerdown", stop);
      row.addEventListener("click", stop);
    }
    slider.addEventListener("pointerdown", stop);
    slider.addEventListener("click", stop);
    slider.addEventListener("input", (event) => {
      stop(event);
      const applied = GW.input.setLookSensitivity(Number(slider.value));
      slider.value = String(applied);
      renderValue();
      const settings = readMobileSettings();
      settings.lookSensitivity = applied;
      writeMobileSettings(settings);
      debugLog("settings.lookSensitivity", { value: applied, percent: Math.round((applied / base) * 100) });
    });
    debugLog("settings.lookSensitivity.ready", { min, max, step, base, initial });
  }

  function magic() {
    return (GW.world && GW.world.magic) || null;
  }

  function start(mode) {
    if (!renderer) return;
    const next = makeState(mode);
    if (!next) {
      GW.hud.toast("NO SHIFT TO CONTINUE", 2200);
      updateContinueButton();
      return;
    }
    if (mode === "new") GW.core.save.clear();
    state = next;
    playing = true;
    paused = false;
    ended = false;
    debugLog("boot", { stage: "start", mode, mobile: MOBILE, viewport: [window.innerWidth, window.innerHeight] });
    saveAccumulator = 0;
    animScaleUntil = 0;
    lastAutoPauseReason = "";
    goldenView = { active: false, elapsed: 0, duration: goldenViewDuration(), done: false };
    document.body.classList.remove("is-locked");
    document.body.classList.remove("is-paused");
    document.body.classList.add("is-playing");
    if (MOBILE) document.body.classList.add("is-mobile");
    if (GW.world && typeof GW.world.setAnimationScale === "function") GW.world.setAnimationScale(1);
    GW.world.reset(state);
    if (GW.world.rig && typeof GW.world.rig.reset === "function") GW.world.rig.reset(state);
    if (GW.interaction && typeof GW.interaction.reset === "function") GW.interaction.reset(state);
    const m = magic();
    if (m) {
      if (typeof m.init === "function") m.init(GW.world.scene);
      if (typeof m.reset === "function") m.reset(state);
    }
    if (GW.world.fx && GW.world.fx.init) GW.world.fx.init(GW.world.scene);
    GW.world.board.update(state);
    GW.hud.setVisible(true);
    GW.hud.update(state, "", []);
    // v0.7.6 (docs/19 §5.3): a loaded CONTINUE with bare chocolate in hand and
    // a free tray auto-deposits once (CONTINUE must not persist a "stuck" hand).
    if (GW.interaction && typeof GW.interaction.autoDepositHeldBare === "function") {
      try { GW.interaction.autoDepositHeldBare(); } catch (error) { /* quiet QoL pass */ }
    }
    $("title-screen").hidden = true;
    $("end-screen").hidden = true;
    $("pause-screen").hidden = true;
    const diag = $("diag-panel");
    if (diag) diag.hidden = !diagEnabled;
    const canvas = $("game-canvas");
    GW.input.enterGame(canvas);
    state.lastSaveAt = performance.now();
    /* v0.7.7 (docs/20 §3): a CONTINUE that saved a revealed golden resumes the
     * in-front view and auto-settles instead of leaving the player stuck. */
    if (goldenRevealedNow()) armGoldenView();
    syncMobileOrientation();
  }

  function saveNow() {
    if (!state || state.mode === "demo" || ended) return;
    if (!state.data.started) return;
    if (state.data.challenge >= 3 && state.data.golden && state.data.golden.state === "revealed") {
      // Revealed golden is still claimable; persist it so CONTINUE can finish.
    }
    GW.core.save.write(state.data);
    state.lastSaveAt = performance.now();
    updateContinueButton();
  }

  function throttledAutoSave() {
    const now = typeof performance !== "undefined" ? performance.now() : 0;
    if (now - lastAutoSaveAt < 500) return;
    lastAutoSaveAt = now;
    saveNow();
  }

  function formatTime(ms) {
    const total = Math.max(0, Math.floor(ms / 1000));
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
  }

  function goldenViewDuration() {
    const ms = Number(T.timings && T.timings.goldenViewMs);
    return Number.isFinite(ms) && ms > 0 ? ms : GOLDEN_VIEW_FALLBACK_MS;
  }

  // v0.7.7 (docs/20 §3): the revealed golden lives in front of the camera; this
  // is the world point the reveal glow / claim burst should use.
  function frontOfCamera(distance) {
    const cam = GW.world && GW.world.camera;
    if (!cam || !cam.position || !cam.quaternion) return { x: 0, y: 1.5, z: 0 };
    const d = Number.isFinite(distance) ? distance : 0.6;
    try {
      const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
      return { x: cam.position.x + dir.x * d, y: cam.position.y + dir.y * d, z: cam.position.z + dir.z * d };
    } catch (error) {
      return { x: cam.position.x, y: cam.position.y, z: cam.position.z };
    }
  }

  function goldenRevealedNow() {
    const golden = state && state.data ? state.data.golden : null;
    return !!(golden && typeof golden === "object" && golden.state === "revealed");
  }

  function armGoldenView() {
    goldenView = { active: true, elapsed: 0, duration: goldenViewDuration(), done: false };
  }

  function stopGoldenView() {
    goldenView.active = false;
    goldenView.done = true;
  }

  // Called once per playing frame; after the view window claim the golden so the
  // gold flash + settlement screen play (docs/20 §3 "放到面前查看，金光一闪，结算画面").
  function tickGoldenView(dtMs) {
    if (!goldenView.active || goldenView.done || !state || state.ended) return;
    goldenView.elapsed += Math.max(0, Number(dtMs) || 0);
    if (goldenView.elapsed < goldenView.duration) return;
    stopGoldenView();
    if (GW.interaction && typeof GW.interaction.claimGoldenNow === "function") {
      try {
        if (GW.interaction.claimGoldenNow()) return;
      } catch (error) { /* fall through to the core claim */ }
    }
    if (GW.core && typeof GW.core.claimGolden === "function") {
      try { GW.core.claimGolden(state); } catch (error) { /* ended/claimed guard inside */ }
      if (GW.world && GW.world.rig && typeof GW.world.rig.goldenBurst === "function") {
        try { GW.world.rig.goldenBurst(frontOfCamera(0.55)); } catch (error) { /* cosmetic */ }
      }
    }
  }

  function showEnd() {
    if (ended) return;
    ended = true;
    playing = false;
    paused = false;
    debugLog("boot", { stage: "end" });
    animScaleUntil = 0;
    stopGoldenView();
    if (GW.interaction && typeof GW.interaction.onPause === "function") {
      try { GW.interaction.onPause(); } catch (error) { /* presentation only */ }
    }
    if (GW.world && typeof GW.world.setAnimationScale === "function") GW.world.setAnimationScale(1);
    GW.input.leaveGame();
    document.body.classList.remove("is-locked");
    document.body.classList.remove("is-playing");
    document.body.classList.remove("is-paused");
    GW.hud.setVisible(false);
    if ($("pause-screen")) $("pause-screen").hidden = true;
    $("hud").hidden = true;
    $("end-screen").hidden = false;
    const data = state.data;
    setText("end-time", formatTime(data.elapsedMs));
    setText("end-chocolates", String(Math.floor(data.chocolatesUnwrapped || 0)));
    setText("end-crates", String(Math.floor(data.cratesOpened || 0)));
    // DEMO is a read-only slot: finishing it must never erase the player's
    // active CONTINUE save.
    if (state.mode !== "demo") GW.core.save.clear();
    updateContinueButton();
  }

  function autoReasonText(reason) {
    const reasons = (COPY.auto && COPY.auto.reasons) || {};
    return reasons[reason] || String(reason || "").toUpperCase();
  }

  function handleEvents(events) {
    for (const event of events) {
      if (!event || !event.type) continue;
      if (event.type === "challengeComplete") {
        const key = String(event.challenge) + ".done";
        if (COPY.challenge[key]) GW.hud.banner(COPY.challenge[key], 2100);
        const text = COPY.challenge[key];
        if (text) event.text = text;
        GW.world.board.update(state);
        saveNow();
      } else if (event.type === "nodeBought") {
        const m = magic();
        if (m && typeof m.setAutomation === "function") m.setAutomation(state);
        if (m && typeof m.onNodeBought === "function") m.onNodeBought(state, event.id);
        GW.world.board.update(state);
        saveNow();
        // v0.7.6 (docs/19 §5.3): buying the tray while bare chocolate is held
        // auto-deposits it (core owns the rule; interaction only routes it).
        if (event.id === "t1-tray" && GW.interaction && typeof GW.interaction.autoDepositHeldBare === "function") {
          try { GW.interaction.autoDepositHeldBare(); } catch (error) { /* quiet QoL pass */ }
        }
      } else if (event.type === "detectorInstalled") {
        const m = magic();
        if (m && typeof m.setAutomation === "function") m.setAutomation(state);
        GW.hud.banner(COPY.detector.installed, 1800);
        saveNow();
      } else if (event.type === "autoPourBox") {
        /* v0.7.7 (docs/20 §2.3): the automation now pours its table box into a
         * fixed wrapped heap (the manual pour animation), then unwraps from the
         * heap. The core pour already committed the data; this only plays the
         * "invisible player" pour visual. */
        if (GW.world && GW.world.rig && typeof GW.world.rig.pourBox === "function") {
          try { GW.world.rig.pourBox(event.slot); } catch (error) { /* presentation only */ }
        }
      } else if (event.type === "sugarStart") {
        if (GW.world.fx && GW.world.fx.sugarFlash) GW.world.fx.sugarFlash();
        if (event.freeTaste) GW.hud.flash(COPY.prompt.eatFree.replace("+0.5", "+0.5"), 900);
        saveNow();
      } else if (event.type === "goldenSpawn") {
        if (event.state === "hidden") GW.hud.flash(COPY.prompt.goldenSearch, 1600);
        else if (event.state === "pending") GW.hud.banner(COPY.prompt.goldenClear, 2200);
        saveNow();
      } else if (event.type === "goldenReveal") {
        if (GW.world.rig && typeof GW.world.rig.spawnGolden === "function") {
          GW.world.rig.spawnGolden(state);
        }
        /* docs/20 §3: the revealed wrapper is presented in front of the camera;
         * the reveal glow / claim burst use that front point, not a table spot. */
        let front = null;
        if (GW.world.rig && typeof GW.world.rig.getGoldenPosition === "function") {
          try { front = GW.world.rig.getGoldenPosition(); } catch (error) { front = null; }
        }
        if (!front || !Number.isFinite(Number(front.x)) || !Number.isFinite(Number(front.z))) front = frontOfCamera(0.55);
        if (GW.world.fx && typeof GW.world.fx.goldenReveal === "function") {
          GW.world.fx.goldenReveal({ x: Number(front.x), y: Number(front.y), z: Number(front.z) });
        }
        animScaleUntil = performance.now() + ((T.timings && T.timings.goldenSlowMs) || 700);
        if (GW.world && typeof GW.world.setAnimationScale === "function") {
          GW.world.setAnimationScale((T.timings && T.timings.goldenSlowScale) || 0.35);
        }
        const banner = (COPY.prompt && (COPY.prompt.goldenFound || COPY.prompt.goldenRevealed)) || "THE GOLDEN WRAPPER";
        GW.hud.banner(banner, 2200);
        armGoldenView();
        saveNow();
      } else if (event.type === "goldenClaimed") {
        stopGoldenView();
        showEnd();
      } else if (event.type === "autoPaused") {
        const reason = event.reason || "";
        if (reason !== lastAutoPauseReason) {
          lastAutoPauseReason = reason;
          GW.hud.banner(COPY.auto.paused + " · " + autoReasonText(reason), 1800);
        }
      } else if (event.type === "automationStarted") {
        lastAutoPauseReason = "";
      } else if (event.type === "autoPryDone" || event.type === "autoBoxPlaced") {
        throttledAutoSave();
      } else if (event.type === "autoUnwrapPiece" || event.type === "autoExportPiece") {
        throttledAutoSave();
      } else if (
        event.type === "boxPoured" ||
        event.type === "boxPlaced" ||
        event.type === "boxTaken" ||
        event.type === "tableBoxTaken" ||
        event.type === "pry" ||
        event.type === "chocolatesPlaced" ||
        event.type === "chocolatePicked" ||
        event.type === "trayPicked" ||
        event.type === "trayMoved" ||
        event.type === "stackEmptied" ||
        event.type === "unwrap" ||
        event.type === "export" ||
        event.type === "trayPour" ||
        event.type === "saveRequested"
      ) {
        saveNow();
      }
    }
  }

  function updateDiag(now) {
    if (!diagEnabled || !playing || ended) return;
    if (now - diagLastAt < 250) return;
    diagLastAt = now;
    const panel = $("diag-panel");
    const body = $("diag-body");
    if (!panel || !body || panel.hidden) return;
    const labels = COPY.diag || {};
    let info = {};
    try {
      info = (GW.input.getDiag && GW.input.getDiag()) || {};
    } catch (error) {
      info = {};
    }
    const stateInfo = (GW.input.getLockState && GW.input.getLockState()) || {};
    const locked = !!stateInfo.locked;
    const first = Array.isArray(info.firstDeltas) ? info.firstDeltas.slice(0, 6) : [];
    let manual = {};
    try {
      manual = (GW.interaction && GW.interaction.getDebug && GW.interaction.getDebug()) || {};
    } catch (error) {
      manual = {};
    }
    const latency = typeof manual.lastClickLatencyMs === "number" ? manual.lastClickLatencyMs : -1;
    const dispatchFrame = typeof manual.lastDispatchFrame === "number" ? manual.lastDispatchFrame : -1;
    const lines = [
      `${labels.target || "LOCK TARGET"}: ${info.targetId || stateInfo.targetId || "game-canvas"}`,
      `${labels.raw || "RAW INPUT"}: ${info.rawMode ? "yes" : "no"}`,
      `${labels.requests || "REQUESTS"}: ${info.requestCount != null ? info.requestCount : stateInfo.requestCount || 0}`,
      `${labels.losses || "LOCK LOSSES"}: ${info.lockLossCount != null ? info.lockLossCount : stateInfo.lockLossCount || 0}`,
      `${labels.spikes || "SPIKES FILTERED"}: ${info.spikeDrops != null ? info.spikeDrops : stateInfo.spikeDrops || 0}`,
      `${labels.moves || "MOVEMENTS"}: ${info.moveCount != null ? info.moveCount : 0}`,
      `${labels.deltas || "FIRST DELTAS"}: ${first.length ? JSON.stringify(first) : "—"}`,
      `${labels.focus || "FOCUS"}: ${info.focusCount != null ? info.focusCount : 0} / ${info.blurCount != null ? info.blurCount : 0}`,
      `${labels.visibility || "VISIBILITY"}: ${document.hidden ? "hidden" : "visible"}`,
      `${labels.cursor || "CURSOR HIDDEN"}: ${locked ? "yes" : "no"}`,
      `${labels.latency || "CLICK TO ACTION"}: ${latency >= 0 ? latency + " ms" : "—"}`,
      `${labels.dispatch || "DISPATCH FRAME"}: ${dispatchFrame >= 0 ? dispatchFrame : "—"}`,
      `${labels.error || "LAST ERROR"}: ${info.lastError || "—"}`
    ];
    body.textContent = lines.join("\n");
  }

  function updateAnimationScale(now) {
    if (!GW.world || typeof GW.world.setAnimationScale !== "function") return;
    if (ended || !playing) {
      GW.world.setAnimationScale(1);
      return;
    }
    if (animScaleUntil && now >= animScaleUntil) {
      animScaleUntil = 0;
      GW.world.setAnimationScale(1);
      return;
    }
    if (animScaleUntil) {
      GW.world.setAnimationScale((T.timings && T.timings.goldenSlowScale) || 0.35);
    }
  }

  function loop(now) {
    requestAnimationFrame(loop);
    const dtMs = lastTime ? Math.min(now - lastTime, 100) : 16;
    lastTime = now;

    if (playing && !paused && !ended && state) {
      updateAnimationScale(now);
      GW.input.update(dtMs / 1000);
      GW.core.tick(state, dtMs);
      const events = Array.isArray(state.events) ? state.events.splice(0) : [];
      GW.interaction.update(dtMs / 1000);
      GW.world.update(dtMs / 1000, state, events);
      GW.hud.update(state, GW.interaction.getPrompt(), events);
      if (GW.world.board && GW.world.board.update) GW.world.board.update(state);
      handleEvents(events);
      tickGoldenView(dtMs);
      saveAccumulator += dtMs;
      if (saveAccumulator >= T.save.intervalMs) {
        saveAccumulator = 0;
        saveNow();
      }
    } else if (renderer && GW.world.scene && GW.world.camera) {
      renderer.render(GW.world.scene, GW.world.camera);
    }

    updateDiag(now);

    // Lightweight FPS governor: lower the pixel ratio only when sustainedly slow.
    if (playing && !paused && !ended) {
      fpsFrames += 1;
      fpsTime += dtMs;
      if (fpsTime > 3000) {
        const fps = (fpsFrames * 1000) / fpsTime;
        if (fps < T.render.lowFpsThreshold && now - lastDprCheck > 5000) {
          const current = renderer.getPixelRatio();
          const steps = T.render.pixelRatioSteps;
          const currentIndex = steps.indexOf(current);
          const next = steps[Math.min(steps.length - 1, (currentIndex < 0 ? 0 : currentIndex) + 1)];
          if (next && next < current) {
            renderer.setPixelRatio(next);
            renderer.setSize(window.innerWidth, window.innerHeight, false);
            lastDprCheck = now;
          }
        }
        fpsFrames = 0;
        fpsTime = 0;
      }
    }

    if (debugEnabled && now - debugLastHeartbeat > 1000) {
      debugLastHeartbeat = now;
      let diag = null;
      try { diag = GW.input && GW.input.getDiag ? GW.input.getDiag() : null; } catch (error) { diag = null; }
      const counters = diag && diag.counters ? diag.counters : {};
      const info = renderer && renderer.info && renderer.info.render ? renderer.info.render : {};
      debugLog("loop", {
        playing,
        paused,
        ended,
        state: !!state,
        draws: info.calls,
        tris: info.triangles,
        dpr: renderer ? renderer.getPixelRatio() : null,
        viewport: [window.innerWidth, window.innerHeight],
        visual: window.visualViewport
          ? [Math.round(window.visualViewport.width), Math.round(window.visualViewport.height)]
          : null,
        pointer: {
          down: counters.pointerDownCount,
          primary: counters.primaryDownCount,
          secondary: counters.secondaryDownCount,
          pause: counters.pauseCount,
          interrupt: counters.interruptCount,
          workProgress: counters.holdProgressWrites,
        },
        hold: diag ? diag.holdProgress : null,
      });
    }
  }

  function init() {
    fillStaticCopy();
    updateContinueButton();
    diagEnabled = location.search.indexOf("diag=1") >= 0;
    const canvas = $("game-canvas");
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: false,
        powerPreference: "high-performance",
        alpha: false,
      });
    } catch (error) {
      $("webgl-screen").hidden = false;
      return;
    }
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.setClearColor(0x090c12, 1);
    applyPixelRatio();

    GW.world.init(renderer, null);
    if (GW.world.rig && typeof GW.world.rig.init === "function") {
      try {
        GW.world.rig.init(GW.world.scene);
      } catch (error) {
        // A rig failure must not prevent the title screen from loading; the
        // v0.7 integration tests cover the real API.
      }
    }
    GW.world.resize(window.innerWidth, window.innerHeight);
    if (GW.world.board) GW.world.board.init(GW.world.scene);
    const m = magic();
    if (m && typeof m.init === "function") {
      try {
        m.init(GW.world.scene);
      } catch (error) {
        // magic is cosmetic; the title screen still loads.
      }
    }
    if (GW.world.fx) GW.world.fx.init(GW.world.scene);
    GW.hud.init();
    GW.hud.setVisible(false);
    installDebug();
    debugLog("boot", { stage: "init", mobile: MOBILE, webgl: !!renderer });

    GW.input.init({
      canvas,
      onPrimary: () => {
        if (playing && !paused && !ended) GW.interaction.onPrimary();
      },
      onPrimaryUp: () => {
        if (playing && !paused && !ended && GW.interaction.onPrimaryUp) GW.interaction.onPrimaryUp();
      },
      onPrimaryCancel: () => {
        if (GW.interaction && GW.interaction.onPrimaryCancel) GW.interaction.onPrimaryCancel();
      },
      onSecondaryDown: () => {
        if (playing && !paused && !ended) GW.interaction.onSecondaryDown();
      },
      onSecondaryUp: () => {
        if (playing && !paused && !ended) GW.interaction.onSecondaryUp();
      },
      onHint: (message) => GW.hud.toast(message, 4200),
      onPauseRequested: () => pauseGame(),
      onPointerLockLost: () => pauseGame(),
      onPointerLockGained: () => {
        document.body.classList.add("is-locked");
        document.body.classList.remove("is-paused");
        paused = false;
        $("pause-screen").hidden = true;
      },
    });
    GW.interaction.init({ camera: GW.world.camera });
    installLookSensitivity();

    $("btn-play").addEventListener("click", () => start("new"));
    $("btn-continue").addEventListener("click", () => start("continue"));
    $("btn-demo").addEventListener("click", () => start("demo"));
    $("btn-again").addEventListener("click", () => start("new"));
    $("pause-screen").addEventListener("click", () => resumeGame());

    window.addEventListener("resize", () => {
      applyPixelRatio();
      GW.world.resize(window.innerWidth, window.innerHeight);
      syncMobileOrientation();
    });
    window.addEventListener("orientationchange", syncMobileOrientation);
    if (MOBILE) {
      document.body.classList.add("is-mobile");
      /* Some mobile browsers emit a window blur while the browser chrome is
       * being interacted with (for example the address bar appearing during a
       * tap near the bottom edge).  Do not mistake that for an app switch: a
       * blur within ~900 ms of a real touch is ignored; visibilitychange still
       * pauses when the page is actually hidden. */
      window.addEventListener("pointerdown", () => {
        lastMobileTouchAt = performance.now();
      }, true);
      window.addEventListener("blur", () => {
        if (performance.now() - lastMobileTouchAt < 900) return;
        if (playing && !ended && !paused) pauseGame();
      });
    }
    document.addEventListener("visibilitychange", () => {
      if (document.hidden && !(GW.input.isFallback && GW.input.isFallback())) pauseGame();
    });
    syncMobileOrientation();

    GW.app = {
      get state() { return state; },
      get playing() { return playing; },
      get paused() { return paused; },
      get ended() { return ended; },
      get renderer() { return renderer; },
      start,
      saveNow,
      showEnd,
      pause: () => pauseGame(),
      resume: () => resumeGame(),
    };

    if (location.search.indexOf("qa=1") >= 0) {
      GW.app.qa = { start, saveNow, showEnd };
    }

    requestAnimationFrame(loop);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
