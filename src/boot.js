/* OWNER: lead — boot, menus, save modes, main loop, performance governance. */
(() => {
  const GW = window.GW;
  const COPY = GW.COPY;
  const T = GW.TUNING;
  const $ = (id) => document.getElementById(id);

  let renderer = null;
  let state = null;
  let playing = false;
  let paused = false;
  let ended = false;
  let lastTime = 0;
  let saveAccumulator = 0;
  let lastDprCheck = 0;
  let fpsFrames = 0;
  let fpsTime = 0;
  let diagEnabled = false;
  let diagLastAt = 0;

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
    const hasSave = !!GW.core.save.load();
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
    saveAccumulator = 0;
    document.body.classList.remove("is-locked");
    GW.world.reset(state);
    if (GW.world.rig && typeof GW.world.rig.reset === "function") GW.world.rig.reset(state);
    GW.interaction.reset(state);
    if (GW.world.objects && GW.world.objects.reset) GW.world.objects.reset(state);
    if (GW.world.objects && GW.world.objects.setAutomation) GW.world.objects.setAutomation(state);
    if (GW.world.fx && GW.world.fx.init) GW.world.fx.init(GW.world.scene);
    GW.world.board.update(state);
    GW.hud.setVisible(true);
    GW.hud.update(state, "", []);
    $("title-screen").hidden = true;
    $("end-screen").hidden = true;
    $("pause-screen").hidden = true;
    const diag = $("diag-panel");
    if (diag) diag.hidden = !diagEnabled;
    const canvas = $("game-canvas");
    GW.input.enterGame(canvas);
    state.lastSaveAt = performance.now();
  }

  function saveNow() {
    if (!state || state.mode === "demo" || ended) return;
    if (!state.data.started) return;
    GW.core.save.write(state.data);
    state.lastSaveAt = performance.now();
    updateContinueButton();
  }

  function formatTime(ms) {
    const total = Math.max(0, Math.floor(ms / 1000));
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
  }

  function showEnd() {
    if (ended) return;
    ended = true;
    playing = false;
    paused = false;
    GW.input.leaveGame();
    document.body.classList.remove("is-locked");
    GW.hud.setVisible(false);
    $("pause-screen").hidden = true;
    $("hud").hidden = true;
    $("end-screen").hidden = false;
    setText("end-time", formatTime(state.data.elapsedMs));
    setText("end-chocolates", String(Math.floor(state.data.chocolatesRecycled)));
    setText("end-crates", String(Math.floor(state.data.cratesOpened)));
    // DEMO is a read-only slot: finishing it must never erase the player's
    // active CONTINUE save.
    if (state.mode !== "demo") GW.core.save.clear();
    updateContinueButton();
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
        GW.world.objects.setAutomation(state);
        GW.world.board.update(state);
        saveNow();
      } else if (event.type === "sugarStart") {
        if (GW.world.fx) GW.world.fx.sugarFlash();
      } else if (event.type === "goldenSpawn") {
        if (GW.world.rig && typeof GW.world.rig.spawnGolden === "function") {
          GW.world.rig.spawnGolden(state);
        } else if (GW.world.objects) {
          GW.world.objects.spawnGolden(state);
        }
        if (GW.world.fx) GW.world.fx.goldenBeam();
      } else if (event.type === "goldenClaimed") {
        showEnd();
      } else if (
        event.type === "boxPoured" ||
        event.type === "pileEmptied" ||
        event.type === "pry" ||
        event.type === "chocolatesPlaced" ||
        event.type === "chocolatePicked" ||
        event.type === "trayPicked" ||
        event.type === "trayMoved" ||
        event.type === "trayDocked" ||
        event.type === "stackEmptied" ||
        event.type === "recycle" ||
        event.type === "conveyorDeposit" ||
        event.type === "unwrap" ||
        event.type === "saveRequested"
      ) {
        // v0.7.3 progress checkpoints: poured/place/pick/stack/tray/conveyor
        // changes are worth a write without waiting for the 3 s interval.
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

  function loop(now) {
    requestAnimationFrame(loop);
    const dtMs = lastTime ? Math.min(now - lastTime, 100) : 16;
    lastTime = now;

    if (playing && !paused && !ended && state) {
      GW.input.update(dtMs / 1000);
      GW.core.tick(state, dtMs);
      const events = Array.isArray(state.events) ? state.events.splice(0) : [];
      GW.interaction.update(dtMs / 1000);
      GW.world.update(dtMs / 1000, state, events);
      GW.hud.update(state, GW.interaction.getPrompt(), events);
      if (GW.world.board && GW.world.board.update) GW.world.board.update(state);
      handleEvents(events);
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
    if (GW.world.fx) GW.world.fx.init(GW.world.scene);
    GW.hud.init();
    GW.hud.setVisible(false);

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
      onPointerLockLost: () => {
        if (!playing || ended) return;
        if (GW.interaction && GW.interaction.onPrimaryCancel) GW.interaction.onPrimaryCancel();
        document.body.classList.remove("is-locked");
        paused = true;
        $("pause-screen").hidden = false;
      },
      onPointerLockGained: () => {
        document.body.classList.add("is-locked");
        paused = false;
        $("pause-screen").hidden = true;
      },
    });
    GW.interaction.init({ camera: GW.world.camera });

    $("btn-play").addEventListener("click", () => start("new"));
    $("btn-continue").addEventListener("click", () => start("continue"));
    $("btn-demo").addEventListener("click", () => start("demo"));
    $("btn-again").addEventListener("click", () => start("new"));
    $("pause-screen").addEventListener("click", () => {
      if (!playing || ended) return;
      paused = false;
      $("pause-screen").hidden = true;
      // In genuine keyboard fallback a click just resumes the keyboard mode;
      // requesting the lock on every fallback click would loop.  A retry is only
      // attempted while the input layer is waiting for a gesture (transient
      // failure) or after a normal Esc release.
      if (GW.input.isFallback()) return;
      GW.input.enterGame(canvas);
    });

    window.addEventListener("resize", () => {
      applyPixelRatio();
      GW.world.resize(window.innerWidth, window.innerHeight);
    });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden && playing && !ended && !GW.input.isFallback()) {
        if (GW.interaction && GW.interaction.onPrimaryCancel) GW.interaction.onPrimaryCancel();
        paused = true;
        $("pause-screen").hidden = false;
      }
    });

    GW.app = {
      get state() { return state; },
      get playing() { return playing; },
      get paused() { return paused; },
      get ended() { return ended; },
      get renderer() { return renderer; },
      start,
      saveNow,
      showEnd,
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
