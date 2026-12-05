#!/usr/bin/env python3
"""The Golden Wrapper - browser-free scene probe (v0.7.8).

Runs a Node harness that loads the REAL three.js r158 build from
``.tmp/vendor/three.inline.js`` plus the REAL ``src/world/materials.js``,
``src/world/scene.js``, ``src/world/magic.js`` (when present) and
``src/world/pile.js`` with a Canvas-2D/DOM stub.  No browser, no profile, no
network request.

Two modes:

``--audit``
    Measure the current (pre-fix checkpoint) facts and write them to
    ``.tmp/qa/scene-probe-before.txt``: shell ``repeatedTexture("wood")`` null /
    white faces, hand stays on the wrapped mesh when bare, rattle label not
    synced, table box body+lid only / floating lid, empty box waiting for the
    stack to empty, 8.4 m table / long belt / alley.  Audit never asserts; it
    records facts (and exits non-zero only if the harness cannot load at all).

default
    Assert the post-fix facts frozen in docs/20-v0.7.7-contract.md §5 on top of
    the still-frozen docs/19 v0.7.6 section 7 facts: the v0.7.7 auto line pours
    the box into a REAL fixed wrapped heap and unwraps from the heap top
    (auto_unwrap_heap: the automation box contents are never visible, the heap
    is a wrapped data stack that shrinks/deletes, magic's stage-2 carrier starts
    at event.from and ends at the output) and the revealed golden is presented
    in FRONT OF THE CAMERA (golden_model: presentation.mode "front", camera
    space ~ (0,-0.02,-0.55), <=0.8 m, facing the camera, goldenViewMs=1500, no
    table safe spot; core claim hides/clears it and emits one goldenClaimed).
    Kept green on top: true 2x2x2 crate / crate_visibility / crate_take_animation
    / tray_72 / detector_hand / golden_bright and all older frozen scene facts
    (woodCrate shell map, wrapped/bare hand meshes, bare stack material, rattle
    label sync, chocolate-box hinge/liner/60 contents/no table penetration,
    empty-box fade + occluder, table 7.4 / no belt / no alley / hatch mask).
    v0.7.8 (docs/22 §4/§5) adds the room_modeling (all-plank walls + ONE
    exposed timber frame) and table_base (ONE steel H-frame InstancedMesh)
    groups on top of the frozen 837 checks.
    Writes ``.tmp/qa/scene-probe-after.txt`` and exits non-zero on any failed
    check.

Usage:
    python tools/scene_probe.py --audit
    python tools/scene_probe.py
    python tools/scene_probe.py --node "C:/Program Files/nodejs/node.exe" --verbose

Only Python's standard library is used.  Nothing outside ``.tmp/qa/`` is
written; no source file is modified.
"""

from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
QA_DIR = ROOT / ".tmp" / "qa"
RUN_JS_PATH = QA_DIR / "scene-probe-run.js"
BEFORE_SRC_DIR = QA_DIR / "before-src"
AUDIT_OUT = QA_DIR / "scene-probe-before.txt"
ASSERT_OUT = QA_DIR / "scene-probe-after.txt"

THREE_JS = ROOT / ".tmp" / "vendor" / "three.inline.js"
REQUIRED_FILES = (
    "src/tuning.json",
    "src/copy.json",
    "src/core/state.js",
    "src/world/materials.js",
    "src/world/scene.js",
    "src/world/pile.js",
)
# Frozen pre-fix checkpoint sources re-read from git for --audit.  The v0.7.4
# contract freezes its "before" evidence against tag v0.7.3-checkpoint, so the
# audit is reproducible even after the fixes land in the working tree.
SNAPSHOT_FILES = (
    "src/tuning.json",
    "src/copy.json",
    "src/core/state.js",
    "src/core/economy.js",
    "src/core/challenges.js",
    "src/core/save.js",
    "src/core/select.js",
    "src/world/materials.js",
    "src/world/scene.js",
    "src/world/pile.js",
)


def prepare_git_snapshot(rev: str = "HEAD") -> Path | None:
    """Extract the pre-fix checkpoint sources from git into .tmp/qa/before-src/."""
    if not (ROOT / ".git").is_dir():
        return None
    if BEFORE_SRC_DIR.exists():
        try:
            shutil.rmtree(BEFORE_SRC_DIR)
        except OSError:
            return None
    for relative in SNAPSHOT_FILES:
        try:
            completed = subprocess.run(
                ["git", "-C", str(ROOT), "show", f"{rev}:{relative}"],
                capture_output=True, timeout=60)
        except (OSError, subprocess.SubprocessError):
            return None
        if completed.returncode != 0:
            return None
        target = BEFORE_SRC_DIR / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(completed.stdout)
    try:
        head = subprocess.run(["git", "-C", str(ROOT), "rev-parse", rev],
                              capture_output=True, text=True, timeout=30)
        head_text = head.stdout.strip() if head.returncode == 0 else ""
    except (OSError, subprocess.SubprocessError):
        head_text = ""
    meta = QA_DIR / "before-src-meta.json"
    meta.write_text(
        '{\n  "rev": ' + repr(rev).replace("'", '"') + ',\n'
        '  "commit": "' + head_text + '",\n'
        '  "generated_at": "' + time.strftime("%Y-%m-%dT%H:%M:%S%z") + '",\n'
        '  "files": ' + str(list(SNAPSHOT_FILES)).replace("'", '"') + "\n}\n",
        encoding="utf-8")
    return BEFORE_SRC_DIR

RUN_JS = r"""
#!/usr/bin/env node
/* QA-only browser-free scene probe for The Golden Wrapper v0.7.8.
 * GENERATED by tools/scene_probe.py - edit the Python template, never this file.
 *
 * argv: <root> <audit|assert> <out-path>
 * Loads the real three.js r158 + real src/world/materials.js + scene.js +
 * magic.js (optional) + pile.js with a Canvas 2D / DOM stub.  No browser, no
 * profile, no network.
 */
"use strict";

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = process.argv[2] || process.cwd();
const MODE = process.argv[3] === "audit" ? "audit" : "assert";
const OUT_PATH = process.argv[4] || "";
const SNAPSHOT_ROOT = process.argv[5] || "";
const STARTED_AT = new Date().toISOString();
/* --audit can load the frozen pre-fix sources extracted from git HEAD into
 * .tmp/qa/before-src/; assertions always run against the working tree. */
const SRC_ROOT = SNAPSHOT_ROOT && fs.existsSync(path.join(SNAPSHOT_ROOT, "src"))
  ? SNAPSHOT_ROOT
  : ROOT;

/* ------------------------------------------------------------------ *
 * report primitives (groups + checks, same shape as interaction_test.py)
 * ------------------------------------------------------------------ */
const checks = [];
const groupResults = [];
const facts = Object.create(null);

function safe(fn, fallback) {
  try {
    const value = fn();
    return value === undefined ? fallback : value;
  } catch (error) {
    return fallback;
  }
}

function ok(cond, label, detail) {
  checks.push({ label, ok: !!cond, detail: detail === undefined ? null : detail });
  return !!cond;
}

function approx(actual, expected, eps, label) {
  const a = Number(actual);
  const good = Number.isFinite(a) && Math.abs(a - Number(expected)) <= (eps === undefined ? 1e-6 : eps);
  return ok(good, label, { actual, expected, eps: eps === undefined ? 1e-6 : eps });
}

function approxRange(actual, min, max, label) {
  const a = Number(actual);
  const good = Number.isFinite(a) && a >= min && a <= max;
  return ok(good, label, { actual, min, max });
}

function eq(actual, expected, label) {
  return ok(actual === expected, label, { actual, expected });
}

function group(name, fn) {
  const before = checks.length;
  let error = null;
  try {
    fn();
  } catch (err) {
    error = (err && err.stack) || String(err);
  }
  const list = checks.slice(before);
  const passed = list.filter((entry) => entry.ok).length;
  const total = Math.max(1, list.length);
  groupResults.push({ name, passed, total, error });
  const status = !error && passed === list.length ? "PASS" : "FAIL";
  console.log("GROUP " + name + " " + status + " " + passed + "/" + total);
  if (status === "FAIL") {
    if (error) console.log("  HARNESS-ERROR :: " + String(error).split("\n").slice(0, 6).join(" | "));
    for (const entry of list) {
      if (!entry.ok) {
        console.log("  FAIL " + entry.label + (entry.detail === null ? "" : " :: " + JSON.stringify(entry.detail)));
      }
    }
  }
}

const auditLines = [];
function section(title) {
  auditLines.push("");
  auditLines.push("--- " + title + " ---");
}
/* Three.js objects stringify through toJSON() (Textures warn on the console and
 * Object3D JSON is huge); every report value is reduced to plain JSON data. */
function plainValue(value, depth) {
  const level = typeof depth === "number" ? depth : 0;
  if (value === null || value === undefined) return null;
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "string") return value.length > 300 ? value.slice(0, 300) + "..." : value;
  if (typeof value === "function") return "[function " + (value.name || "anonymous") + "]";
  if (level > 6) return "[depth]";
  if (Array.isArray(value)) {
    const out = [];
    const count = Math.min(value.length, 60);
    for (let i = 0; i < count; i += 1) out.push(plainValue(value[i], level + 1));
    if (value.length > count) out.push("[+" + (value.length - count) + " more]");
    return out;
  }
  if (typeof value === "object") {
    if (value.isTexture) return "[Texture " + (value.image ? (value.image.width + "x" + value.image.height) : "no-image") + "]";
    if (value.isMaterial) return "[Material " + (value.type || "") + "]";
    if (value.isBufferGeometry) return "[BufferGeometry " + (value.type || "") + "]";
    if (value.isObject3D) return "[Object3D " + (value.type || "") + " " + (value.name || "") + "]";
    const out = {};
    let keys = [];
    try { keys = Object.keys(value); } catch (error) { return "[object]"; }
    const count = Math.min(keys.length, 48);
    for (let i = 0; i < count; i += 1) out[keys[i]] = plainValue(value[keys[i]], level + 1);
    if (keys.length > count) out["__more"] = "+" + (keys.length - count);
    return out;
  }
  return String(value);
}
function jsonText(value) {
  try {
    return JSON.stringify(plainValue(value));
  } catch (error) {
    return JSON.stringify(String(value));
  }
}
function fact(name, value) {
  facts[name] = value;
  auditLines.push("FACT " + name + " = " + jsonText(value));
}
function note(line) {
  auditLines.push("NOTE " + line);
}

/* ------------------------------------------------------------------ *
 * Canvas 2D / DOM stub (materials.js paints its textures at runtime)
 * ------------------------------------------------------------------ */
function makeGradient() {
  return { addColorStop() {} };
}

function makeContext2D(canvas) {
  const explicit = {
    canvas,
    save() {}, restore() {}, beginPath() {}, closePath() {},
    moveTo() {}, lineTo() {}, bezierCurveTo() {}, quadraticCurveTo() {},
    arc() {}, arcTo() {}, ellipse() {}, rect() {}, roundRect() {},
    fill() {}, stroke() {}, clip() {},
    fillRect() {}, strokeRect() {}, clearRect() {},
    fillText() {}, strokeText() {},
    measureText(text) {
      const value = String(text === undefined ? "" : text);
      return { width: value.length * 6, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 };
    },
    createLinearGradient() { return makeGradient(); },
    createRadialGradient() { return makeGradient(); },
    createConicGradient() { return makeGradient(); },
    createPattern() { return {}; },
    drawImage() {},
    getImageData(x, y, w, h) {
      const pixels = Math.max(1, Math.floor(Number(w) || 1) * Math.floor(Number(h) || 1));
      return { data: new Uint8ClampedArray(pixels * 4), width: Math.floor(Number(w) || 1), height: Math.floor(Number(h) || 1) };
    },
    putImageData() {},
    createImageData(w, h) {
      const pixels = Math.max(1, Math.floor(Number(w) || 1) * Math.floor(Number(h) || 1));
      return { data: new Uint8ClampedArray(pixels * 4), width: Math.floor(Number(w) || 1), height: Math.floor(Number(h) || 1) };
    },
    translate() {}, rotate() {}, scale() {}, transform() {}, setTransform() {}, resetTransform() {},
    setLineDash() {}, getLineDash() { return []; },
    isPointInPath() { return false; },
  };
  /* Any painter method we did not enumerate is a tolerant no-op. */
  return new Proxy(explicit, {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (typeof prop === "string") {
        const noop = () => undefined;
        target[prop] = noop;
        return noop;
      }
      return undefined;
    },
    set(target, prop, value) {
      target[prop] = value;
      return true;
    },
  });
}

function makeCanvas() {
  const canvas = {
    width: 1,
    height: 1,
    style: {},
    clientWidth: 1,
    clientHeight: 1,
    addEventListener() {},
    removeEventListener() {},
    toDataURL() { return "data:,"; },
  };
  let context = null;
  canvas.getContext = function getContext(kind) {
    if (!context) context = makeContext2D(canvas);
    return context;
  };
  return canvas;
}

function makeElement(tag) {
  const element = {
    tagName: String(tag || "div").toUpperCase(),
    id: "",
    textContent: "",
    innerHTML: "",
    hidden: false,
    style: {},
    classList: { add() {}, remove() {}, contains() { return false; }, toggle() {} },
    addEventListener() {},
    removeEventListener() {},
    setAttribute() {},
    removeAttribute() {},
    getAttribute() { return null; },
    appendChild() {},
    removeChild() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
    getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; },
  };
  return element;
}

const domDocument = {
  getElementById() { return makeElement("div"); },
  createElement(tag) {
    if (String(tag || "").toLowerCase() === "canvas") return makeCanvas();
    return makeElement(tag);
  },
  createElementNS(_ns, tag) {
    if (String(tag || "").toLowerCase() === "canvas") return makeCanvas();
    return makeElement(tag);
  },
  querySelector() { return null; },
  querySelectorAll() { return []; },
  addEventListener() {},
  removeEventListener() {},
  body: makeElement("body"),
  documentElement: makeElement("html"),
  head: makeElement("head"),
};
const domWindow = {
  innerWidth: 1280,
  innerHeight: 720,
  devicePixelRatio: 1,
  addEventListener() {},
  removeEventListener() {},
  requestAnimationFrame() { return 0; },
  cancelAnimationFrame() {},
  setTimeout() { return 0; },
  clearTimeout() {},
  matchMedia() {
    return { matches: false, media: "", addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} };
  },
  getComputedStyle() { return { getPropertyValue() { return ""; } }; },
};

/* ------------------------------------------------------------------ *
 * sandbox + module loading
 * ------------------------------------------------------------------ */
const loadLog = [];
const loadErrors = [];

let THREE = null;
try {
  THREE = require(path.join(ROOT, ".tmp", "vendor", "three.inline.js"));
} catch (error) {
  loadErrors.push("three.inline.js: " + ((error && error.message) || String(error)));
}

const sandbox = {
  console,
  performance: { now: () => Date.now() },
  document: domDocument,
  navigator: { userAgent: "node-scene-probe", platform: "node" },
  location: { search: "", href: "file:///" },
  localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
  setTimeout() { return 0; },
  clearTimeout() {},
  setInterval() { return 0; },
  clearInterval() {},
  requestAnimationFrame() { return 0; },
  cancelAnimationFrame() {},
  matchMedia: domWindow.matchMedia,
  innerWidth: 1280,
  innerHeight: 720,
  devicePixelRatio: 1,
  addEventListener() {},
  removeEventListener() {},
  alert() {},
};
sandbox.globalThis = sandbox;
sandbox.window = sandbox;
sandbox.self = sandbox;

function readJson(relative, fallback) {
  try {
    const text = fs.readFileSync(path.join(SRC_ROOT, relative), "utf8");
    return JSON.parse(text);
  } catch (error) {
    return fallback;
  }
}
function readSource(relative) {
  try {
    return fs.readFileSync(path.join(SRC_ROOT, relative), "utf8");
  } catch (error) {
    return "";
  }
}
function readBytes(relative) {
  try {
    return fs.readFileSync(path.join(ROOT, relative));
  } catch (error) {
    return null;
  }
}

const TUNING = readJson("src/tuning.json", {});
const COPY = readJson("src/copy.json", {});
sandbox.GW = { TUNING, COPY, core: {}, world: {} };
if (THREE) sandbox.THREE = THREE;
vm.createContext(sandbox);

/* Build order mirrors tools/build_game.py; every optional file is skipped when
 * it does not exist yet (pre-integration checkpoints, parallel landing). */
const LOAD_ORDER = [
  "src/core/state.js",
  "src/core/golden.js",
  "src/core/automation.js",
  "src/core/economy.js",
  "src/core/challenges.js",
  "src/core/save.js",
  "src/core/select.js",
  "src/world/materials.js",
  "src/world/scene.js",
  "src/world/magic.js",
  "src/world/pile.js",
  "src/world/drag.js",
  "src/world/fx.js",
];
for (const relative of LOAD_ORDER) {
  const fullPath = path.join(SRC_ROOT, relative);
  const exists = fs.existsSync(fullPath);
  if (!exists) {
    loadLog.push({ file: relative, status: "missing" });
    continue;
  }
  try {
    const source = fs.readFileSync(fullPath, "utf8");
    vm.runInContext(source, sandbox, { filename: relative });
    loadLog.push({ file: relative, status: "ok" });
  } catch (error) {
    const message = (error && error.message) || String(error);
    loadErrors.push(relative + ": " + message);
    loadLog.push({ file: relative, status: "error: " + message });
  }
}

const GW = sandbox.GW || {};
GW.core = GW.core || {};
GW.world = GW.world || {};
const core = GW.core;
const world = GW.world;
const MAT = world.materials || null;
const rig = world.rig || null;
const magic = world.magic || null;
const drag = world.drag || null;
const fx = world.fx || null;
const materialsPainters = safe(() => (MAT && MAT.painters ? Object.keys(MAT.painters) : []), []);
const magicSource = readSource("src/world/magic.js");
const pileSource = readSource("src/world/pile.js");
const sceneSource = readSource("src/world/scene.js");
const fxSource = readSource("src/world/fx.js");
const materialsSource = readSource("src/world/materials.js");

/* ------------------------------------------------------------------ *
 * scene / rig initialisation
 * ------------------------------------------------------------------ */
const stubRenderer = {
  domElement: makeCanvas(),
  info: { render: { calls: 0, triangles: 0 }, memory: { geometries: 0, textures: 0 } },
  shadowMap: { enabled: false },
  outputColorSpace: "srgb",
  toneMapping: 0,
  capabilities: { getMaxAnisotropy() { return 4; }, isWebGL2: true },
  setPixelRatio() {},
  setSize() {},
  setClearColor() {},
  setAnimationLoop() {},
  render() {},
  dispose() {},
  compile() {},
};

let sceneInitError = null;
let sceneReady = false;
let rigReady = false;

if (THREE && typeof world.init === "function") {
  try {
    world.init(stubRenderer, null);
    sceneReady = true;
  } catch (error) {
    sceneInitError = (error && error.message) || String(error);
  }
}

if (sceneReady && magic && typeof magic.init === "function" && !safe(() => magic.isInitialized && magic.isInitialized(), false)) {
  try {
    magic.init(world.scene);
  } catch (error) {
    sceneInitError = "magic.init: " + (((error && error.message) || String(error)));
  }
}

let state = null;
function newState(overrides) {
  const next = safe(() => core.createState({ mode: "new" }), null);
  if (!next) return null;
  next.data.started = true;
  if (overrides) {
    for (const key of Object.keys(overrides)) next.data[key] = overrides[key];
  }
  return next;
}
function seedState(overrides) {
  state = newState(overrides);
  if (state && rig) {
    safe(() => rig.reset(state));
    step(1);
  }
  return state;
}
function step(frames, dt) {
  const count = Math.max(1, Math.floor(frames || 1));
  const delta = typeof dt === "number" && dt > 0 ? dt : 1 / 60;
  for (let i = 0; i < count; i += 1) {
    if (rig && state && typeof rig.update === "function") safe(() => rig.update(delta, state, []));
    if (drag && typeof drag.isDragging === "function" && safe(() => drag.isDragging(), false)
      && typeof drag.update === "function") safe(() => drag.update(delta));
    if (magic && state && typeof magic.update === "function") safe(() => magic.update(delta, state, []));
  }
}
function stepFor(seconds, dt) {
  const delta = typeof dt === "number" && dt > 0 ? dt : 1 / 60;
  const count = Math.max(1, Math.round((Number(seconds) || 0) / delta));
  step(count, delta);
}
function resetSceneGraph() {
  if (sceneReady && world.scene) safe(() => world.scene.updateMatrixWorld(true));
}
function viewReset(overrides) {
  seedState(overrides);
  return state;
}

try {
  state = newState({});
  if (state && rig) {
    if (typeof rig.init === "function" && !safe(() => rig.isBuilt(), false)) safe(() => rig.init(world.scene));
    safe(() => rig.reset(state));
    rigReady = !!safe(() => rig.isBuilt(), false);
    step(2);
  }
} catch (error) {
  loadErrors.push("rig init: " + ((error && error.message) || String(error)));
}

/* ------------------------------------------------------------------ *
 * generic introspection helpers
 * ------------------------------------------------------------------ */
function isNum(value) {
  return typeof value === "number" && isFinite(value);
}
function round3(value) {
  return isNum(value) ? Math.round(value * 1000) / 1000 : value;
}
function round2(value) {
  return isNum(value) ? Math.round(value * 100) / 100 : value;
}
function cloneVector(vector) {
  if (!vector) return null;
  return { x: round3(vector.x), y: round3(vector.y), z: round3(vector.z) };
}
function objectName(object) {
  return (object && object.name) || "";
}
function isHidden(object) {
  if (!object) return true;
  return object.visible === false;
}
function descendants(root) {
  const list = [];
  if (!root) return list;
  if (typeof root.traverse === "function") {
    root.traverse((object) => { if (object !== root) list.push(object); });
  } else if (Array.isArray(root.children)) {
    const queue = root.children.slice();
    while (queue.length) {
      const node = queue.shift();
      list.push(node);
      if (Array.isArray(node.children)) queue.push.apply(queue, node.children);
    }
  }
  return list;
}
function childrenOf(root) {
  return root && Array.isArray(root.children) ? root.children.slice() : [];
}
function findMeshes(predicate) {
  const list = [];
  if (!sceneReady || !world.scene) return list;
  world.scene.traverse((object) => {
    if (!object) return;
    try {
      if (predicate(object)) list.push(object);
    } catch (error) {
      /* tolerate a single bad object */
    }
  });
  return list;
}
function findByName(regExp) {
  return findMeshes((object) => regExp.test(objectName(object)));
}
function findByUserData(key, value) {
  return findMeshes((object) => object.userData && object.userData[key] === value);
}
function firstMesh(predicate) {
  const list = findMeshes(predicate);
  return list.length ? list[0] : null;
}
function namedMesh(name) {
  let found = null;
  if (!sceneReady || !world.scene) return null;
  world.scene.traverse((object) => {
    if (!found && objectName(object) === name) found = object;
  });
  return found;
}
function namedMeshes(regExp) {
  return findMeshes((object) => regExp.test(objectName(object)));
}
function subtreeNames(root) {
  const names = [];
  if (!root) return names;
  if (objectName(root)) names.push(objectName(root));
  for (const object of descendants(root)) {
    if (objectName(object)) names.push(objectName(object));
  }
  return names;
}
function vertexColorStats(object) {
  const stats = {
    count: 0, pureWhite: 0, innerDark: 0, cutWarm: 0, outerWarm: 0,
    samples: [], hasAttribute: false,
  };
  const geometry = object && object.geometry;
  const attribute = geometry && geometry.attributes ? geometry.attributes.color : null;
  if (!attribute || !attribute.array) return stats;
  stats.hasAttribute = true;
  const data = attribute.array;
  stats.count = Math.floor(data.length / 3);
  for (let i = 0; i + 2 < data.length; i += 3) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    if (r > 0.999 && g > 0.999 && b > 0.999) stats.pureWhite += 1;
    if (Math.max(r, g, b) <= 0.25) stats.innerDark += 1;
    if (r > 0.9 && r > g && g > b) stats.cutWarm += 1;
    if (r > 0.6 && r < 0.999 && r >= g && g >= b) stats.outerWarm += 1;
    if (stats.samples.length < 12) stats.samples.push([round3(r), round3(g), round3(b)]);
  }
  return stats;
}
function uniqueAxisCounts(positions) {
  const unique = (axis) => {
    const set = new Set();
    for (const entry of positions) set.add(Math.round(entry[axis] * 100) / 100);
    return set.size;
  };
  return { x: unique("x"), y: unique("y"), z: unique("z") };
}
function tableBoxRoot(slot) {
  return namedMesh("tableBox" + slot) || namedMesh("tableBoxRoot" + slot) || null;
}
/* Camera pose in the same YXZ convention drag.js uses; setView is preferred so
 * scene.js keeps its own yaw/pitch in sync with the camera. */
function setCameraPose(x, y, z, yaw, pitch) {
  const camera = world.camera;
  if (!camera) return false;
  camera.position.set(x, y, z);
  if (typeof world.setView === "function") safe(() => world.setView(yaw, pitch));
  if (camera.rotation && typeof camera.rotation.set === "function") camera.rotation.set(pitch, yaw, 0);
  if (typeof camera.updateMatrixWorld === "function") camera.updateMatrixWorld(true);
  return true;
}
function aimCameraAt(point, eye) {
  const camera = world.camera;
  if (!camera || !point) return null;
  const origin = eye || { x: camera.position.x, y: camera.position.y, z: camera.position.z };
  const dx = Number(point.x) - origin.x;
  const dy = Number(point.y) - origin.y;
  const dz = Number(point.z) - origin.z;
  const flat = Math.hypot(dx, dz) || 1e-6;
  const yaw = Math.atan2(-dx, -dz);
  const pitch = Math.atan2(dy, flat);
  setCameraPose(origin.x, origin.y, origin.z, yaw, pitch);
  return { x: origin.x, y: origin.y, z: origin.z, yaw, pitch };
}
function cameraSpaceToWorld(offset) {
  const camera = world.camera;
  if (!camera) return null;
  const view = safe(() => world.getView(), null);
  const yaw = view && isNum(view.yaw) ? view.yaw : (camera.rotation ? camera.rotation.y : 0);
  const pitch = view && isNum(view.pitch) ? view.pitch : (camera.rotation ? camera.rotation.x : 0);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const y1 = offset.y * cp - offset.z * sp;
  const z1 = offset.y * sp + offset.z * cp;
  const x1 = offset.x;
  return {
    x: camera.position.x + (x1 * cy + z1 * sy),
    y: camera.position.y + y1,
    z: camera.position.z + (-x1 * sy + z1 * cy),
  };
}
function vectorDistance(a, b) {
  if (!a || !b) return Infinity;
  return Math.hypot(Number(a.x) - Number(b.x), Number(a.y) - Number(b.y), Number(a.z) - Number(b.z));
}
function windowTargetFact() {
  return safe(() => (typeof world.getWindowTarget === "function" ? world.getWindowTarget() : null), null)
    || safe(() => world.windowTarget || null, null);
}
function windowZoneFact() {
  return safe(() => (typeof world.getWindowZone === "function" ? world.getWindowZone() : null), null)
    || safe(() => (rig && typeof rig.getWindowZone === "function" ? rig.getWindowZone() : null), null)
    || safe(() => (rig && typeof rig.getConveyorZone === "function" ? rig.getConveyorZone() : null), null);
}
function hatchWorldBox() {
  const hatch = safe(() => world.hatch || null, null);
  const opening = safe(() => world.hatchOpening || (hatch && hatch.opening) || null, null);
  if (!hatch || !opening) return null;
  return {
    min: { x: opening.minX, y: opening.minY, z: opening.minZ },
    max: { x: opening.maxX, y: opening.maxY, z: opening.maxZ },
  };
}
function cameraSpaceCarryTarget() {
  /* docs/17 §4 frozen hand-carry pose in camera space. */
  return cameraSpaceToWorld({ x: 0.45, y: -0.42, z: -1.05 });
}
function firstInstancedByName(regExp) {
  return findMeshes((object) => object && object.isInstancedMesh && regExp.test(objectName(object)))[0] || null;
}
function materialInfo(material) {
  if (!material) return null;
  const map = material.map || null;
  const color = material.color && typeof material.color.getHexString === "function"
    ? "#" + material.color.getHexString()
    : null;
  return {
    name: material.name || "",
    type: material.type || "",
    hasMap: !!map,
    mapName: map ? (map.name || "") : null,
    mapImage: map && map.image
      ? { width: Math.round(Number(map.image.width) || 0), height: Math.round(Number(map.image.height) || 0) }
      : null,
    color,
    vertexColors: !!material.vertexColors,
    transparent: !!material.transparent,
    opacity: isNum(material.opacity) ? material.opacity : 1,
    side: isNum(material.side) ? material.side : null,
    emissive: material.emissive && typeof material.emissive.getHexString === "function"
      ? "#" + material.emissive.getHexString()
      : null,
    emissiveIsColor: !!(material.emissive && material.emissive.isColor === true),
    emissiveHex: material.emissive && material.emissive.isColor === true
      ? material.emissive.getHex() : null,
    emissiveIntensity: isNum(material.emissiveIntensity) ? material.emissiveIntensity : null,
    blending: material.blending,
    depthWrite: material.depthWrite !== false,
  };
}
/* docs/19 §5.1: the custom crate geometries are non-indexed quads built by
 * addQuad/addBoxQuads with explicit outward normals.  FrontSide materials only
 * render a triangle whose geometric winding (cross product) agrees with the
 * stored normal, so this stats helper checks BOTH the 6 outward axis normals and
 * that every triangle winds the same way as its stored normal. */
function geometryNormalStats(geometry) {
  const position = geometry && geometry.attributes ? geometry.attributes.position : null;
  const normal = geometry && geometry.attributes ? geometry.attributes.normal : null;
  if (!position || !normal || !position.array || !normal.array) return null;
  const p = position.array;
  const n = normal.array;
  const unique = Object.create(null);
  const stats = {
    triangles: 0, uniqueNormals: 0, normalKeys: [], nan: 0, windingMismatch: 0,
    axes: { x: { neg: false, pos: false }, y: { neg: false, pos: false }, z: { neg: false, pos: false } },
  };
  /* Indexed built-in geometries (e.g. the THREE.BoxGeometry shared by the v0.7.8
   * InstancedMesh timber/steel members) carry their triangles in an index buffer;
   * walk the real triangle list through geometry.index. Custom non-indexed
   * triangle soups keep the historical straight-through loop. */
  const index = geometry.index && geometry.index.array ? geometry.index.array : null;
  const triangleCount = index
    ? Math.floor(index.length / 3)
    : Math.floor(p.length / 9);
  const a = [0, 0, 0];
  const b = [0, 0, 0];
  const c = [0, 0, 0];
  const readVertex = (vertexIndex, out) => {
    out[0] = p[vertexIndex * 3];
    out[1] = p[vertexIndex * 3 + 1];
    out[2] = p[vertexIndex * 3 + 2];
  };
  for (let t = 0; t < triangleCount; t += 1) {
    const ia = index ? index[t * 3] : t * 3;
    const ib = index ? index[t * 3 + 1] : t * 3 + 1;
    const ic = index ? index[t * 3 + 2] : t * 3 + 2;
    readVertex(ia, a);
    readVertex(ib, b);
    readVertex(ic, c);
    stats.triangles += 1;
    const e1x = b[0] - a[0], e1y = b[1] - a[1], e1z = b[2] - a[2];
    const e2x = c[0] - a[0], e2y = c[1] - a[1], e2z = c[2] - a[2];
    let nx = e1y * e2z - e1z * e2y;
    let ny = e1z * e2x - e1x * e2z;
    let nz = e1x * e2y - e1y * e2x;
    const length = Math.hypot(nx, ny, nz) || 1;
    nx /= length; ny /= length; nz /= length;
    const sx = n[ia * 3], sy = n[ia * 3 + 1], sz = n[ia * 3 + 2];
    if (!isNum(sx) || !isNum(sy) || !isNum(sz)) stats.nan += 1;
    if (nx * sx + ny * sy + nz * sz < 0.99) stats.windingMismatch += 1;
    const key = [Math.round(sx * 1000), Math.round(sy * 1000), Math.round(sz * 1000)].join(",");
    unique[key] = true;
    if (Math.abs(sx) > 0.999) stats.axes.x[sx > 0 ? "pos" : "neg"] = true;
    if (Math.abs(sy) > 0.999) stats.axes.y[sy > 0 ? "pos" : "neg"] = true;
    if (Math.abs(sz) > 0.999) stats.axes.z[sz > 0 ? "pos" : "neg"] = true;
  }
  stats.uniqueNormals = Object.keys(unique).length;
  stats.normalKeys = Object.keys(unique).sort();
  return stats;
}




function hasAllSixAxes(stats) {
  return !!stats && stats.axes.x.neg && stats.axes.x.pos
    && stats.axes.y.neg && stats.axes.y.pos
    && stats.axes.z.neg && stats.axes.z.pos;
}
/* Real-three first-hit helper: casts from `eye` at `target` through the given
 * objects and returns the first intersection (name/instanceId/distance). */
function raycastFirst(objects, eye, target) {
  if (!THREE || !world || !world.scene) return null;
  world.scene.updateMatrixWorld(true);
  const raycaster = new THREE.Raycaster();
  const direction = new THREE.Vector3(
    Number(target.x) - Number(eye.x),
    Number(target.y) - Number(eye.y),
    Number(target.z) - Number(eye.z)
  );
  if (direction.lengthSq() === 0) return null;
  direction.normalize();
  raycaster.set(new THREE.Vector3(Number(eye.x), Number(eye.y), Number(eye.z)), direction);
  const hits = raycaster.intersectObjects((objects || []).filter(Boolean), false);
  if (!hits.length) return null;
  const first = hits[0];
  return {
    name: objectName(first.object),
    instanceId: first.instanceId === undefined ? null : first.instanceId,
    distance: round3(first.distance),
    hitCount: hits.length,
  };
}
function raycastFirstIs(objects, eye, target, name, instanceId, label) {
  const hit = raycastFirst(objects, eye, target);
  const matched = !!hit && hit.name === name && hit.instanceId === instanceId;
  return ok(matched, label, { hit, expected: { name, instanceId } });
}
function projectNdcCorner(point) {
  if (!isNum(point.x) || !isNum(point.y) || !isNum(point.z)) return null;
  const vector = new THREE.Vector3(point.x, point.y, point.z);
  vector.project(world.camera);
  return { x: round3(vector.x), y: round3(vector.y), z: round3(vector.z) };
}
function objectNdcBounds(object) {
  if (!object) return null;
  world.scene.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(object);
  if (!box || box.isEmpty()) return null;
  const corners = [];
  for (const x of [box.min.x, box.max.x]) {
    for (const y of [box.min.y, box.max.y]) {
      for (const z of [box.min.z, box.max.z]) corners.push(projectNdcCorner({ x, y, z }));
    }
  }
  const xs = corners.map((corner) => corner.x);
  const ys = corners.map((corner) => corner.y);
  return {
    minX: round3(Math.min.apply(null, xs)), maxX: round3(Math.max.apply(null, xs)),
    minY: round3(Math.min.apply(null, ys)), maxY: round3(Math.max.apply(null, ys)),
    corners,
  };
}
/* Exact projected bounds of the object's actual vertices (an axis-aligned box
 * over-estimates the near corners of a torus/ring, so the frame-fit test must
 * project real vertices). */
function objectNdcVertexBounds(object) {
  if (!object || !THREE || !world || !world.camera) return null;
  world.scene.updateMatrixWorld(true);
  const geometry = object.geometry;
  const position = geometry && geometry.attributes ? geometry.attributes.position : null;
  if (!position || !position.array || !object.matrixWorld) return null;
  const point = new THREE.Vector3();
  const bounds = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity, vertices: 0, behind: 0 };
  for (let i = 0; i + 2 < position.array.length; i += 3) {
    point.set(position.array[i], position.array[i + 1], position.array[i + 2]);
    point.applyMatrix4(object.matrixWorld);
    const ndc = projectNdcCorner({ x: point.x, y: point.y, z: point.z });
    if (!ndc) continue;
    bounds.vertices += 1;
    if (ndc.z < -1 || ndc.z > 1) bounds.behind += 1;
    bounds.minX = Math.min(bounds.minX, ndc.x);
    bounds.maxX = Math.max(bounds.maxX, ndc.x);
    bounds.minY = Math.min(bounds.minY, ndc.y);
    bounds.maxY = Math.max(bounds.maxY, ndc.y);
  }
  if (!bounds.vertices) return null;
  bounds.minX = round3(bounds.minX); bounds.maxX = round3(bounds.maxX);
  bounds.minY = round3(bounds.minY); bounds.maxY = round3(bounds.maxY);
  return bounds;
}
function geometrySize(geometry) {
  if (!geometry) return null;
  const parameters = geometry.parameters || null;
  if (parameters && isNum(parameters.width) && isNum(parameters.height) && isNum(parameters.depth)) {
    return { x: round3(parameters.width), y: round3(parameters.height), z: round3(parameters.depth) };
  }
  try {
    if (typeof geometry.computeBoundingBox === "function") geometry.computeBoundingBox();
  } catch (error) {
    /* ignore */
  }
  const box = geometry.boundingBox;
  if (box && typeof box.isEmpty === "function" && !box.isEmpty()) {
    return {
      x: round3(box.max.x - box.min.x),
      y: round3(box.max.y - box.min.y),
      z: round3(box.max.z - box.min.z),
    };
  }
  return null;
}
function meshInfo(object) {
  if (!object) return null;
  return {
    name: objectName(object) || null,
    type: object.type || null,
    isMesh: !!object.isMesh,
    isInstancedMesh: !!object.isInstancedMesh,
    visible: object.visible !== false,
    count: isNum(object.count) ? object.count : null,
    capacity: object.instanceMatrix && isNum(object.instanceMatrix.count) ? object.instanceMatrix.count : null,
    geometry: geometrySize(object.geometry),
    material: materialInfo(object.material),
    userData: object.userData ? Object.assign({}, object.userData) : null,
    position: cloneVector(object.position),
  };
}
function instanceMatrixInfo(mesh, index) {
  const array = mesh && mesh.instanceMatrix && mesh.instanceMatrix.array;
  if (!array || index < 0 || !isNum(index)) return null;
  const offset = index * 16;
  if (offset + 15 >= array.length) return null;
  /* scale = column vector lengths (instance matrices may carry a Y rotation) */
  const sx = Math.hypot(array[offset + 0], array[offset + 1], array[offset + 2]);
  const sy = Math.hypot(array[offset + 4], array[offset + 5], array[offset + 6]);
  const sz = Math.hypot(array[offset + 8], array[offset + 9], array[offset + 10]);
  const maxScale = Math.max(sx, sy, sz);
  return {
    x: array[offset + 12],
    y: array[offset + 13],
    z: array[offset + 14],
    sx: round3(sx),
    sy: round3(sy),
    sz: round3(sz),
    hidden: array[offset + 13] < -10 || maxScale < 0.01,
  };
}
function instancePositions(mesh, limit) {
  const array = mesh && mesh.instanceMatrix && mesh.instanceMatrix.array;
  if (!array) return [];
  const count = Math.min(limit === undefined ? Infinity : limit, Math.floor(array.length / 16));
  const list = [];
  for (let i = 0; i < count; i += 1) {
    const info = instanceMatrixInfo(mesh, i);
    if (!info || info.hidden) continue;
    list.push(info);
  }
  return list;
}
/* InstancedMesh matrices are local to the mesh; resolve them to world space so
 * flight/clip assertions compare against the table/window in world coordinates. */
function instanceWorldPositions(mesh, limit) {
  const array = mesh && mesh.instanceMatrix && mesh.instanceMatrix.array;
  if (!array || !THREE) return [];
  if (typeof mesh.updateWorldMatrix === "function" && mesh.parent) mesh.updateWorldMatrix(true, false);
  const count = Math.min(limit === undefined ? Infinity : limit, Math.floor(array.length / 16));
  const matrix = mesh.matrixWorld;
  const point = new THREE.Vector3();
  const list = [];
  for (let i = 0; i < count; i += 1) {
    const info = instanceMatrixInfo(mesh, i);
    if (!info || info.hidden) continue;
    if (matrix && typeof point.set === "function" && typeof point.applyMatrix4 === "function") {
      point.set(array[i * 16 + 12], array[i * 16 + 13], array[i * 16 + 14]);
      point.applyMatrix4(matrix);
      list.push({ x: point.x, y: point.y, z: point.z });
    } else {
      list.push({ x: info.x, y: info.y, z: info.z });
    }
  }
  return list;
}
function worldBox(object) {
  if (!object || !THREE) return null;
  try {
    if (sceneReady && world.scene) world.scene.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(object);
    if (box.isEmpty()) return null;
    return {
      min: { x: round3(box.min.x), y: round3(box.min.y), z: round3(box.min.z) },
      max: { x: round3(box.max.x), y: round3(box.max.y), z: round3(box.max.z) },
      size: {
        x: round3(box.max.x - box.min.x),
        y: round3(box.max.y - box.min.y),
        z: round3(box.max.z - box.min.z),
      },
    };
  } catch (error) {
    return null;
  }
}
function boxGap(a, b) {
  if (!a || !b) return null;
  const dx = Math.max(0, Math.max(a.min.x - b.max.x, b.min.x - a.max.x));
  const dy = Math.max(0, Math.max(a.min.y - b.max.y, b.min.y - a.max.y));
  const dz = Math.max(0, Math.max(a.min.z - b.max.z, b.min.z - a.max.z));
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}
function nearestCommonAncestor(a, b) {
  if (!a || !b) return null;
  const chain = [];
  let node = a;
  while (node) {
    chain.push(node);
    node = node.parent || null;
  }
  node = b;
  while (node) {
    if (chain.indexOf(node) >= 0) return node;
    node = node.parent || null;
  }
  return null;
}
function ancestorChain(object) {
  const chain = [];
  let node = object ? object.parent : null;
  let guard = 0;
  while (node && guard < 20) {
    chain.push(node);
    node = node.parent || null;
    guard += 1;
  }
  return chain;
}
function tableTopY() {
  return isNum(world.tableTopY) ? world.tableTopY : 0.95;
}
function tableRect() {
  return world.tableRect || null;
}
function getPileMeshes() {
  return safe(() => (rig && typeof rig.getPileMeshes === "function" ? rig.getPileMeshes() : null), null) || {};
}
function getRigState() {
  return safe(() => (rig && typeof rig.getRigState === "function" ? rig.getRigState() : null), null) || {};
}
function getInteractables() {
  return safe(() => (rig && typeof rig.getInteractables === "function" ? rig.getInteractables() : []), []) || [];
}
function sceneQA() {
  return safe(() => (world && typeof world.getSceneQA === "function" ? world.getSceneQA() : null), null);
}
function bitsHex(count) {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  let mask = 0n;
  for (let i = 0; i < n; i += 1) mask |= 1n << BigInt(i);
  return mask.toString(16).padStart(15, "0");
}
function stackSeed(seed) {
  return Math.floor(Number(seed) || 1);
}
function tableSlots() {
  const tuning = (TUNING.layout && TUNING.layout.table && TUNING.layout.table.boxSlots) || [];
  if (Array.isArray(tuning) && tuning.length === 5) {
    return tuning.map((slot) => ({ x: Number(slot.x), z: Number(slot.z) }));
  }
  return [
    { x: -2.65, z: 0.95 }, { x: -1.6, z: 0.95 }, { x: -0.55, z: 0.95 },
    { x: 0.5, z: 0.95 }, { x: 1.55, z: 0.95 },
  ];
}
function exposedCrateIndex() {
  const list = safe(() => (core.exposedIndices ? core.exposedIndices(state.data) : []), []) || [];
  if (list.length) return Number(list[0]);
  for (let i = 0; i < 50; i += 1) {
    if (state.data.pile && state.data.pile[i] > 0) return i;
  }
  return -1;
}
/* core cell model helpers (docs/19 §4 pile layout): a "covered" crate has a
 * real crate directly above it, so its pried lid must stay CLOSED as support. */
function pileCells() {
  return safe(() => (core.pile && typeof core.pile.cells === "function" ? core.pile.cells() : null), null) || [];
}
function cellCenterOf(cell) {
  return safe(() => (core.pile && typeof core.pile.cellCenter === "function"
    ? core.pile.cellCenter(cell) : null), null);
}
function coveredCrateIndex() {
  const cells = pileCells();
  const lookup = new Map();
  for (const cell of cells) lookup.set(cell.t + "," + cell.r + "," + cell.c, cell);
  for (const cell of cells) {
    const above = lookup.get((cell.t + 1) + "," + cell.r + "," + cell.c);
    if (!above) continue;
    if (state && state.data && state.data.pile && state.data.pile[above.i] > 0) return Number(cell.i);
  }
  return -1;
}
function openOneCrate() {
  const index = exposedCrateIndex();
  if (index < 0) return -1;
  safe(() => rig.openCrate(index));
  step(1);
  return index;
}
/* Persist the open in core state first, then play the rig animation.  This is
 * what interaction.js does in the real flow; without the core write the rig
 * re-reads a closed state on the next update. */
function openCratePersisted(index) {
  let result = safe(() => (typeof core.openCrate === "function" ? core.openCrate(state, index) : null), null);
  if (!result || result.ok === false) {
    for (let i = 0; i < 8; i += 1) {
      const hit = safe(() => (typeof core.pryCrate === "function" ? core.pryCrate(state, index) : null), null);
      if (hit && hit.opened) break;
    }
  }
  return safe(() => rig.openCrate(index), false);
}
/* Real pour flow: the visual starts while data.table[slot] still holds the box,
 * then core.pourBox clears the slot and creates the fixed stack. */
function startPourScene(slot) {
  const started = safe(() => rig.pourBox(slot), false);
  if (state && state.data && Array.isArray(state.data.table)) state.data.table[slot] = null;
  return started;
}
function setBoxHand(wrapped) {
  return seedState({ hand: [{ kind: "chocolate", wrapped: !!wrapped }] });
}
function setStackState(options) {
  const opts = options || {};
  const slot = typeof opts.slot === "number" ? opts.slot : -1;
  const count = typeof opts.count === "number" ? opts.count : 3;
  const slots = tableSlots();
  const x = typeof opts.x === "number" ? opts.x : (slot >= 0 ? slots[slot].x : 2.2);
  const z = typeof opts.z === "number" ? opts.z : (slot >= 0 ? slots[slot].z - 0.5 : 0.45);
  return seedState({
    hand: [],
    stacks: [{
      slot, x, z, seed: stackSeed(opts.seed || 11),
      remaining: bitsHex(count),
      wrapped: opts.wrapped !== false,
      ...(opts.auto === true ? { auto: true } : {}),
    }],
  });
}
function setClosedTableBox(slot, extra) {
  const slots = tableSlots();
  const overrides = {
    table: [null, null, null, null, null],
    hand: [],
  };
  overrides.table[slot] = Object.assign({ chocolates: 60, open: false }, extra || {});
  return seedState(overrides);
}
function setPourScenario(slot) {
  const slots = tableSlots();
  const boxState = newState({
    table: [null, null, null, null, null],
    hand: [],
    stacks: [{
      slot, x: slots[slot].x, z: slots[slot].z - 0.5, seed: 4242,
      remaining: bitsHex(60), wrapped: true,
    }],
  });
  boxState.data.table[slot] = { chocolates: 60, open: false };
  state = boxState;
  if (rig) {
    safe(() => rig.reset(state));
    step(1);
  }
  return state;
}

/* ================================================================== *
 * audit facts
 * ================================================================== */
function collectEnvironmentFacts() {
  section("environment");
  fact("mode", MODE);
  fact("source.root", SRC_ROOT === ROOT ? "working-tree" : "snapshot:" + SRC_ROOT);
  fact("three.revision", safe(() => THREE && THREE.REVISION, null));
  fact("three.source", ".tmp/vendor/three.inline.js");
  const threeBytes = readBytes(".tmp/vendor/three.inline.js");
  fact("three.bytes", threeBytes ? threeBytes.length : null);
  fact("modules", loadLog);
  fact("loadErrors", loadErrors);
  fact("api.materials", MAT ? { get: typeof MAT.get, texture: typeof MAT.texture, repeated: typeof MAT.repeated, painters: materialsPainters } : null);
  fact("api.scene", {
    getSceneQA: typeof (world.getSceneQA),
    init: typeof (world.init),
    setAnimationScale: typeof (world.setAnimationScale),
    getAnimationScale: typeof (world.getAnimationScale),
    getWindowTarget: typeof (world.getWindowTarget),
    getHatchInteractables: typeof (world.getHatchInteractables),
    getConveyorBeltPosition: typeof (world.getConveyorBeltPosition),
    getConveyorPourPosition: typeof (world.getConveyorPourPosition),
  });
  fact("api.drag", drag ? {
    begin: typeof drag.begin,
    update: typeof drag.update,
    end: typeof drag.end,
    cancel: typeof drag.cancel,
    getDropZone: typeof drag.getDropZone,
    getWindowAim: typeof drag.getWindowAim,
    getTableAim: typeof drag.getTableAim,
    getCarriedPosition: typeof drag.getCarriedPosition,
    beginReturnTo: typeof drag.beginReturnTo,
    isReturning: typeof drag.isReturning,
    getState: typeof drag.getState,
  } : null);
  fact("api.rig", rig ? {
    getRigState: typeof rig.getRigState,
    getPileMeshes: typeof rig.getPileMeshes,
    getHandState: typeof rig.getHandState,
    rattlePanelVisual: typeof rig.rattlePanelVisual,
    pourBox: typeof rig.pourBox,
    getPourState: typeof rig.getPourState,
    spawnGolden: typeof rig.spawnGolden,
    getGoldenState: typeof rig.getGoldenState,
    getWindowTarget: typeof rig.getWindowTarget,
    getWindowZone: typeof rig.getWindowZone,
    getCrateOpenState: typeof rig.getCrateOpenState,
    getTrayPourState: typeof rig.getTrayPourState,
    getTrayEdgeWorldPosition: typeof rig.getTrayEdgeWorldPosition,
    getConveyorBeltPosition: typeof rig.getConveyorBeltPosition,
    getConveyorZone: typeof rig.getConveyorZone,
  } : null);
  fact("api.magic", magic ? {
    init: typeof magic.init,
    reset: typeof magic.reset,
    update: typeof magic.update,
    getState: typeof magic.getState,
    getInteractables: typeof magic.getInteractables,
    getDetectorHint: typeof magic.getDetectorHint,
    getDetectorState: typeof magic.getDetectorState,
    stateKeys: safe(() => Object.keys(magic.getState() || {}), []),
  } : null);
  fact("api.fx", fx ? {
    init: typeof fx.init,
    update: typeof fx.update,
    goldenReveal: typeof fx.goldenReveal,
    goldenClaim: typeof fx.goldenClaim,
    getFlashState: typeof fx.getFlashState,
    flashKeys: safe(() => Object.keys(fx.getFlashState() || {}), []),
    sourceHasBeam: /goldenBeam|beam/i.test(fxSource),
  } : null);
  fact("scene.initError", sceneInitError);
  fact("scene.ready", sceneReady);
  fact("rig.ready", rigReady);
  fact("files.magic", fs.existsSync(path.join(SRC_ROOT, "src/world/magic.js")));
  fact("files.objects", fs.existsSync(path.join(SRC_ROOT, "src/world/objects.js")));
  fact("files.hunt", fs.existsSync(path.join(SRC_ROOT, "src/core/hunt.js")));
  fact("files.fx", fs.existsSync(path.join(SRC_ROOT, "src/world/fx.js")));

  /* checkpoint markers for the removed systems (docs/16 §1 / §10) */
  const tuningText = readSource("src/tuning.json");
  fact("source.tuning.autoRates", tuningText.indexOf("\"autoRates\"") >= 0);
  fact("source.tuning.autoMultipliers", tuningText.indexOf("\"autoMultipliers\"") >= 0);
  fact("source.tuning.huntGolden", tuningText.indexOf("\"huntGolden\"") >= 0);
  fact("source.tuning.oldT3Nodes", /t3-(magnet|ratchet|xray|goldentongs)/.test(tuningText));
  fact("source.scene.buildAlley", sceneSource.indexOf("buildAlley(") >= 0);
  fact("source.scene.outsideAlley", sceneSource.indexOf("outsideAlley") >= 0);
  fact("source.scene.alleySnow", sceneSource.indexOf("alleySnow") >= 0);
  fact("source.pile.EMPTY_BOX_FADE_MS800", /EMPTY_BOX_FADE_MS\s*=\s*800/.test(pileSource));
  fact("source.pile.repeatedWood", pileSource.indexOf("repeatedTexture(\"wood\"") >= 0);
  fact("source.pile.takeTableBox", pileSource.indexOf("takeTableBoxVisual") >= 0);
  fact("source.scene.hatchMask", /hatchMask/.test(sceneSource));
  fact("source.materials.hatchMaskPainter", /hatchMask\s*\(/.test(readSource("src/world/materials.js")));
  /* docs/17 §3/§5/§6/§7/§8 source markers (v0.7.5 polish). */
  fact("source.pile.beltRender", /shortBeltBody|conveyorSlats|conveyorGuardRails|conveyorSupports|shortBeltProxy/.test(pileSource));
  fact("source.pile.windowTarget", /getWindowTarget|east-window|beltRemoved/.test(pileSource));
  fact("source.pile.openCrateEight", /getCrateOpenState|crateOpenState|rearVisible/.test(pileSource));
  fact("source.pile.openTopBox", /buildOpenTrayGeometry|contentsBelowLid|openTop/.test(pileSource));
  fact("source.pile.goldenOutside", /presentation|insideContainer|goldenRevealMs/.test(pileSource));
  fact("source.magic.noHands", !/buildHands|drawMagicHand|composeHands|M\.hands|handSprites/.test(magicSource));
  fact("source.magic.carriers", /carrierModel|carrierBoxBody|carrierWrappedChocolate|miniChocolateBox/.test(magicSource));
  fact("source.scene.windowTarget", /getHatchInteractables|eastWindowPickProxy|beltRemoved/.test(sceneSource));
  fact("source.drag.handCarry", /CARRY_LIFT_MS|getWindowAim|beginReturnTo/.test(readSource("src/world/drag.js")));
}

function collectLayoutFacts() {
  section("layout");
  const qa = sceneQA();
  fact("sceneQA", qa);
  fact("world.tableRect", tableRect());
  fact("world.tableTopY", safe(() => world.tableTopY, null));
  const hatchMeta = safe(() => world.hatch || null, null);
  fact("world.hatch", hatchMeta ? {
    wall: hatchMeta.wall, x: hatchMeta.x, y: hatchMeta.y, z: hatchMeta.z,
    width: hatchMeta.width, height: hatchMeta.height,
    mask: hatchMeta.mask || null,
    alley: hatchMeta.alley || null,
    exterior: hatchMeta.exterior === undefined ? null : hatchMeta.exterior,
    belt: hatchMeta.belt || null, zone: hatchMeta.zone || null,
  } : null);
  const qaConveyor = qa && qa.conveyor ? qa.conveyor : null;
  fact("sceneQA.conveyor", qaConveyor);
  fact("sceneQA.version", qa ? qa.version : null);
  fact("sceneQA.workTriangle", qa ? qa.workTriangle : null);
  fact("sceneQA.detectorSpot", qa ? qa.detectorSpot : null);
  fact("sceneQA.goldenSpot", qa ? qa.goldenSpot : null);
  fact("sceneQA.conveyorHatch", qa && qa.conveyorHatch ? qa.conveyorHatch : null);
  const conveyorGroups = findMeshes((object) => /^conveyor/i.test(objectName(object)));
  fact("scene.conveyorObjects", conveyorGroups.map(meshInfo));
  fact("scene.beltObjects", findMeshes((object) => /belt|slat|guardrail|conveyorSupport|shortBelt/i.test(objectName(object))).map(objectName));
  fact("scene.windowTargets", (safe(() => (typeof world.getHatchInteractables === "function"
    ? world.getHatchInteractables() : []), []) || []).map((object) => ({
      name: objectName(object),
      type: object && object.userData ? object.userData.type : null,
      kind: object && object.userData ? object.userData.kind : null,
      id: object && object.userData ? object.userData.id : null,
    })));
  fact("rig.windowTarget", safe(() => (rig && rig.getWindowTarget ? rig.getWindowTarget() : null), null));
  fact("rig.windowZone", safe(() => (rig && rig.getWindowZone ? rig.getWindowZone() : null), null));
  fact("rig.crateOpenState", safe(() => (rig && rig.getCrateOpenState ? rig.getCrateOpenState() : null), null));
  fact("world.refs.outsideAlley", !!(world.refs && world.refs.outsideAlley));
  fact("world.refs.hatchMask", !!(world.refs && world.refs.hatchMask));
  fact("rig.conveyorZone", safe(() => (rig && rig.getConveyorZone ? rig.getConveyorZone() : null), null));
  fact("rig.conveyorBelt", safe(() => (rig && rig.getConveyorBeltPosition ? rig.getConveyorBeltPosition() : null), null));
  fact("rig.conveyorPour", safe(() => (rig && rig.getConveyorPourPosition ? rig.getConveyorPourPosition() : null), null));
  fact("rig.conveyorState", safe(() => (rig && rig.getConveyorState ? rig.getConveyorState() : null), null));
  fact("tuning.layout.conveyor", (TUNING.layout && TUNING.layout.conveyor) || null);
  fact("tuning.layout.workTriangle", (TUNING.layout && TUNING.layout.workTriangle) || null);
  fact("tuning.layout.detector", (TUNING.layout && TUNING.layout.detector) || null);
  fact("tuning.layout.goldenSpot", (TUNING.layout && TUNING.layout.goldenSpot) || null);
  fact("tuning.save", TUNING.save || null);
  fact("tuning.challenge2Nodes", TUNING.challenge2Nodes || null);
  fact("tuning.challenge1Bars", TUNING.challenge1Bars);
  const sceneNames = findMeshes(() => true).map((object) => objectName(object)).filter(Boolean);
  fact("scene.alleyObjects", sceneNames.filter((name) => /alley/i.test(name)));
  fact("scene.maskObjects", sceneNames.filter((name) => /mask/i.test(name)));
  fact("scene.hatchObjects", sceneNames.filter((name) => /hatch/i.test(name)));
  fact("scene.tableObject", sceneNames.filter((name) => /^table$|tableTop/i.test(name)));
  fact("world.colliders.count", safe(() => (Array.isArray(world.colliders) ? world.colliders.length : null), null));
  fact("world.colliders.table", safe(() => {
    const list = Array.isArray(world.colliders) ? world.colliders : [];
    return list.filter((entry) => entry && isNum(entry.minX) && isNum(entry.maxX)).slice(0, 6);
  }, null));
}

function collectMaterialFacts() {
  section("materials");
  if (!MAT) {
    fact("materials", null);
    return;
  }
  const woodCrate = safe(() => MAT.texture("woodCrate"), null);
  const wood = safe(() => MAT.texture("wood"), null);
  const woodRep = safe(() => MAT.repeated("wood", 1, 1), null);
  const woodCrateRep = safe(() => MAT.repeated("woodCrate", 1, 1), null);
  const woodMat = safe(() => MAT.get("wood"), null);
  const shellMat = safe(() => MAT.get("woodShell"), null);
  fact("materials.painters", materialsPainters);
  fact("texture.wood", wood ? { width: wood.image && wood.image.width, height: wood.image && wood.image.height } : null);
  fact("texture.woodCrate", woodCrate ? { width: woodCrate.image && woodCrate.image.width, height: woodCrate.image && woodCrate.image.height } : null);
  fact("repeated.wood", woodRep ? { width: woodRep.image && woodRep.image.width, height: woodRep.image && woodRep.image.height } : null);
  fact("repeated.woodCrate", woodCrateRep ? { width: woodCrateRep.image && woodCrateRep.image.width, height: woodCrateRep.image && woodCrateRep.image.height } : null);
  fact("material.wood", materialInfo(woodMat));
  fact("material.woodShell", materialInfo(shellMat));
  fact("material.boxLiner", materialInfo(safe(() => MAT.get("boxLiner"), null)));
  fact("material.hatchMask", materialInfo(safe(() => MAT.get("hatchMask"), null)));
  fact("material.detectorDial", materialInfo(safe(() => MAT.get("detectorDial"), null)));
}

function collectShellFacts() {
  section("open shell (bug b)");
  viewReset({});
  const index = exposedCrateIndex();
  const meshes = getPileMeshes();
  const crateMesh = meshes.crateMesh || null;
  const labelMesh = meshes.crateLabelMesh || null;
  const shellBefore = meshes.openShellMesh || null;
  const beforeCrate = instanceMatrixInfo(crateMesh, index);
  const beforeLabel = instanceMatrixInfo(labelMesh, index);
  const opened = openCratePersisted(index);
  const sameTurnCrate = instanceMatrixInfo(crateMesh, index);
  const sameTurnLabel = instanceMatrixInfo(labelMesh, index);
  step(1);
  const afterCrate = instanceMatrixInfo(crateMesh, index);
  const afterLabel = instanceMatrixInfo(labelMesh, index);
  const shell = meshes.openShellMesh || shellBefore;
  const shellInfo = meshInfo(shell);
  let whiteVerts = 0;
  let woodVerts = 0;
  let cutVerts = 0;
  let vertexCount = 0;
  const geometry = shell && shell.geometry;
  if (geometry && geometry.attributes && geometry.attributes.color && geometry.attributes.color.array) {
    const data = geometry.attributes.color.array;
    vertexCount = Math.floor(data.length / 3);
    for (let i = 0; i + 2 < data.length; i += 3) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      if (r > 0.95 && g > 0.95 && b > 0.95) whiteVerts += 1;
      if (r > 0.9 && g > 0.8 && b < 0.7) cutVerts += 1;
      if (Math.abs(r - g) < 0.05 && Math.abs(g - b) < 0.05 && r > 0.5 && r < 0.95) woodVerts += 1;
    }
  }
  fact("shell.openCrateIndex", index);
  fact("shell.openCrateResult", opened);
  fact("shell.mesh", shellInfo);
  fact("shell.vertexCount", vertexCount);
  fact("shell.whiteVertices", whiteVerts);
  fact("shell.cutVertices", cutVerts);
  fact("shell.hasMap", !!(shell && shell.material && shell.material.map));
  fact("shell.mapImage", shell && shell.material && shell.material.map && shell.material.map.image
    ? { width: shell.material.map.image.width, height: shell.material.map.image.height }
    : null);
  fact("shell.closedCrate.sameTurn", sameTurnCrate);
  fact("shell.label.sameTurn", sameTurnLabel);
  fact("shell.closedCrate.before", beforeCrate);
  fact("shell.label.before", beforeLabel);
  fact("shell.closedCrate.afterFrame", afterCrate);
  fact("shell.label.afterFrame", afterLabel);
  fact("rigState.openShellInstances", getRigState().openShellInstances);
  fact("rigState.occluders", getRigState().occluders);
}

function collectCrateFlushFacts() {
  section("crate flush (bug b: closed/label next frame)");
  viewReset({});
  const index = exposedCrateIndex();
  const meshes = getPileMeshes();
  const crateMesh = meshes.crateMesh;
  const labelMesh = meshes.crateLabelMesh;
  const crateBefore = instanceMatrixInfo(crateMesh, index);
  const labelBefore = instanceMatrixInfo(labelMesh, index);
  openCratePersisted(index);
  const crateSame = instanceMatrixInfo(crateMesh, index);
  const labelSame = instanceMatrixInfo(labelMesh, index);
  step(1);
  const crateAfter = instanceMatrixInfo(crateMesh, index);
  const labelAfter = instanceMatrixInfo(labelMesh, index);
  fact("flush.index", index);
  fact("flush.crate.before", crateBefore);
  fact("flush.label.before", labelBefore);
  fact("flush.crate.sameTurn", crateSame);
  fact("flush.label.sameTurn", labelSame);
  fact("flush.crate.afterFrame", crateAfter);
  fact("flush.label.afterFrame", labelAfter);
}

function collectHandFacts() {
  section("hand (bug a)");
  setBoxHand(true);
  const meshesWrapped = getPileMeshes();
  const wrappedState = safe(() => rig.getHandState(), null) || {};
  const wrappedInfo = meshInfo(meshesWrapped.heldChocoWrappedMesh || meshesWrapped.heldChocoMesh || null);
  const bareInfoWhenWrapped = meshInfo(meshesWrapped.heldChocoBareMesh || null);
  fact("hand.meshKeys", Object.keys(meshesWrapped));
  fact("hand.wrapped.state", wrappedState);
  fact("hand.wrapped.mesh", wrappedInfo);
  fact("hand.wrapped.bareMesh", bareInfoWhenWrapped);
  setBoxHand(false);
  const meshesBare = getPileMeshes();
  const bareState = safe(() => rig.getHandState(), null) || {};
  const bareInfo = meshInfo(meshesBare.heldChocoBareMesh || meshesBare.heldChocoMesh || null);
  const wrappedInfoWhenBare = meshInfo(meshesBare.heldChocoWrappedMesh || null);
  fact("hand.bare.state", bareState);
  fact("hand.bare.mesh", bareInfo);
  fact("hand.bare.wrappedMesh", wrappedInfoWhenBare);
  fact("hand.visibleMeshField", wrappedState.visibleMesh !== undefined || bareState.visibleMesh !== undefined);
}

function collectStackFacts() {
  section("stack materials");
  setStackState({ wrapped: false, count: 3, x: 2.2, z: 0.45, seed: 7 });
  const bareMeshes = getPileMeshes();
  const bareStackInfo = meshInfo(bareMeshes.stackBareMesh || bareMeshes.stackedMesh || null);
  const wrappedMeshWhenBare = meshInfo(bareMeshes.stackWrappedMesh || null);
  fact("stack.bare.meshKeys", Object.keys(bareMeshes));
  fact("stack.bare.mesh", bareStackInfo);
  fact("stack.bare.wrappedMesh", wrappedMeshWhenBare);
  setStackState({ wrapped: true, count: 3, x: 2.2, z: 0.45, seed: 8 });
  const wrappedMeshes = getPileMeshes();
  const wrappedStackInfo = meshInfo(wrappedMeshes.stackWrappedMesh || wrappedMeshes.stackedMesh || null);
  fact("stack.wrapped.mesh", wrappedStackInfo);
}

function collectRattleFacts() {
  section("rattle label (aesthetic 1)");
  viewReset({});
  const index = exposedCrateIndex();
  const meshes = getPileMeshes();
  const crateMesh = meshes.crateMesh;
  const labelMesh = meshes.crateLabelMesh;
  const crateBase = instanceMatrixInfo(crateMesh, index);
  const labelBase = instanceMatrixInfo(labelMesh, index);
  const offsetBase = crateBase && labelBase
    ? { x: labelBase.x - crateBase.x, y: labelBase.y - crateBase.y, z: labelBase.z - crateBase.z }
    : null;
  const started = safe(() => rig.rattlePanelVisual(index, 1, 4), false);
  const samples = [];
  for (const dt of [0.03, 0.03, 0.03, 0.03, 0.03, 0.03]) {
    step(1, dt);
    const crateNow = instanceMatrixInfo(crateMesh, index);
    const labelNow = instanceMatrixInfo(labelMesh, index);
    samples.push({
      crate: crateNow,
      label: labelNow,
      crateDelta: crateNow && crateBase ? { x: round3(crateNow.x - crateBase.x), z: round3(crateNow.z - crateBase.z) } : null,
      labelDelta: labelNow && labelBase ? { x: round3(labelNow.x - labelBase.x), z: round3(labelNow.z - labelBase.z) } : null,
      labelHidden: !!(labelNow && labelNow.hidden),
    });
  }
  fact("rattle.index", index);
  fact("rattle.started", started);
  fact("rattle.baseOffset", offsetBase);
  fact("rattle.samples", samples);
  fact("rattle.sourceHasLabelTween", /crateLabelMesh\.setMatrixAt/.test(pileSource) && /rattlePanelVisual/.test(pileSource));
}

function findTableBoxMeshes() {
  const bodies = findByName(/tableBoxBody/i);
  const lids = findByName(/tableBoxLid/i);
  const boxes = findByUserData("type", "table-box").filter((object) => !/proxy/i.test(objectName(object)));
  return { bodies, lids, boxes };
}

function findBoxContents(slot) {
  const meshes = getPileMeshes();
  const candidate = meshes.boxChocoMeshes;
  if (Array.isArray(candidate) && candidate.length) {
    if (candidate[slot]) return candidate[slot];
    if (candidate.length === 1) return candidate[0];
  } else if (candidate && typeof candidate === "object") {
    if (candidate[slot]) return candidate[slot];
  }
  const byName = findMeshes((object) => object && object.isInstancedMesh && /box.?cho/i.test(objectName(object)));
  if (byName.length) {
    const match = byName.filter((object) => object.userData && Number(object.userData.slot) === Number(slot));
    if (match.length) return match[0];
    if (byName.length === 1) return byName[0];
    return byName[slot] || null;
  }
  return null;
}

function collectTableBoxFacts() {
  section("table chocolate box (aesthetic 2)");
  setClosedTableBox(0);
  step(2);
  let { bodies, lids, boxes } = findTableBoxMeshes();
  const body = bodies[0] || boxes[0] || null;
  const lid = lids[0] || null;
  const nca = nearestCommonAncestor(body, lid);
  const liner = firstMesh((object) => /liner/i.test(objectName(object)) || /boxLiner/i.test((object.material && object.material.name) || ""));
  const contents = findBoxContents(0);
  const bodyBox = worldBox(body);
  const lidBox = worldBox(lid);
  fact("box.body", meshInfo(body));
  fact("box.lid", meshInfo(lid));
  fact("box.bodyChildren", body ? childrenOf(body).map(objectName) : null);
  fact("box.nca", nca ? { name: objectName(nca), type: nca.type, children: childrenOf(nca).length, position: cloneVector(nca.position) } : null);
  fact("box.bodyLocalPosition", body ? cloneVector(body.position) : null);
  fact("box.lidLocalPosition", lid ? cloneVector(lid.position) : null);
  fact("box.lidAncestorChain", lid ? ancestorChain(lid).map(objectName) : null);
  fact("box.liner", meshInfo(liner));
  fact("box.contents", meshInfo(contents));
  fact("box.bodyBox", bodyBox);
  fact("box.lidBox", lidBox);
  fact("box.closedGap", bodyBox && lidBox ? round3(lidBox.min.y - bodyBox.max.y) : null);

  /* pour behaviour: body/lid separation + table penetration + 60 contents */
  setPourScenario(0);
  const pourStarted = startPourScene(0);
  const pourMeshes = getPileMeshes();
  const pourBodies = findByName(/tableBoxBody/i);
  const pourLids = findByName(/tableBoxLid/i);
  const pourBody = pourBodies[0] || null;
  const pourLid = pourLids[0] || null;
  const pourContents = findBoxContents(0);
  const pourFrames = [];
  const duration = 1.4;
  const dt = 1 / 60;
  for (let i = 0; i < Math.ceil(2.4 / dt); i += 1) {
    step(1, dt);
    const bodyFrame = worldBox(pourBody);
    const lidFrame = worldBox(pourLid);
    if (pourBody) {
      pourFrames.push({
        t: round3((i + 1) * dt),
        pouring: safe(() => rig.isSlotPouring(0), false),
        bodyMinY: bodyFrame ? bodyFrame.min.y : null,
        gap: boxGap(bodyFrame, lidFrame),
        lidVisible: !!(pourLid && pourLid.visible),
      });
    }
    if (i === 2) {
      fact("box.pour.contentsAtStart", meshInfo(pourContents));
      fact("box.pour.contentsCapacity", pourContents && pourContents.instanceMatrix ? pourContents.instanceMatrix.count : null);
      fact("box.pour.contentsActive", pourContents ? pourContents.count : null);
      const positions = instancePositions(pourContents, 60);
      const unique = (axis) => {
        const set = new Set();
        for (const entry of positions) set.add(Math.round(entry[axis] * 100) / 100);
        return set.size;
      };
      fact("box.pour.layout", { count: positions.length, x: unique("x"), y: unique("y"), z: unique("z") });
    }
  }
  const activeFrames = pourFrames.filter((entry) => entry.pouring);
  fact("box.pour.started", pourStarted);
  fact("box.pour.frames", pourFrames.filter((entry, index) => index % 8 === 0).slice(0, 20));
  fact("box.pour.activeFrameCount", activeFrames.length);
  fact("box.pour.gapMax", activeFrames.length
    ? round3(Math.max.apply(null, activeFrames.map((entry) => (isNum(entry.gap) ? entry.gap : 0))))
    : null);
  fact("box.pour.bodyMinYMin", activeFrames.length
    ? round3(Math.min.apply(null, activeFrames.filter((entry) => isNum(entry.bodyMinY)).map((entry) => entry.bodyMinY)))
    : null);
  fact("box.pour.bodyMinYMax", activeFrames.length
    ? round3(Math.max.apply(null, activeFrames.filter((entry) => isNum(entry.bodyMinY)).map((entry) => entry.bodyMinY)))
    : null);
  fact("box.pour.contentsMissing", !pourContents);
  fact("box.pileKeys", Object.keys(pourMeshes));
}

function boxOccluderCount() {
  const rigState = getRigState();
  return rigState && rigState.occluders && isNum(rigState.occluders.emptyBox) ? rigState.occluders.emptyBox : null;
}

function collectEmptyBoxFacts() {
  section("empty box fade (aesthetic 4)");
  setPourScenario(0);
  const tableBefore = safe(() => JSON.parse(JSON.stringify(state.data.table)), null);
  const stackBefore = safe(() => JSON.parse(JSON.stringify(state.data.stacks)), null);
  const started = startPourScene(0);
  const bodies = findByName(/tableBoxBody/i);
  const body = bodies[0] || null;
  const dt = 1 / 60;
  let pourEndedAt = null;
  let hiddenAt = null;
  const marks = [];
  for (let i = 0; i < Math.ceil(8 / dt); i += 1) {
    step(1, dt);
    const pouring = safe(() => rig.isSlotPouring(0), false);
    if (pourEndedAt === null && !pouring && i > 2) pourEndedAt = (i + 1) * dt;
    const occluder = boxOccluderCount();
    const visible = !!(body && body.visible);
    if (pourEndedAt !== null && hiddenAt === null && !visible && occluder === 0) hiddenAt = (i + 1) * dt;
    for (const offset of [0.25, 1.0, 3.0]) {
      const target = pourEndedAt === null ? null : pourEndedAt + offset;
      if (target !== null && Math.abs((i + 1) * dt - target) < dt / 2) {
        marks.push({
          afterEnd: offset,
          bodyVisible: visible,
          opacity: body && body.material ? body.material.opacity : null,
          transparent: body && body.material ? body.material.transparent : null,
          occluder,
        });
      }
    }
  }
  fact("empty.pourStarted", started);
  fact("empty.pourEndedAt", pourEndedAt === null ? null : round3(pourEndedAt));
  fact("empty.hiddenAt", hiddenAt === null ? null : round3(hiddenAt));
  fact("empty.fadeSeconds", pourEndedAt !== null && hiddenAt !== null ? round3(hiddenAt - pourEndedAt) : null);
  fact("empty.marksAfterPourEnd", marks);
  fact("empty.tableBefore", tableBefore);
  fact("empty.stackBefore", stackBefore);
  const rigState = getRigState();
  fact("empty.rigOccluders", rigState.occluders);
  fact("empty.rigSnapshot", {
    table: rigState.table, pouring: rigState.pouring, stacks: rigState.stacks,
    occluders: rigState.occluders, freeSlots: rigState.freeSlots,
  });
  fact("empty.body", meshInfo(body));
  fact("empty.bodyVisible", !!(body && body.visible));
  fact("empty.interactableTableBoxes", getInteractables().filter((object) => object && object.userData && object.userData.type === "table-box").length);
  fact("empty.tableStackInteractables", getInteractables().filter((object) => object && object.userData && object.userData.type === "table-stack").length);
}

function collectGoldenFacts() {
  section("golden model (aesthetic 5)");
  const golden = { mode: "detector", state: "revealed", source: "detector", x: 2.0, y: tableTopY() + 0.05, z: 0.2 };
  /* huntGolden=1 covers the pre-fix checkpoint rig; data.golden covers v0.7.4. */
  viewReset({ challenge: 3, nodes: ["t3-detector"], huntGolden: 1, golden });
  const spawnResult = safe(() => rig.spawnGolden(state), false);
  fact("golden.spawnResult", spawnResult);
  step(2);
  const goldenObject = safe(() => (rig.getGolden ? rig.getGolden() : null), null);
  const goldenState = safe(() => rig.getGoldenState(), null);
  const rootObjects = goldenObject ? [goldenObject].concat(descendants(goldenObject)) : [];
  const meshes = rootObjects.filter((object) => object.isMesh);
  const sprites = rootObjects.filter((object) => object.isSprite);
  const bodyObject = meshes.length ? meshes[0] : goldenObject;
  const box = worldBox(bodyObject);
  fact("golden.state", goldenState);
  fact("golden.object", goldenObject ? {
    name: objectName(goldenObject), visible: goldenObject.visible,
    isMesh: !!goldenObject.isMesh, isGroup: !!goldenObject.isGroup,
    children: childrenOf(goldenObject).length, childNames: childrenOf(goldenObject).map(objectName),
  } : null);
  fact("golden.box", box);
  fact("golden.meshCount", meshes.length);
  fact("golden.spriteCount", sprites.length);
  fact("golden.meshes", meshes.map(meshInfo));
  fact("golden.materials", meshes.map((object) => materialInfo(object.material)));
  fact("goldenSafeSpot", safe(() => (TUNING.layout && TUNING.layout.goldenSpot) || null, null));
}

function collectDetectorFacts() {
  section("detector model (magic)");
  fact("magic.present", !!magic);
  fact("magic.sourceLength", magicSource.length);
  if (!magic) {
    note("src/world/magic.js is not present/loaded; detector facts unavailable");
    return;
  }
  const hintOwned = safe(() => magic.getDetectorHint(state, { x: 1.6, z: 0.2, yaw: 0, pitch: 0 }), null);
  fact("magic.hintNoNode", hintOwned);
  viewReset({ nodes: [] });
  if (magic.reset) safe(() => magic.reset(state));
  if (magic.update) safe(() => magic.update(1 / 60, state, []));
  fact("magic.stateNoNode", safe(() => magic.getState(), null));
  fact("magic.detectorNoNode", safe(() => (magic.getDetectorState ? magic.getDetectorState() : null), null));
  fact("magic.interactablesNoNode", safe(() => (magic.getInteractables ? magic.getInteractables() : []), []).map((object) => ({
    type: object && object.userData ? object.userData.type : null, visible: object ? object.visible : null,
  })));
  viewReset({ nodes: ["t3-detector"], challenge: 3 });
  if (magic.reset) safe(() => magic.reset(state));
  step(2);
  const detector = safe(() => magic.getDetectorState(), null);
  const interactables = safe(() => (magic.getInteractables ? magic.getInteractables() : []), []) || [];
  fact("magic.detectorState", detector);
  fact("magic.interactables", interactables.map((object) => ({
    type: object && object.userData ? object.userData.type : null,
    visible: object ? object.visible : null,
    position: object ? cloneVector(object.position) : null,
  })));
  const hintNear = safe(() => magic.getDetectorHint(state, { x: 2.0, z: 0.2, yaw: 0, pitch: 0 }), null);
  const hintFar = safe(() => magic.getDetectorHint(state, { x: -3.0, z: -3.0, yaw: 0, pitch: 0 }), null);
  fact("magic.hintNear", hintNear);
  fact("magic.hintFar", hintFar);
  const detectorMeshes = findMeshes((object) => /detector/i.test(objectName(object)));
  fact("magic.detectorMeshes", detectorMeshes.map(meshInfo));
  fact("material.detectorDial", materialInfo(safe(() => (MAT && MAT.get ? MAT.get("detectorDial") : null), null)));
  const dialTextures = findMeshes((object) => object.material && object.material.map && /dial/i.test(object.material.map.name || objectName(object)));
  fact("magic.dialMeshes", dialTextures.map(meshInfo));
}

function collectAudit() {
  collectEnvironmentFacts();
  collectMaterialFacts();
  collectLayoutFacts();
  collectShellFacts();
  collectCrateFlushFacts();
  collectHandFacts();
  collectStackFacts();
  collectRattleFacts();
  collectTableBoxFacts();
  collectEmptyBoxFacts();
  collectGoldenFacts();
  collectDetectorFacts();
}

/* ================================================================== *
 * assertions (post-fix, docs/17 §9)
 * ================================================================== */
function collectAssertions() {
  group("load", () => {
    ok(THREE && String(THREE.REVISION) === "158", "real three.js r158 loaded from .tmp/vendor/three.inline.js",
      { revision: safe(() => THREE.REVISION, null), errors: loadErrors });
    ok(loadErrors.length === 0, "all scene-probe modules loaded without throwing", { loadErrors });
    ok(sceneReady && !!world.scene, "scene.js built the real three.js scene", { sceneInitError });
    ok(rigReady && typeof rig.getRigState === "function", "pile.js rig is built and exposes getRigState",
      { rigReady, hooks: safe(() => Object.keys(rig || {}), []) });
    ok(!!MAT && typeof MAT.get === "function" && typeof MAT.repeated === "function",
      "materials.js real material/texture API loaded");
    ok(Array.isArray(materialsPainters) && materialsPainters.length > 0,
      "procedural material painters are available (Canvas 2D stub works)", { painters: materialsPainters.length });
    /* docs/17 §3/§4/§5/§7/§8 API surface the v0.7.5 assertions rely on. */
    ok(!!drag && typeof drag.begin === "function" && typeof drag.getState === "function"
      && typeof drag.getDropZone === "function" && typeof drag.beginReturnTo === "function"
      && typeof drag.getWindowAim === "function",
      "real drag.js hand-carry API loaded (begin/getState/getDropZone/beginReturnTo/getWindowAim)");
    ok(typeof world.getHatchInteractables === "function" && typeof world.getWindowTarget === "function",
      "scene exposes the east-window direct pick target API");
    ok(!!rig && typeof rig.getWindowTarget === "function" && typeof rig.getWindowZone === "function"
      && typeof rig.getCrateOpenState === "function" && typeof rig.getPourState === "function",
      "rig exposes v0.7.5 window/crate/pour QA facts");
    ok(!!magic && typeof magic.getState === "function", "magic exposes its v0.7.5 state facts");
  });

  group("materials_wood", () => {
    const woodCrate = safe(() => MAT.texture("woodCrate"), null);
    ok(!!woodCrate, "materials.texture('woodCrate') exists");
    ok(!!(woodCrate && woodCrate.image && woodCrate.image.width >= 64),
      "woodCrate is a painted CanvasTexture", { image: woodCrate && woodCrate.image ? { w: woodCrate.image.width, h: woodCrate.image.height } : null });
    const wood = safe(() => MAT.get("wood"), null);
    ok(!!(wood && wood.map), "material 'wood' carries a map (no untextured crate wood)",
      { material: materialInfo(wood) });
  });

  group("open_shell_wood", () => {
    /* docs/19 §5.1: the open crate is a COMPLETE solid timber frame (floor +
     * full-height back/left/right walls + 4 top rim rails + front frame: low sill
     * + 2 corner posts + front top rail = 11 pieces). The old 85-quad slatted
     * shell + 0.9->1 scale pop are gone; the settle is a 0.14 m lift + wobble. */
    viewReset({});
    const openIndex = exposedCrateIndex();
    openCratePersisted(openIndex);
    const meshes = getPileMeshes();
    const shell = meshes.openShellMesh || null;
    const earlyShell = instanceMatrixInfo(shell, 0);
    step(1);
    ok(!!shell, "open-shell InstancedMesh exists");
    const info = meshInfo(shell);
    ok(!!(shell && shell.material && shell.material.map), "open shell material has a texture map (woodCrate, not null)",
      { material: info && info.material });
    const mapImage = shell && shell.material && shell.material.map ? shell.material.map.image : null;
    ok(!!(mapImage && Number(mapImage.width) >= 64),
      "open shell map image is a real painted canvas", { image: mapImage ? { w: mapImage.width, h: mapImage.height } : null });
    const woodCrate = safe(() => MAT.texture("woodCrate"), null);
    const sameImage = !!(mapImage && woodCrate && woodCrate.image && mapImage === woodCrate.image);
    const sameSize = !!(mapImage && woodCrate && woodCrate.image
      && Number(mapImage.width) === Number(woodCrate.image.width)
      && Number(mapImage.height) === Number(woodCrate.image.height));
    ok(sameImage || sameSize, "open shell uses the woodCrate texture (same image/dimensions)",
      { sameImage, sameSize, woodCrate: woodCrate && woodCrate.image ? { w: woodCrate.image.width, h: woodCrate.image.height } : null });
    const stats = vertexColorStats(shell);
    const geometry = shell && shell.geometry;
    ok(stats.count === 0 || stats.pureWhite === 0,
      "no pure-white shell vertex colours (outer wood faces are warm off-white)",
      { pureWhite: stats.pureWhite, count: stats.count, samples: stats.samples });
    ok(stats.count === 0 || stats.cutWarm > 0,
      "the open shell cut rim is warm-toned (r > g > b, r > 0.9)",
      { cutWarm: stats.cutWarm, count: stats.count });
    ok(stats.count === 0 || stats.outerWarm > 0,
      "outer wood faces are warm off-white (not flat white/grey)",
      { outerWarm: stats.outerWarm, count: stats.count });
    ok(!!(geometry && geometry.attributes && geometry.attributes.uv),
      "open-shell geometry keeps UVs for the wood texture",
      { hasUV: !!(geometry && geometry.attributes && geometry.attributes.uv) });
    const shellVertexCount = geometry && geometry.attributes && geometry.attributes.position
      ? geometry.attributes.position.count : 0;
    ok(shellVertexCount > 0 && shellVertexCount % 6 === 0,
      "open-shell geometry is built from complete quads", { shellVertexCount });
    ok(shellVertexCount === 11 * 36,
      "open shell is the 11-piece complete timber frame (11 solid boxes x 36 verts = 396)",
      { shellVertexCount });
    const shellGeometrySize = geometrySize(geometry);
    ok(!!shellGeometrySize && Math.abs(shellGeometrySize.x - 0.5) <= 1e-3
      && Math.abs(shellGeometrySize.y - 0.82) <= 1e-3 && Math.abs(shellGeometrySize.z - 1.2) <= 1e-3,
      "open-shell geometry fills the 0.50x0.82x1.20 crate volume", { shellGeometrySize });
    const shellNormals = geometryNormalStats(geometry);
    ok(!!shellNormals && shellNormals.uniqueNormals === 6 && hasAllSixAxes(shellNormals),
      "open shell has all six outward face normals (+/-x, +/-y, +/-z)", shellNormals);
    ok(!!shellNormals && shellNormals.nan === 0, "open-shell normals are finite (no NaN)", shellNormals);
    ok(!!shellNormals && shellNormals.windingMismatch === 0,
      "open-shell triangles wind outward so FrontSide renders the stored outward normals", shellNormals);
    ok(!!(shell && shell.material && shell.material.side === THREE.FrontSide
      && shell.material.transparent === false),
      "open shell material is opaque FrontSide (no see-through faces)",
      { material: info && info.material, frontSide: THREE.FrontSide });
    const rigState = getRigState();
    ok(rigState.openShellInstances === 1, "one open shell instance after opening a crate",
      { openShellInstances: rigState.openShellInstances });
    const crateState = (Array.isArray(rigState.crateOpenState) ? rigState.crateOpenState[0] : null)
      || safe(() => { const qa = sceneQA(); return qa && Array.isArray(qa.crateOpenState) ? qa.crateOpenState[0] : null; }, null);
    ok(!!crateState, "getRigState().crateOpenState exposes the open crate facts", { crateState: !!crateState });
    if (crateState) {
      ok(crateState.topOpen === true && crateState.frontOpen === true,
        "the open crate exposes an open top and front (no blocking lid)", { topOpen: crateState.topOpen, frontOpen: crateState.frontOpen });
      ok(crateState.roof === false && crateState.innerLiner === false,
        "the open shell has no roof and no opaque inner liner",
        { roof: crateState.roof, innerLiner: crateState.innerLiner });
      ok(crateState.frontWallAboveSill === false,
        "no front wall above the low sill blocks the boxes", { crateState: crateState.frontWallAboveSill });
      ok(isNum(crateState.sillHeight) && crateState.sillHeight <= 0.12,
        "the front sill is low (boxes stay readable above it)", { sillHeight: crateState.sillHeight });
      ok(Array.isArray(crateState.shellOccluders) && crateState.shellOccluderCount === 3
        && crateState.shellOccluders.indexOf("back") >= 0
        && crateState.shellOccluders.indexOf("sideLeft") >= 0
        && crateState.shellOccluders.indexOf("sideRight") >= 0,
        "shell occluders are only back/sideLeft/sideRight", { shellOccluders: crateState.shellOccluders });
      const occluderTypes = crateState.occluderTypes || {};
      ok(Number(occluderTypes.roof || 0) === 0 && Number(occluderTypes.liner || 0) === 0
        && Number(occluderTypes.front || 0) === 0,
        "no roof/liner/front crate occluder planes exist", { occluderTypes });
      approxRange(crateState.settleMs, 250, 400, "open-crate settle duration is 250-400 ms");
      const faces = crateState.shellFaces || {};
      ok(faces.floor === true && faces.back === true && faces.left === true && faces.right === true
        && Number(faces.topRim) === 4 && faces.frontFrame === true,
        "the open shell is a COMPLETE frame (floor/back/left/right + 4 top rim rails + front frame)",
        { shellFaces: faces });
      ok(crateState.shellFaceCount === 6 && Array.isArray(crateState.shellFaceNames)
        && ["floor", "back", "left", "right", "topRim", "frontFrame"].every(
          (name) => crateState.shellFaceNames.indexOf(name) >= 0),
        "crateOpenState names the six complete-frame faces", { shellFaceNames: crateState.shellFaceNames });
      ok(crateState.closedAndShellSameFrame === false && crateState.closedBodyHidden === true,
        "closed crate body is hidden in the same call the shell appears (never co-visible)",
        { closedAndShellSameFrame: crateState.closedAndShellSameFrame, closedBodyHidden: crateState.closedBodyHidden });
      ok(!!earlyShell && Math.abs(earlyShell.sx - 1) <= 1e-3
        && Math.abs(earlyShell.sy - 1) <= 1e-3 && Math.abs(earlyShell.sz - 1) <= 1e-3,
        "the open shell never scales (the old 0.9->1 pop is gone; scale stays 1)", { earlyShell });
      ok(!!earlyShell && crateState.center && isNum(crateState.center.y)
        && earlyShell.y >= Number(crateState.center.y) + 0.05,
        "the open shell starts its 0.14 m lift/settle above the crate pose",
        { earlyShellY: earlyShell && earlyShell.y, centerY: crateState.center && crateState.center.y });
      stepFor(0.35);
      const settledShell = instanceMatrixInfo(shell, 0);
      ok(!!settledShell && Math.abs(settledShell.sx - 1) <= 1e-3
        && Math.abs(settledShell.sy - 1) <= 1e-3 && Math.abs(settledShell.sz - 1) <= 1e-3,
        "the open shell stays at full scale when settled", { settledShell });
      ok(!!settledShell && !!crateState.center
        && Math.abs(settledShell.y - Number(crateState.center.y)) <= 0.01,
        "the open shell settles back onto the crate pose",
        { settledY: settledShell && settledShell.y, centerY: crateState.center && crateState.center.y });
      /* pried front panel + lid are independent InstancedMeshes at the pile foot */
      const panelMesh = namedMesh("openCrateFrontPanels");
      const lidMesh = namedMesh("openCrateLids");
      const labelMesh = namedMesh("openCratePanelLabels");
      ok(!!panelMesh && !!panelMesh.isInstancedMesh && !!lidMesh && !!lidMesh.isInstancedMesh,
        "pried front panel + lid InstancedMeshes exist",
        { panel: !!panelMesh, lid: !!lidMesh, labels: !!labelMesh });
      if (panelMesh) {
        eq(panelMesh.instanceMatrix ? panelMesh.instanceMatrix.count : -1, 12, "front-panel instance cap is 12");
        eq(panelMesh.count, crateState.priedPanelInstances,
          "the pried front-panel instance count matches the QA fact");
        const panelInstance = instanceMatrixInfo(panelMesh, 0);
        const panelSize = geometrySize(panelMesh.geometry);
        const center = crateState.center || { x: 0, z: 0 };
        ok(!!panelInstance && panelInstance.x > Number(center.x) + 0.25,
          "the pried front panel rests at the pile foot, in front of the crate front face",
          { panelInstance, center });
        ok(!!panelSize && Math.abs(panelSize.x - 0.022) <= 1e-3
          && Math.abs(panelSize.y - 0.78) <= 1e-3 && Math.abs(panelSize.z - 1.16) <= 1e-3,
          "the front panel geometry is the frozen 0.022x0.78x1.16 board", { panelSize });
        ok(crateState.priedPanelRestsOnFloor === true && isNum(crateState.priedPanelBottomY)
          && crateState.priedPanelBottomY >= -0.001 && crateState.priedPanelBottomY <= 0.06,
          "the pried front panel has landed flat on the pile-foot floor",
          { rests: crateState.priedPanelRestsOnFloor, bottomY: crateState.priedPanelBottomY });
        const rest = crateState.priedPanelRest || null;
        ok(!!rest && Math.abs(Number(rest.x) - Number(center.x) - 0.65) <= 0.04
          && Math.abs(Number(rest.z) - Number(center.z)) <= 0.25,
          "the front panel rests on the deterministic pile-foot spot (x = crate centre + 0.65)",
          { rest, center });
      }
      if (lidMesh) {
        eq(lidMesh.instanceMatrix ? lidMesh.instanceMatrix.count : -1, 8, "lid instance cap is 8");
        eq(lidMesh.count, crateState.priedLidInstances,
          "the pried lid instance count matches the QA fact");
        const lidSize = geometrySize(lidMesh.geometry);
        ok(!!lidSize && Math.abs(lidSize.x - 0.5) <= 1e-3
          && Math.abs(lidSize.y - 0.024) <= 1e-3 && Math.abs(lidSize.z - 1.16) <= 1e-3,
          "the lid geometry is the frozen 0.50x0.024x1.16 board", { lidSize });
        const center = crateState.center || { x: 0 };
        const lidInstance = instanceMatrixInfo(lidMesh, 0);
        ok(!!lidInstance && lidInstance.x > Number(center.x) + 0.25,
          "an exposed crate has no crate above, so its lid is pried to the pile foot",
          { lidInstance, center });
        ok(crateState.lid === "pried" && crateState.priedLidInstances === 1,
          "the exposed crate reports lid:'pried' with one pried lid instance",
          { lid: crateState.lid, priedLidInstances: crateState.priedLidInstances });
      }
      ok(crateState.frontPanel === "pried" && crateState.priedPanelInstances >= 1,
        "the exposed crate reports frontPanel:'pried' + a pried panel instance",
        { frontPanel: crateState.frontPanel, priedPanelInstances: crateState.priedPanelInstances });
      ok(!/OPEN_BOX_SCALE|OPEN_BOX_GRID/.test(pileSource),
        "the fake 0.40 display scale / 4x2 grid constants are removed from pile.js");
    }
  });

  group("crate_true_2x2x2", () => {
    /* docs/19 §5.1/§4: TRUE 2x2x2 crate display — crate 1.20x0.82x0.50, inner
     * 1.156x0.768x0.456, 2x true boxes 0.572x0.378x0.222 (lid 0.028), 8 slots at
     * x +/-0.111, y -0.187/+0.191, z +/-0.286, every present slot scale 1. */
    viewReset({});
    const openIndex = exposedCrateIndex();
    openCratePersisted(openIndex);
    stepFor(0.45);
    const rigState = getRigState();
    const crateState = (Array.isArray(rigState.crateOpenState) ? rigState.crateOpenState[0] : null);
    ok(!!crateState, "crateOpenState is reported for the opened crate");
    eq(rigState.crateLayout, "2x2x2", "getRigState().crateLayout is '2x2x2'");
    const crateSize = rigState.crateSize || {};
    approx(crateSize.w, 1.2, 1e-6, "crate width (z) is 1.20");
    approx(crateSize.h, 0.82, 1e-6, "crate height (y) is 0.82");
    approx(crateSize.d, 0.5, 1e-6, "crate depth (x) is 0.50");
    const inner = rigState.crateInnerSize || {};
    approx(inner.w, 1.156, 1e-6, "crate interior width 1.156");
    approx(inner.h, 0.768, 1e-6, "crate interior height 0.768");
    approx(inner.d, 0.456, 1e-6, "crate interior depth 0.456");
    const boxTrue = rigState.crateBoxTrueSize || {};
    approx(boxTrue.w, 0.572, 1e-6, "chocolate box true width 0.572");
    approx(boxTrue.h, 0.378, 1e-6, "chocolate box true height 0.378 (body 0.35 + lid 0.028)");
    approx(boxTrue.d, 0.222, 1e-6, "chocolate box true depth 0.222");
    const body = rigState.crateBoxBodySize || {};
    approx(body.h, 0.35, 1e-6, "chocolate box body height is 0.35");
    approx(body.lidH, 0.028, 1e-6, "chocolate box lid height is 0.028");
    const clearance = rigState.crateClearance || {};
    approx(clearance.x, 0.012, 1e-6, "depth clearance 12 mm");
    approx(clearance.y, 0.012, 1e-6, "height clearance 12 mm");
    approx(clearance.z, 0.012, 1e-6, "width clearance 12 mm");
    const walls = rigState.crateWallThickness || {};
    approx(walls.wall, 0.022, 1e-6, "crate wall plate is 0.022 thick");
    approx(walls.floor, 0.028, 1e-6, "crate floor plate is 0.028 thick");
    approx(walls.lid, 0.024, 1e-6, "crate lid plate is 0.024 thick");
    approx(rigState.crateBoxPad, 0.004, 1e-6, "crate-box pick proxy pad is 0.004");
    const tuningCrate = TUNING.crate || {};
    approx(tuningCrate.w, 1.2, 1e-6, "tuning.crate.w is 1.20");
    approx(tuningCrate.h, 0.82, 1e-6, "tuning.crate.h is 0.82");
    approx(tuningCrate.d, 0.5, 1e-6, "tuning.crate.d is 0.50");
    const tuningBox = TUNING.chocolateBox || {};
    approx(tuningBox.h, 0.35, 1e-6, "tuning.chocolateBox.h is 0.35");
    approx(tuningBox.lidH, 0.028, 1e-6, "tuning.chocolateBox.lidH is 0.028");
    ok(inner.w + 1e-9 >= boxTrue.w * 2 && inner.h + 1e-9 >= boxTrue.h * 2 && inner.d + 1e-9 >= boxTrue.d * 2,
      "the crate interior physically fits 2x2 true boxes on every axis",
      { inner, boxTrue, twice: { w: boxTrue.w * 2, h: boxTrue.h * 2, d: boxTrue.d * 2 } });
    if (!crateState) return;
    ok(crateState.layout === "2x2x2", "crateOpenState.layout is '2x2x2'");
    const slots = Array.isArray(crateState.slots) ? crateState.slots : [];
    eq(slots.length, 8, "the open crate exposes eight box slots");
    eq(crateState.boxSlotCount, 8, "crateOpenState.boxSlotCount is 8");
    eq(crateState.presentBoxes, 8, "all eight true boxes are present");
    eq(crateState.frontVisibleBoxes, 4, "the four FRONT boxes are visible from the front");
    eq(crateState.topVisibleLids, 4, "the open lid exposes the four top-layer boxes from above");
    eq(crateState.rearVisibleBottom, 0, "the two rear-bottom boxes are truthfully NOT visible at 8 boxes");
    eq(crateState.rearVisibleTop, 2, "the two rear-top boxes are visible through the open top");
    ok(crateState.rearOccludedAtFull === true, "rearOccludedAtFull reports the physical rear occlusion");
    ok(crateState.boxesInsideInterior === true, "every true box slot sits inside the crate interior");
    ok(crateState.boxShellOverlap === false, "no crate box intersects the shell/panels");
    ok(crateState.boxesOverlap === false, "no two crate boxes overlap");
    /* frozen slot coordinates (crate-local, docs/19 §4 order) */
    const localSlots = Array.isArray(rigState.crateSlots) ? rigState.crateSlots : [];
    eq(localSlots.length, 8, "getRigState().crateSlots exposes the eight frozen local slots");
    const expectedLocal = [
      { x: 0.111, y: -0.187, z: 0.286, row: "front", layer: "bottom", column: "left" },
      { x: 0.111, y: -0.187, z: -0.286, row: "front", layer: "bottom", column: "right" },
      { x: 0.111, y: 0.191, z: 0.286, row: "front", layer: "top", column: "left" },
      { x: 0.111, y: 0.191, z: -0.286, row: "front", layer: "top", column: "right" },
      { x: -0.111, y: -0.187, z: 0.286, row: "rear", layer: "bottom", column: "left" },
      { x: -0.111, y: -0.187, z: -0.286, row: "rear", layer: "bottom", column: "right" },
      { x: -0.111, y: 0.191, z: 0.286, row: "rear", layer: "top", column: "left" },
      { x: -0.111, y: 0.191, z: -0.286, row: "rear", layer: "top", column: "right" },
    ];
    let slotErrors = 0;
    let scaleErrors = 0;
    let presentCount = 0;
    let flagged = 0;
    const rows = { front: 0, rear: 0 };
    for (let i = 0; i < 8; i += 1) {
      const slot = localSlots[i] || {};
      const wanted = expectedLocal[i];
      if (slot.boxIndex !== i) slotErrors += 1;
      if (!isNum(slot.x) || Math.abs(Number(slot.x) - wanted.x) > 1e-6) slotErrors += 1;
      if (!isNum(slot.y) || Math.abs(Number(slot.y) - wanted.y) > 1e-6) slotErrors += 1;
      if (!isNum(slot.z) || Math.abs(Number(slot.z) - wanted.z) > 1e-6) slotErrors += 1;
      if (slot.scale !== 1) scaleErrors += 1;
      if (slot.row !== wanted.row || slot.layer !== wanted.layer || slot.column !== wanted.column) slotErrors += 1;
      const world = slots[i] || {};
      if (world.present === true) presentCount += 1;
      if (world.proxyVisible !== true) flagged += 1;
      if (world.row === "front" && world.frontFaceVisible !== true) flagged += 1;
      if (world.layer === "top" && world.lidFaceVisible !== true) flagged += 1;
      if (world.row === "front" || world.row === "rear") rows[world.row] += 1;
      else flagged += 1;
      const center = crateState.center || { x: 0, y: 0, z: 0 };
      if (!isNum(world.x) || Math.abs(Number(world.x) - Number(center.x) - wanted.x) > 1e-6) slotErrors += 1;
      if (!isNum(world.y) || Math.abs(Number(world.y) - Number(center.y) - wanted.y) > 1e-6) slotErrors += 1;
      if (!isNum(world.z) || Math.abs(Number(world.z) - Number(center.z) - wanted.z) > 1e-6) slotErrors += 1;
    }
    eq(slotErrors, 0, "all eight slots are at the frozen x +/-0.111, y -0.187/+0.191, z +/-0.286 coordinates",
      { expectedLocal, actual: localSlots });
    eq(scaleErrors, 0, "every present slot is drawn at scale 1 (no 0.40 inset display)");
    eq(presentCount, 8, "all eight true boxes are present");
    eq(flagged, 0, "every present slot has its box proxy + true face flags");
    eq(rows.front, 4, "four front-row boxes");
    eq(rows.rear, 4, "four rear-row boxes");
    /* box AABBs inside the interior, not overlapping each other */
    let boxOverlaps = 0;
    let outsideInterior = 0;
    const half = { x: boxTrue.d / 2, y: boxTrue.h / 2, z: boxTrue.w / 2 };
    const center = crateState.center || { x: 0, y: 0, z: 0 };
    for (let i = 0; i < 8; i += 1) {
      const a = localSlots[i];
      if (!a) continue;
      if (Math.abs(Number(a.x)) + half.x > inner.d / 2 + 1e-9
        || Math.abs(Number(a.y)) + half.y > inner.h / 2 + 1e-9
        || Math.abs(Number(a.z)) + half.z > inner.w / 2 + 1e-9) outsideInterior += 1;
      for (let j = i + 1; j < 8; j += 1) {
        const b = localSlots[j];
        if (!b) continue;
        const gapX = Math.abs(Number(a.x) - Number(b.x)) - (half.x * 2);
        const gapY = Math.abs(Number(a.y) - Number(b.y)) - (half.y * 2);
        const gapZ = Math.abs(Number(a.z) - Number(b.z)) - (half.z * 2);
        if (gapX < -1e-9 && gapY < -1e-9 && gapZ < -1e-9) boxOverlaps += 1;
      }
    }
    eq(outsideInterior, 0, "every box AABB is inside the 1.156x0.768x0.456 interior",
      { center, localSlots });
    eq(boxOverlaps, 0, "no two box AABBs intersect", { boxOverlaps });
    /* the true-size visual box mesh: all 6 faces, opaque FrontSide, winding out */
    const openBoxes = namedMesh("openCrateBoxes");
    ok(!!openBoxes && !!openBoxes.isInstancedMesh, "openCrateBoxes InstancedMesh exists");
    if (openBoxes) {
      const boxGeometry = geometrySize(openBoxes.geometry);
      ok(!!boxGeometry && Math.abs(boxGeometry.x - 0.222) <= 1e-3
        && Math.abs(boxGeometry.y - 0.378) <= 1e-3 && Math.abs(boxGeometry.z - 0.572) <= 1e-3,
        "the crate-box prop geometry is the TRUE 0.222x0.378x0.572 carton", { boxGeometry });
      const boxNormals = geometryNormalStats(openBoxes.geometry);
      ok(!!boxNormals && boxNormals.uniqueNormals === 6 && hasAllSixAxes(boxNormals),
        "the crate-box geometry has all six face normals", boxNormals);
      ok(!!boxNormals && boxNormals.nan === 0, "the crate-box normals are finite (no NaN)", boxNormals);
      ok(!!boxNormals && boxNormals.windingMismatch === 0,
        "the crate-box triangles wind outward so FrontSide shows all six faces", boxNormals);
      ok(openBoxes.material && openBoxes.material.transparent === false
        && openBoxes.material.side === THREE.FrontSide && openBoxes.material.depthWrite === true,
        "the crate-box material is opaque FrontSide (no transparent white label)",
        { material: meshInfo(openBoxes) && meshInfo(openBoxes).material, frontSide: THREE.FrontSide });
      eq(openBoxes.instanceMatrix ? openBoxes.instanceMatrix.count : -1, 400,
        "openCrateBoxes capacity stays 400 (50 crates x 8)");
      eq(getRigState().instances.openBoxes, 8, "exactly eight box props are drawn for one open crate");
      let displayErrors = 0;
      for (let i = 0; i < 8; i += 1) {
        const display = instanceMatrixInfo(openBoxes, i);
        const world = slots[i] || {};
        if (!display || display.hidden) { displayErrors += 1; continue; }
        if (Math.abs(display.sx - 1) > 1e-6 || Math.abs(display.sy - 1) > 1e-6
          || Math.abs(display.sz - 1) > 1e-6) displayErrors += 1;
        if (Math.hypot(display.x - Number(world.x), display.y - Number(world.y),
          display.z - Number(world.z)) > 1e-3) displayErrors += 1;
      }
      eq(displayErrors, 0, "the eight drawn boxes are true-size (scale 1) at the true slot positions");
    }
    ok(!/OPEN_BOX_SCALE|OPEN_BOX_GRID/.test(pileSource),
      "the v0.7.5 OPEN_BOX_SCALE/OPEN_BOX_GRID fake display is removed from pile.js");
    ok(/function buildCrateBoxPropGeometry/.test(pileSource)
      && /function buildOpenShellGeometry/.test(pileSource),
      "pile.js builds a dedicated true-size carton geometry + complete open shell geometry");
    ok(/crateIndex\s*\*\s*BOXES_PER_CRATE\s*\+\s*boxIndex/.test(pileSource),
      "pile.js keeps the stable crateIndex * 8 + boxIndex proxy mapping");
    /* docs/19 §9: when a REAL crate sits above, the lid stays CLOSED as support.
     * (An exposed crate never has a crate above, hence lid:'pried' above.) */
    const coveredIndex = coveredCrateIndex();
    ok(coveredIndex >= 0, "the frozen pile has a crate with a real crate above it", { coveredIndex });
    if (coveredIndex >= 0) {
      seedState({ openCrates: [coveredIndex] });
      step(3);
      const coveredState = (safe(() => rig.getCrateOpenState(), []) || [])[0] || null;
      ok(!!coveredState, "the constructed covered crate reports open-crate facts", { coveredState: !!coveredState });
      if (coveredState) {
        eq(coveredState.lid, "closed", "a covered crate keeps its lid CLOSED (physical support)");
        eq(coveredState.topOpen, false, "the covered crate top stays covered");
        ok(coveredState.topCovered === true, "the covered crate reports topCovered:true");
        eq(coveredState.priedLidInstances, 0, "no pried lid instance is created for a covered crate");
        eq(coveredState.priedPanelInstances, 1, "the covered crate still has its pried front panel");
        eq(coveredState.frontVisibleBoxes, 4, "the covered crate still shows four front boxes");
        const closedLidMesh = namedMesh("openCrateLids");
        const closedLid = closedLidMesh ? instanceMatrixInfo(closedLidMesh, 0) : null;
        const expectedLidY = Number(coveredState.center.y) + 0.41 - 0.012;
        ok(!!closedLid && Math.abs(closedLid.x - Number(coveredState.center.x)) <= 0.01
          && Math.abs(closedLid.y - expectedLidY) <= 0.01
          && Math.abs(closedLid.z - Number(coveredState.center.z)) <= 0.01,
          "the closed lid instance sits on the crate top (not at the pile foot)",
          { closedLid, expectedLidY, center: coveredState.center });
      }
    }
  });

  group("crate_visibility", () => {
    /* docs/19 §7: REAL three raycasts — front 4 boxes first-hit from a front eye;
     * top-down first-hits the rear-top 2 through the pried lid; the rear-bottom 2
     * are honestly blocked while 8 boxes are present and become first-hit after
     * the front-bottom 0,1 are taken (through the now-open front opening). */
    viewReset({});
    const openIndex = exposedCrateIndex();
    openCratePersisted(openIndex);
    stepFor(0.45);
    const crateState = (safe(() => rig.getCrateOpenState(), []) || [])[0] || null;
    ok(!!crateState, "crateOpenState is reported for the visibility test");
    if (!crateState) return;
    ok(crateState.lid === "pried" && crateState.topOpen === true,
      "the exposed crate's lid is pried open for the top-down view",
      { lid: crateState.lid, topOpen: crateState.topOpen });
    const proxyMesh = namedMesh("openBoxPickProxies");
    const visualMesh = namedMesh("openCrateBoxes");
    const shellMesh = namedMesh("openCrateShells");
    const lidMesh = namedMesh("openCrateLids");
    const panelMesh = namedMesh("openCrateFrontPanels");
    ok(!!proxyMesh && !!visualMesh && !!shellMesh,
      "pick proxies + true-size visual boxes + open shell exist in the scene",
      { proxy: !!proxyMesh, visual: !!visualMesh, shell: !!shellMesh });
    ok(!!proxyMesh && proxyMesh.visible === false, "the box pick proxies are an INVISIBLE InstancedMesh");
    ok(getInteractables().some((object) => objectName(object) === "openBoxPickProxies"),
      "the box pick proxies are part of rig.getInteractables()");
    const objects = [proxyMesh, visualMesh, shellMesh, lidMesh, panelMesh].filter(Boolean);
    const slots = Array.isArray(crateState.slots) ? crateState.slots : [];
    const center = crateState.center || { x: 0, y: 0, z: 0 };
    /* 1) a normal player-side eye: the 4 front boxes are the first hit. */
    const frontEye = { x: Number(center.x) + 1.9, y: Number(center.y) + 1.05, z: Number(center.z) + 0.55 };
    for (const boxIndex of [0, 1, 2, 3]) {
      const slot = slots[boxIndex] || {};
      raycastFirstIs(objects, frontEye, { x: slot.x, y: slot.y, z: slot.z },
        "openBoxPickProxies", boxIndex,
        "front ray first-hits the front box proxy #" + boxIndex + " (LMB target)");
    }
    /* 2) top-down through the pried/open lid: the 2 rear-top boxes are first-hit. */
    for (const boxIndex of [6, 7]) {
      const slot = slots[boxIndex] || {};
      const topEye = { x: slot.x, y: Number(center.y) + 2.5, z: slot.z };
      raycastFirstIs(objects, topEye, { x: slot.x, y: slot.y, z: slot.z },
        "openBoxPickProxies", boxIndex,
        "top-down ray first-hits the rear-top box proxy #" + boxIndex);
    }
    /* 3) at 8 boxes the rear-bottom boxes are honestly occluded by the front ones. */
    eq(crateState.rearVisibleBottom, 0, "crateOpenState: rearVisibleBottom is 0 with all 8 boxes present");
    eq(crateState.rearVisibleTop, 2, "crateOpenState: rearVisibleTop is 2 through the open top");
    for (const pair of [{ rear: 4, blockedBy: 0 }, { rear: 5, blockedBy: 1 }]) {
      const slot = slots[pair.rear] || {};
      const eye = { x: Number(center.x) + 1.6, y: slot.y, z: slot.z };
      const hit = raycastFirst(objects, eye, { x: slot.x, y: slot.y, z: slot.z });
      ok(!!hit && hit.name === "openBoxPickProxies" && hit.instanceId === pair.blockedBy,
        "rear-bottom box #" + pair.rear + " is NOT first-hit at 8 boxes (front box #"
        + pair.blockedBy + " occludes it)",
        { hit, expected: { name: "openBoxPickProxies", instanceId: pair.blockedBy } });
    }
    /* 4) simulate taking front-bottom 0,1 (real core take + visual) then the
     *    rear-bottom rows become first-hit through the open front. */
    const takeFirst = safe(() => core.takeBox(state, openIndex), null);
    ok(!!takeFirst && takeFirst.ok === true, "core.takeBox takes the first front-bottom box",
      { takeFirst: takeFirst && { remaining: takeFirst.remaining } });
    if (state && state.data && Array.isArray(state.data.hand)) state.data.hand.length = 0;
    safe(() => rig.takeBoxVisual(openIndex, 0));
    step(2);
    const takeSecond = safe(() => core.takeBox(state, openIndex), null);
    ok(!!takeSecond && takeSecond.ok === true, "core.takeBox takes the second front-bottom box",
      { takeSecond: takeSecond && { remaining: takeSecond.remaining } });
    if (state && state.data && Array.isArray(state.data.hand)) state.data.hand.length = 0;
    safe(() => rig.takeBoxVisual(openIndex, 1));
    stepFor(0.45);
    const afterState = (safe(() => rig.getCrateOpenState(), []) || [])[0] || null;
    ok(!!afterState, "crateOpenState is reported after the two takes");
    if (afterState) {
      eq(afterState.slots[0].present, false, "slot 0 is empty after the take animation");
      eq(afterState.slots[1].present, false, "slot 1 is empty after the take animation");
      eq(afterState.presentBoxes, 6, "six true boxes remain in the crate");
      eq(afterState.frontVisibleBoxes, 2, "only the two front-top boxes remain front-visible");
      eq(afterState.rearVisibleBottom, 2, "the two rear-bottom boxes become visible after the front-bottom take");
      eq(afterState.rearOccludedAtFull, false, "rearOccludedAtFull clears once the front-bottom boxes are gone");
      for (const boxIndex of [4, 5]) {
        const slot = afterState.slots[boxIndex] || {};
        const eye = { x: Number(center.x) + 1.6, y: slot.y, z: slot.z };
        raycastFirstIs(objects, eye, { x: slot.x, y: slot.y, z: slot.z },
          "openBoxPickProxies", boxIndex,
          "after the front-bottom take the rear-bottom proxy #" + boxIndex + " is first-hit");
      }
    }
  });

  group("crate_take_animation", () => {
    /* docs/19 §5.1: taking a box flies the FULL-SIZE carton from the exact hit
     * slot out through the +x front opening to the hand — never scaled, never
     * clipping the front panel / floor / side walls. */
    viewReset({});
    const openIndex = exposedCrateIndex();
    openCratePersisted(openIndex);
    stepFor(0.45);
    const crateState = (safe(() => rig.getCrateOpenState(), []) || [])[0] || null;
    ok(!!crateState, "crateOpenState is reported for the take-animation test");
    if (!crateState) return;
    const slot = (crateState.slots || [])[0] || null;
    ok(!!slot, "slot 0 is available for the take animation");
    const takeCore = safe(() => core.takeBox(state, openIndex), null);
    ok(!!takeCore && takeCore.ok === true, "core.takeBox records the take before the visual");
    if (state && state.data && Array.isArray(state.data.hand)) state.data.hand.length = 0;
    eq(rig.takeBoxVisual(openIndex, 0), true, "rig.takeBoxVisual(crate,0) starts the flight");
    const fliers = findMeshes((object) => /^takenCrateBox/.test(objectName(object))
      && object.visible === true);
    ok(fliers.length === 1, "exactly one full-size taken box is in flight", { names: fliers.map(objectName) });
    const flier = fliers[0] || null;
    if (flier) {
      const spawnPosition = cloneVector(flier.position);
      ok(!!slot && vectorDistance(spawnPosition, { x: slot.x, y: slot.y, z: slot.z }) <= 0.02,
        "the flight starts at the hit slot (+/-0.02 m)",
        { spawnPosition, slot: { x: slot.x, y: slot.y, z: slot.z } });
      const flyingSize = geometrySize(flier.geometry);
      ok(!!flyingSize && Math.abs(flyingSize.x - 0.222) <= 1e-3
        && Math.abs(flyingSize.y - 0.378) <= 1e-3 && Math.abs(flyingSize.z - 0.572) <= 1e-3,
        "the flight uses the FULL-SIZE carton model (0.222x0.378x0.572, not 0.40 inset)",
        { flyingSize });
      ok(Math.abs(Number(flier.scale.x) - 1) <= 1e-6 && Math.abs(Number(flier.scale.y) - 1) <= 1e-6
        && Math.abs(Number(flier.scale.z) - 1) <= 1e-6,
        "the flight starts at scale 1", { scale: cloneVector(flier.scale) });
      const samples = [];
      let scaleErrors = 0;
      let monotonicErrors = 0;
      let previousX = Number(spawnPosition.x);
      for (let frame = 0; frame < 34; frame += 1) {
        step(1, 1 / 60);
        if (!flier.visible) break;
        const sample = { x: round3(flier.position.x), y: round3(flier.position.y), z: round3(flier.position.z) };
        samples.push(sample);
        if (Math.abs(Number(flier.scale.x) - 1) > 1e-6
          || Math.abs(Number(flier.scale.y) - 1) > 1e-6
          || Math.abs(Number(flier.scale.z) - 1) > 1e-6) scaleErrors += 1;
        if (frame < 10 && Number(flier.position.x) + 1e-9 < previousX) monotonicErrors += 1;
        previousX = Number(flier.position.x);
      }
      eq(scaleErrors, 0, "the taken box never scales during the flight (no pop)");
      eq(monotonicErrors, 0, "phase 1 slides straight out of the front opening (+x, no first-frame snap)");
      const firstSamples = samples.slice(0, 10);
      const maxPhase1X = firstSamples.reduce((max, entry) => Math.max(max, entry.x), -Infinity);
      ok(maxPhase1X > Number(crateState.center.x) + 0.25 + 0.1,
        "the box exits +x through the crate front opening (beyond the front face)",
        { maxPhase1X, frontFaceX: round3(Number(crateState.center.x) + 0.25), samples: firstSamples });
      const phase1Z = firstSamples.map((entry) => Number(entry.z) - Number(slot.z));
      ok(phase1Z.every((delta) => Math.abs(delta) <= 0.02),
        "phase 1 keeps the slot z lane (the box clears the side walls / front panel)", { phase1Z });
      const lastSample = samples.length ? samples[samples.length - 1] : null;
      const camera = world.camera;
      const cameraPosition = camera ? cloneVector(camera.position) : null;
      ok(!!lastSample && !!cameraPosition
        && vectorDistance(lastSample, cameraPosition) <= 0.8,
        "the flight ends near the eye/hand (<= 0.8 m from the camera)",
        { lastSample, cameraPosition, distance: lastSample && cameraPosition ? round3(vectorDistance(lastSample, cameraPosition)) : null });
      if (lastSample && camera && camera.quaternion) {
        const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
        const towardHand = new THREE.Vector3(
          Number(lastSample.x) - Number(cameraPosition.x),
          Number(lastSample.y) - Number(cameraPosition.y),
          Number(lastSample.z) - Number(cameraPosition.z)
        );
        ok(towardHand.dot(forward) > 0.3, "the flight ends IN FRONT of the camera (into the hand)",
          { dot: round3(towardHand.dot(forward)) });
      }
      ok(flier.visible === false, "the taken-box mesh is hidden when the flight completes");
    }
    const afterState = (safe(() => rig.getCrateOpenState(), []) || [])[0] || null;
    ok(!!afterState, "crateOpenState is reported after the take animation");
    if (afterState) {
      eq(afterState.slots[0].present, false, "the hit slot 0 is marked taken");
      eq(afterState.slots[1].present, true, "the other slot 1 is still present (exact hit indexing)");
      eq(afterState.presentBoxes, 7, "seven boxes remain after one take");
      eq(rig.isCrateBoxPresent(openIndex, 0), false, "rig.isCrateBoxPresent(crate,0) is false after the take");
      eq(rig.isCrateBoxPresent(openIndex, 1), true, "rig.isCrateBoxPresent(crate,1) is still true");
      const slotFacts = rig.getCrateBoxSlots(openIndex);
      eq(Array.isArray(slotFacts) ? slotFacts.length : -1, 8, "rig.getCrateBoxSlots() still reports eight physical slots");
      ok(Array.isArray(slotFacts) && slotFacts[0].present === false && slotFacts[1].present === true,
        "rig.getCrateBoxSlots() reports the exact taken slot");
    }
  });

  group("crate_label_flush", () => {
    viewReset({});
    const index = exposedCrateIndex();
    const meshes = getPileMeshes();
    const crateMesh = meshes.crateMesh;
    const labelMesh = meshes.crateLabelMesh;
    ok(!!crateMesh && !!labelMesh, "closed crate mesh + label mesh exist");
    eq(objectName(crateMesh), "cratePile", "closed crate InstancedMesh is named cratePile");
    eq(objectName(labelMesh), "crateLabels", "crate label InstancedMesh is named crateLabels");
    const before = instanceMatrixInfo(crateMesh, index);
    ok(before && !before.hidden, "exposed crate starts visible", { before });
    openCratePersisted(index);
    const crateSame = instanceMatrixInfo(crateMesh, index);
    const labelSame = instanceMatrixInfo(labelMesh, index);
    ok(!!(crateSame && crateSame.hidden), "closed crate body is hidden in the same turn as openCrate",
      { sameTurn: crateSame });
    ok(!!(labelSame && labelSame.hidden), "closed crate label is hidden in the same turn as openCrate",
      { sameTurn: labelSame });
    step(1);
    const crateAfter = instanceMatrixInfo(crateMesh, index);
    const labelAfter = instanceMatrixInfo(labelMesh, index);
    ok(!!(crateAfter && crateAfter.hidden && labelAfter && labelAfter.hidden),
      "closed crate + label stay hidden after the next frame", { crateAfter, labelAfter });
  });

  group("hand_meshes", () => {
    setBoxHand(true);
    const meshes = getPileMeshes();
    const handState = safe(() => rig.getHandState(), null) || {};
    ok(typeof handState.visibleMesh === "string", "getHandState exposes visibleMesh", { handState });
    eq(handState.visibleMesh, "wrapped", "wrapped held chocolate reports visibleMesh='wrapped'");
    ok(!!meshes.heldChocoWrappedMesh, "getPileMeshes exposes heldChocoWrappedMesh");
    ok(!!meshes.heldChocoBareMesh, "getPileMeshes exposes heldChocoBareMesh");
    const wrappedMesh = meshes.heldChocoWrappedMesh;
    const wrappedInfo = meshInfo(wrappedMesh);
    eq(objectName(wrappedMesh), "heldChocolateWrappedMesh", "wrapped hand mesh is named heldChocolateWrappedMesh");
    ok(!!(wrappedInfo && wrappedInfo.visible && wrappedInfo.count >= 1),
      "wrapped mesh draws the held wrapped chocolate", { wrapped: wrappedInfo });
    const wrappedSize = wrappedInfo && wrappedInfo.geometry;
    ok(!!wrappedSize && Math.abs(wrappedSize.x - 0.182) <= 0.02 && Math.abs(wrappedSize.y - 0.034) <= 0.01,
      "wrapped hand geometry uses WRAP size 0.182x0.034x0.097", { size: wrappedSize });
    const wrappedMaterial = wrappedInfo && wrappedInfo.material;
    ok(!!(wrappedMaterial && wrappedMaterial.hasMap
      && wrappedMaterial.mapImage && wrappedMaterial.mapImage.width === 128 && wrappedMaterial.mapImage.height === 64),
      "wrapped hand material carries the wrappedChocolate map (128x64)", { material: wrappedMaterial });
    const heldGroup = safe(() => (wrappedMesh ? ancestorChain(wrappedMesh).filter((node) => objectName(node) === "heldChocolate")[0] : null), null);
    ok(!!heldGroup, "wrapped/bare hand meshes live under the heldChocolate group", { names: subtreeNames(heldGroup) });

    setBoxHand(false);
    const bareMeshes = getPileMeshes();
    const bareState = safe(() => rig.getHandState(), null) || {};
    eq(bareState.visibleMesh, "bare", "bare held chocolate reports visibleMesh='bare'");
    const bareMesh = bareMeshes.heldChocoBareMesh;
    const bareInfo = meshInfo(bareMesh);
    eq(objectName(bareMesh), "heldChocolateBareMesh", "bare hand mesh is named heldChocolateBareMesh");
    ok(!!(bareInfo && bareInfo.visible && bareInfo.count >= 1),
      "bare mesh draws the held bare chocolate", { bare: bareInfo });
    const bareSize = bareInfo && bareInfo.geometry;
    ok(!!bareSize && Math.abs(bareSize.x - 0.18) <= 0.02 && Math.abs(bareSize.y - 0.032) <= 0.01,
      "bare hand geometry uses CHOCO size 0.18x0.032x0.095", { size: bareSize });
    const bareMaterial = bareInfo && bareInfo.material;
    ok(!!(bareMaterial && bareMaterial.hasMap
      && bareMaterial.mapImage && bareMaterial.mapImage.width === 256 && bareMaterial.mapImage.height === 128),
      "bare hand material carries the chocolate map (256x128, not the wrapped one)", { material: bareMaterial });
    const wrappedWhenBare = meshInfo(bareMeshes.heldChocoWrappedMesh);
    ok(!!(wrappedWhenBare && (wrappedWhenBare.count === 0 || wrappedWhenBare.visible === false)),
      "wrapped mesh is not drawn while the held chocolate is bare", { wrappedWhenBare });
    setBoxHand(true);
    const wrappedOnly = meshInfo(getPileMeshes().heldChocoBareMesh);
    ok(!!(wrappedOnly && (wrappedOnly.count === 0 || wrappedOnly.visible === false)),
      "bare mesh is not drawn while the held chocolate is wrapped", { bare: wrappedOnly });
  });

  group("bare_stack_material", () => {
    setStackState({ wrapped: false, count: 3, x: 2.2, z: 0.45, seed: 7 });
    const meshes = getPileMeshes();
    ok(!!meshes.stackWrappedMesh && !!meshes.stackBareMesh,
      "getPileMeshes exposes stackWrappedMesh + stackBareMesh");
    eq(objectName(meshes.stackBareMesh), "stackBareMesh", "bare stack InstancedMesh is named stackBareMesh");
    eq(objectName(meshes.stackWrappedMesh), "stackWrappedMesh", "wrapped stack InstancedMesh is named stackWrappedMesh");
    const bare = meshInfo(meshes.stackBareMesh);
    ok(!!(bare && bare.count >= 3), "bare stack mesh draws the 3 bare bits", { bare });
    const size = bare && bare.geometry;
    ok(!!size && Math.abs(size.x - 0.18) <= 0.02 && Math.abs(size.z - 0.095) <= 0.015,
      "bare stack geometry uses CHOCO size (not WRAP)", { size });
    const bareMaterial = bare && bare.material;
    ok(!!(bareMaterial && bareMaterial.hasMap && bareMaterial.mapImage
      && bareMaterial.mapImage.width === 256 && bareMaterial.mapImage.height === 128),
      "bare stack uses the chocolate map (256x128)", { material: bareMaterial });
    const stackMeshes = safe(() => getRigState().stackMeshes, null);
    ok(!!(stackMeshes && stackMeshes.bare && stackMeshes.wrapped),
      "getRigState().stackMeshes reports wrapped+bare counts", { stackMeshes });
    const wrappedMesh = meshInfo(meshes.stackWrappedMesh);
    ok(!!(wrappedMesh && (wrappedMesh.count === 0 || wrappedMesh.visible === false)),
      "wrapped stack mesh not drawn for a bare stack", { wrappedMesh });
    setStackState({ wrapped: true, count: 3, x: 2.2, z: 0.45, seed: 8 });
    const wrappedMeshes = getPileMeshes();
    const wrapped = meshInfo(wrappedMeshes.stackWrappedMesh);
    ok(!!(wrapped && wrapped.count >= 3), "wrapped stack uses the wrapped mesh", { wrapped });
    const wrappedSize = wrapped && wrapped.geometry;
    ok(!!wrappedSize && Math.abs(wrappedSize.x - 0.182) <= 0.02,
      "wrapped stack geometry uses WRAP size", { size: wrappedSize });
  });

  group("rattle_label_sync", () => {
    viewReset({});
    const index = exposedCrateIndex();
    const meshes = getPileMeshes();
    const crateMesh = meshes.crateMesh;
    const labelMesh = meshes.crateLabelMesh;
    const crateBase = instanceMatrixInfo(crateMesh, index);
    const labelBase = instanceMatrixInfo(labelMesh, index);
    ok(!!crateBase && !!labelBase, "crate + label instance matrices readable");
    const baseOffset = { x: labelBase.x - crateBase.x, z: labelBase.z - crateBase.z };
    const started = safe(() => rig.rattlePanelVisual(index, 1, 4), false);
    ok(started === true, "rattlePanelVisual starts a non-final pry shake");
    let movedSamples = 0;
    let badSamples = 0;
    let hiddenSamples = 0;
    const samples = [];
    for (let i = 0; i < 6; i += 1) {
      step(1, 0.03);
      const crateNow = instanceMatrixInfo(crateMesh, index);
      const labelNow = instanceMatrixInfo(labelMesh, index);
      if (!crateNow || !labelNow) continue;
      const crateDelta = Math.hypot(crateNow.x - crateBase.x, crateNow.z - crateBase.z);
      if (crateDelta > 0.0015) movedSamples += 1;
      if (labelNow.hidden) {
        hiddenSamples += 1;
        continue;
      }
      const offsetX = labelNow.x - crateNow.x;
      const offsetZ = labelNow.z - crateNow.z;
      const error = Math.hypot(offsetX - baseOffset.x, offsetZ - baseOffset.z);
      samples.push({ i, crateDelta: round3(crateDelta), error: round3(error), hidden: false });
      if (error > 0.001) badSamples += 1;
    }
    ok(movedSamples >= 2, "the pry shake really moves the crate body", { movedSamples });
    ok(badSamples === 0, "label follows the shaking body (or is hidden during the shake)",
      { badSamples, hiddenSamples, samples });
    stepFor(0.5);
    const crateEnd = instanceMatrixInfo(crateMesh, index);
    const labelEnd = instanceMatrixInfo(labelMesh, index);
    const restored = crateEnd && labelEnd
      && Math.hypot(labelEnd.x - labelBase.x, labelEnd.z - labelBase.z) <= 0.002
      && Math.hypot(crateEnd.x - crateBase.x, crateEnd.z - crateBase.z) <= 0.002;
    ok(!!restored, "crate + label return to their rest pose after the shake (no flicker)",
      { crateEnd, labelEnd });
  });

  group("chocolate_box_closed", () => {
    setClosedTableBox(0);
    step(2);
    const root = tableBoxRoot(0);
    const bodyPivot = namedMesh("tableBoxBodyPivot0");
    const body = namedMesh("tableBoxBody0");
    const lidPivot = namedMesh("tableBoxLidPivot0");
    const lid = namedMesh("tableBoxLid0");
    const liner = namedMesh("tableBoxLiner0");
    const contents = namedMesh("tableBoxChocolates0") || findBoxContents(0);
    ok(!!root, "table box root group tableBox0 exists");
    ok(!!bodyPivot && !!body, "table box has a body pivot + body mesh");
    ok(!!lidPivot && !!lid, "table box has a rear-hinged lid pivot + lid mesh");
    ok(!!liner, "the box contains an inner liner tray mesh (tableBoxLiner0)", { liner: meshInfo(liner) });
    ok(!!contents, "the box has a 60-chocolate contents mesh (tableBoxChocolates0)");
    ok(!!(body && body.visible), "closed box body is visible");
    ok(!!(lid && lid.visible), "closed box lid is visible");
    ok(!!(root && root.visible), "closed box root group is visible");
    ok(!!(body && ancestorChain(body).indexOf(bodyPivot) >= 0),
      "body is a child of tableBoxBodyPivot0", { chain: body ? ancestorChain(body).map(objectName) : null });
    ok(!!(lid && ancestorChain(lid).indexOf(lidPivot) >= 0),
      "lid is a child of tableBoxLidPivot0 (rear hinge)", { chain: lid ? ancestorChain(lid).map(objectName) : null });
    ok(!!(bodyPivot && ancestorChain(bodyPivot).indexOf(root) >= 0),
      "body pivot is a child of the box root group");
    ok(!!(lidPivot && ancestorChain(lidPivot).indexOf(root) >= 0),
      "lid pivot is a child of the box root group");
    const rootPosition = root ? cloneVector(root.position) : null;
    const bodyLocal = body ? cloneVector(body.position) : null;
    const lidPivotLocal = lidPivot ? cloneVector(lidPivot.position) : null;
    const lidLocal = lid ? cloneVector(lid.position) : null;
    ok(!!rootPosition && Math.abs(rootPosition.y - tableTopY()) <= 0.01,
      "box root pivot sits on the table top (front-bottom edge)", { rootPosition, tableTop: tableTopY() });
    approxRange(bodyLocal && bodyLocal.y, 0.14, 0.21, "body local y is BOX.h/2 (pivot at the front-bottom edge)");
    approxRange(bodyLocal && bodyLocal.z, 0.09, 0.13, "body local z is BOX.d/2 (front-bottom edge pivot)");
    approxRange(lidPivotLocal && lidPivotLocal.y, 0.3, 0.4, "lid pivot local y is BOX.h (rear top edge)");
    approxRange(lidPivotLocal && lidPivotLocal.z, 0.17, 0.27, "lid pivot local z is BOX.d (rear edge)");
    approxRange(lidLocal && lidLocal.y, 0.005, 0.03, "lid local y is LID_H/2");
    approxRange(lidLocal && lidLocal.z, -0.16, -0.06, "lid local z is -BOX.d/2 (lid closes towards the front)");
    const bodyBox = worldBox(body);
    const lidBox = worldBox(lid);
    const gap = bodyBox && lidBox ? lidBox.min.y - bodyBox.max.y : null;
    ok(isNum(gap) && Math.abs(gap) <= 0.008, "closed lid sits on the body with no visible gap", { gap, bodyBox, lidBox });
    const capacity = contents && contents.instanceMatrix ? contents.instanceMatrix.count : null;
    eq(capacity, 60, "contents mesh capacity is 60 chocolates");
    const contentsHidden = !contents || contents.visible === false || contents.count === 0;
    ok(contentsHidden, "closed box hides its 60 chocolates", { contents: meshInfo(contents) });
    const contentsMaterialInfo = materialInfo(contents && contents.material);
    const wrappedContents = !!(contentsMaterialInfo
      && (contentsMaterialInfo.name === "wrappedChocolate"
        || (contentsMaterialInfo.hasMap && contentsMaterialInfo.mapImage
          && contentsMaterialInfo.mapImage.width === 128 && contentsMaterialInfo.mapImage.height === 64))
      && !(contentsMaterialInfo.mapImage && contentsMaterialInfo.mapImage.width === 256));
    ok(wrappedContents, "box contents use the wrappedChocolate material (name/map, not chocolate)",
      { material: contentsMaterialInfo });
    const qaBox = (getRigState().tableBoxes || [])[0] || null;
    ok(!!qaBox, "getRigState().tableBoxes exposes the open-top table box facts ");
    if (qaBox) {
      eq(qaBox.openTop, true, "table box body is a real open-top tray");
      eq(qaBox.hasRoof, false, "table box body has no roof / lid-plane face");
      ok(qaBox.contentsBelowLid === true, "closed contents stay below the lid underside");
      ok(isNum(qaBox.contentsTopY) && isNum(qaBox.lidUndersideY)
        && qaBox.contentsTopY <= qaBox.lidUndersideY - 0.003,
        "the contents top layer sits at least 3 mm below the lid underside",
        { contentsTopY: qaBox.contentsTopY, lidUndersideY: qaBox.lidUndersideY });
      approx(qaBox.lidUndersideY, 0.35, 0.01, "lid underside height is BOX.h (0.35)");
      const floor = qaBox.floor || {};
      approx(floor.thickness, 0.02, 0.005, "open-top tray floor is 0.02 m thick");
      approx(floor.walls, 0.016, 0.005, "open-top tray walls are 0.016 m thick");
      eq(qaBox.floating, false, "table box sits on the table (floating:false)");
      eq(qaBox.contentsCap, 60, "table box contents cap is 60");
      ok(Array.isArray(qaBox.contentGrid) && qaBox.contentGrid.join(",") === "3,2,10",
        "contents use the frozen 3x2x10 grid", { contentGrid: qaBox.contentGrid });
      ok(isNum(qaBox.lidOpenDeg) && Math.abs(qaBox.lidOpenDeg) <= 1,
        "closed lid is shut (lidOpenDeg ~ 0)", { lidOpenDeg: qaBox.lidOpenDeg });
      ok(qaBox.linerVisible === true, "inner liner tray is kept inside the open-top body");
    }
    const bodyVertexCount = body && body.geometry && body.geometry.attributes
      && body.geometry.attributes.position ? body.geometry.attributes.position.count : 0;
    ok(bodyVertexCount > 0 && bodyVertexCount % 6 === 0,
      "body geometry is built from complete quads (open-top tray, no lid-plane face)",
      { bodyVertexCount, quads: bodyVertexCount / 6 });
    approxRange(bodyVertexCount / 6, 20, 40, "body geometry is the open-top tray quad count");
  });

  group("chocolate_box_pour", () => {
    setPourScenario(0);
    const started = startPourScene(0);
    ok(started === true, "pourBox(0) starts the closed-table-box pour animation");
    const body = namedMesh("tableBoxBody0");
    const lid = namedMesh("tableBoxLid0");
    const bodyPivot = namedMesh("tableBoxBodyPivot0");
    ok(!!body && !!lid, "pour uses the same body/lid hierarchy");
    const contents = namedMesh("tableBoxChocolates0") || findBoxContents(0);
    ok(!!contents, "the pouring box has its per-slot contents mesh tableBoxChocolates0");
    const capacity = contents && contents.instanceMatrix ? contents.instanceMatrix.count : null;
    eq(capacity, 60, "contents mesh capacity is exactly 60");
    const dt = 1 / 60;
    let contentsAtStart = null;
    let gapMax = 0;
    let minY = Infinity;
    let maxMinY = -Infinity;
    let positionDrift = 0;
    const startPosition = body ? cloneVector(body.position) : null;
    const frames = [];
    let bestPour = null;
    let firstLaunch = null;
    let activeMinY = Infinity;
    for (let i = 0; i < Math.ceil(2.2 / dt); i += 1) {
      step(1, dt);
      const pourNow = safe(() => (rig && typeof rig.getPourState === "function" ? rig.getPourState(0) : null), null);
      if (pourNow && pourNow.pouring) {
        if (!bestPour || (pourNow.launchStartsCount || 0) > (bestPour.launchStartsCount || 0)) bestPour = pourNow;
        if (!firstLaunch && (pourNow.launched || 0) > 0) {
          firstLaunch = {
            at: round3((i + 1) * dt),
            lidOpen: round3(pourNow.lidOpen || 0),
            tilt: round3(pourNow.tilt || 0),
            launched: pourNow.launched,
          };
        }
      }
      const activePieces = instanceWorldPositions(contents, 60);
      for (const piece of activePieces) if (isNum(piece.y)) activeMinY = Math.min(activeMinY, piece.y);
      if (i === 1) {
        contentsAtStart = contents ? { visible: contents.visible, count: contents.count } : null;
        const positions = instancePositions(contents, 60);
        if (positions.length >= 30) {
          const unique = uniqueAxisCounts(positions);
          const counts = [unique.x, unique.y, unique.z].sort((a, b) => a - b);
          ok(counts[0] >= 1 && counts[0] <= 3 && counts[1] >= 2 && counts[1] <= 4 && counts[2] >= 9 && counts[2] <= 11,
            "60 chocolates are laid out in 3x2x10 layers", { unique: counts, active: positions.length });
        }
      }
      const pouring = safe(() => rig.isSlotPouring(0), false);
      const bodyFrame = worldBox(body);
      const lidFrame = worldBox(lid);
      if (bodyFrame) {
        minY = Math.min(minY, bodyFrame.min.y);
        maxMinY = Math.max(maxMinY, bodyFrame.min.y);
        const gap = boxGap(bodyFrame, lidFrame);
        if (isNum(gap)) gapMax = Math.max(gapMax, gap);
        frames.push({ t: round3((i + 1) * dt), pouring, bodyMinY: bodyFrame.min.y, gap: round3(gap) });
      }
      if (body && startPosition) {
        positionDrift = Math.max(positionDrift,
          Math.abs(body.position.x - startPosition.x) + Math.abs(body.position.y - startPosition.y)
          + Math.abs(body.position.z - startPosition.z));
      }
      if (!pouring && i > 4) break;
    }
    ok(!!(contentsAtStart && contentsAtStart.visible && contentsAtStart.count >= 60),
      "pouring reveals 60 chocolates", { contentsAtStart });
    ok(gapMax <= 0.03, "lid stays attached to the body while pouring (no floating lid)", { gapMax });
    ok(minY >= tableTopY() - 0.002, "the tilting body never penetrates the table top",
      { minY: round3(minY), tableTop: tableTopY() });
    ok(maxMinY <= tableTopY() + 0.12, "the body tips around its front-bottom edge (no floating box)",
      { maxMinY: round3(maxMinY), tableTop: tableTopY() });
    ok(!!bodyPivot && positionDrift <= 1e-3,
      "the pour only rotates the body pivot (no world-space slide)", { positionDrift: round3(positionDrift) });
    const stillPouring = safe(() => rig.isSlotPouring(0), false);
    ok(stillPouring === false, "the 1.4 s pour animation completes", { frames: frames.length });
    /* docs/17 §6: lid opens first, every piece launches from its actual interior
     * position transformed by the body pivot, never from the box centre, and
     * nothing passes below the table. */
    ok(!!bestPour, "getPourState(0) exposes the launchStarts pour internals");
    const starts = bestPour && Array.isArray(bestPour.launchStarts) ? bestPour.launchStarts : [];
    eq(starts.length, 60, "all 60 pour pieces record their actual launch start");
    eq(bestPour && bestPour.launchStartsCount, 60, "launchStartsCount reaches 60");
    eq(bestPour && bestPour.launched, 60, "all 60 pieces were launched before the pour ended");
    ok(!!firstLaunch, "the pour records the first launched piece");
    if (firstLaunch) {
      ok(firstLaunch.lidOpen > 0.15, "the lid is already opening when the first piece launches",
        { firstLaunch });
      ok(firstLaunch.tilt <= 0.6, "the first piece launches before the body reaches full tip",
        { firstLaunch });
    }
    const qaPourBox = (getRigState().tableBoxes || [])[0] || null;
    const lidUnderside = qaPourBox && isNum(qaPourBox.lidUndersideY) ? qaPourBox.lidUndersideY : 0.35;
    const bodyWalls = qaPourBox && qaPourBox.floor && isNum(qaPourBox.floor.walls) ? qaPourBox.floor.walls : 0.016;
    const floorThickness = qaPourBox && qaPourBox.floor && isNum(qaPourBox.floor.thickness) ? qaPourBox.floor.thickness : 0.02;
    const boxD = 0.222;
    const boxW = 0.572;
    const wrapW = 0.182;
    const wrapD = 0.097;
    const wrapH = 0.034;
    const slot0 = tableSlots()[0];
    let startsInside = 0;
    let centreStarts = 0;
    let transformedStarts = 0;
    const badStarts = [];
    for (const entry of starts) {
      const local = entry && entry.local ? entry.local : null;
      const worldPoint = entry && entry.world ? entry.world : null;
      if (!local || !worldPoint) continue;
      const xHalf = boxW / 2 - bodyWalls - wrapW / 2;
      const zHalf = boxD / 2 - bodyWalls - wrapD / 2;
      /* The content grid uses a 0.004 m inset slack of its own (pile.js
       * BOX_CONTENT_X/Z): allow that same 4 mm rather than a tighter epsilon. */
      const insideX = Math.abs(Number(local.x)) <= xHalf + 0.004 + 1e-6;
      const insideZ = Math.abs(Number(local.z) - boxD / 2) <= zHalf + 0.004 + 1e-6;
      const aboveFloor = Number(local.y) - wrapH / 2 >= floorThickness - 0.002;
      const belowLid = Number(local.y) + wrapH / 2 <= lidUnderside - 0.003;
      if (insideX && insideZ && aboveFloor && belowLid) startsInside += 1;
      else if (badStarts.length < 6) badStarts.push({ bit: entry.bit, local, insideX, insideZ, aboveFloor, belowLid });
      if (Math.hypot(Number(local.x), Number(local.z) - boxD / 2) > 0.03) centreStarts += 1;
      const tilt = isNum(entry.tilt) ? Number(entry.tilt) : 0;
      const hinge = { x: slot0.x, y: tableTopY(), z: slot0.z - boxD / 2 };
      const rotatedY = Number(local.y) * Math.cos(tilt) - Number(local.z) * Math.sin(tilt);
      const rotatedZ = Number(local.y) * Math.sin(tilt) + Number(local.z) * Math.cos(tilt);
      const matches = Math.abs(Number(worldPoint.x) - (hinge.x + Number(local.x))) <= 0.003
        && Math.abs(Number(worldPoint.y) - (hinge.y + rotatedY)) <= 0.003
        && Math.abs(Number(worldPoint.z) - (hinge.z + rotatedZ)) <= 0.003
        && Number(worldPoint.y) >= tableTopY() - 0.002;
      if (matches) transformedStarts += 1;
      else if (badStarts.length < 6) badStarts.push({ bit: entry.bit, world: worldPoint, tilt, hinge });
    }
    ok(startsInside === 60, "every pour piece starts inside the open-top body walls and below the lid",
      { startsInside, badStarts, firstStarts: starts.slice(0, 3) });
    eq(centreStarts, 60, "no pour piece starts at the box centre");
    ok(transformedStarts === 60,
      "every launch start is the body-pivot transform of the interior rest position (never below table)",
      { transformedStarts, badStarts });
    ok(activeMinY >= tableTopY() - 0.002,
      "no in-flight pour piece passes below the table top",
      { activeMinY: isNum(activeMinY) ? round3(activeMinY) : null, tableTop: tableTopY() });
    const fadeAtEnd = safe(() => {
      const rigState = getRigState();
      return Array.isArray(rigState.emptyBoxFade) ? rigState.emptyBoxFade[0] : null;
    }, null);
    ok(!!fadeAtEnd, "getRigState().emptyBoxFade[slot] tracks the fade state", { fadeAtEnd });
    if (fadeAtEnd) {
      approxRange(fadeAtEnd.durationMs, 400, 600, "empty-box fade duration is 400-600 ms");
      ok(fadeAtEnd.removed === false && fadeAtEnd.active === true,
        "the 500 ms empty-box fade starts right when the pour finishes", { fadeAtEnd });
    }
    stepFor(0.65);
    const fadeAfter = safe(() => {
      const rigState = getRigState();
      return Array.isArray(rigState.emptyBoxFade) ? rigState.emptyBoxFade[0] : null;
    }, null);
    ok(!fadeAfter || fadeAfter.removed === true || fadeAfter.visible === false,
      "empty-box fade reports removed=true / visible=false after +500 ms", { fadeAfter });
  });

  group("empty_box_fade", () => {
    setPourScenario(0);
    ok(startPourScene(0) === true, "pour starts for the empty-box fade test");
    const body = namedMesh("tableBoxBody0");
    const dt = 1 / 60;
    let pourEndedAt = null;
    let removedAt = null;
    let finalFade = null;
    let fadeAtPourEnd = null;
    for (let i = 0; i < Math.ceil(6 / dt); i += 1) {
      step(1, dt);
      const pouring = safe(() => rig.isSlotPouring(0), false);
      if (pourEndedAt === null && !pouring && i > 2) pourEndedAt = (i + 1) * dt;
      const rigState = getRigState();
      const fade = Array.isArray(rigState.emptyBoxFade) ? rigState.emptyBoxFade[0] : null;
      if (fade) {
        finalFade = fade;
        if (pourEndedAt !== null && !fadeAtPourEnd) fadeAtPourEnd = fade;
      }
      if (pourEndedAt !== null && removedAt === null && fade && fade.removed === true) {
        removedAt = (i + 1) * dt;
      }
    }
    ok(pourEndedAt !== null, "the pour animation ends", { pourEndedAt });
    ok(!!finalFade, "getRigState().emptyBoxFade[slot] tracks the fade", { finalFade });
    if (finalFade) {
      approxRange(finalFade.durationMs, 400, 600, "empty-box fade durationMs is 400-600 ms");
      ok(finalFade.removed === true, "empty box reports removed=true after the fade", { finalFade });
      ok(!!fadeAtPourEnd && isNum(fadeAtPourEnd.ageMs) && fadeAtPourEnd.ageMs <= 80,
        "the fade starts right when the pour animation ends", { fadeAtPourEnd });
    }
    const fadeSeconds = pourEndedAt !== null && removedAt !== null ? removedAt - pourEndedAt : null;
    ok(fadeSeconds !== null && fadeSeconds >= 0.35 && fadeSeconds <= 0.85,
      "the empty box disappears ~0.5 s after the pour ends (does not wait for the stack)",
      { fadeSeconds: fadeSeconds === null ? null : round3(fadeSeconds), pourEndedAt, removedAt });
    const finalRig = getRigState();
    ok(!!(finalRig.occluders && finalRig.occluders.emptyBox === 0),
      "occluders.emptyBox is 0 after the fade", { occluders: finalRig.occluders });
    ok(!body || body.visible === false, "the empty box body is hidden",
      { bodyVisible: body ? body.visible : null });
    const interactableBoxes = getInteractables().filter((object) => object && object.userData && object.userData.type === "table-box");
    ok(interactableBoxes.length === 0, "no empty table-box occluder remains pickable",
      { count: interactableBoxes.length });
    const stackProxy = getInteractables().filter((object) => object && object.userData && object.userData.type === "table-stack");
    ok(stackProxy.length >= 1, "the table-stack proxy still picks the occupied slot", { count: stackProxy.length });
    const stackStillFull = safe(() => {
      const stacks = state.data.stacks || [];
      return stacks.some((entry) => entry && Number(entry.slot) === 0 && typeof entry.remaining === "string"
        && entry.remaining.split("").reduce((sum, ch) => sum + ((parseInt(ch, 16) || 0).toString(2).match(/1/g) || []).length, 0) === 60);
    }, false);
    ok(stackStillFull, "the fixed stack is still full when the empty box disappears (no waiting on stack empty)");
    const tableBoxState = safe(() => {
      const rigState = getRigState();
      return Array.isArray(rigState.tableBoxes) ? rigState.tableBoxes[0] : null;
    }, null);
    ok(!!tableBoxState, "getRigState().tableBoxes[slot] reports the box slot state", { tableBoxState });
  });

  group("auto_unwrap_heap", () => {
    /* docs/20 §2/§5: the invisible-player stage 2 no longer OPENS the box or
     * renders its un-poured stash. It POURS the real closed box into a fixed
     * wrapped heap (core.pourBox + boot's rig.pourBox animation) and then
     * unwraps pieces FROM THE HEAP (core.autoUnwrapStackPiece); the magic
     * stage-2 carrier beat starts at event.from (heap top) and flies to the
     * output. The box contents mesh must stay hidden in EVERY auto phase. */
    const drainEvents = () => (state && Array.isArray(state.events) ? state.events.splice(0) : []);
    const seedAuto = () => {
      viewReset({
        challenge: 2,
        nodes: ["t1-tray", "t2-auto-pry", "t2-auto-unwrap"],
        tray: { x: 3.35, z: 0.45, chocolates: 0 },
        table: [{ chocolates: 60, auto: true, open: false }, null, null, null, null],
      });
      state.auto = {
        stage1Acc: 0, unwrapAcc: 0, exportAcc: 0,
        job: { stage: 2, slot: 0, phase: "pour", stackId: -1, waitMs: 0 },
        lastReason: "", completedBoxes: 0,
      };
      step(2);
      drainEvents();
      return state;
    };
    ok(!!seedAuto(), "auto-unwrap heap scenario seeds");
    /* ---- pour phase: box CLOSED, no old auto open-box display, no stash ---- */
    let rigState = getRigState();
    let auto = rigState.autoUnwrap || {};
    ok(auto.present === true && auto.stage === 2, "getRigState().autoUnwrap reports the stage-2 job", { auto });
    eq(auto.phase, "pour", "the automation job starts in the pour phase");
    eq(auto.slot, 0, "the automation job targets table slot 0");
    eq(auto.stackId, -1, "no heap stackId exists before the pour");
    eq(auto.boxMode, "closed", "the auto table box stays CLOSED (old open-box display is gone)");
    eq(auto.boxContentsVisible, false, "the auto box stash is not visible in the pour phase");
    eq(auto.autoBoxContentsVisible, false, "autoBoxContentsVisible is always false (no un-poured stash render)");
    ok(auto.boxClosed === true, "the auto box reports boxClosed:true before the pour");
    eq(auto.heapCount, 0, "heapCount is 0 before the pour");
    ok(auto.heapVisible === false, "heapVisible is false before the pour");
    ok(auto.pourActive === false, "pourActive is false before the pour");
    /* docs/20 §4: flat QA aliases on getRigState() */
    eq(rigState.autoPourPhase, "pour", "flat autoPourPhase alias is 'pour'");
    eq(rigState.autoJobSlot, 0, "flat autoJobSlot alias is 0");
    eq(rigState.autoStackId, -1, "flat autoStackId alias is -1 before the pour");
    eq(rigState.autoBoxContentsVisible, false, "flat autoBoxContentsVisible alias is false");
    eq(rigState.autoBoxMode, "closed", "flat autoBoxMode alias is 'closed'");
    ok(rigState.autoBoxClosed === true, "flat autoBoxClosed alias is true");
    eq(rigState.autoHeapCount, 0, "flat autoHeapCount alias is 0");
    ok(rigState.autoHeapVisible === false, "flat autoHeapVisible alias is false");
    let qaBox = (getRigState().tableBoxes || [])[0] || null;
    ok(!!qaBox, "the auto box is reported in getRigState().tableBoxes");
    if (qaBox) {
      eq(qaBox.mode, "closed", "the auto box mode is 'closed' (the v0.7.5 auto open display is gone)");
      ok(qaBox.autoJob === true, "the table box reports the auto job");
      eq(qaBox.autoPhase, "pour", "the table box reports the pour phase");
      eq(qaBox.autoBoxMode, "closed", "the box QA facts report the closed auto box");
      ok(qaBox.autoBoxClosed === true, "autoBoxClosed is true before the pour");
      eq(qaBox.autoBoxContentsVisible, false, "autoBoxContentsVisible is false in the box QA facts");
      eq(qaBox.contentsVisible, false, "the auto box contents mesh is NOT visible");
      eq(qaBox.contents, 0, "the auto box does not render its un-poured stash");
      eq(qaBox.lidOpenDeg, 0, "the auto box lid never opens for the automation");
      ok(!(qaBox.emptyFade && qaBox.emptyFade.active === true), "no empty-box fade during the pour phase");
    }
    /* the old auto open-box QA path is removed from pile.js */
    ok(!/updateAutoUnwrapBox/.test(pileSource),
      "pile.js no longer has updateAutoUnwrapBox (auto open-box display removed)");
    const status0 = safe(() => (core.automation && core.automation.status ? core.automation.status(state) : null), null);
    const job0 = status0 && status0.job;
    ok(!!job0 && job0.stage === 2 && job0.slot === 0, "core.automation.status reports the stage-2 job", { job0 });
    eq(job0 && job0.phase, "pour", "core automation job phase is 'pour'");
    eq(job0 && job0.stackId, -1, "core automation job stackId is -1 in the pour phase");
    /* ---- the core pour creates the REAL fixed wrapped heap ---- */
    const totalBeforePour = safe(() => core.totalChocolates(state), null);
    const pourResult = safe(() => (core.pourBox ? core.pourBox(state, 0) : null), null);
    ok(!!pourResult && pourResult.ok === true, "core.pourBox pours the auto box (same primitive as the manual pour)",
      { pourResult });
    eq(pourResult && pourResult.slot, 0, "pourBox reports table slot 0");
    eq(pourResult && pourResult.count, 60, "pourBox pours all 60 chocolates");
    ok(Number(pourResult && pourResult.stackId) >= 0, "pourBox creates a fixed heap stackId", { pourResult });
    const stackId = Number(pourResult && pourResult.stackId);
    step(1);
    const pourStacks = getRigState().stacks || [];
    const heap = pourStacks.filter((entry) => Number(entry.stackId) === stackId)[0] || null;
    ok(!!heap && heap.wrapped === true, "the poured fixed heap is a WRAPPED stack", { heap, pourStacks });
    if (heap) {
      eq(heap.slot, 0, "the poured heap uses the original box slot as its data slot");
      approx(heap.x, -2.65, 1e-6, "the poured heap sits at the box slot x (-2.65)");
      approx(heap.z, 0.45, 1e-6, "the poured heap sits at PILE_Z (0.45)");
      eq(heap.count, 60, "the poured heap holds 60 wrapped chocolates");
    }
    eq(Array.isArray(state.data.table) ? state.data.table[0] : "x", null, "the poured table box slot is empty in data");
    const pourEvents = drainEvents();
    const boxPoured = pourEvents.filter((event) => event && event.type === "boxPoured")[0] || null;
    ok(!!boxPoured && boxPoured.slot === 0 && Number(boxPoured.count) === 60,
      "core emits boxPoured {slot:0,count:60}", { boxPoured });
    eq(safe(() => core.totalChocolates(state), null), totalBeforePour, "the pour conserves totalChocolates");
    eq((getRigState().stacks || []).length, 1, "after the pour only the fixed wrapped heap exists");
    /* ---- unwrap phase: the heap is the source; the box is empty/gone ---- */
    state.auto.job = { stage: 2, slot: 0, phase: "unwrap", stackId, waitMs: 0 };
    step(2);
    rigState = getRigState();
    auto = rigState.autoUnwrap || {};
    eq(auto.phase, "unwrap", "the automation job moves to the unwrap phase");
    eq(auto.stackId, stackId, "the job tracks the poured heap stackId");
    ok(auto.boxMode !== "auto", "the poured box is never in the old 'auto' display mode", { boxMode: auto.boxMode });
    eq(auto.boxContentsVisible, false, "the empty poured box does not render contents");
    eq(auto.autoBoxContentsVisible, false, "autoBoxContentsVisible stays false in the unwrap phase");
    eq(auto.heapCount, 60, "the heap reports 60 chocolates");
    ok(auto.heapVisible === true, "the poured heap is visible");
    eq(rigState.autoHeapCount, 60, "flat autoHeapCount alias is 60");
    ok(rigState.autoHeapVisible === true, "flat autoHeapVisible alias is true");
    qaBox = (rigState.tableBoxes || [])[0] || null;
    ok(!!qaBox && qaBox.contentsVisible === false && qaBox.autoBoxContentsVisible === false,
      "the automatically unwrapped box contents are NEVER visible", { qaBox });
    const magicState0 = safe(() => (magic && magic.getState ? magic.getState() : null), null) || {};
    const magicStage2 = magicState0.stage2 || {};
    eq(magicStage2.phase, "unwrap", "magic reports the stage-2 unwrap phase");
    eq(magicStage2.source, "heap", "magic's stage-2 carrier source is the heap");
    ok(!!magicStage2.heap && Number(magicStage2.heap.count) === 60,
      "magic exposes the heap facts (60 pieces)", { heap: magicStage2.heap });
    eq(magicStage2.heap && magicStage2.heap.stackId, stackId, "magic heap stackId matches the poured heap");
    eq(magicStage2.boxContentsVisible, false, "magic reports boxContentsVisible:false");
    eq(magicState0.jobPhase, "unwrap", "magic getState().jobPhase is 'unwrap'");
    eq(magicState0.autoCarrierSource, "heap", "magic getState().autoCarrierSource is 'heap'");
    eq((magicState0.carriers && magicState0.carriers.stage2 && magicState0.carriers.stage2.boxContentsVisible), false,
      "magic carriers.stage2.boxContentsVisible is false");
    /* ---- boot's autoPourBox -> rig.pourBox animation replays the manual pour ---- */
    const pourStarted = safe(() => rig.pourBox(0), false);
    ok(pourStarted === true, "rig.pourBox(slot) starts the pour animation for the auto heap");
    const pourAnim = safe(() => (rig.getPourState ? rig.getPourState(0) : null), null) || {};
    ok(pourAnim.pouring === true && pourAnim.auto === true,
      "the pour animation is the same manual pour, flagged auto", { pourAnim });
    approxRange(pourAnim.duration, 1000, 2000, "the pour animation uses TIMINGS.pourMs (~1400)");
    ok((getRigState().autoUnwrap || {}).pourActive === true,
      "the rig reports pourActive while the pour animation runs");
    /* docs/20 §2.3: pieces may only be visible while the POUR animation itself is
     * driving them ("正在倒出"); every other auto phase must keep the stash hidden. */
    let visibleOutsidePour = false;
    let frames = 0;
    const pourStateNow = () => safe(() => (rig.getPourState ? rig.getPourState(0) : null), null) || {};
    while (pourStateNow().pouring === true && frames < 140) {
      step(1);
      frames += 1;
      const boxNow = (getRigState().tableBoxes || [])[0] || null;
      if (boxNow && boxNow.contentsVisible === true && pourStateNow().pouring !== true) {
        visibleOutsidePour = true;
      }
    }
    eq(visibleOutsidePour, false,
      "outside the pour animation the automation box never renders its un-poured stash");
    step(2);
    const afterPourRig = getRigState();
    const afterPourBox = (afterPourRig.tableBoxes || [])[0] || null;
    if (afterPourBox) {
      eq(afterPourBox.contentsVisible, false, "no box contents remain after the pour animation");
      ok(afterPourBox.bodyVisible === false || afterPourBox.mode === "hidden" || afterPourBox.mode === "empty",
        "the poured box is gone/emptied after the animation",
        { mode: afterPourBox.mode, bodyVisible: afterPourBox.bodyVisible });
    }
    eq((afterPourRig.pouring || []).length, 0, "the pour animation completes");
    ok(Number(afterPourRig.autoHeapCount) === 60 && afterPourRig.autoHeapVisible === true,
      "only the fixed wrapped heap remains visible after the pour");
    /* ---- unwrap from the heap: the real core event drives the magic carrier ---- */
    const u1 = safe(() => (core.autoUnwrapStackPiece ? core.autoUnwrapStackPiece(state, stackId) : null), null);
    ok(!!u1 && u1.ok === true, "core.autoUnwrapStackPiece unwraps one piece from the heap", { u1 });
    eq(u1 && u1.remaining, 59, "the heap shrinks to 59 after one piece");
    ok(!!u1 && u1.output, "the unwrap reports its output target", { output: u1 && u1.output });
    const unwrapEvents = drainEvents();
    const pieceEvent = unwrapEvents.filter((event) => event && event.type === "autoUnwrapPiece")[0] || null;
    ok(!!pieceEvent, "core emits autoUnwrapPiece", { unwrapEvents });
    if (pieceEvent && u1 && u1.output) {
      eq(pieceEvent.slot, 0, "autoUnwrapPiece carries the box slot");
      eq(pieceEvent.stackId, stackId, "autoUnwrapPiece carries the heap stackId");
      eq(pieceEvent.remaining, 59, "autoUnwrapPiece carries the remaining count");
      eq(pieceEvent.foil, 1, "autoUnwrapPiece carries foil:+1");
      ok(!!pieceEvent.from && isNum(pieceEvent.from.y), "autoUnwrapPiece carries the heap-top from point",
        { from: pieceEvent.from });
      ok(!!pieceEvent.from && Number(pieceEvent.from.y) >= tableTopY() + 0.3,
        "autoUnwrapPiece.from is the heap top, above the table", { from: pieceEvent.from });
      eq(pieceEvent.output && pieceEvent.output.kind, u1.output.kind,
        "the event output kind matches the core result");
      magic.update(1 / 60, state, [pieceEvent]);
      const magicState1 = safe(() => (magic.getState ? magic.getState() : null), null) || {};
      const stage2One = magicState1.stage2 || {};
      ok(!!stage2One.carrierFrom && vectorDistance(stage2One.carrierFrom, pieceEvent.from) <= 1e-3,
        "magic's stage-2 carrier beat starts at event.from (the heap top)",
        { carrierFrom: stage2One.carrierFrom, from: pieceEvent.from });
      ok(!!stage2One.carrierTo, "magic's stage-2 carrier beat has the output destination",
        { carrierTo: stage2One.carrierTo });
      const outputStack = u1.output.kind === "stack"
        ? (state.data.stacks || [])[Number(u1.output.stackId)] || null
        : null;
      if (outputStack) {
        approx(stage2One.carrierTo && stage2One.carrierTo.x, outputStack.x, 0.02,
          "the carrier beat ends at the output stack x");
        approx(stage2One.carrierTo && stage2One.carrierTo.z, outputStack.z, 0.02,
          "the carrier beat ends at the output stack z");
        approx(stage2One.carrierTo && stage2One.carrierTo.y, tableTopY() + 0.12, 0.02,
          "the carrier beat ends just above the output stack");
      } else {
        approx(stage2One.carrierTo && stage2One.carrierTo.x, 3.35, 0.2, "the carrier beat ends at the tray x");
        approx(stage2One.carrierTo && stage2One.carrierTo.z, 0.45, 0.2, "the carrier beat ends at the tray z");
      }
      ok(!!stage2One.heap && Number(stage2One.heap.topY) > tableTopY() + 0.3,
        "the carrier heap facts expose the heap top", { heap: stage2One.heap });
      eq(stage2One.lastPieceSource, "heap", "magic records the piece source as the heap");
      eq(stage2One.lastPieceStackId, stackId, "magic records the heap stackId on the piece");
      eq(stage2One.lastPieceSlot, 0, "magic records the box slot on the piece");
    }
    /* ---- the heap shrinks as more autoUnwrapPiece events remove bits ---- */
    step(2);
    const unwrapResults = [];
    for (let tick = 0; tick < 3; tick += 1) {
      const result = safe(() => core.autoUnwrapStackPiece(state, stackId), null);
      unwrapResults.push(result);
      drainEvents();
      step(2);
    }
    eq(unwrapResults.filter((entry) => entry && entry.ok === true).length, 3,
      "three more heap unwraps succeed", { unwrapResults });
    eq(unwrapResults.map((entry) => entry && entry.remaining).join(","), "58,57,56",
      "the heap remaining count drops one per piece", { remaining: unwrapResults.map((entry) => entry && entry.remaining) });
    const rigAfter = getRigState();
    eq(Number(rigAfter.autoHeapCount), 56, "the rig heap facts track the shrinking heap", { heapCount: rigAfter.autoHeapCount });
    const heapStack = (rigAfter.stacks || [])[stackId] || null;
    ok(!!heapStack && Number(heapStack.count) === 56, "the data heap count is 56", { heapStack });
    eq(Number(state.data.foil), 4, "each heap unwrap pays +1 FOIL (4 pieces unwrapped)");
    eq(Number(state.data.chocolatesUnwrapped), 4, "chocolatesUnwrapped counts the 4 automatic pieces");
    eq(Number(state.data.manualUnwrapped), 0, "the automatic heap unwrap never touches manualUnwrapped");
    eq(safe(() => core.totalChocolates(state), null), totalBeforePour, "the heap unwraps conserve totalChocolates");
    ok(!(state.data.golden && state.data.golden.state === "revealed"),
      "no golden wrapper is revealed by the automatic heap unwrap");
    /* ---- emptying the heap deletes it (and the old box stays gone) ---- */
    let guard = 0;
    let lastUnwrap = null;
    while (guard < 70) {
      guard += 1;
      const liveIndex = (state.data.stacks || []).findIndex(
        (entry) => entry && entry.wrapped === true && !Number.isInteger(entry.goldenBit)
      );
      if (liveIndex < 0) break;
      lastUnwrap = safe(() => core.autoUnwrapStackPiece(state, liveIndex), null);
      if (!lastUnwrap || lastUnwrap.ok !== true) break;
      drainEvents();
      step(1);
    }
    ok(!!lastUnwrap && lastUnwrap.emptied === true, "the last heap unwrap reports emptied:true", { lastUnwrap });
    const wrappedLeft = (state.data.stacks || []).filter((entry) => entry && entry.wrapped === true).length;
    eq(wrappedLeft, 0, "the empty wrapped heap is deleted from data.stacks");
    /* the automation job is cleared when its heap is emptied (automation.js
     * cancelJob on the emptied result); the rig facts then reset truthfully. */
    state.auto.job = null;
    step(2);
    const rigEnd = getRigState();
    eq(rigEnd.autoUnwrap && rigEnd.autoUnwrap.present, false,
      "after the heap completes no stage-2 job remains, so autoUnwrap.present is false");
    eq(Number(rigEnd.autoHeapCount), 0, "the rig heap count is 0 after the heap is emptied");
    ok(rigEnd.autoHeapVisible === false, "the empty heap is no longer visible");
    eq(Number(state.data.foil), 60, "all 60 heap pieces paid +1 FOIL");
    eq(Number(state.data.chocolatesUnwrapped), 60, "chocolatesUnwrapped counts all 60 automatic pieces");
    eq(Number(state.data.manualUnwrapped), 0, "manualUnwrapped is still untouched");
    eq(safe(() => core.totalChocolates(state), null), totalBeforePour, "the full heap unwrap conserves totalChocolates");
    /* ---- golden heap protection: only the player's own unwrap reveals it ---- */
    state.data.stacks.push({
      slot: -1, x: 1.2, z: 1.2, seed: 4242,
      remaining: bitsHex(3), wrapped: true, goldenBit: 5,
    });
    const goldenStackId = state.data.stacks.length - 1;
    const foilBeforeGolden = Number(state.data.foil);
    const goldenRemainingBefore = state.data.stacks[goldenStackId].remaining;
    const goldenRefusal = safe(() => core.autoUnwrapStackPiece(state, goldenStackId), null);
    ok(!!goldenRefusal && goldenRefusal.ok === false && goldenRefusal.reason === "golden",
      "a goldenBit heap is refused by the automatic unwrap", { goldenRefusal });
    eq(state.data.stacks[goldenStackId].remaining, goldenRemainingBefore,
      "the golden heap is unchanged by the refusal");
    eq(Number(state.data.foil), foilBeforeGolden, "the refused golden heap pays no FOIL");
  });

  group("layout_7_4", () => {
    const qa = sceneQA();
    ok(!!qa, "scene.getSceneQA() available", { sceneInitError });
    const table = qa && qa.table ? qa.table : {};
    approx(table.length, 7.4, 1e-6, "table length is 7.4 m");
    approx(table.width, 1.6, 1e-6, "table width is 1.6 m");
    approx(table.topY, 0.95, 1e-6, "table top is 0.95 m");
    const rect = table.rect || {};
    approx(rect.minX, -3.3, 1e-6, "table rect minX -3.3");
    approx(rect.maxX, 4.1, 1e-6, "table rect maxX 4.1");
    approx(rect.minZ, -0.2, 1e-6, "table rect minZ -0.2");
    approx(rect.maxZ, 1.4, 1e-6, "table rect maxZ 1.4");
    const centerX = (Number(rect.minX) + Number(rect.maxX)) / 2;
    const centerZ = (Number(rect.minZ) + Number(rect.maxZ)) / 2;
    approx(centerX, 0.4, 1e-6, "table centre x 0.4");
    approx(centerZ, 0.6, 1e-6, "table centre z 0.6");
    const slots = Array.isArray(table.slots) ? table.slots : [];
    eq(slots.length, 5, "five box slots stay on the table");
    const expectedSlots = [[-2.65, 0.95], [-1.6, 0.95], [-0.55, 0.95], [0.5, 0.95], [1.55, 0.95]];
    for (let i = 0; i < expectedSlots.length; i += 1) {
      const slot = slots[i] || {};
      approx(slot.x, expectedSlots[i][0], 1e-6, "box slot " + i + " x");
      approx(slot.z, expectedSlots[i][1], 1e-6, "box slot " + i + " z");
    }
    const tray = table.tray || {};
    approx(tray.x, 3.35, 1e-6, "tray home x 3.35");
    approx(tray.z, 0.45, 1e-6, "tray home z 0.45");
    const worldRect = tableRect() || {};
    approx(worldRect.minX, -3.3, 1e-6, "GW.world.tableRect minX -3.3");
    approx(worldRect.maxX, 4.1, 1e-6, "GW.world.tableRect maxX 4.1");
    ok(!!(world.colliders && world.colliders.length), "table colliders exist");
  });

  group("room_modeling", () => {
    /* docs/22 §4: all-wood plank walls + ONE exposed timber frame (27 instances,
     * 1 draw call). Presentation-only trim: no collider, no interactable, no light.
     * The brick painter/texture is gone; every wall segment samples one
     * continuous 512x512 board canvas at the 2 m tile (10 boards = 0.20 m). */
    const qa = sceneQA() || {};
    const roomQA = qa.room || {};
    const modeling = roomQA.modeling || {};
    const timberQA = modeling.timber || {};
    const room = { width: 15, depth: 10, height: 5 };
    approx(roomQA.width, room.width, 1e-6, "room width stays 15 m");
    approx(roomQA.depth, room.depth, 1e-6, "room depth stays 10 m");
    approx(roomQA.height, room.height, 1e-6, "room height stays 5 m");

    /* -- wall painting: wallPlanks replaces brick (docs/22 §4.1) ---------- */
    const wallTexture = safe(() => MAT.texture("wallPlanks"), null);
    ok(!!wallTexture, "materials.texture('wallPlanks') exists");
    ok(!!(wallTexture && wallTexture.image && Number(wallTexture.image.width) === 512
      && Number(wallTexture.image.height) === 512),
      "wallPlanks is the 512x512 painted tongue-and-groove board texture",
      { image: wallTexture && wallTexture.image ? { w: wallTexture.image.width, h: wallTexture.image.height } : null });
    ok(Array.isArray(materialsPainters) && materialsPainters.indexOf("wallPlanks") >= 0,
      "the wallPlanks painter is registered", { painters: materialsPainters.length });
    ok(Array.isArray(materialsPainters) && materialsPainters.indexOf("brick") < 0,
      "the brick painter is removed", { painters: materialsPainters });
    ok(safe(() => MAT.texture("brick"), null) === null, "materials.texture('brick') resolves to null");
    ok(materialsSource.indexOf("brick") < 0, "materials.js no longer references brick at all");
    const wallMaterial = safe(() => MAT.get("wall"), null);
    const wallMap = wallMaterial && wallMaterial.map ? wallMaterial.map : null;
    ok(!!wallMap, "material 'wall' carries the wallPlanks map");
    ok(!!(wallMap && /^wallPlanks/.test(String(wallMap.name || ""))),
      "material 'wall' map is a wallPlanks clone with a stable name",
      { mapName: wallMap && wallMap.name });
    const wallSideMaterial = safe(() => MAT.get("wallSide"), null);
    ok(!!(wallSideMaterial && wallSideMaterial.map
      && /^wallPlanks/.test(String(wallSideMaterial.map.name || ""))),
      "material 'wallSide' also samples wallPlanks",
      { mapName: wallSideMaterial && wallSideMaterial.map && wallSideMaterial.map.name });
    ok(!findMeshes((object) => object && object.isMesh && object.material && object.material.map
      && /brick/i.test(String(object.material.map.name || ""))).length,
      "no scene material samples a brick texture");

    /* v0.7.8 regression: the wall canvas is repeated (uTotal tiles per wall).
     * A default ClampToEdgeWrapping samples only the first tile and leaves the
     * rest of the wall blank -- the exact visual bug fixed after the first
     * mobile/browser review.  Assert every wall segment's map is RepeatWrapping
     * on both axes. */
    const wrapWallMeshes = findMeshes((object) => object && object.isMesh && object.userData
      && /^wall(?:North|South|East|West)$/.test(String(object.userData.kind || "")));
    eq(wrapWallMeshes.length, 10, "the scene has 10 wall-plane meshes for the wrap check");
    const clampedWallMaps = wrapWallMeshes.filter((mesh) => {
      const map = mesh.material && mesh.material.map;
      return !map || map.wrapS !== THREE.RepeatWrapping || map.wrapT !== THREE.RepeatWrapping;
    });
    eq(clampedWallMaps.length, 0,
      "every wall segment samples the board canvas with RepeatWrapping on both axes (no blank clamped tile)",
      { wallMeshes: wrapWallMeshes.length, clamped: clampedWallMaps.length });

    /* -- frozen room.modeling QA facts ----------------------------------- */
    eq(modeling.wallTexture, "wallPlanks", "room.modeling.wallTexture is wallPlanks");
    eq(modeling.brick, false, "room.modeling reports brick:false");
    eq(modeling.midRail, false, "room.modeling reports midRail:false");
    approx(modeling.plankWidthM, 0.2, 1e-9, "plank width is 0.20 m");
    approx(modeling.tileWidthM, 2, 1e-9, "the wall canvas tiles every 2 m");
    eq(modeling.boardCountPerTile, 10, "10 vertical boards per 2 m tile");
    approx(Number(modeling.plankWidthM) * Number(modeling.boardCountPerTile),
      Number(modeling.tileWidthM), 1e-9, "10 boards x 0.20 m fill the 2 m tile");

    /* -- 10 wall segments with continuous 2 m-tile UV (docs/22 §4.1) ----- */
    const tile = Number(modeling.tileWidthM) || 2;
    const segments = Array.isArray(modeling.wallSegments) ? modeling.wallSegments : [];
    eq(segments.length, 10, "the four walls are 10 segments (N 4 / S 1 / E 4 / W 1)");
    eq(modeling.wallSegmentCount, 10, "room.modeling.wallSegmentCount is 10");
    const kindCounts = { wallNorth: 0, wallSouth: 0, wallEast: 0, wallWest: 0 };
    let uvErrors = 0;
    const uvSamples = [];
    let segmentKindErrors = 0;
    for (const segment of segments) {
      const kind = String(segment.kind || "");
      if (!(kind in kindCounts)) {
        segmentKindErrors += 1;
        continue;
      }
      kindCounts[kind] += 1;
      const width = Number(segment.width);
      const height = Number(segment.height);
      const center = segment.center || {};
      const repeat = segment.repeat || {};
      const offset = segment.offset || {};
      /* The 2 m tile means: u repeat = width/2 and u offset = (left edge +
       * half the wall)/2; v maps the full 5 m wall height to one tile. */
      const totalWidth = kind === "wallNorth" || kind === "wallSouth" ? room.width : room.depth;
      const wantRepeatU = width / tile;
      const wantOffsetU = (Number(center.x) - width / 2 + totalWidth / 2) / tile;
      const wantRepeatV = height / room.height;
      const wantOffsetV = (Number(center.y) - height / 2) / room.height;
      if (Math.abs(Number(repeat.u) - wantRepeatU) > 1e-9
        || Math.abs(Number(offset.u) - wantOffsetU) > 1e-9
        || Math.abs(Number(repeat.v) - wantRepeatV) > 1e-9
        || Math.abs(Number(offset.v) - wantOffsetV) > 1e-9) {
        uvErrors += 1;
        if (uvSamples.length < 4) {
          uvSamples.push({ kind, width, height, center, repeat, offset });
        }
      }
      if (Number(segment.tileWidthM) !== tile || segment.continuous !== true) {
        uvErrors += 1;
      }
    }
    eq(segmentKindErrors, 0, "every wall UV segment carries a known wall kind", { kindCounts });
    eq(kindCounts.wallNorth, 4, "north wall is 4 segments around the main window");
    eq(kindCounts.wallSouth, 1, "south wall is 1 plain segment");
    eq(kindCounts.wallEast, 4, "east wall is 4 segments around the cargo portal");
    eq(kindCounts.wallWest, 1, "west wall is 1 plain segment");
    eq(uvErrors, 0,
      "every wall segment maps the board canvas continuously at the 2 m tile (affine u/v in world space; no stretching around openings)",
      { uvSamples, segments: segments.length });
    /* Segments above/below an opening must keep identical horizontal UVs so the
     * vertical board seams line up across the hole. */
    let seamErrors = 0;
    for (const a of segments) {
      for (const b of segments) {
        if (a === b || a.kind !== b.kind) continue;
        const acx = Number((a.center || {}).x);
        const bcx = Number((b.center || {}).x);
        const acy = Number((a.center || {}).y);
        const bcy = Number((b.center || {}).y);
        if (Math.abs(acx - bcx) <= 1e-9 && Math.abs(acy - bcy) > 1e-9) {
          if (Math.abs(Number(a.repeat.u) - Number(b.repeat.u)) > 1e-9
            || Math.abs(Number(a.offset.u) - Number(b.offset.u)) > 1e-9) {
            seamErrors += 1;
          }
        }
      }
    }
    eq(seamErrors, 0, "segments above/below an opening keep identical horizontal UVs (board seams line up)");
    const wallMeshes = findMeshes((object) => object && object.isMesh && object.userData
      && /^wall(North|South|East|West)$/.test(String(object.userData.kind || "")));
    eq(wallMeshes.length, 10, "10 wall meshes with wall-kind userData are in the scene graph");
    const badWallMaps = wallMeshes.filter((mesh) => !(mesh.material && mesh.material.map
      && mesh.material.map.name === "wallPlanks"));
    eq(badWallMaps.length, 0, "all 10 wall segments sample the wallPlanks canvas clone",
      { names: wallMeshes.map((mesh) => objectName(mesh)), bad: badWallMaps.length });

    /* -- ONE exposed timber frame (docs/22 §4.2) -------------------------- */
    const timber = namedMesh("roomTimber");
    ok(!!timber, "ONE roomTimber InstancedMesh exists");
    ok(!!(timber && timber.isInstancedMesh), "roomTimber is an InstancedMesh");
    eq(timber && timber.instanceMatrix ? timber.instanceMatrix.count : -1, 27,
      "roomTimber instance capacity is 27");
    eq(timber && timber.count, 27, "roomTimber draws 27 instances");
    const timberInfo = meshInfo(timber);
    ok(!!(timberInfo && timberInfo.material && /woodDark/.test(String(timberInfo.material.mapName || ""))),
      "roomTimber uses the woodDark wood material", { material: timberInfo && timberInfo.material });
    eq(timber && timber.userData ? timber.userData.kind : null, "roomTimber",
      "roomTimber carries userData.kind 'roomTimber'");
    eq(timber && timber.userData ? timber.userData.material : null, "woodDark",
      "roomTimber userData material is woodDark");
    const roles = (timber && timber.userData && timber.userData.roles) || {};
    eq(roles.posts, 17, "roomTimber role counts 17 exposed posts");
    eq(roles.headBeams, 4, "roomTimber role counts 4 head beams");
    eq(roles.baseboards, 6, "roomTimber role counts 6 baseboard segments");
    eq(timberQA.counts && timberQA.counts.posts, 17, "room.modeling timber counts 17 posts");
    eq(timberQA.counts && timberQA.counts.headBeams, 4, "room.modeling timber counts 4 head beams");
    eq(timberQA.counts && timberQA.counts.baseboards, 6, "room.modeling timber counts 6 baseboards");
    eq(timberQA.instances, 27, "room.modeling reports 27 timber instances");
    eq(timberQA.capacity, 27, "room.modeling reports capacity 27");
    eq(timberQA.drawCalls, 1, "the whole exposed timber frame is ONE draw call");
    eq(timberQA.triangles, 27 * 12, "27 unit boxes = 324 timber triangles");
    eq(timberQA.triangles, 324, "324 timber triangles");
    approx(timberQA.insetM, 0.005, 1e-9, "timber is inset 0.005 m off the wall planes");
    eq(timberQA.raycast, "noop", "roomTimber.raycast is a no-op");
    eq(timberQA.pickable, false, "roomTimber is not pickable");
    eq(timberQA.colliders, 0, "roomTimber adds no walk collider");
    eq(timberQA.interactables, 0, "roomTimber adds no interactable");

    /* -- geometry: unit box, six outward normals, wind with the normals -- */
    const timberGeometry = timber && timber.geometry;
    const timberSize = geometrySize(timberGeometry);
    ok(!!timberSize && Math.abs(timberSize.x - 1) <= 1e-3 && Math.abs(timberSize.y - 1) <= 1e-3
      && Math.abs(timberSize.z - 1) <= 1e-3,
      "roomTimber geometry is a unit box (instance matrices carry the member sizes)", { timberSize });
    const timberNormals = geometryNormalStats(timberGeometry);
    ok(!!timberNormals && timberNormals.uniqueNormals === 6 && hasAllSixAxes(timberNormals),
      "roomTimber has all six outward face normals", timberNormals);
    eq(timberNormals && timberNormals.nan, 0, "roomTimber normals are finite (no NaN)");
    eq(timberNormals && timberNormals.windingMismatch, 0,
      "roomTimber triangles wind outward so FrontSide renders the stored normals");
    eq(timberNormals && timberNormals.triangles, 12, "the unit-box timber geometry is 12 triangles");

    /* -- docs/22 §4.2 member spec: 17 posts + 4 head beams + 6 baseboards - */
    const halfW = room.width / 2;
    const halfD = room.depth / 2;
    const inset = 0.005;
    const postDepth = 0.10;
    const expectedPosts = [];
    for (const x of [-6.95, -1.2, 3.85, 6.95]) {
      expectedPosts.push({ wall: "north", x, y: 4.85 / 2, z: halfD - inset - postDepth / 2,
        sx: 0.16, sy: 4.85, sz: 0.10 });
    }
    for (const x of [-6.95, -3.9, -0.9, 2.4, 3.95]) {
      expectedPosts.push({ wall: "south", x, y: 4.85 / 2, z: -halfD + inset + postDepth / 2,
        sx: 0.16, sy: 4.85, sz: 0.10 });
    }
    for (const z of [-4.2, -1.6, 2.2, 4.2]) {
      expectedPosts.push({ wall: "east", x: halfW - inset - postDepth / 2, y: 4.85 / 2, z,
        sx: 0.10, sy: 4.85, sz: 0.16 });
    }
    for (const z of [-4.2, -1.6, 1.2, 4.2]) {
      expectedPosts.push({ wall: "west", x: -halfW + inset + postDepth / 2, y: 4.85 / 2, z,
        sx: 0.10, sy: 4.85, sz: 0.16 });
    }
    const beamZ = halfD - inset - 0.10 / 2;
    const beamX = halfW - inset - 0.10 / 2;
    const expectedBeams = [
      { wall: "north", x: 0, y: 4.77, z: beamZ, sx: room.width, sy: 0.16, sz: 0.10 },
      { wall: "south", x: 0, y: 4.77, z: -beamZ, sx: room.width, sy: 0.16, sz: 0.10 },
      { wall: "east", x: beamX, y: 4.77, z: 0, sx: 0.10, sy: 0.16, sz: room.depth },
      { wall: "west", x: -beamX, y: 4.77, z: 0, sx: 0.10, sy: 0.16, sz: room.depth },
    ];
    const baseZ = halfD - inset - 0.03 / 2;
    const baseX = halfW - inset - 0.03 / 2;
    const expectedBaseboards = [
      { wall: "north", x: 0, y: 0.07, z: baseZ, sx: room.width, sy: 0.14, sz: 0.03 },
      { wall: "south", x: (-halfW + 4.2) / 2, y: 0.07, z: -baseZ, sx: 4.2 + halfW, sy: 0.14, sz: 0.03 },
      { wall: "south", x: (5.4 + halfW) / 2, y: 0.07, z: -baseZ, sx: halfW - 5.4, sy: 0.14, sz: 0.03 },
      { wall: "east", x: baseX, y: 0.07, z: -halfD / 2, sx: 0.03, sy: 0.14, sz: halfD },
      { wall: "east", x: baseX, y: 0.07, z: (1.2 + halfD) / 2, sx: 0.03, sy: 0.14, sz: halfD - 1.2 },
      { wall: "west", x: -baseX, y: 0.07, z: 0, sx: 0.03, sy: 0.14, sz: room.depth },
    ];
    const expectedMembers = expectedPosts.map((entry) => Object.assign({ role: "post" }, entry))
      .concat(expectedBeams.map((entry) => Object.assign({ role: "headBeam" }, entry)))
      .concat(expectedBaseboards.map((entry) => Object.assign({ role: "baseboard" }, entry)));
    eq(expectedPosts.length, 17, "docs/22 §4.2 spec defines 17 exposed posts");
    eq(expectedBeams.length, 4, "docs/22 §4.2 spec defines 4 head beams");
    eq(expectedBaseboards.length, 6, "docs/22 §4.2 spec defines 6 baseboard segments");
    eq(expectedMembers.length, 27, "docs/22 §4.2 spec defines 27 timber members");
    const matrix = new THREE.Matrix4();
    const unitBox = new THREE.Box3(new THREE.Vector3(-0.5, -0.5, -0.5),
      new THREE.Vector3(0.5, 0.5, 0.5));
    const scale = new THREE.Vector3();
    const quaternion = new THREE.Quaternion();
    const position = new THREE.Vector3();
    const used = expectedMembers.map(() => false);
    const timberBoxes = [];
    const unmatched = [];
    let memberMatchErrors = 0;
    let insideProblems = 0;
    let insetProblems = 0;
    const measuredBounds = new THREE.Box3();
    measuredBounds.makeEmpty();
    for (let i = 0; i < 27; i += 1) {
      timber.getMatrixAt(i, matrix);
      matrix.decompose(position, quaternion, scale);
      const info = instanceMatrixInfo(timber, i);
      timberBoxes.push(unitBox.clone().applyMatrix4(matrix));
      measuredBounds.union(timberBoxes[i]);
      const box = timberBoxes[i];
      if (box.min.x < -halfW - 1e-3 || box.max.x > halfW + 1e-3
        || box.min.z < -halfD - 1e-3 || box.max.z > halfD + 1e-3
        || box.min.y < -1e-3 || box.max.y > room.height + 1e-3) {
        insideProblems += 1;
      }
      const touchesX = Math.abs(Math.max(Math.abs(box.min.x), Math.abs(box.max.x))
        - (halfW - inset)) <= 1e-3;
      const touchesZ = Math.abs(Math.max(Math.abs(box.min.z), Math.abs(box.max.z))
        - (halfD - inset)) <= 1e-3;
      if (!touchesX && !touchesZ) insetProblems += 1;
      let found = -1;
      for (let e = 0; e < expectedMembers.length; e += 1) {
        if (used[e]) continue;
        const want = expectedMembers[e];
        if (Math.abs(Number(info.x) - want.x) <= 1e-3
          && Math.abs(Number(info.y) - want.y) <= 1e-3
          && Math.abs(Number(info.z) - want.z) <= 1e-3
          && Math.abs(scale.x - want.sx) <= 1e-3
          && Math.abs(scale.y - want.sy) <= 1e-3
          && Math.abs(scale.z - want.sz) <= 1e-3) {
          found = e;
          break;
        }
      }
      if (found < 0) {
        memberMatchErrors += 1;
        if (unmatched.length < 4) unmatched.push({ index: i, info, scale: cloneVector(scale) });
      } else {
        used[found] = true;
      }
    }
    eq(memberMatchErrors, 0,
      "all 27 timber instances match the docs/22 §4.2 post / head-beam / baseboard spec (positions + sizes)",
      { unmatched });
    eq(used.filter(Boolean).length, 27,
      "the 27 instances are one-to-one with 17 posts + 4 head beams + 6 baseboards");
    eq(insideProblems, 0, "every timber AABB stays inside the 15x10x5 room");
    eq(insetProblems, 0, "every timber member finishes 0.005 m inside a wall plane (never coplanar)");
    ok(timberQA.bounds !== null && timberQA.bounds !== undefined, "room.modeling exposes the measured timber bounds");
    if (timberQA.bounds) {
      approx(timberQA.bounds.min.x, measuredBounds.min.x, 1e-6, "timber bounds min.x");
      approx(timberQA.bounds.max.x, measuredBounds.max.x, 1e-6, "timber bounds max.x");
      approx(timberQA.bounds.min.y, measuredBounds.min.y, 1e-6, "timber bounds min.y");
      approx(timberQA.bounds.max.y, measuredBounds.max.y, 1e-6, "timber bounds max.y");
      approx(timberQA.bounds.min.z, measuredBounds.min.z, 1e-6, "timber bounds min.z");
      approx(timberQA.bounds.max.z, measuredBounds.max.z, 1e-6, "timber bounds max.z");
    }
    approx(measuredBounds.min.x, -halfW, 1e-3,
      "north/south head beams span the full 15 m width, butting the side walls at the corners");
    approx(measuredBounds.max.x, halfW, 1e-3,
      "north/south head beams reach the east corner wall plane");
    approx(measuredBounds.min.z, -halfD, 1e-3,
      "east/west head beams span the full 10 m depth, butting the end walls at the corners");
    approx(measuredBounds.max.z, halfD, 1e-3,
      "east/west head beams reach the north corner wall plane");
    approx(measuredBounds.min.y, 0, 1e-3, "baseboards start at the floor");
    approx(measuredBounds.max.y, 4.85, 1e-3, "posts/head beams top out at 4.85 m");

    /* -- AABB avoidance (docs/22 §4.2/§10) ------------------------------- */
    /* The 8 riveted steel columns are measured from their real InstancedMesh. */
    const columnMesh = findMeshes((object) => {
      if (!object || !object.isInstancedMesh || object.count !== 8) return false;
      const size = geometrySize(object.geometry);
      return !!size && Math.abs(size.x - 0.2) <= 1e-6
        && Math.abs(size.y - (room.height - 0.2)) <= 1e-6
        && Math.abs(size.z - 0.2) <= 1e-6;
    })[0] || null;
    ok(!!columnMesh, "the 8 riveted steel wall columns are still in the scene");
    const columnBoxes = [];
    if (columnMesh) {
      for (let i = 0; i < 8; i += 1) {
        const column = instanceMatrixInfo(columnMesh, i);
        if (!column) continue;
        columnBoxes.push({
          min: { x: column.x - 0.1, y: column.y - (room.height - 0.2) / 2, z: column.z - 0.1 },
          max: { x: column.x + 0.1, y: column.y + (room.height - 0.2) / 2, z: column.z + 0.1 },
        });
      }
    }
    eq(columnBoxes.length, 8, "all 8 steel columns are measured for the avoidance test");
    const layout = TUNING.layout || {};
    const anchors = layout.anchors || {};
    const windowCfg = layout.window || {};
    const doorCfg = layout.door || {};
    const hatchCfg = (layout.conveyor && layout.conveyor.hatch) || {};
    const techBoard = anchors.techBoard || {};
    const noticeBoard = anchors.noticeBoard || {};
    const boxAround = (x, y, z, sx, sy, sz) => ({
      min: { x: x - sx / 2, y: y - sy / 2, z: z - sz / 2 },
      max: { x: x + sx / 2, y: y + sy / 2, z: z + sz / 2 },
    });
    const blockers = {
      northWindow: boxAround(Number(windowCfg.x), Number(windowCfg.y), room.depth / 2,
        Number(windowCfg.width), Number(windowCfg.height), 0.26),
      techBoard: boxAround(Number(techBoard.x), Number(techBoard.y), Number(techBoard.z),
        Number(techBoard.width), Number(techBoard.height), 0.12),
      clipboard: {
        min: { x: -0.15, y: 1.78, z: room.depth / 2 - 0.12 },
        max: { x: 0.31, y: 2.12, z: room.depth / 2 },
      },
      eastPortal: {
        min: { x: 7.30, y: 0.84, z: Number(hatchCfg.z) - Number(hatchCfg.width) / 2 - 0.42 },
        max: { x: 7.63, y: 2.98, z: Number(hatchCfg.z) + Number(hatchCfg.width) / 2 + 0.42 },
      },
      southDoor: {
        min: { x: 4.2, y: 0, z: -room.depth / 2 },
        max: { x: 5.4, y: 2.75, z: -room.depth / 2 + 0.18 },
      },
      noticeBoard: boxAround(Number(noticeBoard.x), Number(noticeBoard.y), Number(noticeBoard.z),
        Number(noticeBoard.width), Number(noticeBoard.height), 0.12),
      northPipe: {
        min: { x: -room.width / 2 + 0.25, y: 4.855, z: room.depth / 2 - 0.115 },
        max: { x: room.width / 2 - 0.25, y: 4.945, z: room.depth / 2 - 0.025 },
      },
    };
    const overlaps = (a, b) => a.min.x < b.max.x - 1e-6 && a.max.x > b.min.x + 1e-6
      && a.min.y < b.max.y - 1e-6 && a.max.y > b.min.y + 1e-6
      && a.min.z < b.max.z - 1e-6 && a.max.z > b.min.z + 1e-6;
    const postBoxes = timberBoxes.slice(0, 17);
    const beamBoxes = timberBoxes.slice(17, 21);
    const baseboardBoxes = timberBoxes.slice(21, 27);
    eq(postBoxes.length + beamBoxes.length + baseboardBoxes.length, 27,
      "timber instance order is posts / head beams / baseboards");
    const postHits = [];
    for (let i = 0; i < postBoxes.length; i += 1) {
      for (const blockerName of Object.keys(blockers)) {
        if (overlaps(postBoxes[i], blockers[blockerName])) postHits.push({ post: i, blocker: blockerName });
      }
      for (let c = 0; c < columnBoxes.length; c += 1) {
        if (overlaps(postBoxes[i], columnBoxes[c])) postHits.push({ post: i, blocker: "steelColumn" + c });
      }
    }
    eq(postHits.length, 0,
      "no exposed post intersects the north window / tech board / clipboard / east portal / south door / notice board / pipe2 / 8 steel columns",
      { hits: postHits.slice(0, 8) });
    /* Head beams frame INTO the steel columns (intended joinery) but must still
     * keep every other blocker clear; baseboards pass behind the column backs. */
    const memberHits = [];
    for (const entry of [["headBeam", beamBoxes], ["baseboard", baseboardBoxes]]) {
      for (let i = 0; i < entry[1].length; i += 1) {
        for (const blockerName of Object.keys(blockers)) {
          if (overlaps(entry[1][i], blockers[blockerName])) {
            memberHits.push({ role: entry[0], index: i, blocker: blockerName });
          }
        }
      }
    }
    eq(memberHits.length, 0,
      "head beams/baseboards keep the window/boards/portal/door/pipe clear (steel-column framing is intended joinery)",
      { hits: memberHits.slice(0, 8) });

    /* -- presentation-only: no collider / interactable / light / pick ------ */
    const colliderKinds = safe(() => (Array.isArray(world.colliders) ? world.colliders : [])
      .map((collider) => (collider && collider.kind) || ""), []);
    const colliderKindCounts = colliderKinds.reduce((counts, kind) => {
      counts[kind] = (counts[kind] || 0) + 1;
      return counts;
    }, {});
    eq(qa.colliders && qa.colliders.count, 51,
      "walk colliders are unchanged from v0.7.7 (1 table + 50 crates), no timber collider");
    eq(qa.colliders && qa.colliders.table, 1, "the one table collider is still there");
    eq(qa.colliders && qa.colliders.belt, 0, "the deleted belt still contributes no collider");
    eq(colliderKindCounts.table, 1, "exactly one 'table' walk collider");
    eq(colliderKindCounts.crate, 50, "the 50 crate walk colliders are unchanged");
    ok(!colliderKinds.some((kind) => /timber|roomTimber|tableBase|tableSteel/i.test(kind)),
      "no timber / steel-base walk collider was added", { colliderKinds });
    const hatchTargets = safe(() => (typeof world.getHatchInteractables === "function"
      ? world.getHatchInteractables() : []), []) || [];
    ok(hatchTargets.indexOf(timber) < 0, "roomTimber is not an east-window raycast target");
    const rigTargets = getInteractables() || [];
    ok(rigTargets.indexOf(timber) < 0, "roomTimber is not a rig interactable");
    ok(raycastFirst([timber], { x: 0, y: 1.5, z: 0 }, { x: 0, y: 1.5, z: halfD - 0.002 }) === null,
      "roomTimber.raycast is a no-op (a crosshair ray never hits the timber frame)");
    const lightCount = findMeshes((object) => object && object.isLight === true).length;
    eq(lightCount, 2, "the room keeps exactly the two original lights (no new light for the timber frame)");
  });

  group("table_base", () => {
    /* docs/22 §5.2: ONE tableSteel InstancedMesh (38 instances, 1 draw call)
     * carries the steel H-frame / 6-leg base; the tabletop is unchanged and the
     * steel base is trim (no collider, no pick target). */
    const qa = sceneQA() || {};
    const table = qa.table || {};
    const base = table.base || {};
    const steel = namedMesh("tableSteel");
    ok(!!steel, "ONE tableSteel InstancedMesh exists");
    ok(!!(steel && steel.isInstancedMesh), "tableSteel is an InstancedMesh");
    eq(steel && steel.instanceMatrix ? steel.instanceMatrix.count : -1, 38,
      "tableSteel instance capacity is 38");
    eq(steel && steel.count, 38, "tableSteel draws 38 instances");
    const steelInfo = meshInfo(steel);
    ok(!!(steelInfo && steelInfo.material && /steel/.test(String(steelInfo.material.mapName || ""))),
      "tableSteel uses the steel material", { material: steelInfo && steelInfo.material });
    eq(steel && steel.userData ? steel.userData.kind : null, "tableBase",
      "tableSteel carries userData.kind 'tableBase'");
    eq(steel && steel.userData ? steel.userData.material : null, "steel",
      "tableSteel userData material is steel");
    eq(base.name, "tableSteel", "table.base reports name tableSteel");
    eq(base.kind, "tableBase", "table.base reports kind tableBase");
    eq(base.material, "steel", "table.base reports material steel");
    eq(base.instances, 38, "table.base reports 38 instances");
    eq(base.capacity, 38, "table.base reports capacity 38");
    eq(base.drawCalls, 1, "the steel H-frame base is ONE draw call");
    eq(base.triangles, 38 * 12, "38 unit boxes = 456 steel-base triangles");
    eq(base.longEdges, 2, "table.base reports 2 long edgings");
    eq(base.endEdges, 2, "table.base reports 2 end edgings");
    eq(base.legs, 6, "table.base reports 6 legs");
    eq(base.feet, 6, "table.base reports 6 foot plates");
    eq(base.aprons, 2, "table.base reports 2 long aprons");
    eq(base.crossBeams, 3, "table.base reports 3 H-frame upper cross beams");
    eq(base.lowStretchers, 3, "table.base reports 3 low stretchers");
    eq(base.longLowerRails, 2, "table.base reports 2 long lower rails");
    eq(base.braces, 12, "table.base reports 12 diagonal braces");
    eq(base.raycast, "noop", "tableSteel.raycast is a no-op");
    eq(base.pickable, false, "tableSteel is not pickable");
    eq(base.colliders, 0, "tableSteel adds no walk collider");
    eq(base.withinFootprint, true, "table.base reports withinFootprint:true");
    eq(base.measuredWithinFootprint, true, "the measured steel-base AABBs are within the footprint");

    /* -- geometry: unit box, six outward normals, wind with the normals -- */
    const steelGeometry = steel && steel.geometry;
    const steelSize = geometrySize(steelGeometry);
    ok(!!steelSize && Math.abs(steelSize.x - 1) <= 1e-3 && Math.abs(steelSize.y - 1) <= 1e-3
      && Math.abs(steelSize.z - 1) <= 1e-3,
      "tableSteel geometry is a unit box (instance matrices carry the member sizes)", { steelSize });
    const steelNormals = geometryNormalStats(steelGeometry);
    ok(!!steelNormals && steelNormals.uniqueNormals === 6 && hasAllSixAxes(steelNormals),
      "tableSteel has all six outward face normals", steelNormals);
    eq(steelNormals && steelNormals.nan, 0, "tableSteel normals are finite (no NaN)");
    eq(steelNormals && steelNormals.windingMismatch, 0,
      "tableSteel triangles wind outward so FrontSide renders the stored normals");
    eq(steelNormals && steelNormals.triangles, 12, "the unit-box steel geometry is 12 triangles");

    /* -- docs/22 §5.2 member classification by decomposed matrix --------- */
    const spec = [
      { role: "longEdge", count: 2, size: [7.4, 0.065, 0.05], rotated: false },
      { role: "endEdge", count: 2, size: [0.05, 0.065, 1.6], rotated: false },
      { role: "leg", count: 6, size: [0.12, 0.9, 0.12], rotated: false },
      { role: "foot", count: 6, size: [0.18, 0.03, 0.18], rotated: false },
      { role: "apron", count: 2, size: [7.0, 0.16, 0.10], rotated: false },
      { role: "crossBeam", count: 3, size: [0.10, 0.14, 1.22], rotated: false },
      { role: "lowStretcher", count: 3, size: [0.08, 0.10, 1.10], rotated: false },
      { role: "longLowerRail", count: 2, size: [7.0, 0.10, 0.08], rotated: false },
      { role: "brace", count: 12, size: [0.05, 0.05, 0.58], rotated: true },
    ];
    eq(spec.reduce((sum, entry) => sum + entry.count, 0), 38,
      "the docs/22 §5.2 member counts sum to 38 instances");
    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3();
    const quaternion = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    const unitBox = new THREE.Box3(new THREE.Vector3(-0.5, -0.5, -0.5),
      new THREE.Vector3(0.5, 0.5, 0.5));
    const counts = Object.create(null);
    for (const entry of spec) counts[entry.role] = 0;
    const braceRotations = [];
    const classified = [];
    let classifyErrors = 0;
    let footprintProblems = 0;
    const footprintBad = [];
    const measuredBounds = new THREE.Box3();
    measuredBounds.makeEmpty();
    for (let i = 0; i < 38; i += 1) {
      steel.getMatrixAt(i, matrix);
      matrix.decompose(position, quaternion, scale);
      const euler = new THREE.Euler().setFromQuaternion(quaternion, "XYZ");
      const rx = Number(euler.x);
      const box = unitBox.clone().applyMatrix4(matrix);
      measuredBounds.union(box);
      if (box.min.x < -3.3 - 1e-6 || box.max.x > 4.1 + 1e-6
        || box.min.z < -0.2 - 1e-6 || box.max.z > 1.4 + 1e-6) {
        footprintProblems += 1;
        if (footprintBad.length < 8) {
          footprintBad.push({
            index: i,
            box: {
              min: { x: box.min.x, y: box.min.y, z: box.min.z },
              max: { x: box.max.x, y: box.max.y, z: box.max.z },
            },
            scale: { x: round3(scale.x), y: round3(scale.y), z: round3(scale.z) },
            rx: round3(rx),
          });
        }
      }
      let matched = null;
      for (const entry of spec) {
        if (Math.abs(scale.x - entry.size[0]) <= 1e-3
          && Math.abs(scale.y - entry.size[1]) <= 1e-3
          && Math.abs(scale.z - entry.size[2]) <= 1e-3
          && (entry.rotated ? Math.abs(rx) > 1e-3 : Math.abs(rx) <= 1e-3)) {
          matched = entry.role;
          break;
        }
      }
      if (!matched) {
        classifyErrors += 1;
      } else {
        counts[matched] += 1;
        if (matched === "brace") braceRotations.push(round3(rx));
      }
      classified.push({ index: i, role: matched, rx: round3(rx),
        scale: { x: round3(scale.x), y: round3(scale.y), z: round3(scale.z) } });
    }
    eq(classifyErrors, 0,
      "every one of the 38 steel instances decomposes to a docs/22 §5.2 member size",
      { classified: classified.filter((entry) => !entry.role).slice(0, 6) });
    for (const entry of spec) {
      eq(counts[entry.role], entry.count,
        "tableSteel has " + entry.count + " " + entry.role + " instance(s)");
    }
    eq(braceRotations.length, 12, "12 diagonal braces have a non-zero rx rotation");
    ok(braceRotations.every((rx) => Math.abs(Math.abs(rx) - 0.993) <= 1e-3),
      "the 12 braces are rotated rx = +/-0.993 rad (X pattern)", { braceRotations: braceRotations.slice(0, 12) });
    const plus = braceRotations.filter((rx) => Math.abs(rx - 0.993) <= 1e-3).length;
    const minus = braceRotations.filter((rx) => Math.abs(rx + 0.993) <= 1e-3).length;
    eq(plus, 6, "six braces lean one way (rx = +0.993)");
    eq(minus, 6, "six braces lean the other way (rx = -0.993)");
    ok(footprintProblems === 0,
      "all 38 steel-base instance AABBs are inside the table footprint x[-3.3,4.1] / z[-0.2,1.4]",
      { footprintProblems, footprintBad });
    ok(base.bounds !== null && base.bounds !== undefined, "table.base exposes the measured steel bounds");
    if (base.bounds) {
      approx(base.bounds.min.x, measuredBounds.min.x, 1e-6, "steel bounds min.x");
      approx(base.bounds.max.x, measuredBounds.max.x, 1e-6, "steel bounds max.x");
      approx(base.bounds.min.y, measuredBounds.min.y, 1e-6, "steel bounds min.y");
      approx(base.bounds.max.y, measuredBounds.max.y, 1e-6, "steel bounds max.y");
      approx(base.bounds.min.z, measuredBounds.min.z, 1e-6, "steel bounds min.z");
      approx(base.bounds.max.z, measuredBounds.max.z, 1e-6, "steel bounds max.z");
    }
    approx(measuredBounds.min.x, -3.3, 1e-3, "the long edging reaches the footprint min x -3.3");
    approx(measuredBounds.max.x, 4.1, 1e-3, "the long edging reaches the footprint max x 4.1");
    approx(measuredBounds.min.z, -0.2, 1e-3, "the long edging reaches the footprint min z -0.2");
    approx(measuredBounds.max.z, 1.4, 1e-3, "the long edging reaches the footprint max z 1.4");

    /* -- QA sizes / layout match the frozen spec -------------------------- */
    const sizes = base.sizes || {};
    const expectSizes = {
      longEdging: [7.4, 0.065, 0.05],
      endEdging: [0.05, 0.065, 1.6],
      leg: [0.12, 0.9, 0.12],
      foot: [0.18, 0.03, 0.18],
      apron: [7.0, 0.16, 0.10],
      crossBeam: [0.10, 0.14, 1.22],
      lowStretcher: [0.08, 0.10, 1.10],
      longLowerRail: [7.0, 0.10, 0.08],
      brace: [0.05, 0.05, 0.58],
    };
    let sizeErrors = 0;
    for (const key of Object.keys(expectSizes)) {
      const block = sizes[key] || {};
      const wanted = expectSizes[key];
      if (!(Math.abs(Number(block.x) - wanted[0]) <= 1e-6
        && Math.abs(Number(block.y) - wanted[1]) <= 1e-6
        && Math.abs(Number(block.z) - wanted[2]) <= 1e-6)) {
        sizeErrors += 1;
      }
    }
    eq(sizeErrors, 0, "table.base.sizes matches the frozen docs/22 §5.2 member sizes");
    const qaLayout = base.layout || {};
    const expectArray = (actual, expected, tolerance, label) => {
      const list = Array.isArray(actual) ? actual : [];
      const okList = list.length === expected.length
        && list.every((value, index) => Math.abs(Number(value) - expected[index]) <= tolerance);
      return ok(okList, label, { actual: list, expected });
    };
    expectArray(qaLayout.longEdgingZ, [-0.175, 1.375], 1e-6,
      "long edgings sit at z = 0.6 +/- 0.775");
    expectArray(qaLayout.endEdgingX, [-3.27, 4.07], 1e-6,
      "end edgings sit at x = 0.4 +/- 3.67");
    expectArray(qaLayout.legX, [-2.8, 0.4, 3.6], 1e-6, "legs sit at x = -2.8 / 0.4 / 3.6");
    expectArray(qaLayout.legZ, [0.05, 1.15], 1e-6, "legs sit at z = 0.05 / 1.15");
    expectArray(qaLayout.braceX, [-2.8, 0.4, 3.6], 1e-6, "braces reuse the three leg x groups");
    expectArray(qaLayout.braceZ, [0.3, 0.9], 1e-6, "braces sit at z = 0.6 +/- 0.30");
    expectArray(qaLayout.braceRx, [0.993, -0.993], 1e-6, "braces are built with rx = +/-0.993");
    const qaY = qaLayout.y || {};
    approx(qaY.longEdge, 0.915, 1e-6, "long edging y 0.915");
    approx(qaY.apron, 0.81, 1e-6, "apron y 0.81");
    approx(qaY.crossBeam, 0.82, 1e-6, "upper cross beam y 0.82");
    approx(qaY.lowStretcher, 0.25, 1e-6, "low stretcher y 0.25");
    approx(qaY.longLowerRail, 0.25, 1e-6, "long lower rail y 0.25");
    approx(qaY.brace, 0.51, 1e-6, "brace y 0.51");
    approx(qaY.foot, 0.015, 1e-6, "foot plate y 0.015");
    approx(qaY.leg, 0.45, 1e-6, "leg y 0.45");
    const footprint = base.footprint || {};
    approx(footprint.minX, -3.3, 1e-6, "footprint minX -3.3");
    approx(footprint.maxX, 4.1, 1e-6, "footprint maxX 4.1");
    approx(footprint.minZ, -0.2, 1e-6, "footprint minZ -0.2");
    approx(footprint.maxZ, 1.4, 1e-6, "footprint maxZ 1.4");

    /* -- the tabletop / slots / tray / collider / pick target are unchanged */
    approx(table.length, 7.4, 1e-6, "table length is still 7.4 m");
    approx(table.width, 1.6, 1e-6, "table width is still 1.6 m");
    approx(table.topY, 0.95, 1e-6, "table top is still 0.95 m");
    approx(tableTopY(), 0.95, 1e-6, "GW.world.tableTopY is still 0.95");
    const rect = table.rect || {};
    const worldRect = tableRect() || {};
    approx(rect.minX, -3.3, 1e-6, "table rect minX -3.3");
    approx(rect.maxX, 4.1, 1e-6, "table rect maxX 4.1");
    approx(rect.minZ, -0.2, 1e-6, "table rect minZ -0.2");
    approx(rect.maxZ, 1.4, 1e-6, "table rect maxZ 1.4");
    approx(worldRect.minX, -3.3, 1e-6, "GW.world.tableRect minX -3.3");
    approx(worldRect.maxX, 4.1, 1e-6, "GW.world.tableRect maxX 4.1");
    eq((Array.isArray(table.slots) ? table.slots.length : 0), 5, "five box slots stay on the table");
    const tray = table.tray || {};
    approx(tray.x, 3.35, 1e-6, "tray home x 3.35");
    approx(tray.z, 0.45, 1e-6, "tray home z 0.45");
    eq(tray.capacity, 72, "tray capacity stays 72");
    const tableTop = namedMesh("table");
    ok(!!tableTop, "the table top mesh named 'table' still exists");
    ok(!!(tableTop && tableTop.userData && tableTop.userData.type === "table"),
      "the table top keeps the frozen pick type 'table'");
    const tableInfo = meshInfo(tableTop);
    ok(!!(tableInfo && tableInfo.material && /woodTable/.test(String(tableInfo.material.mapName || ""))),
      "the table top keeps the woodTable material", { material: tableInfo && tableInfo.material });
    const tableTargets = findMeshes((object) => object && object.userData
      && object.userData.type === "table");
    eq(tableTargets.length, 1, "the tabletop is the ONLY type='table' pick target (the steel base is not)");
    const tableColliders = safe(() => (Array.isArray(world.colliders) ? world.colliders : [])
      .filter((collider) => collider && collider.kind === "table"), []);
    eq(tableColliders.length, 1, "exactly ONE table walk collider");
    eq(qa.colliders && qa.colliders.table, 1, "scene QA reports exactly 1 table collider");
    ok(getInteractables().indexOf(steel) < 0, "tableSteel is not a rig interactable");
    ok(raycastFirst([steel], { x: 0.4, y: 0.5, z: 0.6 }, { x: 3.6, y: 0.5, z: 0.6 }) === null,
      "tableSteel.raycast is a no-op (the tabletop stays the only table pick target)");
    const lightCount = findMeshes((object) => object && object.isLight === true).length;
    eq(lightCount, 2, "the steel base adds no light (still exactly the two original lights)");
  });

  group("window_target", () => {
    /* docs/17 §3: the belt is gone; the east iron window is the direct pick
     * target (frozen internal type "conveyor", kind "window", id "east-window"). */
    const qa = sceneQA() || {};
    const qaHatch = qa.conveyorHatch || {};
    const hatchMeta = safe(() => world.hatch || null, null);
    const target = windowTargetFact();
    const rigTarget = safe(() => (rig && typeof rig.getWindowTarget === "function" ? rig.getWindowTarget() : null), null);
    const zone = windowZoneFact();
    ok(!!target, "GW.world window target facts are exposed (world.windowTarget/getWindowTarget)", { target });
    eq(target && target.type, "conveyor", "window target keeps the tolerant internal type 'conveyor'");
    eq(target && target.kind, "window", "window target kind is 'window'");
    eq(target && target.id, "east-window", "window target id is 'east-window'");
    approx(target && target.x, 7.49, 1e-6, "east window x 7.49");
    approx(target && target.y, 1.45, 1e-6, "east window y 1.45");
    approx(target && target.z, 0.6, 1e-6, "east window z 0.60");
    approx(target && target.width, 1.2, 1e-6, "east window opening width 1.2");
    approx(target && target.height, 0.95, 1e-6, "east window opening height 0.95");
    ok(!!rigTarget, "rig.getWindowTarget() is exposed", { rigTarget });
    ok(!!(rigTarget && rigTarget.beltRemoved === true), "rig window target reports beltRemoved:true");
    ok(!!(rigTarget && rigTarget.belt === null), "rig window target has belt:null (no belt target)");
    ok(!!(rigTarget && rigTarget.proxy === null), "rig adds no opening proxy of its own (scene owns it)");
    ok(!!(rigTarget && rigTarget.sceneOwned === true), "window opening proxy is scene-owned");
    eq(rigTarget && rigTarget.sceneProxyName, "eastWindowPickProxy",
      "scene-owned opening proxy is named eastWindowPickProxy");
    const rigMouth = (rigTarget && rigTarget.mouth) || safe(() => world.getWindowMouthPosition(), null);
    approx(rigMouth && rigMouth.x, 7.21, 1e-6, "window mouth pour x 7.21");
    approx(rigMouth && rigMouth.y, 1.35, 1e-6, "window mouth pour y 1.35");
    approx(rigMouth && rigMouth.z, 0.6, 1e-6, "window mouth pour z 0.60");
    const mouth = (target && target.pour) || rigMouth;
    const rigOpening = rigTarget && rigTarget.opening ? rigTarget.opening : null;
    approx(rigOpening && rigOpening.minX, 7.39, 1e-6, "rig window pick-opening minX 7.39");
    approx(rigOpening && rigOpening.maxX, 7.57, 1e-6, "rig window pick-opening maxX 7.57");
    approx(rigOpening && rigOpening.minZ, 0.0, 1e-6, "rig window pick-opening minZ 0.0");
    approx(rigOpening && rigOpening.maxZ, 1.2, 1e-6, "rig window pick-opening maxZ 1.2");
    approx(rigOpening && rigOpening.minY, 0.975, 1e-6, "rig window pick-opening minY 0.975");
    approx(rigOpening && rigOpening.maxY, 1.925, 1e-6, "rig window pick-opening maxY 1.925");
    const wallOpening = (target && target.opening) || (hatchMeta && hatchMeta.opening) || null;
    approx(wallOpening && wallOpening.minX, 7.42, 1e-6, "scene wall opening minX 7.42");
    approx(wallOpening && wallOpening.maxX, 7.5, 1e-6, "scene wall opening maxX 7.5");
    approx(wallOpening && wallOpening.minZ, 0.0, 1e-6, "scene wall opening minZ 0.0");
    approx(wallOpening && wallOpening.maxZ, 1.2, 1e-6, "scene wall opening maxZ 1.2");

    /* -- no belt renders / collides / picks ---------------------------------- */
    const beltNamePattern = /belt|slat|guardrail|conveyorSupport|dockplate|conveyorRoller|shortBelt/i;
    const beltNamed = findMeshes((object) => beltNamePattern.test(objectName(object)));
    ok(beltNamed.length === 0, "no belt/slat/guardrail/support/dock/roller meshes exist",
      { names: beltNamed.map(objectName) });
    const conveyorGroup = findMeshes((object) => /^conveyor$/i.test(objectName(object)))[0] || null;
    ok(!!conveyorGroup, "rig still exposes one 'conveyor' group holding the window leaf");
    const conveyorChildren = conveyorGroup ? childrenOf(conveyorGroup).map(objectName) : [];
    ok(conveyorChildren.length <= 2, "the conveyor group holds only the window leaf/sill (no belt beads)",
      { children: conveyorChildren });
    ok(conveyorChildren.indexOf("eastWindowDoor") >= 0,
      "the animated east window door leaf is the rig window target", { children: conveyorChildren });
    ok(!beltNamed.some((object) => /belt/i.test(objectName(object))),
      "no object name in the scene graph mentions a belt");
    const beltColliders = safe(() => (Array.isArray(world.colliders) ? world.colliders : [])
      .filter((entry) => entry && entry.kind === "belt"), []);
    ok(beltColliders.length === 0, "no belt walk collider exists", { beltColliders });
    const qaBelt = qa.colliders && isNum(qa.colliders.belt) ? qa.colliders.belt : 0;
    eq(qaBelt, 0, "scene QA reports zero belt colliders");
    const legacyBelt = safe(() => (rig && rig.getConveyorBeltPosition ? rig.getConveyorBeltPosition() : null), null);
    ok(!!legacyBelt, "legacy getConveyorBeltPosition is still callable (data-only window position)");
    if (legacyBelt) {
      approxRange(legacyBelt.x, 7.15, 7.45, "legacy belt-position x is a window-side coordinate");
      approxRange(legacyBelt.y, 1.4, 1.5, "legacy belt-position y is the window centre height");
      approx(legacyBelt.z, 0.6, 0.01, "legacy belt-position z is the window centre");
    }
    const stations = safe(() => world.stations || null, null);
    const legacyStation = stations && stations.conveyor ? stations.conveyor : null;
    ok(!!legacyStation && legacyStation.dataOnly === true,
      "legacy conveyor station is marked dataOnly (nothing renders/collides)", { legacyStation });
    const legacyZones = safe(() => world.zones || null, null);
    ok(!(legacyZones && legacyZones.conveyor && legacyZones.conveyor.rendered === true),
      "legacy conveyor zone is not reported as rendered");

    /* -- direct east-window pick targets ------------------------------------- */
    const rigInteractables = getInteractables() || [];
    const rigWindowTargets = rigInteractables.filter((object) => object && object.userData
      && object.userData.type === "conveyor" && object.userData.kind === "window"
      && object.userData.id === "east-window");
    eq(rigWindowTargets.length, 1, "rig contributes exactly ONE east-window target (door leaf)",
      { names: rigWindowTargets.map(objectName) });
    eq(objectName(rigWindowTargets[0]), "eastWindowDoor", "rig window target is eastWindowDoor");
    ok(!rigInteractables.some((object) => object && object !== (rigWindowTargets[0] || null)
      && object.userData && object.userData.type === "conveyor"), "rig has no duplicate conveyor proxy");
    const sceneTargets = safe(() => (typeof world.getHatchInteractables === "function"
      ? world.getHatchInteractables() : []), []) || [];
    ok(sceneTargets.length >= 1, "scene getHatchInteractables() lists the east-window raycast targets",
      { count: sceneTargets.length });
    const sceneMarked = sceneTargets.filter((object) => object && object.userData
      && object.userData.type === "conveyor" && object.userData.kind === "window"
      && object.userData.id === "east-window");
    eq(sceneMarked.length, sceneTargets.length,
      "every scene hatch target carries type 'conveyor'/kind 'window'/id 'east-window'");
    const proxy = sceneTargets.filter((object) => /eastWindowPickProxy/i.test(objectName(object)))[0] || null;
    ok(!!proxy, "scene owns the padded eastWindowPickProxy opening target",
      { names: sceneTargets.map(objectName) });
    if (proxy) {
      const proxySize = geometrySize(proxy.geometry);
      ok(!!proxySize, "opening proxy has a measurable geometry", { proxySize });
      if (proxySize) {
        approx(proxySize.x, 0.3, 1e-6, "opening proxy has 0.30 m padded depth toward the room");
        approx(proxySize.y, 0.95, 1e-6, "opening proxy height covers the 0.95 m hatch opening");
        approx(proxySize.z, 1.2, 1e-6, "opening proxy width covers the 1.2 m hatch opening");
      }
      const proxyPosition = cloneVector(proxy.position);
      approxRange(proxyPosition && proxyPosition.x, 7.3, 7.4, "opening proxy x is the window mouth side");
      approxRange(proxyPosition && proxyPosition.y, 1.42, 1.48, "opening proxy y is the opening centre");
      approxRange(proxyPosition && proxyPosition.z, 0.55, 0.65, "opening proxy z is the opening centre");
      ok(!!(proxy.userData && proxy.userData.coversOpening === true),
        "opening proxy reports coversOpening:true");
      const padded = proxy.userData && proxy.userData.padded ? proxy.userData.padded : null;
      ok(!!padded && isNum(padded.padding) && Math.abs(padded.padding) <= 1e-9,
        "opening proxy carries zero padding", { padded });
      ok(!!padded && isNum(padded.depth) && Math.abs(padded.depth - 0.3) <= 1e-6,
        "opening proxy padded depth is 0.30 m", { padded });
      ok(proxy.visible === false, "opening proxy is an invisible pick target");
      const proxyMeta = target && target.proxy ? target.proxy : null;
      ok(!!proxyMeta && proxyMeta.coversOpening === true && isNum(proxyMeta.depth)
        && Math.abs(proxyMeta.depth - 0.3) <= 1e-6,
        "scene window metadata describes the padded opening proxy", { proxyMeta });
    }
    const windowNames = rigWindowTargets.concat(sceneTargets).map(objectName).filter(Boolean);
    ok(new Set(windowNames).size === windowNames.length,
      "no duplicate window target names between rig and scene", { windowNames });
    const frameTargets = sceneTargets.filter((object) => /frame|housing/i.test(objectName(object)));
    ok(frameTargets.length >= 1,
      "the real iron frame/housing are part of the raycast target list",
      { names: frameTargets.map(objectName) });
    ok(!sceneTargets.some((object) => /hatchMask/i.test(objectName(object))),
      "the black hatch mask stays non-pickable");

    /* -- legacy window aliases resolve to the window (never a belt) ---------- */
    const pourPoint = safe(() => (rig && rig.getConveyorPourPosition ? rig.getConveyorPourPosition() : null), null);
    ok(!!pourPoint && !!mouth && vectorDistance(
      { x: pourPoint.x, y: pourPoint.y || 0, z: pourPoint.z },
      { x: mouth.x, y: mouth.y, z: mouth.z }) <= 1e-6,
      "legacy getConveyorPourPosition equals the window mouth", { pourPoint, mouth });
    ok(!!zone, "window zone facts are exposed", { zone });
    if (zone) {
      approx(zone.minX, 7.39, 1e-6, "window zone minX 7.39");
      approx(zone.maxX, 7.57, 1e-6, "window zone maxX 7.57");
      approx(zone.minZ, 0.0, 1e-6, "window zone minZ 0.0");
      approx(zone.maxZ, 1.2, 1e-6, "window zone maxZ 1.2");
      ok(zone.belt === null || zone.belt === undefined, "window zone has no belt object");
      ok(!!(zone.beltRemoved === true), "window zone reports beltRemoved:true");
      const mouthZone = zone.mouth || null;
      ok(!!mouthZone && vectorDistance(mouthZone, mouth) <= 1e-6,
        "window zone mouth equals the window-target mouth", { mouthZone, mouth });
      const stage = zone.stage || null;
      approx(stage && stage.x, 6.47, 1e-6, "tray pour stage x 6.47");
      approx(stage && stage.y, 1.01, 1e-6, "tray pour stage y 1.01");
      approx(stage && stage.z, 0.6, 1e-6, "tray pour stage z 0.60");
    }
    const conveyorZone = safe(() => (rig && rig.getConveyorZone ? rig.getConveyorZone() : null), null);
    const windowZone = safe(() => (rig && rig.getWindowZone ? rig.getWindowZone() : null), null);
    ok(!!conveyorZone && !!windowZone
      && Math.abs(conveyorZone.minX - windowZone.minX) <= 1e-6
      && Math.abs(conveyorZone.maxX - windowZone.maxX) <= 1e-6,
      "legacy getConveyorZone is the window zone (tolerant alias only)",
      { conveyorZone: conveyorZone && { minX: conveyorZone.minX, maxX: conveyorZone.maxX }, windowZone: windowZone && { minX: windowZone.minX, maxX: windowZone.maxX } });
    const conveyorState = safe(() => (rig && rig.getConveyorState ? rig.getConveyorState() : null), null);
    ok(!!conveyorState, "rig.getConveyorState() reports the window/hatch state", { conveyorState });
    if (conveyorState) {
      ok(conveyorState.belt === null, "conveyor state has belt:null");
      ok(!!(conveyorState.beltRemoved === true), "conveyor state reports beltRemoved:true");
      eq(conveyorState.targetType, "conveyor", "conveyor state keeps the tolerant targetType");
      eq(conveyorState.kind, "window", "conveyor state kind is 'window'");
      ok(!("dock" in conveyorState) && !("dockTray" in conveyorState),
        "conveyor state has no permanent dock keys", { keys: Object.keys(conveyorState) });
    }
    const rigState = getRigState();
    ok(!!(rigState.windowTarget && rigState.windowZone), "getRigState() exposes windowTarget/windowZone",
      { windowTarget: !!rigState.windowTarget, windowZone: !!rigState.windowZone });
    ok(!!(rigState.beltRemoved === true), "getRigState() reports beltRemoved:true");

    /* -- frozen hatch/window model stays ------------------------------------ */
    approx(hatchMeta && hatchMeta.x, 7.49, 1e-6, "east hatch x 7.49");
    approx(hatchMeta && hatchMeta.y, 1.45, 1e-6, "east hatch y 1.45");
    approx(hatchMeta && hatchMeta.z, 0.6, 1e-6, "east hatch z 0.60");
    approx(hatchMeta && hatchMeta.width, 1.2, 1e-6, "east hatch width 1.2");
    approx(hatchMeta && hatchMeta.height, 0.95, 1e-6, "east hatch height 0.95");
    ok(!!(hatchMeta && hatchMeta.mask && hatchMeta.mask.material === "hatchMask"),
      "hatch metadata carries the black-gradient mask", { mask: hatchMeta ? hatchMeta.mask : null });
    const maskMeshes = findMeshes((object) => /hatchMask/i.test(objectName(object)));
    ok(maskMeshes.length >= 1, "the opaque hatch mask mesh exists", { names: maskMeshes.map(objectName) });
    const qaWindow = qa.windowTarget || qaHatch.window || (qaHatch.windowTarget || null);
    ok(!!qaWindow, "scene getSceneQA() reports the window target", { qaWindow: qaWindow ? { kind: qaWindow.kind, id: qaWindow.id } : null });
  });

  group("tray_hand_carry", () => {
    /* docs/17 §4: right-drag carries the tray in the hand (lower-right camera
     * pose), window/table/none drop zones, and a continuous smooth return. The
     * data tray position never leaves the table. */
    ok(!!drag && typeof drag.begin === "function", "real drag.js hand-carry module is loaded");
    if (!drag) return;
    newState({ nodes: ["t1-tray"], tray: { x: 3.35, z: 0.45, chocolates: 12 } });
    setCameraPose(2.6, 1.6, 0.2, Math.PI, 0);
    const trayObject = safe(() => rig.getTrayObject(), null);
    ok(!!trayObject, "rig exposes the tray object for the drag");
    const dataTray = { x: Number(state.data.tray.x), z: Number(state.data.tray.z) };
    ok(drag.begin(trayObject, "tray", { mode: "hand" }) === true, "drag.begin starts the tray hand carry");
    ok(drag.isCarried() === true, "the tray enters the carried phase immediately");
    stepFor(0.32);
    const dragState = safe(() => drag.getState(), null) || {};
    eq(dragState.phase, "carry", "drag state reports phase 'carry'");
    eq(dragState.carried, true, "drag state reports carried:true");
    eq(dragState.mode, "hand", "drag mode is hand (no teleport/table-plane clamp)");
    eq(drag.isTap(), false, "a held carry is no longer a quick tap");
    const carried = safe(() => drag.getCarriedPosition(), null);
    const carryTarget = cameraSpaceCarryTarget();
    ok(!!carried && !!carryTarget, "the carried tray position is exposed");
    if (carried && carryTarget) {
      ok(vectorDistance(carried, carryTarget) <= 0.16,
        "the carried tray follows the lower-right camera-space hand pose (within 16 cm)",
        { carried, carryTarget });
      ok(Number(carried.y) > tableTopY() + 0.05,
        "the carried tray is visibly lifted off the table", { carried, tableTop: tableTopY() });
    }
    eq(Number(state.data.tray.x), dataTray.x, "data tray x never follows the hand carry");
    eq(Number(state.data.tray.z), dataTray.z, "data tray z never follows the hand carry");
    const beforeBob = safe(() => drag.getCarriedPosition(), null);
    step(2, 1 / 60);
    const afterBob = safe(() => drag.getCarriedPosition(), null);
    ok(!!beforeBob && !!afterBob && vectorDistance(beforeBob, afterBob) > 0.0003
      && vectorDistance(beforeBob, afterBob) < 0.05,
      "the carry motion is continuous (following + bob, no freeze/snap)",
      { beforeBob, afterBob });
    const windowCenter = { x: 7.49, y: 1.45, z: 0.6 };
    aimCameraAt(windowCenter, { x: 6.1, y: 1.6, z: 0.6 });
    step(2, 1 / 60);
    const windowAim = safe(() => drag.getWindowAim(), null) || {};
    ok(windowAim.on === true, "crosshair aim reaches the east window opening", { windowAim });
    eq(Number(windowAim.distance) > 0, true, "window aim reports a positive distance", { windowAim });
    eq(drag.getDropZone().zone, "window", "drop zone is 'window' when aiming at the iron window");
    aimCameraAt({ x: 2.0, y: tableTopY(), z: 0.6 }, { x: 2.6, y: 1.6, z: 1.2 });
    step(2, 1 / 60);
    eq(drag.getDropZone().zone, "table", "drop zone is 'table' when aiming at the tabletop");
    aimCameraAt({ x: 6.0, y: 2.4, z: -3.0 }, { x: 2.6, y: 1.6, z: 0.2 });
    step(2, 1 / 60);
    eq(drag.getDropZone().zone, "none", "drop zone is 'none' when aiming away from target surfaces");

    /* Window release: drag ends, then the rig pours from the carried hand pose. */
    aimCameraAt(windowCenter, { x: 6.1, y: 1.6, z: 0.6 });
    step(2, 1 / 60);
    const pourFrom = safe(() => drag.getCarriedPosition(), null);
    const released = safe(() => drag.end(), null);
    ok(!!released && released.zone === "window", "releasing over the window reports zone 'window'",
      { released: released ? { zone: released.zone, moved: released.moved, tap: released.tap } : null });
    ok(!!released && released.tap === false && released.moved === true,
      "a real carry release is not a quick tap", { released: released ? { tap: released.tap, moved: released.moved } : null });
    const pourStart = safe(() => rig.pourTrayToWindow({ count: 12, from: pourFrom, onDone: null }), false);
    ok(pourStart === true, "pourTrayToWindow starts from the carried transform");
    let pourState = safe(() => rig.getTrayPourState(), null) || {};
    ok(pourState.active === true, "the tray pour is active", { pourState });
    ok(!!pourState.from && !!pourFrom && vectorDistance(pourState.from, pourFrom) <= 0.05,
      "the tray pour starts from the current carried hand position", { from: pourState.from, pourFrom });
    ok(!!(pourState.window && pourState.window.id === "east-window"),
      "the tray pour targets the east window (id east-window)", { window: pourState.window });
    ok(!!(pourState.window && pourState.window.mouth)
      && Math.abs(Number(pourState.window.mouth.x) - 7.21) <= 1e-6
      && Math.abs(Number(pourState.window.mouth.y) - 1.35) <= 1e-6
      && Math.abs(Number(pourState.window.mouth.z) - 0.6) <= 1e-6,
      "the tray pour arcs to the window mouth (7.21,1.35,0.60)", { window: pourState.window });
    ok(pourState.belt === null || pourState.belt === undefined, "the tray pour carries no belt object");
    ok(!!(pourState.beltRemoved === true), "the tray pour reports beltRemoved:true");
    eq(Number(pourState.dataPosition && pourState.dataPosition.x), dataTray.x,
      "tray pour dataPosition x stays on the table");
    eq(Number(pourState.dataPosition && pourState.dataPosition.z), dataTray.z,
      "tray pour dataPosition z stays on the table");
    const flyMesh = firstInstancedByName(/windowFlyingChocolates/i);
    let flying = [];
    for (let sample = 0; sample < 30; sample += 1) {
      step(3, 1 / 60);
      const current = flyMesh ? instancePositions(flyMesh, 12) : [];
      if (current.length > flying.length) flying = current;
      const activeNow = safe(() => rig.getTrayPourState(), null) || {};
      if (!activeNow.active && sample > 4) break;
    }
    ok(flying.length >= 1, "pieces fly from the carried tray rim into the east window",
      { flyingCount: flying.length, flyMesh: flyMesh ? objectName(flyMesh) : null });
    if (flying.length && pourState.from) {
      let fromRim = 0;
      for (const piece of flying) {
        const dx = Math.abs(piece.x - pourState.from.x);
        const dz = Math.abs(piece.z - pourState.from.z);
        if (dx > 0.35 || dz > 0.15 || piece.y > pourState.from.y + 0.05) fromRim += 1;
      }
      ok(fromRim >= Math.min(2, flying.length),
        "launched pieces leave from the tray rim/edge, not from inside the tray base",
        { flying, pourFrom: pourState.from, fromRim });
    }
    stepFor(1.4);
    pourState = safe(() => rig.getTrayPourState(), null) || {};
    ok(pourState.active === false, "the tray pour + return animation completes", { pourState });
    const settledTray = safe(() => rig.getTrayObject(), null);
    const settledPos = settledTray && settledTray.position ? cloneVector(settledTray.position) : null;
    ok(!!settledPos && Math.abs(settledPos.x - dataTray.x) <= 0.08
      && Math.abs(settledPos.z - dataTray.z) <= 0.08,
      "the tray smooth-settles back to its data table position after the pour",
      { settledPos, dataTray });
    eq(Number(state.data.tray.x), dataTray.x, "the data tray x is untouched by the window pour");
    eq(Number(state.data.tray.z), dataTray.z, "the data tray z is untouched by the window pour");

    /* BeginReturnTo: continuous lower animation to a committed table point. */
    ok(drag.begin(trayObject, "tray", { mode: "hand" }) === true, "a second carry begins for the return test");
    stepFor(0.3);
    ok(drag.beginReturnTo({ x: 2.4, y: tableTopY(), z: 0.5 }) === true,
      "beginReturnTo starts the smooth lower animation");
    ok(drag.isReturning() === true, "drag reports the return phase");
    stepFor(0.35);
    const returnState = safe(() => drag.getState(), null) || {};
    ok(drag.isDragging() === false || drag.isReturnDone() === true,
      "the return animation completes and releases the tray", { returnState });
    const returnedPose = returnState.pose || null;
    ok(!!returnedPose && Math.abs(Number(returnedPose.x) - 2.4) <= 0.12
      && Math.abs(Number(returnedPose.z) - 0.5) <= 0.12,
      "the tray settles at the requested table point (2.4, 0.5)", { returnedPose });
  });

  group("tray_72", () => {
    /* docs/19 §4/§7 tray_72: capacity 72 (6 cols x 4 rows x 3 layers) in the
     * frozen 1.14x0.44 frame, VISIBLE_CHOCO_CAP 870; pouring 72 spawns and lands
     * all of them and clears every tray hole. */
    seedState({ nodes: ["t1-tray"], tray: { x: 3.35, z: 0.45, chocolates: 72 } });
    step(6);
    const rigState = getRigState();
    const tray = rigState.tray || {};
    eq(tray.capacity, 72, "rig tray capacity is 72");
    eq(tray.count, 72, "72 chocolates are rendered in the tray");
    eq(tray.cols, 6, "tray cols = 6");
    eq(tray.rows, 4, "tray rows = 4");
    eq(tray.layers, 3, "tray layers = 3");
    const pitch = tray.pitch || {};
    approx(pitch.x, 0.182, 1e-6, "tray x pitch 0.182");
    approx(pitch.z, 0.099, 1e-6, "tray z pitch 0.099");
    approx(pitch.y, 0.033, 1e-6, "tray y pitch 0.033");
    approx(tray.outer && tray.outer.w, 1.14, 1e-6, "the tray frame width is still 1.14");
    approx(tray.outer && tray.outer.d, 0.44, 1e-6, "the tray frame depth is still 0.44");
    const layout = rigState.trayLayout || {};
    eq(layout.cols, 6, "getRigState().trayLayout cols 6");
    eq(layout.rows, 4, "getRigState().trayLayout rows 4");
    eq(layout.layers, 3, "getRigState().trayLayout layers 3");
    eq(layout.capacity, 72, "getRigState().trayLayout capacity 72");
    const tuningTray = (TUNING.layout && TUNING.layout.table && TUNING.layout.table.tray) || {};
    eq(tuningTray.capacity, 72, "tuning layout.table.tray.capacity is 72");
    eq(rigState.trayCapacity, 72, "getRigState().trayCapacity is 72");
    eq(rigState.visibleChocoCap, 870, "VISIBLE_CHOCO_CAP is 870 (780 stacks + 72 tray + 6 hand + 12 flying)");
    eq(rigState.caps && rigState.caps.visibleChocolates, 870, "caps.visibleChocolates is 870");
    eq(rigState.instances && rigState.instances.tray, 72, "72 tray instances are drawn");
    eq((sceneQA() || {}).version, "v0.7.8", "scene QA version is v0.7.8");
    /* the 72 layout positions: inside the 1.14x0.44 frame, pairwise distinct. */
    const positions = [];
    for (let layer = 0; layer < 3; layer += 1) {
      for (let row = 0; row < 4; row += 1) {
        for (let col = 0; col < 6; col += 1) {
          positions.push({
            col, row, layer,
            x: (col - 2.5) * 0.182,
            y: 0.058 + 0.016 + layer * 0.033,
            z: (row - 1.5) * 0.099,
          });
        }
      }
    }
    eq(positions.length, 72, "6 x 4 x 3 = 72 tray positions");
    ok(positions.every((entry) => Math.abs(entry.x) <= 1.14 / 2 + 1e-9
      && Math.abs(entry.z) <= 0.44 / 2 + 1e-9),
      "all 72 tray positions are inside the 1.14x0.44 frame");
    const uniquePositions = new Set(positions.map((entry) => [entry.x, entry.y, entry.z].join(",")));
    eq(uniquePositions.size, 72, "the 72 tray positions are pairwise distinct");
    const xSteps = new Set(positions.map((entry) => round3(entry.x)));
    const zSteps = new Set(positions.map((entry) => round3(entry.z)));
    const ySteps = new Set(positions.map((entry) => round3(entry.y)));
    eq(xSteps.size, 6, "six distinct tray x columns");
    eq(zSteps.size, 4, "four distinct tray z rows");
    eq(ySteps.size, 3, "three distinct tray y layers");
    const trayMesh = namedMesh("trayChocolates");
    ok(!!trayMesh && !!trayMesh.isInstancedMesh, "the tray chocolate InstancedMesh exists");
    if (trayMesh) {
      eq(trayMesh.instanceMatrix ? trayMesh.instanceMatrix.count : -1, 72, "the tray mesh capacity is 72");
      eq(trayMesh.count, 72, "the tray mesh draws 72 chocolates");
      let positionErrors = 0;
      for (let index = 0; index < 72; index += 1) {
        const instance = instanceMatrixInfo(trayMesh, index);
        const layer = Math.floor(index / 24);
        const within = index % 24;
        const col = within % 6;
        const row = Math.floor(within / 6);
        const expectedX = (col - 2.5) * 0.182 - 1.14 / 2;
        const expectedY = 0.058 + 0.016 + layer * 0.033;
        const expectedZ = (row - 1.5) * 0.099;
        if (!instance || instance.hidden) { positionErrors += 1; continue; }
        if (Math.hypot(instance.x - expectedX, instance.y - expectedY, instance.z - expectedZ) > 1e-3) {
          positionErrors += 1;
        }
        if (Math.abs(instance.sx - 1) > 1e-6 || Math.abs(instance.sy - 1) > 1e-6
          || Math.abs(instance.sz - 1) > 1e-6) positionErrors += 1;
      }
      eq(positionErrors, 0, "the drawn tray instances match the 6x4x3 layout at scale 1");
    }
    /* pour all 72 into the east window: spawn 72, land 72, clear the holes. */
    const started = safe(() => rig.pourTrayToWindow({ count: 72, from: null, onDone: null }), false);
    eq(started, true, "pourTrayToWindow({count:72}) starts");
    let pourState = safe(() => rig.getTrayPourState(), null) || {};
    ok(pourState.active === true && Number(pourState.count) === 72,
      "the tray pour reports 72 pieces", { pourState });
    const flyMesh = firstInstancedByName(/windowFlying/i);
    let firstFly = null;
    let maxSpawned = 0;
    let maxLanded = 0;
    for (let sample = 0; sample < 300; sample += 1) {
      step(2);
      pourState = safe(() => rig.getTrayPourState(), null) || {};
      maxSpawned = Math.max(maxSpawned, Number(pourState.spawned) || 0);
      maxLanded = Math.max(maxLanded, Number(pourState.landed) || 0);
      if (!firstFly && flyMesh) {
        const flying = instancePositions(flyMesh, 12);
        /* pieces are emitted while the tray is tipping at the window STAGE, so the
         * launch pose is the tray's CURRENT position, not the home pose. */
        if (flying.length) firstFly = { count: flying.length, first: flying[0], tray: pourState.position };
      }
      if (!pourState.active && sample > 4) break;
    }
    eq(maxSpawned, 72, "all 72 tray chocolates spawned into flight");
    eq(maxLanded, 72, "all 72 tray chocolates landed at the east window");
    const endState = safe(() => rig.getTrayPourState(), null) || {};
    eq(endState.active, false, "the 72-piece tray pour completes");
    const endRig = getRigState();
    eq(endRig.tray && endRig.tray.holes, 0, "every tray hole is cleared after the pour");
    eq(endRig.instances && endRig.instances.tray, 72, "the visual tray stays at 72 after the return");
    ok(!!firstFly && !!firstFly.tray
      && Math.hypot(Number(firstFly.first.x) - Number(firstFly.tray.x),
        Number(firstFly.first.z) - Number(firstFly.tray.z)) <= 0.9,
      "the poured pieces launch from the carried tray rim into the window",
      { firstFly });
  });

  group("no_alley_mask", () => {
    ok(sceneSource.indexOf("buildAlley(") < 0, "scene.js no longer builds the service alley");
    ok(sceneSource.indexOf("outsideAlley") < 0, "scene.js has no outsideAlley reference");
    ok(sceneSource.indexOf("alleySnow") < 0, "scene.js has no alley snow points");
    ok(!(world.refs && world.refs.outsideAlley), "GW.world.refs.outsideAlley is gone");
    const alleyObjects = findMeshes((object) => /alley/i.test(objectName(object)));
    ok(alleyObjects.length === 0, "no alley meshes remain in the real scene graph",
      { names: alleyObjects.map(objectName) });
    const hatch = safe(() => world.hatch || null, null);
    ok(!(hatch && hatch.alley), "hatch metadata no longer carries the alley QA block", { hatch });
    const maskMeshes = findMeshes((object) => /hatchMask|mask/i.test(objectName(object)));
    const maskMaterial = safe(() => (MAT && MAT.get ? MAT.get("hatchMask") : null), null);
    const maskPainter = materialsPainters.indexOf("hatchMask") >= 0;
    ok(maskMeshes.length > 0 || maskPainter || !!safe(() => MAT.texture("hatchMask"), null),
      "hatch black-gradient mask mesh/material exists",
      { maskMeshes: maskMeshes.map(objectName), maskPainter, material: materialInfo(maskMaterial) });
    if (maskMeshes.length) {
      const mask = maskMeshes[0];
      ok(!!(mask.material && mask.material.transparent), "hatch mask material is transparent (gradient)", { material: materialInfo(mask.material) });
    }
  });

  group("work_triangle_detector_spots", () => {
    const layout = TUNING.layout || {};
    const triangle = layout.workTriangle || {};
    approx(triangle.x, 1.8, 1e-6, "workTriangle x 1.8");
    approx(triangle.z, -0.5, 1e-6, "workTriangle z -0.5");
    const detector = layout.detector || {};
    approx(detector.x, 2.65, 1e-6, "detector spot x 2.65");
    approx(detector.z, 0.15, 1e-6, "detector spot z 0.15");
    const golden = layout.goldenSpot || {};
    approx(golden.x, 2.0, 1e-6, "golden safe spot x 2.0");
    approx(golden.z, 0.2, 1e-6, "golden safe spot z 0.2");
    ok(typeof core.workTriangle === "function", "GW.core.workTriangle() exported");
    ok(typeof core.detectorSpot === "function", "GW.core.detectorSpot() exported");
    ok(typeof core.goldenSpot === "function", "GW.core.goldenSpot() exported");
    const belt = safe(() => (typeof core.conveyorBelt === "function" ? core.conveyorBelt() : null), null);
    ok(!!belt && Number(belt.minX) === 6.3 && Number(belt.maxX) === 7.5, "GW.core.conveyorBelt() is the short belt", { belt });
  });

  group("golden_model", () => {
    /* docs/20 §3/§5: the revealed wrapper is presented IN FRONT OF THE CAMERA
     * (camera space ~ (0,-0.02,-0.55), distance <= 0.8, facing the camera) with
     * a 380 ms rise/scale-in and a timings.goldenViewMs=1500 view; there is NO
     * table safe-spot placement any more. Claiming (core.claimGolden — boot
     * auto-claims after the view, the player can click early) hides/clears it
     * and emits one goldenClaimed. */
    const goldenSpot = { x: 2.0, z: 0.2 };
    viewReset({ challenge: 3, nodes: ["t3-detector"], huntGolden: 1,
      golden: { mode: "detector", state: "hidden", source: "detector" } });
    setCameraPose(0.9, 1.6, -1.9, Math.PI, -0.06);
    step(2);
    ok(!(safe(() => rig.getGoldenState(), null) || {}).visible,
      "no golden wrapper is rendered while the record is hidden");
    if (state && state.data) {
      state.data.golden = { mode: "detector", state: "revealed", source: "detector", x: 2.0, y: 1.0, z: 0.2 };
    }
    eq(safe(() => rig.spawnGolden(state), false), true, "spawnGolden starts the front-of-camera view");
    const goldenObject = safe(() => rig.getGolden(), null);
    const spawnScale = goldenObject && goldenObject.scale ? Number(goldenObject.scale.x) : null;
    approx(spawnScale, 0.25, 0.02, "the golden wrapper rises in from scale ~0.25");
    const riseEarly = safe(() => rig.getGoldenState(), null) || {};
    ok(!!riseEarly.presentation && riseEarly.presentation.riseActive === true,
      "the 380 ms rise animation is active right after spawn");
    step(1);
    stepFor(0.17);
    const riseMidObject = safe(() => rig.getGolden(), null);
    const riseMidScale = riseMidObject && riseMidObject.scale ? Number(riseMidObject.scale.x) : null;
    stepFor(0.3);
    const settledObject = safe(() => rig.getGolden(), null);
    const goldenState = safe(() => rig.getGoldenState(), null) || {};
    const finalScale = settledObject && settledObject.scale ? Number(settledObject.scale.x) : null;
    ok(isNum(spawnScale) && isNum(riseMidScale) && isNum(finalScale)
      && riseMidScale > spawnScale + 0.05 && Math.abs(finalScale - 1) <= 0.02,
      "the golden wrapper rises/scales in from 0.25 to 1 over ~380 ms", { spawnScale, riseMidScale, finalScale });
    ok(goldenState.visible === true, "the revealed golden wrapper is visible", { visible: goldenState.visible });
    eq(goldenState.state, "revealed", "getGoldenState().state is 'revealed'");
    eq(objectName(settledObject), "goldenWrapper", "golden root group is named goldenWrapper");
    /* ---- presentation facts: mode front, camera space, view timing ---- */
    const presentation = goldenState.presentation || null;
    ok(!!presentation, "getGoldenState().presentation exposes the golden presentation facts",
      { presentation: !!presentation });
    if (presentation) {
      eq(presentation.mode, "front", "presentation.mode is 'front' (in front of the camera)");
      approx(presentation.riseMs, 380, 1e-6, "presentation.riseMs is 380");
      eq(Number(presentation.viewMs), 1500, "presentation.viewMs is timings.goldenViewMs (1500)");
      ok(!!presentation.cameraSpace, "presentation.cameraSpace is exposed");
      if (presentation.cameraSpace) {
        approx(presentation.cameraSpace.x, 0, 1e-6, "presentation camera-space x is 0");
        approx(presentation.cameraSpace.y, -0.02, 1e-6, "presentation camera-space y is -0.02");
        approx(presentation.cameraSpace.z, -0.55, 1e-6, "presentation camera-space z is -0.55");
      }
      ok(presentation.onTable === false, "presentation.onTable is false (no table safe-spot placement)");
      ok(presentation.halo === true, "the golden presentation keeps the warm halo");
      ok(isNum(presentation.x) && isNum(presentation.y) && isNum(presentation.z),
        "presentation exposes the live world x/y/z", { x: presentation.x, y: presentation.y, z: presentation.z });
      ok(presentation.facingCamera === true, "presentation reports the wrapper is facing the camera");
    }
    ok(goldenState.onTable === false, "the revealed golden wrapper is NOT placed on the table",
      { onTable: goldenState.onTable });
    ok(goldenState.insideContainer === false, "the revealed golden wrapper is NOT inside a container");
    ok(goldenState.raycastVisible === true, "the settled golden wrapper is crosshair-visible");
    /* ---- measured camera-space placement ---- */
    const camera = world.camera;
    const measuredPosition = settledObject ? settledObject.getWorldPosition(new THREE.Vector3()) : null;
    const measuredSpace = measuredPosition
      ? new THREE.Vector3().subVectors(measuredPosition, camera.position)
        .applyQuaternion(new THREE.Quaternion().copy(camera.quaternion).invert())
      : null;
    const cameraDistance = measuredSpace ? measuredSpace.length() : null;
    approx(measuredSpace && measuredSpace.x, 0, 0.03, "golden camera-space x ~ 0 (in front of the view centre)");
    approx(measuredSpace && measuredSpace.y, -0.02, 0.03, "golden camera-space y ~ -0.02");
    approx(measuredSpace && measuredSpace.z, -0.55, 0.03, "golden camera-space z ~ -0.55");
    approx(cameraDistance, 0.55, 0.03, "the presented golden wrapper sits ~0.55 m in front of the eye");
    ok(isNum(cameraDistance) && cameraDistance <= 0.8, "the presented golden wrapper stays inside 0.8 m",
      { cameraDistance: round3(cameraDistance) });
    ok(!!measuredPosition && !!camera && measuredPosition.distanceTo(camera.position) <= 0.8,
      "the golden world position is in front of the camera",
      { measuredPosition, camera: cloneVector(camera.position) });
    const facingDot = settledObject ? settledObject.quaternion.dot(camera.quaternion) : null;
    ok(isNum(facingDot) && Math.abs(facingDot) > 0.99,
      "the golden group faces the camera (quaternion aligned)", { facingDot: round3(facingDot) });
    const worldGoldenPosition = measuredPosition ? cloneVector(measuredPosition) : null;
    ok(!!worldGoldenPosition
      && Math.hypot(Number(worldGoldenPosition.x) - goldenSpot.x,
        Number(worldGoldenPosition.z) - goldenSpot.z) > 0.5,
      "the golden wrapper is NOT presented at the old table goldenSpot", { position: worldGoldenPosition });
    ok(!!presentation && isNum(presentation.x) && !!measuredPosition
      && Math.abs(Number(presentation.x) - Number(measuredPosition.x)) <= 1e-3,
      "presentation.x is the live group world x",
      { presentationX: presentation && presentation.x, measuredX: measuredPosition && measuredPosition.x });
    /* ---- model composition kept ---- */
    const worldBoxInfo = worldBox(settledObject);
    ok(!!worldBoxInfo, "golden wrapper has a measurable 3D body", { worldBoxInfo });
    if (worldBoxInfo) {
      approxRange(worldBoxInfo.size.x, 0.1, 0.4, "golden world box x is bar sized (0.1-0.4)");
      approxRange(worldBoxInfo.size.y, 0.02, 0.25, "golden world box y is bar sized (0.02-0.25)");
      approxRange(worldBoxInfo.size.z, 0.02, 0.2, "golden world box z is bar sized (0.02-0.2)");
    }
    const rootObjects = settledObject ? [settledObject].concat(descendants(settledObject)) : [];
    const meshes = rootObjects.filter((object) => object.isMesh);
    const sprites = rootObjects.filter((object) => object.isSprite);
    ok(meshes.length >= 3, "golden model has a body + two twisted foil ends (>=3 meshes)",
      { meshCount: meshes.length, names: meshes.map(objectName) });
    ok(sprites.length >= 1, "golden model keeps a soft glow sprite", { spriteCount: sprites.length });
    const goldMaterials = meshes.map((object) => materialInfo(object.material)).filter(Boolean);
    const hasGoldFoil = goldMaterials.some((info) => info.hasMap && info.mapImage
      && info.mapImage.width >= 128 && info.mapImage.height >= 64);
    ok(hasGoldFoil, "golden model maps the goldFoil canvas (>=128x64)", { goldMaterials });
    ok(!!(goldenState.model && goldenState.model.rim === true),
      "the golden model keeps its thin bright rim");
    const beamMeshes = findMeshes((object) => /beam/i.test(objectName(object)));
    ok(beamMeshes.length === 0, "no golden-beam mesh remains in the scene",
      { names: beamMeshes.map(objectName) });
    ok(!!fx && typeof safe(() => fx.goldenReveal, null) === "function",
      "fx.goldenReveal() is exported for the reveal flash");
    ok(!!fx && typeof safe(() => fx.goldenClaim, null) === "function",
      "fx.goldenClaim() is exported for the claim flash");
    /* ---- claim settles (and clears) the front view ---- */
    const totalBeforeClaim = safe(() => core.totalChocolates(state), null);
    if (state) state.events = [];
    const claim = safe(() => (core.claimGolden ? core.claimGolden(state) : null), null);
    ok(!!claim && claim.ok === true, "core.claimGolden settles the front-view golden wrapper", { claim });
    eq(state && state.ended, true, "the claim ends the run");
    eq(state && state.data && state.data.golden && state.data.golden.state, "claimed",
      "the golden record becomes 'claimed'");
    const claimEvents = (state && Array.isArray(state.events) ? state.events : [])
      .filter((event) => event && event.type === "goldenClaimed");
    eq(claimEvents.length, 1, "exactly one goldenClaimed event is emitted");
    /* totalChocolates counts a REVEALED golden wrapper as one owned chocolate;
     * settling it removes that piece, so the world total drops by exactly one. */
    eq(totalBeforeClaim, 24001, "before the claim the total counts the revealed golden (24000 + 1)");
    eq(safe(() => core.totalChocolates(state), null), 24000,
      "the golden claim settles the wrapper back to the 24,000 conservation model");
    step(2);
    const claimedState = safe(() => rig.getGoldenState(), null) || {};
    eq(claimedState.visible, false, "the claimed golden wrapper is hidden");
    eq(claimedState.state, "claimed", "getGoldenState().state is 'claimed'");
    eq(claimedState.position, null, "the claimed golden wrapper exposes no position");
    eq(claimedState.raycastVisible, false, "the claimed golden wrapper is no longer raycast-visible");
    ok(!!goldenObject && goldenObject.visible === false, "the golden group object is hidden after the claim");
    const secondClaim = safe(() => (core.claimGolden ? core.claimGolden(state) : null), null);
    ok(!!secondClaim && secondClaim.ok === false,
      "a second golden claim is refused (idempotent settlement)", { secondClaim });
    /* ---- a box-marker reveal is ALSO presented in front of the camera ---- */
    state = newState({
      challenge: 3, nodes: ["t3-detector"],
      table: [{ chocolates: 60, open: false, golden: true }, null, null, null, null],
      golden: { mode: "detector", state: "hidden", source: "detector", slot: 0 },
    });
    if (rig) { safe(() => rig.reset(state)); step(1); }
    if (state && state.data && state.data.golden) state.data.golden.state = "revealed";
    safe(() => rig.spawnGolden(state));
    stepFor(0.55);
    const fromBoxState = safe(() => rig.getGoldenState(), null) || {};
    ok(fromBoxState.visible === true, "a golden revealed from a box marker spawns visible",
      { visible: fromBoxState.visible });
    ok(fromBoxState.insideContainer === false,
      "the box-sourced golden ticket is presented OUTSIDE the box (insideContainer:false)");
    ok(!!fromBoxState.presentation && fromBoxState.presentation.mode === "front"
      && fromBoxState.onTable === false,
      "the box-sourced golden ticket is presented in FRONT OF THE CAMERA, not at the box slot",
      { mode: fromBoxState.presentation && fromBoxState.presentation.mode });
  });

  group("golden_bright", () => {
    /* docs/19 §5.1/§7 + docs/20 §3 golden_bright: every golden material must
     * carry a THREE.Color emissive (the old numeric override produced a NaN
     * uniform -> black), warm gold 0xffc24a, estimated lit luminance >= 0.35,
     * r > g > b, map = goldFoil (>= 128x64), a thin additive rim with
     * depthWrite:false and NO beam. The v0.7.7 front-of-camera presentation
     * keeps the same bright materials and bar-sized model. */
    viewReset({ challenge: 3, nodes: ["t3-detector"], huntGolden: 1,
      golden: { mode: "detector", state: "revealed", source: "detector", x: 2.0, y: 1.0, z: 0.2 } });
    stepFor(0.6);
    const goldenObject = safe(() => rig.getGolden(), null);
    const goldenState = safe(() => rig.getGoldenState(), null) || {};
    ok(goldenState.visible === true, "the golden wrapper is visible after the reveal",
      { visible: goldenState.visible });
    const material = goldenState.material || {};
    ok(material.emissiveIsColor === true,
      "getGoldenState().material.emissiveIsColor is true (THREE.Color, no NaN uniform)", material);
    eq(material.emissiveHex, 0xffc24a, "the golden emissive is the warm 0xffc24a");
    const emissiveValue = Number(material.emissiveHex) || 0;
    const emissiveR = (emissiveValue >> 16) & 255;
    const emissiveG = (emissiveValue >> 8) & 255;
    const emissiveB = emissiveValue & 255;
    ok(emissiveR > emissiveG && emissiveG > emissiveB,
      "the golden emissive is warm (r > g > b)", { r: emissiveR, g: emissiveG, b: emissiveB });
    ok(emissiveR >= 200 && emissiveG >= 120 && emissiveB <= 120,
      "the golden emissive is bright gold (no dark/black emissive)",
      { r: emissiveR, g: emissiveG, b: emissiveB });
    ok(isNum(material.emissiveIntensity) && material.emissiveIntensity >= 0.45
      && material.emissiveIntensity <= 0.75,
      "the revealed golden emissiveIntensity pulses inside 0.45-0.75",
      { intensity: material.emissiveIntensity });
    ok(isNum(material.luminance) && material.luminance >= 0.35,
      "the estimated lit golden luminance is >= 0.35", { luminance: material.luminance });
    eq(material.map, "goldFoil", "the golden material maps the goldFoil canvas");
    ok(material.rim === true, "getGoldenState().material.rim is true");
    ok(material.colorIsColor === true && material.colorHex === 0xffffff,
      "the golden base color stays white (the canvas carries the gold palette)", material);
    eq(material.transparent, false, "the golden wrapper body is opaque");
    /* EVERY golden mesh material carries a THREE.Color emissive + goldFoil map */
    const goldenObjects = goldenObject ? [goldenObject].concat(descendants(goldenObject)) : [];
    const meshes = goldenObjects.filter((object) => object.isMesh);
    ok(meshes.length >= 3, "the golden model has a body + two twisted foil ends (>= 3 meshes)",
      { meshCount: meshes.length, names: meshes.map(objectName) });
    let emissiveErrors = 0;
    let mapErrors = 0;
    let mapSizeErrors = 0;
    const materials = [];
    for (const mesh of meshes) {
      const info = materialInfo(mesh.material);
      materials.push(Object.assign({ name: objectName(mesh) }, info));
      if (!info) { emissiveErrors += 1; continue; }
      if (info.emissiveIsColor !== true) emissiveErrors += 1;
      if (info.emissiveHex !== 0xffc24a) emissiveErrors += 1;
      if (!isNum(info.emissiveIntensity) || info.emissiveIntensity < 0.3
        || info.emissiveIntensity > 0.8) emissiveErrors += 1;
      if (!info.hasMap || info.mapName !== "goldFoil") mapErrors += 1;
      if (!info.mapImage || info.mapImage.width < 128 || info.mapImage.height < 64) mapSizeErrors += 1;
    }
    eq(emissiveErrors, 0,
      "EVERY golden mesh material has a THREE.Color 0xffc24a emissive (finite, no black)",
      { materials });
    eq(mapErrors, 0, "every golden mesh material carries the goldFoil map", { materials });
    eq(mapSizeErrors, 0, "the goldFoil map is at least 128x64", { materials });
    /* thin bright additive rim, no beam */
    const model = goldenState.model || {};
    ok(model.rim === true && model.rimAdditive === true && model.rimDepthWrite === false,
      "the golden thin rim exists, is additive and depthWrite:false (no overbright beam)",
      { rim: model.rim, rimAdditive: model.rimAdditive, rimDepthWrite: model.rimDepthWrite });
    const rimObject = findMeshes((object) => objectName(object) === "goldenBarRim")[0] || null;
    ok(!!rimObject && rimObject.material && rimObject.material.blending === THREE.AdditiveBlending
      && rimObject.material.depthWrite === false && rimObject.renderOrder === 5,
      "the golden rim object renders additively at renderOrder 5",
      rimObject ? { material: materialInfo(rimObject.material), renderOrder: rimObject.renderOrder } : null);
    const beamMeshes = findMeshes((object) => /beam/i.test(objectName(object)));
    eq(beamMeshes.length, 0, "no golden-beam mesh exists in the scene",
      { names: beamMeshes.map(objectName) });
    eq(model.beam, false, "getGoldenState().model.beam is false");
    ok(!/goldenBeam\s*\(/.test(fxSource), "fx.js defines no goldenBeam()");
    /* the model still is a bar (0.19x0.034x0.10), presented bar-sized in front */
    const barSize = model.barSize || {};
    ok(Math.abs(Number(barSize.x) - 0.19) <= 1e-6 && Math.abs(Number(barSize.y) - 0.034) <= 1e-6
      && Math.abs(Number(barSize.z) - 0.1) <= 1e-6,
      "the golden body is the frozen 0.19x0.034x0.10 bar", { barSize });
    const goldenWorldBox = worldBox(goldenObject);
    ok(!!goldenWorldBox && goldenWorldBox.size.x >= 0.1 && goldenWorldBox.size.x <= 0.4
      && goldenWorldBox.size.y >= 0.02 && goldenWorldBox.size.y <= 0.25
      && goldenWorldBox.size.z >= 0.02 && goldenWorldBox.size.z <= 0.2,
      "the golden world box stays bar sized (front view, not stretched)",
      { goldenWorldBox });
    /* v0.7.7 front presentation (detailed in golden_model): materials stay bright */
    const presentation = goldenState.presentation || {};
    eq(presentation.mode, "front", "the bright wrapper is presented in front of the camera");
    eq(Number(presentation.viewMs), 1500, "the bright wrapper keeps the 1500 ms view window");
    ok(presentation.onTable === false, "the bright wrapper is not on the table");
    eq(goldenState.insideContainer, false, "the revealed golden wrapper is NOT inside a container");
    ok(goldenState.raycastVisible === true, "the presented golden wrapper is crosshair-visible");
    ok(isNum(presentation.cameraDistance) && presentation.cameraDistance <= 0.8,
      "the presented golden wrapper stays within 0.8 m of the camera",
      { cameraDistance: presentation.cameraDistance });
    const glowSprites = goldenObjects.filter((object) => object.isSprite);
    ok(glowSprites.length >= 1, "the golden model keeps its soft additive glow sprite(s)",
      { count: glowSprites.length, names: glowSprites.map(objectName) });
  });

  group("detector_model", () => {
    ok(!!magic, "src/world/magic.js is loaded (replaces objects.js)", { hook: safe(() => Object.keys(magic || {}), []) });
    ok(typeof safe(() => magic.getInteractables, null) === "function", "magic.getInteractables() exported");
    ok(typeof safe(() => magic.getDetectorHint, null) === "function", "magic.getDetectorHint() exported");
    ok(typeof safe(() => magic.getDetectorState, null) === "function", "magic.getDetectorState() exported");
    viewReset({ nodes: [] });
    if (magic && magic.reset) safe(() => magic.reset(state));
    step(2);
    const hidden = safe(() => magic.getDetectorState(), null);
    const hiddenVisible = !!(hidden && (hidden.visible === true || hidden.owned === true));
    ok(!hiddenVisible, "detector prop is hidden before buying t3-detector", { hidden });
    const hiddenInteractables = safe(() => magic.getInteractables(), []) || [];
    ok(hiddenInteractables.filter((object) => object && object.userData && object.userData.type === "detector").length === 0,
      "no detector raycast target before buying t3-detector");
    viewReset({ nodes: ["t3-detector"], challenge: 3 });
    if (magic && magic.reset) safe(() => magic.reset(state));
    step(3);
    const detectorState = safe(() => magic.getDetectorState(), null);
    ok(!!detectorState, "magic.getDetectorState() reports the installed detector", { detectorState });
    const interactables = safe(() => magic.getInteractables(), []) || [];
    const proxies = interactables.filter((object) => object && object.userData && object.userData.type === "detector");
    ok(proxies.length >= 1, "detector target proxy (userData.type='detector') is raycastable", {
      types: interactables.map((object) => object && object.userData ? object.userData.type : null),
    });
    if (proxies.length) {
      const proxy = proxies[0];
      const position = cloneVector(proxy.position);
      approxRange(position && position.x, 2.5, 2.8, "detector proxy x ~ 2.65");
      approxRange(position && position.z, 0.0, 0.3, "detector proxy z ~ 0.15");
      ok(proxy.userData.draggable !== true, "detector target is not draggable");
    }
    const detectorMeshes = findMeshes((object) => /detector/i.test(objectName(object)));
    ok(detectorMeshes.length >= 1, "detector physical prop exists in the scene graph",
      { meshes: detectorMeshes.map(objectName) });
    const dialMaterial = safe(() => MAT.get("detectorDial"), null);
    const dialTextured = !!(dialMaterial && dialMaterial.map);
    const dialPainter = materialsPainters.indexOf("detectorDial") >= 0;
    ok(dialTextured || dialPainter, "detector has a Canvas dial material", { material: materialInfo(dialMaterial), dialPainter });
    const nearHint = safe(() => magic.getDetectorHint(state, { x: 2.0, z: 0.2, yaw: 0, pitch: 0 }), null);
    const farHint = safe(() => magic.getDetectorHint(state, { x: -3.0, z: -3.0, yaw: 0, pitch: 0 }), null);
    ok(!!nearHint && !!nearHint.available, "detector hint is available when owned", { nearHint });
    ok(!!nearHint && typeof nearHint.arrow !== "undefined" && typeof nearHint.range !== "undefined"
      && Number.isFinite(Number(nearHint.distance)),
      "hint exposes arrow/range/distance", { nearHint });
    ok(!!nearHint && String(nearHint.range).toUpperCase() === "NEAR",
      "hint range is NEAR within 3 m", { nearHint });
    ok(!!farHint && String(farHint.range).toUpperCase() === "FAR",
      "hint range is FAR beyond 3 m", { farHint });
  });

  group("detector_hand", () => {
    /* docs/19 §5.3/§7 detector_hand: RMB carries the SAME detector group into the
     * lower-right hand pose (camera-space (0.28,-0.12,-0.73), 0.793 m), the dial
     * normal follows the camera VIEW AXIS (not the lens vector), the rendered
     * needle matches the hint bearing, the proxy leaves getInteractables(), and
     * stow/reset restore the exact frozen table pose. */
    const detectorGroupCount = () => findMeshes((object) => objectName(object) === "foilDetector").length;
    const cameraPlayerPose = () => {
      const view = safe(() => world.getView(), null) || {};
      const camera = world.camera;
      return {
        x: camera.position.x, y: camera.position.y, z: camera.position.z,
        yaw: isNum(view.yaw) ? Number(view.yaw) : 0,
      };
    };
    const worldQuatOf = (object) => {
      const quat = new THREE.Quaternion();
      object.getWorldQuaternion(quat);
      return quat;
    };
    const wrapAngle = (value) => {
      let angle = Number(value) || 0;
      while (angle > Math.PI) angle -= Math.PI * 2;
      while (angle < -Math.PI) angle += Math.PI * 2;
      return angle;
    };
    viewReset({ nodes: ["t3-detector"], challenge: 3,
      golden: { mode: "detector", state: "revealed", source: "detector", x: 2.0, y: 1.0, z: 0.2 } });
    safe(() => magic.reset(state));
    step(3);
    setCameraPose(1.35, 1.6, -1.25, 1.02, -0.04);
    /* table needle tracks with dt*7 smoothing: let it settle on the compass bearing */
    step(45);
    const detectorGroup = namedMesh("foilDetector");
    ok(!!detectorGroup, "the foil detector group exists in the scene");
    eq(detectorGroupCount(), 1, "exactly ONE detector group/model (reused when carried)");
    const before = safe(() => magic.getDetectorState(), null) || {};
    ok(before.carried === false && before.mode === "table", "the detector starts on the table",
      { carried: before.carried, mode: before.mode });
    ok(before.proxyVisible === true, "the table pick proxy is visible before the carry");
    eq((safe(() => magic.getInteractables(), []) || []).length, 1, "one detector raycast target on the table");
    const tablePose = before.tablePose || {};
    approx(tablePose.position && tablePose.position.x, 2.65, 1e-6, "table pose x 2.65");
    approx(tablePose.position && tablePose.position.y, 0.95, 1e-6, "table pose y = table top 0.95");
    approx(tablePose.position && tablePose.position.z, 0.15, 1e-6, "table pose z 0.15");
    const compass = Math.atan2(2.0 - 2.65, -(0.2 - 0.15));
    approx(before.needleAngle, compass, 0.03, "desktop needleAngle is the world compass bearing (table behaviour unchanged)");
    approx(before.needleScreenAngle, before.needleAngle, 1e-9, "desktop needleScreenAngle mirrors the needle angle");
    /* carry: the proxy leaves the raycast list immediately */
    const carry = safe(() => magic.setDetectorCarry(state, true), null);
    ok(!!carry && carry.ok === true && carry.carried === true,
      "magic.setDetectorCarry(state,true) -> {ok:true,carried:true}", carry);
    eq(magic.isDetectorCarried(), true, "magic.isDetectorCarried() is true after the carry");
    eq((safe(() => magic.getInteractables(), []) || []).length, 0,
      "the detector table proxy leaves getInteractables() while carried");
    const proxyObject = namedMesh("detectorTarget");
    ok(!!proxyObject && proxyObject.visible === false, "the detector table proxy object is hidden while carried");
    ok((safe(() => magic.getDetectorState(), null) || {}).mode === "carrying",
      "the mode is 'carrying' during the 240 ms lift");
    step(45);
    world.scene.updateMatrixWorld(true);
    const carried = safe(() => magic.getDetectorState(), null) || {};
    ok(carried.carried === true && carried.mode === "hand", "the carried detector settles in hand mode",
      { carried: carried.carried, mode: carried.mode });
    ok(!!carried.handPose, "getDetectorState().handPose exists while carried");
    ok(carried.visible === true, "the carried detector group is visible");
    const camera = world.camera;
    const measuredSpace = new THREE.Vector3().subVectors(
      detectorGroup.getWorldPosition(new THREE.Vector3()), camera.position
    ).applyQuaternion(new THREE.Quaternion().copy(camera.quaternion).invert());
    approx(measuredSpace.x, 0.28, 0.02, "hand-pose camera-space x ~ 0.28");
    approx(measuredSpace.y, -0.12, 0.02, "hand-pose camera-space y ~ -0.12");
    approx(measuredSpace.z, -0.73, 0.02, "hand-pose camera-space z ~ -0.73");
    const cameraDistance = measuredSpace.length();
    approx(cameraDistance, 0.793, 0.02, "the held detector sits ~0.793 m in front of the eye");
    ok(cameraDistance <= 0.8, "the held detector stays inside 0.8 m of the camera",
      { cameraDistance: round3(cameraDistance) });
    const handPose = carried.handPose || {};
    approx(handPose.cameraSpace && handPose.cameraSpace.x, measuredSpace.x, 0.003,
      "handPose.cameraSpace reports the measured offset x");
    approx(handPose.cameraSpace && handPose.cameraSpace.y, measuredSpace.y, 0.003,
      "handPose.cameraSpace reports the measured offset y");
    approx(handPose.cameraSpace && handPose.cameraSpace.z, measuredSpace.z, 0.003,
      "handPose.cameraSpace reports the measured offset z");
    approx(handPose.distance, cameraDistance, 0.003, "handPose.distance reports the measured camera distance");
    /* the whole physical detector must be inside the 1280x720 (fov 70, 16:9) view:
     * project the REAL vertices of every detector mesh to NDC (an AABB over the
     * torus bezel would over-estimate the empty near corners). */
    camera.aspect = 1280 / 720;
    if (typeof camera.updateProjectionMatrix === "function") camera.updateProjectionMatrix();
    world.scene.updateMatrixWorld(true);
    const detectorMeshes = (detectorGroup ? descendants(detectorGroup) : [])
      .filter((object) => object.isMesh && object.geometry);
    ok(detectorMeshes.length >= 7,
      "the detector model has its base/housing/lid/knob/dial/glass/bezel/needle meshes",
      { count: detectorMeshes.length, names: detectorMeshes.map(objectName) });
    let frameFits = detectorMeshes.length >= 7;
    let verticesProjected = 0;
    const union = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
    for (const mesh of detectorMeshes) {
      const bounds = objectNdcVertexBounds(mesh);
      if (!bounds || bounds.behind > 0) { frameFits = false; continue; }
      verticesProjected += bounds.vertices;
      union.minX = Math.min(union.minX, bounds.minX);
      union.maxX = Math.max(union.maxX, bounds.maxX);
      union.minY = Math.min(union.minY, bounds.minY);
      union.maxY = Math.max(union.maxY, bounds.maxY);
    }
    ok(verticesProjected > 0, "the detector vertices project into the camera frustum",
      { verticesProjected });
    ok(frameFits && union.minX >= -1 && union.maxX <= 1 && union.minY >= -1 && union.maxY <= 1,
      "the complete carried detector (bezel + dial + needle) is inside the frame at fov 70 / 16:9",
      { ndcBounds: union, verticesProjected });
    ok(union.minX >= -1 && union.maxX <= 1 && union.minY >= -1 && union.maxY <= 1
      && (union.minX + union.maxX) / 2 > 0.1 && (union.minY + union.maxY) / 2 < -0.05,
      "the carried detector sits in the lower-right of the frame",
      { ndcBounds: union, center: { x: round3((union.minX + union.maxX) / 2), y: round3((union.minY + union.maxY) / 2) } });
    /* the dial faces the CAMERA VIEW AXIS (not the lens-centre vector) */
    const dial = namedMesh("detectorDialMesh");
    const needle = namedMesh("detectorNeedle");
    ok(!!dial && !!needle, "the detector dial + needle meshes exist");
    if (dial && needle) {
      const dialQuat = worldQuatOf(dial);
      const dialNormal = new THREE.Vector3(0, 0, 1).applyQuaternion(dialQuat).normalize();
      const cameraBackward = new THREE.Vector3(0, 0, 1).applyQuaternion(camera.quaternion).normalize();
      const facingDot = dialNormal.dot(cameraBackward);
      ok(facingDot >= Math.cos((2 * Math.PI) / 180),
        "the dial normal is the camera-facing axis (<= 2 deg from the view axis, not the lens vector)",
        { facingDot: round3(facingDot), dialNormal: cloneVector(dialNormal), cameraBackward: cloneVector(cameraBackward) });
      const dialUp = new THREE.Vector3(0, 1, 0).applyQuaternion(dialQuat).normalize();
      const cameraUp = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion).normalize();
      ok(dialUp.dot(cameraUp) >= Math.cos((3 * Math.PI) / 180),
        "the dial +y stays aligned to screen +y (<= 3 deg)",
        { upDot: round3(dialUp.dot(cameraUp)) });
      /* rendered needle screen direction must match the hint arrow/bearing */
      const hint = safe(() => magic.getDetectorHint(state, cameraPlayerPose()), null);
      ok(!!hint && hint.known === true, "the HUD hint is known while carried", hint);
      if (hint) {
        const needleWorld = new THREE.Vector3(0, 1, 0).applyQuaternion(worldQuatOf(needle)).normalize();
        const needleCamera = needleWorld.clone()
          .applyQuaternion(new THREE.Quaternion().copy(camera.quaternion).invert());
        const screenAngle = Math.atan2(needleCamera.x, needleCamera.y);
        const screenErrorDeg = Math.abs(wrapAngle(screenAngle - hint.bearing)) * (180 / Math.PI);
        ok(screenErrorDeg <= 45,
          "the rendered needle points along the hint arrow bearing (<= 45 deg)",
          { screenAngle: round3(screenAngle), hintBearing: round3(hint.bearing), errorDeg: round3(screenErrorDeg), arrow: hint.arrow });
        approx(carried.needleScreenAngle, hint.bearing, 0.02,
          "getDetectorState().needleScreenAngle == hint.bearing (screen clockwise from up)");
        approx(carried.needleAngle, -hint.bearing, 0.02, "carried needleAngle == -hint.bearing");
        approx(carried.targetBearing, hint.bearing, 0.02, "getDetectorState().targetBearing == hint.bearing");
        approx(carried.targetDistance, hint.distance, 0.02, "getDetectorState().targetDistance == hint.distance");
      }
      ok(carried.targetKnown === true, "getDetectorState().targetKnown is true with a golden target");
    }
    /* stow: 220 ms back to the EXACT table pose, proxy restored afterwards */
    const stow = safe(() => magic.setDetectorCarry(state, false), null);
    ok(!!stow && stow.ok === true && stow.carried === false,
      "magic.setDetectorCarry(state,false) -> {ok:true,carried:false}", stow);
    eq(magic.isDetectorCarried(), false, "isDetectorCarried() is false after the stow request");
    eq((safe(() => magic.getDetectorState(), null) || {}).mode, "stowing",
      "the mode is 'stowing' during the 220 ms return");
    eq((safe(() => magic.getInteractables(), []) || []).length, 0,
      "the detector proxy stays non-raycastable during the stow animation");
    step(20);
    world.scene.updateMatrixWorld(true);
    const stowed = safe(() => magic.getDetectorState(), null) || {};
    eq(stowed.mode, "table", "the stow finishes in table mode");
    eq(stowed.carried, false, "the stowed detector reports carried:false");
    const stowedPosition = detectorGroup ? detectorGroup.getWorldPosition(new THREE.Vector3()) : null;
    ok(!!stowedPosition && vectorDistance(stowedPosition, { x: 2.65, y: 0.95, z: 0.15 }) <= 1e-6,
      "the stow restores the exact frozen table pose", { stowedPosition });
    if (stowedPosition) {
      const stowedQuat = worldQuatOf(detectorGroup);
      approx(stowedQuat.x, 0, 1e-9, "stow restores the identity quaternion x");
      approx(stowedQuat.y, 0, 1e-9, "stow restores the identity quaternion y");
      approx(stowedQuat.z, 0, 1e-9, "stow restores the identity quaternion z");
      approx(stowedQuat.w, 1, 1e-9, "stow restores the identity quaternion w");
    }
    ok(stowed.proxyVisible === true, "the stow restores the table pick proxy");
    eq((safe(() => magic.getInteractables(), []) || []).length, 1,
      "the detector is raycastable again after the stow");
    ok(!!proxyObject && proxyObject.visible === true, "the detector table proxy object is visible again");
    eq(stowed.heldQuat, null, "the stow clears heldQuat");
    /* reset()/pause put the detector back on the table too */
    ok((safe(() => magic.setDetectorCarry(state, true), null) || {}).ok === true,
      "carry again for the reset test");
    step(30);
    eq(magic.isDetectorCarried(), true, "carried before the reset");
    safe(() => magic.reset(state));
    const resetDetector = safe(() => magic.getDetectorState(), null) || {};
    eq(resetDetector.carried, false, "reset() clears the carried flag");
    eq(resetDetector.mode, "table", "reset() restores table mode");
    eq(resetDetector.proxyVisible, true, "reset() restores the table pick proxy");
    eq((safe(() => magic.getInteractables(), []) || []).length, 1, "reset() restores the raycast target");
    world.scene.updateMatrixWorld(true);
    const resetPosition = detectorGroup ? detectorGroup.getWorldPosition(new THREE.Vector3()) : null;
    ok(!!resetPosition && vectorDistance(resetPosition, { x: 2.65, y: 0.95, z: 0.15 }) <= 1e-6,
      "reset() restores the exact frozen table pose", { resetPosition });
    /* no golden target: hint known:false, needle idles, still carry-able */
    viewReset({ nodes: ["t3-detector"], challenge: 3,
      golden: { mode: "detector", state: "pending", source: "detector" } });
    safe(() => magic.reset(state));
    step(5);
    const pendingHint = safe(() => magic.getDetectorHint(state, cameraPlayerPose()), null);
    ok(!!pendingHint && pendingHint.known === false,
      "the hint reports known:false with no resolvable golden target", pendingHint);
    ok((safe(() => magic.setDetectorCarry(state, true), null) || {}).ok === true,
      "the detector can still be carried with no golden target");
    step(45);
    const idle = safe(() => magic.getDetectorState(), null) || {};
    ok(idle.carried === true && idle.mode === "hand", "the detector is in hand with no target");
    eq(idle.targetKnown, false, "targetKnown is false with no target");
    ok(isNum(idle.needleAngle) && Math.abs(idle.needleAngle) <= 0.46,
      "no target -> slow idle needle swing (|needleAngle| <= 0.46 rad)", { needleAngle: idle.needleAngle });
    approx(idle.needleScreenAngle, -idle.needleAngle, 1e-3,
      "the idle needleScreenAngle mirrors needleAngle");
    /* not owned: refuse the carry, no model/proxy exposed */
    viewReset({ nodes: [] });
    safe(() => magic.reset(state));
    step(2);
    const refused = safe(() => magic.setDetectorCarry(state, true), null);
    ok(!!refused && refused.ok === false && refused.carried === false && refused.reason === "notOwned",
      "setDetectorCarry refuses when t3-detector is not owned", refused);
    eq(magic.isDetectorCarried(), false, "a refused carry leaves the detector on the table");
    eq((safe(() => magic.getDetectorState(), null) || {}).installed, false,
      "the detector reports installed:false when not owned");
    eq(detectorGroupCount(), 1, "still exactly one detector group after the carry/stow/reset cycles");
  });

  group("magic_motes_carriers", () => {
    /* docs/17 §8: all magic is light motes; the old magic hands are gone and the
     * motes carry readable chocolate/box models (box, wrapped, bare). */
    ok(!!magic, "magic.js loaded for the automation visuals");
    if (!magic) return;
    ok(!/buildHands|drawMagicHand|composeHands|M\.hands|handSprites/.test(magicSource),
      "magic.js no longer builds magic hands");
    ok(!/magicHand/i.test(materialsSource) && materialsPainters.indexOf("magicHand") < 0,
      "no magic-hand texture painter remains");
    ok(!/mechanicalArm|machineArm|robotArm|robot/i.test(magicSource),
      "magic has no mechanical arm/robot models");
    eq(materialsPainters.indexOf("magicHand"), -1, "materials have no magicHand painter");
    viewReset({ nodes: ["t2-auto-pry", "t2-auto-unwrap", "t2-auto-export"], challenge: 2 });
    if (magic && magic.reset) safe(() => magic.reset(state));
    step(2);
    let magicState = safe(() => magic.getState(), null) || {};
    eq(magicState.hands, 0, "magic state reports zero hands");
    eq(magicState.handsRemoved, true, "magic state reports handsRemoved:true");
    eq(Number(magicState.counts && magicState.counts.hands), 0, "magic counts.hands is 0");
    ok(!magicState.counts || !("handSprites" in magicState.counts),
      "magic counts have no handSprites field", { counts: magicState.counts });
    ok(!!magicState.carriers && magicState.carriers.total >= 5,
      "magic carriers exist (box carrier + cocoa carriers)", { carriers: magicState.carriers });
    const carrierModels = magicState.carrierModels || null;
    ok(!!carrierModels, "magic exposes the carrier model facts", { carrierModels });
    if (carrierModels) {
      eq(magicState.carriers && magicState.carriers.box && magicState.carriers.box.model,
        "miniChocolateBox", "stage-1 carrier carries a mini chocolate box model");
      const boxParts = carrierModels.box && Array.isArray(carrierModels.box.parts)
        ? carrierModels.box.parts : [];
      ok(boxParts.indexOf("carrierBoxBody") >= 0 && boxParts.indexOf("carrierBoxLid") >= 0
        && boxParts.indexOf("carrierBoxRim") >= 0,
        "the box carrier is readable (body + lid + rim)", { boxParts });
      eq(carrierModels.cocoa && carrierModels.cocoa.wrapped, "carrierWrappedChocolate",
        "stage-2 carrier carries a wrapped-chocolate model");
      eq(carrierModels.cocoa && carrierModels.cocoa.bare, "carrierBareChocolate",
        "stage-2/3 carrier carries a bare-chocolate model");
      ok(!!(carrierModels.cocoa && carrierModels.cocoa.materials
        && carrierModels.cocoa.materials.wrapped === "wrappedChocolate"
        && carrierModels.cocoa.materials.bare === "chocolate"),
        "carrier chocolate models use wrappedChocolate/chocolate maps", { materials: carrierModels.cocoa && carrierModels.cocoa.materials });
    }
    const drive = (events, seconds) => {
      const frames = Math.max(1, Math.round((seconds || 0.05) * 60));
      for (let i = 0; i < frames; i += 1) {
        safe(() => magic.update(1 / 60, state, i === 0 ? events : []));
      }
    };
    const exposedIndex = exposedCrateIndex();
    drive([{ type: "autoBoxPlaced", crate: exposedIndex, slot: 0 }], 0.2);
    magicState = safe(() => magic.getState(), null) || {};
    ok(!!(magicState.carriers && magicState.carriers.box
      && magicState.carriers.box.visible === true && magicState.carriers.box.active === true),
      "stage-1 box carrier is visible and active during its flight",
      { box: magicState.carriers && magicState.carriers.box });
    const carrierBoxMeshes = findMeshes((object) => /^carrierBox/.test(objectName(object)));
    ok(carrierBoxMeshes.length >= 3, "the scene graph contains the box carrier body/lid/rim meshes",
      { names: carrierBoxMeshes.map(objectName) });
    ok(carrierBoxMeshes.some((object) => object.visible === true),
      "the box carrier model is visible in the scene");
    if (carrierBoxMeshes.length) {
      const carrierBoxSize = geometrySize(carrierBoxMeshes[0].geometry);
      ok(!!carrierBoxSize && carrierBoxSize.x > 0.05 && carrierBoxSize.x < 0.4,
        "the box carrier model is a miniature (readable, not full size)", { carrierBoxSize });
    }
    drive([{ type: "autoUnwrapPiece", slot: 0, output: { kind: "tray" } }], 0.1);
    magicState = safe(() => magic.getState(), null) || {};
    ok(Number(magicState.carriers && magicState.carriers.cocoa
      && magicState.carriers.cocoa.stage2Active) >= 1,
      "stage-2 unwrap carrier is active", { cocoa: magicState.carriers && magicState.carriers.cocoa });
    ok(Number(magicState.carriers && magicState.carriers.cocoa
      && magicState.carriers.cocoa.wrappedVisible) >= 1,
      "the stage-2 carrier visibly carries the wrapped chocolate", { cocoa: magicState.carriers && magicState.carriers.cocoa });
    drive([], 0.12);
    magicState = safe(() => magic.getState(), null) || {};
    ok(Number(magicState.carriers && magicState.carriers.cocoa
      && magicState.carriers.cocoa.scrapsVisible) >= 1,
      "foil scraps are carried during the unwrap peel", { cocoa: magicState.carriers && magicState.carriers.cocoa });
    drive([], 0.38);
    magicState = safe(() => magic.getState(), null) || {};
    ok(Number(magicState.carriers && magicState.carriers.cocoa
      && magicState.carriers.cocoa.bareVisible) >= 1,
      "the stage-2 carrier peels to a bare chocolate", { cocoa: magicState.carriers && magicState.carriers.cocoa });
    const carrierWrapped = findMeshes((object) => /^carrierWrappedChocolate/.test(objectName(object)));
    const carrierBare = findMeshes((object) => /^carrierBareChocolate/.test(objectName(object)));
    ok(carrierWrapped.length >= 1 && carrierBare.length >= 1,
      "wrapped + bare carrier chocolate models exist in the scene",
      { wrapped: carrierWrapped.map(objectName), bare: carrierBare.map(objectName) });
    for (const object of carrierWrapped.concat(carrierBare)) {
      const info = materialInfo(object.material);
      ok(!!(info && info.hasMap && info.mapImage && info.mapImage.width >= 128),
        "carrier chocolate model uses a painted chocolate map", { name: objectName(object), material: info });
      break;
    }
    drive([{ type: "autoExportPiece", source: { kind: "tray" } }], 0.1);
    magicState = safe(() => magic.getState(), null) || {};
    ok(Number(magicState.carriers && magicState.carriers.cocoa
      && magicState.carriers.cocoa.stage3Active) >= 1,
      "stage-3 export carrier is active", { cocoa: magicState.carriers && magicState.carriers.cocoa });
    ok(!magicState.carrierModels || !/mechanical|robot|arm/i.test(JSON.stringify(magicState.carrierModels)),
      "carrier models stay magical (no mechanical arm/robot models)");
    /* Light motes: visible, varied sizes, warm/cool/gold palette, refined look. */
    magicState = safe(() => magic.getState(), null) || {};
    ok(!!(magicState.motes && magicState.motes.visible === true),
      "light motes are visible during the automation beats", { motes: magicState.motes });
    ok(Number(magicState.motes && magicState.motes.count) > 0,
      "motes are actually rendered (count > 0)", { motes: magicState.motes });
    ok(!!(magicState.motes && magicState.motes.palette === "cool/warm/gold"),
      "motes use the refined cool/warm/gold palette", { motes: magicState.motes });
    ok(!!(magicState.motes && magicState.motes.pulse === true),
      "motes pulse (animated light shader/scale)", { motes: magicState.motes });
    ok(!!(magicState.trails && isNum(magicState.trails.count)),
      "magic trails are reported separately from the motes", { trails: magicState.trails });
    ok(Number(magicState.drawCalls) <= 40,
      "magic draw calls stay within the light-mote budget", { drawCalls: magicState.drawCalls });
    const moteMesh = firstInstancedByName(/magicMotes|magicTrail|magicDust/i);
    if (moteMesh) {
      const sizes = [];
      for (let i = 0; i < Math.min(12, moteMesh.count); i += 1) {
        const instance = instanceMatrixInfo(moteMesh, i);
        if (instance && !instance.hidden) sizes.push(instance.sx);
      }
      const uniqueSizes = new Set(sizes.map((value) => Math.round(value * 1000) / 1000));
      ok(uniqueSizes.size >= 2, "light motes have varied sizes (refined, not uniform blobs)",
        { sizes: Array.from(uniqueSizes).slice(0, 8) });
    }
    const handSprites = findMeshes((object) => object.isSprite && /hand/i.test(objectName(object)));
    eq(handSprites.length, 0, "no magic-hand sprites remain in the scene graph",
      { names: handSprites.map(objectName) });
  });

  group("slowmo_hook", () => {
    ok(typeof safe(() => world.setAnimationScale, null) === "function", "scene exposes setAnimationScale(scale)");
    ok(typeof safe(() => world.getAnimationScale, null) === "function", "scene exposes getAnimationScale()");
    if (typeof world.setAnimationScale === "function" && typeof world.getAnimationScale === "function") {
      const before = world.getAnimationScale();
      safe(() => world.setAnimationScale(0.35));
      approx(world.getAnimationScale(), 0.35, 1e-6, "setAnimationScale(0.35) applies the golden slow-mo");
      safe(() => world.setAnimationScale(before));
      approx(world.getAnimationScale(), before, 1e-6, "animation scale restores after the slow-mo");
    }
  });
}

/* ================================================================== *
 * main
 * ================================================================== */
let exitCode = 0;
const auditHeader = [
  "The Golden Wrapper v0.7.4 - scene probe --audit (pre-fix evidence, browser-free)",
  "generated: " + STARTED_AT,
  "source: real .tmp/vendor/three.inline.js + real src/world/materials.js + scene.js + pile.js (+ magic.js)",
  "contract: docs/16-v0.7.4-contract.md sections 1 and 10",
  "helper: python tools/scene_probe.py --audit",
  "",
];

if (MODE === "audit") {
  if (loadErrors.some((entry) => /three\.inline/.test(entry)) || !THREE) {
    console.log("SCENE-PROBE FATAL: real three.js could not be loaded: " + JSON.stringify(loadErrors));
    process.exitCode = 2;
  } else {
    collectAudit();
    auditLines.push("");
    auditLines.push("--- docs/16 section 1 pre-fix checkpoints ---");
    const checkpoint = [
      ["bug a hand", "heldChocoMesh is a single WRAP mesh tinted brown; no bare mesh", "hand.wrapped.mesh + hand.bare.mesh above"],
      ["bug b open shell", "repeatedTexture('wood') null, shell map null, white/grey faces", "shell.hasMap / shell.whiteVertices / shell.mesh.material.mapImage above"],
      ["bug b flush", "closed crate + label hidden one frame AFTER openCrate", "flush.crate.* / flush.label.* above"],
      ["aesthetic 1 label", "shake moves the crate body but not the label", "rattle.samples labelDelta above"],
      ["aesthetic 2 box", "body+lid only (children=0); absolute lid floats when the body tilts 90 degrees", "box.bodyChildren / box.pour.gapMax above"],
      ["aesthetic 3 layout", "table 8.4 / dock 4.60 long belt 5.1-7.5 / service alley", "layout.getSceneQA, rig.conveyorBelt, scene.alleyObjects above"],
      ["aesthetic 4 empty box", "empty box visible at opacity 1 until the fixed stack empties", "empty.marksAfterPourEnd / empty.fadeSeconds above"],
      ["golden / detector", "stretched golden nugget; mechanical objects.js instead of magic detector", "golden.meshCount / magic.* above"],
    ];
    for (const [name, before, observed] of checkpoint) {
      auditLines.push("CHECKPOINT " + name);
      auditLines.push("  expected-before: " + before);
      auditLines.push("  observed:        " + observed);
    }
    auditLines.push("");
    auditLines.push("--- expected-after (docs/16 section 10; asserted by default mode) ---");
    for (const line of [
      "shell: repeatedTexture('woodCrate') map, no white/grey faces, closed crate + label hidden immediately",
      "hand: separate wrapped/bare InstancedMeshes, wrapped/bare geometry + material, getHandState().visibleMesh",
      "stacks: separate wrapped/bare meshes, bare stack uses CHOCO geometry + chocolate map",
      "rattle: label moves with the body or is hidden during the shake, restores afterwards",
      "box: body pivot front-bottom + rear-hinged lid + liner + 60 chocolates (3x2x10), no separation, no table penetration",
      "empty box: fades 0.4-0.6 s after the pour ends and removes the occluder (does not wait for the stack)",
      "layout: table 7.4 at (0.4,0.6), short belt x[6.3,7.5], no alley, hatch black-gradient mask",
      "golden: gold bar with twisted ends + warm emissive + glow; detector: magic prop at (2.65,0.15) + hint proxy",
    ]) {
      auditLines.push("EXPECTED-AFTER " + line);
    }

    const reportPath = OUT_PATH || "";
    if (reportPath) {
      try {
        fs.mkdirSync(path.dirname(reportPath), { recursive: true });
        fs.writeFileSync(reportPath, auditHeader.concat(auditLines).join("\n") + "\n", "utf8");
      } catch (error) {
        console.log("SCENE-PROBE WARNING: could not write audit report: " + ((error && error.message) || String(error)));
      }
    }
    console.log("AUDIT FACTS " + auditLines.filter((line) => line.startsWith("FACT ")).length
      + " report=" + (reportPath || "(stdout only)"));
    const interesting = [
      "shell.hasMap", "shell.whiteVertices", "flush.crate.sameTurn", "flush.label.sameTurn",
      "hand.wrapped.state", "rattle.samples", "box.bodyChildren", "box.closedGap",
      "box.pour.gapMax", "box.pour.layout", "empty.fadeSeconds", "empty.marksAfterPourEnd",
      "rig.conveyorBelt", "scene.alleyObjects", "golden.meshCount", "magic.present",
    ];
    for (const key of interesting) {
      if (key in facts) {
        let text;
        try { text = JSON.stringify(facts[key]); } catch (error) { text = String(facts[key]); }
        if (text && text.length > 400) text = text.slice(0, 400) + "...";
        console.log("  " + key + " = " + text);
      }
    }
    console.log("RESULT: AUDIT");
    exitCode = 0;
  }
} else {
  if (!THREE) {
    console.log("SCENE-PROBE FATAL: real three.js could not be loaded: " + JSON.stringify(loadErrors));
    exitCode = 2;
  } else if (!sceneReady || !rigReady) {
    console.log("SCENE-PROBE FATAL: scene/rig could not be built (sceneReady=" + sceneReady
      + " rigReady=" + rigReady + "): " + JSON.stringify({ sceneInitError, loadErrors }));
    exitCode = 2;
  } else {
    collectAssertions();

    const totalChecks = checks.length;
    const passedChecks = checks.filter((entry) => entry.ok).length;
    const failedGroups = groupResults.filter((entry) => entry.error || entry.passed !== entry.total);
    console.log("");
    console.log("CHECKS " + passedChecks + "/" + totalChecks);
    console.log("GROUPS " + (groupResults.length - failedGroups.length) + "/" + groupResults.length);
    const failedChecks = checks.filter((entry) => !entry.ok);
    const summary = [
      "",
      "The Golden Wrapper v0.7.7 - scene probe (post-fix assertions, browser-free)",
      "generated: " + STARTED_AT,
      "contract: docs/20-v0.7.7-contract.md section 5",
      "",
    ];
    for (const entry of groupResults) {
      summary.push("GROUP " + entry.name + " " + (entry.error || entry.passed !== entry.total ? "FAIL" : "PASS")
        + " " + entry.passed + "/" + entry.total);
      if (entry.error) summary.push("  HARNESS-ERROR :: " + String(entry.error).split("\n").slice(0, 6).join(" | "));
      for (const check of checks.filter((item) => item.group === entry.name)) {
        /* checks are not tagged per group; failure lines are appended below */
      }
    }
    summary.push("");
    if (failedChecks.length) {
      summary.push("FAILED CHECKS:");
      for (const entry of failedChecks) {
        let text;
        try { text = JSON.stringify(entry.detail); } catch (error) { text = String(entry.detail); }
        if (text && text.length > 600) text = text.slice(0, 600) + "...";
        summary.push("  FAIL " + entry.label + (entry.detail === null ? "" : " :: " + text));
      }
    }
    summary.push("");
    summary.push("CHECKS " + passedChecks + "/" + totalChecks);
    summary.push("GROUPS " + (groupResults.length - failedGroups.length) + "/" + groupResults.length);
    if (OUT_PATH) {
      try {
        fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
        fs.writeFileSync(OUT_PATH, summary.join("\n") + "\n", "utf8");
      } catch (error) {
        console.log("SCENE-PROBE WARNING: could not write report: " + ((error && error.message) || String(error)));
      }
    }
    if (failedGroups.length) {
      console.log("RESULT: FAIL groups=" + failedGroups.map((entry) => entry.name).join(",")
        + " checks=" + passedChecks + "/" + totalChecks);
      process.exitCode = 1;
    } else {
      console.log("RESULT: PASS groups=" + groupResults.length + " checks=" + passedChecks + "/" + totalChecks);
      process.exitCode = 0;
    }
  }
}

if (exitCode !== 0) process.exitCode = exitCode;
"""


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="The Golden Wrapper v0.7.8 browser-free scene probe "
                    "(real three.js r158 + real materials/scene/pile; no browser).")
    parser.add_argument("--audit", action="store_true",
                        help="record the pre-fix facts to .tmp/qa/scene-probe-before.txt (no assertions)")
    parser.add_argument("--rev", default="HEAD",
                        help="git revision whose frozen sources --audit measures (default HEAD)")
    parser.add_argument("--worktree", action="store_true",
                        help="with --audit: measure the current working tree instead of the frozen git revision")
    parser.add_argument("--node", default="node", help="Node executable path (default: node from PATH)")
    parser.add_argument("--out", default=None, help="override the report output path")
    parser.add_argument("--verbose", action="store_true", help="print extra harness progress")
    args = parser.parse_args(argv)

    missing = [relative for relative in REQUIRED_FILES if not (ROOT / relative).is_file()]
    if not THREE_JS.is_file():
        missing.append(".tmp/vendor/three.inline.js (run: python tools/vendor_three.py)")
    if missing:
        print("[scene_probe] FAIL: missing source file(s): " + ", ".join(missing))
        return 1

    snapshot_dir: Path | None = None
    if args.audit and not args.worktree:
        snapshot_dir = prepare_git_snapshot(args.rev)
        if snapshot_dir:
            print(f"[scene_probe] audit snapshot: {args.rev} -> {snapshot_dir.relative_to(ROOT)}")
        else:
            print(f"[scene_probe] WARNING: could not extract git {args.rev} sources; "
                  "auditing the current working tree instead")

    node = shutil.which(args.node) or (str(args.node) if Path(args.node).is_file() else None)
    if not node:
        print(f"[scene_probe] FAIL: Node executable not found ({args.node!r}); pass --node PATH")
        return 1

    QA_DIR.mkdir(parents=True, exist_ok=True)
    RUN_JS_PATH.write_text(RUN_JS.lstrip("\n"), encoding="utf-8")
    mode = "audit" if args.audit else "assert"
    out_path = Path(args.out) if args.out else (AUDIT_OUT if args.audit else ASSERT_OUT)
    if not out_path.is_absolute():
        out_path = (ROOT / out_path).resolve()

    print(f"[scene_probe] node: {node}")
    print(f"[scene_probe] harness: {RUN_JS_PATH.relative_to(ROOT)}")
    print("[scene_probe] sources: real .tmp/vendor/three.inline.js + src/world/materials.js + "
          "scene.js + pile.js (+ magic.js if present), THREE/DOM/Canvas stubbed")
    started = time.monotonic()
    try:
        completed = subprocess.run(
            [node, str(RUN_JS_PATH), str(ROOT), mode, str(out_path), str(snapshot_dir or "")],
            cwd=str(ROOT), capture_output=True, text=True, encoding="utf-8",
            errors="replace", timeout=600)
    except subprocess.TimeoutExpired:
        print("[scene_probe] FAIL: Node harness timed out after 600 s")
        return 1
    except OSError as exc:
        print(f"[scene_probe] FAIL: could not launch Node: {exc}")
        return 1
    elapsed = time.monotonic() - started
    if completed.stdout:
        sys.stdout.write(completed.stdout)
        if not completed.stdout.endswith("\n"):
            sys.stdout.write("\n")
    if completed.stderr:
        sys.stderr.write(completed.stderr)
        if not completed.stderr.endswith("\n"):
            sys.stderr.write("\n")
    result = "PASS" if completed.returncode == 0 else ("FAIL" if completed.returncode == 1 else "FATAL")
    print(f"[scene_probe] mode: {mode}  report: {out_path.relative_to(ROOT) if out_path.is_relative_to(ROOT) else out_path}")
    print(f"[scene_probe] elapsed: {elapsed:.1f} s")
    print(f"[scene_probe] RESULT: {result} (node exit {completed.returncode})")
    return 0 if completed.returncode == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
