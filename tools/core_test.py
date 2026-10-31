#!/usr/bin/env python3
"""Core rules test runner for THE GOLDEN WRAPPER (v0.7.3 / save v5).

Standard library only on the Python side. It loads `src/tuning.json`, checks the
frozen v0.7.3 tuning contract, then writes a small Node harness to
`.tmp/core_test/run.js`, executes it with the local Node (>= 18; the project
uses Node 24) against the real `src/core/*.js` sources and parses the assertion
report.

Coverage (v0.7.3, docs/14):
  * save v5 canonical fields (18), SAVE_VERSION=5, STATE_FIELDS, accepted
    versions 1-5, unknown rejected, write-only-v5, localStorage round-trip
  * v1/v2/v3/v4 -> v5 migration: t1-stack -> t1-stack1, tongs/peeler/gloves
    dropped, t1-tray added, tablePiles -> fixed stacks, tearPad -> wrapped free
    stack at (-2.60, 0.95), old tray count -> home tray, old hand boxes -> v5
    items, fresh pry map; totalChocolates conserved across migration
  * crate pile cells/exposure unchanged (50 crates, 18 exposed); multi-open
  * pry: 4 hits bare-handed, 1 with the Crowbar, per-crate v5 progress,
    persisted through normalizeData, cleared on open/empty
  * shared hand items: capacity 1/2/4/6 (Stack I/II/III), boxes + single
    chocolates share slots, chocolates must share one wrapped/bare state
  * takeBox/placeBox/pourBox; 5 fixed slot stacks (60-bit, wrapped) that occupy
    their slot and release when empty
  * pickChocolate takes the TOP layers first up to the free capacity
  * placeChocolates: tray (bare only) / table free stacks (max 8, merge within
    0.4 m, wrapped vs bare, spot rules), never swallows items
  * tray: t1-tray unlock, saved {x,z}, table/dock position rules, 24 stack,
    pickTrayChocolate, dock recycle/auto-deposit
  * unwrapHeld: whole wrapped stack -> tray (enough room) / bare in hand (no
    tray) / trayFull rejection; 1 hunt unit per chocolate; auto-deposit docked
  * depositHeldChocolates (bare only, boxes untouched) and eatChocolate
    (tray/table bare stack, Sugar Rush once, 120 s)
  * conservation fuzz: 1000 random v5 operations keep totalChocolates at
    24,000 - recycled - eaten and keep every storage invariant
  * challenges/nodes: 14-node tree, C2 = conveyor+winder+chute cost 156,
    unlock/dependency gates, C1 = 15 recycled
  * automation unchanged (autoRates, sugar, inspection cap, no stock/crate
    consumption), hunt probability/guard/spawn
  * DEMO v5 fixture is read-only; no soft-lock (guard / empty world spawn)

Usage:
    python tools/core_test.py
    python tools/core_test.py --verbose
    python tools/core_test.py --node "C:/Program Files/nodejs/node.exe"
"""

from __future__ import annotations

import argparse
import json
import math
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TUNING_PATH = ROOT / "src" / "tuning.json"
CORE_DIR = ROOT / "src" / "core"
RUNNER_PATH = ROOT / ".tmp" / "core_test" / "run.js"
CORE_FILES = ("state.js", "economy.js", "challenges.js", "hunt.js", "save.js", "select.js")

FORBIDDEN_CORE = (
    (r"\bTHREE\s*\.", "THREE"),
    (r"\bdocument\s*\.", "document"),
    (r"\bwindow\s*\.", "window"),
    (r"\bfetch\s*\(", "fetch"),
)

# v0.7.3 frozen 14-node tree (docs/14 §5): id -> (column, cost, requires, unlock)
EXPECTED_NODES = {
    "t1-crowbar": ("tools", 12, [], 1),
    "t1-tray": ("tools", 12, [], 1),
    "t1-stack1": ("tools", 18, [], 2),
    "t1-stack2": ("tools", 45, ["t1-stack1"], 2),
    "t1-stack3": ("tools", 90, ["t1-stack2"], 2),
    "t2-conveyor": ("machines", 24, ["t1-crowbar", "t1-tray", "t1-stack1"], 2),
    "t2-winder": ("machines", 36, ["t2-conveyor"], 2),
    "t2-chute": ("machines", 54, ["t2-winder"], 2),
    "t2-pulley": ("machines", 51, ["t2-chute"], 2),
    "t2-secondline": ("machines", 77, ["t2-pulley"], 2),
    "t3-magnet": ("detectors", 60, [], 3),
    "t3-ratchet": ("detectors", 100, ["t3-magnet"], 3),
    "t3-xray": ("detectors", 150, ["t3-ratchet"], 3),
    "t3-goldentongs": ("detectors", 240, ["t3-xray"], 3),
}

C2_MIN_COST = 12 + 12 + 18 + 24 + 36 + 54  # crowbar+tray+stack1+conveyor+winder+chute = 156


# --------------------------------------------------------------------------- #
# Tuning contract checks (python side)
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

    # ------------------------------------------------------------- versions #
    add("tuning.version == 5", get("version") == 5, get("version"))
    add("tuning.save.version == 5", get("save.version") == 5, get("save.version"))
    add("tuning.save.intervalMs == 3000", get("save.intervalMs") == 3000, get("save.intervalMs"))

    # ------------------------------------------------------------ challenges #
    add("challenge1Bars == 15", get("challenge1Bars") == 15, get("challenge1Bars"))
    add("challenge1UnlockChallenge == 2", get("challenge1UnlockChallenge") == 2)
    add("challenge2UnlockChallenge == 3", get("challenge2UnlockChallenge") == 3)
    add(
        "challenge2Nodes exact",
        get("challenge2Nodes") == ["t2-conveyor", "t2-winder", "t2-chute"],
        get("challenge2Nodes"),
    )

    # --------------------------------------------------------------- economy #
    add("sugarRushMs == 120000", get("sugarRushMs") == 120000)
    add("sugarActionMult == 1.6", get("sugarActionMult") == 1.6)
    add("sugarAutoMult == 1.25", get("sugarAutoMult") == 1.25)
    add(
        "autoRates unchanged",
        get("autoRates") == {"t2-conveyor": 2, "t2-winder": 3, "t2-chute": 5},
        get("autoRates"),
    )
    add("autoMultipliers unchanged", get("autoMultipliers") == {"t2-pulley": 2.0, "t2-secondline": 1.5})
    add("checkPiecesPerSec == 6", get("checkPiecesPerSec") == 6.0)
    add("magnetCheckPiecesPerSec == 10.5", get("magnetCheckPiecesPerSec") == 10.5)
    add("golden.pBase == 0.000233", get("golden.pBase") == 0.000233)
    add("golden.growthDivisor == 120", get("golden.growthDivisor") == 120)
    add("golden.cap == 0.35", get("golden.cap") == 0.35)
    add("golden.guard == 660", get("golden.guard") == 660)
    add("golden.goldenTongsGuard == 510", get("golden.goldenTongsGuard") == 510)
    add("golden.xrayMult == 2", get("golden.xrayMult") == 2)
    add("golden.ratchetGrowthMult == 1.5", get("golden.ratchetGrowthMult") == 1.5)

    # ------------------------------------------------------------ tech tree #
    nodes = get("nodes", [])
    add("exactly 14 tech nodes", len(nodes) == 14, len(nodes))
    by_id = {node.get("id"): node for node in nodes if isinstance(node, dict)}
    add("14 unique node ids", len(by_id) == 14, len(by_id))
    for node_id, (column, cost, requires, unlock) in EXPECTED_NODES.items():
        node = by_id.get(node_id) or {}
        add(
            f"node {node_id} contract",
            node.get("column") == column
            and node.get("cost") == cost
            and node.get("requires") == requires
            and node.get("unlockChallenge") == unlock,
            node,
        )
    add("old tool nodes removed", all(nid not in by_id for nid in ("t1-tongs", "t1-peeler", "t1-gloves", "t1-stack")))
    path_cost = sum(by_id[nid]["cost"] for nid in ("t1-crowbar", "t1-tray", "t1-stack1", "t2-conveyor", "t2-winder", "t2-chute"))
    add(f"challenge 2 minimum cost == {C2_MIN_COST}", path_cost == C2_MIN_COST, path_cost)
    add("tools column has 5 nodes", sum(1 for n in nodes if n.get("column") == "tools") == 5)
    add("machines column has 5 nodes", sum(1 for n in nodes if n.get("column") == "machines") == 5)
    add("detectors column has 4 nodes", sum(1 for n in nodes if n.get("column") == "detectors") == 4)

    # --------------------------------------------------------------- layout #
    add("layout.room 15x10x5", get("layout.room") == {"width": 15.0, "depth": 10.0, "height": 5.0}, get("layout.room"))
    table = get("layout.table", {})
    add(
        "layout.table length 8.4 / width 1.6 / topY 0.95 / legHeight 0.9",
        table.get("length") == 8.4 and table.get("width") == 1.6 and table.get("topY") == 0.95 and table.get("legHeight") == 0.9,
        table,
    )
    add("layout.table center (0.9,0.6)", table.get("center") == {"x": 0.9, "z": 0.6}, table.get("center"))
    slots = table.get("boxSlots") or []
    add("layout.table 5 boxSlots", len(slots) == 5, len(slots))
    add(
        "layout.table boxSlots x right->left flow order",
        [round(float(slot.get("x", 0)), 2) for slot in slots] == [-2.65, -1.60, -0.55, 0.50, 1.55],
        slots,
    )
    add("layout.table boxSlots z == 0.95", all(abs(float(slot.get("z", 0)) - 0.95) < 1e-9 for slot in slots))
    add("layout.table pileOffset z == -0.50", table.get("pileOffset") == {"z": -0.50}, table.get("pileOffset"))
    add("layout.table tray home (3.35,0.45) capacity 24", table.get("tray") == {"x": 3.35, "z": 0.45, "capacity": 24}, table.get("tray"))
    conveyor = get("layout.conveyor", {})
    add("layout.conveyor dock (4.60,0.60)", conveyor.get("x") == 4.60 and conveyor.get("z") == 0.60, conveyor)
    add("layout.conveyor dock 0.90x0.56", conveyor.get("dock") == {"w": 0.90, "d": 0.56}, conveyor.get("dock"))
    add(
        "layout.conveyor hatch east wall 1.2x0.95",
        conveyor.get("hatch") == {"wall": "east", "x": 7.49, "y": 1.45, "z": 0.60, "width": 1.2, "height": 0.95},
        conveyor.get("hatch"),
    )
    add(
        "layout.conveyor belt 5.1-7.5 / 0.56 / 0.98",
        conveyor.get("belt") == {"minX": 5.1, "maxX": 7.5, "width": 0.56, "topY": 0.98},
        conveyor.get("belt"),
    )
    add(
        "layout.player eyeY 1.6 / speed 3.0 / radius 0.3 / boundsInset 0.35",
        get("layout.player") == {"eyeY": 1.6, "speed": 3.0, "radius": 0.3, "boundsInset": 0.35},
        get("layout.player"),
    )
    add("layout.interact.range == 2.6", get("layout.interact.range") == 2.6, get("layout.interact"))
    add(
        "layout.interact raycastEveryNFrames 2 / dragInset 0.06",
        get("layout.interact.raycastEveryNFrames") == 2 and get("layout.interact.dragInset") == 0.06,
        get("layout.interact"),
    )
    add(
        "layout.hand base 1 / stackBonuses [1,3,5] / capacityMax 6",
        get("layout.hand") == {"baseCapacity": 1, "stackBonuses": [1, 3, 5], "capacityMax": 6},
        get("layout.hand"),
    )
    add(
        "layout.stacks maxFree 8 / capacity 60 / mergeRadius 0.4 / fixedSlots 5",
        get("layout.stacks") == {"maxFree": 8, "capacity": 60, "mergeRadius": 0.4, "fixedSlots": 5},
        get("layout.stacks"),
    )
    add("layout.pile origin (-5.505,-3.0)", get("layout.pile.origin") == {"x": -5.505, "z": -3.0}, get("layout.pile"))
    add("layout.pile gap 0.01", abs(float(get("layout.pile.gap", 0)) - 0.01) < 1e-12)
    add(
        "layout.spawn (0.9,-1.9) yaw PI pitch -0.06",
        get("layout.spawn.x") == 0.9
        and get("layout.spawn.z") == -1.9
        and abs(float(get("layout.spawn.yaw", 0)) - math.pi) < 1e-12
        and abs(float(get("layout.spawn.pitch", 0)) + 0.06) < 1e-12,
        get("layout.spawn"),
    )
    add("layout.window single main window 4.4x2.8 at (-4.2,3.0)", get("layout.window") == {"x": -4.2, "y": 3.0, "width": 4.4, "height": 2.8})
    add("layout.door x 4.8", get("layout.door") == {"x": 4.8})
    anchors = get("layout.anchors", {})
    add("layout.anchors.techBoard", anchors.get("techBoard") == {"x": 1.6, "y": 2.6, "z": 4.995, "rotationY": math.pi, "width": 2.4, "height": 1.6}, anchors.get("techBoard"))
    add("layout.anchors.noticeBoard", anchors.get("noticeBoard") == {"x": 6.4, "y": 1.9, "z": -4.995, "rotationY": 0, "width": 1.3, "height": 0.9}, anchors.get("noticeBoard"))

    # ---------------------------------------------------------- dimensions #
    add("crate 1.19x0.74x0.49", get("crate") == {"w": 1.19, "h": 0.74, "d": 0.49}, get("crate"))
    add("chocolateBox 0.572x0.35x0.222", get("chocolateBox") == {"w": 0.572, "h": 0.35, "d": 0.222}, get("chocolateBox"))
    add("chocolate 0.18x0.032x0.095", get("chocolate") == {"w": 0.18, "h": 0.032, "d": 0.095}, get("chocolate"))
    add("wrappedChocolate 0.182x0.034x0.097", get("wrappedChocolate") == {"w": 0.182, "h": 0.034, "d": 0.097}, get("wrappedChocolate"))
    add("pile 50x8x60", get("pile.crates") == 50 and get("pile.boxesPerCrate") == 8 and get("pile.chocolatesPerBox") == 60)
    add("pile grid [3,2,10]", get("pile.grid") == [3, 2, 10], get("pile.grid"))
    add("pile heapLayers 10x6", get("pile.heapLayers") == [6] * 10, get("pile.heapLayers"))
    add(
        "pile tiers unchanged",
        get("pile.tiers")
        == [
            {"rows": [0, 3], "cols": [0, 5]},
            {"rows": [1, 3], "cols": [0, 4]},
            {"rows": [2, 3], "cols": [0, 3]},
            {"rows": [3, 3], "cols": [0, 2]},
        ],
        get("pile.tiers"),
    )

    # ------------------------------------------------------------- timings #
    timings = get("timings", {})
    expected_timings = {
        "pryPanelMs": 1200,
        "pryShakeMs": 280,
        "prySettleMs": 300,
        "pourMs": 1400,
        "takeBoxMs": 600,
        "placeBoxMs": 600,
        "dropArcMs": 180,
        "unwrapMs": 640,
        "unwrapStaggerMs": 55,
        "holdUnwrapMs": 700,
        "trayDockMs": 180,
        "conveyorOpenMs": 450,
        "conveyorRunMs": 900,
        "conveyorCloseMs": 350,
        "eatMs": 500,
        "buyMs": 375,
    }
    add("timings v0.7.3 keys+costs", timings == expected_timings, timings)
    add("no glovesMult timing", "glovesMult" not in timings)
    add("no actionLockMs timing", "actionLockMs" not in timings)

    # ----------------------------------------------------------------- sim #
    add("sim.pryNeeded 4", get("sim.pryNeeded") == 4)
    add("sim.pryCrowbarNeeded 1", get("sim.pryCrowbarNeeded") == 1)
    add("sim.pryShakeMs 280", get("sim.pryShakeMs") == 280)
    add("sim.holdUnwrapMs 700", get("sim.holdUnwrapMs") == 700)
    add("sim.unwrapStaggerMs 55", get("sim.unwrapStaggerMs") == 55)
    add("sim.trayUnlockCost 12", get("sim.trayUnlockCost") == 12)
    add("sim.conveyorDepositMs 250", get("sim.conveyorDepositMs") == 250)
    add("sim.trayDockMs 180", get("sim.trayDockMs") == 180)
    add("sim.dropSettleMs 140", get("sim.dropSettleMs") == 140)
    add("sim.pourSettleMs 1400", get("sim.pourSettleMs") == 1400)
    add("sim.runsPerProfile 1000", get("sim.runsPerProfile") == 1000)
    add("sim.seeds [1,2,3]", get("sim.seeds") == [1, 2, 3])
    profiles = get("sim.profiles", {})
    add("sim profiles slow/normal/fast", set(profiles.keys()) == {"slow", "normal", "fast"}, list(profiles.keys()))
    for name, interval in (("slow", 2000), ("normal", 1200), ("fast", 700)):
        add(f"sim.profiles.{name}.actionIntervalMs == {interval}", profiles.get(name, {}).get("actionIntervalMs") == interval)

    # ---------------------------------------------------------------- demo #
    demo = get("demo.state", {})
    add("demo.state.version == 5", demo.get("version") == 5, demo.get("version"))
    add("demo.state all 14 nodes", sorted(demo.get("nodes") or []) == sorted(EXPECTED_NODES.keys()), demo.get("nodes"))
    add("demo.state started/foil/recycled/crates", (demo.get("started"), demo.get("foil"), demo.get("chocolatesRecycled"), demo.get("cratesOpened")) == (True, 80, 96, 3), [demo.get("started"), demo.get("foil"), demo.get("chocolatesRecycled"), demo.get("cratesOpened")])
    add("demo.state challenge 3", demo.get("challenge") == 3)
    add("demo.state huntPieces 420", demo.get("huntPieces") == 420)
    stacks = demo.get("stacks") or []
    add("demo.state stacks: 2 fixed + 1 free", len(stacks) == 3 and len([s for s in stacks if s.get("slot") in (1, 2)]) == 2 and len([s for s in stacks if s.get("slot") == -1]) == 1, stacks)
    add(
        "demo.state fixed stacks wrapped 60/30 bits",
        [s for s in stacks if s.get("slot") in (1, 2)][0].get("remaining") == "00003ffffffffff"
        and [s for s in stacks if s.get("slot") in (1, 2)][1].get("remaining") == "00000003fffffff",
        stacks,
    )
    add("demo.state free stack bare", [s for s in stacks if s.get("slot") == -1][0].get("wrapped") is False)
    add("demo.state tray 18 at home", demo.get("tray") == {"x": 3.35, "z": 0.45, "chocolates": 18}, demo.get("tray"))
    add("demo.state pry {}", demo.get("pry") == {})
    add("demo.state no removed fields", all(k not in demo for k in ("tablePiles", "tearPad", "openTableBox")))
    add("demo.goldenAfterMs 6000", get("demo.goldenAfterMs") == 6000)
    return checks


def strip_source_comments(text: str) -> str:
    without_blocks = re.sub(r"/\*.*?\*/", "", text, flags=re.DOTALL)
    return re.sub(r"//[^\n]*", "", without_blocks)


DELETED_STATE_APIS = (
    "placePickedOnPad",
    "unwrapFromPad",
    "unwrapPickedToTray",
    "padCount",
    "padCapacity",
    "tongsMerge",
    "peelerMerge",
    "takeSize",
    "glovesMult",
    "pickPile",
    "returnPile",
)


def build_core_scan_checks() -> list[tuple[str, bool, str]]:
    checks: list[tuple[str, bool, str]] = []
    for name in CORE_FILES:
        path = CORE_DIR / name
        exists = path.exists()
        checks.append((f"core/{name} exists", exists, "" if exists else str(path)))
        if not exists:
            continue
        text = path.read_text(encoding="utf-8")
        scan = strip_source_comments(text)
        for pattern, label in FORBIDDEN_CORE:
            hit = re.search(pattern, scan)
            checks.append((f"core/{name} has no {label}", hit is None, hit.group(0) if hit else ""))
        checks.append((f"core/{name} has no actionLock timing", "actionLock" not in text and "actionLock" not in scan))
    state_path = CORE_DIR / "state.js"
    if state_path.exists():
        state_scan = strip_source_comments(state_path.read_text(encoding="utf-8"))
        for api in DELETED_STATE_APIS:
            checks.append((f"state.js deleted v0.7.2 API {api}", api not in state_scan, api))
        checks.append(("state.js defines SAVE_VERSION = 5", "const SAVE_VERSION = 5;" in state_scan))
        checks.append(("state.js defines pryCrate", "GW.core.pryCrate = pryCrate" in state_scan))
        checks.append(("state.js defines unwrapHeld", "GW.core.unwrapHeld = unwrapHeld" in state_scan))
        checks.append(("state.js defines depositHeldChocolates", "GW.core.depositHeldChocolates = depositHeldChocolates" in state_scan))
        checks.append(("state.js defines stacks namespace", "GW.core.stacks = {" in state_scan))
        checks.append(("state.js defines hand namespace", "GW.core.hand = {" in state_scan))
        checks.append(("state.js defines tray namespace", "GW.core.tray = {" in state_scan))
    save_path = CORE_DIR / "save.js"
    if save_path.exists():
        save_scan = strip_source_comments(save_path.read_text(encoding="utf-8"))
        checks.append(("save.js accepts versions 1-5", "const ACCEPTED_VERSIONS = [1, 2, 3, 4, 5];" in save_scan))
    select_path = CORE_DIR / "select.js"
    if select_path.exists():
        select_scan = strip_source_comments(select_path.read_text(encoding="utf-8"))
        checks.append(("core/select.js exposes classify", "classify" in select_scan))
        checks.append(("core/select.js exposes pick", "pick" in select_scan))
        checks.append(("core/select.js has no THREE", "THREE" not in select_scan))
        checks.append(("core/select.js has table-stack", '"table-stack"' in select_scan))
        checks.append(("core/select.js has conveyor", '"conveyor"' in select_scan))
        checks.append(("core/select.js has shell lookahead", "shellLookaheadIndex" in select_scan))
        for gone in ('"tear-pad"', '"wrapped-chocolate"', '"press"', '"pile-chocolate"'):
            checks.append((f"core/select.js removed v0.7.2 type {gone}", gone not in select_scan))
    return checks


# --------------------------------------------------------------------------- #
# Embedded Node harness
# --------------------------------------------------------------------------- #
JS_RUNNER = r"""
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = process.env.GW_ROOT;
const CORE = path.join(ROOT, 'src', 'core');
const TUNING = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'tuning.json'), 'utf8'));
const COPY = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'copy.json'), 'utf8'));

// Minimal localStorage so save.js can be exercised in Node.
const memoryStore = Object.create(null);
globalThis.localStorage = {
  getItem(key) { return Object.prototype.hasOwnProperty.call(memoryStore, key) ? memoryStore[key] : null; },
  setItem(key, value) { memoryStore[key] = String(value); },
  removeItem(key) { delete memoryStore[key]; },
};

globalThis.GW = { TUNING: TUNING, COPY: COPY };
for (const name of ['state.js', 'economy.js', 'challenges.js', 'hunt.js', 'save.js', 'select.js']) {
  vm.runInThisContext(fs.readFileSync(path.join(CORE, name), 'utf8'), { filename: 'src/core/' + name });
}
const core = GW.core;
const select = core.select;
const TRAY_CAP = TUNING.layout.table.tray.capacity;
const HEAP_BITS = 60;
const HEX_LEN = 15;

let pass = 0;
let fail = 0;
let group = '';
let groupPass = 0;
let groupFail = 0;
function closeGroup() {
  if (group) console.log('GROUP ' + group + ' pass=' + groupPass + ' fail=' + groupFail);
}
function setGroup(name) {
  closeGroup();
  group = name;
  groupPass = 0;
  groupFail = 0;
}
function detail(value) {
  try { return JSON.stringify(value).slice(0, 400); } catch (error) { return String(value); }
}
function check(name, condition, value) {
  if (condition) { pass += 1; groupPass += 1; return; }
  fail += 1;
  groupFail += 1;
  console.log('FAIL ' + group + ' :: ' + name + (value === undefined ? '' : ' :: ' + detail(value)));
}
function eq(name, actual, expected) {
  check(name, JSON.stringify(actual) === JSON.stringify(expected), { actual: actual, expected: expected });
}
function near(name, actual, expected, epsilon) {
  check(name, Math.abs(Number(actual) - Number(expected)) <= (epsilon === undefined ? 1e-9 : epsilon), { actual: actual, expected: expected });
}
function ok(name, result) { check(name, !!result && result.ok === true, result); }
function bad(name, result, reason) { check(name, !!result && result.ok === false && result.reason === reason, result); }
function fresh(options) {
  return core.createState(Object.assign({ mode: 'new', rng: function () { return 0.999999; } }, options || {}));
}
function demoState() {
  return core.createState({ mode: 'demo', rng: function () { return 0.999999; } });
}
function eventsOf(state, type) {
  return (state.events || []).filter(function (event) { return event && event.type === type; });
}
function eventNames(state) {
  return (state.events || []).map(function (event) { return event && event.type; });
}
function tickMs(state, ms) {
  let left = ms;
  while (left > 0) {
    const step = Math.min(100, left);
    core.tick(state, step);
    left -= step;
  }
}
function pileSum(data) { return data.pile.reduce(function (sum, value) { return sum + value; }, 0); }
function hexOk(bits) { return typeof bits === 'string' && /^[0-9a-f]{15}$/.test(bits); }
function firstSetBit(bits) {
  for (let i = 0; i < HEAP_BITS; i += 1) if (core.stacks.hasBit(bits, i)) return i;
  return -1;
}
function lastSetBit(bits) {
  for (let i = HEAP_BITS - 1; i >= 0; i -= 1) if (core.stacks.hasBit(bits, i)) return i;
  return -1;
}
function setBitList(bits) {
  const list = [];
  for (let i = 0; i < HEAP_BITS; i += 1) if (core.stacks.hasBit(bits, i)) list.push(i);
  return list;
}
function makeRng(seed) {
  let state = seed >>> 0;
  return function () {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
function randInt(rng, n) { return Math.floor(rng() * n); }
function giveNodes(state, nodes) { state.data.nodes = nodes.slice(); }
function buy(state, id) { return core.buyNode(state, id); }
function setFoil(state, amount) { state.data.foil = amount; }
// Open the first crate without a crowbar (4 pries) and return the result.
function pryOpen(state, crateIndex) {
  let result = null;
  for (let i = 0; i < 4; i += 1) result = core.pryCrate(state, crateIndex);
  return result;
}
// Prepare one closed box on the table in `slot` (defaults to the first free).
function boxOnTable(state, crateIndex, slot) {
  const crate = crateIndex === undefined ? 0 : crateIndex;
  pryOpen(state, crate);
  const take = core.takeBox(state, crate);
  if (!take.ok) return take;
  const target = slot === undefined ? core.freeSlot(state) : slot;
  if (target === null || target === undefined) return { ok: false, reason: 'tableFull' };
  return core.placeBox(state, target);
}
// Closed box -> poured 60-bit fixed stack; returns {state, slot, stackId}.
function heapSetup(options) {
  const state = fresh(options);
  const box = boxOnTable(state, 0);
  if (!box.ok) return { state: state, slot: -1, stackId: -1, setup: box };
  const pour = core.pourBox(state, box.slot);
  return { state: state, slot: box.slot, stackId: pour.stackId, setup: pour };
}
function stackRecord(state, stackId) {
  return (state.data.stacks || [])[stackId] || null;
}
function stackCount(state, stackId) { return core.stacks.stackCount(state, stackId); }
function trayCount(state) { return core.tray.count(state); }
function giveTray(state, count, x, z) {
  state.data.nodes = (state.data.nodes || []).filter(function (id) { return id !== 't1-tray'; });
  state.data.nodes.push('t1-tray');
  core.ensureTray(state);
  state.data.tray.x = x === undefined ? 3.35 : x;
  state.data.tray.z = z === undefined ? 0.45 : z;
  state.data.tray.chocolates = count || 0;
  return state.data.tray;
}
function giveHand(state, items) {
  state.data.hand = items.map(function (item) { return Object.assign({}, item); });
}
function forgeStack(state, record) {
  state.data.stacks = (state.data.stacks || []).concat([Object.assign({ slot: -1, x: 2.4, z: 0.45, seed: 1234, wrapped: true }, record)]);
  state.data.stacks.sort(function (left, right) {
    const lf = left.slot >= 0 ? 0 : 1;
    const rf = right.slot >= 0 ? 0 : 1;
    if (lf !== rf) return lf - rf;
    if (lf === 0) return left.slot - right.slot;
    if (left.x !== right.x) return left.x - right.x;
    return left.z - right.z;
  });
  return state.data.stacks.findIndex(function (item) {
    return item.slot === record.slot && item.x === (record.x === undefined ? 2.4 : record.x) && item.z === (record.z === undefined ? 0.45 : record.z);
  });
}
function legacyTotal(raw) {
  let total = 0;
  (raw.pile || []).forEach(function (boxes) { total += (Number(boxes) || 0) * 60; });
  (raw.hand || []).forEach(function (item) { total += item && item.chocolates ? Number(item.chocolates) : 0; });
  (raw.table || []).forEach(function (box) { if (box) total += Number(box.chocolates) || 0; });
  const piles = raw.tablePiles || [];
  for (let slot = 0; slot < 5; slot += 1) {
    const pile = piles[slot];
    if (!pile || typeof pile.remaining !== 'string') continue;
    total += core.stacks.popcount(pile.remaining);
  }
  const pad = raw.tearPad || {};
  if (Array.isArray(pad.slots)) total += pad.slots.length;
  else total += Number(pad.wrapped) || 0;
  const tray = raw.tray;
  total += tray && typeof tray === 'object' ? Number(tray.chocolates) || 0 : Number(tray) || 0;
  return total;
}

// --------------------------------------------------------------------- //
setGroup('state-v5');
check('SAVE_VERSION is 5', core.SAVE_VERSION === 5, core.SAVE_VERSION);
check('tuning save.version matches SAVE_VERSION', TUNING.save.version === core.SAVE_VERSION);
check('STATE_FIELDS has 18 entries', core.STATE_FIELDS.length === 18, core.STATE_FIELDS.length);
check(
  'STATE_FIELDS canonical v5 list',
  JSON.stringify(['version', 'started', 'foil', 'chocolatesRecycled', 'cratesOpened', 'nodes', 'challenge', 'huntPieces', 'huntGolden', 'elapsedMs', 'sugarRushMsLeft', 'pile', 'openCrates', 'hand', 'table', 'stacks', 'tray', 'pry'].filter(function (key) { return core.STATE_FIELDS.indexOf(key) >= 0; })) === JSON.stringify(core.STATE_FIELDS),
  core.STATE_FIELDS,
);
const s0 = fresh();
eq('fresh version 5', s0.data.version, 5);
check('single openCrate field removed', !('openCrate' in s0.data));
check('legacy tablePiles field removed', !('tablePiles' in s0.data));
check('legacy tearPad field removed', !('tearPad' in s0.data));
check('fresh pile 50x8', s0.data.pile.length === 50 && s0.data.pile.every(function (v) { return v === 8; }));
eq('fresh hand/stacks/pry', [s0.data.hand, s0.data.stacks, s0.data.pry], [[], [], {}]);
check('fresh tray null (t1-tray unowned)', s0.data.tray === null);
eq('fresh table 5 nulls', s0.data.table, [null, null, null, null, null]);
eq('fresh openCrates', s0.data.openCrates, []);
check('fresh totalChocolates === 24000', core.totalChocolates(s0) === 24000, core.totalChocolates(s0));
check('normalizeData round-trips its own output', !!core.normalizeData(s0.data));
for (const badPayload of [null, [], 'x', { version: 0 }, { version: 6 }, { version: 'nope' }]) {
  check('normalizeData rejects ' + JSON.stringify(badPayload), core.normalizeData(badPayload) === null);
}
check('freshData is a fresh deep copy each call', core.freshData() !== core.freshData() && core.freshData().pile !== core.freshData().pile && core.freshData().stacks !== core.freshData().stacks);
const info0 = core.derived(s0);
eq('derived fresh handCapacity/handCount/handFree', [info0.handCapacity, info0.handCount, info0.handFree], [1, 0, 1]);
eq('derived fresh tray/stack/table', [info0.trayUnlocked, info0.trayCount, info0.stackCount, info0.stackChocolates, info0.tableCount], [false, 0, 0, 0, 0]);
check('derived fresh canPry true / crowbar false', info0.canPry === true && info0.crowbar === false && info0.pryNeeded === 4, info0);
eq('derived fresh no pad/tongs/peeler/gloves fields', [typeof info0.padCount, typeof info0.tongsMerge, typeof info0.peelerMerge, typeof info0.glovesActive], ['undefined', 'undefined', 'undefined', 'undefined']);
eq('derived fresh pileRemainingChocolates', info0.pileRemainingChocolates, 24000);
for (const api of ['pryCrate', 'pryStatus', 'pickChocolate', 'pickTrayChocolate', 'placeChocolates', 'unwrapHeld', 'setTrayPosition', 'recycleTray', 'depositHeldChocolates', 'eatChocolate', 'takeBox', 'placeBox', 'pourBox', 'recycle', 'totalChocolates']) {
  check('GW.core.' + api + ' exposed', typeof core[api] === 'function');
}
for (const api of ['list', 'stackCount', 'stackBits']) {
  check('GW.core.stacks.' + api + ' exposed', typeof core.stacks[api] === 'function');
}
for (const api of ['capacity', 'items']) {
  check('GW.core.hand.' + api + ' exposed', typeof core.hand[api] === 'function');
}
for (const api of ['unlocked', 'trayCount']) {
  check('GW.core.tray.' + api + ' exposed', typeof core.tray[api] === 'function');
}
for (const api of ['placePickedOnPad', 'unwrapFromPad', 'unwrapPickedToTray', 'padCount', 'padCapacity', 'pickPile', 'returnPile', 'pileBits', 'pileCount']) {
  check('GW.core.pile.' + api + ' removed', typeof core.pile[api] === 'undefined');
}
eq('pryNeeded constants exposed', [core.PRY_NEEDED_BARE, core.PRY_NEEDED_CROWBAR], [4, 1]);

// --------------------------------------------------------------------- //
setGroup('bits-helpers');
eq('heap 60 bits / 15 hex', [core.stacks.heapBits, core.stacks.fullBits(60).length], [60, 15]);
check('emptyBits is 15 zeros', core.stacks.emptyBits() === '000000000000000');
check('fullBits(1) = bit 0 only', core.stacks.fullBits(1) === '000000000000001', core.stacks.fullBits(1));
check('fullBits(60) popcount 60', core.stacks.popcount(core.stacks.fullBits(60)) === 60);
check('hasBit boundaries', core.stacks.hasBit(core.stacks.fullBits(60), 0) === true && core.stacks.hasBit(core.stacks.fullBits(60), 59) === true && core.stacks.hasBit(core.stacks.fullBits(60), 60) === false && core.stacks.hasBit(core.stacks.emptyBits(), 0) === false);
check('popcount mixed mask', core.stacks.popcount('00000000000000f') === 4 && core.stacks.popcount('800000000000001') === 2);
check('stack capacity from tuning', core.stacks.capacity === 60 && core.stacks.maxFree === 8 && core.stacks.mergeRadius === 0.4 && core.stacks.fixedSlots === 5);
eq('box slots from tuning', core.boxSlots().map(function (slot) { return [slot.index, slot.x, slot.z]; }), [[0, -2.65, 0.95], [1, -1.6, 0.95], [2, -0.55, 0.95], [3, 0.5, 0.95], [4, 1.55, 0.95]]);
near('pile z = 0.45', core.pileZ(), 0.45, 1e-9);
eq('tray home helper', core.trayHome(), { x: 3.35, z: 0.45, capacity: 24 });
eq('conveyor dock helper', core.conveyorDock(), { x: 4.6, z: 0.6, w: 0.9, d: 0.56 });

// --------------------------------------------------------------------- //
setGroup('pile-cells-exposure');
const cells = core.pile.cells();
check('cells() returns 50', cells.length === 50, cells.length);
check('cells() canonical order starts t0 r0 c0', cells[0].i === 0 && cells[0].t === 0 && cells[0].r === 0 && cells[0].c === 0);
check('cell 23 is t0 r3 c5', cells[23].t === 0 && cells[23].r === 3 && cells[23].c === 5);
check('cell 24 is t1 r1 c0', cells[24].t === 1 && cells[24].r === 1 && cells[24].c === 0);
check('cell 49 is t3 r3 c2', cells[49].t === 3 && cells[49].r === 3 && cells[49].c === 2);
const exposedFresh = core.exposedIndices(s0);
check('18 crates exposed initially', exposedFresh.length === 18, exposedFresh.length);
check('exposed front row is r=0', exposedFresh.filter(function (i) { return cells[i].r === 0; }).length === 6);
check('cellCenter is tuning-derived (not -4.6/-2.1)', core.cellCenter(0).x !== -4.6 && core.cellCenter(0).z !== -2.1);
check('r=0 is east/front row', core.cellCenter({ t: 0, r: 0, c: 0 }).x > core.cellCenter({ t: 0, r: 3, c: 0 }).x);
check('front bottom row exposed', core.isExposed(s0, 0) && core.isExposed(s0, 5));
check('interior crate 6 not exposed', core.isExposed(s0, 6) === false);
const u = fresh(); u.data.pile[0] = 0; u.data.pile[5] = 0; u.data.pile[24] = 0;
check('cell 6 exposed once front and above are gone', core.isExposed(u, 6) === true);
const u2 = fresh(); u2.data.pile[0] = 7; u2.data.pile[24] = 0;
check('cell 0 remains exposed with crate above hidden', core.isExposed(u2, 0) === true);

// --------------------------------------------------------------------- //
setGroup('multi-open-crates');
const m0 = fresh();
check('crate 0 not opened by 3 pries', core.pryStatus(m0, 0).open === false);
core.pryCrate(m0, 0); core.pryCrate(m0, 0); core.pryCrate(m0, 0); core.pryCrate(m0, 0);
core.pryCrate(m0, 1); core.pryCrate(m0, 1); core.pryCrate(m0, 1); core.pryCrate(m0, 1);
eq('two crates can be open', core.openCrates(m0), [0, 1]);
check('isCrateOpen both', core.isCrateOpen(m0, 0) && core.isCrateOpen(m0, 1) && !core.isCrateOpen(m0, 2));
eq('crateOpened events twice', eventsOf(m0, 'crateOpened').length, 2);
eq('pry events 8', eventsOf(m0, 'pry').length, 8);
const already = core.openCrate(m0, 0);
check('deprecated openCrate dedupes', already.ok === true && already.alreadyOpen === true);
bad('openCrate interior crate blocked', core.openCrate(m0, 6), 'notExposed');

// --------------------------------------------------------------------- //
setGroup('pry');
const p0 = fresh();
const r1 = core.pryCrate(p0, 0);
eq('bare pry 1 result', [r1.ok, r1.opened, r1.progress, r1.hits, r1.needed], [true, false, 1, 1, 4]);
eq('bare pry stores progress in data.pry', p0.data.pry, { '0': 1 });
const r4 = core.pryCrate(p0, 0); core.pryCrate(p0, 0); const rOpen = core.pryCrate(p0, 0);
check('bare pry 4 opens', rOpen.opened === true && rOpen.hits === 4);
void r4;
eq('pry progress cleared on open', p0.data.pry, {});
eq('crate opened through pry', core.openCrates(p0), [0]);
check('pry does not auto-take a box', p0.data.hand.length === 0);
bad('pry again on open crate', core.pryCrate(p0, 0), 'open');
bad('pry interior crate', core.pryCrate(fresh(), 6), 'notExposed');
bad('pry bad index', core.pryCrate(fresh(), -1), 'index');
const pc = fresh(); giveNodes(pc, ['t1-crowbar']);
const rc = core.pryCrate(pc, 0);
eq('crowbar pry opens in one hit', [rc.ok, rc.opened, rc.hits, rc.needed], [true, true, 1, 1]);
check('crowbar pry event hits 1', eventsOf(pc, 'pry')[0].hits === 1);
check('pryStatus fresh crate', (function () {
  const status = core.pryStatus(p0, 1);
  return status.valid && status.exposed && !status.open && status.boxes === 8 && status.progress === 0 && status.needed === 4 && status.prying;
})(), core.pryStatus(p0, 1));
const pp = fresh(); core.pryCrate(pp, 0); core.pryCrate(pp, 0);
const reloaded = core.createState({ mode: 'new', data: pp.data, rng: function () { return 0.5; } });
eq('pry progress survives normalize/reload', reloaded.data.pry, { '0': 2 });
const pp2 = fresh(); core.pryCrate(pp2, 0);
giveNodes(pp2, ['t1-crowbar']);
const pp2r = core.pryCrate(pp2, 0);
check('crowbar bought mid-progress opens next pry', pp2r.opened === true);
const emptyCrate = fresh(); emptyCrate.data.pile[0] = 0;
bad('pry empty crate', core.pryCrate(emptyCrate, 0), 'empty');
check('pryStatus invalid index', core.pryStatus(fresh(), 99).valid === false);

// --------------------------------------------------------------------- //
setGroup('hand-items');
function capWith(nodes) {
  const state = fresh();
  state.data.nodes = nodes.slice();
  state.data.challenge = 2;
  return core.derived(state).handCapacity;
}
eq('capacity base 1', capWith([]), 1);
eq('capacity Stack I 2', capWith(['t1-stack1']), 2);
eq('capacity Stack II 4', capWith(['t1-stack1', 't1-stack2']), 4);
eq('capacity Stack III 6', capWith(['t1-stack1', 't1-stack2', 't1-stack3']), 6);
const hs = fresh(); giveNodes(hs, ['t1-stack1']); giveHand(hs, [{ kind: 'box', chocolates: 60 }, { kind: 'chocolate', wrapped: true }]);
const hsInfo = core.derived(hs);
eq('derived mixed hand counts', [hsInfo.handCount, hsInfo.handBoxes, hsInfo.handChocolates, hsInfo.handChocolateState], [2, 1, 1, 'wrapped']);
eq('hand.items copy', core.hand.items(hs).length, 2);
check('hand.items returns copies', core.hand.items(hs)[0] !== hs.data.hand[0]);
const h5 = fresh(); giveNodes(h5, ['t1-stack1']); giveHand(h5, [{ kind: 'chocolate', wrapped: false }, { kind: 'chocolate', wrapped: true }]);
eq('mixed wrapped/bare state detected', core.hand.chocolateState(h5), 'mixed');
const h5s = fresh(); giveNodes(h5s, ['t1-stack1']); forgeStack(h5s, { remaining: core.stacks.fullBits(1), wrapped: true });
giveHand(h5s, [{ kind: 'chocolate', wrapped: false }]);
bad('pickChocolate rejects opposite chocolate state', core.pickChocolate(h5s, 0), 'state');
check('boxes and chocolates share one capacity', (function () {
  const state = fresh(); state.data.challenge = 2;
  state.data.nodes = ['t1-stack1'];
  giveHand(state, [{ kind: 'box', chocolates: 60 }, { kind: 'box', chocolates: 60 }]);
  return state.data.hand.length === core.hand.capacity(state) && core.hand.free(state) === 0;
})());
const hb = fresh(); giveHand(hb, [{ kind: 'box', chocolates: 60 }]);
eq('handItemCount 1 / capacity 1', [core.hand.count(hb), core.hand.capacity(hb), core.hand.free(hb)], [1, 1, 0]);
const hn = fresh(); giveNodes(hn, ['t1-stack1', 't1-stack2']); hn.data.challenge = 2;
check('sanitizeHand keeps v5 items to capacity', core.normalizeData(hn.data).hand.length <= 4);

// --------------------------------------------------------------------- //
setGroup('box-flow');
const bf = fresh();
pryOpen(bf, 0);
ok('takeBox 1', core.takeBox(bf, 0));
bad('takeBox beyond base capacity', core.takeBox(bf, 0), 'handFull');
eq('hand box item shape', bf.data.hand[0], { kind: 'box', chocolates: 60 });
eq('takeBox boxTaken event', eventsOf(bf, 'boxTaken')[0].chocolates, 60);
const bf2 = fresh(); pryOpen(bf2, 0);
for (let i = 0; i < 8; i += 1) { bf2.data.hand = []; core.takeBox(bf2, 0); }
check('crate empties after 8 boxes', bf2.data.pile[0] === 0 && bf2.data.cratesOpened === 1);
eq('crateEmptied event', eventsOf(bf2, 'crateEmptied').length, 1);
eq('openCrates emptied removed', bf2.data.openCrates, []);
const bf3 = fresh(); giveNodes(bf3, ['t1-stack1']); bf3.data.challenge = 2; pryOpen(bf3, 0);
core.takeBox(bf3, 0); core.takeBox(bf3, 0);
check('stack I takes 2 boxes', bf3.data.hand.length === 2);
bad('third box beyond capacity 2', core.takeBox(bf3, 0), 'handFull');
const bf4 = fresh(); pryOpen(bf4, 0); const taken = core.takeBox(bf4, 0);
check('boxOnTable places the box', (function () { const placed = core.placeBox(bf4, 2); return placed.ok && bf4.data.table[2] && bf4.data.table[2].chocolates === 60; })());
void taken;
bad('placeBox needs a box in hand', core.placeBox(fresh(), 0), 'handEmpty');
const bf5 = fresh(); giveHand(bf5, [{ kind: 'box', chocolates: 60 }, { kind: 'chocolate', wrapped: false }]);
ok('placeBox picks the box item out of a mixed hand', core.placeBox(bf5, 0));
eq('chocolate stays in hand after placing box', bf5.data.hand, [{ kind: 'chocolate', wrapped: false }]);
const bf6 = fresh(); bf6.data.pile[0] = 0;
bad('takeBox from emptied crate', core.takeBox(bf6, 0), 'notOpen');
bad('pourBox on empty slot', core.pourBox(fresh(), 0), 'empty');

// --------------------------------------------------------------------- //
setGroup('pour-fixed-stacks');
const pf = heapSetup();
ok('pourBox creates a fixed stack', pf.setup);
eq('fixed stack slot/x/z/wrapped', [pf.setup && pf.setup.slot, stackRecord(pf.state, pf.stackId).slot, stackRecord(pf.state, pf.stackId).x, stackRecord(pf.state, pf.stackId).wrapped], [0, 0, -2.65, true]);
near('fixed stack z 0.45', stackRecord(pf.state, pf.stackId).z, 0.45, 1e-9);
check('fixed stack is 60 bits', hexOk(stackRecord(pf.state, pf.stackId).remaining) && stackCount(pf.state, pf.stackId) === 60);
check('fixed slot counts as occupied', core.freeSlot(pf.state) !== 0);
check('table slot cleared after pour', pf.state.data.table[0] === null);
check('pour does not increment cratesOpened', pf.state.data.cratesOpened === 0);
check('pour does not count hunt', pf.state.data.huntPieces === 0);
check('pour keeps totalChocolates at 24,000', core.totalChocolates(pf.state) === 24000);
eq('boxPoured event', [eventsOf(pf.state, 'boxPoured')[0].slot, eventsOf(pf.state, 'boxPoured')[0].count], [0, 60]);
bad('cannot place a box into a poured slot', (function () { const state = pf.state; giveHand(state, [{ kind: 'box', chocolates: 60 }]); return core.placeBox(state, 0); })(), 'occupied');
bad('cannot pour twice', core.pourBox(pf.state, 0), 'empty');
const pts = core.stacks.list(pf.state);
eq('stacks.list order/content', [pts.length, pts[0].slot, pts[0].count, pts[0].wrapped], [1, 0, 60, true]);
check('stackBits matches record', core.stacks.stackBits(pf.state, pf.stackId) === stackRecord(pf.state, pf.stackId).remaining);
const pfEmpty = fresh();
pfEmpty.data.stacks = [{ slot: 0, x: -2.65, z: 0.45, seed: 1, remaining: core.stacks.fullBits(1), wrapped: true }];
const beforeEmpty = core.totalChocolates(pfEmpty);
core.pickChocolate(pfEmpty, 0);
check('emptied fixed stack releases the slot', pfEmpty.data.stacks.length === 0 && core.freeSlot(pfEmpty) === 0);
eq('stackEmptied event', eventsOf(pfEmpty, 'stackEmptied').length, 1);
check('totalChocolates conserved after fixed stack emptied', core.totalChocolates(pfEmpty) === beforeEmpty);

// --------------------------------------------------------------------- //
setGroup('pick-chocolate');
const pk = heapSetup();
const pick1 = core.pickChocolate(pk.state, pk.stackId);
eq('pick result shape', [pick1.ok, pick1.count, pick1.wrapped, pick1.stackId], [true, 1, true, pk.stackId]);
eq('pick takes the TOP bit first', pick1.picked, [59]);
eq('top bit cleared', core.stacks.hasBit(core.stacks.stackBits(pk.state, pk.stackId), 59), false);
eq('hand chocolate item', pk.state.data.hand[0], { kind: 'chocolate', wrapped: true });
check('pick does not count hunt', pk.state.data.huntPieces === 0);
const pk2 = fresh(); giveNodes(pk2, ['t1-stack1', 't1-stack2']); pk2.data.challenge = 2;
forgeStack(pk2, { remaining: '800000000000021' });
const topPick = core.pickChocolate(pk2, 0);
eq('pick order is descending bits', topPick.picked, [59, 5, 0]);
const pk3 = heapSetup(); giveNodes(pk3.state, ['t1-stack1', 't1-stack2']); pk3.state.data.challenge = 2;
const pick4 = core.pickChocolate(pk3.state, pk3.stackId);
eq('pick up to capacity 4', [pick4.count, pick4.picked], [4, [59, 58, 57, 56]]);
bad('handFull when capacity reached', core.pickChocolate(pk3.state, pk3.stackId), 'handFull');
const pk4 = fresh(); giveNodes(pk4, ['t1-stack1']);
forgeStack(pk4, { remaining: core.stacks.fullBits(2), wrapped: true });
giveHand(pk4, [{ kind: 'chocolate', wrapped: false }]);
bad('pick rejects opposite chocolate state', core.pickChocolate(pk4, 0), 'state');
bad('pick rejects invalid stackId', core.pickChocolate(fresh(), 9), 'stack');
bad('pick rejects empty stack', (function () { const state = fresh(); forgeStack(state, { remaining: core.stacks.fullBits(1) }); core.pickChocolate(state, 0); return core.pickChocolate(state, 0); })(), 'stack');

// --------------------------------------------------------------------- //
setGroup('place-chocolates');
const pl0 = fresh(); giveNodes(pl0, ['t1-stack1']); pl0.data.challenge = 2;
giveHand(pl0, [{ kind: 'chocolate', wrapped: true }, { kind: 'chocolate', wrapped: true }]);
const placeFree = core.placeChocolates(pl0, { kind: 'table', x: 2.4, z: 0.45 });
ok('place wrapped chocolates as a free stack', placeFree);
eq('free stack record', [placeFree.merged, placeFree.count, placeFree.wrapped, placeFree.stackId], [false, 2, true, 0]);
check('free stack occupied area', (function () { const record = stackRecord(pl0, placeFree.stackId); return record.slot === -1 && Math.abs(record.x - 2.4) < 1e-9 && record.wrapped === true; })());
check('hand emptied by placement', pl0.data.hand.length === 0);
const beforePlace = core.totalChocolates(pl0);
check('totalChocolates conserved by placement', beforePlace === 24002 && core.totalChocolates(pl0) === 24002);
giveHand(pl0, [{ kind: 'chocolate', wrapped: true }]);
const merge1 = core.placeChocolates(pl0, { kind: 'table', x: 2.5, z: 0.45 });
check('same-state stack merges within 0.4 m', merge1.ok && merge1.merged === true && merge1.stackId === placeFree.stackId && merge1.remaining === 3, merge1);
giveHand(pl0, [{ kind: 'chocolate', wrapped: false }]);
bad('opposite-state stack within 0.4 m rejected', core.placeChocolates(pl0, { kind: 'table', x: 2.45, z: 0.45 }), 'stateOccupied');
const pl2 = fresh(); giveHand(pl2, [{ kind: 'chocolate', wrapped: true }]);
ok('place on free table spot near work area', core.placeChocolates(pl2, { kind: 'table', x: 2.4, z: 0.45 }));
giveHand(pl2, [{ kind: 'chocolate', wrapped: true }]);
bad('invalid position out of table rejected', core.placeChocolates(pl2, { kind: 'table', x: 10, z: 0.45 }), 'outOfTable');
bad('position on a fixed box station rejected', core.placeChocolates(pl2, { kind: 'table', x: -2.65, z: 0.95 }), 'fixedSlot');
bad('dock position rejected for chocolate stacks', core.placeChocolates(pl2, { kind: 'table', x: 4.6, z: 0.6 }), 'dockOverlap');
check('no-swallow: failures keep the hand', pl2.data.hand.length === 1);
const pl3 = fresh();
for (let i = 0; i < 8; i += 1) forgeStack(pl3, { x: 2.0 + i * 0.35, z: 0.45 });
giveHand(pl3, [{ kind: 'chocolate', wrapped: true }]);
bad('max 8 free stacks enforced', core.placeChocolates(pl3, { kind: 'table', x: 4.0, z: 1.1 }), 'stacksFull');
const pl4 = fresh(); forgeStack(pl4, { remaining: core.stacks.fullBits(60), x: 2.4, z: 0.45, wrapped: true });
giveHand(pl4, [{ kind: 'chocolate', wrapped: true }, { kind: 'chocolate', wrapped: true }]);
const targetId = pl4.data.stacks.findIndex(function (record) { return record.slot === -1 && Math.abs(record.x - 2.4) < 1e-9; });
const fullMerge = core.placeChocolates(pl4, { kind: 'stack', stackId: targetId, x: 2.4, z: 0.45 });
check('full same-state stack falls back to a new stack (no swallow)', fullMerge.ok && fullMerge.merged === false && pl4.data.hand.length === 0, fullMerge);
const pl5 = fresh(); giveNodes(pl5, ['t1-stack1']); pl5.data.challenge = 2;
giveHand(pl5, [{ kind: 'chocolate', wrapped: true }]);
const firstPlace = core.placeChocolates(pl5, { kind: 'table', x: 2.4, z: 0.45 });
check('place via {kind:"table"} target', firstPlace.ok === true && firstPlace.stackId >= 0, firstPlace);
giveHand(pl5, [{ kind: 'chocolate', wrapped: true }]);
const stackTarget = core.placeChocolates(pl5, { kind: 'stack', stackId: firstPlace.stackId, x: 2.4, z: 0.45 });
check('place via {kind:"stack"} target merges', stackTarget.ok === true && stackTarget.merged === true && stackTarget.stackId === firstPlace.stackId, stackTarget);
bad('place with empty chocolate hand', core.placeChocolates(fresh(), { kind: 'table', x: 2.4, z: 0.45 }), 'handEmpty');
bad('place invalid target', core.placeChocolates((function () { const state = fresh(); giveHand(state, [{ kind: 'chocolate', wrapped: false }]); return state; })(), { kind: 'nope' }), 'target');
giveHand(pl5, [{ kind: 'chocolate', wrapped: false }]);
ok('place bare into a stack', core.placeChocolates(pl5, { kind: 'table', x: 2.0, z: 1.1 }));
check('wrapped and bare stacks can coexist apart', pl5.data.stacks.length >= 2);

// --------------------------------------------------------------------- //
setGroup('tray');
const tr = fresh();
eq('tray locked by default', [core.tray.unlocked(tr), core.tray.count(tr), tr.data.tray], [false, 0, null]);
bad('pickTrayChocolate locked', core.pickTrayChocolate(tr), 'locked');
bad('setTrayPosition locked', core.setTrayPosition(tr, 2.6, 0.45), 'locked');
bad('recycleTray locked', core.recycleTray(tr), 'locked');
bad('eatChocolate tray locked', core.eatChocolate(tr, { kind: 'tray' }), 'locked');
setFoil(tr, 12);
ok('buy t1-tray for 12 FOIL', buy(tr, 't1-tray'));
eq('tray materialises at home', tr.data.tray, { x: 3.35, z: 0.45, chocolates: 0 });
check('tray unlocked derived', core.derived(tr).trayUnlocked === true && core.tray.count(tr) === 0);
eq('tray capacity', core.tray.capacity, TRAY_CAP);
ok('setTrayPosition valid table spot', core.setTrayPosition(tr, 2.6, 0.45));
eq('tray position stored', [tr.data.tray.x, tr.data.tray.z], [2.6, 0.45]);
ok('setTrayPosition more table', core.setTrayPosition(tr, 4.0, 1.1));
bad('tray position outside table rejected', core.setTrayPosition(tr, 6.0, 0.6), 'outOfTable');
ok('tray may park over an EMPTY box/pile slot region', core.setTrayPosition(tr, 0.5, 0.95));
check('tray parked over the empty slot region', Math.abs(tr.data.tray.x - 0.5) < 1e-9 && Math.abs(tr.data.tray.z - 0.95) < 1e-9);
giveHand(tr, [{ kind: 'box', chocolates: 60 }]);
bad('placeBox into a tray-overlapped slot is rejected', core.placeBox(tr, 3), 'trayOverlap');
tr.data.table[3] = { chocolates: 60, open: false };
bad('pourBox into a tray-overlapped slot is rejected', core.pourBox(tr, 3), 'trayOverlap');
tr.data.table[3] = null;
tr.data.hand = [];
ok('tray can move off the slot region', core.setTrayPosition(tr, 2.6, 0.45));
giveHand(tr, [{ kind: 'box', chocolates: 60 }]);
ok('placeBox works again once the tray moved away', core.placeBox(tr, 3));
tr.data.table[3] = null;
const trBox = fresh(); giveTray(trBox, 0); trBox.data.table[1] = { chocolates: 60, open: false };
bad('tray rejects overlap with an ACTUAL closed box', core.setTrayPosition(trBox, -1.6, 0.95), 'boxOverlap');
const trFixed = fresh(); giveTray(trFixed, 0);
trFixed.data.stacks = [{ slot: 0, x: -2.65, z: 0.45, seed: 1, remaining: core.stacks.fullBits(5), wrapped: true }];
bad('tray rejects overlap with a live fixed stack', core.setTrayPosition(trFixed, -2.65, 0.45), 'stackOverlap');
check('rejected move keeps last valid position', Math.abs(tr.data.tray.x - 2.6) < 1e-9);
const trStack = fresh(); giveTray(trStack, 0, 0.9, 0.6); forgeStack(trStack, { x: 2.4, z: 0.45 });
bad('tray cannot overlap a free stack', core.setTrayPosition(trStack, 2.4, 0.45), 'stackOverlap');
ok('tray can dock at the conveyor', core.setTrayPosition(trStack, 4.6, 0.6));
check('docked flag', core.tray.isDocked(trStack) === true && core.derived(trStack).trayDocked === true);
ok('tray can leave the dock', core.setTrayPosition(trStack, 3.35, 0.45));
check('undocked', core.tray.isDocked(trStack) === false);
const trCount = fresh(); giveTray(trCount, 0);
giveHand(trCount, [{ kind: 'chocolate', wrapped: false }, { kind: 'chocolate', wrapped: false }]);
setFoil(trCount, 13);
ok('place bare chocolates on the tray', core.placeChocolates(trCount, { kind: 'tray' }));
eq('tray count updated', trayCount(trCount), 2);
giveHand(trCount, [{ kind: 'chocolate', wrapped: true }]);
bad('tray rejects wrapped chocolates', core.placeChocolates(trCount, { kind: 'tray' }), 'wrapped');
eq('tray unchanged after wrapped rejection', trayCount(trCount), 2);
trCount.data.hand = [];
const pickedTray = core.pickTrayChocolate(trCount);
eq('pickTrayChocolate picks bare', [pickedTray.ok, pickedTray.count, pickedTray.wrapped, trayCount(trCount)], [true, 1, false, 1]);
const fullTray = fresh(); giveTray(fullTray, 24);
giveHand(fullTray, [{ kind: 'chocolate', wrapped: false }]);
bad('full tray rejects placement', core.placeChocolates(fullTray, { kind: 'tray' }), 'trayFull');
check('full tray no-swallow', fullTray.data.hand.length === 1 && trayCount(fullTray) === 24);
giveTray(tr, 5, 3.35, 0.45);
const notDocked = core.recycleTray(tr);
bad('recycleTray needs the dock', notDocked, 'notDocked');
core.setTrayPosition(tr, 4.6, 0.6);
const recycled = core.recycleTray(tr);
eq('recycleTray at dock', [recycled.ok, recycled.count, recycled.foil], [true, 5, 5]);
eq('recycle events/foil', [tr.data.foil, tr.data.chocolatesRecycled, trayCount(tr)], [5, 5, 0]);
const dockAuto = fresh(); giveTray(dockAuto, 0, 4.6, 0.6);
giveHand(dockAuto, [{ kind: 'chocolate', wrapped: false }, { kind: 'chocolate', wrapped: false }]);
const autoDeposit = core.placeChocolates(dockAuto, { kind: 'tray' });
check('docked tray auto-deposits on placement', autoDeposit.ok && dockAuto.data.foil === 2 && trayCount(dockAuto) === 0, autoDeposit);

// --------------------------------------------------------------------- //
setGroup('unwrap-held');
const uw = fresh(); giveTray(uw, 0);
giveHand(uw, [{ kind: 'chocolate', wrapped: true }, { kind: 'chocolate', wrapped: true }, { kind: 'chocolate', wrapped: true }]);
const unw = core.unwrapHeld(uw);
eq('unwrapHeld to tray', [unw.ok, unw.count, unw.target, unw.tray, trayCount(uw)], [true, 3, 'tray', 3, 3]);
check('husk hand empty after tray unwrap', uw.data.hand.length === 0);
eq('unwrap event', eventsOf(uw, 'unwrap')[0].target, 'tray');
const noTray = fresh(); giveHand(noTray, [{ kind: 'chocolate', wrapped: true }]);
const unwHand = core.unwrapHeld(noTray);
eq('no tray -> bare in hand', [unwHand.ok, unwHand.target, noTray.data.hand[0].wrapped], [true, 'hand', false]);
const fullTrayUw = fresh(); giveTray(fullTrayUw, 23);
giveHand(fullTrayUw, [{ kind: 'chocolate', wrapped: true }, { kind: 'chocolate', wrapped: true }]);
bad('unwrapHeld rejects when the tray cannot fit the stack', core.unwrapHeld(fullTrayUw), 'trayFull');
check('no state change on trayFull', trayCount(fullTrayUw) === 23 && fullTrayUw.data.hand.length === 2);
bad('unwrapHeld needs held wrapped chocolate', core.unwrapHeld(fresh()), 'handEmpty');
const bareHeld = fresh(); giveHand(bareHeld, [{ kind: 'chocolate', wrapped: false }]);
bad('unwrapHeld rejects already-bare', core.unwrapHeld(bareHeld), 'notWrapped');
const huntUw = fresh(); huntUw.data.challenge = 3; giveTray(huntUw, 0);
giveHand(huntUw, [{ kind: 'chocolate', wrapped: true }, { kind: 'chocolate', wrapped: true }]);
core.unwrapHeld(huntUw);
eq('unwrap counts 2 hunt pieces', huntUw.data.huntPieces, 2);
const dockUw = fresh(); giveTray(dockUw, 0, 4.6, 0.6);
giveHand(dockUw, [{ kind: 'chocolate', wrapped: true }]);
const dockUnwrap = core.unwrapHeld(dockUw);
check('docked tray unwrap auto-deposits', dockUnwrap.ok && dockUw.data.foil === 1 && dockUw.data.chocolatesRecycled === 1, dockUnwrap);
eq('docked unwrap target conveyor', dockUnwrap.target, 'conveyor');
const refill = fresh(); giveTray(refill, 0);
giveHand(refill, [{ kind: 'box', chocolates: 60 }, { kind: 'chocolate', wrapped: true }]);
const mixedUnwrap = core.unwrapHeld(refill);
check('unwrapHeld ignores boxes in the hand', mixedUnwrap.ok && refill.data.hand.length === 1 && refill.data.hand[0].kind === 'box' && trayCount(refill) === 1, mixedUnwrap);

// --------------------------------------------------------------------- //
setGroup('deposit-eat');
const dp = fresh(); giveHand(dp, [{ kind: 'chocolate', wrapped: false }, { kind: 'chocolate', wrapped: false }]);
const dep = core.depositHeldChocolates(dp);
eq('deposit bare chocolates', [dep.ok, dep.count, dep.foil], [true, 2, 2]);
eq('deposit clears hand and recycles', [dp.data.hand.length, dp.data.chocolatesRecycled], [0, 2]);
const dpW = fresh(); giveHand(dpW, [{ kind: 'chocolate', wrapped: true }]);
bad('deposit rejects wrapped chocolates', core.depositHeldChocolates(dpW), 'wrapped');
check('wrapped deposit no state change', dpW.data.hand.length === 1 && dpW.data.foil === 0);
const dpMix = fresh(); giveHand(dpMix, [{ kind: 'box', chocolates: 60 }, { kind: 'chocolate', wrapped: false }]);
const mixDeposit = core.depositHeldChocolates(dpMix);
check('deposit leaves boxes in hand', mixDeposit.ok && dpMix.data.hand.length === 1 && dpMix.data.hand[0].kind === 'box', mixDeposit);
bad('deposit needs chocolate in hand', core.depositHeldChocolates(fresh()), 'handEmpty');
const c1 = fresh(); giveHand(c1, []);
for (let i = 0; i < 15; i += 1) { c1.data.hand.push({ kind: 'chocolate', wrapped: false }); }
core.depositHeldChocolates(c1);
check('15 recycled completes challenge 1', c1.data.challenge >= 2, c1.data.challenge);
eq('challengeComplete event C1', eventsOf(c1, 'challengeComplete').filter(function (event) { return event.challenge === 1; }).length, 1);
const et = fresh(); giveTray(et, 2);
const eat = core.eatChocolate(et, { kind: 'tray' });
check('eat from tray starts Sugar Rush', eat.ok && et.data.sugarRushMsLeft === 120000 && trayCount(et) === 1, eat);
bad('second eat during Sugar Rush', core.eatChocolate(et, { kind: 'tray' }), 'sugarActive');
const eatStack = fresh(); forgeStack(eatStack, { remaining: core.stacks.fullBits(2), wrapped: false });
const eatS = core.eatChocolate(eatStack, { kind: 'stack', stackId: 0 });
eq('eat from bare stack takes the top bit', [eatS.ok, eatS.source, stackCount(eatStack, 0)], [true, 'stack', 1]);
const eatWrapped = fresh(); forgeStack(eatWrapped, { remaining: core.stacks.fullBits(1), wrapped: true });
bad('cannot eat a wrapped stack', core.eatChocolate(eatWrapped, { kind: 'stack', stackId: 0 }), 'wrapped');
bad('cannot source eat from a bad stack', core.eatChocolate(fresh(), { kind: 'stack', stackId: 3 }), 'stack');
const sugarTick = fresh(); sugarTick.data.started = true; sugarTick.data.sugarRushMsLeft = 1000;
tickMs(sugarTick, 1200);
eq('sugar rush expires', sugarTick.data.sugarRushMsLeft, 0);
check('sugarEnd event emitted', eventsOf(sugarTick, 'sugarEnd').length === 1);
check('actionDuration keeps only Sugar Rush mult', core.actionDuration(sugarTick, 100) === 100 && (function () { const state = fresh(); state.data.sugarRushMsLeft = 1000; return Math.abs(core.actionDuration(state, 100) - 100 / 1.6) < 1e-9; })());

// --------------------------------------------------------------------- //
setGroup('challenges-nodes');
const c1a = fresh();
c1a.data.started = true; c1a.data.chocolatesRecycled = 14;
eq('14 recycled does not complete challenge 1', core.evaluateChallenges(c1a), []);
c1a.data.chocolatesRecycled = 15;
eq('15 recycled completes challenge 1', core.evaluateChallenges(c1a), [1]);
eq('challenge 1 unlocks challenge 2', c1a.data.challenge, 2);
eq('fresh t1 crowbar/tray buyable but locked at challenge 1 for stacks', [core.nodeStatus(fresh(), 't1-crowbar').reason, core.nodeStatus(fresh(), 't1-tray').reason, core.nodeStatus(fresh(), 't1-stack1').reason, core.nodeStatus(fresh(), 't2-conveyor').reason], ['foil', 'foil', 'locked', 'locked']);
const c2 = fresh(); c2.data.challenge = 2; setFoil(c2, 156);
const order = ['t1-crowbar', 't1-tray', 't1-stack1', 't2-conveyor', 't2-winder', 't2-chute'];
let allOk = true;
for (const id of order) { const result = buy(c2, id); if (!result.ok) allOk = false; }
check('C2 minimum path buys all 6 nodes for 156 FOIL', allOk && c2.data.foil === 0);
eq('C2 completes challenge 2', [c2.data.challenge, eventsOf(c2, 'challengeComplete').length], [3, 1]);
bad('conveyor requires crowbar+tray+stack1', (function () { const state = fresh(); state.data.challenge = 2; setFoil(state, 100); return buy(state, 't2-conveyor'); })(), 'requires');
eq('nodeStatus missing requirements', (function () { const state = fresh(); state.data.challenge = 2; setFoil(state, 999); return core.nodeStatus(state, 't2-conveyor').missingRequirements; })(), ['t1-crowbar', 't1-tray', 't1-stack1']);
bad('stack2 requires stack1', (function () { const state = fresh(); state.data.challenge = 2; setFoil(state, 100); return buy(state, 't1-stack2'); })(), 'requires');
eq('unknown node status', [core.nodeStatus(fresh(), 'nope').known, core.nodeStatus(fresh(), 'nope').reason], [false, 'unknown']);
eq('owned node status', (function () { const state = fresh(); setFoil(state, 12); buy(state, 't1-crowbar'); return core.nodeStatus(state, 't1-crowbar').reason; })(), 'owned');
const trayBuy = fresh(); setFoil(trayBuy, 12);
ok('t1-tray buyable before challenge 1', buy(trayBuy, 't1-tray'));
check('buying the tray materialises it', trayBuy.data.tray !== null && core.tray.unlocked(trayBuy));

// --------------------------------------------------------------------- //
setGroup('automation');
const auto = fresh(); auto.data.started = true; auto.data.challenge = 2;
auto.data.nodes = ['t2-conveyor', 't2-winder'];
const pileBefore = pileSum(auto.data);
tickMs(auto, 10000);
near('passive auto rate 5/s over 10 s', auto.data.foil, 50, 1e-6);
near('auto adds chocolatesRecycled 1:1', auto.data.chocolatesRecycled, 50, 1e-6);
check('automation never increments cratesOpened', auto.data.cratesOpened === 0);
check('automation never consumes pile stock', pileSum(auto.data) === pileBefore);
check('automation does not touch table/stacks', auto.data.table.every(function (box) { return box === null; }) && auto.data.stacks.length === 0);
const sugarAuto = fresh(); sugarAuto.data.started = true;
sugarAuto.data.nodes = ['t2-conveyor', 't2-winder', 't2-chute']; sugarAuto.data.sugarRushMsLeft = 5000;
tickMs(sugarAuto, 1000);
near('Sugar Rush multiplies auto rate 1.25x', sugarAuto.data.foil, 12.5, 1e-6);
const inspect = fresh(); inspect.data.started = true; inspect.data.challenge = 3;
inspect.data.nodes = ['t2-conveyor', 't2-winder', 't2-chute'];
tickMs(inspect, 1000);
near('inspection production capped at 6 pieces/s', inspect.data.foil, 6, 1e-6);
eq('inspection cap 6 counts hunt units', inspect.data.huntPieces, 6);
check('capped auto production does not touch the pile', pileSum(inspect.data) === 50 * 8);
const inspectMagnet = fresh(); inspectMagnet.data.started = true; inspectMagnet.data.challenge = 3;
inspectMagnet.data.nodes = ['t2-conveyor', 't2-winder', 't2-chute', 't2-pulley', 't3-magnet'];
tickMs(inspectMagnet, 3000);
near('magnet inspection production 10.5 pieces/s', inspectMagnet.data.foil, 31, 0.5);
check('magnet capped hunt units', inspectMagnet.data.huntPieces === 31);
const countChoc = fresh(); countChoc.data.started = true;
tickMs(countChoc, 3000);
check('no nodes -> no passive production', countChoc.data.foil === 0 && countChoc.data.chocolatesRecycled === 0);

// --------------------------------------------------------------------- //
setGroup('hunt');
const hh0 = fresh(); hh0.data.challenge = 3;
near('p(0) == pBase', core.goldenChance(hh0, 0), 0.000233);
near('p(120) doubles', core.goldenChance(hh0, 120), 0.000466);
const hx = fresh(); hx.data.nodes = ['t3-xray'];
near('X-Ray doubles base chance', core.goldenChance(hx, 0), 0.000466);
const hr = fresh(); hr.data.nodes = ['t3-ratchet'];
near('Ratchet Oil grows 1.5x faster', core.goldenChance(hr, 120), 0.000233 * (1 + 1.5));
near('chance cap 0.35', core.goldenChance(hr, 1e9), 0.35);
eq('guard 660', core.goldenGuard(hh0), 660);
const hg = fresh(); hg.data.nodes = ['t3-goldentongs'];
eq('guard 510 with Golden Tongs', core.goldenGuard(hg), 510);
const hunt0 = fresh(); hunt0.data.challenge = 3;
check('huntTick counts pieces from 0', core.huntTick(hunt0, 5) === false && hunt0.data.huntPieces === 5);
const huntGuard = fresh(); huntGuard.data.challenge = 3; huntGuard.data.huntPieces = 655;
check('guard forces spawn at 660 pieces', core.huntTick(huntGuard, 10) === true && huntGuard.data.huntGolden === 1);
check('spawnGolden event emitted', eventsOf(huntGuard, 'goldenSpawn').length === 1);
const claim = fresh(); claim.data.challenge = 3; claim.data.huntGolden = 1; claim.data.elapsedMs = 1234;
const claimed = core.claimGolden(claim);
check('claimGolden ends the run', claimed.ok && claim.ended === true && claimed.elapsedMs === 1234);
eq('claimGolden event', eventsOf(claim, 'goldenClaimed').length, 1);
bad('claimGolden needs a spawned golden', core.claimGolden(fresh()), 'locked');
const restored = fresh({ data: Object.assign(fresh().data, { challenge: 3, huntGolden: 1, started: true }) });
tickMs(restored, 100);
check('restored golden is re-announced once', eventsOf(restored, 'goldenSpawn').filter(function (event) { return event.restored; }).length === 1);

// --------------------------------------------------------------------- //
setGroup('migration-v4');
const v4 = {
  version: 4, started: true, foil: 20, chocolatesRecycled: 9, cratesOpened: 1,
  nodes: ['t1-crowbar', 't1-tongs', 't1-peeler', 't1-gloves', 't1-stack'],
  challenge: 2, huntPieces: 7, huntGolden: 0, elapsedMs: 12000, sugarRushMsLeft: 0,
  pile: (function () { const pile = new Array(50).fill(8); pile[0] = 6; return pile; })(),
  openCrates: [0],
  hand: [{ chocolates: 60 }],
  table: [null, null, null, null, null],
  tablePiles: [null, { seed: 12345, remaining: '00000003fffffff' }, null, null, null],
  tearPad: { wrapped: 3, slots: [0, 1, 2] },
  tray: { chocolates: 18 },
};
const v4Total = legacyTotal(v4);
const migrated = core.normalizeData(v4);
eq('v4 -> v5 version', migrated.version, 5);
eq('v4 node remap', migrated.nodes, ['t1-crowbar', 't1-stack1', 't1-tray']);
eq('v4 hand boxes -> v5 items', migrated.hand, [{ kind: 'box', chocolates: 60 }]);
check('v4 tablePiles -> fixed stack slot 1', (function () {
  const fixed = migrated.stacks.filter(function (stack) { return stack.slot === 1; });
  return fixed.length === 1 && fixed[0].count === undefined && fixed[0].wrapped === true && core.stacks.popcount(fixed[0].remaining) === 30;
})(), migrated.stacks);
check('v4 tearPad -> wrapped free stack at (-2.60,0.95)', (function () {
  const pad = migrated.stacks.filter(function (stack) { return stack.slot === -1; });
  return pad.length === 1 && Math.abs(pad[0].x + 2.6) < 1e-9 && Math.abs(pad[0].z - 0.95) < 1e-9 && pad[0].wrapped === true && core.stacks.popcount(pad[0].remaining) === 3;
})(), migrated.stacks);
eq('v4 tray count -> home tray object', migrated.tray, { x: 3.35, z: 0.45, chocolates: 18 });
eq('v4 pry starts empty', migrated.pry, {});
check('v4 migration conserves totalChocolates', core.totalChocolates(migrated) === v4Total, { actual: core.totalChocolates(migrated), expected: v4Total });
const migratedState = core.createState({ data: v4, rng: function () { return 0.5; } });
check('v4 loads through createState', !!migratedState && migratedState.data.version === 5);

// --------------------------------------------------------------------- //
setGroup('migration-v3');
const v3 = {
  version: 3, started: true, foil: 4, chocolatesRecycled: 0, cratesOpened: 0,
  nodes: ['t1-tongs', 't1-stack'], challenge: 2, huntPieces: 0, huntGolden: 0,
  elapsedMs: 500, sugarRushMsLeft: 0,
  pile: new Array(50).fill(8), openCrates: [0],
  hand: [{ chocolates: 60 }],
  table: [null, null, { chocolates: 45, open: true }, null, null],
  openTableBox: 2,
  tearPad: { wrapped: 4 },
  tray: { chocolates: 5 },
};
const v3Total = legacyTotal(v3);
const m3 = core.normalizeData(v3);
check('v3 openTableBox -> fixed stack 45 bits', (function () {
  const fixed = m3.stacks.filter(function (stack) { return stack.slot === 2; });
  return fixed.length === 1 && core.stacks.popcount(fixed[0].remaining) === 45 && m3.table[2] === null;
})(), m3.stacks);
check('v3 tearPad.wrapped -> 4-bit free stack', (function () {
  const pad = m3.stacks.filter(function (stack) { return stack.slot === -1; });
  return pad.length === 1 && core.stacks.popcount(pad[0].remaining) === 4 && Math.abs(pad[0].x + 2.6) < 1e-9;
})(), m3.stacks);
eq('v3 nodes remapped to stack1 + tray', m3.nodes, ['t1-stack1', 't1-tray']);
check('v3 tray count preserved', m3.tray && m3.tray.chocolates === 5);
check('v3 migration conserves totalChocolates', core.totalChocolates(m3) === v3Total);

// --------------------------------------------------------------------- //
setGroup('migration-v2-v1');
const v2 = {
  version: 2, started: true, foil: 1, chocolatesRecycled: 0, cratesOpened: 0,
  nodes: ['t1-crowbar'], challenge: 1, huntPieces: 0, huntGolden: 0,
  elapsedMs: 0, sugarRushMsLeft: 0,
  pile: new Array(50).fill(8), openCrate: 0,
  hand: [{ chocolates: 60 }],
  table: [null, null, null, null, null],
  tearPad: null,
  tray: { chocolates: 2 },
};
const v2Total = legacyTotal(v2);
const m2 = core.normalizeData(v2);
eq('v2 has no tear pad stack', m2.stacks.filter(function (stack) { return stack.slot === -1 && Math.abs(stack.x + 2.6) < 1e-9; }).length, 0);
eq('v2 openCrate migrated', m2.openCrates, [0]);
check('v2 tray count preserved', m2.tray && m2.tray.chocolates === 2);
check('v2 migration conserves totalChocolates', core.totalChocolates(m2) === v2Total);
check('v2 hand box -> v5 item', m2.hand.length === 1 && m2.hand[0].kind === 'box');
const v1 = { version: 1, started: true, huntCrates: 3, foil: 9, nodes: [], challenge: 2, huntGolden: 0 };
const m1 = core.normalizeData(v1);
eq('v1 -> v5 version', m1.version, 5);
eq('v1 converts huntCrates -> 9 hunt pieces', m1.huntPieces, 9);
check('v1 gets fresh manual state', pileSum(m1) === 50 * 8 && m1.hand.length === 0 && m1.stacks.length === 0);
check('v1 legacy gets tray node + home tray', m1.nodes.indexOf('t1-tray') >= 0 && m1.tray && m1.tray.x === 3.35);
check('legacy save with no challenge-3 hunt has no pending golden', m1.huntGolden === 0);

// --------------------------------------------------------------------- //
setGroup('normalize-v5');
const v5forged = {
  version: 5, started: true, foil: 7, chocolatesRecycled: 1, cratesOpened: 0,
  nodes: ['t1-crowbar', 't1-tray', 't1-stack1'], challenge: 2,
  huntPieces: 0, huntGolden: 0, elapsedMs: 0, sugarRushMsLeft: 0,
  pile: new Array(50).fill(8), openCrates: [],
  hand: [{ kind: 'chocolate', wrapped: true }, { kind: 'box', chocolates: 60 }],
  table: [null, null, null, null, null],
  stacks: [
    { slot: 0, x: 99, z: 99, seed: 1, remaining: core.stacks.fullBits(4), wrapped: true },
    { slot: -1, x: 9.5, z: 9.5, seed: 2, remaining: core.stacks.fullBits(2), wrapped: false },
  ],
  tray: { x: 99, z: -9, chocolates: 3 },
  pry: { '0': 2, '99': 3, abc: 1 },
};
const nv5 = core.normalizeData(v5forged);
check('fixed stack position forced to station', Math.abs(nv5.stacks.filter(function (s) { return s.slot === 0; })[0].x + 2.65) < 1e-9);
check('free stack position clamped into table rect', (function () {
  const free = nv5.stacks.filter(function (s) { return s.slot === -1; })[0];
  return free.x <= 5.1 && free.x >= -3.3 && free.z <= 1.4 && free.z >= -0.2;
})());
check('tray position clamped to table', nv5.tray.x <= 5.1 && nv5.tray.x >= -3.3 && nv5.tray.z <= 1.4 && nv5.tray.z >= -0.2 && nv5.tray.chocolates === 3);
eq('pry sanitised to valid crates only', nv5.pry, { '0': 2 });
const v5noTray = Object.assign({}, v5forged, { tray: null, nodes: ['t1-crowbar'] });
const nv5noTray = core.normalizeData(v5noTray);
eq('v5 without t1-tray forces tray null', [nv5noTray.tray, nv5noTray.nodes.indexOf('t1-tray')], [null, -1]);
const conflict = core.normalizeData(Object.assign({}, v5forged, {
  stacks: [{ slot: 1, remaining: core.stacks.fullBits(3), seed: 5, wrapped: true }],
  table: [null, { chocolates: 60, open: false }, null, null, null],
}));
check('fixed stack conflicting with a box is demoted to free', conflict.stacks.length === 1 && conflict.stacks[0].slot === -1 && core.stacks.popcount(conflict.stacks[0].remaining) === 3);

// --------------------------------------------------------------------- //
setGroup('demo-v5');
const demo = demoState();
eq('demo nodes 14', demo.data.nodes.length, 14);
eq('demo challenge 3 / huntPieces 420', [demo.data.challenge, demo.data.huntPieces], [3, 420]);
eq('demo stacks 3', demo.data.stacks.length, 3);
eq('demo tray 18', core.tray.count(demo), 18);
check('demo totalChocolates computes from its fields', core.totalChocolates(demo) === core.totalChocolates(core.clone(demo.data)), core.totalChocolates(demo));
check('demo fixture does not claim a full stock (hand-built snapshot)', core.totalChocolates(demo) < 24000, core.totalChocolates(demo));
const beforeDemo = JSON.stringify(TUNING.demo.state);
const demoWritable = demoState();
demoWritable.data.foil = 999; core.pryCrate(demoWritable, 0);
check('demo fixture in tuning is never mutated', JSON.stringify(TUNING.demo.state) === beforeDemo);
const demoGolden = demoState();
tickMs(demoGolden, 6500);
check('demo forces the golden wrapper after 6 s', eventsOf(demoGolden, 'goldenSpawn').length >= 1 || demoGolden.data.huntGolden === 1);
const demoReload = core.createState({ mode: 'demo', data: TUNING.demo.state, rng: function () { return 0.5; } });
check('demo fixture normalises cleanly', demoReload.data.version === 5 && demoReload.data.nodes.length === 14 && core.tray.count(demoReload) === 18);

// --------------------------------------------------------------------- //
setGroup('save-v5');
core.save.clear();
check('save.version 5', core.save.version === 5, core.save.version);
eq('save accepted versions 1-5', core.save.acceptedVersions, [1, 2, 3, 4, 5]);
eq('empty save has() false', [core.save.has(), core.save.load()], [false, null]);
const saveState = fresh(); saveState.data.started = true; saveState.data.foil = 42;
giveNodes(saveState, ['t1-tray']); core.ensureTray(saveState);
saveState.data.tray.chocolates = 3;
check('save.write accepts a started v5 state', core.save.write(saveState.data) === true);
const loaded = core.save.load();
check('save round-trip keeps foil/tray', loaded && loaded.foil === 42 && loaded.tray && loaded.tray.chocolates === 3, loaded && { foil: loaded.foil, tray: loaded.tray });
check('save round-trip keeps SAVE_VERSION', loaded.version === 5);
const notStarted = fresh();
check('save.write refuses an unstarted shift', core.save.write(notStarted.data) === false);
core.save.clear();
check('save.clear works', core.save.has() === false);
globalThis.localStorage.setItem(core.save.key, JSON.stringify({ version: 99, started: true }));
eq('unknown save version rejected', core.save.load(), null);
globalThis.localStorage.removeItem(core.save.key);

// --------------------------------------------------------------------- //
setGroup('softlock');
const noStock = fresh(); noStock.data.started = true; noStock.data.challenge = 3;
noStock.data.pile = new Array(50).fill(0);
core.tick(noStock, 100);
check('empty stock forces the golden wrapper', noStock.data.huntGolden === 1, noStock.data.huntPieces);
const guardTick = fresh(); guardTick.data.started = true; guardTick.data.challenge = 3;
guardTick.data.nodes = ['t2-conveyor', 't2-winder', 't2-chute'];
guardTick.data.huntPieces = 655;
tickMs(guardTick, 2000);
check('guard resolves the hunt', guardTick.data.huntGolden === 1);
const noPry = fresh(); noPry.data.pile.fill(0);
eq('canPry false with an empty pile', core.derived(noPry).canPry, false);
const trayLocked = fresh();
bad('no FOIL path through a locked tray', core.recycleTray(trayLocked), 'locked');
check('bare-hand deposit is the pre-tray FOIL path', (function () {
  const state = fresh(); giveHand(state, [{ kind: 'chocolate', wrapped: false }]);
  return core.depositHeldChocolates(state).ok && state.data.foil === 1;
})());

// --------------------------------------------------------------------- //
setGroup('conservation');
(function conservation() {
  const state = fresh();
  state.data.started = true;
  state.data.nodes = ['t1-stack1'];
  state.data.challenge = 2;
  giveTray(state, 0);
  const rng = makeRng(20261031);
  let recycled = 0;
  let eaten = 0;
  let violations = 0;
  const coverage = { pry: 0, take: 0, place: 0, pour: 0, pick: 0, placeTable: 0, placeTray: 0, unwrap: 0, trayPick: 0, eat: 0, deposit: 0, recycle: 0, trayMove: 0 };
  function invariant(tag) {
    const data = state.data;
    if (data.version !== 5) { violations += 1; console.log('INV version ' + tag); return; }
    if (data.pile.length !== 50) violations += 1;
    for (const boxes of data.pile) if (!(boxes >= 0 && boxes <= 8)) { violations += 1; break; }
    if (data.hand.length > core.hand.capacity(state)) violations += 1;
    for (const box of data.table) if (box && box.open !== false) { violations += 1; break; }
    const seenFixed = {};
    for (const stack of data.stacks) {
      if (!hexOk(stack.remaining)) { violations += 1; break; }
      if (core.stacks.popcount(stack.remaining) <= 0 || core.stacks.popcount(stack.remaining) > 60) { violations += 1; break; }
      if (stack.slot >= 0) {
        if (seenFixed[stack.slot]) { violations += 1; break; }
        seenFixed[stack.slot] = true;
      }
    }
    if (data.tray && (data.tray.chocolates < 0 || data.tray.chocolates > TRAY_CAP)) violations += 1;
    if (data.tray && data.nodes.indexOf('t1-tray') < 0) violations += 1;
    if (!data.tray && data.nodes.indexOf('t1-tray') >= 0) violations += 1;
    const expected = 24000 - recycled - eaten;
    if (core.totalChocolates(state) !== expected) {
      violations += 1;
      if (violations <= 5) console.log('INV total ' + tag + ' expected ' + expected + ' actual ' + core.totalChocolates(state));
    }
  }
  for (let i = 0; i < 1000; i += 1) {
    invariant('pre ' + i);
    const kind = randInt(rng, 14);
    if (kind === 0) {
      const crate = randInt(rng, 10);
      const result = core.pryCrate(state, crate);
      if (result.ok) coverage.pry += 1;
    } else if (kind === 1 || kind === 2) {
      const open = core.openCrates(state);
      if (open.length) {
        const crate = open[randInt(rng, open.length)];
        const result = core.takeBox(state, crate);
        if (result.ok) coverage.take += 1;
      }
    } else if (kind === 3) {
      const slot = randInt(rng, 5);
      const result = core.placeBox(state, slot);
      if (result.ok) coverage.place += 1;
    } else if (kind === 4) {
      const slots = [];
      for (let slot = 0; slot < 5; slot += 1) if (state.data.table[slot]) slots.push(slot);
      if (slots.length) {
        const result = core.pourBox(state, slots[randInt(rng, slots.length)]);
        if (result.ok) coverage.pour += 1;
      }
    } else if (kind === 5 || kind === 6) {
      const stacks = core.stacks.list(state);
      if (stacks.length) {
        const stack = stacks[randInt(rng, stacks.length)];
        const result = core.pickChocolate(state, stack.stackId);
        if (result.ok) coverage.pick += 1;
      }
    } else if (kind === 7) {
      const result = core.placeChocolates(state, { kind: 'table', x: 1.9 + rng() * 1.2, z: 0.2 + rng() * 0.9 });
      if (result.ok) coverage.placeTable += 1;
    } else if (kind === 8) {
      const result = core.placeChocolates(state, { kind: 'tray' });
      if (result.ok) {
        coverage.placeTray += 1;
        if (result.docked) recycled += result.count;
      }
    } else if (kind === 9) {
      const result = core.unwrapHeld(state);
      if (result.ok) {
        coverage.unwrap += 1;
        if (result.target === 'conveyor') recycled += result.count;
      }
    } else if (kind === 10) {
      const result = core.pickTrayChocolate(state);
      if (result.ok) coverage.trayPick += 1;
    } else if (kind === 11) {
      const bareStack = core.stacks.list(state).filter(function (stack) { return stack.wrapped === false; })[0];
      const result = bareStack
        ? core.eatChocolate(state, { kind: 'stack', stackId: bareStack.stackId })
        : core.eatChocolate(state, { kind: 'tray' });
      if (result.ok) { eaten += 1; coverage.eat += 1; }
    } else if (kind === 12) {
      const result = core.depositHeldChocolates(state);
      if (result.ok) { recycled += result.count; coverage.deposit += 1; }
    } else {
      if (rng() < 0.5) {
        const result = core.setTrayPosition(state, 2.0 + rng() * 1.8, 0.2 + rng() * 0.8);
        if (result.ok) coverage.trayMove += 1;
      } else {
        const tray = core.tray.count(state);
        if (tray > 0) {
          const move = core.setTrayPosition(state, 4.6, 0.6);
          if (move.ok) {
            const result = core.recycleTray(state);
            if (result.ok) { recycled += result.count; coverage.recycle += 1; }
          }
        }
      }
    }
    invariant('post ' + i);
  }
  check('1000 random v5 operations leave the stock conserved', violations === 0, violations);
  eq('fuzz final stock = 24,000 - recycled - eaten', core.totalChocolates(state), 24000 - recycled - eaten);
  check('fuzz reached pry/take/pour/pick', coverage.pry >= 2 && coverage.take >= 2 && coverage.pour >= 2 && coverage.pick >= 5, coverage);
  check('fuzz reached table placement', coverage.placeTable >= 2, coverage);
  check('fuzz reached tray placement', coverage.placeTray + coverage.trayPick + coverage.recycle + coverage.deposit >= 1, coverage);
  check('fuzz reached unwrap', coverage.unwrap >= 1, coverage);
  check('fuzz reached eat', coverage.eat >= 1, coverage);
  check('fuzz reached a recycle or deposit', coverage.recycle + coverage.deposit >= 1, coverage);
  console.log('FUZZCOVER ' + JSON.stringify(coverage));
})();

// --------------------------------------------------------------------- //
setGroup('select-contract');
check('GW.core.select present with classify/pick', !!select && typeof select.classify === 'function' && typeof select.pick === 'function');
eq('select constants', [select.TARGET, select.BLOCKER, select.IGNORE, select.BLOCKED, select.NONE], ['target', 'blocker', 'ignore', 'blocked', 'none']);
eq('shell lookahead window exposed', select.SHELL_LOOKAHEAD, 12);
eq('classify unknown type -> ignore', select.classify({ type: 'nope' }, {}).kind, 'ignore');
eq('classify null -> ignore', select.classify(null, {}).kind, 'ignore');
eq('pick empty -> none', select.pick([]).verdict, 'none');

closeGroup();
console.log('RESULT pass=' + pass + ' fail=' + fail);
"""


# --------------------------------------------------------------------------- #
# Runner
# --------------------------------------------------------------------------- #
def find_node(explicit: str | None) -> str | None:
    if explicit:
        return explicit
    found = shutil.which("node") or shutil.which("node.exe")
    if found:
        return found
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
    print(f"[core_test] {title}: {passed} pass / {failed} fail")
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
    parser = argparse.ArgumentParser(description="Run the v0.7.3 core rules test suite (Python + Node).")
    parser.add_argument("--node", default=None, help="path to the Node executable (default: found on PATH)")
    parser.add_argument("--verbose", action="store_true", help="print every passing check")
    args = parser.parse_args(argv)

    if not TUNING_PATH.exists():
        print(f"[core_test] ERROR: missing {TUNING_PATH}", file=sys.stderr)
        return 1
    tuning = json.loads(TUNING_PATH.read_text(encoding="utf-8"))

    checks = build_tuning_checks(tuning) + build_core_scan_checks()
    py_pass, py_fail = print_checks("tuning/source contract", checks, args.verbose)

    node = find_node(args.node)
    if not node:
        print("[core_test] ERROR: Node.js not found; install Node or pass --node PATH", file=sys.stderr)
        return 1
    print(f"[core_test] node: {node_version(node)} ({node})")

    RUNNER_PATH.parent.mkdir(parents=True, exist_ok=True)
    RUNNER_PATH.write_text(JS_RUNNER, encoding="utf-8", newline="\n")
    env = os.environ.copy()
    env["GW_ROOT"] = str(ROOT)
    try:
        proc = subprocess.run(
            [node, str(RUNNER_PATH)],
            capture_output=True,
            text=True,
            timeout=240,
            env=env,
            cwd=str(ROOT),
        )
    except subprocess.TimeoutExpired:
        print("[core_test] ERROR: node harness timed out", file=sys.stderr)
        return 1

    stdout = proc.stdout or ""
    stderr = proc.stderr or ""
    js_pass = 0
    js_fail = 0
    groups: list[str] = []
    failure_lines: list[str] = []
    coverage_lines: list[str] = []
    result_line = None
    for line in stdout.splitlines():
        if line.startswith("GROUP "):
            groups.append(line[len("GROUP "):])
        elif line.startswith("FAIL "):
            failure_lines.append(line[len("FAIL "):])
        elif line.startswith("FUZZCOVER "):
            coverage_lines.append(line[len("FUZZCOVER "):])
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
    for line in failure_lines:
        print(f"  FAIL {line}")
    if coverage_lines:
        print(f"[core_test] fuzz coverage: {coverage_lines[-1]}")
    if stderr.strip():
        print("[core_test] node stderr:", file=sys.stderr)
        print(stderr.strip(), file=sys.stderr)
    if result_line is None:
        print("[core_test] ERROR: node harness produced no RESULT line", file=sys.stderr)
        if stdout.strip():
            print(stdout.strip()[-2000:], file=sys.stderr)
        return 1

    total_pass = py_pass + js_pass
    total_fail = py_fail + js_fail
    print(f"[core_test] node behaviour: {js_pass} pass / {js_fail} fail across {len(groups)} groups")
    print(f"[core_test] TOTAL: {total_pass} pass / {total_fail} fail")
    if total_fail == 0:
        print("[core_test] PASS - v0.7.3 core rules match the frozen interface contract")
        return 0
    print("[core_test] FAIL - see failing checks above", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
