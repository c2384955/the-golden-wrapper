/* OWNER: interaction-dev — pointer lock, keyboard, fallback turning, raw input. */
(() => {
  const GW = window.GW;
  const L = GW.TUNING.layout.look;
  const PITCH_LIMIT = (L.pitchLimitDeg * Math.PI) / 180;

  GW.input = {};

  let canvas = null;
  let playing = false;
  let locked = false;
  let fallback = false;
  let hintShown = false;
  let requestInFlight = false;
  let lockAttempts = 0;
  let pendingRetry = false;
  let retryAt = 0;
  let errorFallbackAt = 0;
  let ignoreNextMove = false;
  let awaitingGesture = false;
  let secondaryHeld = false;
  let lookYaw = 0;
  let lookPitch = 0;
  const keys = Object.create(null);
  const callbacks = {};
  const debugLog = [];

  function note(message) {
    debugLog.push(message);
    if (debugLog.length > 48) debugLog.shift();
  }

  function clampPitch() {
    lookPitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, lookPitch));
  }

  function emitHint() {
    if (hintShown) return;
    hintShown = true;
    if (callbacks.onHint) callbacks.onHint(GW.COPY.errors.pointerLock);
  }

  function canControl() {
    return playing && (locked || fallback);
  }

  function releaseHold() {
    // Always notify: an active tabletop drag must be resolved before boot's
    // pause overlay freezes the loop.  interaction.onSecondaryUp is a no-op when
    // nothing is being dragged.
    secondaryHeld = false;
    if (callbacks.onSecondaryUp) callbacks.onSecondaryUp();
  }

  function failToFallback(reason) {
    note("fallback: " + reason);
    if (fallback) return;
    fallback = true;
    locked = false;
    pendingRetry = false;
    retryAt = 0;
    errorFallbackAt = 0;
    requestInFlight = false;
    emitHint();
  }

  function onLockRejected(error) {
    const name = (error && error.name) || "";
    const message = (error && error.message) || String(error || "");
    note("reject#" + lockAttempts + (name ? " " + name : "") + ": " + message);
    requestInFlight = false;
    const transient =
      name === "SecurityError" ||
      /gesture|not valid for pointer lock|focus|not allowed|exited the lock/i.test(message);
    // One automatic retry absorbs the common race where the first request
    // beats focus or the click that started the game.
    if (transient && lockAttempts < 2) {
      pendingRetry = true;
      retryAt = performance.now() + 180;
      return;
    }
    failToFallback(message || name || "rejected");
  }

  function requestLock(reason) {
    if (!playing || locked || requestInFlight) return;
    const target = canvas || document.body;
    if (!target || typeof target.requestPointerLock !== "function") {
      failToFallback("unsupported");
      return;
    }
    lockAttempts += 1;
    requestInFlight = true;
    errorFallbackAt = 0;
    note("request#" + lockAttempts + ":" + reason);
    let result;
    try {
      result = target.requestPointerLock();
    } catch (error) {
      onLockRejected(error);
      return;
    }
    if (result && typeof result.then === "function") {
      result
        .then(() => {
          note("granted#" + lockAttempts);
          requestInFlight = false;
        })
        .catch(onLockRejected);
    }
  }

  function onPointerLockChange() {
    const element = document.pointerLockElement;
    const next = !!element && (element === canvas || element === document.body);
    note("change:" + (element ? element.id || element.tagName : "null"));
    if (next === locked) return;
    locked = next;
    requestInFlight = false;
    if (locked) {
      fallback = false;
      awaitingGesture = false;
      pendingRetry = false;
      retryAt = 0;
      errorFallbackAt = 0;
      lockAttempts = 0;
      ignoreNextMove = true;
      if (callbacks.onPointerLockGained) callbacks.onPointerLockGained();
      return;
    }
    // Lock lost (Esc, tab switch, browser chrome). End drags first, then let
    // boot show its pause overlay.
    awaitingGesture = playing && !fallback;
    releaseHold();
    if (playing && !fallback && callbacks.onPointerLockLost) {
      callbacks.onPointerLockLost();
    }
  }

  function onPointerLockError() {
    note("pointerlockerror");
    requestInFlight = false;
    if (!playing || locked || fallback) return;
    // Some browsers only fire the event and not a rejected promise. Give the
    // promise path a short grace period before falling back.
    errorFallbackAt = performance.now() + 350;
  }

  function onMouseMove(event) {
    if (!locked) return;
    if (ignoreNextMove) {
      ignoreNextMove = false;
      return;
    }
    lookYaw -= (event.movementX || 0) * L.sensitivity;
    lookPitch -= (event.movementY || 0) * L.sensitivity;
    clampPitch();
  }

  function onMouseDown(event) {
    if (!playing) return;
    if (event.button === 2) {
      event.preventDefault();
      if (!canControl()) {
        // The click that requests/resumes pointer lock must not also start a drag.
        if (!awaitingGesture) requestLock("gesture");
        return;
      }
      secondaryHeld = true;
      if (callbacks.onSecondaryDown) callbacks.onSecondaryDown();
      return;
    }
    if (event.button === 0) {
      if (!canControl()) {
        if (!awaitingGesture) requestLock("gesture");
        return;
      }
      if (callbacks.onPrimary) callbacks.onPrimary();
    }
  }

  function onMouseUp(event) {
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

  function onBlur() {
    clearKeys();
    releaseHold();
  }

  function onVisibilityChange() {
    if (!document.hidden) return;
    clearKeys();
    releaseHold();
  }

  GW.input.init = function init(opts) {
    canvas = opts.canvas || null;
    Object.assign(callbacks, opts);
    document.addEventListener("mousemove", onMouseMove);
    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("mouseup", onMouseUp);
    document.addEventListener("contextmenu", onContextMenu);
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("keyup", onKeyUp);
    document.addEventListener("pointerlockchange", onPointerLockChange);
    document.addEventListener("pointerlockerror", onPointerLockError);
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("blur", onBlur);
  };

  GW.input.enterGame = function enterGame(target) {
    if (target) canvas = target;
    playing = true;
    clearKeys();
    releaseHold();
    lockAttempts = 0;
    pendingRetry = false;
    retryAt = 0;
    errorFallbackAt = 0;
    awaitingGesture = false;
    fallback = false;
    locked = !!document.pointerLockElement && document.pointerLockElement === canvas;
    note("enter");
    if (!locked) requestLock("enterGame");
  };

  GW.input.leaveGame = function leaveGame() {
    playing = false;
    awaitingGesture = false;
    clearKeys();
    releaseHold();
    pendingRetry = false;
    retryAt = 0;
    errorFallbackAt = 0;
    try {
      if (document.pointerLockElement) document.exitPointerLock();
    } catch (error) {
      // Nothing to release.
    }
  };

  GW.input.update = function update(dtSeconds) {
    if (!playing) return;
    if (pendingRetry && performance.now() >= retryAt) {
      pendingRetry = false;
      requestLock("retry");
    }
    if (errorFallbackAt && performance.now() >= errorFallbackAt) {
      if (!locked && !fallback) failToFallback("pointerlockerror");
      errorFallbackAt = 0;
    }
    if (!fallback) return;
    const dt = Math.max(0, Math.min(dtSeconds || 0, 0.1));
    const yawRate = L.fallbackYawRate * dt;
    const pitchRate = L.fallbackPitchRate * dt;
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

  GW.input.isPlaying = function isPlaying() {
    return playing;
  };

  GW.input.isPending = function isPending() {
    return requestInFlight || pendingRetry;
  };

  GW.input.canControl = canControl;
  GW.input.getHintShown = function getHintShown() {
    return hintShown;
  };
  GW.input.getLockState = function getLockState() {
    return {
      playing,
      locked,
      fallback,
      pending: requestInFlight,
      awaitingGesture,
      attempts: lockAttempts,
      hintShown,
    };
  };
  GW.input.debugLog = debugLog;
})();
