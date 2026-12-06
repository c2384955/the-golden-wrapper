#!/usr/bin/env node
/* OWNER: mobile-input — no-browser harness for src/input/touch.js (docs/22 §8.6).
 *
 * The REAL touch layer is loaded from src/input/touch.js through vm and driven
 * by a small DOM stub: synthetic touch pointers carry only x/y (never the
 * legacy cursor coordinate aliases), so an implementation that reads the wrong
 * fields fails.  The stub records every listener, pointer capture, fullscreen
 * request and style write, which lets the harness assert the whole mobile
 * input contract without a browser:
 *
 *   - full desktop-shaped GW.input surface + interruptHolds();
 *   - no physical-input / device-lock listeners anywhere, no related tokens and
 *     no legacy cursor-coordinate tokens in the source;
 *   - joystick deadzone, analog vector, knob recenter on up/cancel;
 *   - right-side look zone, left-side ignore, look sensitivity + per-event cap;
 *   - WORK / USE callback mapping, pointer capture, multi-touch USE + look;
 *   - pointercancel cancellation paths and interrupted-tray restore;
 *   - PAUSE request, fullscreen request/failure/labels, no pause side effects;
 *   - enterGame / leaveGame resets, getLockState mode "touch", diag counters;
 *   - update() mirrors GW.hud.getHoldProgress() into --work-hold only.
 *
 * Usage (from the repo root, or pass the root as argv[2]):
 *   node tools/mobile_input_test.js
 * The process exits 1 on any failed check and prints "MOBILE TEST FAIL n/m";
 * a clean run prints "MOBILE TEST PASS n/n".
 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = process.argv[2] ? path.resolve(process.argv[2]) : path.resolve(__dirname, "..");
const SOURCE_PATH = path.join(ROOT, "src", "input", "touch.js");

const API_NAMES = [
  "canControl",
  "consumeLook",
  "consumeMove",
  "consumeSecondaryInterrupt",
  "debugLog",
  "enterGame",
  "getActionClickCount",
  "getDiag",
  "getHintShown",
  "getLastActionAt",
  "getLockState",
  "getTargetId",
  "init",
  "isDown",
  "isFallback",
  "isLocked",
  "isPending",
  "isPlaying",
  "isPrimaryHeld",
  "isRawMode",
  "isSecondaryHeld",
  "leaveGame",
  "onPrimaryCancel",
  "onPrimaryUp",
  "update",
  "wasSecondaryInterrupted",
  "interruptHolds",
];

const FORBIDDEN_LISTENER_TYPES = [
  "keydown",
  "keyup",
  "mousedown",
  "mousemove",
  "mouseup",
  "contextmenu",
  "pointerlockchange",
  "pointerlockerror",
];

const FORBIDDEN_SOURCE_TOKENS = [
  "keydown",
  "keyup",
  "mousedown",
  "mousemove",
  "mouseup",
  "contextmenu",
  "pointerlock",
  "requestPointerLock",
  "exitPointerLock",
  "clientX",
  "clientY",
  "pageX",
  "pageY",
  "offsetX",
  "offsetY",
  "console.log",
  "http://",
  "https://",
  "localStorage",
  "GW.core",
  "WASD",
  "keyboard",
  "mouse",
];

const REQUIRED_SOURCE_TOKENS = [
  "pointerdown",
  "pointermove",
  "pointerup",
  "pointercancel",
  "pointerType",
  "getBoundingClientRect",
  "setPointerCapture",
  "event.x",
  "event.y",
  "GW.TUNING && GW.TUNING.touch",
  "GW.COPY && GW.COPY.touch",
  "--work-hold",
  "--work-ring-opacity",
  "--stick-x",
  "interruptHolds",
];

// ---------------------------------------------------------------------------
// Tiny assertion runner
// ---------------------------------------------------------------------------

let passCount = 0;
const failures = [];
let currentGroup = "general";

function group(name) {
  currentGroup = name;
}

function check(name, condition, detail) {
  if (condition) {
    passCount += 1;
    return true;
  }
  failures.push({ name: currentGroup + " / " + name, detail: detail === undefined ? "" : String(detail) });
  return false;
}

function equal(name, actual, expected) {
  if (typeof expected === "number" && typeof actual === "number") {
    return check(name, Math.abs(actual - expected) <= 1e-9, "expected " + expected + ", got " + actual);
  }
  return check(
    name,
    JSON.stringify(actual) === JSON.stringify(expected),
    "expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual)
  );
}

function near(name, actual, expected, tolerance) {
  const limit = typeof tolerance === "number" ? tolerance : 1e-6;
  return check(
    name,
    typeof actual === "number" && Math.abs(actual - expected) <= limit,
    "expected ~" + expected + " (+/-" + limit + "), got " + actual
  );
}

function flushPromises() {
  return new Promise((resolve) => setImmediate(resolve));
}

// ---------------------------------------------------------------------------
// DOM stub
// ---------------------------------------------------------------------------

function createStyle() {
  const props = Object.create(null);
  return {
    _props: props,
    setProperty(name, value) {
      props[name] = String(value);
    },
    getPropertyValue(name) {
      return Object.prototype.hasOwnProperty.call(props, name) ? props[name] : "";
    },
    removeProperty(name) {
      delete props[name];
    },
  };
}

function createElement(id, options) {
  const opts = options || {};
  const rect = Object.assign({ left: 0, top: 0, width: 0, height: 0 }, opts.rect || {});
  const listeners = Object.create(null);
  const element = {
    id,
    tagName: (opts.tagName || "div").toUpperCase(),
    parentNode: null,
    hidden: !!opts.hidden,
    textContent: typeof opts.textContent === "string" ? opts.textContent : "",
    className: "",
    dataset: {},
    style: createStyle(),
    _listeners: listeners,
    _captured: [],
    _rect: rect,
    addEventListener(type, handler) {
      if (!listeners[type]) listeners[type] = [];
      listeners[type].push(handler);
    },
    removeEventListener(type, handler) {
      const list = listeners[type];
      if (!list) return;
      const index = list.indexOf(handler);
      if (index >= 0) list.splice(index, 1);
    },
    getBoundingClientRect() {
      return {
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
        right: rect.left + rect.width,
        bottom: rect.top + rect.height,
      };
    },
    setPointerCapture(pointerId) {
      if (element._captured.indexOf(pointerId) < 0) element._captured.push(pointerId);
    },
    releasePointerCapture(pointerId) {
      const index = element._captured.indexOf(pointerId);
      if (index >= 0) element._captured.splice(index, 1);
    },
    hasPointerCapture(pointerId) {
      return element._captured.indexOf(pointerId) >= 0;
    },
    appendChild(child) {
      child.parentNode = element;
      return child;
    },
  };
  element.classList = (() => {
    const classes = Object.create(null);
    return {
      add(name) {
        classes[name] = true;
      },
      remove(name) {
        delete classes[name];
      },
      toggle(name, force) {
        const next = typeof force === "boolean" ? force : !classes[name];
        if (next) classes[name] = true;
        else delete classes[name];
        return next;
      },
      contains(name) {
        return !!classes[name];
      },
    };
  })();
  return element;
}

function createDocument(elements) {
  const listeners = Object.create(null);
  const document = {
    hidden: false,
    fullscreenElement: null,
    webkitFullscreenElement: null,
    _listeners: listeners,
    _exitCalls: 0,
    _exitThrows: false,
    documentElement: createElement("html"),
    body: createElement("body"),
    addEventListener(type, handler) {
      if (!listeners[type]) listeners[type] = [];
      listeners[type].push(handler);
    },
    removeEventListener(type, handler) {
      const list = listeners[type];
      if (!list) return;
      const index = list.indexOf(handler);
      if (index >= 0) list.splice(index, 1);
    },
    getElementById(id) {
      return elements[id] || null;
    },
    exitFullscreen() {
      document._exitCalls += 1;
      if (document._exitThrows) throw new Error("exit blocked");
      return Promise.resolve();
    },
  };
  return document;
}

function createWindow(document, GW) {
  const listeners = Object.create(null);
  return {
    innerWidth: 1000,
    innerHeight: 600,
    GW,
    document,
    _listeners: listeners,
    addEventListener(type, handler) {
      if (!listeners[type]) listeners[type] = [];
      listeners[type].push(handler);
    },
    removeEventListener(type, handler) {
      const list = listeners[type];
      if (!list) return;
      const index = list.indexOf(handler);
      if (index >= 0) list.splice(index, 1);
    },
  };
}

function createShellElements() {
  const elements = {};
  const define = (id, options) => {
    elements[id] = createElement(id, options);
    return elements[id];
  };
  define("game-root", { rect: { left: 0, top: 0, width: 1000, height: 600 } });
  define("game-canvas", { tagName: "canvas", rect: { left: 0, top: 0, width: 1000, height: 600 } });
  define("touch-controls");
  define("joystick", { rect: { left: 20, top: 460, width: 112, height: 112 } });
  define("joystick-knob", { rect: { left: 52, top: 492, width: 48, height: 48 } });
  define("btn-work", { tagName: "button", rect: { left: 790, top: 440, width: 76, height: 76 } });
  define("btn-use", { tagName: "button", rect: { left: 876, top: 440, width: 76, height: 76 } });
  define("btn-pause", { tagName: "button", rect: { left: 930, top: 24, width: 44, height: 44 } });
  define("btn-fullscreen-title", { tagName: "button", rect: { left: 40, top: 500, width: 150, height: 40 } });
  define("btn-fullscreen-pause", { tagName: "button", rect: { left: 420, top: 380, width: 160, height: 40 } });
  define("pause-screen", { rect: { left: 0, top: 0, width: 1000, height: 600 } });
  define("rotate-screen", { rect: { left: 0, top: 0, width: 1000, height: 600 } });
  define("hud", { rect: { left: 0, top: 0, width: 1000, height: 600 } });
  return elements;
}

// ---------------------------------------------------------------------------
// Game harness: load the real source into one fresh vm context
// ---------------------------------------------------------------------------

function defaultTuning(extraTouch) {
  return {
    layout: {
      look: { pitchLimitDeg: 80, sensitivity: 0.0022 },
    },
    touch: Object.assign({}, extraTouch || {}),
  };
}

function loadGame(options) {
  const opts = options || {};
  const source = fs.readFileSync(SOURCE_PATH, "utf8");
  const elements = createShellElements();
  const document = createDocument(elements);
  document.body.appendChild(elements["game-root"]);
  elements["game-root"].appendChild(elements["game-canvas"]);
  elements["game-root"].appendChild(elements["touch-controls"]);
  elements["game-root"].appendChild(elements["pause-screen"]);
  elements["touch-controls"].appendChild(elements["joystick"]);
  elements["joystick"].appendChild(elements["joystick-knob"]);
  elements["touch-controls"].appendChild(elements["btn-work"]);
  elements["touch-controls"].appendChild(elements["btn-use"]);
  elements["touch-controls"].appendChild(elements["btn-pause"]);
  elements["game-root"].appendChild(elements["btn-fullscreen-title"]);
  elements["pause-screen"].appendChild(elements["btn-fullscreen-pause"]);

  const state = {
    clock: 1000,
    resumeCalls: 0,
    hudReads: 0,
    storageAccesses: 0,
    fullscreenRequests: 0,
  };

  const GW = {
    TUNING: opts.tuning || defaultTuning(),
    COPY: opts.copy || {},
  };
  const window = createWindow(document, GW);
  window.innerWidth = typeof opts.viewportWidth === "number" ? opts.viewportWidth : 1000;
  window.innerHeight = typeof opts.viewportHeight === "number" ? opts.viewportHeight : 600;

  const storage = {
    getItem() {
      state.storageAccesses += 1;
      return null;
    },
    setItem() {
      state.storageAccesses += 1;
    },
    removeItem() {
      state.storageAccesses += 1;
    },
  };

  const sandbox = {
    window,
    document,
    performance: {
      now: () => state.clock,
    },
    localStorage: storage,
  };
  const context = vm.createContext(sandbox);
  vm.runInContext(source, context, { filename: SOURCE_PATH });

  // The shell's pause overlay resumes on a plain click; the pause-page
  // fullscreen button must stop its click before it reaches this listener.
  elements["pause-screen"].addEventListener("click", () => {
    state.resumeCalls += 1;
  });

  function makeEvent(type, props) {
    const event = Object.assign(
      {
        type,
        pointerId: 0,
        pointerType: "touch",
        x: 0,
        y: 0,
        button: 0,
        buttons: 1,
        timeStamp: state.clock,
        defaultPrevented: false,
        propagationStopped: false,
        cancelBubble: false,
        target: null,
        currentTarget: null,
        preventDefault() {
          event.defaultPrevented = true;
        },
        stopPropagation() {
          event.propagationStopped = true;
          event.cancelBubble = true;
        },
      },
      props || {}
    );
    return event;
  }

  function dispatch(target, event) {
    const chain = [];
    let node = target;
    while (node) {
      chain.push(node);
      node = node.parentNode || null;
    }
    if (chain.indexOf(document) < 0) chain.push(document);
    if (chain.indexOf(window) < 0) chain.push(window);
    event.target = target;
    for (const node of chain) {
      if (event.propagationStopped) break;
      event.currentTarget = node;
      const list = node._listeners && node._listeners[event.type];
      if (!list) continue;
      for (const handler of list.slice()) {
        handler(event);
        if (event.propagationStopped) break;
      }
    }
    return event;
  }

  const handle = {
    GW,
    input: GW.input,
    document,
    window,
    elements,
    source,
    state,
    init(callbacks, initOptions) {
      const options = Object.assign({ canvas: elements["game-canvas"] }, callbacks || {}, initOptions || {});
      handle.input.init(options);
    },
    enter() {
      handle.input.enterGame(elements["game-canvas"]);
    },
    down(targetId, pointerId, x, y, extraProps) {
      const target = typeof targetId === "string" ? elements[targetId] : targetId;
      return dispatch(target, makeEvent("pointerdown", Object.assign({ pointerId, x, y }, extraProps || {})));
    },
    move(pointerId, x, y, extraProps) {
      return dispatch(
        document,
        makeEvent("pointermove", Object.assign({ pointerId, x, y }, extraProps || {}))
      );
    },
    up(pointerId, extraProps) {
      return dispatch(document, makeEvent("pointerup", Object.assign({ pointerId }, extraProps || {})));
    },
    cancel(pointerId, extraProps) {
      return dispatch(document, makeEvent("pointercancel", Object.assign({ pointerId }, extraProps || {})));
    },
    click(targetId, extraProps) {
      const target = typeof targetId === "string" ? elements[targetId] : targetId;
      return dispatch(target, makeEvent("click", Object.assign({ pointerId: 0 }, extraProps || {})));
    },
    fireDocument(type, extraProps) {
      return dispatch(document, makeEvent(type, extraProps || {}));
    },
    clickAll() {
      return elements;
    },
    element(id) {
      return elements[id] || null;
    },
    listenerTypes() {
      const types = [];
      const nodes = [document, window];
      Object.keys(elements).forEach((id) => nodes.push(elements[id]));
      nodes.forEach((node) => {
        Object.keys(node._listeners || {}).forEach((type) => types.push(type));
      });
      return types;
    },
    workHoldVar() {
      const style = elements["btn-work"].style;
      return style.getPropertyValue("--work-hold");
    },
    clockTo(value) {
      state.clock = value;
    },
  };
  return handle;
}

function scriptedCallbacks() {
  const log = [];
  return {
    log,
    onPrimary() {
      log.push("primary");
    },
    onPrimaryUp() {
      log.push("primaryUp");
    },
    onPrimaryCancel() {
      log.push("primaryCancel");
    },
    onSecondaryDown() {
      log.push("secondaryDown");
    },
    onSecondaryUp() {
      log.push("secondaryUp");
    },
    onPauseRequested() {
      log.push("pause");
    },
  };
}

function collectListenerTypes(game) {
  return game.listenerTypes();
}

// ---------------------------------------------------------------------------
// Test: public API surface + neutral lock state + source contract
// ---------------------------------------------------------------------------

function testApiSurface() {
  group("api");
  const game = loadGame();
  const input = game.input;
  check("GW.input is an object", input && typeof input === "object");
  API_NAMES.forEach((name) => {
    if (name === "debugLog") return;
    check("GW.input." + name + " is a function", typeof input[name] === "function", typeof input[name]);
  });
  check("debugLog is an array", Array.isArray(input.debugLog));
  check("touch.js does not create GW.core", game.GW.core === undefined);
  check("touch.js does not create GW.hud", game.GW.hud === undefined);
  check("touch.js does not create GW.app", game.GW.app === undefined);
  equal("no storage access at load", game.state.storageAccesses, 0);
  equal("no DOM nodes created", Object.keys(game.elements).length, 13);
  equal("getTargetId is game-canvas", input.getTargetId(), "game-canvas");
  equal("isDown is always false", input.isDown("KeyW"), false);
  equal("isLocked is false", input.isLocked(), false);
  equal("isFallback is false", input.isFallback(), false);
  equal("isPending is false", input.isPending(), false);
  equal("isRawMode is false", input.isRawMode(), false);
  equal("isPlaying is false before enterGame", input.isPlaying(), false);
  equal("isPrimaryHeld is false", input.isPrimaryHeld(), false);
  equal("isSecondaryHeld is false", input.isSecondaryHeld(), false);
  equal("canControl is false before enterGame", input.canControl(), false);
  equal("getHintShown is false", input.getHintShown(), false);
  equal("initial consumeLook", input.consumeLook(), { yaw: 0, pitch: 0 });
  equal("initial consumeMove", input.consumeMove(), { x: 0, z: 0 });
  equal("initial consumeSecondaryInterrupt", input.consumeSecondaryInterrupt(), false);
  equal("initial wasSecondaryInterrupted", input.wasSecondaryInterrupted(), false);
  equal("initial getActionClickCount", input.getActionClickCount(), 0);
  equal("initial getLastActionAt", input.getLastActionAt(), 0);

  let interruptSafe = true;
  try {
    input.interruptHolds();
  } catch (error) {
    interruptSafe = false;
  }
  check("interruptHolds is safe before init", interruptSafe);

  const lock = input.getLockState();
  equal("lock mode is touch", lock.mode, "touch");
  equal("lock locked false", lock.locked, false);
  equal("lock fallback false", lock.fallback, false);
  equal("lock rawMode false", lock.rawMode, false);
  equal("lock pending false", lock.pending, false);
  equal("lock playing false", lock.playing, false);
  equal("lock targetId", lock.targetId, "game-canvas");
  equal("lock requestCount zero", lock.requestCount, 0);
  equal("lock lockLossCount zero", lock.lockLossCount, 0);
  equal("lock rejectCount zero", lock.rejectCount, 0);
  near("lock activeSensitivity", lock.activeSensitivity, 0.0036, 1e-9);

  const diag = input.getDiag();
  equal("diag mode is touch", diag.mode, "touch");
  equal("diag targetId", diag.targetId, "game-canvas");
  near("diag joystick deadzone", diag.joystick.deadzone, 0.15, 1e-9);
  near("diag look sensitivity", diag.look.sensitivity, 0.0036, 1e-9);
  near("diag look zoneStart", diag.look.zoneStart, 0.4, 1e-9);
  near("diag look maxStepPx", diag.look.maxStepPx, 160, 1e-9);
  equal("diag joystick inactive", diag.joystick.active, false);
  equal("diag look inactive", diag.look.active, false);
  equal("diag pointer count", diag.pointers.count, 0);
  equal("diag pointerDownCount zero", diag.counters.pointerDownCount, 0);
  check("diag recent is an array", Array.isArray(diag.recent));
}

function testTuningOverrides() {
  group("tuning");
  const game = loadGame({
    tuning: {
      layout: { look: { pitchLimitDeg: 80 } },
      touch: {
        joystickDeadzone: 0.5,
        lookSensitivity: 0.01,
        lookZoneStart: 0.25,
        lookMaxStepPx: 40,
      },
    },
  });
  game.init();
  game.enter();
  const diag = game.input.getDiag();
  near("custom deadzone", diag.joystick.deadzone, 0.5, 1e-9);
  near("custom look sensitivity", diag.look.sensitivity, 0.01, 1e-9);
  near("custom look zoneStart", diag.look.zoneStart, 0.25, 1e-9);
  near("custom look maxStepPx", diag.look.maxStepPx, 40, 1e-9);
  near("custom activeSensitivity", game.input.getLockState().activeSensitivity, 0.01, 1e-9);

  // Deadzone 0.5: 20/56 = 0.357 stays inside the deadzone.
  game.down("joystick", 1, 96, 516);
  equal("custom deadzone zeroes small push", game.input.consumeMove(), { x: 0, z: 0 });
  game.up(1);

  const aliased = loadGame({
    tuning: {
      layout: { look: { pitchLimitDeg: 80 } },
      touch: { deadzone: 0.4, sensitivity: 0.02 },
    },
  });
  aliased.init();
  const aliasedDiag = aliased.input.getDiag();
  near("deadzone alias accepted", aliasedDiag.joystick.deadzone, 0.4, 1e-9);
  near("sensitivity alias accepted", aliasedDiag.look.sensitivity, 0.02, 1e-9);

  const bare = loadGame({ tuning: { layout: {} } });
  bare.init();
  const bareDiag = bare.input.getDiag();
  near("fallback deadzone when tuning absent", bareDiag.joystick.deadzone, 0.15, 1e-9);
  near("fallback sensitivity when tuning absent", bareDiag.look.sensitivity, 0.0036, 1e-9);
  near("fallback zone when tuning absent", bareDiag.look.zoneStart, 0.4, 1e-9);
  near("fallback max step when tuning absent", bareDiag.look.maxStepPx, 160, 1e-9);
}

function testSourceContract() {
  group("source");
  const source = fs.readFileSync(SOURCE_PATH, "utf8");
  if (!check("source file exists and is non-empty", source.length > 2000, source.length + " bytes")) return;
  check("source is wrapped in an IIFE", /^\(\(\)\s*=>\s*\{/m.test(source));
  FORBIDDEN_SOURCE_TOKENS.forEach((token) => {
    const found = source.toLowerCase().indexOf(token.toLowerCase()) >= 0;
    check("source has no forbidden token: " + token, !found);
  });
  REQUIRED_SOURCE_TOKENS.forEach((token) => {
    check("source has required token: " + token, source.indexOf(token) >= 0);
  });
  API_NAMES.forEach((name) => {
    check("source exposes GW.input." + name, source.indexOf("GW.input." + name) >= 0);
  });
  check("source guards pointerType touch", /pointerType\s*===\s*"touch"/.test(source));
  check("source uses getBoundingClientRect", /getBoundingClientRect\s*\(/.test(source));
  check("source captures pointers", /setPointerCapture\s*\(/.test(source));
  check("source registers pointermove handling", source.indexOf('"pointermove"') >= 0);
  check("source registers pointerup handling", source.indexOf('"pointerup"') >= 0);
  check("source registers pointercancel handling", source.indexOf('"pointercancel"') >= 0);
  check("source uses fullscreenchange", source.indexOf("fullscreenchange") >= 0);
  check("source uses webkit fullscreenchange", source.indexOf("webkitfullscreenchange") >= 0);
  check("source requests fullscreen", source.indexOf("requestFullscreen") >= 0);
  check("source exits fullscreen", source.indexOf("exitFullscreen") >= 0);
  check("source uses stopPropagation", source.indexOf("stopPropagation") >= 0);
  check("source has English comments only", !/[\u4e00-\u9fff]/.test(source));
}

// ---------------------------------------------------------------------------
// Test: listener hygiene
// ---------------------------------------------------------------------------

function testListenerHygiene() {
  group("listeners");
  const game = loadGame();
  game.init();
  game.enter();
  const types = collectListenerTypes(game);
  FORBIDDEN_LISTENER_TYPES.forEach((type) => {
    check("no " + type + " listener registered", types.indexOf(type) < 0);
  });
  const suspicious = types.filter((type) => {
    const lower = type.toLowerCase();
    return lower.indexOf("key") >= 0 || lower.indexOf("mouse") >= 0 || lower.indexOf("contextmenu") >= 0;
  });
  check("no physical-input listeners", suspicious.length === 0, suspicious.join(", "));

  const documentTypes = Object.keys(game.document._listeners);
  check("document listens to pointermove", documentTypes.indexOf("pointermove") >= 0);
  check("document listens to pointerup", documentTypes.indexOf("pointerup") >= 0);
  check("document listens to pointercancel", documentTypes.indexOf("pointercancel") >= 0);
  check("document listens to fullscreenchange", documentTypes.indexOf("fullscreenchange") >= 0);
  check("document listens to webkitfullscreenchange", documentTypes.indexOf("webkitfullscreenchange") >= 0);
  check(
    "canvas has a pointerdown listener",
    (game.element("game-canvas")._listeners.pointerdown || []).length > 0
  );
  check(
    "joystick has a pointerdown listener",
    (game.element("joystick")._listeners.pointerdown || []).length > 0
  );
  check("WORK has a pointerdown listener", (game.element("btn-work")._listeners.pointerdown || []).length > 0);
  check("USE has a pointerdown listener", (game.element("btn-use")._listeners.pointerdown || []).length > 0);
  check("PAUSE has a pointerdown listener", (game.element("btn-pause")._listeners.pointerdown || []).length > 0);
  check(
    "title fullscreen button has a click listener",
    (game.element("btn-fullscreen-title")._listeners.click || []).length > 0
  );
  check(
    "pause fullscreen button has a click listener",
    (game.element("btn-fullscreen-pause")._listeners.click || []).length > 0
  );
  equal("window has no listeners", Object.keys(game.window._listeners).length, 0);
}

// ---------------------------------------------------------------------------
// Test: joystick deadzone / analog vector / recenter
// ---------------------------------------------------------------------------

function testJoystick() {
  group("joystick");
  const game = loadGame();
  game.init();
  game.enter();
  const input = game.input;

  equal("no movement before any touch", input.consumeMove(), { x: 0, z: 0 });

  const downAtCenter = game.down("joystick", 1, 76, 516);
  check("joystick down prevents the browser default", downAtCenter.defaultPrevented);
  equal("center press is inside deadzone", input.consumeMove(), { x: 0, z: 0 });
  check("joystick pointer is captured", game.element("joystick").hasPointerCapture(1));
  equal("diag joystick active", input.getDiag().joystick.active, true);
  equal("diag joystick pointerId", input.getDiag().joystick.pointerId, 1);

  game.move(1, 96, 516);
  const right = input.consumeMove();
  near("right push x is rescaled past deadzone", right.x, 0.24369747899159663, 1e-9);
  near("right push z is zero", right.z, 0, 1e-9);
  near(
    "knob CSS var shifts right on x",
    Number.parseFloat(game.element("joystick").style.getPropertyValue("--stick-x")),
    11.43,
    0.02
  );
  equal(
    "knob CSS var y stays centred on a horizontal push",
    game.element("joystick").style.getPropertyValue("--stick-y"),
    "0.00px"
  );
  check(
    "knob transform reflects the push",
    /^translate\(-?\d+\.\d\dpx, -?\d+\.\d\dpx\)$/.test(game.element("joystick-knob").style.transform || ""),
    game.element("joystick-knob").style.transform
  );

  game.move(1, 76, 460);
  const forward = input.consumeMove();
  near("up push is full forward z", forward.z, 1, 1e-9);
  near("up push x is zero", forward.x, 0, 1e-9);
  equal(
    "forward push moves the knob CSS var up",
    game.element("joystick").style.getPropertyValue("--stick-y"),
    "-32.00px"
  );

  game.move(1, 188, 516);
  const fullRight = input.consumeMove();
  near("push past the rim clamps to x=1", fullRight.x, 1, 1e-9);
  near("push past the rim keeps z=0", fullRight.z, 0, 1e-9);

  game.move(1, 81, 516);
  equal("small nudge inside deadzone is ignored", input.consumeMove(), { x: 0, z: 0 });

  game.up(1);
  equal("release recenters movement", input.consumeMove(), { x: 0, z: 0 });
  equal("release clears joystick active", input.getDiag().joystick.active, false);
  equal(
    "release resets knob transform",
    game.element("joystick-knob").style.transform,
    "translate(0.00px, 0.00px)"
  );
  check("release releases pointer capture", !game.element("joystick").hasPointerCapture(1));

  // cancel path must recenter too
  game.down("joystick", 2, 76, 460);
  check("cancel-test joystick is active", input.getDiag().joystick.active);
  game.cancel(2);
  equal("cancel recenters movement", input.consumeMove(), { x: 0, z: 0 });
  equal("cancel clears joystick active", input.getDiag().joystick.active, false);
  equal(
    "cancel resets knob transform",
    game.element("joystick-knob").style.transform,
    "translate(0.00px, 0.00px)"
  );

  // a second finger may not steal the joystick
  game.down("joystick", 3, 76, 490);
  game.down("joystick", 4, 76, 460);
  equal("joystick keeps the first pointer", input.getDiag().joystick.pointerId, 3);
  game.up(4);
  equal("ignored second pointer keeps joystick active", input.getDiag().joystick.active, true);
  game.up(3);
  equal("joystick ends with its own pointer", input.getDiag().joystick.active, false);

  // diagonal output stays within the unit disc
  game.down("joystick", 5, 76 + 56, 516 - 56);
  const diagonal = input.consumeMove();
  near("diagonal x within range", diagonal.x, Math.SQRT1_2, 1e-6);
  near("diagonal z within range", diagonal.z, Math.SQRT1_2, 1e-6);
  check("diagonal magnitude is unit length", Math.hypot(diagonal.x, diagonal.z) <= 1 + 1e-9);
  game.up(5);

  // not playing: controls stay inert
  const idle = loadGame();
  idle.init();
  idle.down("joystick", 6, 96, 516);
  equal("joystick ignores touches before enterGame", idle.input.consumeMove(), { x: 0, z: 0 });
  equal("joystick pointer not registered before enterGame", idle.input.getDiag().joystick.active, false);
}

// ---------------------------------------------------------------------------
// Test: look zone
// ---------------------------------------------------------------------------

function testLookZone() {
  group("look");
  const game = loadGame();
  game.init();
  game.enter();
  const input = game.input;

  // left half of the canvas never starts a look
  const ignoredDown = game.down("game-canvas", 10, 100, 300);
  equal("left-side press does not start look", input.getDiag().look.active, false);
  equal("left-side press is counted as ignored", input.getDiag().counters.lookIgnoredCount, 1);
  check("left-side press does not prevent default", !ignoredDown.defaultPrevented);
  game.move(10, 200, 300);
  equal("left-side drag never turns the view", input.consumeLook(), { yaw: 0, pitch: 0 });
  game.up(10);

  // right side starts a look on the canvas
  const rightDown = game.down("game-canvas", 11, 500, 300);
  check("right-side press starts look", input.getDiag().look.active);
  equal("right-side look pointerId", input.getDiag().look.pointerId, 11);
  check("right-side press prevents the browser default", rightDown.defaultPrevented);

  game.move(11, 600, 350);
  const look = input.consumeLook();
  near("look yaw from horizontal drag", look.yaw, -0.36, 1e-9);
  near("look pitch from vertical drag", look.pitch, -0.18, 1e-9);
  equal("consumeLook clears yaw/pitch", input.consumeLook(), { yaw: 0, pitch: 0 });

  // one event may not exceed lookMaxStepPx
  game.move(11, 600 + 1000, 350);
  const capped = input.consumeLook();
  near("look yaw is capped at 160 px per event", capped.yaw, -0.576, 1e-9);

  // zone edge is inclusive
  game.up(11);
  game.down("game-canvas", 12, 400, 300);
  check("exact zone edge starts look", input.getDiag().look.active);
  game.cancel(12);
  equal("cancel ends look", input.getDiag().look.active, false);
  game.move(12, 800, 300);
  equal("moves after look cancel are ignored", input.consumeLook(), { yaw: 0, pitch: 0 });

  // pitch is clamped to the frozen pitch limit
  game.down("game-canvas", 13, 700, 300);
  for (let i = 0; i < 40; i += 1) game.move(13, 700, 300 - 160 * (i + 1));
  const clamped = input.consumeLook();
  near("pitch clamps at 80 degrees", clamped.pitch, (80 * Math.PI) / 180, 1e-9);
  near("diag pitch limit mirrors tuning", input.getDiag().look.pitchLimit, (80 * Math.PI) / 180, 1e-9);
  game.up(13);

  // only the first right-side pointer drives the view
  game.down("game-canvas", 14, 700, 300);
  game.down("game-canvas", 15, 760, 300);
  equal("second look finger is ignored", input.getDiag().look.pointerId, 14);
  game.up(15);
  equal("ignored second finger does not end look", input.getDiag().look.active, true);
  game.up(14);
  equal("first look finger ends look", input.getDiag().look.active, false);

  // non-touch pointers never start a look
  game.down("game-canvas", 16, 800, 300, { pointerType: "mouse" });
  equal("non-touch press does not start look", input.getDiag().look.active, false);

  // joystick presses are not look starts even on the right of the screen
  game.down("joystick", 17, 76, 516);
  equal("joystick press is not a look start", input.getDiag().look.active, false);
  game.up(17);
}

// ---------------------------------------------------------------------------
// Test: multi-touch USE + look
// ---------------------------------------------------------------------------

function testMultiTouch() {
  group("multitouch");
  const game = loadGame();
  const callbacks = scriptedCallbacks();
  game.init(callbacks);
  game.enter();
  const input = game.input;
  const useRect = game.element("btn-use").getBoundingClientRect();

  game.down("btn-use", 20, useRect.left + useRect.width / 2, useRect.top + useRect.height / 2);
  equal("USE down fires onSecondaryDown", callbacks.log, ["secondaryDown"]);
  equal("USE hold is tracked", input.isSecondaryHeld(), true);
  check("USE pointer is captured", game.element("btn-use").hasPointerCapture(20));

  game.down("game-canvas", 21, 600, 300);
  equal("look can start while USE is held", input.getDiag().look.pointerId, 21);
  game.move(21, 700, 300);
  const look = input.consumeLook();
  near("second thumb turns the view while USE is held", look.yaw, -0.36, 1e-9);
  equal("USE is still held during the look", input.isSecondaryHeld(), true);

  game.up(21);
  equal("look release ends the look", input.getDiag().look.active, false);
  equal("USE remains held after look release", input.isSecondaryHeld(), true);
  game.up(20);
  equal("USE up fires onSecondaryUp", callbacks.log, ["secondaryDown", "secondaryUp"]);
  equal("USE hold clears", input.isSecondaryHeld(), false);

  // WORK + look is the other simultaneous pair
  callbacks.log.length = 0;
  const workRect = game.element("btn-work").getBoundingClientRect();
  game.down("btn-work", 22, workRect.left + 10, workRect.top + 10);
  game.down("game-canvas", 23, 550, 300);
  game.move(23, 650, 300);
  near("look works while WORK is held", input.consumeLook().yaw, -0.36, 1e-9);
  equal("WORK is still held during the look", input.isPrimaryHeld(), true);
  game.up(23);
  game.up(22);
  equal("WORK up after multitouch look", callbacks.log, ["primary", "primaryUp"]);
}

// ---------------------------------------------------------------------------
// Test: WORK / USE callbacks and cancels
// ---------------------------------------------------------------------------

function testMissingPointerId() {
  group("missing-pointer-id");
  const game = loadGame();
  const callbacks = scriptedCallbacks();
  game.init(callbacks);
  game.enter();
  const input = game.input;
  const workRect = game.element("btn-work").getBoundingClientRect();
  const workX = workRect.left + workRect.width / 2;
  const workY = workRect.top + workRect.height / 2;

  // Some embedded WebKit builds dispatch pointerdown with pointerType/x/y but
  // no pointerId.  The touch layer must synthesize one instead of silently
  // returning at the pointerId guard (the field bug behind "only pause works").
  const syntheticDown = game.down("btn-work", undefined, workX, workY);
  equal("missing pointerId WORK down fires onPrimary", callbacks.log, ["primary"]);
  equal("missing pointerId WORK held", input.isPrimaryHeld(), true);
  check("missing pointerId still prevents browser default", syntheticDown.defaultPrevented);
  const synthDiag = input.getDiag();
  check("synthetic pointerId is exposed for diagnostics", synthDiag.primary.pointerId >= 100000);
  game.up(undefined);
  equal("missing pointerId WORK up fires onPrimaryUp", callbacks.log, ["primary", "primaryUp"]);
  equal("missing pointerId WORK released", input.isPrimaryHeld(), false);

  const joyRect = game.element("joystick").getBoundingClientRect();
  game.down("joystick", undefined, joyRect.left + joyRect.width / 2, joyRect.top + joyRect.height / 2 - 40);
  const move = input.consumeMove();
  check("missing pointerId joystick emits movement", Math.abs(move.x) + Math.abs(move.z) > 0.1);
  game.up(undefined);
  equal("missing pointerId joystick recenters", input.consumeMove(), { x: 0, z: 0 });

  game.down("game-canvas", undefined, 600, 300);
  game.move(undefined, 660, 300);
  const look = input.consumeLook();
  check("missing pointerId canvas look rotates yaw", look.yaw < -0.001);
  game.up(undefined);
  equal("missing pointerId look ends", input.getDiag().look.active, false);
}

function testActionButtons() {
  group("actions");
  const game = loadGame();
  const callbacks = scriptedCallbacks();
  game.init(callbacks);
  game.enter();
  const input = game.input;
  const workRect = game.element("btn-work").getBoundingClientRect();
  const workX = workRect.left + workRect.width / 2;
  const workY = workRect.top + workRect.height / 2;
  const useRect = game.element("btn-use").getBoundingClientRect();
  const useX = useRect.left + useRect.width / 2;
  const useY = useRect.top + useRect.height / 2;

  game.clockTo(4321);
  game.down("btn-work", 2, workX, workY);
  equal("WORK down fires onPrimary", callbacks.log, ["primary"]);
  equal("WORK held flag", input.isPrimaryHeld(), true);
  check("WORK pointer is captured", game.element("btn-work").hasPointerCapture(2));
  check("WORK down shows the pressed state", game.element("btn-work").classList.contains("is-down"));
  equal("WORK down counts as an action click", input.getActionClickCount(), 1);
  equal("WORK down records the action timestamp", input.getLastActionAt(), 4321);
  equal("diag primary held", input.getDiag().primary.held, true);
  game.up(2);
  equal("WORK up fires onPrimaryUp", callbacks.log, ["primary", "primaryUp"]);
  equal("WORK up clears the hold", input.isPrimaryHeld(), false);
  check("WORK up clears the pressed state", !game.element("btn-work").classList.contains("is-down"));
  check("WORK pointer capture released", !game.element("btn-work").hasPointerCapture(2));

  game.clockTo(5555);
  game.down("btn-use", 3, useX, useY);
  equal("USE down fires onSecondaryDown", callbacks.log[2], "secondaryDown");
  equal("USE held flag", input.isSecondaryHeld(), true);
  check("USE pointer is captured", game.element("btn-use").hasPointerCapture(3));
  check("USE down shows the pressed state", game.element("btn-use").classList.contains("is-down"));
  equal("USE down counts as an action click", input.getActionClickCount(), 2);
  equal("last action timestamp updates", input.getLastActionAt(), 5555);
  game.up(3);
  equal("USE up fires onSecondaryUp", callbacks.log[3], "secondaryUp");
  equal("USE up clears the hold", input.isSecondaryHeld(), false);
  check("USE up clears the pressed state", !game.element("btn-use").classList.contains("is-down"));

  // cancelling WORK must cancel, not release, the primary hold
  game.down("btn-work", 4, workX, workY);
  game.cancel(4);
  equal("WORK cancel fires onPrimaryCancel", callbacks.log[5], "primaryCancel");
  equal("WORK cancel clears the hold", input.isPrimaryHeld(), false);
  equal("WORK cancel counter", input.getDiag().counters.primaryCancelCount, 1);

  // cancelling USE must release through the interrupted channel
  game.down("btn-use", 5, useX, useY);
  game.cancel(5);
  equal("USE cancel still fires onSecondaryUp", callbacks.log[7], "secondaryUp");
  equal("USE cancel marks the release interrupted", input.wasSecondaryInterrupted(), true);
  equal("interrupted flag is consumed by interaction", input.consumeSecondaryInterrupt(), true);
  equal("consumeSecondaryInterrupt clears the flag", input.consumeSecondaryInterrupt(), false);
  equal("USE cancel clears the hold", input.isSecondaryHeld(), false);

  // one finger per action button
  const countBefore = input.getActionClickCount();
  game.down("btn-work", 6, workX, workY);
  game.down("btn-work", 7, workX, workY);
  equal("second finger on WORK is ignored", input.getActionClickCount(), countBefore + 1);
  const uptoBefore = input.getDiag().counters.primaryUpCount;
  game.up(7);
  equal("ignored second WORK finger does not release", input.getDiag().counters.primaryUpCount, uptoBefore);
  game.up(6);
  equal("held WORK finger releases", input.getDiag().counters.primaryUpCount, uptoBefore + 1);

  // pointerType must be exactly "touch"
  callbacks.log.length = 0;
  game.down("btn-work", 8, workX, workY, { pointerType: "mouse" });
  game.down("btn-use", 9, useX, useY, { pointerType: "pen" });
  equal("non-touch pointers never drive the action buttons", callbacks.log, []);

  // inert before enterGame
  const idle = loadGame();
  const idleCallbacks = scriptedCallbacks();
  idle.init(idleCallbacks);
  idle.down("btn-work", 10, 10, 10);
  idle.down("btn-use", 11, 10, 10);
  idle.down("btn-pause", 12, 10, 10);
  equal("action buttons are inert before enterGame", idleCallbacks.log, []);
}

// ---------------------------------------------------------------------------
// Test: PAUSE + interruptHolds tray restore
// ---------------------------------------------------------------------------

function testPauseAndInterrupt() {
  group("pause");
  const game = loadGame();
  const callbacks = scriptedCallbacks();
  game.init(callbacks);
  game.enter();
  const input = game.input;

  const pauseDown = game.down("btn-pause", 30, 950, 40);
  equal("PAUSE down requests a pause", callbacks.log, ["pause"]);
  equal("PAUSE press prevents the browser default", pauseDown.defaultPrevented, true);
  equal("PAUSE is not a game action click", input.getActionClickCount(), 0);
  equal("PAUSE counter", input.getDiag().counters.pauseCount, 1);
  callbacks.log.length = 0;
  game.down("btn-pause", 31, 950, 40, { pointerType: "mouse" });
  equal("non-touch press never requests a pause", callbacks.log, []);

  // Hold WORK, hold USE, push the joystick and drag the look zone, then pause.
  game.down("btn-work", 32, 800, 478);
  game.down("btn-use", 33, 900, 478);
  game.down("joystick", 34, 76 + 40, 516);
  game.down("game-canvas", 35, 600, 300);
  game.move(35, 700, 300);
  callbacks.log.length = 0;
  check("WORK held before interrupt", input.isPrimaryHeld());
  check("USE held before interrupt", input.isSecondaryHeld());
  check("joystick active before interrupt", input.getDiag().joystick.active);
  check("look active before interrupt", input.getDiag().look.active);

  input.interruptHolds();
  equal("interrupt restores the tray then cancels WORK", callbacks.log, ["secondaryUp", "primaryCancel"]);
  equal("interrupt marks the USE release as interrupted", input.wasSecondaryInterrupted(), true);
  equal("interaction can consume the interrupt once", input.consumeSecondaryInterrupt(), true);
  equal("interrupt flag is cleared after consumption", input.wasSecondaryInterrupted(), false);
  equal("interrupt clears the USE hold", input.isSecondaryHeld(), false);
  equal("interrupt clears the WORK hold", input.isPrimaryHeld(), false);
  equal("interrupt recenters the joystick", input.consumeMove(), { x: 0, z: 0 });
  equal("interrupt clears accumulated look", input.consumeLook(), { yaw: 0, pitch: 0 });
  equal("interrupt clears joystick pointer state", input.getDiag().joystick.active, false);
  equal("interrupt clears look pointer state", input.getDiag().look.active, false);
  equal("interrupt clears carried pointer state", input.getDiag().pointers.count, 0);
  check("interrupt clears the WORK pressed state", !game.element("btn-work").classList.contains("is-down"));
  check("interrupt clears the USE pressed state", !game.element("btn-use").classList.contains("is-down"));
  equal("interrupt counter", input.getDiag().counters.interruptCount, 1);
  equal("interrupt does not leave the game", input.isPlaying(), true);

  // Late pointer-up events from the interrupted holds must not fire callbacks.
  callbacks.log.length = 0;
  game.up(32);
  game.up(33);
  game.up(34);
  game.up(35);
  equal("late pointer-up after interrupt is silent", callbacks.log, []);

  // A fresh USE press clears the stale interrupted marker.
  game.down("btn-use", 36, 900, 478);
  equal("fresh USE press clears the interrupted marker", input.wasSecondaryInterrupted(), false);
  game.up(36);

  // Pausing with nothing held still cancels any interaction-side hold.
  callbacks.log.length = 0;
  input.interruptHolds();
  equal("interrupt with no holds still cancels the primary hold", callbacks.log, ["primaryCancel"]);
  equal("second interrupt counted", input.getDiag().counters.interruptCount, 2);
}

// ---------------------------------------------------------------------------
// Test: fullscreen controls
// ---------------------------------------------------------------------------

async function testFullscreen() {
  group("fullscreen");
  const game = loadGame({ copy: { touch: { fullscreen: "GO FULL", exitFullscreen: "LEAVE FULL" } } });
  const root = game.element("game-root");
  const requested = [];
  root.requestFullscreen = function requestFullscreenStub() {
    requested.push(this);
    return Promise.resolve();
  };
  const callbacks = scriptedCallbacks();
  game.init(callbacks);
  equal("title fullscreen label from COPY", game.element("btn-fullscreen-title").textContent, "GO FULL");
  equal("pause fullscreen label from COPY", game.element("btn-fullscreen-pause").textContent, "GO FULL");

  const titleClick = game.click("btn-fullscreen-title");
  equal("title button requests fullscreen", requested.length, 1);
  check("fullscreen request targets #game-root", requested[0] === root);
  equal("title fullscreen click is not stopped", titleClick.propagationStopped, false);
  check("fullscreen never requests a pause", callbacks.log.indexOf("pause") < 0);

  // entering fullscreen fires fullscreenchange
  game.document.fullscreenElement = root;
  game.fireDocument("fullscreenchange");
  equal("labels switch to EXIT after entering", game.element("btn-fullscreen-title").textContent, "LEAVE FULL");

  // pause-page button: exits fullscreen and must not bubble into resume
  game.state.resumeCalls = 0;
  const pauseClick = game.click("btn-fullscreen-pause");
  equal("pause-page button exits fullscreen", game.document._exitCalls, 1);
  equal("pause-page button stops propagation", pauseClick.propagationStopped, true);
  equal("pause-page fullscreen click does not resume", game.state.resumeCalls, 0);
  game.document.fullscreenElement = null;
  game.fireDocument("fullscreenchange");
  equal("labels switch back to enter label", game.element("btn-fullscreen-pause").textContent, "GO FULL");

  // the overlay itself still resumes when clicked outside the button
  game.click("pause-screen");
  equal("pause overlay click still resumes", game.state.resumeCalls, 1);

  // fallback labels without COPY.touch
  const fallback = loadGame();
  fallback.init();
  equal("fallback enter label", fallback.element("btn-fullscreen-title").textContent, "FULLSCREEN");
  fallback.document.fullscreenElement = fallback.element("game-root");
  fallback.fireDocument("fullscreenchange");
  equal("fallback exit label", fallback.element("btn-fullscreen-title").textContent, "EXIT FULLSCREEN");

  // synchronous failure stays silent
  const failing = loadGame();
  failing.element("game-root").requestFullscreen = function throwingRequest() {
    throw new Error("fullscreen blocked");
  };
  failing.init();
  let syncThrew = false;
  try {
    failing.click("btn-fullscreen-title");
  } catch (error) {
    syncThrew = true;
  }
  equal("synchronous fullscreen failure is silent", syncThrew, false);
  check(
    "synchronous fullscreen failure is counted",
    failing.input.getDiag().counters.fullscreenFailureCount >= 1,
    failing.input.getDiag().counters.fullscreenFailureCount
  );
  equal("labels stay put after a failed request", failing.element("btn-fullscreen-title").textContent, "FULLSCREEN");

  // asynchronous rejection stays silent and is counted
  const rejecting = loadGame();
  rejecting.element("game-root").requestFullscreen = function rejectingRequest() {
    return Promise.reject(new Error("fullscreen denied"));
  };
  rejecting.init();
  rejecting.click("btn-fullscreen-title");
  await flushPromises();
  check(
    "rejected fullscreen request is counted",
    rejecting.input.getDiag().counters.fullscreenFailureCount >= 1,
    rejecting.input.getDiag().counters.fullscreenFailureCount
  );

  // webkit-prefixed API and webkitfullscreenchange labels (no standard exit API)
  const webkit = loadGame();
  const webkitRoot = webkit.element("game-root");
  let webkitEntered = 0;
  let webkitExited = 0;
  webkitRoot.webkitRequestFullscreen = function webkitRequest() {
    webkitEntered += 1;
  };
  delete webkit.document.exitFullscreen;
  webkit.document.webkitExitFullscreen = function webkitExit() {
    webkitExited += 1;
  };
  webkit.init();
  webkit.click("btn-fullscreen-title");
  equal("webkit prefixed request is used", webkitEntered, 1);
  webkit.document.webkitFullscreenElement = webkitRoot;
  webkit.fireDocument("webkitfullscreenchange");
  equal("webkit fullscreenchange updates the label", webkit.element("btn-fullscreen-pause").textContent, "EXIT FULLSCREEN");
  webkit.click("btn-fullscreen-pause");
  equal("webkit prefixed exit is used", webkitExited, 1);
  await flushPromises();
}

// ---------------------------------------------------------------------------
// Test: enterGame / leaveGame resets and update() ring mirroring
// ---------------------------------------------------------------------------

function testLifecycleAndRing() {
  group("lifecycle");
  const game = loadGame();
  let holdValue = 0;
  game.GW.hud = {
    getHoldProgress() {
      game.state.hudReads += 1;
      return holdValue;
    },
  };
  const callbacks = scriptedCallbacks();
  game.init(callbacks);
  const input = game.input;
  const work = game.element("btn-work");

  check("not playing after init", !input.isPlaying());
  input.update(0.016);
  equal("update does not read the ring before enterGame", game.state.hudReads, 0);
  equal("work ring var is untouched before enterGame", game.workHoldVar(), "");

  // inert during the title screen
  game.down("btn-work", 40, 800, 478);
  equal("WORK is inert on the title screen", callbacks.log, []);

  game.enter();
  check("playing after enterGame", input.isPlaying());
  check("canControl after enterGame", input.canControl());
  equal("enterGame clears the work ring", game.workHoldVar(), "0.000");
  equal(
    "enterGame hides the work ring",
    game.element("btn-work").style.getPropertyValue("--work-ring-opacity"),
    "0"
  );

  holdValue = 0.42;
  input.update(0.016);
  equal("update mirrors hold progress into --work-hold", game.workHoldVar(), "0.420");
  equal(
    "update shows the work ring while holding",
    game.element("btn-work").style.getPropertyValue("--work-ring-opacity"),
    "1"
  );
  equal("hud hold progress read once", game.state.hudReads, 1);
  equal("holdProgressWrites counter", input.getDiag().counters.holdProgressWrites, 1);
  input.update(0.016);
  equal("unchanged hold progress is not rewritten", input.getDiag().counters.holdProgressWrites, 1);
  holdValue = 0;
  input.update(0.016);
  equal("update mirrors a finished hold", game.workHoldVar(), "0.000");
  equal(
    "update hides the work ring after the hold",
    game.element("btn-work").style.getPropertyValue("--work-ring-opacity"),
    "0"
  );
  equal("holdProgressWrites counter after reset", input.getDiag().counters.holdProgressWrites, 2);
  holdValue = 5;
  input.update(0.016);
  equal("hold progress is clamped to 1", game.workHoldVar(), "1.000");
  near("diag holdProgress mirrors the clamp", input.getDiag().holdProgress, 1, 1e-9);

  // enter a full interaction state, then leaveGame must reset everything
  game.down("joystick", 41, 116, 516);
  game.move(41, 76 + 40, 516);
  game.down("game-canvas", 42, 600, 300);
  game.move(42, 700, 300);
  game.down("btn-work", 43, 800, 478);
  game.down("btn-use", 44, 900, 478);
  check("joystick active before leaveGame", input.getDiag().joystick.active);
  check("look active before leaveGame", input.getDiag().look.active);
  callbacks.log.length = 0;
  input.leaveGame();
  check("not playing after leaveGame", !input.isPlaying());
  check("canControl false after leaveGame", !input.canControl());
  equal("leaveGame resets movement", input.consumeMove(), { x: 0, z: 0 });
  equal("leaveGame resets look", input.consumeLook(), { yaw: 0, pitch: 0 });
  equal("leaveGame clears the primary hold", input.isPrimaryHeld(), false);
  equal("leaveGame clears the secondary hold", input.isSecondaryHeld(), false);
  equal("leaveGame clears the interrupted marker", input.consumeSecondaryInterrupt(), false);
  equal("leaveGame resets the work ring", game.workHoldVar(), "0.000");
  equal(
    "leaveGame hides the work ring",
    game.element("btn-work").style.getPropertyValue("--work-ring-opacity"),
    "0"
  );
  equal("leaveGame does not fire input callbacks", callbacks.log, []);
  equal("leaveGame clears pointer state", input.getDiag().pointers.count, 0);
  equal("leaveGame keeps zero lock counters", input.getLockState().requestCount, 0);
  const writesAfterLeave = input.getDiag().counters.holdProgressWrites;
  holdValue = 0.9;
  input.update(0.016);
  equal("update is inert after leaveGame", input.getDiag().counters.holdProgressWrites, writesAfterLeave);

  // re-entering resets any state left over from the previous session
  game.enter();
  check("playing again after re-enter", input.isPlaying());
  equal("re-enter starts with zero movement", input.consumeMove(), { x: 0, z: 0 });
  equal("re-enter starts with zero look", input.consumeLook(), { yaw: 0, pitch: 0 });

  // update without a hud layer must not throw
  const bare = loadGame();
  bare.init();
  bare.enter();
  let bareSafe = true;
  try {
    bare.input.update(0.016);
  } catch (error) {
    bareSafe = false;
  }
  check("update is safe without GW.hud", bareSafe);
  equal("bare update still mirrors a zero ring", bare.workHoldVar(), "0.000");

  // no save access across the whole lifecycle
  equal("touch.js never touches storage", game.state.storageAccesses, 0);
}

// ---------------------------------------------------------------------------
// Test: getDiag counters after real interactions
// ---------------------------------------------------------------------------

function testDiagnostics() {
  group("diag");
  const game = loadGame();
  const callbacks = scriptedCallbacks();
  game.init(callbacks);
  game.enter();
  const input = game.input;

  game.down("joystick", 50, 76, 516);
  game.move(50, 76, 460);
  game.up(50);
  game.down("game-canvas", 51, 600, 300);
  game.move(51, 700, 300);
  game.up(51);
  game.down("btn-work", 52, 800, 478);
  game.up(52);
  game.down("btn-use", 53, 900, 478);
  game.up(53);
  game.down("btn-pause", 54, 950, 40);

  const diag = input.getDiag();
  check("diag pointerDownCount counts every controlled press", diag.counters.pointerDownCount >= 5);
  check("diag pointerUpCount counts releases", diag.counters.pointerUpCount >= 4);
  equal("diag joystick start count", diag.counters.joystickStartCount, 1);
  equal("diag look start count", diag.counters.lookStartCount, 1);
  equal("diag primary down count", diag.counters.primaryDownCount, 1);
  equal("diag secondary down count", diag.counters.secondaryDownCount, 1);
  equal("diag pause count", diag.counters.pauseCount, 1);
  check("diag look move count", diag.counters.lookMoveCount >= 1);
  check("diag joystick move count", diag.counters.joystickMoveCount >= 1);
  equal("diag action click count", diag.actionClickCount, 2);
  check("diag last action timestamp", diag.lastActionAt > 0);
  check("diag recent debug log", diag.recent.length > 0 && diag.recent.length <= 16);
  check("debugLog stays bounded", input.debugLog.length <= 64);
  equal("diag pointer state is clear after releases", diag.pointers.count, 0);
  equal("diag mode", diag.mode, "touch");
  equal("diag playing", diag.playing, true);
}

// ---------------------------------------------------------------------------
// Runner
// ---------------------------------------------------------------------------

async function main() {
  if (!fs.existsSync(SOURCE_PATH)) {
    console.error("MOBILE TEST FAIL 0/1 — missing source file: " + SOURCE_PATH);
    process.exit(1);
  }
  const source = fs.readFileSync(SOURCE_PATH, "utf8");
  if (!/^\(\(\)\s*=>\s*\{/m.test(source)) {
    console.error("MOBILE TEST FAIL 0/1 — source is not an IIFE");
    process.exit(1);
  }
  const tests = [
    testSourceContract,
    testApiSurface,
    testTuningOverrides,
    testListenerHygiene,
    testJoystick,
    testLookZone,
    testMultiTouch,
    testMissingPointerId,
    testActionButtons,
    testPauseAndInterrupt,
    testFullscreen,
    testLifecycleAndRing,
    testDiagnostics,
  ];
  for (const test of tests) {
    try {
      await test();
    } catch (error) {
      check(test.name + " completed without throwing", false, (error && error.stack) || String(error));
    }
  }
  const total = passCount + failures.length;
  if (failures.length > 0) {
    failures.forEach((failure) => {
      console.error("FAIL " + failure.name + (failure.detail ? " — " + failure.detail : ""));
    });
    console.error("MOBILE TEST FAIL " + failures.length + "/" + total + " checks failed");
    process.exit(1);
  }
  console.log("MOBILE TEST PASS " + passCount + "/" + total);
  process.exit(0);
}

main();
