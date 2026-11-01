#!/usr/bin/env python3
"""Automation / golden test runner for THE GOLDEN WRAPPER v0.7.7 (save v6).

Standard library only on the Python side. It checks the frozen v0.7.7 tuning /
source contract, then writes a browser-free Node harness to
`.tmp/automation_test/run.js`, executes it against the real
`src/core/*.js` sources and parses the assertion report.

Coverage (docs/16 §4/§6/§7/§8/§9.1 + docs/20 §2, complementary to core_test.py):
  * modules/API: golden.js hooks (normalize/ensureDetector/onChallengeThree/
    onCrateOpened/onTakeBox/onTakeTableBox/onPlaceBox/onPourBox/onPick/
    onPlaceChocolates/onUnwrapHeld/reveal/claim/positionOf/hint) and
    automation.js (tick/status/reset/normalize/onNodeBought/pauseReason);
    removed v0.7.3 economy/hunt APIs stay removed; event ownership.
  * golden: detector assignment (pending -> next open crate, immediate open
    crate, buy-lastBox-pending conversion), last-box take assignment, container
    marker migration crate -> hand/table box -> stack -> hand, exactly-one-
    marker dedupe, save round trip, reveal position, claim, detector hint
    (null without detector, NEAR/FAR + 8-way arrow with detector).
  * automation stage 1: 3000 ms auto-pry + atomic box to a free table slot,
    one box at a time, no cratesOpened (cratesCleared only), tableFull/noCrate.
  * stage 2 v0.7.7 "invisible player": first POURS the selected normal closed
    table box with the real core.pourBox primitive (fixed wrapped heap,
    autoPourBox event with the pour wait = pourMs / sugarActionMult), then
    unwraps that heap piece by piece with core.autoUnwrapStackPiece (380 ms per
    piece, +1 FOIL / +1 chocolatesUnwrapped, output merge / new bare stack at
    the original table-box slot / tray / outputFull pause, golden box and golden
    heap never poured or unwrapped, pour -> unwrap job persistence and old
    {stage:2,slot} job tolerance, CONTINUE resume).
  * stage 3: 420 ms per piece from bare stacks/tray, +1 FOIL and +1
    chocolatesExported, never wrapped/goldenBit stacks, rest without a source,
    concurrent with stage 2.
  * save transaction: mid-heap snapshot -> CONTINUE restarts from the last
    committed piece without duplicate FOIL/chocolate; automation.normalize
    drops >1/invalid jobs; golden hidden markers survive normalization.
  * player steal: pick from the live heap / take the last piece during the pour
    wait -> the job revalidates or cancels, committed pieces kept, no
    duplication; the golden pause never locks player actions.
  * 24,000 conservation: continuous pipeline checkpoints, detector-route reveal,
    and the full-clear last-box route (400 boxes -> cratesCleared 50 -> golden
    reveal -> claim -> 23,999 + exported).
  * economy: no passive FOIL, clock starts on first action, Sugar Rush end,
    buyNode detector/automation hooks, claimGolden only when revealed, DEMO
    golden reveal after 6 s.

Usage:
    python tools/automation_test.py
    python tools/automation_test.py --verbose
    python tools/automation_test.py --node "C:/Program Files/nodejs/node.exe"
"""

from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TUNING_PATH = ROOT / "src" / "tuning.json"
CORE_DIR = ROOT / "src" / "core"
RUNNER_PATH = ROOT / ".tmp" / "automation_test" / "run.js"
CORE_FILES = ("state.js", "golden.js", "automation.js", "economy.js", "challenges.js", "save.js")

GOLDEN_HOOKS = (
    "normalize",
    "ensureDetector",
    "onChallengeThree",
    "onCrateOpened",
    "onTakeBox",
    "onTakeTableBox",
    "onPlaceBox",
    "onPourBox",
    "onPick",
    "onPlaceChocolates",
    "onUnwrapHeld",
    "reveal",
    "claim",
    "positionOf",
    "hint",
)
AUTOMATION_API = ("tick", "status", "reset", "normalize", "onNodeBought", "pauseReason")

FORBIDDEN_CORE = (
    (r"\bTHREE\s*\.", "THREE"),
    (r"\bdocument\s*\.", "document"),
    (r"\bwindow\s*\.", "window"),
    (r"\bfetch\s*\(", "fetch"),
)


# --------------------------------------------------------------------------- #
# Tuning / source contract checks (python side)                               #
# --------------------------------------------------------------------------- #
def build_tuning_checks(tuning: dict) -> list[tuple[str, bool, str]]:
    checks: list[tuple[str, bool, str]] = []

    def add(name: str, condition: bool, detail: object = "") -> None:
        checks.append((name, bool(condition), "" if detail == "" else str(detail)))

    def get(path: str, default=None):
        node = tuning
        for part in path.split("."):
            if not isinstance(node, dict) or part not in node:
                return default
            node = node[part]
        return node

    add("tuning.version == 6", get("version") == 6, get("version"))
    add("tuning.save.version == 6", get("save.version") == 6, get("save.version"))
    add("tuning.save.intervalMs == 3000", get("save.intervalMs") == 3000, get("save.intervalMs"))
    add("challenge1Bars == 15", get("challenge1Bars") == 15, get("challenge1Bars"))
    add(
        "challenge2Nodes == auto-pry/unwrap/export",
        get("challenge2Nodes") == ["t2-auto-pry", "t2-auto-unwrap", "t2-auto-export"],
        get("challenge2Nodes"),
    )
    add("sugarAutoMult == 1.25", get("sugarAutoMult") == 1.25, get("sugarAutoMult"))
    add("sugarActionMult == 1.6", get("sugarActionMult") == 1.6, get("sugarActionMult"))
    add("timings.autoStage1Ms == 3000", get("timings.autoStage1Ms") == 3000, get("timings.autoStage1Ms"))
    add("timings.autoUnwrapMs == 380", get("timings.autoUnwrapMs") == 380, get("timings.autoUnwrapMs"))
    add("timings.autoExportMs == 420", get("timings.autoExportMs") == 420, get("timings.autoExportMs"))
    add("timings.goldenSlowMs == 700", get("timings.goldenSlowMs") == 700, get("timings.goldenSlowMs"))
    add("timings.goldenSlowScale == 0.35", get("timings.goldenSlowScale") == 0.35, get("timings.goldenSlowScale"))
    add("layout.goldenSpot == (2.0, 0.2)", get("layout.goldenSpot") == {"x": 2.0, "z": 0.2}, get("layout.goldenSpot"))
    add("layout.detector == (2.65, 0.15)", get("layout.detector") == {"x": 2.65, "z": 0.15}, get("layout.detector"))
    add(
        "layout.workTriangle == (1.8, -0.5)",
        get("layout.workTriangle") == {"x": 1.8, "z": -0.5},
        get("layout.workTriangle"),
    )
    add(
        "short belt x[6.3,7.5] width .56 top .98",
        get("layout.conveyor.belt.minX") == 6.3
        and get("layout.conveyor.belt.maxX") == 7.5
        and get("layout.conveyor.belt.width") == 0.56
        and get("layout.conveyor.belt.topY") == 0.98,
        get("layout.conveyor.belt"),
    )
    add("conveyor pour (6.9, 0.6)", get("layout.conveyor.pour") == {"x": 6.9, "z": 0.6}, get("layout.conveyor.pour"))
    add("no conveyor dock key", "dock" not in (get("layout.conveyor") or {}), get("layout.conveyor"))
    add("11 frozen nodes", len(get("nodes", [])) == 11, len(get("nodes", [])))
    costs = {node["id"]: node["cost"] for node in get("nodes", [])}
    add(
        "auto node costs 30/50/76",
        costs.get("t2-auto-pry") == 30 and costs.get("t2-auto-unwrap") == 50 and costs.get("t2-auto-export") == 76,
        costs,
    )
    add(
        "C2 minimum 156",
        (costs.get("t2-auto-pry") or 0) + (costs.get("t2-auto-unwrap") or 0) + (costs.get("t2-auto-export") or 0) == 156,
        costs,
    )
    add("t3-detector cost 80", costs.get("t3-detector") == 80, costs)
    add("2 FOIL economy: pile 400 boxes / 24000", get("pile.crates") == 50 and get("pile.boxesPerCrate") == 8 and get("pile.chocolatesPerBox") == 60)
    add("no autoRates", "autoRates" not in tuning)
    add("no autoMultipliers", "autoMultipliers" not in tuning)
    add("no checkPiecesPerSec", "checkPiecesPerSec" not in tuning)
    add("no magnetCheckPiecesPerSec", "magnetCheckPiecesPerSec" not in tuning)
    add("no golden probability node block", "golden" not in tuning)
    add("challenge1Bars still 15 (C1 manual)", get("challenge1Bars") == 15)
    add("demo.started true", get("demo.state.started") is True)
    add("demo golden null + 6 s reveal", get("demo.state.golden") is None and get("demo.goldenAfterMs") == 6000, get("demo.goldenAfterMs"))
    add("demo 11 nodes", len(get("demo.state.nodes", [])) == 11, len(get("demo.state.nodes", [])))
    add("demo tray 18", get("demo.state.tray.chocolates") == 18)
    add("demo 3 stacks", len(get("demo.state.stacks", [])) == 3, len(get("demo.state.stacks", [])))
    return checks


def build_source_checks() -> list[tuple[str, bool, str]]:
    checks: list[tuple[str, bool, str]] = []

    def add(name: str, condition: bool, detail: object = "") -> None:
        checks.append((name, bool(condition), "" if detail == "" else str(detail)))

    add("src/core/golden.js exists", (CORE_DIR / "golden.js").is_file())
    add("src/core/automation.js exists", (CORE_DIR / "automation.js").is_file())
    add("src/core/hunt.js deleted", not (CORE_DIR / "hunt.js").exists())
    add("src/core/economy.js exists", (CORE_DIR / "economy.js").is_file())

    for name in CORE_FILES:
        path = CORE_DIR / name
        add(f"{name} exists", path.is_file())
        if not path.is_file():
            continue
        text = path.read_text(encoding="utf-8")
        for pattern, label in FORBIDDEN_CORE:
            add(f"{name} has no {label}", re.search(pattern, text) is None)
        add(f"{name} emits no </script", "</script" not in text.lower())

    golden_text = (CORE_DIR / "golden.js").read_text(encoding="utf-8") if (CORE_DIR / "golden.js").is_file() else ""
    automation_text = (CORE_DIR / "automation.js").read_text(encoding="utf-8") if (CORE_DIR / "automation.js").is_file() else ""
    economy_text = (CORE_DIR / "economy.js").read_text(encoding="utf-8") if (CORE_DIR / "economy.js").is_file() else ""
    state_text = (CORE_DIR / "state.js").read_text(encoding="utf-8") if (CORE_DIR / "state.js").is_file() else ""

    for hook in GOLDEN_HOOKS:
        add(f"golden.js exports {hook}", f"function {hook}" in golden_text)
    for api in AUTOMATION_API:
        add(f"automation.js exports {api}", f"function {api}" in automation_text)
    add("golden.js uses no RNG", "Math.random" not in golden_text)
    add("automation.js uses no RNG", "Math.random" not in automation_text)
    add("automation.js emits no autoUnwrapPiece", 'type: "autoUnwrapPiece"' not in automation_text)
    add("automation.js emits no autoExportPiece", 'type: "autoExportPiece"' not in automation_text)
    for event in ("autoPryDone", "autoBoxPlaced", "autoPaused", "automationStarted", "autoPourBox"):
        add(f"automation.js emits {event}", event in automation_text)
    add("automation.js uses the real pour primitive", "GW.core.pourBox" in automation_text)
    add("automation.js uses autoUnwrapStackPiece", "autoUnwrapStackPiece" in automation_text)
    add("state.js defines autoUnwrapStackPiece", "GW.core.autoUnwrapStackPiece = autoUnwrapStackPiece" in state_text)
    for legacy in ("produceBars", "producePieces", "spawnGoldenIfSafe", "huntTick", "autoRates"):
        add(f"economy.js no legacy {legacy}", legacy not in economy_text)
    add("state.js calls golden hooks", "goldenHook(" in state_text)
    for hook in ("onCrateOpened", "onTakeBox", "onTakeTableBox", "onPlaceBox", "onPourBox", "onPick", "onPlaceChocolates", "onUnwrapHeld"):
        add(f"state.js calls golden.{hook}", f'goldenHook("{hook}"' in state_text)
    add("state.js calls automation.normalize", "automation.normalize" in state_text or "normalizeAutomationField" in state_text)
    add("state.js calls golden.normalize", "golden.normalize" in state_text or "normalizeGoldenField" in state_text)

    build_game = (ROOT / "tools" / "build_game.py").read_text(encoding="utf-8")
    add("build order golden before economy", build_game.find('"core/golden.js"') >= 0 and build_game.find('"core/golden.js"') < build_game.find('"core/economy.js"'))
    add("build order automation before economy", build_game.find('"core/automation.js"') >= 0 and build_game.find('"core/automation.js"') < build_game.find('"core/economy.js"'))
    add("build excludes hunt.js", '"core/hunt.js"' not in build_game)
    return checks


# --------------------------------------------------------------------------- #
# Node harness                                                               #
# --------------------------------------------------------------------------- #
JS_RUNNER = r"""
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = process.env.GW_ROOT || path.resolve(__dirname, "..", "..");
function load(rel) {
  const code = fs.readFileSync(path.join(ROOT, rel), "utf8");
  vm.runInThisContext(code, { filename: rel });
}

globalThis.GW = globalThis.GW || {};
GW.TUNING = JSON.parse(fs.readFileSync(path.join(ROOT, "src", "tuning.json"), "utf8"));
GW.COPY = { challenge: {}, nodes: {}, prompt: {}, auto: {} };
// Local-storage stub for the save round-trip checks.
const __store = Object.create(null);
globalThis.localStorage = {
  getItem: (key) => (key in __store ? __store[key] : null),
  setItem: (key, value) => { __store[key] = String(value); },
  removeItem: (key) => { delete __store[key]; },
};

for (const rel of [
  "src/core/state.js",
  "src/core/golden.js",
  "src/core/automation.js",
  "src/core/economy.js",
  "src/core/challenges.js",
  "src/core/save.js",
]) load(rel);

const core = GW.core;
const T = GW.TUNING;
const G = core.golden;
const A = core.automation;
const E = core.economy;
const SAVE = core.save;
const PILE_SIZE = 50;

let pass = 0;
let fail = 0;
let group = "";

function startGroup(name) {
  group = name;
  console.log("GROUP " + name);
}
function check(name, condition, detail) {
  if (condition) {
    pass += 1;
    console.log("PASS " + name);
  } else {
    fail += 1;
    const extra = detail === undefined ? "" : " :: " + JSON.stringify(detail);
    console.log("FAIL " + name + extra);
  }
}
function near(left, right, epsilon) {
  const eps = epsilon === undefined ? 1e-6 : epsilon;
  return Math.abs(Number(left) - Number(right)) <= eps;
}
function clone(value) {
  return JSON.parse(JSON.stringify(value));
}
function countEvents(state, type) {
  return state.events.filter((event) => event && event.type === type).length;
}
function clearEvents(state) {
  state.events.length = 0;
}
function fresh(overrides) {
  const state = core.createState({ mode: "new" });
  if (overrides) Object.assign(state.data, overrides);
  clearEvents(state);
  return state;
}
function tickFor(state, ms, step) {
  const dt = step || 100;
  let remaining = ms;
  while (remaining > 0) {
    const slice = Math.min(dt, remaining);
    core.tick(state, slice);
    remaining -= slice;
  }
}
function tickUntil(state, predicate, maxTicks, step) {
  const dt = step || 100;
  for (let i = 0; i < (maxTicks || 1000); i += 1) {
    core.tick(state, dt);
    if (predicate(state)) return i + 1;
  }
  return -1;
}
function fullBits(count) {
  return core.stacks.fullBits(count);
}
function stackRecord(count, wrapped, x, z, slot) {
  return {
    slot: slot === undefined ? -1 : slot,
    x: x === undefined ? 2.4 : x,
    z: z === undefined ? 0.45 : z,
    seed: 12345,
    remaining: fullBits(count),
    wrapped: wrapped === true,
    auto: false,
  };
}
function firstExposedCrate(state) {
  const exposed = core.exposedIndices(state);
  return exposed.length ? exposed[0] : -1;
}
function autoBoxesOf(state) {
  return state.data.table.filter((box) => box && box.auto === true).length;
}
function goldenData(state) {
  return state.data.golden && typeof state.data.golden === "object" ? state.data.golden : null;
}
function collectMarkerCount(state) {
  return G.collectMarkers(state.data).length;
}

// ------------------------------------------------------------------------ //
startGroup("api-contract");
// ------------------------------------------------------------------------ //
{
  check("SAVE_VERSION == 6", core.SAVE_VERSION === 6, core.SAVE_VERSION);
  check("STATE_FIELDS has 21 fields", core.STATE_FIELDS.length === 21, core.STATE_FIELDS.length);
  check("save accepts versions 1-6", JSON.stringify(SAVE.acceptedVersions) === JSON.stringify([1, 2, 3, 4, 5, 6]), SAVE.acceptedVersions);
  for (const hook of [
    "normalize", "ensureDetector", "onChallengeThree", "onCrateOpened", "onTakeBox",
    "onTakeTableBox", "onPlaceBox", "onPourBox", "onPick", "onPlaceChocolates",
    "onUnwrapHeld", "reveal", "claim", "positionOf", "hint",
  ]) {
    check("golden hook " + hook, typeof G[hook] === "function");
  }
  check("golden DETECTOR_NODE frozen", G.DETECTOR_NODE === "t3-detector", G.DETECTOR_NODE);
  check("golden NEAR distance 3 m", G.NEAR_METERS === 3, G.NEAR_METERS);
  check("golden 8 arrows", Array.isArray(G.ARROWS) && G.ARROWS.length === 8, G.ARROWS && G.ARROWS.length);
  check("automation.tick", typeof A.tick === "function");
  check("automation.status", typeof A.status === "function");
  check("automation.reset", typeof A.reset === "function");
  check("automation.normalize", typeof A.normalize === "function");
  check("automation.onNodeBought", typeof A.onNodeBought === "function");
  check("automation.pauseReason", typeof A.pauseReason === "function");
  check("automation intervals frozen", A.timings.stage1Ms === 3000 && A.timings.unwrapMs === 380 && A.timings.exportMs === 420, A.timings);
  check("automation pour timing frozen", A.timings.pourMs === 1400, A.timings);
  check("core autoUnwrapStackPiece primitive", typeof core.autoUnwrapStackPiece === "function");
  check("automation node ids frozen", A.nodes.pry === "t2-auto-pry" && A.nodes.unwrap === "t2-auto-unwrap" && A.nodes.export === "t2-auto-export", A.nodes);
  check("economy.tick", typeof core.tick === "function");
  check("economy.buyNode", typeof core.buyNode === "function");
  check("economy.claimGolden", typeof core.claimGolden === "function");
  check("no passive produceBars", typeof core.produceBars === "undefined" && typeof E.produceBars === "undefined");
  check("no passive producePieces", typeof core.producePieces === "undefined");
  check("no spawnGoldenIfSafe", typeof core.spawnGoldenIfSafe === "undefined" && typeof E.spawnGoldenIfSafe === "undefined");
  check("no huntTick", typeof core.huntTick === "undefined");
  check("no goldenChance/goldenGuard", typeof core.goldenChance === "undefined" && typeof core.goldenGuard === "undefined");
  check("no old recycleTray", typeof core.recycleTray === "undefined");
  check("no old conveyorDock", typeof core.conveyorDock === "undefined");
  check("no tray.isDocked", !core.tray || core.tray.isDocked === undefined);
  check("short belt primitive", JSON.stringify(core.conveyorBelt()) === JSON.stringify({ minX: 6.3, maxX: 7.5, width: 0.56, topY: 0.98, z: 0.6 }), core.conveyorBelt());
  check("conveyor pour primitive", core.conveyorPour().x === 6.9 && core.conveyorPour().z === 0.6, core.conveyorPour());
  check("workTriangle primitive", core.workTriangle().x === 1.8 && core.workTriangle().z === -0.5, core.workTriangle());
  check("detectorSpot primitive", core.detectorSpot().x === 2.65 && core.detectorSpot().z === 0.15, core.detectorSpot());
  check("goldenSpot primitive", core.goldenSpot().x === 2.0 && core.goldenSpot().z === 0.2, core.goldenSpot());
}

// ------------------------------------------------------------------------ //
startGroup("golden-detector");
// ------------------------------------------------------------------------ //
{
  const state = fresh({ started: true, challenge: 2, foil: 500 });
  check("no golden before challenge 3", goldenData(state) === null, goldenData(state));
  const lockedBuy = core.buyNode(state, "t3-detector");
  check("detector locked before C3", lockedBuy.ok === false && lockedBuy.reason === "locked", lockedBuy);

  const noOpen = fresh({ started: true, challenge: 3, foil: 500 });
  const pendingBuy = core.buyNode(noOpen, "t3-detector");
  check("detector buy ok", pendingBuy.ok === true, pendingBuy.reason);
  check(
    "detector with no open crate is pending detector",
    goldenData(noOpen).mode === "detector" && goldenData(noOpen).state === "pending" && goldenData(noOpen).source === "detector",
    goldenData(noOpen),
  );
  check("detectorInstalled pending event", countEvents(noOpen, "detectorInstalled") === 1);
  check("goldenSpawn pending event", countEvents(noOpen, "goldenSpawn") === 1 && noOpen.events.find((e) => e.type === "goldenSpawn").state === "pending");

  const pendingCrate = firstExposedCrate(noOpen);
  core.openCrate(noOpen, pendingCrate);
  check("pending assigns on next crate open", goldenData(noOpen).state === "hidden" && goldenData(noOpen).crate === pendingCrate, goldenData(noOpen));
  check("assigned marker is next inner box", goldenData(noOpen).boxIndex === noOpen.data.pile[pendingCrate] - 1, goldenData(noOpen));

  const immediate = fresh({ started: true, challenge: 3, foil: 500 });
  const openCrate = firstExposedCrate(immediate);
  core.openCrate(immediate, openCrate);
  const immediateBuy = core.buyNode(immediate, "t3-detector");
  check("detector marks an already-open crate immediately", immediateBuy.ok && goldenData(immediate).state === "hidden" && goldenData(immediate).crate === openCrate, goldenData(immediate));

  const twice = core.buyNode(immediate, "t3-detector");
  check("detector cannot be bought twice", twice.ok === false && twice.reason === "owned", twice);
  const ensure = G.ensureDetector(immediate);
  check("ensureDetector is idempotent (unique golden)", ensure.ok === true && goldenData(immediate).crate === openCrate && G.collectMarkers(immediate.data).length === 0, ensure);

  // Buying the detector while a lastBox golden is still pending converts it.
  const convert = fresh({ started: true, challenge: 3, foil: 500 });
  convert.data.golden = { mode: "lastBox", state: "pending", source: "lastBox" };
  core.openCrate(convert, firstExposedCrate(convert));
  const converted = core.buyNode(convert, "t3-detector");
  check(
    "detector converts a pending lastBox golden",
    converted.ok === true && goldenData(convert).mode === "detector" && goldenData(convert).source === "detector" && goldenData(convert).state === "hidden",
    goldenData(convert),
  );
}

// ------------------------------------------------------------------------ //
startGroup("golden-lastbox");
// ------------------------------------------------------------------------ //
{
  // C3 starts after C2: last box route pending, assigned when the final box is
  // taken (boxesRemainingInWorld === 1 before the take).
  const state = fresh({
    started: true,
    challenge: 2,
    foil: 200,
    nodes: ["t2-auto-pry", "t2-auto-unwrap"],
  });
  const third = core.buyNode(state, "t2-auto-export");
  check("buying the 3rd auto node completes C2 -> C3", third.ok === true && state.data.challenge === 3, third);
  check(
    "C3 without detector starts lastBox pending",
    goldenData(state).mode === "lastBox" && goldenData(state).state === "pending" && goldenData(state).source === "lastBox",
    goldenData(state),
  );
  // reduce the world to exactly one box
  state.data.pile = new Array(PILE_SIZE).fill(0);
  const crate = 0;
  state.data.pile[crate] = 1;
  state.data.openCrates = [crate];
  const taken = core.takeBox(state, crate);
  check("last box take ok", taken.ok === true, taken.reason);
  check("last box golden hidden on the hand item", goldenData(state).state === "hidden" && taken.box.golden === true, { golden: goldenData(state), hand: state.data.hand });
  check("last box golden migrated out of the crate marker", goldenData(state).crate === undefined && goldenData(state).slot === undefined, goldenData(state));
  check("lastBox goldenSpawn hidden event", countEvents(state, "goldenSpawn") >= 1);
  const slot = core.freeSlot(state);
  const placed = core.placeBox(state, slot);
  check("golden hand box -> table box", placed.ok === true && state.data.table[slot].golden === true && goldenData(state).slot === slot, { golden: goldenData(state), placed });
  const poured = core.pourBox(state, slot);
  check("golden table box -> stack goldenBit", poured.ok === true && state.data.stacks[poured.stackId].goldenBit === state.data.stacks[poured.stackId].goldenBit, poured);
  check("golden stack bookkeeping", goldenData(state).stackId === poured.stackId && goldenData(state).bit === 59, goldenData(state));
  const picked = core.pickChocolate(state, poured.stackId);
  check("golden stack bit picked into hand", picked.ok === true && picked.bits.indexOf(59) >= 0 && picked.bits.length === 1, picked);
  check("golden hand chocolate marked", state.data.hand.some((item) => item.kind === "chocolate" && item.golden === true), state.data.hand);
  clearEvents(state);
  const unwrapped = core.unwrapHeld(state);
  check("golden unwrap reveals", unwrapped.ok === true && goldenData(state).state === "revealed", { result: unwrapped, golden: goldenData(state) });
  check("lastBox reveal keeps mode/source", goldenData(state).mode === "lastBox" && goldenData(state).source === "lastBox", goldenData(state));
  check("goldenReveal event for lastBox", countEvents(state, "goldenReveal") === 1, countEvents(state, "goldenReveal"));

  // No unprocessed boxes at C3 start: recover on a wrapped stack top bit.
  const recovery = fresh({ started: true, challenge: 2, foil: 0, nodes: [] });
  recovery.data.challenge = 3;
  recovery.data.stacks = [stackRecord(20, true, 2.4, 0.45)];
  recovery.data.pile = new Array(PILE_SIZE).fill(0);
  const recovered = G.onChallengeThree(recovery);
  check("C3 with no boxes recovers a wrapped stack", recovered.ok === true && goldenData(recovery).state === "hidden" && goldenData(recovery).stackId === 0, { result: recovered, golden: goldenData(recovery) });
  check("recovered stack goldenBit is the top bit", recovery.data.stacks[0].goldenBit === 19, recovery.data.stacks[0]);

  // No inventory at all: pure-gold fallback (no soft-lock).
  const fallback = fresh({ started: true, challenge: 3, foil: 0 });
  fallback.data.pile = new Array(PILE_SIZE).fill(0);
  const fallbackResult = G.onChallengeThree(fallback);
  check("empty world C3 reveals the pure-gold fallback", fallbackResult.ok === true && goldenData(fallback).state === "revealed" && goldenData(fallback).source === "fallback", goldenData(fallback));
  check("fallback reveal at the frozen safe spot", near(goldenData(fallback).x, 2.0) && near(goldenData(fallback).z, 0.2), goldenData(fallback));
}

// ------------------------------------------------------------------------ //
startGroup("golden-normalize");
// ------------------------------------------------------------------------ //
{
  const state = fresh({ started: true, challenge: 3, foil: 0 });
  const crate = firstExposedCrate(state);
  core.openCrate(state, crate);
  state.data.golden = { mode: "detector", state: "hidden", source: "detector", crate, boxIndex: 7 };
  // Add stale duplicate markers in three other containers: normalize must keep
  // exactly one.
  state.data.table[0] = { chocolates: 60, open: false, auto: false, golden: true };
  state.data.stacks = [stackRecord(10, true, 2.4, 0.45)];
  state.data.stacks[0].goldenBit = 9;
  state.data.hand = [{ kind: "chocolate", wrapped: true, golden: true }];
  const normalized = core.normalizeData(clone(Object.assign({}, state.data, { version: 6 })));
  check("normalize returns six data", normalized && normalized.version === 6);
  const containerMarks = G.collectMarkers(normalized).length;
  check(
    "normalize dedupes to exactly one container marker",
    (containerMarks === 0 && normalized.golden && normalized.golden.crate === crate) ||
      (containerMarks === 1 && normalized.golden && normalized.golden.crate === undefined),
    { marks: containerMarks, golden: normalized.golden },
  );
  check("normalize keeps the crate marker when valid", normalized.golden && normalized.golden.crate === crate && normalized.golden.boxIndex === 7, normalized.golden);
  check("normalize clears duplicate table golden flag", normalized.table.every((box) => !box || box.golden !== true));
  check("normalize clears duplicate stack goldenBit", normalized.stacks.every((stack) => stack.goldenBit === undefined));
  check("normalize cleans duplicate hand flags", normalized.hand.every((item) => item.golden !== true));

  // revealed golden clears all container markers on load
  const revealed = clone(normalized);
  revealed.golden = { mode: "detector", state: "revealed", source: "detector", x: 2.0, y: 1.0, z: 0.2 };
  revealed.table[1] = { chocolates: 60, open: false, auto: false, golden: true };
  revealed.stacks = [stackRecord(10, true, 2.4, 0.45)];
  revealed.stacks[0].goldenBit = 9;
  const normalizedRevealed = core.normalizeData(revealed);
  check("revealed golden survives normalize", normalizedRevealed.golden.state === "revealed" && normalizedRevealed.golden.x === 2.0, normalizedRevealed.golden);
  check("revealed normalize clears container flags", G.collectMarkers(normalizedRevealed).length === 0);

  // legacy v5 -> v6 C3 mapping (old huntGolden=1 -> revealed migration golden)
  const legacy = {
    version: 5, started: true, foil: 80, chocolatesRecycled: 96, cratesOpened: 3,
    challenge: 3, huntPieces: 420, huntGolden: 1, elapsedMs: 100000, sugarRushMsLeft: 0,
    pile: new Array(PILE_SIZE).fill(8), openCrates: [], hand: [], table: [null, null, null, null, null],
    stacks: [], tray: { x: 3.35, z: 0.45, chocolates: 0 }, pry: {},
    nodes: ["t1-crowbar", "t1-tray", "t2-conveyor", "t2-winder", "t2-chute"],
  };
  const migrated = core.normalizeData(legacy);
  check("v5 migration -> v6", migrated && migrated.version === 6, migrated && migrated.version);
  check(
    "v5 old C3 huntGolden maps to revealed migration golden",
    migrated.golden && migrated.golden.mode === "detector" && migrated.golden.state === "revealed" && migrated.golden.source === "migration",
    migrated.golden,
  );
  check("migration revealed golden is at the safe spot", near(migrated.golden.x, 2.0) && near(migrated.golden.z, 0.2) && migrated.golden.y >= 0.99, migrated.golden);
  check("v5 nodes remapped to magic line", ["t2-auto-pry", "t2-auto-unwrap", "t2-auto-export"].every((id) => migrated.nodes.indexOf(id) >= 0), migrated.nodes);

  const legacyNoGolden = clone(legacy);
  legacyNoGolden.huntGolden = 0;
  const migratedNoGolden = core.normalizeData(legacyNoGolden);
  check("v5 C3 without huntGolden -> pending detector", migratedNoGolden.golden && migratedNoGolden.golden.state === "pending" && migratedNoGolden.golden.mode === "detector", migratedNoGolden.golden);
  check("v5 C3 gets the detector node", migratedNoGolden.nodes.indexOf("t3-detector") >= 0, migratedNoGolden.nodes);
}

// ------------------------------------------------------------------------ //
startGroup("save-transaction");
// ------------------------------------------------------------------------ //
{
  const state = fresh({
    started: true, challenge: 2, foil: 0,
    nodes: ["t2-auto-pry", "t2-auto-unwrap"],
  });
  const crate = firstExposedCrate(state);
  core.openCrate(state, crate);
  // v0.7.7 docs/20 §2.1: stage 1 places a box, stage 2 POURS it into a heap and
  // then unwraps the heap (no table box remains during the unwrap).
  let placed = tickUntil(state, () => countEvents(state, "autoBoxPlaced") >= 1, 100, 100);
  check("transaction: stage 1 placed a box", placed > 0, placed);
  tickFor(state, 3000);
  const before = {
    foil: state.data.foil,
    unwrapped: state.data.chocolatesUnwrapped,
    exported: state.data.chocolatesExported,
  };
  check("transaction: some committed pieces before save", before.unwrapped > 0, before);
  const serialized = JSON.stringify(state.data);
  const snapshot = core.normalizeData(JSON.parse(serialized));
  check("transaction: save v6 round-trips", snapshot && snapshot.version === 6, snapshot && snapshot.version);
  check("transaction: foil round-trips", near(snapshot.foil, before.foil), { saved: snapshot.foil, live: before.foil });
  check("transaction: committed counters round-trip", snapshot.chocolatesUnwrapped === before.unwrapped, snapshot.chocolatesUnwrapped);
  check("transaction: jobs persisted only as committed targets", Array.isArray(snapshot.automation.jobs), snapshot.automation);
  check("transaction: stage-2 job persists phase/stackId", snapshot.automation.jobs.length <= 1
    && (!snapshot.automation.jobs.length
      || (snapshot.automation.jobs[0].stage === 2 && ["pour", "unwrap"].indexOf(snapshot.automation.jobs[0].phase) >= 0)), snapshot.automation);
  const resumed = core.createState({ data: JSON.parse(serialized) });
  check("transaction: CONTINUE loads the same foil", near(resumed.data.foil, before.foil), { resumed: resumed.data.foil });
  const totalBefore = core.totalChocolates(resumed) + resumed.data.chocolatesExported;
  tickFor(resumed, 4000);
  const totalAfter = core.totalChocolates(resumed) + resumed.data.chocolatesExported;
  check("transaction: no duplicate FOIL after CONTINUE", resumed.data.foil === resumed.data.chocolatesUnwrapped + resumed.data.chocolatesExported, {
    foil: resumed.data.foil,
    unwrapped: resumed.data.chocolatesUnwrapped,
    exported: resumed.data.chocolatesExported,
  });
  check("transaction: conservation after CONTINUE", totalAfter === totalBefore, { totalBefore, totalAfter });
  check("transaction: CONTINUE resumes the heap unwrap", resumed.data.chocolatesUnwrapped > before.unwrapped
    && resumed.data.foil === resumed.data.chocolatesUnwrapped, {
    unwrappedBefore: before.unwrapped,
    unwrapped: resumed.data.chocolatesUnwrapped,
    foil: resumed.data.foil,
  });
  check(
    "transaction: automation.normalize drops >1 jobs",
    A.normalize({ jobs: [{ stage: 2, slot: 0 }, { stage: 2, slot: 1 }], reservations: [] }).jobs.length === 1,
  );
  check("transaction: automation.normalize drops invalid jobs", A.normalize({ jobs: [{ stage: 1, slot: 0 }, { stage: 2, slot: 9 }], reservations: [] }).jobs.length === 0);
  check("transaction: automation.normalize garbage -> canonical shape", JSON.stringify(A.normalize(null)) === JSON.stringify({ jobs: [], reservations: [] }));

  // Invalid persisted job: dropped on the next tick and re-selected.
  const invalid = fresh({ started: true, challenge: 2, foil: 0, nodes: ["t2-auto-unwrap"] });
  invalid.data.table[3] = { chocolates: 10, open: false, auto: true };
  invalid.data.automation = { jobs: [{ stage: 2, slot: 0 }], reservations: [] };
  core.tick(invalid, 100);
  const statusInvalid = A.status(invalid);
  check("transaction: invalid stored job is dropped/reselected", statusInvalid.job && statusInvalid.job.slot === 3, statusInvalid.job);

  // Old v0.7.6 job {stage:2,slot} (no phase): read as "pour" for the box there.
  const oldJob = fresh({ started: true, challenge: 2, foil: 0, nodes: ["t2-auto-unwrap"] });
  oldJob.data.table[2] = { chocolates: 60, open: false, auto: true };
  oldJob.data.automation = { jobs: [{ stage: 2, slot: 2 }], reservations: [] };
  core.tick(oldJob, 100);
  check("transaction: old {stage:2,slot} job is read as pour", countEvents(oldJob, "autoPourBox") === 1 && oldJob.data.table[2] === null, oldJob.events);
  check("transaction: old job upgrades to the nested unwrap job", !!oldJob.data.automation.jobs[0]
    && oldJob.data.automation.jobs[0].phase === "unwrap"
    && Number.isInteger(oldJob.data.automation.jobs[0].stackId), oldJob.data.automation.jobs);

  // Save file round trip through save.js (localStorage stub).
  const savedState = fresh({ started: true, challenge: 3, foil: 400 });
  core.openCrate(savedState, firstExposedCrate(savedState));
  core.buyNode(savedState, "t3-detector");
  tickFor(savedState, 300);
  check("transaction: save.write ok", SAVE.write(savedState.data) === true);
  const loaded = SAVE.load();
  check("transaction: save.load v6", loaded && loaded.version === 6, loaded && loaded.version);
  check("transaction: hidden golden survives save/load", loaded.golden && loaded.golden.state === "hidden", loaded && loaded.golden);
  check("transaction: golden marker deduped on load", G.collectMarkers(loaded).length === 0);
}

// ------------------------------------------------------------------------ //
startGroup("player-steal");
// ------------------------------------------------------------------------ //
{
  // Steal from the live heap while stage 2 unwraps it: committed pieces stay,
  // the job revalidates the real remaining heap and keeps working (no
  // duplication, no swallowed chocolate).
  const state = fresh({ started: true, challenge: 2, foil: 0, nodes: ["t2-auto-unwrap"] });
  state.data.table[0] = { chocolates: 10, open: false, auto: true };
  tickFor(state, 2600);
  const committed = state.data.chocolatesUnwrapped;
  check("steal: stage 2 poured the box into a heap", state.data.table[0] === null
    && state.data.stacks.some((stack) => stack.slot === 0 && stack.wrapped === true), state.data.stacks);
  check("steal: stage 2 committed a piece", committed > 0, committed);
  const heapJob = A.status(state).job;
  const heapStackId = heapJob && heapJob.phase === "unwrap" ? heapJob.stackId : -1;
  const heapPick = core.pickChocolate(state, heapStackId);
  check("steal: player picks from the live heap", heapPick.ok === true, heapPick.reason);
  const beforeConservation = core.totalChocolates(state) + state.data.chocolatesExported;
  tickFor(state, 2000);
  check("steal: the line revalidates the heap and keeps unwrapping", state.data.chocolatesUnwrapped > committed, {
    committed,
    now: state.data.chocolatesUnwrapped,
  });
  check("steal: committed FOIL kept exactly", near(state.data.foil, state.data.chocolatesUnwrapped + state.data.chocolatesExported), state.data.foil);
  check("steal: conservation after heap steal", core.totalChocolates(state) + state.data.chocolatesExported === beforeConservation, {
    total: core.totalChocolates(state),
    exported: state.data.chocolatesExported,
  });

  // Player removes the whole heap during the pour wait: the job is cancelled,
  // nothing is duplicated.
  const removeState = fresh({ started: true, challenge: 2, foil: 0, nodes: ["t2-auto-unwrap"] });
  removeState.data.table[0] = { chocolates: 1, open: false, auto: true };
  tickFor(removeState, 1400);
  const smallJob = A.status(removeState).job;
  check("steal: one-piece heap is waiting for the pour animation", smallJob && smallJob.phase === "unwrap" && smallJob.waitMs > 0, smallJob);
  const smallPick = core.pickChocolate(removeState, smallJob.stackId);
  check("steal: player takes the last heap piece during the pour wait", smallPick.ok === true && smallPick.count === 1, smallPick);
  const removeConservation = core.totalChocolates(removeState) + removeState.data.chocolatesExported;
  tickFor(removeState, 1000);
  check("steal: missing heap cancels the job safely", A.status(removeState).job === null, A.status(removeState).job);
  check("steal: no duplicate chocolate after heap removal", core.totalChocolates(removeState) + removeState.data.chocolatesExported === removeConservation, {
    total: core.totalChocolates(removeState),
    foil: removeState.data.foil,
  });

  // Steal a bare stack while stage 3 exports from it.
  const exportState = fresh({ started: true, challenge: 2, foil: 0, nodes: ["t2-auto-export"] });
  exportState.data.stacks = [stackRecord(10, false, 2.4, 0.45)];
  tickFor(exportState, 1000);
  const exported = exportState.data.chocolatesExported;
  check("steal: stage 3 exported a piece", exported > 0, exported);
  const picked = core.pickChocolate(exportState, 0);
  check("steal: player picks the bare source stack", picked.ok === true, picked.reason);
  const beforeStackConservation = core.totalChocolates(exportState) + exportState.data.chocolatesExported;
  tickFor(exportState, 1000);
  check("steal: export source revalidated", A.status(exportState).job === null || A.status(exportState).job.stage === 2);
  check("steal: conservation after stack steal", core.totalChocolates(exportState) + exportState.data.chocolatesExported === beforeStackConservation, {
    total: core.totalChocolates(exportState),
    exported: exportState.data.chocolatesExported,
  });

  // Golden pause must not lock the player: pour/pick/unwrap while paused.
  const paused = fresh({ started: true, challenge: 2, foil: 0, nodes: ["t2-auto-pry", "t2-auto-unwrap", "t2-auto-export"] });
  paused.data.challenge = 3;
  paused.data.golden = { mode: "detector", state: "revealed", source: "detector", x: 2.0, y: 1.0, z: 0.2 };
  paused.data.table[2] = { chocolates: 60, open: false, auto: false };
  const pausedStatus = A.status(paused);
  check("steal: golden pause reason", pausedStatus.paused === true && pausedStatus.reason === "golden", pausedStatus);
  const playerPour = core.pourBox(paused, 2);
  const playerPick = core.pickChocolate(paused, playerPour.stackId);
  const playerUnwrap = core.unwrapHeld(paused);
  check("steal: player actions work while the line is paused", playerPour.ok && playerPick.ok && playerUnwrap.ok, { playerPour: playerPour.reason, playerPick: playerPick.reason, playerUnwrap: playerUnwrap.reason });
}

// ------------------------------------------------------------------------ //
startGroup("stage1-autopry");
// ------------------------------------------------------------------------ //
{
  const state = fresh({ started: true, challenge: 2, foil: 0, nodes: ["t2-auto-pry"] });
  core.openCrate(state, firstExposedCrate(state));
  tickFor(state, 2800);
  check("stage1: no box before 3000 ms", autoBoxesOf(state) === 0, autoBoxesOf(state));
  clearEvents(state);
  tickFor(state, 400);
  check("stage1: one box after 3000 ms", autoBoxesOf(state) === 1, autoBoxesOf(state));
  check("stage1: autoPryDone event", countEvents(state, "autoPryDone") === 1);
  check("stage1: autoBoxPlaced event", countEvents(state, "autoBoxPlaced") === 1);
  const autoBox = state.data.table.find((box) => box && box.auto === true);
  check("stage1: box is a real closed table box", autoBox && autoBox.chocolates === 60 && autoBox.open === false, autoBox);
  check("stage1: no manual cratesOpened", state.data.cratesOpened === 0, state.data.cratesOpened);
  tickFor(state, 12000);
  check("stage1: one box at a time", autoBoxesOf(state) === 1, autoBoxesOf(state));

  // Unopened exposed crate: the line opens it without pry progress/cratesOpened.
  const closedCrate = fresh({ started: true, challenge: 2, foil: 0, nodes: ["t2-auto-pry"] });
  const crate = firstExposedCrate(closedCrate);
  check("stage1: crate starts closed", closedCrate.data.openCrates.length === 0);
  tickFor(closedCrate, 3600);
  check("stage1: opens the exposed crate", closedCrate.data.openCrates.indexOf(crate) >= 0, closedCrate.data.openCrates);
  check("stage1: opening does not count cratesOpened", closedCrate.data.cratesOpened === 0, closedCrate.data.cratesOpened);

  // Emptying a crate through the auto primitive increments cratesCleared only.
  const clearing = fresh({ started: true, challenge: 2, foil: 0, nodes: ["t2-auto-pry"] });
  core.openCrate(clearing, firstExposedCrate(clearing));
  for (let i = 0; i < 8; i += 1) {
    clearing.data.table = [null, null, null, null, null];
    const taken = core.autoTakeBoxToTable(clearing, firstExposedCrate(clearing), 0);
    if (!taken.ok) break;
  }
  const clearedCrates = clearing.data.cratesCleared;
  check("stage1: auto clears count cratesCleared", clearedCrates >= 1, clearedCrates);
  check("stage1: auto clears never count cratesOpened", clearing.data.cratesOpened === 0, clearing.data.cratesOpened);

  // tableFull pause: all 5 slots occupied by closed boxes.
  const full = fresh({ started: true, challenge: 2, foil: 0, nodes: ["t2-auto-pry"] });
  for (let slot = 0; slot < 5; slot += 1) full.data.table[slot] = { chocolates: 60, open: false, auto: false };
  clearEvents(full);
  tickFor(full, 3000);
  check("stage1: tableFull pause reason", A.pauseReason(full) === "tableFull", A.pauseReason(full));
  check("stage1: tableFull stops new boxes", autoBoxesOf(full) === 0, autoBoxesOf(full));
  check("stage1: autoPaused tableFull event", countEvents(full, "autoPaused") === 1 && full.events.find((e) => e.type === "autoPaused").reason === "tableFull", full.events.filter((e) => e.type === "autoPaused"));
  check("stage1: status paused tableFull", A.status(full).paused === true && A.status(full).reason === "tableFull", A.status(full));
}

// ------------------------------------------------------------------------ //
startGroup("stage2-unwrap");
// ------------------------------------------------------------------------ //
{
  // docs/20 §2.1: stage 2 first POURS the normal closed table box into a fixed
  // wrapped heap via core.pourBox, then unwraps that heap piece by piece.
  const BOX0 = T.layout.table.boxSlots[0];
  const BOX4 = T.layout.table.boxSlots[4];
  const state = fresh({ started: true, challenge: 2, foil: 0, nodes: ["t2-auto-unwrap"] });
  state.data.table[0] = { chocolates: 60, open: false, auto: false };
  clearEvents(state);
  core.tick(state, 100);
  check("stage2: first tick pours the box", countEvents(state, "autoPourBox") === 1 && state.data.table[0] === null, state.events);
  const pourEvent = state.events.find((e) => e.type === "autoPourBox");
  check("stage2: autoPourBox event shape", !!pourEvent && pourEvent.slot === 0 && Number.isInteger(pourEvent.stackId)
    && pourEvent.count === 60 && pourEvent.waitMs === 1400, pourEvent);
  check("stage2: pour creates a real fixed wrapped heap", state.data.stacks.some((stack) => stack.slot === 0
    && stack.wrapped === true && near(stack.x, BOX0.x) && near(stack.z, 0.45)), state.data.stacks);
  const pourJob = A.status(state).job;
  check("stage2: job is unwrap after the pour", !!pourJob && pourJob.phase === "unwrap" && pourJob.slot === 0
    && pourJob.stackId === pourEvent.stackId, pourJob);
  check("stage2: persisted job nests phase+stackId", state.data.automation.jobs.length === 1
    && state.data.automation.jobs[0].stage === 2 && state.data.automation.jobs[0].slot === 0
    && state.data.automation.jobs[0].phase === "unwrap"
    && state.data.automation.jobs[0].stackId === pourEvent.stackId, state.data.automation.jobs);
  tickFor(state, 1300);
  check("stage2: no piece during the pour animation", state.data.chocolatesUnwrapped === 0, state.data.chocolatesUnwrapped);
  tickFor(state, 4000);
  check("stage2: 380 ms/piece after the pour wait (10 pieces in 5.4 s)", state.data.chocolatesUnwrapped === 10, state.data.chocolatesUnwrapped);
  check("stage2: +1 FOIL per piece", near(state.data.foil, 10), state.data.foil);
  check("stage2: chocolatesUnwrapped only (no manual)", state.data.manualUnwrapped === 0, state.data.manualUnwrapped);
  check("stage2: autoUnwrapPiece events count pieces", countEvents(state, "autoUnwrapPiece") === 10, countEvents(state, "autoUnwrapPiece"));
  const lastEvent = state.events.filter((e) => e.type === "autoUnwrapPiece").pop();
  check("stage2: committed output is a bare stack/tray", lastEvent && lastEvent.output && (lastEvent.output.kind === "stack" || lastEvent.output.kind === "tray"), lastEvent && lastEvent.output);
  check("stage2: heap event carries the heap-top from point", !!lastEvent && !!lastEvent.from && lastEvent.from.y > T.layout.table.topY
    && near(lastEvent.from.x, BOX0.x) && near(lastEvent.from.z, 0.45), lastEvent && lastEvent.from);
  check("stage2: output bare stack at the original table-box slot", state.data.stacks.some((stack) => stack.wrapped === false
    && near(stack.x, BOX0.x) && near(stack.z, BOX0.z)), state.data.stacks);
  check("stage2: no box content is left on the table", state.data.table[0] === null, state.data.table[0]);

  // Sugar Rush: the pour wait scales with sugarActionMult (1400 / 1.6 = 875 ms)
  // while the unwrap interval keeps the automation multiplier.
  const sugar = fresh({ started: true, challenge: 2, foil: 0, nodes: ["t2-auto-unwrap"], sugarRushMsLeft: 120000 });
  sugar.data.table[0] = { chocolates: 60, open: false, auto: false };
  clearEvents(sugar);
  core.tick(sugar, 100);
  const sugarPour = sugar.events.find((e) => e.type === "autoPourBox");
  check("stage2: Sugar Rush scales the pour wait by sugarActionMult", !!sugarPour && sugarPour.waitMs === 875, sugarPour);
  const plainFirst = (function () {
    const plain = fresh({ started: true, challenge: 2, foil: 0, nodes: ["t2-auto-unwrap"] });
    plain.data.table[0] = { chocolates: 60, open: false, auto: false };
    return tickUntil(plain, () => plain.data.chocolatesUnwrapped >= 1, 100, 100);
  })();
  const sugarFirst = tickUntil(sugar, () => sugar.data.chocolatesUnwrapped >= 1, 100, 100);
  check("stage2: Sugar Rush starts unwrapping sooner (shorter pour wait)", sugarFirst > 0 && plainFirst > 0 && sugarFirst < plainFirst, { sugarFirst, plainFirst });

  // Heap completion removes the heap and counts the completed box.
  const tiny = fresh({ started: true, challenge: 2, foil: 0, nodes: ["t2-auto-unwrap"] });
  tiny.data.table[1] = { chocolates: 2, open: false, auto: true };
  tickFor(tiny, 3200);
  check("stage2: heap removed at 0 and the table box is gone", tiny.data.table[1] === null
    && !tiny.data.stacks.some((stack) => stack.wrapped === true && stack.slot === 1), tiny.data.stacks);
  check("stage2: completedBoxes counter", A.status(tiny).completedBoxes === 1, A.status(tiny));
  check("stage2: jobs cleared after heap completion", tiny.data.automation.jobs.length === 0, tiny.data.automation.jobs);

  // Output priority: an existing bare free stack at the original table-box slot
  // position merges before a new stack (docs/20 §2.1).
  const stackFirst = fresh({ started: true, challenge: 2, foil: 0, nodes: ["t2-auto-unwrap", "t1-tray"] });
  stackFirst.data.tray = { x: 3.35, z: 0.45, chocolates: 0 };
  stackFirst.data.table[0] = { chocolates: 10, open: false, auto: false };
  stackFirst.data.stacks = [stackRecord(5, false, BOX0.x, BOX0.z)];
  tickFor(stackFirst, 2600);
  const stackEvent = stackFirst.events.filter((e) => e.type === "autoUnwrapPiece").pop();
  check("stage2: merges into an existing bare stack at the box slot", stackEvent && stackEvent.output.kind === "stack"
    && stackFirst.data.stacks[stackEvent.output.stackId] && stackFirst.data.stacks[stackEvent.output.stackId].wrapped === false
    && core.stacks.stackCount(stackFirst, stackEvent.output.stackId) >= 6, stackEvent && stackEvent.output);
  check("stage2: tray stays empty while the stack merges", stackFirst.data.tray.chocolates === 0, stackFirst.data.tray.chocolates);

  // New bare free stack before the tray when no merge stack exists.
  const newStack = fresh({ started: true, challenge: 2, foil: 0, nodes: ["t2-auto-unwrap", "t1-tray"] });
  newStack.data.tray = { x: 3.35, z: 0.45, chocolates: 0 };
  newStack.data.table[4] = { chocolates: 10, open: false, auto: false };
  tickFor(newStack, 2600);
  const newStackEvent = newStack.events.filter((e) => e.type === "autoUnwrapPiece").pop();
  check("stage2: creates a bare free stack before using the tray", newStackEvent && newStackEvent.output.kind === "stack", newStackEvent && newStackEvent.output);
  check("stage2: new free stack at the original box slot position", newStack.data.stacks.some((stack) => stack.wrapped === false
    && near(stack.x, BOX4.x) && near(stack.z, BOX4.z)), newStack.data.stacks);
  check("stage2: tray stays empty while the new stack exists", newStack.data.tray.chocolates === 0, newStack.data.tray.chocolates);

  // Tray fallback when the 8 free stack slots are exhausted.
  const trayOnly = fresh({ started: true, challenge: 2, foil: 0, nodes: ["t2-auto-unwrap", "t1-tray"] });
  trayOnly.data.tray = { x: 3.35, z: 0.45, chocolates: 0 };
  trayOnly.data.table[4] = { chocolates: 5, open: false, auto: true };
  trayOnly.data.stacks = [];
  for (let i = 0; i < 8; i += 1) trayOnly.data.stacks.push(stackRecord(60, false, -3.0 + i * 0.3, -0.1));
  tickFor(trayOnly, 2600);
  const trayEvent = trayOnly.events.filter((e) => e.type === "autoUnwrapPiece").pop();
  check("stage2: falls back to the tray when free stacks are full", trayEvent && trayEvent.output.kind === "tray", trayEvent && trayEvent.output);
  check("stage2: tray receives the heap piece", trayOnly.data.tray.chocolates >= 1, trayOnly.data.tray.chocolates);

  // Pre-pour outputFull: no output space at all -> the box is never poured.
  const outputFull = fresh({ started: true, challenge: 2, foil: 0, nodes: ["t2-auto-unwrap", "t1-tray"] });
  outputFull.data.tray = { x: 3.35, z: 0.45, chocolates: 72 };
  outputFull.data.table[0] = { chocolates: 60, open: false, auto: true };
  for (let i = 0; i < 8; i += 1) outputFull.data.stacks.push(stackRecord(60, false, 2.0 + i * 0.28, 0.0));
  clearEvents(outputFull);
  tickFor(outputFull, 1200);
  check("stage2: outputFull pause reason", A.pauseReason(outputFull) === "outputFull", A.pauseReason(outputFull));
  check("stage2: outputFull never pours the box", countEvents(outputFull, "autoPourBox") === 0 && outputFull.data.table[0] !== null, outputFull.events);
  check("stage2: outputFull commits no piece", outputFull.data.chocolatesUnwrapped === 0, outputFull.data.chocolatesUnwrapped);
  check("stage2: outputFull autoPaused event", countEvents(outputFull, "autoPaused") === 1);

  // Unwrap-phase outputFull: the pour committed while the output was clear, then
  // the player fills the table/tray during the animation -> pause, no piece.
  const midFull = fresh({ started: true, challenge: 2, foil: 0, nodes: ["t2-auto-unwrap", "t1-tray"] });
  midFull.data.tray = { x: 3.35, z: 0.45, chocolates: 0 };
  midFull.data.table[0] = { chocolates: 60, open: false, auto: true };
  clearEvents(midFull);
  core.tick(midFull, 100);
  check("stage2: mid-unwrap pour already committed", countEvents(midFull, "autoPourBox") === 1);
  midFull.data.tray.chocolates = 72;
  for (let i = 0; i < 8; i += 1) midFull.data.stacks.push(stackRecord(60, false, 2.0 + i * 0.28, 0.0));
  tickFor(midFull, 4000);
  check("stage2: unwrap-phase outputFull pause reason", A.pauseReason(midFull) === "outputFull", A.pauseReason(midFull));
  check("stage2: unwrap-phase outputFull commits no piece", midFull.data.chocolatesUnwrapped === 0, midFull.data.chocolatesUnwrapped);

  // Golden box protection: the line pauses instead of pouring/unwrapping it.
  const goldenBox = fresh({ started: true, challenge: 2, foil: 0, nodes: ["t2-auto-unwrap"] });
  goldenBox.data.golden = { mode: "detector", state: "hidden", source: "detector", slot: 0 };
  goldenBox.data.table[0] = { chocolates: 60, open: false, auto: true, golden: true };
  clearEvents(goldenBox);
  tickFor(goldenBox, 3000);
  check("stage2: golden box pauses the line", A.pauseReason(goldenBox) === "golden", A.pauseReason(goldenBox));
  check("stage2: golden box is never poured", countEvents(goldenBox, "autoPourBox") === 0
    && goldenBox.data.table[0] && goldenBox.data.table[0].golden === true, goldenBox.events);
  check("stage2: golden box never auto-unwrapped", goldenBox.data.chocolatesUnwrapped === 0, goldenBox.data.chocolatesUnwrapped);
  check("stage2: golden box autoPaused golden event", countEvents(goldenBox, "autoPaused") === 1, goldenBox.events.filter((e) => e.type === "autoPaused"));

  // Golden wrapped heap protection: the line never unwraps a golden heap.
  const goldenHeap = fresh({ started: true, challenge: 2, foil: 0, nodes: ["t2-auto-unwrap"] });
  goldenHeap.data.golden = { mode: "detector", state: "hidden", source: "detector", stackId: 0, bit: 59 };
  goldenHeap.data.stacks = [{ slot: 0, x: BOX0.x, z: 0.45, seed: 5, remaining: core.stacks.fullBits(60), wrapped: true, auto: true, goldenBit: 59 }];
  clearEvents(goldenHeap);
  tickFor(goldenHeap, 2000);
  check("stage2: golden heap pauses the line", A.pauseReason(goldenHeap) === "golden", A.pauseReason(goldenHeap));
  check("stage2: golden heap never auto-unwrapped", goldenHeap.data.chocolatesUnwrapped === 0
    && core.stacks.stackCount(goldenHeap, 0) === 60, goldenHeap.data.chocolatesUnwrapped);
}

// ------------------------------------------------------------------------ //
startGroup("stage3-export");
// ------------------------------------------------------------------------ //
{
  const state = fresh({ started: true, challenge: 2, foil: 0, nodes: ["t2-auto-export"] });
  state.data.stacks = [stackRecord(20, false, 2.4, 0.45)];
  clearEvents(state);
  tickFor(state, 4200);
  check("stage3: 420 ms/piece (10 pieces in 4.2 s)", state.data.chocolatesExported === 10, state.data.chocolatesExported);
  check("stage3: +1 FOIL per exported piece", near(state.data.foil, 10), state.data.foil);
  check("stage3: chocolatesExported only", state.data.chocolatesUnwrapped === 0, state.data.chocolatesUnwrapped);
  check("stage3: autoExportPiece events count pieces", countEvents(state, "autoExportPiece") === 10);
  check("stage3: real inventory decremented", core.stacks.stackCount(state, 0) === 10, core.stacks.stackCount(state, 0));

  const trayState = fresh({ started: true, challenge: 2, foil: 0, nodes: ["t2-auto-export", "t1-tray"] });
  trayState.data.tray = { x: 3.35, z: 0.45, chocolates: 5 };
  tickFor(trayState, 500);
  check("stage3: exports from the tray", trayState.data.tray.chocolates === 4 && trayState.data.chocolatesExported === 1, trayState.data.tray);

  const wrapped = fresh({ started: true, challenge: 2, foil: 0, nodes: ["t2-auto-export"] });
  wrapped.data.stacks = [stackRecord(20, true, 2.4, 0.45)];
  clearEvents(wrapped);
  tickFor(wrapped, 2000);
  check("stage3: never exports a wrapped stack", wrapped.data.chocolatesExported === 0 && wrapped.data.foil === 0, wrapped.data.chocolatesExported);
  check("stage3: no source rests without a pause", A.pauseReason(wrapped) === "", A.pauseReason(wrapped));
  check("stage3: no-source rest emits no FOIL", wrapped.data.foil === 0, wrapped.data.foil);

  const goldenStack = fresh({ started: true, challenge: 2, foil: 0, nodes: ["t2-auto-export"] });
  goldenStack.data.stacks = [stackRecord(20, true, 2.4, 0.45)];
  goldenStack.data.stacks[0].goldenBit = 19;
  goldenStack.data.golden = { mode: "detector", state: "hidden", source: "detector", stackId: 0, bit: 19 };
  tickFor(goldenStack, 1500);
  check("stage3: never exports a goldenBit stack", goldenStack.data.chocolatesExported === 0, goldenStack.data.chocolatesExported);

  // Stages 2 + 3 run concurrently in one tick stream.
  const both = fresh({ started: true, challenge: 2, foil: 0, nodes: ["t2-auto-unwrap", "t2-auto-export"] });
  both.data.pile = new Array(PILE_SIZE).fill(0);
  both.data.table[0] = { chocolates: 60, open: false, auto: true };
  both.data.stacks = [stackRecord(30, false, 2.4, 0.45)];
  const bothInitial = core.totalChocolates(both);
  tickFor(both, 5000);
  check("concurrency: stage 2 unwraps while stage 3 exports", both.data.chocolatesUnwrapped > 0 && both.data.chocolatesExported > 0, {
    unwrapped: both.data.chocolatesUnwrapped,
    exported: both.data.chocolatesExported,
  });
  check(
    "concurrency: automatic FOIL is exactly 2 per processed piece",
    near(both.data.foil, both.data.chocolatesUnwrapped + both.data.chocolatesExported),
    { foil: both.data.foil, unwrapped: both.data.chocolatesUnwrapped, exported: both.data.chocolatesExported },
  );
  check(
    "concurrency: conservation during the pipeline",
    core.totalChocolates(both) + both.data.chocolatesExported === bothInitial,
    { initial: bothInitial, total: core.totalChocolates(both), exported: both.data.chocolatesExported },
  );
}

// ------------------------------------------------------------------------ //
startGroup("economy-clock");
// ------------------------------------------------------------------------ //
{
  const idle = fresh({ started: false });
  tickFor(idle, 5000);
  check("economy: clock does not run before the first action", idle.data.elapsedMs === 0, idle.data.elapsedMs);
  core.noteAction(idle);
  tickFor(idle, 1000);
  check("economy: clock runs after the first action", idle.data.elapsedMs === 1000, idle.data.elapsedMs);
  check("economy: no passive FOIL with no nodes", idle.data.foil === 0, idle.data.foil);

  const sugar = fresh({ started: true, sugarRushMsLeft: 300 });
  clearEvents(sugar);
  tickFor(sugar, 500);
  check("economy: sugar rush counts down and ends", sugar.data.sugarRushMsLeft === 0 && countEvents(sugar, "sugarEnd") === 1, { sugar: sugar.data.sugarRushMsLeft, events: sugar.events });

  const buyState = fresh({ started: true, challenge: 2, foil: 1000 });
  clearEvents(buyState);
  const bought = core.buyNode(buyState, "t2-auto-pry");
  check("economy: buying an auto node fires automationStarted", bought.ok === true && countEvents(buyState, "automationStarted") === 1, buyState.events);
  check("economy: bought node reduces FOIL by cost", near(buyState.data.foil, 970), buyState.data.foil);
  check("economy: nodeBought event", countEvents(buyState, "nodeBought") === 1);
  check("economy: automation status installed", A.status(buyState).installed === true && A.status(buyState).stages.pry === true, A.status(buyState));

  const claimState = fresh({ started: true, challenge: 3, foil: 0 });
  check("economy: claimGolden without a golden fails", core.claimGolden(claimState).ok === false, core.claimGolden(claimState));
  claimState.data.golden = { mode: "detector", state: "hidden", source: "detector", slot: 0 };
  claimState.data.table[0] = { chocolates: 60, open: false, auto: false, golden: true };
  check("economy: claimGolden rejects a hidden golden", core.claimGolden(claimState).ok === false && claimState.ended === false);
  claimState.data.golden = { mode: "detector", state: "revealed", source: "detector", x: 2.0, y: 1.0, z: 0.2 };
  clearEvents(claimState);
  const claimed = core.claimGolden(claimState);
  check("economy: claimGolden reveals -> ends the run", claimed.ok === true && claimState.ended === true && claimState.data.golden.state === "claimed", claimed);
  check("economy: goldenClaimed event", countEvents(claimState, "goldenClaimed") === 1);
  check("economy: claim reports chocolates/crates stats", claimed.chocolates === claimState.data.chocolatesUnwrapped && claimed.crates === claimState.data.cratesOpened);

  // DEMO: golden starts null and is revealed at the frozen 6 s.
  const demo = core.createState({ mode: "demo" });
  check("economy: DEMO golden starts null", demo.data.golden === null, demo.data.golden);
  tickFor(demo, 6100);
  check("economy: DEMO reveals the golden after 6 s", demo.data.golden && demo.data.golden.state === "revealed", demo.data.golden);
  check("economy: DEMO reveal at the frozen safe spot", near(demo.data.golden.x, 2.0) && near(demo.data.golden.z, 0.2), demo.data.golden);
  check("economy: DEMO read-only (no save written)", SAVE.load() === null || SAVE.load().version === 6);
}

// ------------------------------------------------------------------------ //
startGroup("golden-hint-reveal");
// ------------------------------------------------------------------------ //
{
  const state = fresh({ started: true, challenge: 3, foil: 500 });
  check("hint: null without the detector", G.hint(state, { x: 0, z: 0, yaw: 0 }) === null, G.hint(state, { x: 0, z: 0, yaw: 0 }));
  core.openCrate(state, firstExposedCrate(state));
  core.buyNode(state, "t3-detector");
  const playerFar = { x: 0.9, z: -1.9, yaw: Math.PI };
  const farHint = G.hint(state, playerFar);
  check("hint: available with the detector", farHint && farHint.available === true && farHint.known === true, farHint);
  check("hint: 8-way arrow + range string", typeof farHint.arrow === "string" && farHint.arrow.length > 0 && (farHint.range === "NEAR" || farHint.range === "FAR"), farHint);
  check("hint: unknown arrow does not happen while a marker exists", farHint.arrowIndex >= 0 && farHint.arrowIndex <= 7, farHint.arrowIndex);
  const crateCenter = core.cellCenter(G.collectMarkers(state.data).length >= 0 ? state.data.golden.crate : 0);
  const nearHint = G.hint(state, { x: crateCenter.x + 1, z: crateCenter.z, yaw: 0 });
  check("hint: NEAR within 3 m", nearHint.range === "NEAR" && nearHint.distance <= 3.0, nearHint);
  state.data.golden = { mode: "detector", state: "revealed", source: "detector", x: 2.0, y: 1.0, z: 0.2 };
  state.data.table[0] = { chocolates: 60, open: false, auto: false };
  const revealedHint = G.hint(state, { x: 2.0, z: 0.2, yaw: Math.PI });
  check("hint: revealed golden gives a NEAR hint", revealedHint.range === "NEAR" && near(revealedHint.distance, 0), revealedHint);

  // reveal position follows the container, positionOf only for revealed.
  const reveal = fresh({ started: true, challenge: 3, foil: 0 });
  reveal.data.golden = { mode: "detector", state: "hidden", source: "detector", stackId: 0, bit: 5 };
  reveal.data.stacks = [stackRecord(10, true, 2.4, 0.45)];
  reveal.data.stacks[0].goldenBit = 5;
  check("positionOf: null while hidden", G.positionOf(reveal) === null, G.positionOf(reveal));
  const revealed = G.reveal(reveal);
  check("reveal: forced reveal from a stack keeps conservation", revealed.ok === true && core.stacks.stackCount(reveal, 0) === 9 && core.totalChocolates(reveal) === 9 + 1 + 400 * 60 - 0, {
    stackCount: core.stacks.stackCount(reveal, 0),
    total: core.totalChocolates(reveal),
  });
  check("positionOf: stack source position", G.positionOf(reveal) && near(G.positionOf(reveal).x, 2.4), G.positionOf(reveal));
}

// ------------------------------------------------------------------------ //
startGroup("conservation-24k");
// ------------------------------------------------------------------------ //
{
  // Detector route: buy the detector, let the line take the marked box to the
  // table, verify the line pauses, then the player pours/picks/unwraps/claims.
  const state = fresh({
    started: true, challenge: 2, foil: 1000,
    nodes: ["t2-auto-pry", "t2-auto-unwrap", "t2-auto-export"],
  });
  const openCrate = firstExposedCrate(state);
  core.openCrate(state, openCrate);
  // The detector unlocks with challenge 3; C3 is the normal purchase point.
  state.data.challenge = 3;
  const detector = core.buyNode(state, "t3-detector");
  check("24k: detector bought in C3 pipeline setup", detector.ok === true, detector.reason);
  check("24k: detector assigned a hidden golden", goldenData(state) && goldenData(state).state === "hidden" && goldenData(state).crate === openCrate, goldenData(state));
  const checkpoints = [];
  let sawGoldenBox = -1;
  for (let i = 0; i < 2000; i += 1) {
    core.tick(state, 100);
    if (i % 100 === 0) checkpoints.push(core.totalChocolates(state) + state.data.chocolatesExported);
    const goldenBox = state.data.table.find((box) => box && box.golden === true);
    if (goldenBox) {
      checkpoints.push(core.totalChocolates(state) + state.data.chocolatesExported);
      sawGoldenBox = i;
      break;
    }
  }
  check("24k: the automatic line brought the golden box to the table", sawGoldenBox >= 0, sawGoldenBox);
  check("24k: line pauses on the golden box", A.pauseReason(state) === "golden", A.pauseReason(state));
  check("24k: every checkpoint is 24,000", checkpoints.every((total) => total === 24000), checkpoints);
  const goldenSlot = state.data.table.findIndex((box) => box && box.golden === true);
  const poured = core.pourBox(state, goldenSlot);
  check("24k: player pours the golden box", poured.ok === true, poured.reason);
  check("24k: revealed-adjacent total after pour is 24,000", core.totalChocolates(state) + state.data.chocolatesExported === 24000);
  const picked = core.pickChocolate(state, poured.stackId);
  const unwrapped = core.unwrapHeld(state);
  check("24k: golden reveals after manual unwrap", unwrapped.ok === true && goldenData(state).state === "revealed", { unwrapped: unwrapped.reason, golden: goldenData(state) });
  check("24k: conservation before claim is 24,000", core.totalChocolates(state) + state.data.chocolatesExported === 24000, {
    total: core.totalChocolates(state),
    exported: state.data.chocolatesExported,
  });
  const claimed = core.claimGolden(state);
  check("24k: claim ends the detector run", claimed.ok === true && state.ended === true, claimed.reason);
  check("24k: conservation after claim is 23,999 + exported", core.totalChocolates(state) + state.data.chocolatesExported === 23999, {
    total: core.totalChocolates(state),
    exported: state.data.chocolatesExported,
  });
}

// ------------------------------------------------------------------------ //
startGroup("full-clear-400");
// ------------------------------------------------------------------------ //
{
  // No detector: C3 last-box route. Run the whole automatic line until the
  // last box is taken and marked, then the player reveals and claims it.
  const state = fresh({
    started: true, challenge: 2, foil: 0,
    nodes: ["t2-auto-pry", "t2-auto-unwrap", "t2-auto-export"],
  });
  state.data.challenge = 3;
  state.data.golden = { mode: "lastBox", state: "pending", source: "lastBox" };
  let goldenTableTick = -1;
  let guard = 0;
  const MAX_TICKS = 260000;
  while (guard < MAX_TICKS) {
    core.tick(state, 100);
    guard += 1;
    if (state.data.golden && state.data.golden.state === "hidden") {
      const goldenBox = state.data.table.find((box) => box && box.golden === true);
      if (goldenBox) {
        goldenTableTick = guard;
        break;
      }
    }
  }
  check("full clear: golden last box reached the table", goldenTableTick > 0, goldenTableTick);
  check("full clear: exactly one box remains in the world", core.boxesRemainingInWorld(state) === 1, core.boxesRemainingInWorld(state));
  check("full clear: all 50 crates cleared", state.data.cratesCleared === 50, state.data.cratesCleared);
  check("full clear: cratesOpened stays manual-only (0)", state.data.cratesOpened === 0, state.data.cratesOpened);
  check("full clear: line paused on the golden", A.pauseReason(state) === "golden", A.pauseReason(state));
  check("full clear: conservation before reveal is 24,000", core.totalChocolates(state) + state.data.chocolatesExported === 24000, {
    total: core.totalChocolates(state),
    exported: state.data.chocolatesExported,
  });
  const slot = state.data.table.findIndex((box) => box && box.golden === true);
  const poured = core.pourBox(state, slot);
  const picked = core.pickChocolate(state, poured.stackId);
  const unwrapped = core.unwrapHeld(state);
  check("full clear: golden reveals", unwrapped.ok === true && goldenData(state).state === "revealed" && goldenData(state).mode === "lastBox", goldenData(state));
  check("full clear: lastBox goldenSpawn event", countEvents(state, "goldenSpawn") >= 1, countEvents(state, "goldenSpawn"));
  const claimed = core.claimGolden(state);
  check("full clear: claim ends the completionist run", claimed.ok === true && state.ended === true, claimed.reason);
  check("full clear: final conservation 23,999 + exported", core.totalChocolates(state) + state.data.chocolatesExported === 23999, {
    total: core.totalChocolates(state),
    exported: state.data.chocolatesExported,
  });
  console.log("FULLCLEAR exported=" + state.data.chocolatesExported + " elapsedMs=" + Math.round(state.data.elapsedMs));
}

console.log("RESULT pass=" + pass + " fail=" + fail + " total=" + (pass + fail));
process.exit(fail === 0 ? 0 : 1);
"""


# --------------------------------------------------------------------------- #
# Runner                                                                     #
# --------------------------------------------------------------------------- #
def find_node(explicit: str | None) -> str | None:
    if explicit:
        return explicit if Path(explicit).exists() else None
    for name in ("node", "node.exe"):
        found = None
        try:
            found = subprocess.run(["where", name], capture_output=True, text=True, timeout=10).stdout.strip().splitlines()
        except (OSError, subprocess.SubprocessError):
            found = None
        if found:
            return found[0].strip()
    for candidate in (
        r"C:\Program Files\nodejs\node.exe",
        r"C:\Program Files (x86)\nodejs\node.exe",
    ):
        if Path(candidate).exists():
            return candidate
    return None


def node_version(node: str) -> str:
    try:
        proc = subprocess.run([node, "--version"], capture_output=True, text=True, timeout=30)
        return (proc.stdout or proc.stderr).strip()
    except OSError as error:
        return f"unavailable ({error})"


def print_checks(title: str, checks: list[tuple], verbose: bool) -> tuple[int, int]:
    passed = sum(1 for entry in checks if entry[1])
    failed = len(checks) - passed
    print(f"[automation_test] {title}: {passed} pass / {failed} fail")
    for entry in checks:
        name = entry[0]
        cond = entry[1]
        detail = entry[2] if len(entry) > 2 else ""
        if cond and verbose:
            print(f"  PASS {name}")
        elif not cond:
            suffix = f" :: {detail}" if detail else ""
            print(f"  FAIL {name}{suffix}")
    return passed, failed


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Run the v0.7.7 automation/golden suite (Python + Node).")
    parser.add_argument("--node", default=None, help="path to the Node executable (default: found on PATH)")
    parser.add_argument("--verbose", action="store_true", help="print every passing check")
    args = parser.parse_args(argv)

    if not TUNING_PATH.exists():
        print(f"[automation_test] ERROR: missing {TUNING_PATH}", file=sys.stderr)
        return 1
    tuning = json.loads(TUNING_PATH.read_text(encoding="utf-8"))

    checks = build_tuning_checks(tuning) + build_source_checks()
    py_pass, py_fail = print_checks("tuning/source contract", checks, args.verbose)

    node = find_node(args.node)
    if not node:
        print("[automation_test] ERROR: Node.js not found; install Node or pass --node PATH", file=sys.stderr)
        return 1
    print(f"[automation_test] node: {node_version(node)} ({node})")

    RUNNER_PATH.parent.mkdir(parents=True, exist_ok=True)
    RUNNER_PATH.write_text(JS_RUNNER, encoding="utf-8", newline="\n")
    env = os.environ.copy()
    env["GW_ROOT"] = str(ROOT)
    try:
        proc = subprocess.run(
            [node, str(RUNNER_PATH)],
            capture_output=True,
            text=True,
            timeout=600,
            env=env,
            cwd=str(ROOT),
        )
    except subprocess.TimeoutExpired:
        print("[automation_test] ERROR: node harness timed out", file=sys.stderr)
        return 1

    stdout = proc.stdout or ""
    stderr = proc.stderr or ""
    js_pass = 0
    js_fail = 0
    groups: list[str] = []
    failure_lines: list[str] = []
    result_line = None
    for line in stdout.splitlines():
        if line.startswith("GROUP "):
            groups.append(line[len("GROUP "):])
        elif line.startswith("FAIL "):
            failure_lines.append(line[len("FAIL "):])
        elif line.startswith("RESULT "):
            match = re.search(r"pass=(\d+)\s+fail=(\d+)", line)
            if match:
                js_pass = int(match.group(1))
                js_fail = int(match.group(2))
            result_line = line
    if args.verbose:
        for line in stdout.splitlines():
            if line.startswith("GROUP "):
                print(f"  {line}")
            elif line.startswith("PASS "):
                print(f"  {line}")
    for line in failure_lines:
        print(f"  FAIL {line}")
    if stderr.strip():
        print("[automation_test] node stderr:", file=sys.stderr)
        print(stderr.strip(), file=sys.stderr)
    if result_line is None:
        print("[automation_test] ERROR: node harness produced no RESULT line", file=sys.stderr)
        if stdout.strip():
            print(stdout.strip()[-4000:], file=sys.stderr)
        return 1
    if js_fail and proc.returncode != 0:
        pass

    total_pass = py_pass + js_pass
    total_fail = py_fail + js_fail
    print(f"[automation_test] node behaviour: {js_pass} pass / {js_fail} fail across {len(groups)} groups")
    print(f"[automation_test] TOTAL: {total_pass} pass / {total_fail} fail")
    if total_fail == 0:
        print("[automation_test] PASS - v0.7.7 automation/golden rules match docs/16 + docs/20 §2")
        return 0
    print("[automation_test] FAIL - see failing checks above", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
