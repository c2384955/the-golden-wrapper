/* OWNER: mobile-input — touch-only input layer for the mobile build.
 *
 * docs/22 §6.3: the mobile artifact replaces the desktop input layer with this
 * file.  Every game control is a touch surface: a virtual joystick at the
 * lower left, a look zone on the right of the view, and WORK / USE / PAUSE
 * buttons.  There is no physical-input path and no device-lock path here at
 * all: the only events read are pointer events whose pointerType is exactly
 * "touch", coordinates come from event.x / event.y (never the legacy cursor
 * coordinate aliases) and element geometry comes from getBoundingClientRect().
 *
 * The public surface mirrors GW.input from the desktop layer so interaction,
 * hud and boot keep one contract:
 *   canControl/consumeLook/consumeMove/consumeSecondaryInterrupt/debugLog/
 *   enterGame/getActionClickCount/getDiag/getHintShown/getLastActionAt/
 *   getLockState/getTargetId/init/isDown/isFallback/isLocked/isPending/
 *   isPlaying/isPrimaryHeld/isRawMode/isSecondaryHeld/leaveGame/onPrimaryCancel/
 *   onPrimaryUp/update/wasSecondaryInterrupted, plus interruptHolds().
 *
 * Boot owns pause/resume, orientation handling and control visibility.  This
 * file only forwards requests: the PAUSE control calls callbacks.onPauseRequested
 * and the two fullscreen controls toggle the Fullscreen API directly (failures
 * are silent by contract).  No save data is touched.
 */
(() => {
  const GW = window.GW;

  function numberOr(value, fallback) {
    return typeof value === "number" && isFinite(value) ? value : fallback;
  }

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function debugInput(topic, data) {
    try {
      if (GW.debug && typeof GW.debug.log === "function") GW.debug.log(topic, data);
    } catch (error) {
      /* debug output must never affect input */
    }
  }

  function eventTargetLabel(event) {
    const target = event && event.target;
    if (!target) return "";
    const tag = String(target.tagName || target.nodeName || "").toLowerCase();
    const id = target.id ? "#" + target.id : "";
    const cls = target.className && typeof target.className === "string" ? "." + target.className.split(/\s+/)[0] : "";
    return tag + id + cls;
  }

  // Frozen touch values live in TUNING.touch (merged from tuning-mobile.json in
  // the mobile build).  The fallbacks are docs/22 §3.3 defaults so this module
  // stays correct while the build integration is still landing.
  const TOUCH_TUNING = (GW.TUNING && GW.TUNING.touch) || {};
  const JOYSTICK_DEADZONE = clamp(
    numberOr(TOUCH_TUNING.joystickDeadzone, numberOr(TOUCH_TUNING.deadzone, 0.15)),
    0,
    0.95
  );
  const LOOK_SENSITIVITY_MIN = Math.max(0.0001, numberOr(TOUCH_TUNING.lookSensitivityMin, 0.0012));
  const LOOK_SENSITIVITY_MAX = Math.max(LOOK_SENSITIVITY_MIN, numberOr(TOUCH_TUNING.lookSensitivityMax, 0.05));
  const LOOK_SENSITIVITY_DEFAULT = clamp(numberOr(TOUCH_TUNING.lookSensitivity, numberOr(TOUCH_TUNING.sensitivity, 0.0036)), LOOK_SENSITIVITY_MIN, LOOK_SENSITIVITY_MAX);
  let lookSensitivity = LOOK_SENSITIVITY_DEFAULT;
  const LOOK_ZONE_START = clamp(numberOr(TOUCH_TUNING.lookZoneStart, 0.40), 0, 1);
  const LOOK_MAX_STEP_PX = Math.max(1, numberOr(TOUCH_TUNING.lookMaxStepPx, 160));
  const LOOK_TUNING = (GW.TUNING && GW.TUNING.layout && GW.TUNING.layout.look) || {};
  const PITCH_LIMIT = (numberOr(LOOK_TUNING.pitchLimitDeg, 80) * Math.PI) / 180;

  // Control ids owned by the mobile shell.  Boot may pass a canvas element to
  // init(); everything else is resolved from the document once.
  const CANVAS_ID = "game-canvas";
  const GAME_ROOT_ID = "game-root";
  const JOYSTICK_ID = "joystick";
  const KNOB_ID = "joystick-knob";
  const WORK_ID = "btn-work";
  const USE_ID = "btn-use";
  const PAUSE_ID = "btn-pause";
  const FULLSCREEN_TITLE_ID = "btn-fullscreen-title";
  const FULLSCREEN_PAUSE_ID = "btn-fullscreen-pause";
  const FULLSCREEN_COPY_FALLBACK = "FULLSCREEN";
  const EXIT_FULLSCREEN_COPY_FALLBACK = "EXIT FULLSCREEN";
  const DEBUG_LOG_LIMIT = 64;
  const WORK_HOLD_VAR = "--work-hold";
  // The mobile shell shows the long-press ring on #btn-work through
  // --work-ring-opacity; the touch layer is the only place that knows the hold
  // ratio, so it mirrors the 0..1 progress there as well.
  const WORK_RING_OPACITY_VAR = "--work-ring-opacity";

  GW.input = {};

  const callbacks = {};
  const debugLog = [];
  const activePointers = Object.create(null); // touch pointerId -> role string

  let initialized = false;
  let canvas = null;
  let gameRoot = null;
  let joystick = null;
  let knob = null;
  let btnWork = null;
  let btnUse = null;
  let btnPause = null;
  let btnFullscreenTitle = null;
  let btnFullscreenPause = null;

  let playing = false;
  let primaryHeld = false;
  let secondaryHeld = false;
  let secondaryInterrupted = false;
  let lookYaw = 0;
  let lookPitch = 0;
  let joystickX = 0;
  let joystickZ = 0;
  let lastActionAt = 0;
  let actionClickCount = 0;
  let lastHoldProgress = -1;

  let joystickPointerId = null;
  let joystickCenterX = 0;
  let joystickCenterY = 0;
  let joystickRadius = 1;
  let lookPointerId = null;
  let lookLastX = 0;
  let lookLastY = 0;
  let primaryPointerId = null;
  let secondaryPointerId = null;
  let syntheticPointerSeq = 100000;
  let syntheticPointerId = null;
  const capturedPointers = Object.create(null); // pointerId -> element

  const counters = {
    pointerDownCount: 0,
    pointerUpCount: 0,
    pointerCancelCount: 0,
    joystickStartCount: 0,
    joystickMoveCount: 0,
    joystickEndCount: 0,
    lookStartCount: 0,
    lookMoveCount: 0,
    lookEndCount: 0,
    lookIgnoredCount: 0,
    primaryDownCount: 0,
    primaryUpCount: 0,
    primaryCancelCount: 0,
    secondaryDownCount: 0,
    secondaryUpCount: 0,
    secondaryCancelCount: 0,
    pauseCount: 0,
    interruptCount: 0,
    fullscreenToggleCount: 0,
    fullscreenFailureCount: 0,
    holdProgressWrites: 0,
    actionClickCount: 0,
  };

  function note(message) {
    debugLog.push(message);
    if (debugLog.length > DEBUG_LOG_LIMIT) debugLog.shift();
  }

  function call(name, argument) {
    const fn = callbacks[name];
    if (typeof fn === "function") fn(argument);
  }

  function emitPrimary() {
    call("onPrimary");
  }

  function emitPrimaryUp() {
    call("onPrimaryUp");
  }

  function emitPrimaryCancel() {
    call("onPrimaryCancel");
  }

  function emitSecondaryDown() {
    call("onSecondaryDown");
  }

  function emitSecondaryUp() {
    call("onSecondaryUp");
  }

  function emitPauseRequested() {
    call("onPauseRequested");
  }

  function isTouchPointer(event) {
    return !!event && event.pointerType === "touch";
  }

  function isSyntheticPointerId(pointerId) {
    return pointerId >= syntheticPointerSeq;
  }

  function pointerIdOf(event) {
    /* iOS Safari/WebViews normally expose a numeric pointerId.  Some embedded
     * WebKit builds dispatch pointer events with pointerType/target/x/y but no
     * usable pointerId; without a fallback every control except PAUSE bails out
     * at the `pointerId < 0` guard.  For that case use one synthetic id for the
     * current single touch; real pointerId always wins when present. */
    const raw = event && event.pointerId;
    const numeric = typeof raw === "number" ? raw : Number(raw);
    if (raw !== undefined && raw !== null && isFinite(numeric) && numeric >= 0) return numeric;
    if (event && typeof event.__gwSyntheticPointerId === "number") return event.__gwSyntheticPointerId;
    if (event && event.type === "pointerdown") {
      syntheticPointerSeq += 1;
      syntheticPointerId = syntheticPointerSeq;
      try { event.__gwSyntheticPointerId = syntheticPointerId; } catch (error) { /* event may be read-only */ }
      debugInput("pointer.syntheticId", { raw: raw === undefined ? "undefined" : String(raw), assigned: syntheticPointerId });
      return syntheticPointerId;
    }
    return syntheticPointerId !== null ? syntheticPointerId : -1;
  }

  function pointerX(event) {
    return numberOr(event && event.x, NaN);
  }

  function pointerY(event) {
    return numberOr(event && event.y, NaN);
  }

  function pointInElement(element, x, y) {
    if (!element || typeof element.getBoundingClientRect !== "function") return false;
    const rect = element.getBoundingClientRect();
    if (!rect || !(numberOr(rect.width, 0) > 0) || !(numberOr(rect.height, 0) > 0)) return false;
    return x >= numberOr(rect.left, 0) && x <= numberOr(rect.right, 0)
      && y >= numberOr(rect.top, 0) && y <= numberOr(rect.bottom, 0);
  }

  /* Resolve a touch by geometry as a fallback for browsers/layouts where the
   * direct button target is lost (a non-pickable overlay, browser chrome or a
   * pointer-capture quirk).  Direct element handlers stay primary. */
  function controlAt(x, y) {
    if (pointInElement(btnPause, x, y)) return "pause";
    if (pointInElement(btnWork, x, y)) return "work";
    if (pointInElement(btnUse, x, y)) return "use";
    if (pointInElement(joystick, x, y)) return "joystick";
    return "";
  }

  function overlayVisible(id) {
    const node = document.getElementById(id);
    return !!node && node.hidden === false;
  }

  function preventDefault(event) {
    if (event && typeof event.preventDefault === "function") event.preventDefault();
  }

  function stopPropagation(event) {
    if (event && typeof event.stopPropagation === "function") event.stopPropagation();
  }

  function noteActionClick(event) {
    actionClickCount += 1;
    counters.actionClickCount = actionClickCount;
    const stamp =
      event && typeof event.timeStamp === "number" && event.timeStamp > 0
        ? event.timeStamp
        : typeof performance !== "undefined" && performance && typeof performance.now === "function"
          ? performance.now()
          : 0;
    lastActionAt = stamp;
  }

  function viewportWidth() {
    const width = numberOr(window.innerWidth, 0);
    if (width > 0) return width;
    if (canvas && typeof canvas.getBoundingClientRect === "function") {
      const rect = canvas.getBoundingClientRect();
      if (rect) return numberOr(rect.width, 0);
    }
    return 0;
  }

  function clampLookPitch() {
    lookPitch = clamp(lookPitch, -PITCH_LIMIT, PITCH_LIMIT);
  }

  function setStyleProperty(element, name, value) {
    if (!element || !element.style) return;
    try {
      if (typeof element.style.setProperty === "function") {
        element.style.setProperty(name, value);
      } else {
        element.style[name] = value;
      }
    } catch (error) {
      // Presentation-only write; never let styling stop input.
    }
  }

  function setElementText(element, text) {
    if (!element) return;
    try {
      element.textContent = text;
    } catch (error) {
      // Presentation-only write.
    }
  }

  function capturePointer(target, pointerId) {
    if (!target || pointerId < 0 || isSyntheticPointerId(pointerId)) return;
    try {
      if (typeof target.setPointerCapture === "function") {
        target.setPointerCapture(pointerId);
        capturedPointers[pointerId] = target;
      }
    } catch (error) {
      // Capture is a convenience only; document-level move/up still works.
    }
  }

  function releasePointer(pointerId) {
    const target = capturedPointers[pointerId];
    delete capturedPointers[pointerId];
    if (!target) return;
    try {
      if (typeof target.releasePointerCapture === "function") target.releasePointerCapture(pointerId);
    } catch (error) {
      // Already released by the browser.
    }
  }

  function releaseAllPointers() {
    Object.keys(capturedPointers).forEach((id) => releasePointer(Number(id)));
    activePointersClear();
  }

  function activePointersClear() {
    Object.keys(activePointers).forEach((id) => {
      delete activePointers[id];
    });
  }

  function activePointerIds() {
    return Object.keys(activePointers).map((id) => Number(id));
  }

  // ---------------------------------------------------------------------------
  // Fullscreen controls (Fullscreen API with the webkit prefix; silent failure)
  // ---------------------------------------------------------------------------

  function currentFullscreenElement() {
    return document.fullscreenElement || document.webkitFullscreenElement || null;
  }

  function fullscreenCopy() {
    const touchCopy = (GW.COPY && GW.COPY.touch) || {};
    return {
      enter:
        typeof touchCopy.fullscreen === "string" && touchCopy.fullscreen
          ? touchCopy.fullscreen
          : FULLSCREEN_COPY_FALLBACK,
      exit:
        typeof touchCopy.exitFullscreen === "string" && touchCopy.exitFullscreen
          ? touchCopy.exitFullscreen
          : EXIT_FULLSCREEN_COPY_FALLBACK,
    };
  }

  function updateFullscreenLabels() {
    const labels = fullscreenCopy();
    const text = currentFullscreenElement() ? labels.exit : labels.enter;
    setElementText(btnFullscreenTitle, text);
    setElementText(btnFullscreenPause, text);
  }

  function settleFullscreenRequest(result) {
    if (result && typeof result.then === "function") {
      result.then(
        () => {},
        () => {
          counters.fullscreenFailureCount += 1;
          note("fullscreen:rejected");
        }
      );
    }
  }

  function requestFullscreen() {
    const target =
      gameRoot ||
      (document && document.documentElement) ||
      (document && document.body);
    if (!target) {
      counters.fullscreenFailureCount += 1;
      return;
    }
    const fn = target.requestFullscreen || target.webkitRequestFullscreen;
    if (typeof fn !== "function") {
      counters.fullscreenFailureCount += 1;
      note("fullscreen:unavailable");
      return;
    }
    try {
      settleFullscreenRequest(fn.call(target));
      counters.fullscreenToggleCount += 1;
      note("fullscreen:enter");
    } catch (error) {
      counters.fullscreenFailureCount += 1;
      note("fullscreen:failed");
    }
  }

  function exitFullscreen() {
    const fn = document.exitFullscreen || document.webkitExitFullscreen;
    if (typeof fn !== "function") {
      counters.fullscreenFailureCount += 1;
      note("fullscreen:exit-unavailable");
      return;
    }
    try {
      settleFullscreenRequest(fn.call(document));
      counters.fullscreenToggleCount += 1;
      note("fullscreen:exit");
    } catch (error) {
      counters.fullscreenFailureCount += 1;
      note("fullscreen:exit-failed");
    }
  }

  function toggleFullscreen() {
    if (currentFullscreenElement()) exitFullscreen();
    else requestFullscreen();
  }

  function onFullscreenButtonClick(event) {
    // The button inside the pause overlay must not bubble its click to the
    // overlay click handler that resumes play.
    if (event && event.currentTarget === btnFullscreenPause) stopPropagation(event);
    toggleFullscreen();
  }

  // ---------------------------------------------------------------------------
  // Joystick
  // ---------------------------------------------------------------------------

  function joystickKnobRadius() {
    if (knob && typeof knob.getBoundingClientRect === "function") {
      const rect = knob.getBoundingClientRect();
      const width = rect ? numberOr(rect.width, 0) : 0;
      if (width > 0) return width / 2;
    }
    return joystickRadius * 0.5;
  }

  function writeKnobOffset(shiftX, shiftY) {
    const knobRadius = joystickKnobRadius();
    const maxOffset = Math.max(1, joystickRadius - knobRadius);
    const visualX = clamp(shiftX / joystickRadius, -1, 1) * maxOffset;
    const visualY = clamp(shiftY / joystickRadius, -1, 1) * maxOffset;
    if (knob && knob.style) {
      knob.style.transform = "translate(" + visualX.toFixed(2) + "px, " + visualY.toFixed(2) + "px)";
    }
    // The mobile shell styles the knob with translate(var(--stick-x), var(--stick-y)).
    setStyleProperty(joystick, "--stick-x", visualX.toFixed(2) + "px");
    setStyleProperty(joystick, "--stick-y", visualY.toFixed(2) + "px");
  }

  function setPressedClass(element, pressed) {
    if (!element || !element.classList) return;
    try {
      if (pressed) element.classList.add("is-down");
      else element.classList.remove("is-down");
    } catch (error) {
      // Presentation-only feedback.
    }
  }

  function applyJoystickPoint(x, y) {
    const dx = x - joystickCenterX;
    const dy = y - joystickCenterY;
    const distance = Math.hypot(dx, dy);
    const magnitude = clamp(distance / joystickRadius, 0, 1);
    const axisX = distance > 0 ? dx / distance : 0;
    const axisY = distance > 0 ? dy / distance : 0;
    let scaled = 0;
    if (magnitude > JOYSTICK_DEADZONE) {
      scaled = (magnitude - JOYSTICK_DEADZONE) / (1 - JOYSTICK_DEADZONE);
    }
    // Screen y grows downwards; forward movement is +z for the game.
    joystickX = clamp(axisX * scaled, -1, 1);
    joystickZ = clamp(-axisY * scaled, -1, 1);
    writeKnobOffset(dx, dy);
  }

  function recenterJoystick() {
    joystickX = 0;
    joystickZ = 0;
    writeKnobOffset(0, 0);
  }

  function onJoystickDown(event) {
    debugInput("pointer.joystick", {
      pointerId: pointerIdOf(event),
      target: eventTargetLabel(event),
      pointerType: event && event.pointerType,
      x: pointerX(event),
      y: pointerY(event),
      playing,
      joystickPointerId,
    });
    if (!isTouchPointer(event) || !playing) return;
    const pointerId = pointerIdOf(event);
    if (pointerId < 0 || joystickPointerId !== null) return;
    const x = pointerX(event);
    const y = pointerY(event);
    if (!isFinite(x) || !isFinite(y)) return;
    preventDefault(event);
    activePointers[pointerId] = "joystick";
    const rect =
      joystick && typeof joystick.getBoundingClientRect === "function"
        ? joystick.getBoundingClientRect()
        : null;
    joystickCenterX = rect ? numberOr(rect.left, 0) + numberOr(rect.width, 0) / 2 : x;
    joystickCenterY = rect ? numberOr(rect.top, 0) + numberOr(rect.height, 0) / 2 : y;
    joystickRadius = rect
      ? Math.max(1, Math.min(numberOr(rect.width, 0), numberOr(rect.height, 0)) / 2)
      : 1;
    joystickPointerId = pointerId;
    capturePointer(joystick, pointerId);
    counters.pointerDownCount += 1;
    counters.joystickStartCount += 1;
    note("joystick:down");
    applyJoystickPoint(x, y);
  }

  function onJoystickMove(event) {
    if (!isTouchPointer(event)) return;
    if (pointerIdOf(event) !== joystickPointerId) return;
    const x = pointerX(event);
    const y = pointerY(event);
    if (!isFinite(x) || !isFinite(y)) return;
    applyJoystickPoint(x, y);
    counters.joystickMoveCount += 1;
  }

  function endJoystick(cancelled) {
    if (joystickPointerId === null) return;
    joystickPointerId = null;
    recenterJoystick();
    counters.joystickEndCount += 1;
    note(cancelled ? "joystick:cancel" : "joystick:up");
  }

  // ---------------------------------------------------------------------------
  // Look zone (right side of the viewport; starts only on the canvas)
  // ---------------------------------------------------------------------------

  function onCanvasDown(event) {
    debugInput("pointer.canvas", {
      pointerId: pointerIdOf(event),
      target: eventTargetLabel(event),
      pointerType: event && event.pointerType,
      x: pointerX(event),
      y: pointerY(event),
      playing,
      lookPointerId,
    });
    if (!isTouchPointer(event) || !playing) return;
    const pointerId = pointerIdOf(event);
    if (pointerId < 0) return;
    const x = pointerX(event);
    const y = pointerY(event);
    if (!isFinite(x) || !isFinite(y)) return;
    /* Never let a canvas look start under a touch control.  This also makes
     * the document-level fallback below safe when the original target was the
     * canvas because a control element did not receive the event itself. */
    if (controlAt(x, y)) return;
    activePointers[pointerId] = "canvas";
    counters.pointerDownCount += 1;
    const zoneStart = viewportWidth() * LOOK_ZONE_START;
    if (x < zoneStart) {
      counters.lookIgnoredCount += 1;
      note("look:ignored-left");
      return;
    }
    if (lookPointerId !== null) return;
    preventDefault(event);
    lookPointerId = pointerId;
    lookLastX = x;
    lookLastY = y;
    counters.lookStartCount += 1;
    note("look:down");
  }

  function onLookMove(event) {
    if (!isTouchPointer(event)) return;
    if (pointerIdOf(event) !== lookPointerId) return;
    const x = pointerX(event);
    const y = pointerY(event);
    if (!isFinite(x) || !isFinite(y)) return;
    let dx = x - lookLastX;
    let dy = y - lookLastY;
    lookLastX = x;
    lookLastY = y;
    // docs/22 §3.3: a single event may not turn more than LOOK_MAX_STEP_PX.
    dx = clamp(dx, -LOOK_MAX_STEP_PX, LOOK_MAX_STEP_PX);
    dy = clamp(dy, -LOOK_MAX_STEP_PX, LOOK_MAX_STEP_PX);
    if (!dx && !dy) return;
    lookYaw -= dx * lookSensitivity;
    lookPitch -= dy * lookSensitivity;
    clampLookPitch();
    counters.lookMoveCount += 1;
  }

  function endLook(cancelled) {
    if (lookPointerId === null) return;
    lookPointerId = null;
    counters.lookEndCount += 1;
    note(cancelled ? "look:cancel" : "look:up");
  }

  // ---------------------------------------------------------------------------
  // WORK (primary action) and USE (secondary action)
  // ---------------------------------------------------------------------------

  function onWorkDown(event) {
    debugInput("pointer.work", {
      pointerId: pointerIdOf(event),
      target: eventTargetLabel(event),
      pointerType: event && event.pointerType,
      button: event && event.button,
      buttons: event && event.buttons,
      playing,
      primaryHeld,
      primaryPointerId,
      x: pointerX(event),
      y: pointerY(event),
    });
    if (!isTouchPointer(event) || !playing) return;
    const pointerId = pointerIdOf(event);
    if (pointerId < 0 || primaryPointerId !== null || primaryHeld) return;
    preventDefault(event);
    primaryPointerId = pointerId;
    primaryHeld = true;
    activePointers[pointerId] = "work";
    capturePointer(btnWork, pointerId);
    setPressedClass(btnWork, true);
    counters.pointerDownCount += 1;
    counters.primaryDownCount += 1;
    noteActionClick(event);
    note("work:down");
    emitPrimary();
  }

  function endPrimary(cancelled) {
    if (primaryPointerId === null) return;
    const pointerId = primaryPointerId;
    primaryPointerId = null;
    primaryHeld = false;
    releasePointer(pointerId);
    setPressedClass(btnWork, false);
    if (cancelled) {
      counters.primaryCancelCount += 1;
      note("work:cancel");
      emitPrimaryCancel();
    } else {
      counters.primaryUpCount += 1;
      note("work:up");
      emitPrimaryUp();
    }
  }

  function onUseDown(event) {
    debugInput("pointer.use", {
      pointerId: pointerIdOf(event),
      target: eventTargetLabel(event),
      pointerType: event && event.pointerType,
      playing,
      secondaryHeld,
      secondaryPointerId,
      x: pointerX(event),
      y: pointerY(event),
    });
    if (!isTouchPointer(event) || !playing) return;
    const pointerId = pointerIdOf(event);
    if (pointerId < 0 || secondaryPointerId !== null || secondaryHeld) return;
    preventDefault(event);
    secondaryPointerId = pointerId;
    secondaryHeld = true;
    // A brand new press always clears a stale interruption marker so the
    // interaction layer treats this release as a real release.
    secondaryInterrupted = false;
    activePointers[pointerId] = "use";
    capturePointer(btnUse, pointerId);
    setPressedClass(btnUse, true);
    counters.pointerDownCount += 1;
    counters.secondaryDownCount += 1;
    noteActionClick(event);
    note("use:down");
    emitSecondaryDown();
  }

  function endSecondary(cancelled) {
    if (secondaryPointerId === null) return;
    const pointerId = secondaryPointerId;
    secondaryPointerId = null;
    releasePointer(pointerId);
    setPressedClass(btnUse, false);
    if (!secondaryHeld) return;
    secondaryHeld = false;
    if (cancelled) {
      // A lost touch must restore a carried tray, exactly like a pause.
      secondaryInterrupted = true;
      counters.secondaryCancelCount += 1;
      note("use:cancel");
    } else {
      counters.secondaryUpCount += 1;
      note("use:up");
    }
    emitSecondaryUp();
  }

  // ---------------------------------------------------------------------------
  // PAUSE control
  // ---------------------------------------------------------------------------

  function onPauseDown(event) {
    debugInput("pointer.pause", {
      pointerId: pointerIdOf(event),
      target: eventTargetLabel(event),
      pointerType: event && event.pointerType,
      playing,
      x: pointerX(event),
      y: pointerY(event),
    });
    if (!isTouchPointer(event) || !playing) return;
    preventDefault(event);
    counters.pointerDownCount += 1;
    counters.pauseCount += 1;
    note("pause:request");
    emitPauseRequested();
  }

  /* Bubble-phase fallback.  The per-control pointerdown handlers above stay
   * the primary path; if a mobile browser/layout routes the touch somewhere
   * else, this maps the touch coordinates onto the visible controls so WORK,
   * USE, the joystick and PAUSE still work.  A handled direct event has
   * preventDefault() set, so it is never dispatched twice. */
  function onDocumentPointerDown(event) {
    if (!isTouchPointer(event)) {
      debugInput("doc.pointerdown.ignored", { pointerType: event && event.pointerType, target: eventTargetLabel(event) });
      return;
    }
    debugInput("doc.pointerdown", {
      pointerId: pointerIdOf(event),
      target: eventTargetLabel(event),
      pointerType: event && event.pointerType,
      button: event && event.button,
      buttons: event && event.buttons,
      isPrimary: event && event.isPrimary,
      x: pointerX(event),
      y: pointerY(event),
      defaultPrevented: !!(event && event.defaultPrevented),
      playing,
      pausedClass: !!(document.body && document.body.classList.contains("is-paused")),
      pauseOverlay: overlayVisible("pause-screen"),
      titleOverlay: overlayVisible("title-screen"),
      endOverlay: overlayVisible("end-screen"),
      control: controlAt(pointerX(event), pointerY(event)),
    });
    if (!playing) return;
    if (event.defaultPrevented) return;
    if (document.body && document.body.classList.contains("is-paused")) return;
    if (overlayVisible("pause-screen") || overlayVisible("title-screen") || overlayVisible("end-screen")) return;
    const x = pointerX(event);
    const y = pointerY(event);
    if (!isFinite(x) || !isFinite(y)) return;
    const control = controlAt(x, y);
    if (control === "pause") { onPauseDown(event); return; }
    if (control === "work") { onWorkDown(event); return; }
    if (control === "use") { onUseDown(event); return; }
    if (control === "joystick") { onJoystickDown(event); return; }
    if (x >= viewportWidth() * LOOK_ZONE_START) onCanvasDown(event);
  }

  // ---------------------------------------------------------------------------
  // Shared pointer routing (document-level move/up/cancel, per-touch ids)
  // ---------------------------------------------------------------------------

  function onPointerMove(event) {
    if (!isTouchPointer(event)) return;
    const pointerId = pointerIdOf(event);
    if (pointerId === joystickPointerId) {
      onJoystickMove(event);
      return;
    }
    if (pointerId === lookPointerId) onLookMove(event);
  }

  function onPointerUp(event) {
    endPointer(event, false);
    clearSyntheticPointerIfNoId(event);
  }

  function onPointerCancel(event) {
    endPointer(event, true);
    clearSyntheticPointerIfNoId(event);
  }

  function clearSyntheticPointerIfNoId(event) {
    const raw = event && event.pointerId;
    const numeric = typeof raw === "number" ? raw : Number(raw);
    if (raw === undefined || raw === null || !isFinite(numeric) || numeric < 0) {
      syntheticPointerId = null;
    }
  }

  function endPointer(event, cancelled) {
    if (!isTouchPointer(event)) return;
    const pointerId = pointerIdOf(event);
    if (pointerId < 0) return;
    if (cancelled) counters.pointerCancelCount += 1;
    else counters.pointerUpCount += 1;
    debugInput(cancelled ? "pointer.cancel" : "pointer.up", {
      pointerId,
      role: activePointers[pointerId] || "",
      target: eventTargetLabel(event),
    });
    delete activePointers[pointerId];
    if (pointerId === joystickPointerId) {
      endJoystick(cancelled);
      releasePointer(pointerId);
      return;
    }
    if (pointerId === lookPointerId) {
      endLook(cancelled);
      releasePointer(pointerId);
      return;
    }
    if (pointerId === primaryPointerId) {
      endPrimary(cancelled);
      return;
    }
    if (pointerId === secondaryPointerId) {
      endSecondary(cancelled);
      return;
    }
    releasePointer(pointerId);
  }

  // ---------------------------------------------------------------------------
  // Element resolution + listener binding
  // ---------------------------------------------------------------------------

  function resolveElements() {
    if (!canvas) canvas = document.getElementById(CANVAS_ID) || null;
    gameRoot = document.getElementById(GAME_ROOT_ID) || gameRoot;
    joystick = document.getElementById(JOYSTICK_ID) || joystick;
    knob = document.getElementById(KNOB_ID) || knob;
    btnWork = document.getElementById(WORK_ID) || btnWork;
    btnUse = document.getElementById(USE_ID) || btnUse;
    btnPause = document.getElementById(PAUSE_ID) || btnPause;
    btnFullscreenTitle = document.getElementById(FULLSCREEN_TITLE_ID) || btnFullscreenTitle;
    btnFullscreenPause = document.getElementById(FULLSCREEN_PAUSE_ID) || btnFullscreenPause;
  }

  function bindOn(element, type, handler) {
    if (!element || typeof element.addEventListener !== "function") return;
    element.addEventListener(type, handler);
  }

  function bindControls() {
    resolveElements();
    bindOn(canvas, "pointerdown", onCanvasDown);
    bindOn(joystick, "pointerdown", onJoystickDown);
    bindOn(btnWork, "pointerdown", onWorkDown);
    bindOn(btnUse, "pointerdown", onUseDown);
    bindOn(btnPause, "pointerdown", onPauseDown);
    bindOn(btnFullscreenTitle, "click", onFullscreenButtonClick);
    bindOn(btnFullscreenPause, "click", onFullscreenButtonClick);
    bindOn(document, "pointerdown", onDocumentPointerDown);
    bindOn(document, "pointermove", onPointerMove);
    bindOn(document, "pointerup", onPointerUp);
    bindOn(document, "pointercancel", onPointerCancel);
    bindOn(document, "fullscreenchange", updateFullscreenLabels);
    bindOn(document, "webkitfullscreenchange", updateFullscreenLabels);
  }

  // ---------------------------------------------------------------------------
  // State reset
  // ---------------------------------------------------------------------------

  function resetLook() {
    lookPointerId = null;
    lookYaw = 0;
    lookPitch = 0;
  }

  function clearInputState(keepSecondaryInterrupt) {
    joystickPointerId = null;
    primaryPointerId = null;
    secondaryPointerId = null;
    syntheticPointerId = null;
    primaryHeld = false;
    secondaryHeld = false;
    setPressedClass(btnWork, false);
    setPressedClass(btnUse, false);
    if (!keepSecondaryInterrupt) secondaryInterrupted = false;
    releaseAllPointers();
    recenterJoystick();
    resetLook();
  }

  function clearWorkRing() {
    lastHoldProgress = -1;
    setStyleProperty(btnWork || document.getElementById(WORK_ID), WORK_HOLD_VAR, "0.000");
    setStyleProperty(btnWork || document.getElementById(WORK_ID), WORK_RING_OPACITY_VAR, "0");
  }

  // ---------------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------------

  GW.input.init = function init(opts) {
    const options = opts || {};
    if (options.canvas) canvas = options.canvas;
    Object.assign(callbacks, options);
    resolveElements();
    if (!initialized) {
      initialized = true;
      bindControls();
    }
    updateFullscreenLabels();
    recenterJoystick();
    note("init");
    debugInput("input.init", {
      canvas: !!canvas,
      joystick: !!joystick,
      work: !!btnWork,
      use: !!btnUse,
      pause: !!btnPause,
      pointerEvents: typeof window.PointerEvent,
      touchEvents: "ontouchstart" in window,
      viewport: [window.innerWidth, window.innerHeight],
    });
  };

  GW.input.enterGame = function enterGame(target) {
    if (target) canvas = target;
    resolveElements();
    playing = true;
    clearInputState();
    clearWorkRing();
    note("enter");
    debugInput("input.enterGame", { viewport: [window.innerWidth, window.innerHeight] });
  };

  GW.input.leaveGame = function leaveGame() {
    playing = false;
    clearInputState();
    clearWorkRing();
    note("leave");
    debugInput("input.leaveGame", {});
  };

  GW.input.update = function update(dtSeconds) {
    if (!playing) return;
    let ratio = 0;
    try {
      const hud = GW.hud;
      if (hud && typeof hud.getHoldProgress === "function") {
        const value = hud.getHoldProgress();
        if (typeof value === "number" && isFinite(value)) ratio = clamp(value, 0, 1);
      }
    } catch (error) {
      ratio = 0;
    }
    if (ratio === lastHoldProgress) return;
    lastHoldProgress = ratio;
    const button = btnWork || document.getElementById(WORK_ID);
    if (!button) return;
    setStyleProperty(button, WORK_HOLD_VAR, ratio.toFixed(3));
    setStyleProperty(button, WORK_RING_OPACITY_VAR, ratio > 0.001 ? "1" : "0");
    counters.holdProgressWrites += 1;
  };

  GW.input.consumeLook = function consumeLook() {
    const value = { yaw: lookYaw, pitch: lookPitch };
    lookYaw = 0;
    lookPitch = 0;
    return value;
  };

  GW.input.consumeMove = function consumeMove() {
    if (!playing) return { x: 0, z: 0 };
    return { x: joystickX, z: joystickZ };
  };

  GW.input.isDown = function isDown(code) {
    return false;
  };

  GW.input.isLocked = function isLocked() {
    return false;
  };

  GW.input.isFallback = function isFallback() {
    return false;
  };

  GW.input.isPending = function isPending() {
    return false;
  };

  GW.input.isRawMode = function isRawMode() {
    return false;
  };

  GW.input.isPlaying = function isPlaying() {
    return playing;
  };

  GW.input.isPrimaryHeld = function isPrimaryHeld() {
    return primaryHeld;
  };

  GW.input.isSecondaryHeld = function isSecondaryHeld() {
    return secondaryHeld;
  };

  GW.input.canControl = function canControl() {
    return playing;
  };

  GW.input.getHintShown = function getHintShown() {
    return false;
  };

  GW.input.getTargetId = function getTargetId() {
    return CANVAS_ID;
  };

  GW.input.getLastActionAt = function getLastActionAt() {
    return lastActionAt;
  };

  GW.input.getActionClickCount = function getActionClickCount() {
    return actionClickCount;
  };

  /* Pause-menu look sensitivity (mobile only, not persisted in save v6). */
  GW.input.getLookSensitivity = function getLookSensitivity() {
    return lookSensitivity;
  };

  GW.input.setLookSensitivity = function setLookSensitivity(value) {
    const numeric = Number(value);
    if (!isFinite(numeric)) return lookSensitivity;
    lookSensitivity = clamp(numeric, LOOK_SENSITIVITY_MIN, LOOK_SENSITIVITY_MAX);
    debugInput("input.lookSensitivity", { value: lookSensitivity });
    return lookSensitivity;
  };

  GW.input.resetLookSensitivity = function resetLookSensitivity() {
    lookSensitivity = LOOK_SENSITIVITY_DEFAULT;
    return lookSensitivity;
  };

  GW.input.debugLog = debugLog;

  GW.input.onPrimaryUp = function onPrimaryUp() {
    if (primaryPointerId !== null) releasePointer(primaryPointerId);
    primaryPointerId = null;
    primaryHeld = false;
    setPressedClass(btnWork, false);
    emitPrimaryUp();
  };

  GW.input.onPrimaryCancel = function onPrimaryCancel() {
    if (primaryPointerId !== null) releasePointer(primaryPointerId);
    primaryPointerId = null;
    primaryHeld = false;
    setPressedClass(btnWork, false);
    emitPrimaryCancel();
  };

  // v0.7.5 tray-restore channel: interaction consumes this flag inside
  // onSecondaryUp to RESTORE a carried tray after an interruption instead of
  // releasing it at the frozen aim point.
  GW.input.consumeSecondaryInterrupt = function consumeSecondaryInterrupt() {
    const interrupted = secondaryInterrupted;
    secondaryInterrupted = false;
    return interrupted;
  };

  GW.input.wasSecondaryInterrupted = function wasSecondaryInterrupted() {
    return secondaryInterrupted;
  };

  // Pause/resume/orientation handlers in boot call this before freezing the
  // loop: a held WORK becomes a cancel and a held USE becomes an interrupted
  // release so the interaction layer restores a carried tray.  Touch state is
  // then cleared so the resumed frame starts from neutral.
  GW.input.interruptHolds = function interruptHolds() {
    counters.interruptCount += 1;
    note("interrupt");
    debugInput("input.interruptHolds", { primaryHeld, secondaryHeld });
    if (secondaryHeld) {
      secondaryHeld = false;
      secondaryPointerId = null;
      secondaryInterrupted = true;
      note("interrupt:use-restore");
      emitSecondaryUp();
    }
    const wasPrimaryHeld = primaryHeld;
    primaryHeld = false;
    primaryPointerId = null;
    if (wasPrimaryHeld) counters.primaryCancelCount += 1;
    note("interrupt:work-cancel");
    emitPrimaryCancel();
    // Pointer/look/joystick state is cleared, but a secondary-interrupt marker
    // that the interaction layer has not consumed yet must survive this reset.
    clearInputState(true);
    note("interrupt:reset");
  };

  GW.input.getLockState = function getLockState() {
    return {
      // Desktop-shaped fields; the touch layer reports a neutral lock state.
      playing,
      locked: false,
      fallback: false,
      pending: false,
      awaitingGesture: false,
      attempts: 0,
      hintShown: false,
      rawMode: false,
      mode: "touch",
      requestCount: 0,
      lockLossCount: 0,
      spikeDrops: 0,
      settling: false,
      settleDrops: 0,
      quietMs: 0,
      settleCapMs: 0,
      noiseDrops: 0,
      startupClampDrops: 0,
      startupBudgetMs: 0,
      startupBudgetRad: 0,
      graceMs: 0,
      qaPlainMode: false,
      lastError: "",
      targetId: CANVAS_ID,
      rejectCount: 0,
      graceDrops: 0,
      moveCount: 0,
      activeSensitivity: lookSensitivity,
    };
  };

  GW.input.getDiag = function getDiag() {
    return {
      targetId: CANVAS_ID,
      mode: "touch",
      mobile: true,
      playing,
      locked: false,
      rawMode: false,
      fallback: false,
      awaitingGesture: false,
      hintShown: false,
      activeSensitivity: lookSensitivity,
      // Desktop-shaped diagnostic fields kept at neutral values so the shared
      // diagnostic panel can render without special cases.
      requestCount: 0,
      rejectCount: 0,
      lockLossCount: 0,
      spikeDrops: 0,
      graceDrops: 0,
      settleDrops: 0,
      noiseDrops: 0,
      startupClampDrops: 0,
      settling: false,
      quietMs: 0,
      settleCapMs: 0,
      startupBudgetMs: 0,
      startupBudgetRad: 0,
      startupExhausted: false,
      noiseIdleMs: 0,
      noisePx: 0,
      qaPlainMode: false,
      firstDeltas: [],
      recentDeltas: [],
      focusCount: 0,
      blurCount: 0,
      visibilityHiddenCount: 0,
      lastError: "",
      lastErrorAt: 0,
      hintShownAt: 0,
      lockGainedAt: 0,
      lockGraceMs: 0,
      // Touch diagnostics (docs/22 §8.6: joystick / look / pointer state).
      joystick: {
        active: joystickPointerId !== null,
        pointerId: joystickPointerId,
        x: joystickX,
        z: joystickZ,
        deadzone: JOYSTICK_DEADZONE,
      },
      look: {
        active: lookPointerId !== null,
        pointerId: lookPointerId,
        yaw: lookYaw,
        pitch: lookPitch,
        zoneStart: LOOK_ZONE_START,
        sensitivity: lookSensitivity,
        maxStepPx: LOOK_MAX_STEP_PX,
        pitchLimit: PITCH_LIMIT,
      },
      pointers: {
        count: activePointerIds().length,
        ids: activePointerIds(),
        roles: Object.assign({}, activePointers),
        captured: Object.keys(capturedPointers),
      },
      primary: {
        held: primaryHeld,
        pointerId: primaryPointerId,
      },
      secondary: {
        held: secondaryHeld,
        pointerId: secondaryPointerId,
        interrupted: secondaryInterrupted,
      },
      counters: {
        pointerDownCount: counters.pointerDownCount,
        pointerUpCount: counters.pointerUpCount,
        pointerCancelCount: counters.pointerCancelCount,
        joystickStartCount: counters.joystickStartCount,
        joystickMoveCount: counters.joystickMoveCount,
        joystickEndCount: counters.joystickEndCount,
        lookStartCount: counters.lookStartCount,
        lookMoveCount: counters.lookMoveCount,
        lookEndCount: counters.lookEndCount,
        lookIgnoredCount: counters.lookIgnoredCount,
        primaryDownCount: counters.primaryDownCount,
        primaryUpCount: counters.primaryUpCount,
        primaryCancelCount: counters.primaryCancelCount,
        secondaryDownCount: counters.secondaryDownCount,
        secondaryUpCount: counters.secondaryUpCount,
        secondaryCancelCount: counters.secondaryCancelCount,
        pauseCount: counters.pauseCount,
        interruptCount: counters.interruptCount,
        fullscreenToggleCount: counters.fullscreenToggleCount,
        fullscreenFailureCount: counters.fullscreenFailureCount,
        holdProgressWrites: counters.holdProgressWrites,
        actionClickCount: counters.actionClickCount,
      },
      holdProgress: lastHoldProgress,
      recent: debugLog.slice(-16),
      moveCount: counters.lookMoveCount,
      actionClickCount,
      lastActionAt,
    };
  };
})();
