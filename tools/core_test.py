#!/usr/bin/env python3
"""Core rules test runner for THE GOLDEN WRAPPER (v0.7.2).

Standard library only on the Python side. It loads `src/tuning.json`, checks the
frozen v0.7.2 tuning contract, then writes a small Node harness to
`.tmp/core_test/run.js`, executes it with the local Node (>= 18; the project
uses Node 24) against the real `src/core/*.js` sources and parses the assertion
report.

Coverage (v0.7.2):
  * save v4 canonical fields (18), SAVE_VERSION=4, STATE_FIELDS, save versions
    1/2/3/4 accepted, unknown rejected, write-only-v4
  * crate pile cells (t asc, r asc, c asc), tuning-derived cellCenter, exposure
    (18 exposed initially), multi-open crates, takeBox/cratesOpened/crateEmptied
  * pourBox: closed table box -> 60-bit table heap ({seed, remaining}), same-frame
    settlement, boxPoured event, no cratesOpened, conservation preserved
  * table heaps: pickPile (n=1 base/Tongs, n=6 Peeler: hit bit first then ascending
    set bits), only set bits touched, returnPile idempotent, pileEmptied exactly
    once, bit order (bit i = heap slot i, LSB of the 15 hex chars)
  * tear pad 12 slots {wrapped, slots}: placePickedOnPad first-free, unwrapFromPad
    (padSlot), padFull/trayFull reasons leave state untouched
  * Tongs/Peeler drag-to-tray unwrap (unwrapPickedToTray): 1 huntTick per piece,
    tray capacity clamp, no double count
  * 1 bare chocolate = 1 FOIL; challenge 1 (15 recycled) / challenge 2
  * hunt in chocolate units: p(n), guard 660/510, guard force, automatic
    inspection cap 6 / 10.5 pieces per second
  * v1/v2/v3 -> v4 migration (docs/12 section 2.3), pending golden re-announce
  * DEMO v4 fixture (2 table heaps 42/30, 5 pad slots, tray 18, 6 s golden) is
    read-only and never writes the active save
  * conservation fuzz: ~1000 random manual operations, totalChocolates must stay
    at 24,000 minus recycled/eaten pieces, heap/pad/tray/table invariants intact
  * GW.core.select classify/pick presence + occlusion contract cases
  * no soft-lock (guard / empty world force spawn)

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

    add("tuning.version == 4", get("version") == 4, get("version"))
    add("tuning.save.version == 4", get("save.version") == 4, get("save.version"))
    add("tuning.save.intervalMs == 3000", get("save.intervalMs") == 3000, get("save.intervalMs"))
    add("challenge1Bars == 15", get("challenge1Bars") == 15, get("challenge1Bars"))
    add("challenge1UnlockChallenge == 2", get("challenge1UnlockChallenge") == 2)
    add("challenge2UnlockChallenge == 3", get("challenge2UnlockChallenge") == 3)
    add(
        "challenge2Nodes exact",
        get("challenge2Nodes") == ["t2-conveyor", "t2-winder", "t2-chute"],
        get("challenge2Nodes"),
    )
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

    # ---------------------------------------------------------------- nodes #
    nodes = get("nodes", [])
    add("exactly 14 tech nodes", len(nodes) == 14, len(nodes))
    by_id = {node.get("id"): node for node in nodes if isinstance(node, dict)}
    add("14 unique node ids", len(by_id) == 14, len(by_id))
    expected_nodes = {
        "t1-crowbar": ("tools", 12, [], 2),
        "t1-tongs": ("tools", 26, ["t1-crowbar"], 2),
        "t1-peeler": ("tools", 45, ["t1-tongs"], 2),
        "t1-gloves": ("tools", 60, ["t1-crowbar"], 2),
        "t1-stack": ("tools", 18, ["t1-crowbar"], 2),
        "t2-conveyor": ("machines", 14, ["t1-crowbar"], 1),
        "t2-winder": ("machines", 24, ["t1-peeler"], 1),
        "t2-chute": ("machines", 35, ["t2-winder"], 1),
        "t2-pulley": ("machines", 51, ["t2-chute"], 1),
        "t2-secondline": ("machines", 77, ["t2-pulley"], 1),
        "t3-magnet": ("detectors", 60, [], 3),
        "t3-ratchet": ("detectors", 100, ["t3-magnet"], 3),
        "t3-xray": ("detectors", 150, ["t3-ratchet"], 3),
        "t3-goldentongs": ("detectors", 240, ["t3-xray"], 3),
    }
    for node_id, (column, cost, requires, unlock) in expected_nodes.items():
        node = by_id.get(node_id) or {}
        add(
            f"node {node_id} contract",
            node.get("column") == column
            and node.get("cost") == cost
            and node.get("requires") == requires
            and node.get("unlockChallenge") == unlock,
            node,
        )
    path_cost = sum(
        by_id[nid]["cost"] for nid in ("t1-crowbar", "t1-tongs", "t1-peeler", "t2-conveyor", "t2-winder", "t2-chute")
    )
    add("challenge 2 minimum cost == 156", path_cost == 156, path_cost)
    add("t1-stack is 14th node (tools row 5)", [n["id"] for n in nodes].index("t1-stack") == 4)

    # --------------------------------------------------------------- layout #
    add("layout.room 15x10x5", get("layout.room") == {"width": 15.0, "depth": 10.0, "height": 5.0}, get("layout.room"))
    table = get("layout.table", {})
    add(
        "layout.table length 8.4 / width 1.6 / topY 0.95 / legHeight 0.9",
        table.get("length") == 8.4
        and table.get("width") == 1.6
        and table.get("topY") == 0.95
        and table.get("legHeight") == 0.9,
        table,
    )
    add("layout.table center (0.9,0.6)", table.get("center") == {"x": 0.9, "z": 0.6}, table.get("center"))
    slots = table.get("boxSlots") or []
    add("layout.table 5 boxSlots", len(slots) == 5, len(slots))
    add(
        "layout.table boxSlots x",
        [round(float(slot.get("x", 0)), 2) for slot in slots] == [0.35, 1.40, 2.45, 3.50, 4.55],
        slots,
    )
    add(
        "layout.table boxSlots z == 0.95",
        all(abs(float(slot.get("z", 0)) - 0.95) < 1e-9 for slot in slots),
        slots,
    )
    add("layout.table pileOffset z == -0.50", table.get("pileOffset") == {"z": -0.50}, table.get("pileOffset"))
    add("layout.table tray (-1.75,0.45)", table.get("tray") == {"x": -1.75, "z": 0.45}, table.get("tray"))
    add("layout.table tearPad (-2.60,0.95)", table.get("tearPad") == {"x": -2.60, "z": 0.95}, table.get("tearPad"))
    add("layout.table press (-0.55,0.60)", table.get("press") == {"x": -0.55, "z": 0.60}, table.get("press"))
    add(
        "layout.player eyeY 1.6 / speed 3.0 / radius 0.3 / boundsInset 0.35",
        get("layout.player") == {"eyeY": 1.6, "speed": 3.0, "radius": 0.3, "boundsInset": 0.35},
        get("layout.player"),
    )
    add("layout.interact.range == 2.6", get("layout.interact.range") == 2.6, get("layout.interact.range"))
    add(
        "layout.interact raycastEveryNFrames 2 / dragInset 0.06",
        get("layout.interact.raycastEveryNFrames") == 2 and get("layout.interact.dragInset") == 0.06,
        get("layout.interact"),
    )
    add("layout.hand base 1 / stack 3", get("layout.hand") == {"baseCapacity": 1, "stackCapacity": 3}, get("layout.hand"))
    add("layout.tray capacity 24", get("layout.tray") == {"capacity": 24}, get("layout.tray"))
    add("layout.pad capacity 12", get("layout.pad") == {"capacity": 12}, get("layout.pad"))
    add(
        "layout.pile origin (-5.505,-3.0) = front row centre",
        get("layout.pile.origin") == {"x": -5.505, "z": -3.0},
        get("layout.pile.origin"),
    )
    add("layout.pile gap 0.01", abs(float(get("layout.pile.gap", 0)) - 0.01) < 1e-12, get("layout.pile.gap"))
    spawn = get("layout.spawn", {})
    add(
        "layout.spawn (0.9,-1.9) yaw PI pitch -0.06",
        spawn.get("x") == 0.9
        and spawn.get("z") == -1.9
        and abs(float(spawn.get("yaw", 0)) - math.pi) < 1e-12
        and abs(float(spawn.get("pitch", 0)) + 0.06) < 1e-12,
        spawn,
    )
    add(
        "layout.window single main window 4.4x2.8 at (-4.2,3.0)",
        get("layout.window") == {"x": -4.2, "y": 3.0, "width": 4.4, "height": 2.8},
        get("layout.window"),
    )
    add("layout.door x 4.8", get("layout.door") == {"x": 4.8}, get("layout.door"))
    anchors = get("layout.anchors", {})
    add(
        "layout.anchors.techBoard",
        anchors.get("techBoard")
        == {
            "x": 1.6,
            "y": 2.6,
            "z": 4.995,
            "rotationY": math.pi,
            "width": 2.4,
            "height": 1.6,
        },
        anchors.get("techBoard"),
    )
    add(
        "layout.anchors.noticeBoard",
        anchors.get("noticeBoard")
        == {"x": 6.4, "y": 1.9, "z": -4.995, "rotationY": 0, "width": 1.3, "height": 0.9},
        anchors.get("noticeBoard"),
    )
    look = get("layout.look", {})
    add("layout.look fov 70 / pitchLimitDeg 80", look.get("fov") == 70 and look.get("pitchLimitDeg") == 80, look)
    add("layout.look rawSensitivity == 0.0055", look.get("rawSensitivity") == 0.0055)
    add("layout.look lockGraceMs == 400", look.get("lockGraceMs") == 400, look.get("lockGraceMs"))
    add(
        "layout.look lock settle keys present",
        all(
            key in look
            for key in (
                "lockSettleQuietMs",
                "lockSettleCapMs",
                "startupLookBudgetMs",
                "startupLookBudgetRad",
                "noiseIdleMs",
                "noisePx",
            )
        ),
    )
    add("layout.look spikePx == 400", look.get("spikePx") == 400)

    # ------------------------------------------------------- object sizes #
    add("crate dims 1.19x0.74x0.49", get("crate") == {"w": 1.19, "h": 0.74, "d": 0.49}, get("crate"))
    add(
        "chocolateBox dims 0.572x0.35x0.222",
        get("chocolateBox") == {"w": 0.572, "h": 0.35, "d": 0.222},
        get("chocolateBox"),
    )
    add(
        "chocolate dims 0.18x0.032x0.095",
        get("chocolate") == {"w": 0.18, "h": 0.032, "d": 0.095},
        get("chocolate"),
    )
    add(
        "wrappedChocolate dims 0.182x0.034x0.097",
        get("wrappedChocolate") == {"w": 0.182, "h": 0.034, "d": 0.097},
        get("wrappedChocolate"),
    )
    add(
        "pile 50 crates x 8 boxes x 60 chocolates (24,000)",
        get("pile.crates") == 50 and get("pile.boxesPerCrate") == 8 and get("pile.chocolatesPerBox") == 60,
    )
    add("pile.grid [3,2,10]", get("pile.grid") == [3, 2, 10], get("pile.grid"))
    heap_layers = get("pile.heapLayers") or []
    add("pile.heapLayers [12,11,10,9,8,6,4]", heap_layers == [12, 11, 10, 9, 8, 6, 4], heap_layers)
    add("pile.heapLayers sum 60", sum(heap_layers) == 60, sum(heap_layers))
    tiers = get("pile.tiers") or []
    tier_counts = []
    for tier in tiers:
        rows = tier.get("rows") or [0, 0]
        cols = tier.get("cols") or [0, 0]
        tier_counts.append((rows[1] - rows[0] + 1) * (cols[1] - cols[0] + 1))
    add("pile tier counts 24/15/8/3 (total 50)", tier_counts == [24, 15, 8, 3] and sum(tier_counts) == 50, tier_counts)

    # ------------------------------------------------------------- timings #
    timings = get("timings", {})
    expected_timings = {
        "pryPanelMs": 1200,
        "pourMs": 1400,
        "takeBoxMs": 600,
        "placeBoxMs": 600,
        "dropArcMs": 180,
        "unwrapMs": 640,
        "tongsMergeMs": 620,
        "peelerMergeMs": 760,
        "pressMs": 1050,
        "eatMs": 500,
        "buyMs": 375,
        "glovesMult": 0.6,
    }
    add(
        "timings exactly the 12 frozen keys (no actionLockMs)",
        set(timings.keys()) == set(expected_timings),
        sorted(timings.keys()),
    )
    add(
        "timings values exact",
        all(float(timings.get(key, -1)) == float(value) for key, value in expected_timings.items()),
        timings,
    )
    add("timings has no actionLockMs", "actionLockMs" not in timings)
    add("timings has no actionLock key", not any("actionLock" in str(key) for key in timings))
    add(
        "timings positive durations",
        all(float(value) > 0 for key, value in timings.items() if key != "glovesMult"),
    )
    add("timings.glovesMult == 0.6", timings.get("glovesMult") == 0.6)
    add("tuning has no actionLock anywhere", "actionLock" not in json.dumps(tuning))

    # ----------------------------------------------------------------- sim #
    sim = get("sim", {})
    add(
        "sim dragChocolateMs 650 / dropSettleMs 140 / pourSettleMs 1400",
        sim.get("dragChocolateMs") == 650
        and sim.get("dropSettleMs") == 140
        and sim.get("pourSettleMs") == 1400,
        {key: sim.get(key) for key in ("dragChocolateMs", "dropSettleMs", "pourSettleMs")},
    )
    add("sim.dragMs 900 (tray-to-press drag)", sim.get("dragMs") == 900, sim.get("dragMs"))
    profiles = sim.get("profiles") or {}
    add(
        "sim profiles slow/normal/fast intervals",
        profiles.get("slow", {}).get("actionIntervalMs") == 2000
        and profiles.get("normal", {}).get("actionIntervalMs") == 1200
        and profiles.get("fast", {}).get("actionIntervalMs") == 700,
        profiles,
    )
    add(
        "sim runsPerProfile 1000 / seeds [1,2,3]",
        sim.get("runsPerProfile") == 1000 and sim.get("seeds") == [1, 2, 3],
        {key: sim.get(key) for key in ("runsPerProfile", "seeds")},
    )

    # ---------------------------------------------------------------- demo #
    demo = get("demo", {})
    demo_state = demo.get("state", {})
    add("demo.goldenAfterMs == 6000", demo.get("goldenAfterMs") == 6000)
    add("demo.state version 4", demo_state.get("version") == 4, demo_state.get("version"))
    add("demo.state challenge 3", demo_state.get("challenge") == 3)
    add("demo.state all 14 nodes", len(demo_state.get("nodes") or []) == 14, len(demo_state.get("nodes") or []))
    add(
        "demo.state has no legacy openCrate/openTableBox",
        "openCrate" not in demo_state and "openTableBox" not in demo_state,
    )
    add("demo.state openCrates [4,5]", demo_state.get("openCrates") == [4, 5], demo_state.get("openCrates"))
    demo_pile = demo_state.get("pile") or []
    add(
        "demo.state pile 50 valid boxes",
        len(demo_pile) == 50 and all(isinstance(v, int) and 0 <= v <= 8 for v in demo_pile),
        len(demo_pile),
    )
    add(
        "demo.state open crates have boxes",
        len(demo_pile) > 5 and demo_pile[4] > 0 and demo_pile[5] > 0,
    )
    demo_piles = demo_state.get("tablePiles") or []
    demo_counts = []
    for raw in demo_piles:
        if isinstance(raw, dict) and isinstance(raw.get("remaining"), str):
            try:
                demo_counts.append(bin(int(raw["remaining"], 16)).count("1"))
            except ValueError:
                demo_counts.append(-1)
        else:
            demo_counts.append(0)
    add(
        "demo.state 2 table heaps 42/30",
        len(demo_piles) == 5 and sorted(demo_counts) == [0, 0, 0, 30, 42],
        demo_counts,
    )
    add(
        "demo.state table has no open box",
        isinstance(demo_state.get("table"), list)
        and len(demo_state["table"]) == 5
        and all(box is None or box.get("open") is not True for box in demo_state["table"]),
        demo_state.get("table"),
    )
    add(
        "demo.state tearPad 5 slots",
        demo_state.get("tearPad") == {"wrapped": 5, "slots": [0, 1, 2, 3, 4]},
        demo_state.get("tearPad"),
    )
    add("demo.state tray 18 bare", (demo_state.get("tray") or {}).get("chocolates") == 18)
    add(
        "demo.state huntPieces 420 / huntGolden 0",
        demo_state.get("huntPieces") == 420 and demo_state.get("huntGolden") == 0,
    )
    add(
        "demo.state economy fields 80/96/3",
        demo_state.get("foil") == 80
        and demo_state.get("chocolatesRecycled") == 96
        and demo_state.get("cratesOpened") == 3,
        [demo_state.get("foil"), demo_state.get("chocolatesRecycled"), demo_state.get("cratesOpened")],
    )
    return checks


def strip_source_comments(text: str) -> str:
    without_blocks = re.sub(r"/\*.*?\*/", "", text, flags=re.DOTALL)
    return re.sub(r"//[^\n]*", "", without_blocks)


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
        checks.append(
            (
                f"core/{name} has no actionLock timing",
                "actionLock" not in text and "actionLock" not in scan,
                "",
            )
        )
    select_path = CORE_DIR / "select.js"
    if select_path.exists():
        select_text = select_path.read_text(encoding="utf-8")
        select_scan = strip_source_comments(select_text)
        checks.append(("core/select.js exposes classify", "classify" in select_scan, ""))
        checks.append(("core/select.js exposes pick", "pick" in select_scan, ""))
        checks.append(("core/select.js has no THREE", "THREE" not in select_scan, ""))
    return checks


def build_integration_checks() -> list[tuple[str, bool, str]]:
    """Contract checks that span the Lead-owned boot layer (read-only scan)."""
    checks: list[tuple[str, bool, str]] = []
    boot = ROOT / "src" / "boot.js"
    if boot.exists():
        text = boot.read_text(encoding="utf-8")
        # The DEMO slot is read-only because boot.saveNow() refuses to write in
        # demo mode; core_test simulates the same rule against the real save slot.
        checks.append(
            (
                "boot.js DEMO read-only save guard",
                'state.mode === "demo"' in text,
                "" if 'state.mode === "demo"' in text else "saveNow guard missing",
            )
        )
        # boot.js checkpoints the save on the two v0.7.2 core events.
        checks.append(("boot.js saves on boxPoured", '"boxPoured"' in text, ""))
        checks.append(("boot.js saves on pileEmptied", '"pileEmptied"' in text, ""))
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
globalThis.GW = { TUNING: TUNING, COPY: COPY };
for (const name of ['state.js', 'economy.js', 'challenges.js', 'hunt.js', 'save.js', 'select.js']) {
  vm.runInThisContext(fs.readFileSync(path.join(CORE, name), 'utf8'), { filename: 'src/core/' + name });
}
const core = GW.core;
const pile = core.pile;
const select = core.select;
const PAD_CAP = TUNING.layout.pad.capacity;
const TRAY_CAP = TUNING.layout.tray.capacity;
const HEAP_BITS = 60;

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
function keys(name, object, expected) {
  check(name, !!object && expected.every(function (key) { return key in object; }), object);
}
function fresh(options) {
  return core.createState(Object.assign({ mode: 'new', rng: function () { return 0.999999; } }, options || {}));
}
function demoState() {
  return core.createState({ mode: 'demo', rng: function () { return 0.999999; } });
}
function tickMs(state, ms) {
  let left = ms;
  while (left > 0) {
    const step = Math.min(100, left);
    core.tick(state, step);
    left -= step;
  }
}
function pileSum(data) {
  return data.pile.reduce(function (sum, value) { return sum + value; }, 0);
}
function eventsOf(state, type) {
  return (state.events || []).filter(function (event) { return event && event.type === type; });
}
function heapBits(state, slot) { return pile.pileBits(state, slot); }
function heapCount(state, slot) { return pile.pileCount(state, slot); }
function hexOk(bits) { return typeof bits === 'string' && /^[0-9a-f]{15}$/.test(bits); }
function firstSetBit(bits) {
  for (let i = 0; i < HEAP_BITS; i += 1) if (pile.hasBit(bits, i)) return i;
  return -1;
}
function setBitList(bits) {
  const list = [];
  for (let i = 0; i < HEAP_BITS; i += 1) if (pile.hasBit(bits, i)) list.push(i);
  return list;
}
// Give the state a closed table box and return its slot (does not pour).
function takeBoxToTable(state, crateIndex) {
  const crate = crateIndex === undefined ? 0 : crateIndex;
  pile.openCrate(state, crate);
  const take = pile.takeBox(state, crate);
  if (!take.ok) return take;
  const slot = pile.freeSlot(state);
  if (slot === null) return { ok: false, reason: 'tableFull' };
  const placed = pile.placeBox(state, slot);
  if (!placed.ok) return placed;
  return { ok: true, slot: placed.slot };
}
function tableBoxSlot(state) {
  for (let slot = 0; slot < 5; slot += 1) if (state.data.table[slot]) return slot;
  return -1;
}
// Closed table box -> poured 60-bit heap.
function heapSetup(options) {
  const state = fresh(options);
  const box = takeBoxToTable(state, 0);
  if (!box.ok) return { state: state, slot: -1, setup: box };
  const pour = pile.pourBox(state, box.slot);
  return { state: state, slot: box.slot, setup: pour };
}
function pickFirst(state, slot, n) {
  return pile.pickPile(state, slot, firstSetBit(pile.pileBits(state, slot)), n === undefined ? 1 : n);
}
// Fills `count` pad slots by dragging one chocolate at a time from the heap.
function fillPadFromHeap(state, slot, count) {
  let placed = 0;
  for (let i = 0; i < count; i += 1) {
    const pick = pickFirst(state, slot, 1);
    if (!pick.ok) break;
    const drop = pile.placePickedOnPad(state, pick.picked);
    if (!drop.ok) { pile.returnPile(state, slot, pick.picked); break; }
    placed += 1;
  }
  return placed;
}
function makeRng(seed) {
  let state = seed >>> 0;
  return function () {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
function randInt(rng, n) { return Math.floor(rng() * n); }
function heapSlots(state) {
  const slots = [];
  for (let slot = 0; slot < 5; slot += 1) if (heapCount(state, slot) > 0) slots.push(slot);
  return slots;
}

// --------------------------------------------------------------------- //
setGroup('state-v4');
check('SAVE_VERSION is 4', core.SAVE_VERSION === 4, core.SAVE_VERSION);
check('tuning save.version matches SAVE_VERSION', TUNING.save.version === core.SAVE_VERSION);
eq('STATE_FIELDS exact v4 list', core.STATE_FIELDS, [
  'version', 'started', 'foil', 'chocolatesRecycled', 'cratesOpened', 'nodes', 'challenge',
  'huntPieces', 'huntGolden', 'elapsedMs', 'sugarRushMsLeft', 'pile', 'openCrates', 'hand',
  'table', 'tablePiles', 'tearPad', 'tray',
]);
check('STATE_FIELDS has 18 entries', core.STATE_FIELDS.length === 18, core.STATE_FIELDS.length);
const s0 = fresh();
eq('fresh data has all v4 fields', Object.keys(s0.data).sort(), core.STATE_FIELDS.slice().sort());
check('fresh version 4', s0.data.version === 4);
check('single openCrate field removed', !('openCrate' in s0.data));
check('legacy openTableBox field removed', !('openTableBox' in s0.data));
check('fresh pile 50x8', s0.data.pile.length === 50 && s0.data.pile.every(function (v) { return v === 8; }));
eq('fresh openCrates/hand/table', [s0.data.openCrates, s0.data.hand.length, s0.data.table.length, s0.data.table.every(function (v) { return v === null; })], [[], 0, 5, true]);
eq('fresh tablePiles 5 empty slots', s0.data.tablePiles.length === 5 && s0.data.tablePiles.every(function (v) { return v === null; }), true);
eq('fresh tearPad/tray', [s0.data.tearPad, s0.data.tray], [{ wrapped: 0, slots: [] }, { chocolates: 0 }]);
eq('fresh counters', [s0.data.foil, s0.data.chocolatesRecycled, s0.data.cratesOpened, s0.data.challenge, s0.data.huntPieces, s0.data.huntGolden], [0, 0, 0, 1, 0, 0]);
check('normalizeData round-trips its own output', !!core.normalizeData(s0.data));
for (const badPayload of [null, undefined, [], {}, { version: 0 }, { version: 5 }, { version: 99, started: true }]) {
  check('normalizeData rejects ' + JSON.stringify(badPayload), core.normalizeData(badPayload) === null);
}
for (const legacyPayload of [{ version: 1 }, { version: 2 }, { version: 3 }, { version: 4 }]) {
  const migrated = core.normalizeData(Object.assign({ started: true }, legacyPayload));
  check('normalizeData accepts v' + legacyPayload.version, !!migrated && migrated.version === 4);
}
check('core.save.version 4', core.save.version === 4, core.save.version);
eq('core.save accepts v1/v2/v3/v4', core.save.acceptedVersions, [1, 2, 3, 4]);
check('freshData is a fresh deep copy each call', core.freshData() !== core.freshData() && core.freshData().pile !== core.freshData().pile && core.freshData().tablePiles !== core.freshData().tablePiles);
check('tuning layout.pad capacity 12', TUNING.layout.pad.capacity === PAD_CAP && PAD_CAP === 12, PAD_CAP);
check('tuning layout.pile origin is the front row centre (-5.505,-3.0)', TUNING.layout.pile.origin.x === -5.505 && TUNING.layout.pile.origin.z === -3.0, TUNING.layout.pile);
for (const fnName of ['pourBox', 'pickPile', 'returnPile', 'placePickedOnPad', 'unwrapPickedToTray', 'unwrapFromPad', 'pileBits', 'pileCount', 'totalChocolates']) {
  check('GW.core.pile.' + fnName + ' exposed', typeof pile[fnName] === 'function');
}
for (const fnName of ['openBox', 'takeChocolates', 'takeAndUnwrap', 'pickupBox']) {
  check('removed v0.7.1 pile.' + fnName, typeof pile[fnName] === 'undefined');
}
check('heapBits 60 / heapLayers from tuning', pile.heapBits === 60 && JSON.stringify(pile.heapLayers) === JSON.stringify(TUNING.pile.heapLayers), [pile.heapBits, pile.heapLayers]);
eq('full heap bitmask is 60 ones', pile.fullBits(60), 'fffffffffffffff');
eq('empty heap bitmask is 15 zeros', pile.emptyBits(), '000000000000000');
check('bit 0 and bit 59 exist in the full mask', pile.hasBit('fffffffffffffff', 0) === true && pile.hasBit('fffffffffffffff', 59) === true);
check('bit order: fullBits(1) = bit 0 only', pile.popcount(pile.fullBits(1)) === 1 && pile.hasBit(pile.fullBits(1), 0) && !pile.hasBit(pile.fullBits(1), 1));
check('bit order: fullBits(42) has bits 0..41', pile.popcount(pile.fullBits(42)) === 42 && pile.hasBit(pile.fullBits(42), 41) && !pile.hasBit(pile.fullBits(42), 42));
const sv0 = fresh();
const info0 = core.derived(sv0);
eq('derived fresh capacities/totals', [info0.handCapacity, info0.padCapacity, info0.trayCapacity, info0.pileRemainingBoxes, info0.pileRemainingCrates, info0.pileRemainingChocolates], [1, 12, 24, 400, 50, 24000]);
eq('derived fresh rates', [info0.checkRate, info0.checkAutoCap, info0.autoRate, info0.autoRateEffective, info0.isInspecting], [6, 6, 0, 0, false]);
eq('derived fresh heaps', [info0.piles, info0.pileCount, info0.totalPiles, info0.padSlots, info0.padCount, info0.tableCount], [[0, 0, 0, 0, 0], 0, 0, [], 0, 0]);
eq('derived fresh pad/tray/open', [info0.trayCount, info0.openCrates, info0.openCrateCount], [0, [], 0]);
eq('derived fresh merge flags', [info0.tongsMerge, info0.peelerMerge, info0.takeSize], [false, false, 1]);
check('derived no legacy openTableBox field', !('openTableBox' in info0));
near('actionDuration base without tools', core.actionDuration(sv0, 640), 640);
check('totalChocolates fresh === 24000 (v4 fields)', pile.totalChocolates(sv0) === 24000, pile.totalChocolates(sv0));
check('GW.core.select present with classify/pick', !!select && typeof select.classify === 'function' && typeof select.pick === 'function');
check('fresh totalChocolates equals sum of v4 storage fields', (function () {
  const data = sv0.data;
  const parts = pileSum(data) * TUNING.pile.chocolatesPerBox
    + data.hand.reduce(function (sum, box) { return sum + box.chocolates; }, 0)
    + data.table.reduce(function (sum, box) { return sum + (box ? box.chocolates : 0); }, 0)
    + data.tablePiles.reduce(function (sum, p) { return sum + (p ? pile.popcount(p.remaining) : 0); }, 0)
    + data.tearPad.slots.length
    + data.tray.chocolates;
  return parts === 24000 && pile.totalChocolates(data) === 24000;
})());
check('no actionLockMs timing key in tuning', !('actionLockMs' in TUNING.timings));

// --------------------------------------------------------------------- //
setGroup('pile-cells-exposure');
const cells = pile.cells();
check('cells() returns 50', cells.length === 50, cells.length);
check('cells() canonical order starts t0 r0 c0', cells[0].i === 0 && cells[0].t === 0 && cells[0].r === 0 && cells[0].c === 0);
check('cell 23 is t0 r3 c5', cells[23].t === 0 && cells[23].r === 3 && cells[23].c === 5);
check('cell 24 is t1 r1 c0', cells[24].t === 1 && cells[24].r === 1 && cells[24].c === 0);
check('cell 49 is t3 r3 c2', cells[49].t === 3 && cells[49].r === 3 && cells[49].c === 2);
check('cells indices are dense 0..49', cells.every(function (cell, index) { return cell.i === index; }));
check('cells() returns copies', pile.cells()[0] !== cells[0] && pile.cells()[0].i === cells[0].i);
const layout = pile.pileLayout();
eq('pileLayout rows/cols/height 4/6/4', [layout.rows, layout.cols, layout.height], [4, 6, 4]);
near('pileLayout front row x = tuning origin', layout.frontX, -5.505);
near('pileLayout back row x = origin - 3 pitches', layout.backX, -7.005);
eq('pileLayout pitchXSign is -1 (rows recede west)', layout.pitchXSign, -1);
near('pileLayout pitch x = crate.d + gap', layout.pitch.x, TUNING.crate.d + TUNING.layout.pile.gap);
near('pileLayout pitch z = crate.w + gap', layout.pitch.z, TUNING.crate.w + TUNING.layout.pile.gap);
near('pileLayout pitch y = crate.h + gap', layout.pitch.y, TUNING.crate.h + TUNING.layout.pile.gap);
const center0 = pile.cellCenter(0);
near('cellCenter(0).x = front row centre (-5.505)', center0.x, -5.505);
near('cellCenter(0).y = crate.h/2', center0.y, 0.37);
near('cellCenter(0).z uses tuning pile origin', center0.z, -3.0);
near('cellCenter(t0 r1 c0).x recedes west by pitch 0.50', pile.cellCenter({ t: 0, r: 1, c: 0 }).x, -6.005);
near('cellCenter(t0 r0 c1).z pitch 1.20', pile.cellCenter({ t: 0, r: 0, c: 1 }).z, -1.8);
near('cellCenter(t3 r3 c5) back row full extent', pile.cellCenter({ t: 3, r: 3, c: 5 }).x, -7.005);
near('cellCenter(t3) y pitch 0.75', pile.cellCenter(cells[49]).y, 2.62);
near('cellCenter(cell49) back row x = -7.005', pile.cellCenter(cells[49]).x, -7.005);
check('r=0 is the east/front row (larger x than r=3)', pile.cellCenter({ t: 0, r: 0, c: 0 }).x > pile.cellCenter({ t: 0, r: 3, c: 0 }).x);
near('pile front face = origin + crate.d/2', pile.cellCenter({ t: 0, r: 0, c: 0 }).x + TUNING.crate.d / 2, -5.26);
near('pile back face = r3 centre - crate.d/2', pile.cellCenter({ t: 0, r: 3, c: 0 }).x - TUNING.crate.d / 2, -7.25);
near('cellCenter(t0 r0 c5).z', pile.cellCenter({ t: 0, r: 0, c: 5 }).z, 3.0);
check('cellCenter has no hard-coded v0.7.1 -4.6/-2.1', center0.x !== -4.6 && center0.z !== -2.1);
const exposedFresh = pile.exposedIndices(s0);
check('18 crates exposed initially', exposedFresh.length === 18, exposedFresh);
eq('exposed initial canonical indices', exposedFresh, [0, 1, 2, 3, 4, 5, 24, 25, 26, 27, 28, 39, 40, 41, 42, 47, 48, 49]);
check('exposed front row is the room-facing east row (r=0)', exposedFresh.filter(function (i) { return cells[i].r === 0; }).length === 6 && exposedFresh.every(function (i) { return pile.cellCenter(i).x >= -7.005; }));
check('front bottom row exposed', pile.isExposed(s0, 0) && pile.isExposed(s0, 5));
check('interior crate not exposed', pile.isExposed(s0, 6) === false && pile.isExposed(s0, 7) === false);
s0.data.pile[0] = 0;
check('still hidden with crate above', pile.isExposed(s0, 6) === false);
s0.data.pile[24] = 0;
check('exposed once front and above are gone', pile.isExposed(s0, 6) === true);
s0.data.pile[24] = 8;
check('hidden again when crate above returns', pile.isExposed(s0, 6) === false);

// --------------------------------------------------------------------- //
setGroup('multi-open-crates');
const m0 = fresh();
eq('openCrates() empty initially', pile.openCrates(m0), []);
const o0 = pile.openCrate(m0, 0);
ok('openCrate(0)', o0);
eq('openCrates returns append result', o0.openCrates, [0]);
ok('openCrate(1) appends', pile.openCrate(m0, 1));
eq('two crates open at once, in open order', m0.data.openCrates, [0, 1]);
check('isCrateOpen true for both', pile.isCrateOpen(m0, 0) && pile.isCrateOpen(m0, 1));
check('isCrateOpen false for closed', pile.isCrateOpen(m0, 2) === false && pile.isCrateOpen(m0, -1) === false);
const dedupe = pile.openCrate(m0, 0);
ok('re-opening the same crate is ok', dedupe);
check('re-opening dedupes', dedupe.alreadyOpen === true && m0.data.openCrates.length === 2, dedupe);
bad('openCrate hidden -> notExposed', pile.openCrate(m0, 6), 'notExposed');
bad('openCrate invalid -> index', pile.openCrate(m0, 50), 'index');
check('crateOpened events for each open', eventsOf(m0, 'crateOpened').length === 2);
bad('takeBox from a crate not open -> notOpen', pile.takeBox(m0, 2), 'notOpen');
const take0 = pile.takeBox(m0, 0);
ok('takeBox from an open crate', take0);
eq('takeBox state', [m0.data.hand.length, m0.data.pile[0], take0.remaining, take0.openCrates], [1, 7, 7, [0, 1]]);
bad('takeBox while hand full -> handFull', pile.takeBox(m0, 1), 'handFull');
pile.placeBox(m0, 0);
ok('takeBox from the second open crate without closing the first', pile.takeBox(m0, 1));
eq('both crates still open', m0.data.openCrates, [0, 1]);
const m1 = fresh();
m1.data.pile[0] = 1;
m1.data.pile[1] = 2;
pile.openCrate(m1, 0);
pile.openCrate(m1, 1);
const last = pile.takeBox(m1, 0);
ok('take last box of crate 0', last);
check('crateEmptied returned', last.crateEmptied === true);
eq('only emptied crate removed from openCrates', m1.data.openCrates, [1]);
check('cratesOpened incremented once', m1.data.cratesOpened === 1);
check('crateEmptied event carries openCrates', eventsOf(m1, 'crateEmptied').length === 1 && JSON.stringify(eventsOf(m1, 'crateEmptied')[0].openCrates) === '[1]');
ok('place crate-0 box', pile.placeBox(m1, pile.freeSlot(m1)));
ok('take box from still-open crate 1', pile.takeBox(m1, 1));
ok('place second crate-1 box', pile.placeBox(m1, pile.freeSlot(m1)));
const emptiedLast = pile.takeBox(m1, 1);
ok('third box empties crate 1', emptiedLast);
check('crateEmptied for crate 1', emptiedLast.crateEmptied === true);
eq('no crates left open', m1.data.openCrates, []);
const m2 = fresh();
pile.openCrate(m2, 0);
pile.openCrate(m2, 1);
pile.openCrate(m2, 3);
eq('openCrates persists through normalize', core.normalizeData(JSON.parse(JSON.stringify(m2.data))).openCrates, [0, 1, 3]);
check('openCrates() returns a copy', pile.openCrates(m2) !== m2.data.openCrates);

// --------------------------------------------------------------------- //
setGroup('hand-table');
const h0 = fresh();
eq('default hand capacity 1', [pile.handCapacity(h0), core.derived(h0).handCapacity, core.derived(h0).canStack], [1, 1, false]);
check('box stack node -> capacity 3', (function () {
  const state = fresh();
  state.data.nodes = ['t1-stack'];
  return pile.handCapacity(state) === 3 && core.derived(state).canStack === true;
})());
bad('placeBox with empty hand -> handEmpty', pile.placeBox(h0, 0), 'handEmpty');
const h1 = fresh();
h1.data.nodes = ['t1-stack'];
pile.openCrate(h1, 0);
ok('take box 1', pile.takeBox(h1, 0));
ok('take box 2', pile.takeBox(h1, 0));
ok('take box 3', pile.takeBox(h1, 0));
bad('4th box over stack capacity -> handFull', pile.takeBox(h1, 0), 'handFull');
ok('placeBox(0)', pile.placeBox(h1, 0));
ok('placeBox(1)', pile.placeBox(h1, 1));
bad('placeBox occupied -> occupied', pile.placeBox(h1, 0), 'occupied');
bad('placeBox invalid slot -> slot', pile.placeBox(h1, 5), 'slot');
ok('placeBox(2)', pile.placeBox(h1, 2));
ok('take box 4', pile.takeBox(h1, 0));
ok('take box 5', pile.takeBox(h1, 0));
ok('take box 6', pile.takeBox(h1, 0));
ok('placeBox(3)', pile.placeBox(h1, 3));
ok('placeBox(4)', pile.placeBox(h1, 4));
check('table full -> freeSlot null', pile.freeSlot(h1) === null);
check('tableCount 5', core.derived(h1).tableCount === 5);
bad('placeBox(null) -> slot', pile.placeBox(h1, null), 'slot');
check('table boxes are closed in v4', h1.data.table.every(function (box) { return box && box.open === false; }));
check('placed boxes keep 60 wrapped chocolates', h1.data.table[0].chocolates === 60);
const h2 = fresh();
const h2box = takeBoxToTable(h2, 0);
ok('take box to table helper', h2box);
check('helper returns a valid slot', h2box.slot >= 0 && !!h2.data.table[h2box.slot], h2box);
check('taking a box into hand keeps the 24,000 total', pile.totalChocolates(h2) === 24000);
pile.openCrate(h2, 1);
check('takeBox from the second open crate keeps the total', pile.takeBox(h2, 1).ok === true && pile.totalChocolates(h2) === 24000);

// --------------------------------------------------------------------- //
setGroup('pour-box');
const poured = heapSetup();
const ps = poured.state;
const pslot = poured.slot;
ok('pourBox(closed table box)', poured.setup);
eq('pourBox returns slot/count 60', [poured.setup.slot, poured.setup.count], [pslot, 60]);
check('pourBox returns a 60-bit heap', hexOk(poured.setup.pile.remaining) && pile.popcount(poured.setup.pile.remaining) === 60);
check('pourBox seed is an integer', Number.isInteger(poured.setup.pile.seed) && poured.setup.pile.seed >= 0);
check('table slot is cleared after pour', ps.data.table[pslot] === null);
check('tablePiles[slot] holds the heap', !!ps.data.tablePiles[pslot] && ps.data.tablePiles[pslot].remaining === pile.fullBits(60));
eq('pour count matches the tablePiles record', [pile.pileCount(ps, pslot), pile.pileBits(ps, pslot)], [60, 'fffffffffffffff']);
check('pour does not increment cratesOpened', ps.data.cratesOpened === 0);
check('pour does not count hunt', ps.data.huntPieces === 0);
check('pour keeps totalChocolates at 24,000', pile.totalChocolates(ps) === 24000);
const pourEvent = eventsOf(ps, 'boxPoured');
check('boxPoured event emitted once', pourEvent.length === 1);
eq('boxPoured event fields', [pourEvent[0].slot, pourEvent[0].count], [pslot, 60]);
bad('pouring an empty table slot -> empty', pile.pourBox(ps, pslot), 'empty');
bad('pouring an invalid slot -> slot', pile.pourBox(ps, 9), 'slot');
check('derived after pour: one live heap', (function () {
  const info = core.derived(ps);
  return info.piles[pslot] === 60 && info.pileCount === 60 && info.totalPiles === 1 && info.tableCount === 0;
})());
// a partially filled closed box pops out its actual count
const partial = fresh();
const partialBox = takeBoxToTable(partial, 0);
partial.data.table[partialBox.slot].chocolates = 30;
const partialPour = pile.pourBox(partial, partialBox.slot);
ok('pourBox on a partly filled box', partialPour);
eq('partial pour count/bits', [partialPour.count, pile.pileCount(partial, partialBox.slot)], [30, 30]);

// --------------------------------------------------------------------- //
setGroup('pile-pick');
const pk = heapSetup();
const pks = pk.state;
const pkslot = pk.slot;
const pick1 = pile.pickPile(pks, pkslot, 5, 1);
ok('pickPile n=1', pick1);
eq('pickPile picked = hit bit', pick1.picked, [5]);
eq('pickPile n returns picked count', pick1.n, 1);
eq('pickPile remaining count', pile.pileCount(pks, pkslot), 59);
check('picked bit is cleared', !pile.hasBit(pile.pileBits(pks, pkslot), 5));
check('pickPile does not count hunt', pks.data.huntPieces === 0);
check('pickPile keeps the total conserved when bits are pending', pile.totalChocolates(pks) === 23999);
const pickEvent = eventsOf(pks, 'pilePicked');
check('pilePicked event emitted', pickEvent.length === 1 && pickEvent[0].count === 1);
const pick6 = pile.pickPile(pks, pkslot, 10, 6);
ok('pickPile n=6 (Peeler)', pick6);
eq('Peeler picks hit bit first then ascending remaining set bits', pick6.picked, [10, 0, 1, 2, 3, 4]);
eq('Peeler picked 6', pick6.n, 6);
bad('pickPile already-empty bit -> emptyBit', pile.pickPile(pks, pkslot, 5, 1), 'emptyBit');
bad('pickPile invalid bit 60 -> bit', pile.pickPile(pks, pkslot, 60, 1), 'bit');
bad('pickPile n=0 -> count', pile.pickPile(pks, pkslot, firstSetBit(pile.pileBits(pks, pkslot)), 0), 'count');
bad('pickPile invalid slot -> slot', pile.pickPile(pks, 9, 0, 1), 'slot');
bad('pickPile on a slot without heap -> empty', pile.pickPile(pks, 4, 0, 1), 'empty');
// peeler picks fewer when fewer remain
const small = heapSetup();
small.state.data.tablePiles[small.slot].remaining = pile.fullBits(3);
const smallPick = pile.pickPile(small.state, small.slot, 1, 6);
ok('Peeler clamps to available bits', smallPick);
eq('Peeler partial layer picked ascending', smallPick.picked, [1, 0, 2]);
check('heap emptied after last bit picked', pile.pileCount(small.state, small.slot) === 0);
check('pileEmptied event emitted once', eventsOf(small.state, 'pileEmptied').length === 1);
eq('pileEmptied event slot', eventsOf(small.state, 'pileEmptied')[0].slot, small.slot);
check('empty heap record is all zeros (kept for drag returns)', heapBits(small.state, small.slot) === '000000000000000');
check('freed table slot is available again', pile.freeSlot(small.state) === small.slot);
bad('picking an empty heap -> empty', pile.pickPile(small.state, small.slot, 0, 1), 'empty');
check('pick n=6 keeps bits unique', (function () {
  const unique = {};
  return pick6.picked.every(function (bit) { return !unique[bit] && (unique[bit] = true); });
})());

// --------------------------------------------------------------------- //
setGroup('pile-returns');
const rt = heapSetup();
const rts = rt.state;
const rtslot = rt.slot;
const rp1 = pile.pickPile(rts, rtslot, 1, 1);
const rp2 = pile.pickPile(rts, rtslot, 7, 1);
const rp3 = pile.pickPile(rts, rtslot, 9, 1);
check('pick three bits for return', rp1.ok && rp2.ok && rp3.ok, [rp1, rp2, rp3]);
eq('heap count after picks', pile.pileCount(rts, rtslot), 57);
const ret = pile.returnPile(rts, rtslot, rp1.picked.concat(rp2.picked, rp3.picked));
ok('returnPile restores the bits', ret);
eq('returnPile count', ret.count, 3);
eq('heap count restored', pile.pileCount(rts, rtslot), 60);
check('return keeps totalChocolates at 24,000', pile.totalChocolates(rts) === 24000);
check('pileReturned event emitted', eventsOf(rts, 'pileReturned').length === 1);
const retAgain = pile.returnPile(rts, rtslot, rp1.picked);
ok('returnPile is idempotent-safe', retAgain);
eq('returning already-set bits restores 0', retAgain.count, 0);
bad('returnPile non-array -> bits', pile.returnPile(rts, rtslot, 'nope'), 'bits');
check('returnPile ignores invalid bit indices', pile.returnPile(rts, rtslot, [99, -1]) !== null);
bad('returnPile on a slot without heap -> empty', pile.returnPile(rts, 4, [0]), 'empty');
// cancelling the drag that emptied the heap must not lose the last chocolate
const lastPick = heapSetup();
lastPick.state.data.tablePiles[lastPick.slot].remaining = pile.fullBits(1);
const lastBaseline = pile.totalChocolates(lastPick.state);
const finalPick = pile.pickPile(lastPick.state, lastPick.slot, 0, 1);
ok('pick the final heap chocolate', finalPick);
check('heap emptied', pile.pileCount(lastPick.state, lastPick.slot) === 0);
const finalReturn = pile.returnPile(lastPick.state, lastPick.slot, finalPick.picked);
ok('return the final chocolate after the heap emptied', finalReturn);
eq('heap restored to 1', pile.pileCount(lastPick.state, lastPick.slot), 1);
check('totalChocolates conserved after emptied-pile drag cancel', pile.totalChocolates(lastPick.state) === lastBaseline);

// --------------------------------------------------------------------- //
setGroup('tear-pad');
const pad = heapSetup();
const pads = pad.state;
const padslot = pad.slot;
const padPicks = [];
for (let i = 0; i < 7; i += 1) {
  const pick = pickFirst(pads, padslot, 1);
  const drop = pile.placePickedOnPad(pads, pick.picked);
  if (pick.ok && drop.ok) padPicks.push(pick.picked[0]);
}
eq('placePickedOnPad fills the first 7 free pad slots', [pile.padCount(pads), pads.data.tearPad.slots], [7, [0, 1, 2, 3, 4, 5, 6]]);
check('pad placement keeps totalChocolates at 24,000', pile.totalChocolates(pads) === 24000);
check('padPlaced event emitted', eventsOf(pads, 'padPlaced').length === 7);
const extraBits = [];
for (let i = 0; i < 5; i += 1) {
  const pick = pickFirst(pads, padslot, 1);
  if (pick.ok) extraBits.push(pick.picked[0]);
}
const padDrop = pile.placePickedOnPad(pads, extraBits);
ok('place 5 more picked heap bits on the pad', padDrop);
eq('pad is now full (12)', [pile.padCount(pads), pads.data.tearPad.slots.length], [12, 12]);
check('pad full keeps the total at 24,000', pile.totalChocolates(pads) === 24000);
check('pad full is exactly 12 of 12', pile.padCount(pads) === PAD_CAP);
const extraPick = pickFirst(pads, padslot, 1);
ok('pick one more chocolate for the overflowing pad', extraPick);
const padFull = pile.placePickedOnPad(pads, extraPick.picked);
bad('placing on a full pad -> padFull', padFull, 'padFull');
eq('padFull leaves the pad untouched', pile.padCount(pads), 12);
ok('return the chocolate after padFull', pile.returnPile(pads, padslot, extraPick.picked));
const unwrapMiddle = pile.unwrapFromPad(pads, 3);
ok('unwrapFromPad(middle pad slot 3)', unwrapMiddle);
eq('unwrap moves 1 bare chocolate to the tray', [unwrapMiddle.tray, pads.data.tray.chocolates], [1, 1]);
eq('unwrap removes exactly that pad slot', [pile.padCount(pads), pads.data.tearPad.slots.indexOf(3)], [11, -1]);
eq('unwrap returns the padSlot', unwrapMiddle.padSlot, 3);
check('unwrap keeps the total at 24,000', pile.totalChocolates(pads) === 24000);
bad('unwrapping an empty pad slot -> empty', pile.unwrapFromPad(pads, 3), 'empty');
bad('unwrapping an invalid pad slot -> slot', pile.unwrapFromPad(pads, 12), 'slot');
bad('unwrapping pad slot -1 -> slot', pile.unwrapFromPad(pads, -1), 'slot');
pads.data.tray.chocolates = TRAY_CAP;
bad('unwrapping with a full tray -> trayFull', pile.unwrapFromPad(pads, 0), 'trayFull');
check('trayFull leaves the pad untouched', pile.padCount(pads) === 11);
check('pad slots stay sorted and unique', (function () {
  const slots = pads.data.tearPad.slots;
  for (let i = 1; i < slots.length; i += 1) if (slots[i] <= slots[i - 1]) return false;
  for (const slot of slots) if (slot < 0 || slot >= PAD_CAP) return false;
  return true;
})());
bad('placePickedOnPad empty bits -> count', pile.placePickedOnPad(pads, []), 'count');

// --------------------------------------------------------------------- //
setGroup('unwrap-tray-hunt');
const tr = heapSetup();
tr.state.data.challenge = 3;
const trs = tr.state;
const trslot = tr.slot;
const trayPick = pile.pickPile(trs, trslot, 0, 6);
ok('pick 6 for Tongs/Peeler tray unwrap', trayPick);
const trayDrop = pile.unwrapPickedToTray(trs, trayPick.picked);
ok('unwrapPickedToTray', trayDrop);
eq('drag-unwrap moves 6 bare chocolates to the tray', [trayDrop.tray, trs.data.tray.chocolates], [6, 6]);
eq('drag-unwrap counts 1 hunt per piece', trs.data.huntPieces, 6);
check('drag-unwrap returns golden false', trayDrop.golden === false);
check('drag-unwrap conserves the total', pile.totalChocolates(trs) === 24000);
const trEvent = eventsOf(trs, 'unwrap');
check('unwrap event emitted for the drag', trEvent.length === 1 && trEvent[0].source === 'drag' && trEvent[0].count === 6);
const tr2 = heapSetup();
tr2.state.data.challenge = 3;
tr2.state.data.tray.chocolates = TRAY_CAP - 2;
const trayPick2 = pile.pickPile(tr2.state, tr2.slot, 0, 6);
ok('pick 6 with only 2 tray slots free', trayPick2);
bad('unwrapPickedToTray with insufficient tray room -> trayFull', pile.unwrapPickedToTray(tr2.state, trayPick2.picked), 'trayFull');
check('trayFull leaves the tray untouched', tr2.state.data.tray.chocolates === TRAY_CAP - 2);
ok('return the 6 bits after trayFull', pile.returnPile(tr2.state, tr2.slot, trayPick2.picked));
const goldenNear = heapSetup();
goldenNear.state.data.challenge = 3;
goldenNear.state.data.huntPieces = 655;
const gPick = pile.pickPile(goldenNear.state, goldenNear.slot, 0, 6);
const gDrop = pile.unwrapPickedToTray(goldenNear.state, gPick.picked);
ok('drag-unwrap near the guard', gDrop);
check('guard forces the golden wrapper during drag-unwrap', goldenNear.state.data.huntGolden === 1 && gDrop.golden === true);
eq('huntPieces stops at the guard', goldenNear.state.data.huntPieces, 660);
const padHunt = heapSetup();
padHunt.state.data.challenge = 3;
const phPick = pickFirst(padHunt.state, padHunt.slot, 1);
pile.placePickedOnPad(padHunt.state, phPick.picked);
const phUnwrap = pile.unwrapFromPad(padHunt.state, padHunt.state.data.tearPad.slots[0]);
ok('unwrapFromPad counts hunt in challenge 3', phUnwrap);
eq('unwrapFromPad hunt unit', padHunt.state.data.huntPieces, 1);
const noHunt = heapSetup();
noHunt.state.data.challenge = 2;
const nhPick = pile.pickPile(noHunt.state, noHunt.slot, 0, 1);
pile.unwrapPickedToTray(noHunt.state, nhPick.picked);
check('no hunt units before challenge 3', noHunt.state.data.huntPieces === 0);
const tongsState = fresh();
tongsState.data.nodes = ['t1-crowbar', 't1-tongs'];
eq('derived tongsMerge true / peelerMerge false', [core.derived(tongsState).tongsMerge, core.derived(tongsState).peelerMerge, core.derived(tongsState).takeSize], [true, false, 1]);
tongsState.data.nodes.push('t1-peeler');
eq('derived takeSize 6 with the Peeler', core.derived(tongsState).takeSize, 6);

// --------------------------------------------------------------------- //
setGroup('box-flow-conservation');
const flow = heapSetup();
const flowSlot = flow.slot;
const flowState = flow.state;
flowState.data.nodes = ['t1-crowbar', 't1-tongs', 't1-peeler'];
let drags = 0;
let recycledTotal = 0;
let guardLoop = 0;
while (pile.pileCount(flowState, flowSlot) > 0 && guardLoop < 40) {
  guardLoop += 1;
  const n = Math.min(6, pile.pileCount(flowState, flowSlot));
  const pick = pickFirst(flowState, flowSlot, n);
  if (!pick.ok) { check('flow pick', false, pick); break; }
  if (flowState.data.tray.chocolates + pick.picked.length > TRAY_CAP) {
    const rec = pile.recycleTray(flowState);
    if (rec.ok) recycledTotal += rec.count;
    continue;
  }
  const drop = pile.unwrapPickedToTray(flowState, pick.picked);
  if (!drop.ok) { check('flow drop', false, drop); break; }
  drags += 1;
  if (flowState.data.tray.chocolates >= TRAY_CAP) {
    const rec = pile.recycleTray(flowState);
    if (rec.ok) recycledTotal += rec.count;
  }
}
if (flowState.data.tray.chocolates > 0) {
  const rec = pile.recycleTray(flowState);
  if (rec.ok) recycledTotal += rec.count;
}
check('Peeler drags 10 x 6 = 60 chocolates', drags === 10, drags);
eq('60 chocolates recycled as FOIL', [flowState.data.foil, flowState.data.chocolatesRecycled, recycledTotal], [60, 60, 60]);
check('heap emptied and box slot freed', pile.pileCount(flowState, flowSlot) === 0 && pile.freeSlot(flowState) === flowSlot);
check('pileEmptied emitted once for the box', eventsOf(flowState, 'pileEmptied').length === 1);
check('box flow does not increment cratesOpened', flowState.data.cratesOpened === 0);
eq('box flow leaves the stock at 24,000 - 60', pile.totalChocolates(flowState), 23940);

// --------------------------------------------------------------------- //
setGroup('wrapped-base-flow');
const base = heapSetup();
base.state.data.challenge = 3;
const baseSlot = base.slot;
const baseState = base.state;
let baseGuard = 0;
let baseRecycled = 0;
while (pile.pileCount(baseState, baseSlot) > 0 && baseGuard < 300) {
  baseGuard += 1;
  if (pile.padCount(baseState) === 0 && pile.pileCount(baseState, baseSlot) > 0) {
    const pick = pickFirst(baseState, baseSlot, 1);
    if (!pick.ok) break;
    const drop = pile.placePickedOnPad(baseState, pick.picked);
    if (!drop.ok) { pile.returnPile(baseState, baseSlot, pick.picked); break; }
  }
  const padSlots = baseState.data.tearPad.slots;
  if (!padSlots.length) break;
  const unwrapped = pile.unwrapFromPad(baseState, padSlots[0]);
  if (!unwrapped.ok) {
    if (unwrapped.reason === 'trayFull') {
      const rec = pile.recycleTray(baseState);
      if (rec.ok) baseRecycled += rec.count;
      continue;
    }
    break;
  }
  if (baseState.data.tray.chocolates >= TRAY_CAP) {
    const rec = pile.recycleTray(baseState);
    if (rec.ok) baseRecycled += rec.count;
  }
}
if (baseState.data.tray.chocolates > 0) {
  const rec = pile.recycleTray(baseState);
  if (rec.ok) baseRecycled += rec.count;
}
check('base flow moves all 60 through pad -> tray', baseRecycled === 60 && pile.pileCount(baseState, baseSlot) === 0, [baseRecycled, pile.pileCount(baseState, baseSlot)]);
check('base flow pads empty', pile.padCount(baseState) === 0);
check('base flow counts 60 hunt units', baseState.data.huntPieces === 60, baseState.data.huntPieces);
eq('base flow leaves 24,000 - 60', pile.totalChocolates(baseState), 23940);

// --------------------------------------------------------------------- //
setGroup('challenges-nodes');
const c1a = fresh();
c1a.data.chocolatesRecycled = 14;
eq('14 recycled does not complete challenge 1', core.evaluateChallenges(c1a), []);
c1a.data.chocolatesRecycled = 15;
eq('15 recycled completes challenge 1', core.evaluateChallenges(c1a), [1]);
eq('challenge 1 unlocks challenge 2', c1a.data.challenge, 2);
const c2a = fresh();
c2a.data.challenge = 2;
c2a.data.nodes = ['t2-conveyor', 't2-winder', 't2-chute'];
eq('3 machines complete challenge 2', core.evaluateChallenges(c2a), [2]);
check('challenge 2 opens the golden wrapper hunt', c2a.data.challenge === 3);
const autoC1 = fresh();
autoC1.data.started = true;
autoC1.data.nodes = ['t2-conveyor', 't2-winder', 't2-chute'];
tickMs(autoC1, 2000);
check('passive production completes challenge 1 too', autoC1.data.challenge >= 2 && autoC1.data.chocolatesRecycled >= 15, autoC1.data.chocolatesRecycled);
const purchaseState = fresh();
purchaseState.data.challenge = 2;
purchaseState.data.foil = 156;
for (const id of ['t1-crowbar', 't1-tongs', 't1-peeler', 't2-conveyor', 't2-winder', 't2-chute']) {
  ok('buy ' + id, core.buyNode(purchaseState, id));
}
eq('spending 156 reaches challenge 3', [purchaseState.data.challenge, purchaseState.data.foil, purchaseState.data.nodes.length], [3, 0, 6]);
const stackState = fresh();
stackState.data.challenge = 2;
stackState.data.foil = 30;
bad('t1-stack needs crowbar -> requires', core.buyNode(stackState, 't1-stack'), 'requires');
ok('buy crowbar then t1-stack', core.buyNode(stackState, 't1-crowbar') && core.buyNode(stackState, 't1-stack'));
eq('t1-stack raises hand capacity 3', [pile.handCapacity(stackState), core.derived(stackState).canStack], [3, true]);
const ns = fresh();
eq('unknown node status', [core.nodeStatus(ns, 'nope').known, core.nodeStatus(ns, 'nope').reason], [false, 'unknown']);
eq('locked node status', core.nodeStatus(ns, 't1-crowbar').reason, 'locked');
const ns2 = fresh();
ns2.data.challenge = 2;
eq('requires node status', core.nodeStatus(ns2, 't1-tongs').reason, 'requires');
eq('foil node status', core.nodeStatus(ns2, 't1-crowbar').reason, 'foil');
ns2.data.foil = 12;
ok('buyNode crowbar', core.buyNode(ns2, 't1-crowbar'));
eq('owned node status', core.nodeStatus(ns2, 't1-crowbar').reason, 'owned');

// --------------------------------------------------------------------- //
setGroup('automation');
const auto = fresh();
auto.data.started = true;
auto.data.challenge = 2;
auto.data.nodes = ['t2-conveyor', 't2-winder'];
auto.data.pile[0] = 3;
const pileBefore = pileSum(auto.data);
tickMs(auto, 10000);
near('passive auto rate 5/s over 10 s', auto.data.foil, 50, 1e-6);
near('auto adds chocolatesRecycled 1:1', auto.data.chocolatesRecycled, 50, 1e-6);
check('automation never increments cratesOpened', auto.data.cratesOpened === 0);
check('automation never consumes pile stock', pileSum(auto.data) === pileBefore);
const sugarAuto = fresh();
sugarAuto.data.started = true;
sugarAuto.data.nodes = ['t2-conveyor', 't2-winder', 't2-chute'];
sugarAuto.data.sugarRushMsLeft = 5000;
tickMs(sugarAuto, 1000);
near('Sugar Rush multiplies auto rate 1.25x', sugarAuto.data.foil, 12.5, 1e-6);
const inspect = fresh();
inspect.data.started = true;
inspect.data.challenge = 3;
inspect.data.nodes = ['t2-conveyor', 't2-winder', 't2-chute'];
tickMs(inspect, 1000);
near('inspection production capped at 6 pieces/s', inspect.data.foil, 6, 1e-6);
eq('inspection cap 6 counts auto hunt units', inspect.data.huntPieces, 6);
check('capped auto production does not touch the pile', pileSum(inspect.data) === 50 * 8);
const inspectMagnet = fresh();
inspectMagnet.data.started = true;
inspectMagnet.data.challenge = 3;
inspectMagnet.data.nodes = ['t2-conveyor', 't2-winder', 't2-chute', 't2-pulley', 't3-magnet'];
tickMs(inspectMagnet, 3000);
near('magnet inspection production 10.5 pieces/s', inspectMagnet.data.foil, 31, 1e-6);
eq('magnet capped hunt units', inspectMagnet.data.huntPieces, 31);

// --------------------------------------------------------------------- //
setGroup('hunt');
const hh0 = fresh();
hh0.data.challenge = 3;
near('p(0) == pBase', core.goldenChance(hh0, 0), 0.000233);
near('p(120) doubles', core.goldenChance(hh0, 120), 0.000466);
const hx = fresh();
hx.data.nodes = ['t3-xray'];
near('X-Ray doubles base chance', core.goldenChance(hx, 0), 0.000466);
const hr = fresh();
hr.data.nodes = ['t3-ratchet'];
near('Ratchet Oil grows 1.5x faster', core.goldenChance(hr, 120), 0.000233 * (1 + 1.5));
near('chance cap 0.35', core.goldenChance(hr, 1e9), 0.35);
eq('guard 660', core.goldenGuard(hh0), 660);
const hg = fresh();
hg.data.nodes = ['t3-goldentongs'];
eq('guard 510 with Golden Tongs', core.goldenGuard(hg), 510);
const hunt0 = fresh();
hunt0.data.challenge = 3;
check('huntTick counts pieces from 0', core.huntTick(hunt0, 5) === false && hunt0.data.huntPieces === 5, hunt0.data.huntPieces);
const huntGuard = fresh();
huntGuard.data.challenge = 3;
huntGuard.data.huntPieces = 655;
check('guard forces spawn at 660 pieces', core.huntTick(huntGuard, 10) === true);
eq('forced spawn state', [huntGuard.data.huntPieces, huntGuard.data.huntGolden], [660, 1]);
check('goldenSpawn event in pieces', eventsOf(huntGuard, 'goldenSpawn').length === 1 && eventsOf(huntGuard, 'goldenSpawn')[0].pieces === 660);
const huntNoop = fresh();
huntNoop.data.challenge = 3;
huntNoop.data.huntGolden = 1;
check('huntTick is a no-op after spawn', core.huntTick(huntNoop, 10) === false);
check('spawnGolden outside challenge 3 returns false', core.spawnGolden(fresh()) === false);
const notHunt = fresh();
notHunt.data.challenge = 2;
check('spawnGolden locked before challenge 3', core.spawnGolden(notHunt) === false && notHunt.data.huntGolden === 0);
const restored = fresh();
restored.data.challenge = 3;
restored.data.huntGolden = 1;
restored.data.started = true;
restored.data.huntPieces = 100;
core.tick(restored, 16);
check('CONTINUE re-announces pending golden once', eventsOf(restored, 'goldenSpawn').length === 1 && eventsOf(restored, 'goldenSpawn')[0].restored === true);
core.tick(restored, 16);
check('pending golden re-announced only once', eventsOf(restored, 'goldenSpawn').length === 1);
const claim0 = fresh();
claim0.data.challenge = 3;
bad('claim before spawn -> notSpawned', core.claimGolden(claim0), 'notSpawned');
const claim1 = fresh();
claim1.data.challenge = 2;
bad('claim before challenge 3 -> locked', core.claimGolden(claim1), 'locked');
const claim2 = fresh();
claim2.data.challenge = 3;
claim2.data.huntGolden = 1;
claim2.data.elapsedMs = 123456;
claim2.data.chocolatesRecycled = 99;
claim2.data.cratesOpened = 7;
const claimResult = core.claimGolden(claim2);
ok('claim golden wrapper', claimResult);
eq('claim result stats', [claimResult.elapsedMs, claimResult.chocolates, claimResult.crates, claim2.ended], [123456, 99, 7, true]);
bad('second claim -> ended', core.claimGolden(claim2), 'ended');

// --------------------------------------------------------------------- //
setGroup('migration-v1');
const v1raw = {
  version: 1, started: true, foil: 128, chocolatesRecycled: 96, cratesOpened: 32,
  nodes: ['t1-crowbar', 't1-tongs', 't2-conveyor', 'unknown-node'],
  challenge: 3, huntCrates: 160, huntGolden: 1, elapsedMs: 142000, sugarRushMsLeft: 999999,
};
const migratedV1 = core.normalizeData(v1raw);
check('v1 migrates to v4', !!migratedV1 && migratedV1.version === 4);
eq('v1 keeps economy fields', migratedV1 && [migratedV1.foil, migratedV1.chocolatesRecycled, migratedV1.cratesOpened, migratedV1.challenge, migratedV1.elapsedMs], [128, 96, 32, 3, 142000]);
eq('v1 nodes filtered', migratedV1 && migratedV1.nodes, ['t1-crowbar', 't1-tongs', 't2-conveyor']);
eq('v1 huntCrates*3 -> huntPieces', migratedV1 && migratedV1.huntPieces, 480);
eq('v1 pending golden preserved', migratedV1 && migratedV1.huntGolden, 1);
check('v1 sugar clamped', migratedV1 && migratedV1.sugarRushMsLeft === TUNING.sugarRushMs);
eq('v1 fresh v4 manual state', migratedV1 && [migratedV1.openCrates.length, migratedV1.hand.length, migratedV1.table.every(function (v) { return v === null; }), migratedV1.tablePiles.every(function (v) { return v === null; }), migratedV1.tearPad.wrapped, migratedV1.tray.chocolates], [0, 0, true, true, 0, 0]);
check('v1 full pile', migratedV1 && migratedV1.pile.length === 50 && migratedV1.pile.every(function (v) { return v === 8; }));
eq('v1 huntCrates clamp at guard', core.normalizeData(Object.assign({}, v1raw, { huntCrates: 300 })).huntPieces, 660);
eq('v1 huntGolden cleared before challenge 3', core.normalizeData(Object.assign({}, v1raw, { challenge: 2 })).huntGolden, 0);
const continued = core.createState({ mode: 'continue', data: core.normalizeData(v1raw) });
core.tick(continued, 16);
check('v1 pending golden re-announced on CONTINUE', continued.data.huntGolden === 1 && eventsOf(continued, 'goldenSpawn').length === 1 && eventsOf(continued, 'goldenSpawn')[0].restored === true);

// --------------------------------------------------------------------- //
setGroup('migration-v2');
const v2raw = {
  version: 2, started: true, foil: 10, chocolatesRecycled: 20, cratesOpened: 1,
  nodes: ['t1-crowbar'], challenge: 2, huntPieces: 3, huntGolden: 0, elapsedMs: 1000, sugarRushMsLeft: 0,
  pile: [8, 7, 0, 3], openCrate: 0,
  hand: [{ chocolates: 60 }],
  table: [{ chocolates: 30, open: true }, { chocolates: 40, open: false }, null, null, null],
  openTableBox: 0,
  tray: { chocolates: 5 },
};
const migratedV2 = core.normalizeData(v2raw);
check('v2 migrates to v4', !!migratedV2 && migratedV2.version === 4);
eq('v2 openCrate -> openCrates', migratedV2.openCrates, [0]);
eq('v2 tray carried as bare', migratedV2.tray.chocolates, 5);
eq('v2 tearPad starts empty', [migratedV2.tearPad.wrapped, migratedV2.tearPad.slots], [0, []]);
check('v2 open table box becomes a 30-chocolate heap', !!migratedV2.tablePiles[0] && pile.popcount(migratedV2.tablePiles[0].remaining) === 30 && migratedV2.table[0] === null);
check('v2 closed table box stays a closed box', migratedV2.table[1].chocolates === 40 && migratedV2.table[1].open === false);
eq('v2 full pile rest', [migratedV2.pile[0], migratedV2.pile[1], migratedV2.pile[3], migratedV2.pile[4]], [8, 7, 3, 8]);
eq('v2 hand preserved', [migratedV2.hand.length, migratedV2.hand[0].chocolates], [1, 60]);
check('v2 has no openTableBox field', !('openTableBox' in migratedV2));
const v2Closed = core.normalizeData(Object.assign({}, v2raw, { openCrate: -1, openTableBox: -1, table: [{ chocolates: 30, open: false }, null, null, null, null] }));
eq('v2 no open crate -> []', v2Closed.openCrates, []);
check('v2 closed box stays closed with no heap', v2Closed.table[0] && v2Closed.table[0].open === false && v2Closed.tablePiles[0] === null);
const v2OpenFlagOnly = core.normalizeData(Object.assign({}, v2raw, { openTableBox: -1 }));
check('v2 open flag without openTableBox does NOT become a heap (contract 2.3)', v2OpenFlagOnly.table[0] !== null && v2OpenFlagOnly.table[0].open === false && v2OpenFlagOnly.tablePiles[0] === null, [v2OpenFlagOnly.table[0], v2OpenFlagOnly.tablePiles[0]]);

// --------------------------------------------------------------------- //
setGroup('migration-v3');
const v3raw = {
  version: 3, started: true, foil: 10, chocolatesRecycled: 20, cratesOpened: 1,
  nodes: ['t1-crowbar'], challenge: 2, huntPieces: 3, huntGolden: 0, elapsedMs: 1000, sugarRushMsLeft: 0,
  pile: [8, 7, 0, 3], openCrates: [1],
  hand: [{ chocolates: 60 }],
  table: [{ chocolates: 42, open: true }, { chocolates: 30, open: false }, null, null, null],
  openTableBox: 0,
  tearPad: { wrapped: 5 },
  tray: { chocolates: 7 },
};
const migratedV3 = core.normalizeData(v3raw);
check('v3 migrates to v4', !!migratedV3 && migratedV3.version === 4);
check('v3 open table box becomes a 42-chocolate heap', !!migratedV3.tablePiles[0] && pile.popcount(migratedV3.tablePiles[0].remaining) === 42 && migratedV3.table[0] === null);
check('v3 heap carries a deterministic integer seed', Number.isInteger(migratedV3.tablePiles[0].seed) && migratedV3.tablePiles[0].seed >= 0);
eq('v3 tearPad wrapped -> slots 0..4', [migratedV3.tearPad.wrapped, migratedV3.tearPad.slots], [5, [0, 1, 2, 3, 4]]);
eq('v3 openCrates preserved', migratedV3.openCrates, [1]);
check('v3 closed table box preserved', migratedV3.table[1].chocolates === 30 && migratedV3.table[1].open === false);
eq('v3 tray/hand preserved', [migratedV3.tray.chocolates, migratedV3.hand.length, migratedV3.hand[0].chocolates], [7, 1, 60]);
check('v3 no openTableBox field', !('openTableBox' in migratedV3));
eq('v3 conservation through migration (pile+hand+table+heaps+pad+tray)', pile.totalChocolates(migratedV3), 23304);
check('v3 heap seed deterministic across normalisations', core.normalizeData(v3raw).tablePiles[0].seed === migratedV3.tablePiles[0].seed);
const v3continued = core.createState({ mode: 'continue', data: migratedV3 });
check('v3 heap survives a v4 save round-trip', (function () {
  const loaded = core.normalizeData(JSON.parse(JSON.stringify(v3continued.data)));
  return loaded.version === 4 && pile.popcount(loaded.tablePiles[1] === null ? loaded.tablePiles[0].remaining : loaded.tablePiles[0].remaining) === 42;
})());

// --------------------------------------------------------------------- //
setGroup('normalize-v4');
const badV4 = {
  version: 4, started: true, foil: 5, chocolatesRecycled: 5, cratesOpened: 1,
  nodes: ['t2-conveyor', 't2-conveyor', 'bogus'], challenge: 9, huntPieces: 12, huntGolden: 2,
  elapsedMs: -5, sugarRushMsLeft: -1,
  pile: [0, 8, 9, -1, 3],
  openCrates: [1, 1, 2, 99, -2, 3],
  hand: [{ chocolates: 60 }, { chocolates: 60 }],
  table: [{ chocolates: 70, open: true }, { chocolates: 0 }, null, { chocolates: 25, open: true }, null],
  tablePiles: [
    { seed: 1, remaining: 'fff' },
    { seed: -5, remaining: 'zzz' },
    { seed: 7, remaining: '000000000000000' },
    { seed: 9, remaining: 'fffffffffffffffff' },
    { seed: 11, remaining: 'fffffffffffffff' },
  ],
  tearPad: { wrapped: 99, slots: [0, 0, 2, 5, 12, -1, '3'] },
  tray: { chocolates: 999 },
};
const nv = core.normalizeData(badV4);
check('v4 normalizes', !!nv);
eq('v4 challenge clamped', nv.challenge, 3);
eq('v4 nodes deduped/filtered', nv.nodes, ['t2-conveyor']);
eq('v4 huntGolden invalid -> 0', nv.huntGolden, 0);
eq('v4 elapsed/sugar clamped', [nv.elapsedMs, nv.sugarRushMsLeft], [0, 0]);
check('v4 pile short array filled and clamped', nv.pile.length === 50 && nv.pile[0] === 0 && nv.pile[1] === 8 && nv.pile[2] === 8 && nv.pile[3] === 0 && nv.pile[4] === 3, nv.pile.slice(0, 6));
eq('v4 openCrates sanitized (dup/invalid/empty dropped, order kept)', nv.openCrates, [1, 2]);
check('v4 hand truncated to base capacity', nv.hand.length === 1);
eq('v4 tearPad slots sanitized to unique sorted slots [0,2,3,5]', [nv.tearPad.wrapped, nv.tearPad.slots], [4, [0, 2, 3, 5]]);
eq('v4 tray clamped to 24', nv.tray.chocolates, 24);
check('v4 table boxes closed and clamped', nv.table[0].chocolates === 60 && nv.table[0].open === false && nv.table[1] === null && nv.table[3].chocolates === 25 && nv.table[3].open === false, nv.table);
check('v4 closed box wins over a conflicting heap in the same slot', nv.tablePiles[0] === null && nv.tablePiles[3] === null, nv.tablePiles);
check('v4 invalid heap hex dropped', nv.tablePiles[1] === null);
check('v4 zero-bit heap dropped', nv.tablePiles[2] === null);
check('v4 valid heap kept in a free slot', !!nv.tablePiles[4] && pile.popcount(nv.tablePiles[4].remaining) === 60 && nv.tablePiles[4].seed === 11, nv.tablePiles[4]);
const shortHex = core.normalizeData({ version: 4, started: true, tablePiles: [{ seed: 1, remaining: 'fff' }, { seed: 2, remaining: '1' }, null, null, null] });
check('v4 short hex padded and counted', pile.popcount(shortHex.tablePiles[0].remaining) === 12 && shortHex.tablePiles[0].remaining.length === 15 && pile.popcount(shortHex.tablePiles[1].remaining) === 1, [shortHex.tablePiles[0], shortHex.tablePiles[1]]);
const overflowHex = core.normalizeData({ version: 4, started: true, tablePiles: [{ seed: 3, remaining: 'fffffffffffffffff' }, null, null, null, null] });
check('v4 overflow hex masked to 60 bits', overflowHex.tablePiles[0].remaining === 'fffffffffffffff' && pile.popcount(overflowHex.tablePiles[0].remaining) === 60, overflowHex.tablePiles[0]);
const conflicting = core.normalizeData(Object.assign({}, badV4, { table: [{ chocolates: 10, open: false }, null, null, null, null] }));
check('v4 table box beats heap in the same slot', conflicting.table[0] !== null && conflicting.tablePiles[0] === null, [conflicting.table[0], conflicting.tablePiles[0]]);
const stackHand = core.normalizeData(Object.assign({}, badV4, { nodes: ['t1-stack'], hand: [{ chocolates: 60 }, { chocolates: 30 }] }));
eq('v4 hand allows 2 with stack', stackHand.hand.length, 2);
const beforeJson = JSON.stringify(badV4);
core.normalizeData(badV4);
eq('normalizeData does not mutate its input', JSON.stringify(badV4), beforeJson);
check('v4 float version accepted', !!core.normalizeData({ version: 4.0, started: true }));
check('v4 string version accepted', !!core.normalizeData({ version: '4', started: true }));
check('v4 rejects version 5', core.normalizeData({ version: 5, started: true }) === null);
const noSeed = core.normalizeData({ version: 4, started: true, tablePiles: [{ remaining: 'fffffffffffffff' }, null, null, null, null] });
check('v4 heap without seed gets a deterministic seed', Number.isInteger(noSeed.tablePiles[0].seed));
const emptyTable = core.normalizeData({ version: 4, started: true });
check('v4 minimal payload keeps fresh pile', emptyTable.pile.length === 50 && emptyTable.pile.every(function (v) { return v === 8; }));

// --------------------------------------------------------------------- //
setGroup('demo');
const demoSnapshot = JSON.stringify(TUNING.demo.state);
const demo = demoState();
eq('demo state v4 fixture', [demo.data.version, demo.data.challenge, demo.data.huntGolden, demo.data.started], [4, 3, 0, true]);
eq('demo openCrates [4,5]', demo.data.openCrates, [4, 5]);
check('demo open crates are exposed', pile.isExposed(demo, 4) && pile.isExposed(demo, 5));
check('demo open crates have boxes left', demo.data.pile[4] === 8 && demo.data.pile[5] === 6, [demo.data.pile[4], demo.data.pile[5]]);
eq('demo 14 nodes', demo.data.nodes.length, 14);
eq('demo tear pad 5 slots / tray 18', [demo.data.tearPad.wrapped, demo.data.tearPad.slots.length, demo.data.tray.chocolates], [5, 5, 18]);
eq('demo 2 table heaps 42/30', [pile.pileCount(demo, 1), pile.pileCount(demo, 2), core.derived(demo).totalPiles], [42, 30, 2]);
check('demo has no closed table boxes', demo.data.table.every(function (box) { return box === null; }));
eq('demo hunt near guard', demo.data.huntPieces, 420);
eq('demo mode/goldenAfterMs', [demo.mode, demo.goldenAfterMs], ['demo', 6000]);
eq('demo derived heaps', [core.derived(demo).piles, core.derived(demo).pileCount, core.derived(demo).padSlots], [[0, 42, 30, 0, 0], 72, [0, 1, 2, 3, 4]]);
eq('demo derived capacities', [core.derived(demo).handCapacity, core.derived(demo).padCapacity, core.derived(demo).trayCapacity], [3, 12, 24]);
demo.data.openCrates.push(7);
demo.data.tearPad.slots = [];
demo.data.tray.chocolates = 0;
demo.data.tablePiles[1] = null;
eq('DEMO fixture is read-only (deep clone)', JSON.stringify(TUNING.demo.state), demoSnapshot);
const demo2 = demoState();
eq('DEMO still loads the frozen fixture', [demo2.data.openCrates, demo2.data.tearPad.wrapped, demo2.data.tray.chocolates, pile.pileCount(demo2, 1)], [[4, 5], 5, 18, 42]);
const timerDemo = demoState();
tickMs(timerDemo, 5900);
check('DEMO does not spawn before goldenAfterMs', timerDemo.data.huntGolden === 0, [timerDemo.data.huntGolden, timerDemo.data.huntPieces]);
tickMs(timerDemo, 100);
check('DEMO forces golden spawn after 6000 ms', timerDemo.data.huntGolden === 1 && timerDemo.demoElapsedMs === 6000, [timerDemo.data.huntGolden, timerDemo.demoElapsedMs]);
check('DEMO spawn event carries pieces', eventsOf(timerDemo, 'goldenSpawn').length === 1 && eventsOf(timerDemo, 'goldenSpawn')[0].pieces >= 420);
const demoRun = demoState();
tickMs(demoRun, 7000);
check('demo session claims the golden wrapper', demoRun.data.huntGolden === 1 && core.claimGolden(demoRun).ok === true);

// --------------------------------------------------------------------- //
setGroup('softlock');
const emptyWorld = fresh();
emptyWorld.data.started = true;
emptyWorld.data.challenge = 3;
emptyWorld.data.pile = new Array(50).fill(0);
emptyWorld.data.hand = [];
emptyWorld.data.table = [null, null, null, null, null];
emptyWorld.data.tablePiles = [null, null, null, null, null];
emptyWorld.data.tearPad = { wrapped: 0, slots: [] };
emptyWorld.data.tray = { chocolates: 0 };
core.tick(emptyWorld, 100);
check('empty world force-spawns the golden wrapper', emptyWorld.data.huntGolden === 1);
check('empty-world spawn event', eventsOf(emptyWorld, 'goldenSpawn').length === 1);
const guardLoad = fresh();
guardLoad.data.started = true;
guardLoad.data.challenge = 3;
guardLoad.data.pile = new Array(50).fill(0);
guardLoad.data.huntPieces = 700;
core.tick(guardLoad, 100);
check('loaded huntPieces above guard force-spawns', guardLoad.data.huntGolden === 1);
const noSpawn = fresh();
noSpawn.data.started = true;
core.tick(noSpawn, 1000);
check('no spurious golden outside challenge 3', noSpawn.data.huntGolden === 0);

// --------------------------------------------------------------------- //
setGroup('conservation-fuzz');
(function fuzz() {
  const state = fresh();
  state.data.started = true;
  state.data.nodes = ['t1-stack'];
  const rng = makeRng(20261031);
  let pending = null;
  let sumRecycled = 0;
  let sumEaten = 0;
  const coverage = { pick: 0, pad: 0, unwrapPad: 0, unwrapDrag: 0, return: 0, recycle: 0, eat: 0, pour: 0, place: 0, take: 0 };
  let violations = 0;
  function invariant(tag) {
    const data = state.data;
    if (data.pile.length !== 50) { violations += 1; return; }
    for (const boxes of data.pile) if (!(boxes >= 0 && boxes <= 8)) { violations += 1; break; }
    if (data.hand.length > core.derived(state).handCapacity) violations += 1;
    for (const box of data.table) if (box && (box.open !== false || box.chocolates < 1 || box.chocolates > 60)) { violations += 1; break; }
    for (const p of data.tablePiles) {
      if (p !== null && !hexOk(p.remaining)) { violations += 1; break; }
    }
    if (data.tearPad.wrapped !== data.tearPad.slots.length) violations += 1;
    if (data.tearPad.slots.length > PAD_CAP) violations += 1;
    if (!(data.tray.chocolates >= 0 && data.tray.chocolates <= TRAY_CAP)) violations += 1;
    const expected = 24000 - sumRecycled - sumEaten - (pending ? pending.bits.length : 0);
    if (pile.totalChocolates(state) !== expected) {
      violations += 1;
      if (violations <= 5) console.log('FUZZ ' + tag + ' expected ' + expected + ' actual ' + pile.totalChocolates(state));
    }
  }
  for (let i = 0; i < 1000; i += 1) {
    const before = pile.totalChocolates(state);
    let delta = 0;
    if (pending) {
      const choice = randInt(rng, 3);
      if (choice === 0) {
        const drop = pile.placePickedOnPad(state, pending.bits);
        if (drop.ok) { delta = pending.bits.length; coverage.pad += 1; pending = null; }
        else {
          const ret = pile.returnPile(state, pending.slot, pending.bits);
          if (ret.ok) { delta = pending.bits.length; coverage.return += 1; pending = null; }
        }
      } else if (choice === 1) {
        const drop = pile.unwrapPickedToTray(state, pending.bits);
        if (drop.ok) { delta = pending.bits.length; coverage.unwrapDrag += 1; pending = null; }
        else {
          const ret = pile.returnPile(state, pending.slot, pending.bits);
          if (ret.ok) { delta = pending.bits.length; coverage.return += 1; pending = null; }
        }
      } else {
        const ret = pile.returnPile(state, pending.slot, pending.bits);
        if (ret.ok) { delta = pending.bits.length; coverage.return += 1; pending = null; }
        else {
          const drop = pile.placePickedOnPad(state, pending.bits);
          if (drop.ok) { delta = pending.bits.length; coverage.pad += 1; pending = null; }
        }
      }
    } else {
      const kind = randInt(rng, 8);
      if (kind === 0) {
        const crate = randInt(rng, 10);
        pile.openCrate(state, crate);
        if (state.data.hand.length < core.derived(state).handCapacity) {
          const take = pile.takeBox(state, crate);
          if (take.ok) coverage.take += 1;
        }
        const slot = pile.freeSlot(state);
        if (slot !== null && state.data.hand.length > 0) {
          const placed = pile.placeBox(state, slot);
          if (placed.ok) coverage.place += 1;
        }
      } else if (kind === 1) {
        pile.openCrate(state, randInt(rng, 12));
      } else if (kind === 2) {
        const slots = [];
        for (let slot = 0; slot < 5; slot += 1) if (state.data.table[slot]) slots.push(slot);
        if (slots.length) {
          const pour = pile.pourBox(state, slots[randInt(rng, slots.length)]);
          if (pour.ok) coverage.pour += 1;
        }
      } else if (kind === 3 || kind === 4) {
        const slots = heapSlots(state);
        if (slots.length) {
          const slot = slots[randInt(rng, slots.length)];
          const bits = setBitList(pile.pileBits(state, slot));
          const n = randInt(rng, 2) === 0 ? 1 : 6;
          const pick = pile.pickPile(state, slot, bits[randInt(rng, bits.length)], n);
          if (pick.ok) { pending = { slot: slot, bits: pick.picked }; coverage.pick += 1; delta = -pending.bits.length; }
        }
      } else if (kind === 5) {
        const slots = state.data.tearPad.slots.slice();
        if (slots.length) {
          const unwrap = pile.unwrapFromPad(state, slots[randInt(rng, slots.length)]);
          if (unwrap.ok) { coverage.unwrapPad += 1; delta = 0; }
        }
      } else if (kind === 6) {
        const rec = pile.recycleTray(state);
        if (rec.ok) { coverage.recycle += 1; sumRecycled += rec.count; delta = -rec.count; }
      } else {
        const eat = pile.eatFromTray(state);
        if (eat.ok) { coverage.eat += 1; sumEaten += 1; delta = -1; }
      }
    }
    if (pile.totalChocolates(state) !== before + delta) {
      violations += 1;
      if (violations <= 5) console.log('FUZZ DELTA ' + i + ' before ' + before + ' delta ' + delta + ' actual ' + pile.totalChocolates(state));
    }
    invariant('iter ' + i);
  }
  check('1000 random operations leave the stock conserved', violations === 0, violations);
  eq('fuzz final stock = 24,000 - recycled - eaten', pile.totalChocolates(state), 24000 - sumRecycled - sumEaten);
  check('fuzz covers pour', coverage.pour >= 5, coverage);
  check('fuzz covers heap picks', coverage.pick >= 30, coverage);
  check('fuzz covers pad drops', coverage.pad >= 10, coverage);
  check('fuzz covers pad unwraps', coverage.unwrapPad >= 5, coverage);
  check('fuzz covers drag unwraps', coverage.unwrapDrag >= 5, coverage);
  check('fuzz covers pile returns', coverage.return >= 2, coverage);
  check('fuzz covers recycles', coverage.recycle >= 5, coverage);
  check('fuzz covers eats', coverage.eat >= 1, coverage);
  check('fuzz never gained chocolates', pile.totalChocolates(state) <= 24000);
  console.log('FUZZCOVER ' + JSON.stringify(coverage));
})();

// --------------------------------------------------------------------- //
setGroup('select-occlusion');
check('GW.core.select present', !!select && typeof select.classify === 'function' && typeof select.pick === 'function');
check('select classify returns a verdict object', (function () {
  const r = select.classify({ type: 'tray' }, {});
  return !!r && r.verdict === 'target' && r.kind === 'target' && r.target === true;
})());
check('select classify unknown type -> ignore', select.classify({ type: 'nope' }, {}).verdict === 'ignore');
const selState = fresh();
const selCtx = { data: selState.data, pouring: [], handCount: 0 };
check('select crate-pile exposed -> target', select.classify({ type: 'crate-pile', crateIndex: 0 }, selCtx).verdict === 'target');
check('select crate-pile hidden -> blocker', select.classify({ type: 'crate-pile', crateIndex: 6 }, selCtx).verdict === 'blocker');
check('select table with empty hand -> blocker', select.classify({ type: 'table' }, selCtx).verdict === 'blocker');
check('select table with a box in hand -> target', select.classify({ type: 'table' }, { data: selState.data, handCount: 1 }).verdict === 'target');
check('select occluder -> blocker', select.classify({ type: 'occluder', occluderType: 'shell' }, selCtx).verdict === 'blocker');
check('select tray/press/tear-pad/golden/tech-board -> target', ['tray', 'press', 'tear-pad', 'golden', 'tech-board'].every(function (type) {
  return select.classify({ type: type }, selCtx).verdict === 'target';
}));
const blockedPick = select.pick([{ type: 'occluder', occluderType: 'shell', distance: 1 }, { type: 'tray', distance: 2 }], selCtx);
check('select pick stops at the first blocker', blockedPick.verdict === 'blocked' && blockedPick.blocked === true && blockedPick.occluderType === 'shell');
check('select pick returns the blocking hit index', blockedPick.index === 0);
const targetPick = select.pick([{ type: 'tray', distance: 1 }, { type: 'tray', distance: 2 }], selCtx);
check('select pick adopts the first target', targetPick.verdict === 'target' && targetPick.index === 0 && targetPick.hit && targetPick.hit.distance === 1);
check('select pick with no hits -> none', select.pick([], selCtx).verdict === 'none');
check('select pick skips ignores', (function () {
  const r = select.pick([{ type: 'nope' }, { type: 'nope' }, { type: 'press' }], selCtx);
  return r.verdict === 'target' && r.index === 2;
})());

// --------------------------------------------------------------------- //
setGroup('save');
const store = new Map();
globalThis.localStorage = {
  getItem: function (key) { return store.has(key) ? store.get(key) : null; },
  setItem: function (key, value) { store.set(key, String(value)); },
  removeItem: function (key) { store.delete(key); },
};
const saveFresh = fresh();
check('write unstarted shift returns false', core.save.write(saveFresh.data) === false);
saveFresh.data.started = true;
saveFresh.data.foil = 12;
saveFresh.data.huntPieces = 3;
check('write started shift returns true', core.save.write(saveFresh.data) === true);
const stored = JSON.parse(store.get(core.save.key));
eq('stored save is v4 with v4 fields', [stored.version, stored.pile.length, stored.openCrates.length, stored.tablePiles.length, stored.tearPad.slots.length, stored.tray.chocolates], [4, 50, 0, 5, 0, 0]);
check('stored save has no legacy openTableBox', !('openTableBox' in stored));
const loadedFresh = core.save.load();
check('v4 save round-trip', !!loadedFresh && loadedFresh.foil === 12 && loadedFresh.huntPieces === 3);
store.set(core.save.key, JSON.stringify(v2raw));
const loadedV2 = core.save.load();
check('save load migrates v2 -> v4', !!loadedV2 && loadedV2.version === 4 && JSON.stringify(loadedV2.openCrates) === '[0]' && loadedV2.tray.chocolates === 5 && loadedV2.tearPad.wrapped === 0 && pile.pileCount(loadedV2, 0) === 30);
store.set(core.save.key, JSON.stringify(v3raw));
const loadedV3 = core.save.load();
check('save load migrates v3 -> v4', !!loadedV3 && loadedV3.version === 4 && pile.pileCount(loadedV3, 0) === 42 && loadedV3.tearPad.wrapped === 5 && loadedV3.tray.chocolates === 7);
store.set(core.save.key, JSON.stringify(v1raw));
const loadedV1 = core.save.load();
check('save load migrates v1 -> v4', !!loadedV1 && loadedV1.version === 4 && loadedV1.huntPieces === 480 && loadedV1.huntGolden === 1);
store.set(core.save.key, JSON.stringify({ version: 5, started: true }));
check('save load rejects unknown version 5', core.save.load() === null);
store.set(core.save.key, JSON.stringify({ version: 4, started: false }));
check('save load rejects unstarted v4', core.save.load() === null);
store.clear();
check('save clear removes the slot', core.save.has() === false);
const openState = fresh();
openState.data.started = true;
openState.data.nodes = ['t1-stack', 't1-crowbar'];
openState.data.challenge = 2;
openState.data.pile[0] = 3;
openState.data.pile[2] = 4;
openState.data.openCrates = [0, 2];
openState.data.hand = [{ chocolates: 60 }];
openState.data.table[1] = { chocolates: 17, open: false };
openState.data.tablePiles[3] = { seed: 55, remaining: pile.fullBits(21) };
openState.data.tearPad = { wrapped: 7, slots: [0, 1, 2, 3, 4, 5, 6] };
openState.data.tray = { chocolates: 5 };
openState.data.foil = 7;
check('save.write open v4 manual state', core.save.write(openState.data) === true);
const reloaded = core.save.load();
eq('save round-trips multi-open/pad/heap/table state', reloaded && [
  reloaded.pile[0], JSON.stringify(reloaded.openCrates), reloaded.hand.length, reloaded.hand[0].chocolates,
  reloaded.table[1].chocolates, reloaded.table[1].open,
  reloaded.tablePiles[3].seed, pile.pileCount(reloaded, 3),
  reloaded.tearPad.wrapped, JSON.stringify(reloaded.tearPad.slots), reloaded.tray.chocolates, reloaded.foil, reloaded.challenge,
], [3, '[0,2]', 1, 60, 17, false, 55, 21, 7, '[0,1,2,3,4,5,6]', 5, 7, 2]);
const writeFromV3 = fresh();
writeFromV3.data.started = true;
writeFromV3.data.version = 3;
writeFromV3.data.table[0] = { chocolates: 33, open: true };
writeFromV3.data.openTableBox = 0;
writeFromV3.data.foil = 44;
check('save.write accepts a v3 payload and stores v4', core.save.write(writeFromV3.data) === true && JSON.parse(store.get(core.save.key)).version === 4);
eq('save.write v3 payload becomes a table heap', pile.pileCount(core.save.load(), 0), 33);
store.clear();
delete globalThis.localStorage;
check('save degrades without localStorage', core.save.load() === null && core.save.write(openState.data) === false && core.save.has() === false);
core.save.clear();

// --------------------------------------------------------------------- //
setGroup('demo-readonly-save');
const store2 = new Map();
globalThis.localStorage = {
  getItem: function (key) { return store2.has(key) ? store2.get(key) : null; },
  setItem: function (key, value) { store2.set(key, String(value)); },
  removeItem: function (key) { store2.delete(key); },
};
const activeSave = fresh();
activeSave.data.started = true;
activeSave.data.foil = 77;
activeSave.data.challenge = 2;
activeSave.data.nodes = ['t1-crowbar', 't1-tongs', 't2-conveyor'];
activeSave.data.pile[0] = 5;
activeSave.data.openCrates = [0];
activeSave.data.tearPad = { wrapped: 4, slots: [0, 1, 2, 3] };
activeSave.data.tablePiles[2] = { seed: 12, remaining: pile.fullBits(9) };
activeSave.data.tray = { chocolates: 9 };
check('active save written before DEMO', core.save.write(activeSave.data) === true);
const activeRaw = store2.get(core.save.key);
const demoPlay = demoState();
tickMs(demoPlay, 7000);
check('demo session ends with a claim', core.claimGolden(demoPlay).ok === true);
if (demoPlay.mode !== 'demo' && !demoPlay.ended) core.save.write(demoPlay.data);
eq('DEMO cannot write/modify the active save', store2.get(core.save.key), activeRaw);
const activeReloaded = core.save.load();
eq('active save still CONTINUE-able after DEMO', activeReloaded && [activeReloaded.foil, activeReloaded.challenge, activeReloaded.tray.chocolates, activeReloaded.tearPad.wrapped, JSON.stringify(activeReloaded.openCrates), pile.pileCount(activeReloaded, 2)], [77, 2, 9, 4, '[0]', 9]);
eq('DEMO fixture state untouched by the demo session', JSON.stringify(TUNING.demo.state), demoSnapshot);
store2.clear();
delete globalThis.localStorage;

// --------------------------------------------------------------------- //
setGroup('sugar-gloves-derived');
const d0 = fresh();
const dsugar = heapSetup();
const sugarState = dsugar.state;
const sugarPick = pile.pickPile(sugarState, dsugar.slot, 0, 1);
pile.placePickedOnPad(sugarState, sugarPick.picked);
pile.unwrapFromPad(sugarState, sugarState.data.tearPad.slots[0]);
const eaten = pile.eatFromTray(sugarState);
ok('eat a bare chocolate', eaten);
near('Sugar Rush action multiplier 1.6', core.derived(sugarState).actionTimeMult, 1 / 1.6);
near('actionDuration under Sugar Rush', core.actionDuration(sugarState, 640), 400);
tickMs(sugarState, TUNING.sugarRushMs);
eq('Sugar Rush expires after 120 s', sugarState.data.sugarRushMsLeft, 0);
check('sugarEnd event', eventsOf(sugarState, 'sugarEnd').length === 1);
const glovesState = heapSetup();
glovesState.state.data.nodes = ['t1-gloves'];
near('gloves animation multiplier 0.6', core.derived(glovesState.state).animTimeMult, 0.6);
near('actionDuration with gloves', core.actionDuration(glovesState.state, 600), 360);
const combo = heapSetup();
combo.state.data.nodes = ['t1-gloves'];
combo.state.data.sugarRushMsLeft = 1000;
near('actionDuration gloves + Sugar Rush', core.actionDuration(combo.state, 600), 360 / 1.6);
const sugarTray = heapSetup();
const sugarTray2 = sugarTray.state;
const stPick = pile.pickPile(sugarTray2, sugarTray.slot, 0, 1);
pile.placePickedOnPad(sugarTray2, stPick.picked);
pile.unwrapFromPad(sugarTray2, sugarTray2.data.tearPad.slots[0]);
pile.eatFromTray(sugarTray2);
bad('eat during sugar rush -> sugarActive', pile.eatFromTray(sugarTray2), 'sugarActive');
const magnetState = fresh();
magnetState.data.nodes = ['t3-magnet'];
eq('derived checkRate with magnet', core.derived(magnetState).checkRate, 10.5);
const unlocked = fresh();
unlocked.data.challenge = 2;
eq('derived column unlocks', [core.derived(unlocked).t1Unlocked, core.derived(unlocked).t2Unlocked, core.derived(unlocked).t3Unlocked], [true, true, false]);

// --------------------------------------------------------------------- //
setGroup('recycle-eat-v4');
const rc = heapSetup();
const rcState = rc.state;
const rcPick = pile.pickPile(rcState, rc.slot, 0, 6);
pile.unwrapPickedToTray(rcState, rcPick.picked);
const recycled = pile.recycleTray(rcState);
ok('recycle bare tray', recycled);
eq('recycle pays 1:1 FOIL and C1 progress', [recycled.count, rcState.data.foil, rcState.data.chocolatesRecycled, rcState.data.tray.chocolates], [6, 6, 6, 0]);
check('recycle does not increment cratesOpened', rcState.data.cratesOpened === 0);
check('recycle event', eventsOf(rcState, 'recycle').length === 1 && eventsOf(rcState, 'recycle')[0].count === 6);
bad('recycle an empty tray -> trayEmpty', pile.recycleTray(rcState), 'trayEmpty');
const padOnly = heapSetup();
const poPick = pile.pickPile(padOnly.state, padOnly.slot, 0, 6);
pile.placePickedOnPad(padOnly.state, poPick.picked);
bad('pressing with only wrapped pad chocolates -> trayEmpty', pile.recycleTray(padOnly.state), 'trayEmpty');
check('wrapped chocolates stay on the pad when pressing', pile.padCount(padOnly.state) === 6 && padOnly.state.data.foil === 0);
eq('total drops by the recycled bare chocolates', pile.totalChocolates(rcState), 23994);

// --------------------------------------------------------------------- //
closeGroup();
console.log('RESULT pass=' + pass + ' fail=' + fail);
process.exit(fail === 0 ? 0 : 1);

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


def print_checks(title: str, checks: list[tuple[str, bool, str]], verbose: bool) -> tuple[int, int]:
    passed = sum(1 for _, cond, _ in checks if cond)
    failed = len(checks) - passed
    print(f"[core_test] {title}: {passed} pass / {failed} fail")
    for name, cond, detail in checks:
        if cond and verbose:
            print(f"  PASS {name}")
        elif not cond:
            suffix = f" :: {detail}" if detail else ""
            print(f"  FAIL {name}{suffix}")
    return passed, failed


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Run the v0.7.2 core rules test suite (Python + Node).")
    parser.add_argument("--node", default=None, help="path to the Node executable (default: found on PATH)")
    parser.add_argument("--verbose", action="store_true", help="print every passing check")
    args = parser.parse_args(argv)

    if not TUNING_PATH.exists():
        print(f"[core_test] ERROR: missing {TUNING_PATH}", file=sys.stderr)
        return 1
    tuning = json.loads(TUNING_PATH.read_text(encoding="utf-8"))

    checks = build_tuning_checks(tuning) + build_core_scan_checks() + build_integration_checks()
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
        print("[core_test] PASS - v0.7.2 core rules match the frozen interface contract")
        return 0
    print("[core_test] FAIL - see failing checks above", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
