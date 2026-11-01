/* OWNER: interaction-dev — pointer lock, keyboard, fallback turning, raw input.
 *
 * v0.7 mouse hardening (docs/09 §5):
 *   - one stable lock target: #game-canvas (never body, never a second element);
 *   - requestPointerLock({unadjustedMovement:true}) first, plain request only if
 *     the raw option is not supported (rawSensitivity vs sensitivity);
 *   - the cursor is never warped, clamped or simulated — only movementX/Y is read;
 *   - after a lock gain every movement is discarded for lockGraceMs, then a single
 *     movement event with |dx|+|dy| > spikePx that follows an idle gap > 50ms is
 *     dropped (the classic first-event warp) — no per-event "ignore next" hacks;
 *   - a transient rejection (NotAllowedError/SecurityError/WrongDocumentError/…)
 *     never falls back permanently: the layer raises awaitingGesture, boot shows
 *     CLICK TO LOOK, and the next click retries.  Only NotSupportedError or two
 *     genuine failures switch to keyboard look; Q/E/R/F work only in fallback;
 *   - action clicks never request the lock; only PLAY/resume/retry do.
 *   - getLockState()/getDiag() expose the numbers the ?diag=1 overlay renders.
 */
(() => {
  const GW = window.GW;
  const L = GW.TUNING.layout.look;

  function numberOr(value, fallback) {
    return typeof value === "number" && isFinite(value) ? value : fallback;
  }

  // Frozen contract values live in tuning.json; the fallbacks keep this module
  // correct while the rules layer is still landing (same numbers as docs/09).
  const RAW_SENSITIVITY = numberOr(L.rawSensitivity, 0.0055);
  const NORMAL_SENSITIVITY = numberOr(L.sensitivity, 0.0022);
  const LOCK_GRACE_MS = numberOr(L.lockGraceMs, 400);
  const SPIKE_PX = numberOr(L.spikePx, 400);
  // After the time-based grace the browser can still deliver the cursor warp as
  // a burst of many small events (observed: 22 events, 334 degrees of yaw).
  // The settle guard drops movement until the browser has been quiet for
  // SETTLE_QUIET_MS, with a hard cap so a player who starts moving immediately
  // is never locked out of look for long.
  const SETTLE_QUIET_MS = numberOr(L.lockSettleQuietMs, 140);
  const SETTLE_CAP_MS = numberOr(L.lockSettleCapMs, 500);
  // Startup look budget: even a late warp that slips through grace/settle may
  // not turn the view by more than STARTUP_BUDGET_RAD during the first
  // STARTUP_BUDGET_MS after the lock gain (a 334 deg snap becomes <= ~34 deg).
  const STARTUP_BUDGET_MS = numberOr(L.startupLookBudgetMs, 900);
  const STARTUP_BUDGET_RAD = numberOr(L.startupLookBudgetRad, 0.6);
  // Small residual warp movement after a long idle gap, e.g. (0,2)/(0,3)px.
  const NOISE_IDLE_MS = numberOr(L.noiseIdleMs, 100);
  const NOISE_PX = numberOr(L.noisePx, 4);
  const PITCH_LIMIT = (numberOr(L.pitchLimitDeg, 80) * Math.PI) / 180;
  const FALLBACK_YAW_RATE = numberOr(L.fallbackYawRate, 1.8);
  const FALLBACK_PITCH_RATE = numberOr(L.fallbackPitchRate, 1.2);
  const IDLE_GAP_MS = 50; // a warp always follows a pause in movement
  const LOCK_TARGET_ID = "game-canvas";
  const MAX_FIRST_DELTAS = 6;
  const MAX_RECENT_DELTAS = 12;
  const POINTERLOCKERROR_GRACE_MS = 350;
  const DUPLICATE_ERROR_WINDOW_MS = 400;
  // Transient = the request was refused for now, not by policy.  docs/09 §5.2
  // requires these to stay retryable instead of silently switching to keyboard.
  const TRANSIENT_ERROR_NAMES = {
    NotAllowedError: true,
    SecurityError: true,
    WrongDocumentError: true,
    InvalidStateError: true,
    AbortError: true,
  };
  const TRANSIENT_ERROR_MESSAGE =
    /user exited|not valid for pointer lock|not allowed|gesture|document is not active|not focused|focus|sandbox|pointer lock|permission|immediately after/i;

  // QA-only plain-lock mode: ?qa=1&mouse=plain forces the plain request so a
  // headless CDP run can exercise the real pointer-lock movement path on a
  // browser that rejects unadjustedMovement.  Normal play always tries raw.
  const QA_PLAIN_MODE = (() => {
    try {
      const params = new URLSearchParams(window.location.search);
      return params.get("qa") === "1" && params.get("mouse") === "plain";
    } catch (error) {
      return false;
    }
  })();

  GW.input = {};

  let canvas = null;
  let playing = false;
  let locked = false;
  let fallback = false;
  let fallbackReason = "";
  let hintShown = false;
  let awaitingGesture = false;
  let requestInFlight = false;
  let requestUsedRaw = false;
  let rawRequestUnsupported = false;
  let pendingErrorCheckAt = 0;
  let genuineFailures = 0;
  let hintShownAt = 0;
  let lastError = "";
  let lastErrorAt = -10000;
  let pendingErrorCheckArmed = false;
  let lockGainedAt = 0;
  let graceUntil = 0;
  let settling = false;
  let settleCapAt = 0;
  let lastMoveAt = 0;
  let startupUntil = 0;
  let startupUsed = 0;
  let startupExhausted = false;
  let secondaryHeld = false;
  // v0.7.3 additive: the interaction layer owns the long-press hold; the input
  // layer only forwards the physical button state (up/cancel).  Mouse look and
  // pointer-lock behaviour are unchanged.
  let primaryHeld = false;
  let lookYaw = 0;
  let lookPitch = 0;

  // Diagnostics (docs/09 §5.1: read by boot's ?diag=1 overlay).
  let requestCount = 0;
  let rejectCount = 0;
  let lockLossCount = 0;
  let spikeDrops = 0;
  let graceDrops = 0;
  let settleDrops = 0;
  let noiseDrops = 0;
  let startupClampDrops = 0;
  let moveCount = 0;
  let focusCount = 0;
  let blurCount = 0;
  let visibilityHiddenCount = 0;
  let rawMode = false;
  let firstDeltas = [];
  const recentDeltas = [];

  // v0.7.2 manual-flow diagnostics (docs/12 §4.1): interaction.getDebug()
  // reports click -> core-dispatch latency; the input layer only exposes the
  // timestamp/high-water mark of the last accepted action click.  No pointer
  // lock request, cursor change or movement filtering happens on action clicks.
  let lastActionAt = 0;
  let actionClickCount = 0;

  const keys = Object.create(null);
  const callbacks = {};
  const debugLog = [];

  function noteActionClick(event) {
    actionClickCount += 1;
    const stamp =
      event && typeof event.timeStamp === "number" && event.timeStamp > 0
        ? event.timeStamp
        : performance.now();
    lastActionAt = stamp;
  }

  function note(message) {
    debugLog.push(message);
    if (debugLog.length > 64) debugLog.shift();
  }

  function targetId() {
    if (canvas && canvas.id) return canvas.id;
    return LOCK_TARGET_ID;
  }

  function activeSensitivity() {
    return rawMode ? RAW_SENSITIVITY : NORMAL_SENSITIVITY;
  }

  function clampPitch() {
    lookPitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, lookPitch));
  }

  function emitHint() {
    if (hintShown) return;
    hintShown = true;
    hintShownAt = performance.now();
    note("hint");
    if (callbacks.onHint) callbacks.onHint(GW.COPY.errors.pointerLock);
  }

  function canControl() {
    return playing && (locked || fallback);
  }

  // v0.7.3 additive channels for the long-press unwrap (docs/14 §2.2).  The
  // input layer only forwards the physical button state; the interaction layer
  // owns the ring/timer.  Firing either when no hold is active is safe, and boot
  // also forwards its own pause/lock-loss cancel, so duplicates stay idempotent.
  function emitPrimaryUp() {
    if (callbacks.onPrimaryUp) callbacks.onPrimaryUp();
  }

  function emitPrimaryCancel() {
    primaryHeld = false;
    if (callbacks.onPrimaryCancel) callbacks.onPrimaryCancel();
  }

  function cancelPrimaryHold() {
    emitPrimaryCancel();
  }

  // v0.7.5 (docs/17 §4): focus loss / pause / lock loss must CANCEL a hand-carried
  // tray, never release it over the frozen crosshair.  releaseHold() flags the
  // interruption before forwarding onSecondaryUp; interaction.onSecondaryUp reads
  // and clears it through consumeSecondaryInterrupt().  A real secondary mouseup
  // never sets the flag (so it stays a release).  No mouse look/lock behaviour
  // changes.
  let secondaryInterrupted = false;

  function releaseHold() {
    // Always notify: an active tray carry must be resolved before boot's pause
    // overlay freezes the loop.  interaction.onSecondaryUp is a no-op when
    // nothing is being carried.
    secondaryHeld = false;
    secondaryInterrupted = true;
    if (callbacks.onSecondaryUp) callbacks.onSecondaryUp();
    cancelPrimaryHold();
  }

  function notifyLockLost() {
    if (!playing || fallback) return;
    if (callbacks.onPointerLockLost) callbacks.onPointerLockLost();
  }

  function failToFallback(reason) {
    if (fallback) return;
    note("fallback: " + reason);
    fallback = true;
    fallbackReason = reason || "";
    locked = false;
    rawMode = false;
    awaitingGesture = false;
    requestInFlight = false;
    requestUsedRaw = false;
    pendingErrorCheckAt = 0;
    pendingErrorCheckArmed = false;
    genuineFailures = 0;
    lookYaw = 0;
    lookPitch = 0;
    emitHint();
  }

  function isTransientError(name, message) {
    if (TRANSIENT_ERROR_NAMES[name]) return true;
    if (name === "NotSupportedError") return false;
    return TRANSIENT_ERROR_MESSAGE.test(message || "");
  }

  function handleGenuineFailure(reason) {
    if (!playing || locked || fallback) return;
    genuineFailures += 1;
    lastError = lastError || reason || "pointer lock failed";
    lastErrorAt = performance.now();
    note("genuine#" + genuineFailures + " " + lastError);
    if (genuineFailures >= 2) {
      failToFallback(lastError);
      return;
    }
    awaitingGesture = true;
    notifyLockLost();
  }

  function onLockRejected(error, wasRaw) {
    requestInFlight = false;
    pendingErrorCheckAt = 0;
    pendingErrorCheckArmed = false;
    const name = (error && error.name) || "";
    const message = (error && error.message) || String(error || "pointer lock rejected");
    lastError = name ? name + ": " + message : message;
    lastErrorAt = performance.now();
    rejectCount += 1;
    note("reject#" + requestCount + " " + lastError);
    if (!playing || locked || fallback) return;
    if (name === "NotSupportedError") {
      // Raw input was refused because the browser does not know the option:
      // retry once without it, the keyboard is still not needed.
      if (wasRaw && !rawRequestUnsupported) {
        rawRequestUnsupported = true;
        requestUsedRaw = false;
        note("raw option unsupported -> plain retry");
        requestLock("plainFallback");
        return;
      }
      failToFallback(lastError);
      return;
    }
    if (isTransientError(name, message)) {
      // Refused for now: never switch to keyboard, ask the player to click.
      genuineFailures = 0;
      awaitingGesture = true;
      note("transient -> awaiting gesture");
      notifyLockLost();
      return;
    }
    handleGenuineFailure(lastError);
  }

  function runRequest(target, useRaw, reason) {
    requestCount += 1;
    requestUsedRaw = useRaw;
    requestInFlight = true;
    pendingErrorCheckAt = 0;
    pendingErrorCheckArmed = false;
    note("request#" + requestCount + ":" + reason + (useRaw ? " raw" : " plain"));
    let result;
    try {
      result = useRaw
        ? target.requestPointerLock({ unadjustedMovement: true })
        : target.requestPointerLock();
    } catch (error) {
      onLockRejected(error, useRaw);
      return;
    }
    if (result && typeof result.then === "function") {
      result
        .then(() => {
          requestInFlight = false;
          note("resolved#" + requestCount);
          syncLockFromDom();
        })
        .catch((error) => {
          onLockRejected(error, useRaw);
        });
    }
  }

  // pointerlockchange is the primary signal, but a rejected/accepted promise can
  // race it (and some builds deliver the lock without the event).  Reconcile
  // against document.pointerLockElement so the state machine cannot stay stale.
  function syncLockFromDom() {
    const element = document.pointerLockElement;
    const next = !!element && element === canvas;
    if (next !== locked) onPointerLockChange();
  }

  function requestLock(reason) {
    if (!playing || locked || requestInFlight || fallback) return false;
    const target = canvas || document.getElementById(LOCK_TARGET_ID);
    if (target) canvas = target;
    if (!target) {
      failToFallback("no lock target");
      return false;
    }
    if (typeof target.requestPointerLock !== "function") {
      failToFallback("requestPointerLock missing");
      return false;
    }
    // Single stable target: never lock body and never fall back to another node.
    runRequest(target, !rawRequestUnsupported && !QA_PLAIN_MODE, reason || "request");
    return true;
  }

  function onPointerLockChange() {
    const element = document.pointerLockElement;
    const next = !!element && element === canvas;
    if (next === locked) return;    locked = next;
    requestInFlight = false;
    pendingErrorCheckAt = 0;
    pendingErrorCheckArmed = false;
    if (locked) {
      fallback = false;
      fallbackReason = "";
      awaitingGesture = false;
      genuineFailures = 0;
      lockGainedAt = performance.now();
      graceUntil = lockGainedAt + LOCK_GRACE_MS;
      settling = true;
      settleCapAt = lockGainedAt + Math.max(SETTLE_CAP_MS, LOCK_GRACE_MS + 100);
      lastMoveAt = lockGainedAt;
      startupUntil = lockGainedAt + STARTUP_BUDGET_MS;
      startupUsed = 0;
      startupExhausted = false;
      moveCount = 0;
      firstDeltas = [];
      recentDeltas.length = 0;
      rawMode = requestUsedRaw && !rawRequestUnsupported;
      lookYaw = 0;
      lookPitch = 0;
      note("lock:gain raw=" + (rawMode ? "yes" : "no") + " target=" + targetId());
      if (callbacks.onPointerLockGained) callbacks.onPointerLockGained();
      return;
    }
    // Lock lost (Esc, tab switch, browser chrome).  Count it and let boot show
    // its pause overlay; the next click retries through enterGame().
    lockLossCount += 1;
    rawMode = false;
    awaitingGesture = playing && !fallback;
    lookYaw = 0;
    lookPitch = 0;
    note("lock:lost #" + lockLossCount);
    releaseHold();
    notifyLockLost();
  }

  function onPointerLockError() {
    note("pointerlockerror");
    if (!playing || locked || fallback) return;
    if (requestInFlight) {
      // Some browsers fire only the event; give a rejected promise a moment to
      // land so the same failure is not counted twice.
      pendingErrorCheckAt = performance.now() + POINTERLOCKERROR_GRACE_MS;
      pendingErrorCheckArmed = true;
      return;
    }
    if (performance.now() - lastErrorAt < DUPLICATE_ERROR_WINDOW_MS) return;
    handleGenuineFailure("pointerlockerror");
  }

  function onMouseMove(event) {
    if (!locked) return;
    const now = performance.now();
    // 1) time-based grace: nothing is trusted for LOCK_GRACE_MS after gain.
    if (now < graceUntil) {
      graceDrops += 1;
      lastMoveAt = now;
      return;
    }
    // 2) settle guard: the warp can arrive as a burst of small events after the
    // grace.  Drop movement until the browser has been quiet for
    // SETTLE_QUIET_MS; a hard cap keeps a player who starts moving at once from
    // losing look control for long.
    if (settling) {
      const quiet = now - lastMoveAt >= SETTLE_QUIET_MS;
      const capped = now >= settleCapAt;
      if (!quiet && !capped) {
        settleDrops += 1;
        lastMoveAt = now;
        return;
      }
      settling = false;
      note("settle:clear" + (quiet ? " quiet" : " capped"));
    }
    const dx = event.movementX || 0;
    const dy = event.movementY || 0;
    if (!dx && !dy) return;
    const gapMs = now - lastMoveAt;
    // 3) a single huge event after an idle gap is a late warp, not a hand
    // movement: drop exactly one event and resume normal handling.
    if (gapMs > IDLE_GAP_MS && Math.abs(dx) + Math.abs(dy) > SPIKE_PX) {
      spikeDrops += 1;
      lastMoveAt = now;
      note("spike drop " + Math.round(dx) + "," + Math.round(dy));
      return;
    }
    // 4) small residual warp after a long idle gap, e.g. (0,2)/(0,3)px.
    if (gapMs > NOISE_IDLE_MS && Math.abs(dx) + Math.abs(dy) <= NOISE_PX) {
      noiseDrops += 1;
      lastMoveAt = now;
      return;
    }
    const sensitivity = activeSensitivity();
    // 5) startup look budget: a warp that still slips through may not change
    // the view by more than STARTUP_BUDGET_RAD during the first
    // STARTUP_BUDGET_MS after the lock gain.
    if (now < startupUntil) {
      if (startupExhausted) {
        startupClampDrops += 1;
        lastMoveAt = now;
        return;
      }
      const delta = (Math.abs(dx) + Math.abs(dy)) * sensitivity;
      if (startupUsed + delta > STARTUP_BUDGET_RAD) {
        startupExhausted = true;
        startupClampDrops += 1;
        lastMoveAt = now;
        note("startup budget exhausted");
        return;
      }
      startupUsed += delta;
    }
    lastMoveAt = now;
    moveCount += 1;
    if (firstDeltas.length < MAX_FIRST_DELTAS) firstDeltas.push({ mx: dx, my: dy });
    recentDeltas.push({ mx: dx, my: dy });
    if (recentDeltas.length > MAX_RECENT_DELTAS) recentDeltas.shift();
    lookYaw -= dx * sensitivity;
    lookPitch -= dy * sensitivity;
    clampPitch();
  }

  function requestFromGesture(reason) {
    // A click while awaitingGesture is the documented retry gesture.
    awaitingGesture = false;
    requestLock(reason || "gesture");
  }

  // Boot owns the pause overlay click that resumes the game (it calls
  // enterGame).  When that overlay is visible the input layer must not issue a
  // second request from the same click, or the browser sees two concurrent
  // requestPointerLock() calls.
  function pauseOverlayVisible() {
    const node = document.getElementById("pause-screen");
    return !!node && !node.hidden;
  }

  function onMouseDown(event) {
    if (!playing) return;
    if (event.button === 2) {
      event.preventDefault();
      if (!canControl()) {
        // Never request the lock on a normal action click: only the explicit
        // retry gesture does.  When the pause overlay is up, boot's click
        // handler owns the retry; otherwise ask for the lock ourselves.
        if (awaitingGesture && !fallback && !pauseOverlayVisible()) requestFromGesture("secondaryGesture");
        return;
      }
      secondaryHeld = true;
      secondaryInterrupted = false; // a fresh real press clears any stale cancel
      noteActionClick(event);
      if (callbacks.onSecondaryDown) callbacks.onSecondaryDown();
      return;
    }
    if (event.button === 0) {
      if (!canControl()) {
        primaryHeld = false;
        if (awaitingGesture && !fallback && !pauseOverlayVisible()) requestFromGesture("primaryGesture");
        return;
      }
      primaryHeld = true;
      noteActionClick(event);
      if (callbacks.onPrimary) callbacks.onPrimary();
    }
  }

  function onMouseUp(event) {
    if (event.button === 0) {
      // v0.7.3 additive: forward the left-button release so interaction can
      // cancel an unfinished unwrap hold.  No look/lock behaviour changes.
      if (!playing) return;
      const wasHeld = primaryHeld;
      primaryHeld = false;
      if (canControl()) {
        if (wasHeld) emitPrimaryUp();
      } else {
        emitPrimaryCancel();
      }
      return;
    }
    if (event.button !== 2) return;
    secondaryHeld = false;
    if (callbacks.onSecondaryUp) callbacks.onSecondaryUp();
  }

  function onContextMenu(event) {
    event.preventDefault();
  }

  function onKeyDown(event) {
    if (
      event.code === "Space" ||
      event.code === "ArrowUp" ||
      event.code === "ArrowDown" ||
      event.code === "ArrowLeft" ||
      event.code === "ArrowRight"
    ) {
      event.preventDefault();
    }
    keys[event.code] = true;
  }

  function onKeyUp(event) {
    keys[event.code] = false;
  }

  function clearKeys() {
    Object.keys(keys).forEach((code) => {
      keys[code] = false;
    });
  }

  function onFocus() {
    focusCount += 1;
  }

  function onBlur() {
    blurCount += 1;
    clearKeys();
    releaseHold();
  }

  function onVisibilityChange() {
    if (!document.hidden) return;
    visibilityHiddenCount += 1;
    clearKeys();
    releaseHold();
  }

  GW.input.init = function init(opts) {
    const options = opts || {};
    canvas = options.canvas || document.getElementById(LOCK_TARGET_ID) || null;
    Object.assign(callbacks, options);
    document.addEventListener("mousemove", onMouseMove);
    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("mouseup", onMouseUp);
    document.addEventListener("contextmenu", onContextMenu);
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("keyup", onKeyUp);
    document.addEventListener("pointerlockchange", onPointerLockChange);
    document.addEventListener("pointerlockerror", onPointerLockError);
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("focus", onFocus);
    window.addEventListener("blur", onBlur);
  };

  GW.input.enterGame = function enterGame(target) {
    if (target) canvas = target;
    if (!canvas) canvas = document.getElementById(LOCK_TARGET_ID) || null;
    playing = true;
    clearKeys();
    releaseHold();
    requestInFlight = false;
    requestUsedRaw = false;
    pendingErrorCheckAt = 0;
    pendingErrorCheckArmed = false;
    awaitingGesture = false;
    fallback = false;
    fallbackReason = "";
    genuineFailures = 0;
    locked = !!document.pointerLockElement && document.pointerLockElement === canvas;
    note("enter" + (locked ? " (already locked)" : ""));
    if (!locked) requestLock("enterGame");
  };

  GW.input.leaveGame = function leaveGame() {
    playing = false;
    awaitingGesture = false;
    requestInFlight = false;
    pendingErrorCheckAt = 0;
    pendingErrorCheckArmed = false;
    clearKeys();
    releaseHold();
    try {
      if (document.pointerLockElement) document.exitPointerLock();
    } catch (error) {
      // Nothing to release.
    }
    locked = false;
    rawMode = false;
    lookYaw = 0;
    lookPitch = 0;
  };

  GW.input.update = function update(dtSeconds) {
    if (!playing) return;
    if (!requestInFlight) syncLockFromDom();
    // Settle guard can end while the browser is simply quiet (no movement
    // events at all), so the first real movement is accepted immediately.
    if (settling && locked) {
      const now = performance.now();
      if (now >= graceUntil && (now - lastMoveAt >= SETTLE_QUIET_MS || now >= settleCapAt)) {
        settling = false;
        note("settle:clear idle");
      }
    }
    if (pendingErrorCheckAt && performance.now() >= pendingErrorCheckAt) {
      pendingErrorCheckAt = 0;
      if (!locked && !fallback) {
        requestInFlight = false;
        lastError = "pointerlockerror";
        lastErrorAt = performance.now();
        handleGenuineFailure("pointerlockerror");
      }
    }
    if (!fallback) return;
    const dt = Math.max(0, Math.min(dtSeconds || 0, 0.1));
    const yawRate = FALLBACK_YAW_RATE * dt;
    const pitchRate = FALLBACK_PITCH_RATE * dt;
    // Keyboard look exists only in the genuine-failure fallback (Q/E/R/F).
    if (keys.KeyQ) lookYaw += yawRate;
    if (keys.KeyE) lookYaw -= yawRate;
    if (keys.KeyR) lookPitch += pitchRate;
    if (keys.KeyF) lookPitch -= pitchRate;
    clampPitch();
  };

  GW.input.consumeLook = function consumeLook() {
    const value = { yaw: lookYaw, pitch: lookPitch };
    lookYaw = 0;
    lookPitch = 0;
    return value;
  };

  GW.input.consumeMove = function consumeMove() {
    if (!playing) return { x: 0, z: 0 };
    const x = (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0);
    const z = (keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0);
    return { x, z };
  };

  GW.input.isDown = function isDown(code) {
    return !!keys[code];
  };

  GW.input.isLocked = function isLocked() {
    return locked;
  };

  GW.input.isFallback = function isFallback() {
    return fallback;
  };

  // v0.7.3: read-only physical left-button state (HUD/QA only; no behaviour).
  GW.input.isPrimaryHeld = function isPrimaryHeld() {
    return primaryHeld;
  };

  // v0.7.3: the additive left-button channels are also exposed as callable
  // hooks (docs/14 §2.2 / e2e API surface).  Calling them forwards to whatever
  // boot registered, so there is exactly one dispatch path.
  GW.input.onPrimaryUp = function onPrimaryUp() {
    emitPrimaryUp();
  };
  GW.input.onPrimaryCancel = function onPrimaryCancel() {
    emitPrimaryCancel();
  };

  // v0.7.5 (docs/17 §4): read-and-clear the "this secondary release was caused by
  // focus/pause/lock loss, not by the player's real mouseup" flag.  interaction
  // uses it to restore a carried tray instead of releasing it over the crosshair.
  GW.input.consumeSecondaryInterrupt = function consumeSecondaryInterrupt() {
    const interrupted = secondaryInterrupted;
    secondaryInterrupted = false;
    return interrupted;
  };
  GW.input.wasSecondaryInterrupted = function wasSecondaryInterrupted() {
    return secondaryInterrupted;
  };
  GW.input.isSecondaryHeld = function isSecondaryHeld() {
    return secondaryHeld;
  };

  GW.input.isRawMode = function isRawMode() {
    return locked && rawMode;
  };

  GW.input.isPlaying = function isPlaying() {
    return playing;
  };

  GW.input.isPending = function isPending() {
    return requestInFlight || pendingErrorCheckAt > 0;
  };

  GW.input.canControl = canControl;
  GW.input.getHintShown = function getHintShown() {
    return hintShown;
  };
  GW.input.getTargetId = targetId;
  // v0.7.2: interaction reads this to report lastClickLatencyMs (ms from the DOM
  // action event to the same-frame core dispatch).  No behavioural side effects.
  GW.input.getLastActionAt = function getLastActionAt() {
    return lastActionAt;
  };
  GW.input.getActionClickCount = function getActionClickCount() {
    return actionClickCount;
  };

  GW.input.getLockState = function getLockState() {
    return {
      // Kept from M1-M3: old tests read these fields.
      playing,
      locked,
      fallback,
      pending: requestInFlight,
      awaitingGesture,
      attempts: requestCount,
      hintShown,
      // v0.7 diagnostics (docs/09 §5.1).
      rawMode,
      mode: locked ? (rawMode ? "raw" : "plain") : "none",
      requestCount,
      lockLossCount,
      spikeDrops,
      settling,
      settleDrops,
      quietMs: SETTLE_QUIET_MS,
      settleCapMs: SETTLE_CAP_MS,
      noiseDrops,
      startupClampDrops,
      startupBudgetMs: STARTUP_BUDGET_MS,
      startupBudgetRad: STARTUP_BUDGET_RAD,
      graceMs: LOCK_GRACE_MS,
      qaPlainMode: QA_PLAIN_MODE,
      lastError,
      targetId: targetId(),
      rejectCount,
      graceDrops,
      moveCount,
      activeSensitivity: activeSensitivity(),
      fallbackReason,
      rawRequestUnsupported,
    };
  };

  GW.input.getDiag = function getDiag() {
    return {
      targetId: targetId(),
      rawMode: locked && rawMode,
      mode: locked ? (rawMode ? "raw" : "plain") : "none",
      rawRequestUnsupported,
      requestCount,
      rejectCount,
      lockLossCount,
      spikeDrops,
      graceDrops,
      settling,
      settleDrops,
      quietMs: SETTLE_QUIET_MS,
      settleCapMs: SETTLE_CAP_MS,
      noiseDrops,
      startupClampDrops,
      startupBudgetMs: STARTUP_BUDGET_MS,
      startupBudgetRad: STARTUP_BUDGET_RAD,
      startupExhausted,
      noiseIdleMs: NOISE_IDLE_MS,
      noisePx: NOISE_PX,
      qaPlainMode: QA_PLAIN_MODE,
      moveCount,
      firstDeltas: firstDeltas.slice(0, MAX_FIRST_DELTAS),
      recentDeltas: recentDeltas.slice(-MAX_RECENT_DELTAS),
      focusCount,
      blurCount,
      visibilityHiddenCount,
      lastError,
      lastErrorAt,
      fallback,
      fallbackReason,
      awaitingGesture,
      locked,
      playing,
      hintShown,
      hintShownAt,
      lockGainedAt,
      lockGraceMs: LOCK_GRACE_MS,
      spikePx: SPIKE_PX,
      idleGapMs: IDLE_GAP_MS,
      activeSensitivity: activeSensitivity(),
      rawSensitivity: RAW_SENSITIVITY,
      normalSensitivity: NORMAL_SENSITIVITY,
      recent: debugLog.slice(-16),
    };
  };

  GW.input.debugLog = debugLog;
})();
