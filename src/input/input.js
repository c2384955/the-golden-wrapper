/* OWNER: interaction-dev — pointer lock, keyboard, fallback turning, raw input. */
(() => {
  const GW = window.GW;
  const L = GW.TUNING.layout.look;
  GW.input = {};

  let canvas = null;
  let lockTarget = null;
  let playing = false;
  let locked = false;
  let fallback = false;
  let hintShown = false;
  let lookYaw = 0;
  let lookPitch = 0;
  const keys = Object.create(null);
  const callbacks = {};
  const debugLog = [];
  function note(message) {
    debugLog.push(message);
    if (debugLog.length > 30) debugLog.shift();
  }

  function emitHint() {
    if (hintShown) return;
    hintShown = true;
    if (callbacks.onHint) callbacks.onHint(GW.COPY.errors.pointerLock);
  }

  function setFallback(reason) {
    note("fallback: " + (reason || "unknown"));
    if (!fallback) {
      fallback = true;
      locked = false;
      emitHint();
    }
  }

  function onPointerLockChange() {
    locked = !!document.pointerLockElement && document.pointerLockElement === lockTarget;
    note("lockchange: " + (document.pointerLockElement ? document.pointerLockElement.tagName : "null"));
    if (!locked && playing && !fallback && callbacks.onPointerLockLost) {
      callbacks.onPointerLockLost();
    }
    if (locked && callbacks.onPointerLockGained) callbacks.onPointerLockGained();
  }

  function onPointerLockError() {
    setFallback("pointerlockerror");
  }

  function onMouseMove(event) {
    if (!locked) return;
    lookYaw -= (event.movementX || 0) * L.sensitivity;
    lookPitch -= (event.movementY || 0) * L.sensitivity;
    const limit = (L.pitchLimitDeg * Math.PI) / 180;
    lookPitch = Math.max(-limit, Math.min(limit, lookPitch));
  }

  function onMouseDown(event) {
    if (!playing) return;
    if (event.button === 2) {
      event.preventDefault();
      if (callbacks.onSecondaryDown) callbacks.onSecondaryDown();
    } else if (event.button === 0) {
      if (callbacks.onPrimary) callbacks.onPrimary();
    }
  }

  function onMouseUp(event) {
    if (event.button === 2 && callbacks.onSecondaryUp) callbacks.onSecondaryUp();
  }

  function onContextMenu(event) {
    event.preventDefault();
  }

  function onKeyDown(event) {
    if (event.code === "Space" || event.code === "ArrowUp" || event.code === "ArrowDown" || event.code === "ArrowLeft" || event.code === "ArrowRight") {
      event.preventDefault();
    }
    keys[event.code] = true;
  }

  function onKeyUp(event) {
    keys[event.code] = false;
  }

  function clearKeys() {
    Object.keys(keys).forEach((code) => { keys[code] = false; });
  }

  function onBlur() {
    clearKeys();
  }

  GW.input.init = function init(opts) {
    canvas = opts.canvas;
    Object.assign(callbacks, opts);
    document.addEventListener("mousemove", onMouseMove);
    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("mouseup", onMouseUp);
    document.addEventListener("contextmenu", onContextMenu);
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("keyup", onKeyUp);
    document.addEventListener("pointerlockchange", onPointerLockChange);
    document.addEventListener("pointerlockerror", onPointerLockError);
    window.addEventListener("blur", onBlur);
  };

  GW.input.enterGame = function enterGame(target) {
    canvas = target || canvas;
    lockTarget = document.body;
    playing = true;
    clearKeys();
    if (!canvas) return;
    try {
      if (canvas.focus) canvas.focus();
      const result = lockTarget.requestPointerLock();
      note("requested: " + (result && typeof result.then === "function" ? "promise" : String(result)));
      if (result && typeof result.catch === "function") {
        result.catch((error) => setFallback("rejected: " + (error && error.message ? error.message : error)));
      }
    } catch (error) {
      setFallback("threw: " + (error && error.message ? error.message : error));
    }
  };

  GW.input.leaveGame = function leaveGame() {
    playing = false;
    clearKeys();
    try {
      if (document.pointerLockElement) document.exitPointerLock();
    } catch (error) {
      // Nothing to release.
    }
  };

  GW.input.update = function update(dtSeconds) {
    if (!playing) return;
    if (!fallback) return;
    const yawRate = L.fallbackYawRate * dtSeconds;
    const pitchRate = L.fallbackPitchRate * dtSeconds;
    if (keys.KeyQ) lookYaw += yawRate;
    if (keys.KeyE) lookYaw -= yawRate;
    if (keys.KeyR) lookPitch += pitchRate;
    if (keys.KeyF) lookPitch -= pitchRate;
    const limit = (L.pitchLimitDeg * Math.PI) / 180;
    lookPitch = Math.max(-limit, Math.min(limit, lookPitch));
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

  GW.input.isLocked = function isLocked() { return locked; };
  GW.input.isFallback = function isFallback() { return fallback; };
  GW.input.isPlaying = function isPlaying() { return playing; };
  GW.input.canControl = function canControl() { return playing && (locked || fallback); };
  GW.input.getHintShown = function getHintShown() { return hintShown; };
  GW.input.debugLog = debugLog;
})();
