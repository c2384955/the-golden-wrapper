#!/usr/bin/env python3
"""Core rules test runner for THE GOLDEN WRAPPER (v0.7.7 / save v6).

Standard library only on the Python side. It loads `src/tuning.json`, checks the
frozen v0.7.7 tuning contract, then writes a Node harness to
`.tmp/core_test/run.js`, executes it with the local Node (>= 18) against the real
`src/core/*.js` sources and parses the assertion report.

Coverage (v0.7.7, docs/19 §4/§5.2 + docs/20 §2/§4, on top of the docs/16 rules):
  * tuning v6: 11 nodes / frozen costs+requires+unlock, challenge2Nodes, 7.4 m
    table layout, short-belt conveyor schema, work triangle / detector / golden
    spot, crate 1.20x0.82x0.50 + chocolateBox lidH 0.028, tray capacity 72,
    detector carry/stow timings, v6 timings, DEMO v6, v6 sim; removed
    autoRates/autoMultipliers/checkPiecesPerSec/golden blocks.
  * tray 72: TRAY_CAPACITY/trayHome/derived/pile namespace 72, normalize clamp
    0-72 (an old 24-count save is preserved), placeChocolates/unwrapHeld full
    tray bounds.
  * autoDepositHeldBare: locked/handEmpty/golden/trayFull refusals, every bare
    hand chocolate moves in one call with no FOIL/counter change, wrapped pieces
    and boxes stay in hand, conservation, chocolatesPlaced {target:"tray",
    auto:true} + frozen onPlaceChocolates hook arguments.
  * v0.7.7 autoUnwrapStackPiece (docs/20 §2.1/§2.3): wrapped-only heap unwrap,
    goldenBit refusal with zero mutation, output merge / new bare stack at the
    original table-box slot position / tray fallback, outputFull leaves the state
    untouched, +1 FOIL + chocolatesUnwrapped with no manual-counter change,
    conservation, emptied heap removed, autoUnwrapPiece event carries the
    heap-top `from` point; the automatic line pours the box first (stage 2
    pour -> unwrap job, an old {stage:2,slot} job is read as "pour").
  * save v6 canonical fields (21), SAVE_VERSION=6, accepted versions 1-6,
    STATE_FIELDS order, localStorage round-trip, unstarted/unknown rejection.
  * v1-v5 -> v6 migration: node remap (conveyor/winder/chute -> auto nodes),
    pulley+secondline refund 128, old T3 -> t3-detector + excess refund, old C3
    -> revealed/pending golden, tray dock/off-table -> home, table/stacks gain
    auto:false, pry/openCrates kept, counters from chocolatesRecycled, old
    tablePiles/tearPad/openTableBox/v1 conversions, conservation.
  * 2 FOIL economy: manual unwrap +1 (+2 double), export +1, auto unwrap +1,
    free taste +0.5, no passive production, counters manualUnwrapped /
    chocolatesUnwrapped / chocolatesExported / cratesCleared vs cratesOpened.
  * automation primitives: autoTakeBoxToTable (open without cratesOpened, real
    inventory, last box), autoUnwrapPiece (bare-stack/tray priority, golden
    protection, 0-removal), autoExportPiece (bare stack/tray only, golden
    protection), exportTray (one-shot, +1/block), boxesRemainingInWorld.
  * golden hooks: normalize called at the end of normalizeData and its result
    used; frozen hook calls (onCrateOpened/onTakeBox/onTakeTableBox/onPlaceBox/
    onPourBox/onPick/onPlaceChocolates/onUnwrapHeld) with the frozen arguments;
    hooks absent -> safe fallback (migration golden mapping, no throw).
  * challenges C1 manual 15 / C2 3 auto nodes / C3 golden progress; the
    golden.onChallengeThree hook fires exactly once on entering C3.
  * conservation fuzz: 1000 random v6 operations keep
    totalChocolates + chocolatesExported + eaten === 24,000 and
    foil === chocolatesUnwrapped + chocolatesExported (no double/free-taste).

Integration checks for core/golden.js / core/automation.js / core/economy.js run
only when those modules are present and load cleanly; otherwise they are
reported as SKIP (other owners are still landing them) and do not fake a PASS.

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
CORE_FILES = ("state.js", "challenges.js", "save.js", "select.js")

FORBIDDEN_CORE = (
    (r"\bTHREE\s*\.", "THREE"),
    (r"\bdocument\s*\.", "document"),
    (r"\bwindow\s*\.", "window"),
    (r"\bfetch\s*\(", "fetch"),
)

# v0.7.4 frozen 11-node tree (docs/16 §5): id -> (column, cost, requires, unlock)
EXPECTED_NODES = {
    "t1-crowbar": ("tools", 12, [], 1),
    "t1-tray": ("tools", 12, [], 1),
    "t1-stack1": ("tools", 18, [], 2),
    "t1-stack2": ("tools", 45, ["t1-stack1"], 2),
    "t1-stack3": ("tools", 90, ["t1-stack2"], 2),
    "t2-auto-pry": ("machines", 30, [], 2),
    "t2-auto-unwrap": ("machines", 50, ["t2-auto-pry"], 2),
    "t2-auto-export": ("machines", 76, ["t2-auto-unwrap"], 2),
    "t2-double": ("machines", 40, [], 2),
    "t2-free-taste": ("machines", 60, [], 2),
    "t3-detector": ("detectors", 80, [], 3),
}

C2_MIN_COST = 30 + 50 + 76  # auto-pry + auto-unwrap + auto-export = 156

EXPECTED_TIMINGS = {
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
    "holdPourMs": 700,
    "trayPourMs": 1400,
    "conveyorOpenMs": 450,
    "conveyorRunMs": 900,
    "conveyorCloseMs": 350,
    "emptyBoxFadeMs": 500,
    "autoStage1Ms": 3000,
    "autoUnwrapMs": 380,
    "autoExportMs": 420,
    "autoFlyMs": 300,
    "goldenRevealMs": 380,
    "goldenViewMs": 1500,
    "detectorCarryMs": 240,
    "detectorStowMs": 220,
    "openCrateSettleMs": 320,
    "goldenSlowMs": 700,
    "goldenSlowScale": 0.35,
    "eatMs": 500,
    "buyMs": 375,
}

REMOVED_TUNING_KEYS = (
    "autoRates",
    "autoMultipliers",
    "checkPiecesPerSec",
    "magnetCheckPiecesPerSec",
    "golden",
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

    # ------------------------------------------------------------- versions #
    add("tuning.version == 6", get("version") == 6, get("version"))
    add("tuning.save.version == 6", get("save.version") == 6, get("save.version"))
    add("tuning.save.intervalMs == 3000", get("save.intervalMs") == 3000, get("save.intervalMs"))

    # ------------------------------------------------------------ challenges #
    add("challenge1Bars == 15", get("challenge1Bars") == 15, get("challenge1Bars"))
    add("challenge1UnlockChallenge == 2", get("challenge1UnlockChallenge") == 2)
    add("challenge2UnlockChallenge == 3", get("challenge2UnlockChallenge") == 3)
    add(
        "challenge2Nodes == 3 magic nodes",
        get("challenge2Nodes") == ["t2-auto-pry", "t2-auto-unwrap", "t2-auto-export"],
        get("challenge2Nodes"),
    )

    # --------------------------------------------------------------- economy #
    add("sugarRushMs == 120000", get("sugarRushMs") == 120000)
    add("sugarActionMult == 1.6", abs(float(get("sugarActionMult", 0)) - 1.6) < 1e-12)
    add("sugarAutoMult == 1.25", abs(float(get("sugarAutoMult", 0)) - 1.25) < 1e-12)
    for key in REMOVED_TUNING_KEYS:
        add(f"tuning removed v0.7.3 key {key}", key not in tuning, get(key))

    # ------------------------------------------------------------ tech tree #
    nodes = get("nodes", [])
    add("exactly 11 tech nodes", len(nodes) == 11, len(nodes))
    by_id = {node.get("id"): node for node in nodes if isinstance(node, dict)}
    add("11 unique node ids", len(by_id) == 11, len(by_id))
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
    old_machine_ids = (
        "t2-conveyor",
        "t2-winder",
        "t2-chute",
        "t2-pulley",
        "t2-secondline",
        "t3-magnet",
        "t3-ratchet",
        "t3-xray",
        "t3-goldentongs",
        "t1-stack",
        "t1-tongs",
        "t1-peeler",
        "t1-gloves",
    )
    add("old v0.7.3 nodes removed", all(nid not in by_id for nid in old_machine_ids))
    path_cost = sum(by_id[nid]["cost"] for nid in EXPECTED_NODES if nid.startswith("t2-auto"))
    add(f"challenge 2 minimum cost == {C2_MIN_COST}", path_cost == C2_MIN_COST, path_cost)
    add("tools column has 5 nodes", sum(1 for n in nodes if n.get("column") == "tools") == 5)
    add("machines column has 5 nodes", sum(1 for n in nodes if n.get("column") == "machines") == 5)
    add("detectors column has 1 node", sum(1 for n in nodes if n.get("column") == "detectors") == 1)

    # --------------------------------------------------------------- layout #
    add("layout.room 15x10x5", get("layout.room") == {"width": 15.0, "depth": 10.0, "height": 5.0}, get("layout.room"))
    table = get("layout.table", {})
    add(
        "layout.table length 7.4 / width 1.6 / topY 0.95 / legHeight 0.9",
        table.get("length") == 7.4
        and table.get("width") == 1.6
        and table.get("topY") == 0.95
        and table.get("legHeight") == 0.9,
        table,
    )
    add("layout.table center (0.4,0.6)", table.get("center") == {"x": 0.4, "z": 0.6}, table.get("center"))
    slots = table.get("boxSlots") or []
    add("layout.table 5 boxSlots", len(slots) == 5, len(slots))
    add(
        "layout.table boxSlots x right->left flow order",
        [round(float(slot.get("x", 0)), 2) for slot in slots] == [-2.65, -1.60, -0.55, 0.50, 1.55],
        slots,
    )
    add("layout.table boxSlots z == 0.95", all(abs(float(slot.get("z", 0)) - 0.95) < 1e-9 for slot in slots))
    add("layout.table pileOffset z == -0.50", table.get("pileOffset") == {"z": -0.50}, table.get("pileOffset"))
    add("layout.table tray home (3.35,0.45) capacity 72", table.get("tray") == {"x": 3.35, "z": 0.45, "capacity": 72}, table.get("tray"))
    conveyor = get("layout.conveyor", {})
    add(
        "layout.conveyor short belt 6.3-7.5 / 0.56 / 0.98",
        conveyor.get("belt") == {"minX": 6.3, "maxX": 7.5, "width": 0.56, "topY": 0.98},
        conveyor.get("belt"),
    )
    add("layout.conveyor pour (6.9,0.6)", conveyor.get("pour") == {"x": 6.9, "z": 0.6}, conveyor.get("pour"))
    add(
        "layout.conveyor hatch east wall 1.2x0.95",
        conveyor.get("hatch") == {"wall": "east", "x": 7.49, "y": 1.45, "z": 0.60, "width": 1.2, "height": 0.95},
        conveyor.get("hatch"),
    )
    add("layout.conveyor old dock keys removed", all(key not in conveyor for key in ("x", "z", "dock")), conveyor)
    add("layout.workTriangle (1.8,-0.5)", get("layout.workTriangle") == {"x": 1.8, "z": -0.5}, get("layout.workTriangle"))
    add("layout.detector (2.65,0.15)", get("layout.detector") == {"x": 2.65, "z": 0.15}, get("layout.detector"))
    add("layout.goldenSpot (2.0,0.2)", get("layout.goldenSpot") == {"x": 2.0, "z": 0.2}, get("layout.goldenSpot"))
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
    add(
        "layout.anchors.techBoard",
        anchors.get("techBoard")
        == {"x": 1.6, "y": 2.6, "z": 4.995, "rotationY": math.pi, "width": 2.4, "height": 1.6},
        anchors.get("techBoard"),
    )
    add(
        "layout.anchors.noticeBoard",
        anchors.get("noticeBoard") == {"x": 6.4, "y": 1.9, "z": -4.995, "rotationY": 0, "width": 1.3, "height": 0.9},
        anchors.get("noticeBoard"),
    )

    # ---------------------------------------------------------- dimensions #
    add("crate 1.20x0.82x0.50", get("crate") == {"w": 1.20, "h": 0.82, "d": 0.50}, get("crate"))
    add(
        "chocolateBox 0.572x0.35x0.222 + lidH 0.028",
        get("chocolateBox") == {"w": 0.572, "h": 0.35, "d": 0.222, "lidH": 0.028},
        get("chocolateBox"),
    )
    add("chocolate 0.18x0.032x0.095", get("chocolate") == {"w": 0.18, "h": 0.032, "d": 0.095}, get("chocolate"))
    add(
        "wrappedChocolate 0.182x0.034x0.097",
        get("wrappedChocolate") == {"w": 0.182, "h": 0.034, "d": 0.097},
        get("wrappedChocolate"),
    )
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
    add("timings v0.7.7 frozen keys+costs", timings == EXPECTED_TIMINGS, timings)
    add("no trayDockMs timing", "trayDockMs" not in timings)
    add("no dock timing remnants", "conveyorDepositMs" not in timings and "glovesMult" not in timings)

    # ----------------------------------------------------------------- sim #
    add("sim.pryNeeded 4", get("sim.pryNeeded") == 4)
    add("sim.pryCrowbarNeeded 1", get("sim.pryCrowbarNeeded") == 1)
    add("sim.holdUnwrapMs 700", get("sim.holdUnwrapMs") == 700)
    add("sim.holdPourMs 700", get("sim.holdPourMs") == 700)
    add("sim.pourMs 1400", get("sim.pourMs") == 1400)
    add("sim.autoStage1Ms 3000", get("sim.autoStage1Ms") == 3000)
    add("sim.autoUnwrapMs 380", get("sim.autoUnwrapMs") == 380)
    add("sim.autoExportMs 420", get("sim.autoExportMs") == 420)
    add("sim.trayUnlockCost 12", get("sim.trayUnlockCost") == 12)
    add("sim.runsPerProfile 1000", get("sim.runsPerProfile") == 1000)
    add("sim.seeds [1,2,3]", get("sim.seeds") == [1, 2, 3])
    add("sim removed dock keys", "trayDockMs" not in get("sim", {}) and "conveyorDepositMs" not in get("sim", {}))
    profiles = get("sim.profiles", {})
    add("sim profiles slow/normal/fast", set(profiles.keys()) == {"slow", "normal", "fast"}, list(profiles.keys()))
    for name, interval in (("slow", 2000), ("normal", 1200), ("fast", 700)):
        add(f"sim.profiles.{name}.actionIntervalMs == {interval}", profiles.get(name, {}).get("actionIntervalMs") == interval)

    # ---------------------------------------------------------------- demo #
    demo = get("demo.state", {})
    add("demo.state.version == 6", demo.get("version") == 6, demo.get("version"))
    add("demo.state 11 nodes", sorted(demo.get("nodes") or []) == sorted(EXPECTED_NODES.keys()), demo.get("nodes"))
    add(
        "demo.state 2 FOIL counts",
        (
            demo.get("manualUnwrapped"),
            demo.get("chocolatesUnwrapped"),
            demo.get("chocolatesExported"),
            demo.get("cratesOpened"),
            demo.get("cratesCleared"),
        )
        == (96, 96, 96, 3, 3),
        [demo.get("manualUnwrapped"), demo.get("chocolatesUnwrapped"), demo.get("chocolatesExported")],
    )
    add("demo.state started true / foil 80", demo.get("started") is True and demo.get("foil") == 80)
    add("demo.state challenge 3", demo.get("challenge") == 3)
    add("demo.state golden null (reveal after 6 s)", demo.get("golden") is None, demo.get("golden"))
    add("demo.state automation canonical", demo.get("automation") == {"jobs": [], "reservations": []}, demo.get("automation"))
    stacks = demo.get("stacks") or []
    add(
        "demo.state stacks: 2 fixed + 1 free",
        len(stacks) == 3 and len([s for s in stacks if s.get("slot") in (1, 2)]) == 2 and len([s for s in stacks if s.get("slot") == -1]) == 1,
        stacks,
    )
    add(
        "demo.state stacks auto:false",
        all(s.get("auto") is False for s in stacks),
        stacks,
    )
    add("demo.state free stack bare", [s for s in stacks if s.get("slot") == -1][0].get("wrapped") is False)
    add("demo.state tray 18 at home", demo.get("tray") == {"x": 3.35, "z": 0.45, "chocolates": 18}, demo.get("tray"))
    add("demo.state pry {}", demo.get("pry") == {})
    add(
        "demo.state no removed fields",
        all(k not in demo for k in ("chocolatesRecycled", "huntPieces", "huntGolden", "tablePiles", "tearPad", "openTableBox")),
    )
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
    "recycleTray",
    "trayDocked",
    "conveyorDock",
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
            exported = f"GW.core.{api} =" in state_scan or f".{api} = " in state_scan
            checks.append((f"state.js deleted v0.7.3 API {api}", not exported, api))
        checks.append(("state.js defines SAVE_VERSION = 6", "const SAVE_VERSION = 6;" in state_scan))
        for api in (
            "takeTableBox",
            "autoTakeBoxToTable",
            "autoUnwrapPiece",
            "autoUnwrapStackPiece",
            "autoExportPiece",
            "exportTray",
            "boxesRemainingInWorld",
            "autoDepositHeldBare",
            "conveyorBelt",
            "conveyorPour",
            "workTriangle",
            "detectorSpot",
            "goldenSpot",
        ):
            checks.append((f"state.js defines {api}", f"function {api}(" in state_scan and f"GW.core.{api} = {api}" in state_scan))
        checks.append(("state.js defines unwrapHeld", "GW.core.unwrapHeld = unwrapHeld" in state_scan))
        checks.append(("state.js defines depositHeldChocolates", "GW.core.depositHeldChocolates = depositHeldChocolates" in state_scan))
        checks.append(("state.js defines stacks namespace", "GW.core.stacks = {" in state_scan))
        checks.append(("state.js defines hand namespace", "GW.core.hand = {" in state_scan))
        checks.append(("state.js defines tray namespace", "GW.core.tray = {" in state_scan))
        checks.append(("state.js has no autoRates", "autoRates" not in state_scan))
        checks.append(("state.js has no passive hunt path", "huntTick" not in state_scan and "spawnGoldenIfSafe" not in state_scan))
        checks.append(("state.js calls golden hooks guarded", "GW.core.golden" in state_scan and "typeof golden[name] !== \"function\"" in state_scan))
        checks.append(("state.js calls automation.normalize", "GW.core.automation" in state_scan and "normalizeAutomationField" in state_scan))
        checks.append(("state.js totalChocolates counts revealed golden", 'state === "revealed"' in state_scan and "total += 1" in state_scan))
        checks.append(("state.js has 2 FOIL doubles", "DOUBLE_NODE" in state_scan and "perPiece" in state_scan))
        checks.append(("state.js free taste 0.5", "0.5" in state_scan and "FREE_TASTE_NODE" in state_scan))
        for legacy in ("t2-conveyor", "t2-winder", "t2-chute", "t2-pulley", "t2-secondline"):
            checks.append((f"state.js migrates legacy node {legacy}", legacy in state_scan))
        checks.append(("state.js legacy refunds 51+77", "51" in state_scan and "77" in state_scan and "LEGACY_REFUND_NODES" in state_scan))
    save_path = CORE_DIR / "save.js"
    if save_path.exists():
        save_scan = strip_source_comments(save_path.read_text(encoding="utf-8"))
        checks.append(("save.js accepts versions 1-6", "const ACCEPTED_VERSIONS = [1, 2, 3, 4, 5, 6];" in save_scan))
    challenges_path = CORE_DIR / "challenges.js"
    if challenges_path.exists():
        challenge_scan = strip_source_comments(challenges_path.read_text(encoding="utf-8"))
        checks.append(("challenges.js C1 uses manualUnwrapped", "manualUnwrapped" in challenge_scan))
        checks.append(("challenges.js C2 uses challenge2Nodes", "challenge2Nodes" in challenge_scan))
        checks.append(("challenges.js calls golden.onChallengeThree", "onChallengeThree" in challenge_scan))
        checks.append(("challenges.js does not use chocolatesRecycled/hunt", "chocolatesRecycled" not in challenge_scan and "huntGolden" not in challenge_scan))
    select_path = CORE_DIR / "select.js"
    if select_path.exists():
        select_scan = strip_source_comments(select_path.read_text(encoding="utf-8"))
        checks.append(("core/select.js exposes classify", "classify" in select_scan))
        checks.append(("core/select.js exposes pick", "pick" in select_scan))
        checks.append(("core/select.js has no THREE", "THREE" not in select_scan))
        checks.append(("core/select.js has table-stack", '"table-stack"' in select_scan))
        checks.append(("core/select.js has short-belt conveyor", '"conveyor"' in select_scan))
        checks.append(("core/select.js has detector target", '"detector"' in select_scan))
        checks.append(("core/select.js golden only when revealed", "goldenRevealed" in select_scan and 'state === "revealed"' in select_scan))
        checks.append(("core/select.js has shell lookahead", "shellLookaheadIndex" in select_scan))
        checks.append(("core/select.js has table-box pour action", 'setTarget(result, "pour")' in select_scan))
        for gone in ('"tear-pad"', '"wrapped-chocolate"', '"press"', '"pile-chocolate"'):
            checks.append((f"core/select.js removed v0.7.2 type {gone}", gone not in select_scan))
        for stale in ("trayDocked", "recycleTray", "conveyorDock"):
            checks.append((f"core/select.js has no {stale}", stale not in select_scan, stale))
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

const memoryStore = Object.create(null);
globalThis.localStorage = {
  getItem(key) { return Object.prototype.hasOwnProperty.call(memoryStore, key) ? memoryStore[key] : null; },
  setItem(key, value) { memoryStore[key] = String(value); },
  removeItem(key) { delete memoryStore[key]; },
};

globalThis.GW = { TUNING: TUNING, COPY: COPY };
const MODULE_ORDER = ['state.js', 'golden.js', 'automation.js', 'economy.js', 'challenges.js', 'save.js', 'select.js'];
const loaded = {};
const loadErrors = {};
for (const name of MODULE_ORDER) {
  const file = path.join(CORE, name);
  if (!fs.existsSync(file)) { loaded[name] = false; continue; }
  try {
    vm.runInThisContext(fs.readFileSync(file, 'utf8'), { filename: 'src/core/' + name });
    loaded[name] = true;
  } catch (error) {
    loaded[name] = false;
    loadErrors[name] = String(error && error.message ? error.message : error);
  }
}
const core = GW.core;
const select = core.select;
const TRAY_CAP = TUNING.layout.table.tray.capacity;
const HEAP_BITS = 60;
const HEX_LEN = 15;
const BODY_HALF_W = 1.14 / 2;
const BODY_HALF_D = 0.44 / 2;
const PILE_LENGTH_JS = 50;

const realGoldenModule = GW.core.golden;
const realAutomationModule = GW.core.automation;
const economySource = (function () {
  try { return fs.readFileSync(path.join(CORE, 'economy.js'), 'utf8'); } catch (error) { return ''; }
})();
const economyV6 = loaded['economy.js'] && typeof core.claimGolden === 'function'
  && economySource.indexOf('manualUnwrapped') >= 0 && economySource.indexOf('golden') >= 0;

// Unit coverage runs against the pure state/challenges/save/select rules; the
// real golden/automation modules are detached so their async development cannot
// make these deterministic checks flaky. The frozen-interface integration group
// re-attaches them at the end.
if (realGoldenModule) delete GW.core.golden;
if (realAutomationModule) delete GW.core.automation;

let pass = 0;
let fail = 0;
let skip = 0;
let group = '';
let groupPass = 0;
let groupFail = 0;
let groupSkip = 0;
function closeGroup() {
  if (group) console.log('GROUP ' + group + ' pass=' + groupPass + ' fail=' + groupFail + ' skip=' + groupSkip);
}
function setGroup(name) {
  closeGroup();
  group = name;
  groupPass = 0;
  groupFail = 0;
  groupSkip = 0;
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
function skipped(name, why) {
  skip += 1;
  groupSkip += 1;
  console.log('SKIP ' + group + ' :: ' + name + ' :: ' + (why || 'module not ready'));
}
function fresh(options) {
  return core.createState(Object.assign({ mode: 'new', rng: function () { return 0.999999; } }, options || {}));
}
function demoState() {
  return core.createState({ mode: 'demo', rng: function () { return 0.5; } });
}
function eventsOf(state, type) {
  return (state.events || []).filter(function (event) { return event && event.type === type; });
}
function eventNames(state) {
  return (state.events || []).map(function (event) { return event && event.type; });
}
function pileSum(data) { return data.pile.reduce(function (sum, value) { return sum + value; }, 0); }
function hexOk(bits) { return typeof bits === 'string' && /^[0-9a-f]{15}$/.test(bits); }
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
function setFoil(state, amount) { state.data.foil = amount; }
function pryOpen(state, crateIndex) {
  let result = null;
  for (let i = 0; i < 4; i += 1) result = core.pryCrate(state, crateIndex);
  return result;
}
function boxOnTable(state, crateIndex, slot) {
  const crate = crateIndex === undefined ? 0 : crateIndex;
  pryOpen(state, crate);
  const take = core.takeBox(state, crate);
  if (!take.ok) return take;
  const target = slot === undefined ? core.freeSlot(state) : slot;
  if (target === null || target === undefined) return { ok: false, reason: 'tableFull' };
  return core.placeBox(state, target);
}
function heapSetup(options) {
  const state = fresh(options);
  const box = boxOnTable(state, 0);
  if (!box.ok) return { state: state, slot: -1, stackId: -1, setup: box };
  const pour = core.pourBox(state, box.slot);
  return { state: state, slot: box.slot, stackId: pour.stackId, setup: pour };
}
function stackRecord(state, stackId) { return (state.data.stacks || [])[stackId] || null; }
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
  const raw = Object.assign({ slot: -1, x: 2.4, z: 0.45, seed: 1234, wrapped: true }, record);
  state.data.stacks = (state.data.stacks || []).concat([raw]);
  state.data.stacks.sort(function (left, right) {
    const lf = left.slot >= 0 ? 0 : 1;
    const rf = right.slot >= 0 ? 0 : 1;
    if (lf !== rf) return lf - rf;
    if (lf === 0) return left.slot - right.slot;
    if (left.x !== right.x) return left.x - right.x;
    return left.z - right.z;
  });
  return state.data.stacks.indexOf(raw);
}
// Attach a spy golden hook namespace; restore() puts back whatever was there.
function spyGolden(methods, impl) {
  const saved = GW.core.golden;
  const calls = [];
  const stub = {};
  for (const method of methods) {
    stub[method] = function () {
      const args = Array.prototype.slice.call(arguments);
      calls.push({ name: method, args: args });
      if (impl && typeof impl[method] === 'function') return impl[method].apply(null, args);
      return undefined;
    };
  }
  GW.core.golden = stub;
  return {
    calls: calls,
    stub: stub,
    of: function (name) { return calls.filter(function (entry) { return entry.name === name; }); },
    restore: function () {
      if (saved === undefined) delete GW.core.golden;
      else GW.core.golden = saved;
    },
  };
}
function withoutGolden(fn) {
  const saved = GW.core.golden;
  delete GW.core.golden;
  try { return fn(); } finally { if (saved !== undefined) GW.core.golden = saved; }
}
function spyAutomation(methods, impl) {
  const saved = GW.core.automation;
  const calls = [];
  const stub = {};
  for (const method of methods) {
    stub[method] = function () {
      const args = Array.prototype.slice.call(arguments);
      calls.push({ name: method, args: args });
      if (impl && typeof impl[method] === 'function') return impl[method].apply(null, args);
      return undefined;
    };
  }
  GW.core.automation = stub;
  return {
    calls: calls,
    stub: stub,
    of: function (name) { return calls.filter(function (entry) { return entry.name === name; }); },
    restore: function () {
      if (saved === undefined) delete GW.core.automation;
      else GW.core.automation = saved;
    },
  };
}
function legacyTotal(raw) {
  if (!raw || typeof raw !== 'object') return 0;
  let total = 0;
  (raw.pile || []).forEach(function (boxes) { total += (Number(boxes) || 0) * 60; });
  (raw.hand || []).forEach(function (item) {
    if (!item) return;
    total += item.kind === 'chocolate' || item.chocolates === undefined ? 1 : Number(item.chocolates) || 0;
  });
  (raw.table || []).forEach(function (box) { if (box) total += Number(box.chocolates) || 0; });
  const piles = raw.tablePiles || [];
  for (let slot = 0; slot < 5; slot += 1) {
    const pile = piles[slot];
    if (!pile || typeof pile.remaining !== 'string') continue;
    total += core.stacks.popcount(pile.remaining);
  }
  (raw.stacks || []).forEach(function (stack) {
    if (stack && typeof stack.remaining === 'string') total += core.stacks.popcount(stack.remaining);
  });
  const pad = raw.tearPad || {};
  if (Array.isArray(pad.slots)) total += pad.slots.length;
  else total += Number(pad.wrapped) || 0;
  const tray = raw.tray;
  total += tray && typeof tray === 'object' ? Number(tray.chocolates) || 0 : Number(tray) || 0;
  const golden = raw.golden;
  if (golden && typeof golden === 'object' && golden.state === 'revealed') total += 1;
  return total;
}
function wholeTrayOnTable(data) {
  const tray = data.tray;
  if (!tray) return true;
  const rect = core.tableRect();
  return tray.x >= rect.minX + BODY_HALF_W - 1e-6 && tray.x <= rect.maxX - BODY_HALF_W + 1e-6
    && tray.z >= rect.minZ + BODY_HALF_D - 1e-6 && tray.z <= rect.maxZ - BODY_HALF_D + 1e-6;
}

// --------------------------------------------------------------------- //
setGroup('state-v6');
check('SAVE_VERSION is 6', core.SAVE_VERSION === 6, core.SAVE_VERSION);
check('tuning save.version matches SAVE_VERSION', TUNING.save.version === core.SAVE_VERSION);
eq('STATE_FIELDS has 21 entries', core.STATE_FIELDS.length, 21);
eq('STATE_FIELDS canonical v6 order', core.STATE_FIELDS, [
  'version', 'started', 'foil', 'manualUnwrapped', 'chocolatesUnwrapped',
  'chocolatesExported', 'cratesOpened', 'cratesCleared', 'nodes', 'challenge',
  'elapsedMs', 'sugarRushMsLeft', 'pile', 'openCrates', 'hand', 'table',
  'stacks', 'tray', 'pry', 'golden', 'automation',
]);
const s0 = fresh();
eq('fresh version 6', s0.data.version, 6);
eq('fresh counters', [s0.data.manualUnwrapped, s0.data.chocolatesUnwrapped, s0.data.chocolatesExported, s0.data.cratesOpened, s0.data.cratesCleared], [0, 0, 0, 0, 0]);
check('fresh golden null', s0.data.golden === null);
eq('fresh automation canonical', s0.data.automation, { jobs: [], reservations: [] });
check('fresh pile 50x8', s0.data.pile.length === 50 && s0.data.pile.every(function (v) { return v === 8; }));
eq('fresh hand/stacks/pry', [s0.data.hand, s0.data.stacks, s0.data.pry], [[], [], {}]);
check('fresh tray null (t1-tray unowned)', s0.data.tray === null);
eq('fresh table 5 nulls', s0.data.table, [null, null, null, null, null]);
eq('fresh openCrates', s0.data.openCrates, []);
check('fresh totalChocolates 24000', core.totalChocolates(s0) === 24000, core.totalChocolates(s0));
check('fresh boxesRemainingInWorld 400', core.boxesRemainingInWorld(s0) === 400, core.boxesRemainingInWorld(s0));
eq('removed legacy fields', [s0.data.chocolatesRecycled, s0.data.huntPieces, s0.data.huntGolden, s0.data.openCrate, s0.data.tablePiles, s0.data.tearPad], [undefined, undefined, undefined, undefined, undefined, undefined]);
check('normalizeData round-trips its own output', (function () {
  const again = core.normalizeData(s0.data);
  return !!again && again.version === 6 && stillEqual(again.pile, s0.data.pile);
})());
function stillEqual(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
for (const badPayload of [null, [], 'x', { version: 0 }, { version: 7 }, { version: 'nope' }, { version: 99 }]) {
  check('normalizeData rejects ' + JSON.stringify(badPayload), core.normalizeData(badPayload) === null);
}
check('freshData deep copies', core.freshData() !== core.freshData() && core.freshData().pile !== core.freshData().pile
  && core.freshData().stacks !== core.freshData().stacks && core.freshData().automation !== core.freshData().automation);
const info0 = core.derived(s0);
eq('derived fresh 2-FOIL counters', [info0.manualUnwrapped, info0.chocolatesUnwrapped, info0.chocolatesExported, info0.cratesCleared], [0, 0, 0, 0]);
eq('derived fresh golden/detector flags', [info0.goldenState, info0.goldenMode, info0.goldenRevealed, info0.detectorOwned, info0.doubleWrapper, info0.freeTaste], [null, null, false, false, false, false]);
eq('derived fresh automation canonical', info0.automation, { jobs: [], reservations: [] });
eq('derived removed v0.7.3 fields', [typeof info0.autoRate, typeof info0.autoRateEffective, typeof info0.checkRate, typeof info0.checkAutoCap, typeof info0.trayDocked], ['undefined', 'undefined', 'undefined', 'undefined', 'undefined']);
eq('derived fresh hand/tray/stack/table', [info0.handCapacity, info0.handCount, info0.handFree, info0.trayUnlocked, info0.trayCount, info0.stackCount, info0.tableCount], [1, 0, 1, false, 0, 0, 0]);
check('derived fresh canPry/crowbar/pryNeeded', info0.canPry === true && info0.crowbar === false && info0.pryNeeded === 4, info0.pryNeeded);
eq('derived fresh automationCount/boxesRemaining', [info0.automationCount, info0.boxesRemaining], [0, 400]);
for (const api of ['takeTableBox', 'autoTakeBoxToTable', 'autoUnwrapPiece', 'autoUnwrapStackPiece', 'autoExportPiece', 'exportTray', 'boxesRemainingInWorld', 'autoDepositHeldBare', 'conveyorBelt', 'conveyorPour', 'workTriangle', 'detectorSpot', 'goldenSpot', 'pryCrate', 'pryStatus', 'pickChocolate', 'pickTrayChocolate', 'placeChocolates', 'unwrapHeld', 'setTrayPosition', 'depositHeldChocolates', 'eatChocolate', 'takeBox', 'placeBox', 'pourBox', 'freeSlot', 'totalChocolates', 'openCrates', 'isExposed', 'exposedIndices', 'tableRect', 'boxSlots', 'trayHome']) {
  check('GW.core.' + api + ' exposed', typeof core[api] === 'function');
}
for (const gone of ['recycleTray', 'recycle', 'conveyorDock', 'trayDocked']) {
  check('GW.core.' + gone + ' removed', typeof core[gone] === 'undefined');
}
check('GW.core.tray.isDocked removed', typeof core.tray.isDocked === 'undefined');
for (const api of ['list', 'stackCount', 'stackBits']) check('GW.core.stacks.' + api + ' exposed', typeof core.stacks[api] === 'function');
for (const api of ['capacity', 'items', 'free']) check('GW.core.hand.' + api + ' exposed', typeof core.hand[api] === 'function');
for (const api of ['unlocked', 'trayCount', 'position']) check('GW.core.tray.' + api + ' exposed', typeof core.tray[api] === 'function');
eq('pryNeeded constants exposed', [core.PRY_NEEDED_BARE, core.PRY_NEEDED_CROWBAR], [4, 1]);
eq('auto node constants exposed', core.AUTO_NODES, ['t2-auto-pry', 't2-auto-unwrap', 't2-auto-export']);

// --------------------------------------------------------------------- //
setGroup('layout-v6');
eq('conveyorBelt short belt', core.conveyorBelt(), { minX: 6.3, maxX: 7.5, width: 0.56, topY: 0.98, z: 0.6 });
eq('conveyorPour point', core.conveyorPour(), { x: 6.9, z: 0.6 });
eq('workTriangle', core.workTriangle(), { x: 1.8, z: -0.5 });
eq('detectorSpot', core.detectorSpot(), { x: 2.65, z: 0.15 });
eq('goldenSpot', core.goldenSpot(), { x: 2.0, z: 0.2 });
const rect = core.tableRect();
near('tableRect.minX 7.4 m table', rect.minX, -3.3);
near('tableRect.maxX 7.4 m table', rect.maxX, 4.1);
near('tableRect.minZ', rect.minZ, -0.2);
near('tableRect.maxZ', rect.maxZ, 1.4);
eq('box slots', core.boxSlots().map(function (slot) { return [slot.index, slot.x, slot.z]; }), [[0, -2.65, 0.95], [1, -1.6, 0.95], [2, -0.55, 0.95], [3, 0.5, 0.95], [4, 1.55, 0.95]]);
near('pile z 0.45', core.pileZ(), 0.45);
eq('tray home', core.trayHome(), { x: 3.35, z: 0.45, capacity: 72 });
eq('tray capacity 72 everywhere', [TRAY_CAP, core.tray.capacity, core.pile.trayCapacity, core.derived(fresh()).trayCapacity], [72, 72, 72, 72]);
const lay = fresh();
giveTray(lay, 0);
ok('tray moves on the table', core.setTrayPosition(lay, 2.6, 0.45));
bad('old conveyor dock is not a tray destination any more', core.setTrayPosition(lay, 4.6, 0.6), 'outOfTable');
bad('short belt is not a data tray position', core.setTrayPosition(lay, 6.9, 0.6), 'outOfTable');
bad('tray cannot leave the table footprint', core.setTrayPosition(lay, 4.0, 0.45), 'outOfTable');
ok('tray can move off a slot region', core.setTrayPosition(lay, 3.35, 0.45));

// --------------------------------------------------------------------- //
setGroup('bits-helpers');
eq('heap 60 bits / 15 hex', [core.stacks.heapBits, core.stacks.fullBits(60).length], [60, 15]);
check('emptyBits is 15 zeros', core.stacks.emptyBits() === '000000000000000');
check('fullBits(1) = bit 0 only', core.stacks.fullBits(1) === '000000000000001');
check('fullBits(60) popcount 60', core.stacks.popcount(core.stacks.fullBits(60)) === 60);
check('hasBit boundaries', core.stacks.hasBit(core.stacks.fullBits(60), 0) === true && core.stacks.hasBit(core.stacks.fullBits(60), 59) === true && core.stacks.hasBit(core.stacks.fullBits(60), 60) === false);
check('stack capacity from tuning', core.stacks.capacity === 60 && core.stacks.maxFree === 8 && core.stacks.mergeRadius === 0.4 && core.stacks.fixedSlots === 5);

// --------------------------------------------------------------------- //
setGroup('pile-cells-exposure');
const cells = core.pile.cells();
check('cells() returns 50', cells.length === 50, cells.length);
check('cell 23 is t0 r3 c5', cells[23].t === 0 && cells[23].r === 3 && cells[23].c === 5);
check('cell 24 is t1 r1 c0', cells[24].t === 1 && cells[24].r === 1 && cells[24].c === 0);
check('cell 49 is t3 r3 c2', cells[49].t === 3 && cells[49].r === 3 && cells[49].c === 2);
eq('18 crates exposed initially', core.exposedIndices(s0).length, 18);
check('front bottom row exposed', core.isExposed(s0, 0) && core.isExposed(s0, 5));
check('interior crate 6 not exposed', core.isExposed(s0, 6) === false);

// --------------------------------------------------------------------- //
setGroup('pry-crate');
const p0 = fresh();
const r1 = core.pryCrate(p0, 0);
eq('bare pry 1', [r1.ok, r1.opened, r1.progress, r1.needed], [true, false, 1, 4]);
eq('pry progress stored', p0.data.pry, { '0': 1 });
const rOpen = (function () { core.pryCrate(p0, 0); core.pryCrate(p0, 0); return core.pryCrate(p0, 0); })();
check('bare pry 4 opens', rOpen.opened === true && rOpen.hits === 4);
eq('pry progress cleared', p0.data.pry, {});
eq('open crate recorded', core.openCrates(p0), [0]);
eq('crateOpened event', eventsOf(p0, 'crateOpened').length, 1);
bad('pry again on open crate', core.pryCrate(p0, 0), 'open');
bad('pry interior crate', core.pryCrate(fresh(), 6), 'notExposed');
bad('pry bad index', core.pryCrate(fresh(), -1), 'index');
const pc = fresh();
giveNodes(pc, ['t1-crowbar']);
const rc = core.pryCrate(pc, 0);
eq('crowbar opens in one hit', [rc.opened, rc.hits, rc.needed], [true, 1, 1]);
const pp = fresh(); core.pryCrate(pp, 0); core.pryCrate(pp, 0);
const reloaded = core.createState({ mode: 'new', data: pp.data, rng: function () { return 0.5; } });
eq('pry survives normalize/reload', reloaded.data.pry, { '0': 2 });
bad('pry empty crate', (function () { const state = fresh(); state.data.pile[0] = 0; return core.pryCrate(state, 0); })(), 'empty');

// --------------------------------------------------------------------- //
setGroup('box-flow');
const bf = fresh();
pryOpen(bf, 0);
ok('takeBox 1', core.takeBox(bf, 0));
bad('takeBox blocked by hand capacity', core.takeBox(bf, 0), 'handFull');
eq('hand box record shape', [bf.data.hand[0].kind, bf.data.hand[0].chocolates, bf.data.hand[0].auto, bf.data.hand[0].golden], ['box', 60, false, false]);
eq('boxTaken event', eventsOf(bf, 'boxTaken')[0].chocolates, 60);
eq('hand box counted by boxesRemainingInWorld (boxes are moved, not consumed)', core.boxesRemainingInWorld(bf), 400);
eq('hand box visible in the box flow', bf.data.hand.length, 1);
const bf2 = fresh();
pryOpen(bf2, 0);
for (let i = 0; i < 8; i += 1) { bf2.data.hand = []; core.takeBox(bf2, 0); }
check('crate empties after 8 manual boxes', bf2.data.pile[0] === 0);
eq('manual clear counts cratesOpened + cratesCleared', [bf2.data.cratesOpened, bf2.data.cratesCleared], [1, 1]);
eq('openCrates emptied removed', bf2.data.openCrates, []);
eq('crateEmptied event', eventsOf(bf2, 'crateEmptied').length, 1);
bad('takeBox from closed crate', core.takeBox(fresh(), 0), 'notOpen');
const bf3 = fresh();
pryOpen(bf3, 0);
core.takeBox(bf3, 0);
ok('placeBox places the box', core.placeBox(bf3, 2));
eq('table box record', [bf3.data.table[2].chocolates, bf3.data.table[2].open, bf3.data.table[2].auto], [60, false, false]);
bad('placeBox needs a box in hand', core.placeBox(fresh(), 0), 'handEmpty');
bad('placeBox occupied slot', core.placeBox((function () { const state = fresh(); pryOpen(state, 0); core.takeBox(state, 0); state.data.table[2] = { chocolates: 60, open: false, auto: false, golden: false }; return state; })(), 2), 'occupied');
const bf4 = fresh(); pryOpen(bf4, 0); core.takeBox(bf4, 0); core.placeBox(bf4, 0);
const pour = core.pourBox(bf4, 0);
check('pourBox creates fixed wrapped stack', pour.ok && pour.count === 60 && stackRecord(bf4, pour.stackId).wrapped === true && stackCount(bf4, pour.stackId) === 60);
eq('pour clears table slot', bf4.data.table[0], null);
check('fixed stack occupies the slot', core.freeSlot(bf4) !== 0);
bad('cannot pour an empty slot', core.pourBox(fresh(), 0), 'empty');
bad('cannot pour twice', core.pourBox(bf4, 0), 'empty');
check('pour keeps totalChocolates 24,000', core.totalChocolates(bf4) === 24000);
eq('boxPoured event', [eventsOf(bf4, 'boxPoured')[0].slot, eventsOf(bf4, 'boxPoured')[0].count], [0, 60]);

// --------------------------------------------------------------------- //
setGroup('take-table-box');
const tt = fresh();
pryOpen(tt, 0);
core.takeBox(tt, 0);
core.placeBox(tt, 1);
tt.data.table[1].auto = true;
tt.data.table[1].golden = true;
const taken = core.takeTableBox(tt, 1);
ok('takeTableBox moves a closed table box back to the hand', taken);
eq('takeTableBox preserves auto/golden markers', [taken.box.auto, taken.box.golden, tt.data.hand[0].auto, tt.data.hand[0].golden], [true, true, true, true]);
eq('takeTableBox clears the slot', tt.data.table[1], null);
eq('tableBoxTaken event', [eventsOf(tt, 'tableBoxTaken')[0].slot, eventsOf(tt, 'tableBoxTaken')[0].golden], [1, true]);
bad('takeTableBox on an empty slot', core.takeTableBox(fresh(), 1), 'empty');
bad('takeTableBox bad slot', core.takeTableBox(fresh(), 9), 'slot');
const ttFull = fresh();
giveHand(ttFull, [{ kind: 'box', chocolates: 60 }]);
ttFull.data.challenges = undefined;
ttFull.data.table[0] = { chocolates: 60, open: false, auto: false, golden: false };
bad('takeTableBox hand full', core.takeTableBox(ttFull, 0), 'handFull');
ok('placeBox returns the preserved table box', core.placeBox(tt, 1));
eq('round-tripped table box keeps markers', [tt.data.table[1].auto, tt.data.table[1].golden], [true, true]);

// --------------------------------------------------------------------- //
setGroup('auto-primitives');
const ap = fresh();
const at0 = core.autoTakeBoxToTable(ap, 0, 0);
ok('autoTakeBoxToTable opens and places a real box', at0);
eq('auto take result fields', [at0.slot, at0.crate, at0.chocolates, at0.boxesLeft, at0.opened], [0, 0, 60, 7, true]);
eq('auto take adds a crate to openCrates', ap.data.openCrates, [0]);
eq('auto take does not count cratesOpened', ap.data.cratesOpened, 0);
eq('auto table box flagged auto', [ap.data.table[0].chocolates, ap.data.table[0].auto, ap.data.table[0].open], [60, true, false]);
eq('auto take consumed one pile box', ap.data.pile[0], 7);
const at1 = core.autoTakeBoxToTable(ap, 0, 1);
check('second auto take reuses the open crate', !!at1 && at1.ok === true && at1.opened === false, at1);
bad('auto take interior crate rejected', core.autoTakeBoxToTable(ap, 6, 2), 'notExposed');
bad('auto take empty crate', (function () { const state = fresh(); state.data.pile[1] = 0; return core.autoTakeBoxToTable(state, 1, 0); })(), 'empty');
bad('auto take occupied slot', core.autoTakeBoxToTable(ap, 0, 0), 'occupied');
bad('auto take bad slot', core.autoTakeBoxToTable(ap, 0, 9), 'noSlot');
const apFull = fresh();
for (let slot = 0; slot < 5; slot += 1) apFull.data.table[slot] = { chocolates: 60, open: false, auto: false, golden: false };
bad('auto take table full', core.autoTakeBoxToTable(apFull, 0, undefined), 'tableFull');
const apLast = fresh();
apLast.data.pile = new Array(50).fill(0);
apLast.data.pile[0] = 1;
const lastTake = core.autoTakeBoxToTable(apLast, 0, 0);
ok('auto last box take', lastTake);
eq('auto clear counts cratesCleared only', [lastTake && lastTake.crateCleared, apLast.data.cratesOpened, apLast.data.cratesCleared, apLast.data.openCrates.length], [true, 0, 1, 0]);

// autoUnwrapPiece
const au = fresh();
core.autoTakeBoxToTable(au, 0, 0);
const piece = core.autoUnwrapPiece(au, 0);
ok('autoUnwrapPiece commits one piece', piece);
eq('auto unwind result', [piece.remaining, piece.output.kind, piece.foil, piece.completed], [59, 'stack', 1, false]);
eq('auto piece counters', [au.data.foil, au.data.chocolatesUnwrapped, au.data.manualUnwrapped], [1, 1, 0]);
const outStack = stackRecord(au, piece.output.stackId);
check('auto output stack is bare + auto at the pour point', outStack.wrapped === false && outStack.auto === true
  && Math.abs(outStack.x - TUNING.layout.table.boxSlots[0].x) < 1e-9 && Math.abs(outStack.z - 0.45) < 1e-9, outStack);
check('auto output stack lives on the table', core.stacks.list(au)[0].slot === -1);
const piece2 = core.autoUnwrapPiece(au, 0);
check('second auto piece merges the bare stack', piece2.ok && piece2.output.kind === 'stack' && piece2.output.stackId === piece.output.stackId
  && core.stacks.stackCount(au, piece.output.stackId) === 2, piece2);
eq('auto unwrap keeps conservation', core.totalChocolates(au), 24000);
const auGolden = fresh();
auGolden.data.table[0] = { chocolates: 60, open: false, auto: true, golden: true };
eq('auto unwrap protects a golden box', core.autoUnwrapPiece(auGolden, 0).reason, 'golden');
eq('golden box untouched', auGolden.data.table[0].chocolates, 60);
bad('auto unwrap empty slot', core.autoUnwrapPiece(fresh(), 0), 'empty');
bad('auto unwrap bad slot', core.autoUnwrapPiece(fresh(), 9), 'slot');
const auLast = fresh();
auLast.data.table[2] = { chocolates: 1, open: false, auto: true, golden: false };
const lastPiece = core.autoUnwrapPiece(auLast, 2);
check('auto unwrap removes the empty table box', lastPiece.ok && lastPiece.remaining === 0 && lastPiece.completed === true && auLast.data.table[2] === null);
// output priority: existing bare stack, then new stack, then tray, then outputFull
const auTray = fresh();
giveTray(auTray, 0);
auTray.data.table[0] = { chocolates: 60, open: false, auto: true, golden: false };
const trayPiece = core.autoUnwrapPiece(auTray, 0);
check('new bare stack wins over the tray', trayPiece.ok && trayPiece.output.kind === 'stack' && trayCount(auTray) === 0, trayPiece);
// block the pour point with the tray: falls through to tray
const auBlocked = fresh();
giveTray(auBlocked, 0, TUNING.layout.table.boxSlots[0].x, 0.45);
auBlocked.data.table[0] = { chocolates: 60, open: false, auto: true, golden: false };
const blockedPiece = core.autoUnwrapPiece(auBlocked, 0);
check('tray parked on the pour point redirects output to the tray', blockedPiece.ok && blockedPiece.output.kind === 'tray' && trayCount(auBlocked) === 1, blockedPiece);
// 8 full free stacks + no tray -> outputFull
const auFull = fresh();
for (let i = 0; i < 8; i += 1) auFull.data.stacks.push({ slot: -1, x: -2.5 + i * 0.3, z: 1.1, seed: i + 1, remaining: core.stacks.fullBits(60), wrapped: false, auto: false });
auFull.data.table[0] = { chocolates: 60, open: false, auto: true, golden: false };
eq('auto unwrap pauses when output is full', core.autoUnwrapPiece(auFull, 0).reason, 'outputFull');
eq('outputFull keeps the box', auFull.data.table[0].chocolates, 60);

// autoExportPiece / exportTray
const ae = fresh();
forgeStack(ae, { remaining: core.stacks.fullBits(2), wrapped: false });
const exp1 = core.autoExportPiece(ae, { kind: 'stack', stackId: 0 });
eq('autoExportPiece stack', [exp1.ok, exp1.foil, exp1.remaining, ae.data.chocolatesExported], [true, 1, 1, 1]);
const exp2 = core.autoExportPiece(ae, { kind: 'stack', stackId: 0 });
check('autoExportPiece empties and removes the stack', exp2.ok && exp2.remaining === 0 && exp2.emptied === true && ae.data.stacks.length === 0);
eq('auto export FOIL', [ae.data.foil, ae.data.chocolatesExported], [2, 2]);
bad('autoExportPiece empty stack', core.autoExportPiece(ae, { kind: 'stack', stackId: 0 }), 'source');
const aeWrapped = fresh();
forgeStack(aeWrapped, { remaining: core.stacks.fullBits(1), wrapped: true });
eq('autoExportPiece never exports wrapped stacks', core.autoExportPiece(aeWrapped, { kind: 'stack', stackId: 0 }).reason, 'wrapped');
const aeGolden = fresh();
forgeStack(aeGolden, { remaining: core.stacks.fullBits(2), wrapped: false, goldenBit: 1 });
eq('autoExportPiece protects a golden bare stack', core.autoExportPiece(aeGolden, { kind: 'stack', stackId: 0 }).reason, 'golden');
const aeTray = fresh();
giveTray(aeTray, 2);
const expTray1 = core.autoExportPiece(aeTray, { kind: 'tray' });
eq('autoExportPiece tray', [expTray1.ok, expTray1.remaining, trayCount(aeTray)], [true, 1, 1]);
ok('autoExportPiece second tray piece', core.autoExportPiece(aeTray, { kind: 'tray' }));
bad('autoExportPiece empty tray', core.autoExportPiece(aeTray, { kind: 'tray' }), 'empty');
bad('autoExportPiece locked tray', core.autoExportPiece(fresh(), { kind: 'tray' }), 'locked');
bad('autoExportPiece bad source', core.autoExportPiece(fresh(), { kind: 'nope' }), 'source');
const et = fresh();
giveTray(et, 3);
const exported = core.exportTray(et);
eq('exportTray one-shot', [exported.ok, exported.count, exported.foil, exported.exported], [true, 3, 3, 3]);
eq('exportTray counters + event', [et.data.chocolatesExported, trayCount(et), eventsOf(et, 'trayPour').length], [3, 0, 1]);
bad('exportTray empty', core.exportTray(et), 'trayEmpty');
bad('exportTray locked', core.exportTray(fresh()), 'locked');

// --------------------------------------------------------------------- //
setGroup('auto-unwrap-stack');
// v0.7.7 docs/20 §2.1/§2.3: the automatic line POURS a normal table box into a
// real fixed wrapped heap (the manual pourBox primitive) and then unwraps that
// heap top by top. Wrapped-only; a goldenBit heap is refused.
const aus = heapSetup();
check('heapSetup pours a fixed wrapped heap', !!(aus.setup && aus.setup.ok === true), aus.setup);
const ausState = aus.state;
const ausStackId = aus.stackId;
const BOX0 = TUNING.layout.table.boxSlots[0];
const ausCountBefore = core.stacks.stackCount(ausState, ausStackId);
const ausTotalBefore = core.totalChocolates(ausState);
const ausPiece = core.autoUnwrapStackPiece(ausState, ausStackId);
ok('autoUnwrapStackPiece commits one heap piece', ausPiece);
eq('autoUnwrapStackPiece result shape', [ausPiece.stackId, ausPiece.slot, ausPiece.remaining, ausPiece.foil, ausPiece.emptied], [ausStackId, 0, 59, 1, false]);
eq('heap piece accounting', [ausState.data.foil, ausState.data.chocolatesUnwrapped, ausState.data.manualUnwrapped, ausState.data.chocolatesExported], [1, 1, 0, 0]);
check('heap source loses one bit', core.stacks.stackCount(ausState, ausStackId) === ausCountBefore - 1);
const ausOut = ausState.data.stacks[ausPiece.output.stackId];
check('heap output starts a bare free stack at the original table-box slot', !!ausOut && ausOut.wrapped === false && ausOut.auto === true
  && Math.abs(ausOut.x - BOX0.x) < 1e-9 && Math.abs(ausOut.z - BOX0.z) < 1e-9, ausOut);
eq('heap piece conservation', core.totalChocolates(ausState), ausTotalBefore);
eq('heap piece keeps totalChocolates 24,000', core.totalChocolates(ausState), 24000);
const ausEvent = eventsOf(ausState, 'autoUnwrapPiece').pop();
eq('heap piece event fields', [ausEvent.slot, ausEvent.stackId, ausEvent.remaining, ausEvent.foil, ausEvent.completed], [0, ausStackId, 59, 1, false]);
check('heap piece event from is the heap top above the table', !!ausEvent.from && ausEvent.from.y > TUNING.layout.table.topY
  && Math.abs(ausEvent.from.x - BOX0.x) < 1e-9, ausEvent.from);
const ausPiece2 = core.autoUnwrapStackPiece(ausState, ausStackId);
check('second heap piece merges the bare output stack', ausPiece2.ok && ausPiece2.output.kind === 'stack'
  && ausPiece2.output.stackId === ausPiece.output.stackId && core.stacks.stackCount(ausState, ausPiece.output.stackId) === 2, ausPiece2);
eq('two heap pieces pay 2 FOIL', [ausState.data.foil, ausState.data.chocolatesUnwrapped], [2, 2]);
bad('autoUnwrapStackPiece bad stackId', core.autoUnwrapStackPiece(fresh(), 9), 'stack');
const ausBare = fresh();
forgeStack(ausBare, { remaining: core.stacks.fullBits(2), wrapped: false });
bad('autoUnwrapStackPiece refuses a bare stack', core.autoUnwrapStackPiece(ausBare, 0), 'notWrapped');
const ausGolden = fresh();
forgeStack(ausGolden, { remaining: core.stacks.fullBits(2), wrapped: true, goldenBit: 1 });
const ausGoldenTotal = core.totalChocolates(ausGolden);
bad('autoUnwrapStackPiece refuses a golden heap', core.autoUnwrapStackPiece(ausGolden, 0), 'golden');
eq('golden heap untouched', [core.stacks.stackCount(ausGolden, 0), ausGolden.data.foil, core.totalChocolates(ausGolden)], [2, 0, ausGoldenTotal]);
// A free wrapped heap cannot start a new stack on its own spot, so it falls
// back to the tray when the tray is unlocked.
const ausFree = fresh();
giveTray(ausFree, 0);
forgeStack(ausFree, { x: 2.4, z: 0.45, remaining: core.stacks.fullBits(1), wrapped: true });
const ausFreePiece = core.autoUnwrapStackPiece(ausFree, 0);
check('free heap piece falls back to the tray', ausFreePiece.ok && ausFreePiece.output.kind === 'tray' && trayCount(ausFree) === 1, ausFreePiece);
eq('free heap piece slot is -1', ausFreePiece.slot, -1);
// outputFull: eight full bare free stacks + locked tray -> no mutation at all.
const ausFull = fresh();
forgeStack(ausFull, { x: 2.4, z: 0.45, remaining: core.stacks.fullBits(1), wrapped: true });
for (let i = 0; i < 8; i += 1) ausFull.data.stacks.push({ slot: -1, x: -3.0 + i * 0.3, z: 1.1, seed: i + 1, remaining: core.stacks.fullBits(60), wrapped: false, auto: false });
const ausFullBefore = JSON.stringify(ausFull.data.stacks);
const ausFullTotal = core.totalChocolates(ausFull);
const ausFullResult = core.autoUnwrapStackPiece(ausFull, 0);
bad('autoUnwrapStackPiece outputFull when no space', ausFullResult, 'outputFull');
eq('outputFull leaves the heap untouched', JSON.stringify(ausFull.data.stacks), ausFullBefore);
eq('outputFull pays no FOIL', [ausFull.data.foil, ausFull.data.chocolatesUnwrapped], [0, 0]);
eq('outputFull conserves totalChocolates', core.totalChocolates(ausFull), ausFullTotal);
// A heap that empties is removed; the reported output address survives the splice.
const ausEmpty = fresh();
ausEmpty.data.stacks.push({ slot: 0, x: BOX0.x, z: 0.45, seed: 9, remaining: core.stacks.fullBits(2), wrapped: true, auto: true });
const ausEmpty1 = core.autoUnwrapStackPiece(ausEmpty, 0);
const ausEmpty2 = core.autoUnwrapStackPiece(ausEmpty, 0);
check('emptied heap is removed', ausEmpty1.ok && ausEmpty2.ok && ausEmpty2.emptied === true && ausEmpty2.remaining === 0
  && ausEmpty.data.stacks.length === 1 && ausEmpty.data.stacks[0].wrapped === false, ausEmpty.data.stacks);
check('emptied heap output address stays valid after the splice', ausEmpty2.output.kind === 'stack'
  && core.stacks.stackCount(ausEmpty, ausEmpty2.output.stackId) === 2, ausEmpty2.output);
eq('emptied heap event completed flag', eventsOf(ausEmpty, 'autoUnwrapPiece').pop().completed, true);
// The line never calls the manual onUnwrapHeld hook (golden only via the player).
const ausHook = spyGolden(['onUnwrapHeld', 'onPick']);
try {
  const ausSpy = heapSetup();
  core.autoUnwrapStackPiece(ausSpy.state, ausSpy.stackId);
  eq('heap unwrap never calls onUnwrapHeld/onPick', [ausHook.of('onUnwrapHeld').length, ausHook.of('onPick').length], [0, 0]);
} finally {
  ausHook.restore();
}

// golden hook calls (spy)
leHook = null;
const hookNames = ['onCrateOpened', 'onTakeBox', 'onTakeTableBox', 'onPlaceBox', 'onPourBox', 'onPick', 'onPlaceChocolates', 'onUnwrapHeld'];
var leHook = spyGolden(hookNames);
try {
  const hk = fresh();
  pryOpen(hk, 0);
  eq('onCrateOpened called by manual pry', leHook.of('onCrateOpened').length, 1);
  const take = core.takeBox(hk, 0);
  const takeCall = leHook.of('onTakeBox')[0];
  check('onTakeBox called after decrement with frozen args', !!takeCall && takeCall.args[1] === 0 && takeCall.args[2] === 7
    && takeCall.args[3] === take.box && takeCall.args[4] === false, takeCall && takeCall.args.slice(1, 5).map(function (v) { return v && v.kind ? v.kind : v; }));
  core.placeBox(hk, 0);
  const placeCall = leHook.of('onPlaceBox')[0];
  check('onPlaceBox called with the table box', !!placeCall && placeCall.args[1] === 0 && placeCall.args[2] === hk.data.table[0], placeCall && placeCall.args[1]);
  const takenBox = core.takeTableBox(hk, 0);
  const tableTakeCall = leHook.of('onTakeTableBox')[0];
  check('onTakeTableBox called with the hand item', !!tableTakeCall && tableTakeCall.args[1] === 0 && tableTakeCall.args[2] === takenBox.box, tableTakeCall && tableTakeCall.args[1]);
  core.placeBox(hk, 0);
  core.pourBox(hk, 0);
  eq('onPourBox called with the fixed stack', leHook.of('onPourBox').length, 1);
  const picked = core.pickChocolate(hk, 0);
  const pickCall = leHook.of('onPick')[0];
  check('onPick called with stackId + picked bits', !!pickCall && pickCall.args[1] === picked.stackId && JSON.stringify(pickCall.args[2]) === JSON.stringify(picked.bits), pickCall && pickCall.args[2]);
  giveNodes(hk, ['t1-tray']);
  core.unwrapHeld(hk);
  eq('onUnwrapHeld called once', leHook.of('onUnwrapHeld').length, 1);
  check('onUnwrapHeld receives the original held items', Array.isArray(leHook.of('onUnwrapHeld')[0].args[1])
    && leHook.of('onUnwrapHeld')[0].args[1].length === 1);
  giveHand(hk, [{ kind: 'chocolate', wrapped: true }]);
  core.placeChocolates(hk, { kind: 'table', x: 2.4, z: 1.1 });
  eq('onPlaceChocolates called', leHook.of('onPlaceChocolates').length, 1);
} finally {
  leHook.restore();
}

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
const hs = fresh();
giveNodes(hs, ['t1-stack1']);
giveHand(hs, [{ kind: 'box', chocolates: 60 }, { kind: 'chocolate', wrapped: true }]);
const hsInfo = core.derived(hs);
eq('derived mixed hand counts', [hsInfo.handCount, hsInfo.handBoxes, hsInfo.handChocolates, hsInfo.handChocolateState], [2, 1, 1, 'wrapped']);
const h5 = fresh();
giveNodes(h5, ['t1-stack1']);
giveHand(h5, [{ kind: 'chocolate', wrapped: false }, { kind: 'chocolate', wrapped: true }]);
eq('mixed wrapped/bare state detected', core.hand.chocolateState(h5), 'mixed');
const h5s = fresh();
giveNodes(h5s, ['t1-stack1']);
forgeStack(h5s, { remaining: core.stacks.fullBits(1), wrapped: true });
giveHand(h5s, [{ kind: 'chocolate', wrapped: false }]);
bad('pickChocolate rejects opposite chocolate state', core.pickChocolate(h5s, 0), 'state');

// --------------------------------------------------------------------- //
setGroup('pick-chocolate');
const pk = heapSetup();
const pick1 = core.pickChocolate(pk.state, pk.stackId);
eq('pick result shape', [pick1.ok, pick1.count, pick1.wrapped, pick1.stackId], [true, 1, true, pk.stackId]);
eq('pick takes the TOP bit first', pick1.picked, [59]);
eq('hand chocolate item', pk.state.data.hand[0], { kind: 'chocolate', wrapped: true });
const pk2 = fresh();
giveNodes(pk2, ['t1-stack1', 't1-stack2']);
pk2.data.challenge = 2;
forgeStack(pk2, { remaining: '800000000000021' });
eq('pick order is descending bits', core.pickChocolate(pk2, 0).picked, [59, 5, 0]);
bad('pick rejects invalid stackId', core.pickChocolate(fresh(), 9), 'stack');
const pkEmpty = fresh();
forgeStack(pkEmpty, { remaining: core.stacks.fullBits(1) });
core.pickChocolate(pkEmpty, 0);
bad('pick rejects empty stack', core.pickChocolate(pkEmpty, 0), 'stack');
const pkAuto = fresh();
forgeStack(pkAuto, { remaining: core.stacks.fullBits(3), wrapped: false, auto: true });
const autoPicked = core.pickChocolate(pkAuto, 0);
eq('picking auto bare stacks works', [autoPicked.ok, autoPicked.wrapped], [true, false]);
check('auto flag does not block manual pickup', pkAuto.data.hand.length === 1);

// --------------------------------------------------------------------- //
setGroup('place-chocolates');
const pl0 = fresh();
giveNodes(pl0, ['t1-stack1']);
pl0.data.challenge = 2;
giveHand(pl0, [{ kind: 'chocolate', wrapped: true }, { kind: 'chocolate', wrapped: true }]);
const placeFree = core.placeChocolates(pl0, { kind: 'table', x: 2.4, z: 1.1 });
ok('place wrapped chocolates as a free stack', placeFree);
eq('free stack result', [placeFree.merged, placeFree.count, placeFree.wrapped], [false, 2, true]);
check('free stack record wrapped', stackRecord(pl0, placeFree.stackId).wrapped === true && stackRecord(pl0, placeFree.stackId).auto === false);
giveHand(pl0, [{ kind: 'chocolate', wrapped: true }]);
const merge1 = core.placeChocolates(pl0, { kind: 'table', x: 2.5, z: 1.1 });
check('same-state merge within 0.4 m', merge1.ok && merge1.merged === true && merge1.remaining === 3, merge1);
giveHand(pl0, [{ kind: 'chocolate', wrapped: false }]);
bad('opposite-state stack within 0.4 m rejected', core.placeChocolates(pl0, { kind: 'table', x: 2.45, z: 1.1 }), 'stateOccupied');
check('no-swallow: failures keep the hand', pl0.data.hand.length === 1);
bad('out of table rejected', core.placeChocolates(pl0, { kind: 'table', x: 10, z: 0.45 }), 'outOfTable');
bad('fixed station rejected', core.placeChocolates(pl0, { kind: 'table', x: -2.65, z: 0.95 }), 'fixedSlot');
bad('handEmpty place', core.placeChocolates(fresh(), { kind: 'table', x: 2.4, z: 0.45 }), 'handEmpty');
bad('invalid target', core.placeChocolates((function () { const state = fresh(); giveHand(state, [{ kind: 'chocolate', wrapped: false }]); return state; })(), { kind: 'nope' }), 'target');
const pl3 = fresh();
for (let i = 0; i < 8; i += 1) forgeStack(pl3, { x: 2.0 + i * 0.35, z: 1.1, wrapped: true });
giveHand(pl3, [{ kind: 'chocolate', wrapped: true }]);
bad('max 8 free stacks', core.placeChocolates(pl3, { kind: 'table', x: 3.9, z: 0.0 }), 'stacksFull');

// --------------------------------------------------------------------- //
setGroup('tray-v6');
const tr = fresh();
eq('tray locked by default', [core.tray.unlocked(tr), core.tray.count(tr), tr.data.tray], [false, 0, null]);
bad('pickTrayChocolate locked', core.pickTrayChocolate(tr), 'locked');
bad('setTrayPosition locked', core.setTrayPosition(tr, 2.6, 0.45), 'locked');
bad('exportTray locked', core.exportTray(tr), 'locked');
bad('eatChocolate tray locked', core.eatChocolate(tr, { kind: 'tray' }), 'locked');
setFoil(tr, 12);
ok('buy t1-tray for 12 FOIL', core.buyNode(tr, 't1-tray'));
eq('tray materialises at home', tr.data.tray, { x: 3.35, z: 0.45, chocolates: 0 });
ok('tray moves on the table', core.setTrayPosition(tr, 2.6, 0.45));
bad('tray refuses the old dock', core.setTrayPosition(tr, 4.6, 0.6), 'outOfTable');
ok('tray may park over an empty slot region', core.setTrayPosition(tr, 0.5, 0.95));
giveHand(tr, [{ kind: 'box', chocolates: 60 }]);
bad('placeBox into a tray-overlapped slot rejected', core.placeBox(tr, 3), 'trayOverlap');
tr.data.hand = [];
ok('tray moves off the slot region', core.setTrayPosition(tr, 2.6, 0.45));
const trBox = fresh();
giveTray(trBox, 0);
trBox.data.table[1] = { chocolates: 60, open: false, auto: false, golden: false };
bad('tray rejects overlap with a real box', core.setTrayPosition(trBox, -1.6, 0.95), 'boxOverlap');
const trCount = fresh();
giveTray(trCount, 0);
giveHand(trCount, [{ kind: 'chocolate', wrapped: false }, { kind: 'chocolate', wrapped: false }]);
const placedTray = core.placeChocolates(trCount, { kind: 'tray' });
check('bare chocolates placed on the tray pay no FOIL', placedTray.ok && trayCount(trCount) === 2 && trCount.data.foil === 0 && trCount.data.chocolatesExported === 0, placedTray);
giveHand(trCount, [{ kind: 'chocolate', wrapped: true }]);
bad('tray rejects wrapped chocolates', core.placeChocolates(trCount, { kind: 'tray' }), 'wrapped');
trCount.data.hand = [];
const pickedTray = core.pickTrayChocolate(trCount);
eq('pickTrayChocolate', [pickedTray.ok, pickedTray.count, trayCount(trCount)], [true, 1, 1]);
const fullTray = fresh();
giveTray(fullTray, 72);
giveHand(fullTray, [{ kind: 'chocolate', wrapped: false }]);
bad('full tray rejects placement', core.placeChocolates(fullTray, { kind: 'tray' }), 'trayFull');

// --------------------------------------------------------------------- //
setGroup('auto-deposit-v6');
// v0.7.6 docs/19 §5.2: bare hand chocolates fly into an unlocked tray with room.
const adLocked = fresh();
giveHand(adLocked, [{ kind: 'chocolate', wrapped: false }]);
bad('autoDepositHeldBare needs the tray', core.autoDepositHeldBare(adLocked), 'locked');
check('locked auto-deposit keeps the hand', adLocked.data.hand.length === 1);
const adEmpty = fresh();
giveTray(adEmpty, 0);
bad('autoDepositHeldBare handEmpty', core.autoDepositHeldBare(adEmpty), 'handEmpty');
const adWrapped = fresh();
giveTray(adWrapped, 0);
giveHand(adWrapped, [{ kind: 'chocolate', wrapped: true }, { kind: 'chocolate', wrapped: true }]);
bad('wrapped hand is not bare (handEmpty)', core.autoDepositHeldBare(adWrapped), 'handEmpty');
check('wrapped hand unchanged by auto-deposit', adWrapped.data.hand.length === 2 && trayCount(adWrapped) === 0);
const adFull = fresh();
giveTray(adFull, 72);
giveHand(adFull, [{ kind: 'chocolate', wrapped: false }]);
bad('full tray auto-deposit refused', core.autoDepositHeldBare(adFull), 'trayFull');
check('trayFull auto-deposit moves nothing', adFull.data.hand.length === 1 && trayCount(adFull) === 72);
const ad = fresh();
giveTray(ad, 2);
ad.data.foil = 7;
ad.data.manualUnwrapped = 3;
ad.data.chocolatesUnwrapped = 5;
ad.data.chocolatesExported = 4;
giveHand(ad, [
  { kind: 'chocolate', wrapped: false },
  { kind: 'chocolate', wrapped: false },
  { kind: 'chocolate', wrapped: false },
  { kind: 'box', chocolates: 60 },
]);
const adBefore = core.totalChocolates(ad);
const adHook = spyGolden(['onPlaceChocolates']);
let adResult = null;
try {
  adResult = core.autoDepositHeldBare(ad);
  eq('auto-deposit moves every bare chocolate', [adResult.ok, adResult.moved, adResult.hand, adResult.handCount, adResult.tray, adResult.trayCount, adResult.trayCapacity], [true, 3, 1, 1, 5, 5, 72]);
  check('auto-deposit leaves the box in hand', ad.data.hand.length === 1 && ad.data.hand[0].kind === 'box');
  check('auto-deposit conserves totalChocolates', core.totalChocolates(ad) === adBefore, { before: adBefore, after: core.totalChocolates(ad) });
  eq('auto-deposit pays no FOIL and no counters', [ad.data.foil, ad.data.manualUnwrapped, ad.data.chocolatesUnwrapped, ad.data.chocolatesExported], [7, 3, 5, 4]);
  eq('auto-deposit event shape', eventsOf(ad, 'chocolatesPlaced').map(function (event) {
    return [event.target, event.auto, event.count, event.tray, event.hand];
  }), [['tray', true, 3, 5, 1]]);
  eq('auto-deposit calls onPlaceChocolates with the tray + moved items', (function () {
    const call = adHook.of('onPlaceChocolates')[0];
    return call ? [call.args[1].type, call.args[2] === ad.data.tray, call.args[3].length] : null;
  })(), ['tray', true, 3]);
} finally {
  adHook.restore();
}
const adMixed = fresh();
giveTray(adMixed, 0);
giveHand(adMixed, [{ kind: 'chocolate', wrapped: true }, { kind: 'chocolate', wrapped: false }, { kind: 'chocolate', wrapped: false }]);
const mixedDeposit = core.autoDepositHeldBare(adMixed);
check('mixed hand moves only the bare pieces', mixedDeposit.ok && mixedDeposit.moved === 2 && adMixed.data.hand.length === 1
  && adMixed.data.hand[0].wrapped === true && trayCount(adMixed) === 2, mixedDeposit);
const adGolden = fresh();
giveTray(adGolden, 0);
giveHand(adGolden, [{ kind: 'chocolate', wrapped: false, golden: true }, { kind: 'chocolate', wrapped: false }]);
bad('auto-deposit refuses a bare golden wrapper', core.autoDepositHeldBare(adGolden), 'golden');
check('golden refusal moves nothing', adGolden.data.hand.length === 2 && trayCount(adGolden) === 0);
// Old v1-v6 saves keep their tray count; the sanitizer only clamps to 72.
const adSave = core.normalizeData({
  version: 6, started: true, nodes: ['t1-tray'],
  pile: new Array(50).fill(8), tray: { x: 3.35, z: 0.45, chocolates: 24 },
});
eq('old save normalizes a 24-count tray as 24', adSave.tray, { x: 3.35, z: 0.45, chocolates: 24 });
const adOver = core.normalizeData({
  version: 6, started: true, nodes: ['t1-tray'],
  pile: new Array(50).fill(8), tray: { x: 3.35, z: 0.45, chocolates: 99 },
});
eq('tray count clamps to 72 on load', adOver.tray.chocolates, 72);

// --------------------------------------------------------------------- //
setGroup('unwrap-held-v6');
const uw = fresh();
giveHand(uw, [{ kind: 'chocolate', wrapped: true }]);
const unwHand = core.unwrapHeld(uw);
eq('no tray -> bare in hand', [unwHand.ok, unwHand.target, unwHand.placed, uw.data.hand[0].wrapped], [true, 'hand', false, false]);
eq('manual unwrap 1 pays 1 FOIL', [uw.data.foil, uw.data.manualUnwrapped, uw.data.chocolatesUnwrapped], [1, 1, 1]);
const uwTray = fresh();
giveTray(uwTray, 0);
giveHand(uwTray, [{ kind: 'chocolate', wrapped: true }, { kind: 'chocolate', wrapped: true }, { kind: 'chocolate', wrapped: true }]);
const unwTray = core.unwrapHeld(uwTray);
eq('unwrapHeld to tray', [unwTray.ok, unwTray.count, unwTray.target, trayCount(uwTray), uwTray.data.foil], [true, 3, 'tray', 3, 3]);
eq('unwrap counters', [uwTray.data.manualUnwrapped, uwTray.data.chocolatesUnwrapped], [3, 3]);
eq('unwrap event target/target count', [eventsOf(uwTray, 'unwrap')[0].target, eventsOf(uwTray, 'unwrap')[0].foilGain], ['tray', 3]);
check('basic 1:1->2 FOIL economy: 3 pieces == 3 FOIL', uwTray.data.foil === 3);
const uwDouble = fresh();
giveNodes(uwDouble, ['t1-tray', 't2-double']);
uwDouble.data.challenge = 2;
giveHand(uwDouble, [{ kind: 'chocolate', wrapped: true }, { kind: 'chocolate', wrapped: true }]);
const dbl = core.unwrapHeld(uwDouble);
eq('Double Wrapper manual unwrap +2/piece', [dbl.ok, dbl.foilGain, uwDouble.data.foil, uwDouble.data.manualUnwrapped], [true, 4, 4, 2]);
const uwFull = fresh();
giveTray(uwFull, 71);
giveHand(uwFull, [{ kind: 'chocolate', wrapped: true }, { kind: 'chocolate', wrapped: true }]);
bad('unwrapHeld trayFull', core.unwrapHeld(uwFull), 'trayFull');
check('trayFull no state change', trayCount(uwFull) === 71 && uwFull.data.hand.length === 2 && uwFull.data.foil === 0);
bad('unwrapHeld needs wrapped chocolate', core.unwrapHeld(fresh()), 'handEmpty');
const bareHeld = fresh();
giveHand(bareHeld, [{ kind: 'chocolate', wrapped: false }]);
bad('unwrapHeld rejects already-bare', core.unwrapHeld(bareHeld), 'notWrapped');
const mixedHeld = fresh();
giveHand(mixedHeld, [{ kind: 'chocolate', wrapped: true }, { kind: 'chocolate', wrapped: false }]);
bad('unwrapHeld rejects mixed hand', core.unwrapHeld(mixedHeld), 'state');
const uwGolden = fresh();
giveTray(uwGolden, 0);
giveHand(uwGolden, [{ kind: 'chocolate', wrapped: true, golden: true }, { kind: 'chocolate', wrapped: true }]);
const goldenSpy = spyGolden(['onUnwrapHeld']);
let goldenUnwrap = null;
try {
  goldenUnwrap = core.unwrapHeld(uwGolden);
  eq('golden item hook receives both held items', goldenSpy.of('onUnwrapHeld')[0].args[1].length, 2);
} finally {
  goldenSpy.restore();
}
check('golden item excluded from tray normal placement', goldenUnwrap.ok && goldenUnwrap.goldenCount === 1 && goldenUnwrap.normalCount === 1 && trayCount(uwGolden) === 1, goldenUnwrap);
check('golden piece still pays ordinary FOIL', goldenUnwrap.foilGain === 2 && uwGolden.data.foil === 2, uwGolden.data.foil);
// C1 is manual-only: automation cannot complete it
const c1auto = fresh();
c1auto.data.table[0] = { chocolates: 60, open: false, auto: true, golden: false };
for (let i = 0; i < 15; i += 1) core.autoUnwrapPiece(c1auto, 0);
eq('auto unwrap counts chocolatesUnwrapped only', [c1auto.data.manualUnwrapped, c1auto.data.chocolatesUnwrapped, c1auto.data.challenge], [0, 15, 1]);
eq('auto unwrap cannot complete C1', core.evaluateChallenges(c1auto), []);
// 15 manual pieces complete C1 through unwrapHeld
const c1manual = fresh();
giveNodes(c1manual, ['t1-tray', 't1-stack1', 't1-stack2', 't1-stack3']);
core.ensureTray(c1manual);
c1manual.data.challenge = 1;
for (let round = 0; round < 3; round += 1) {
  forgeStack(c1manual, { remaining: core.stacks.fullBits(6), wrapped: true, x: 2.4, z: 1.1 });
  core.pickChocolate(c1manual, c1manual.data.stacks.length - 1);
  core.unwrapHeld(c1manual);
}
check('15 manual unwraps complete challenge 1', c1manual.data.challenge >= 2 && c1manual.data.manualUnwrapped >= 15, [c1manual.data.challenge, c1manual.data.manualUnwrapped]);
eq('C1 completion event', eventsOf(c1manual, 'challengeComplete').filter(function (event) { return event.challenge === 1; }).length, 1);

// --------------------------------------------------------------------- //
setGroup('deposit-eat-v6');
const dp = fresh();
giveHand(dp, [{ kind: 'chocolate', wrapped: false }, { kind: 'chocolate', wrapped: false }]);
const dep = core.depositHeldChocolates(dp);
eq('deposit bare chocolates pays +1 each', [dep.ok, dep.count, dep.foil, dp.data.chocolatesExported], [true, 2, 2, 2]);
eq('deposit clears hand', dp.data.hand.length, 0);
eq('export event source hand', [eventsOf(dp, 'export')[0].count, eventsOf(dp, 'export')[0].source], [2, 'hand']);
const dpW = fresh();
giveHand(dpW, [{ kind: 'chocolate', wrapped: true }]);
bad('deposit rejects wrapped chocolates', core.depositHeldChocolates(dpW), 'wrapped');
const dpBox = fresh();
giveHand(dpBox, [{ kind: 'box', chocolates: 60 }]);
bad('deposit needs bare chocolates', core.depositHeldChocolates(dpBox), 'handEmpty');
const et1 = fresh();
giveTray(et1, 2);
const eat1 = core.eatChocolate(et1, { kind: 'tray' });
eq('eat without free-taste pays 0 FOIL', [eat1.ok, eat1.foil, et1.data.foil, trayCount(et1)], [true, 0, 0, 1]);
eq('eat starts Sugar Rush 120 s', eat1.sugarRushMsLeft, 120000);
eq('sugarStart event fields', [eventsOf(et1, 'sugarStart')[0].freeTaste, eventsOf(et1, 'sugarStart')[0].foil], [false, 0]);
bad('second eat during Sugar Rush (no free-taste)', core.eatChocolate(et1, { kind: 'tray' }), 'sugarActive');
const et2 = fresh();
giveNodes(et2, ['t1-tray', 't2-free-taste']);
et2.data.challenge = 2;
giveTray(et2, 5);
const eatFree = core.eatChocolate(et2, { kind: 'tray' });
eq('free-taste eat +0.5 FOIL', [eatFree.ok, eatFree.foil, et2.data.foil, eatFree.freeTaste], [true, 0.5, 0.5, true]);
eq('free-taste no cooldown (second eat)', core.eatChocolate(et2, { kind: 'tray' }).ok, true);
eq('free-taste refreshed Sugar Rush', et2.data.sugarRushMsLeft, 120000);
check('freeTaste event emitted', eventsOf(et2, 'freeTaste').length === 2);
const eatStack = fresh();
forgeStack(eatStack, { remaining: core.stacks.fullBits(2), wrapped: false });
const eatS = core.eatChocolate(eatStack, { kind: 'stack', stackId: 0 });
eq('eat from bare stack takes the top bit', [eatS.ok, eatS.source, stackCount(eatStack, 0)], [true, 'stack', 1]);
const eatWrapped = fresh();
forgeStack(eatWrapped, { remaining: core.stacks.fullBits(1), wrapped: true });
bad('cannot eat a wrapped stack', core.eatChocolate(eatWrapped, { kind: 'stack', stackId: 0 }), 'wrapped');
const sugarDur = fresh();
sugarDur.data.sugarRushMsLeft = 1000;
near('actionDuration sugar mult 1.6', core.actionDuration(sugarDur, 100), 100 / 1.6, 1e-9);
near('actionDuration no sugar', core.actionDuration(fresh(), 100), 100, 1e-9);

// --------------------------------------------------------------------- //
setGroup('challenges-v6');
const c1a = fresh();
c1a.data.started = true;
c1a.data.manualUnwrapped = 14;
eq('14 manual does not complete challenge 1', core.evaluateChallenges(c1a), []);
c1a.data.manualUnwrapped = 15;
eq('15 manual completes challenge 1', core.evaluateChallenges(c1a), [1]);
eq('challenge 1 unlocks challenge 2', c1a.data.challenge, 2);
eq('challengeComplete event C1', eventsOf(c1a, 'challengeComplete').filter(function (event) { return event.challenge === 1; }).length, 1);
const c2 = fresh();
c2.data.challenge = 2;
setFoil(c2, 156);
let allBought = true;
for (const id of ['t2-auto-pry', 't2-auto-unwrap', 't2-auto-export']) {
  const result = core.buyNode(c2, id);
  if (!result.ok) allBought = false;
}
check('C2 three magic nodes buy for exactly 156', allBought === true);
eq('C2 minimum path three auto nodes == 156', [c2.data.challenge, c2.data.foil], [3, 0]);
eq('C2 completes with exactly 3 automation nodes', eventsOf(c2, 'challengeComplete').filter(function (event) { return event.challenge === 2; }).length, 1);
eq('nodeStatus fresh gating', [core.nodeStatus(fresh(), 't1-crowbar').reason, core.nodeStatus(fresh(), 't1-tray').reason, core.nodeStatus(fresh(), 't1-stack1').reason, core.nodeStatus(fresh(), 't2-auto-pry').reason, core.nodeStatus(fresh(), 't3-detector').reason], ['foil', 'foil', 'locked', 'locked', 'locked']);
const req = fresh();
req.data.challenge = 2;
setFoil(req, 100);
bad('auto-unwrap requires auto-pry', core.buyNode(req, 't2-auto-unwrap'), 'requires');
bad('auto-export requires auto-unwrap', core.buyNode(req, 't2-auto-export'), 'requires');
eq('nodeStatus missing requirements', core.nodeStatus(req, 't2-auto-unwrap').missingRequirements, ['t2-auto-pry']);
req.data.nodes = ['t2-auto-pry'];
eq('nodeStatus satisfied requirements', core.nodeStatus(req, 't2-auto-unwrap').missingRequirements, []);
eq('unknown node status', [core.nodeStatus(fresh(), 'nope').known, core.nodeStatus(fresh(), 'nope').reason], [false, 'unknown']);
eq('owned node status', (function () { const state = fresh(); setFoil(state, 12); core.buyNode(state, 't1-crowbar'); return core.nodeStatus(state, 't1-crowbar').reason; })(), 'owned');
const det = fresh();
det.data.challenge = 2;
setFoil(det, 80);
bad('detector locked before challenge 3', core.buyNode(det, 't3-detector'), 'locked');
det.data.challenge = 3;
ok('detector buyable at 80 in challenge 3', core.buyNode(det, 't3-detector'));
const spy = spyGolden(['onChallengeThree']);
try {
  const c3 = fresh();
  c3.data.challenge = 2;
  c3.data.nodes = ['t2-auto-pry', 't2-auto-unwrap', 't2-auto-export'];
  eq('C2 transition returns [2]', core.evaluateChallenges(c3), [2]);
  eq('onChallengeThree called exactly once', spy.of('onChallengeThree').length, 1);
  eq('onChallengeThree receives the state', spy.of('onChallengeThree')[0].args[0], c3);
  eq('second evaluate does not re-fire the C3 hook', (function () { core.evaluateChallenges(c3); return spy.of('onChallengeThree').length; })(), 1);
} finally {
  spy.restore();
}
withoutGolden(function () {
  const c3 = fresh();
  c3.data.challenge = 2;
  c3.data.nodes = ['t2-auto-pry', 't2-auto-unwrap', 't2-auto-export'];
  check('C2 transition safe without golden module', core.evaluateChallenges(c3)[0] === 2 && c3.data.challenge === 3);
});
const prog1 = core.challengeProgress((function () { const state = fresh(); state.data.manualUnwrapped = 7; return state; })());
eq('challengeProgress C1', [prog1.n, prog1.total], [7, 15]);
const c2p = fresh();
c2p.data.challenge = 2;
c2p.data.nodes = ['t2-auto-pry', 't2-auto-unwrap'];
eq('challengeProgress C2', [core.challengeProgress(c2p).n, core.challengeProgress(c2p).total], [2, 3]);
const c3p = fresh();
c3p.data.challenge = 3;
c3p.data.golden = { mode: 'detector', state: 'revealed', source: 'detector' };
eq('challengeProgress C3 revealed', [core.challengeProgress(c3p).n, core.challengeProgress(c3p).total], [1, 1]);

// --------------------------------------------------------------------- //
setGroup('golden-hooks-guarded');
withoutGolden(function () {
  const legacy = {
    version: 5, started: true, foil: 0, chocolatesRecycled: 0, cratesOpened: 0,
    nodes: ['t1-crowbar'], challenge: 3, huntPieces: 0, huntGolden: 1, elapsedMs: 1000,
    sugarRushMsLeft: 0, pile: new Array(50).fill(8), openCrates: [], hand: [],
    table: [null, null, null, null, null], stacks: [], tray: null, pry: {},
  };
  const migrated = core.normalizeData(legacy);
  eq('legacy C3 huntGolden -> revealed migration golden', [migrated.golden.mode, migrated.golden.state, migrated.golden.source], ['detector', 'revealed', 'migration']);
  near('migration revealed golden x at safe spot', migrated.golden.x, 2.0);
  near('migration revealed golden y above the table', migrated.golden.y, 1.0);
  near('migration revealed golden z at safe spot', migrated.golden.z, 0.2);
  check('migrated C3 total counts the revealed golden', core.totalChocolates(migrated) === legacyTotal(legacy) + 1);
  const pendingRaw = Object.assign({}, legacy, { huntGolden: 0 });
  const pending = core.normalizeData(pendingRaw);
  eq('legacy C3 without wrapper -> pending golden', [pending.golden.mode, pending.golden.state], ['detector', 'pending']);
  check('legacy C3 pending grants the detector node', pending.nodes.indexOf('t3-detector') >= 0, pending.nodes);
  const v6gold = core.normalizeData({ version: 6, started: true, challenge: 3, pile: new Array(50).fill(8), golden: { mode: 'lastBox', state: 'hidden', crate: 0, boxIndex: 3 } });
  eq('v6 hidden golden falls back to the container markers', [v6gold.golden.mode, v6gold.golden.state, v6gold.golden.crate, v6gold.golden.boxIndex], ['lastBox', 'hidden', 0, 3]);
});
const gSpy = spyGolden(['normalize']);
let normalizedGold = null;
try {
  normalizedGold = core.normalizeData({ version: 6, started: true, pile: new Array(50).fill(8), golden: { mode: 'detector', state: 'pending' } });
  check('golden.normalize is called by normalizeData', gSpy.of('normalize').length === 1);
  eq('golden.normalize receives (raw, data, legacy)', [gSpy.of('normalize')[0].args.length, gSpy.of('normalize')[0].args[2]], [3, false]);
} finally {
  gSpy.restore();
}
const gRet = spyGolden(['normalize'], { normalize: function () { return { mode: 'detector', state: 'pending', source: 'detector' }; } });
let returned = null;
try {
  returned = core.normalizeData({ version: 6, started: true, challenge: 3, pile: new Array(50).fill(8), golden: null });
  eq('golden.normalize result is authoritative', returned.golden, { mode: 'detector', state: 'pending', source: 'detector' });
} finally {
  gRet.restore();
}
const aSpy = spyAutomation(['normalize'], { normalize: function (raw) { return { jobs: [], reservations: [{ kind: 'box', slot: 0 }], source: raw && raw.jobs ? 'raw' : 'empty' }; } });
let autoNormalized = null;
try {
  autoNormalized = core.normalizeData({ version: 6, started: true, pile: new Array(50).fill(8), automation: { jobs: [{ stage: 1 }], reservations: [] } });
  check('automation.normalize is called by normalizeData', aSpy.of('normalize').length === 1);
  eq('automation.normalize result is used', [autoNormalized.automation.source, autoNormalized.automation.reservations.length], ['raw', 1]);
} finally {
  aSpy.restore();
}
check('automation default when hook absent', JSON.stringify(core.normalizeData({ version: 6, started: true, pile: new Array(50).fill(8) }).automation) === JSON.stringify({ jobs: [], reservations: [] }));
check('primitives safe without golden hook', withoutGolden(function () {
  const state = fresh();
  giveNodes(state, ['t1-tray', 't1-stack1']);
  state.data.challenge = 2;
  pryOpen(state, 0);
  core.takeBox(state, 0);
  core.placeBox(state, 0);
  core.pourBox(state, 0);
  core.pickChocolate(state, 0);
  core.unwrapHeld(state);
  return true;
}));

// --------------------------------------------------------------------- //
setGroup('migration-v5');
const v5 = {
  version: 5, started: true, foil: 10, chocolatesRecycled: 20, cratesOpened: 2,
  nodes: ['t1-crowbar', 't1-tray', 't1-stack1', 't2-conveyor', 't2-winder', 't2-chute', 't2-pulley', 't2-secondline', 't3-magnet'],
  challenge: 2, huntPieces: 40, huntGolden: 0, elapsedMs: 9000, sugarRushMsLeft: 0,
  pile: (function () { const pile = new Array(50).fill(8); pile[0] = 4; pile[1] = 0; return pile; })(),
  openCrates: [0],
  hand: [{ kind: 'box', chocolates: 60 }],
  table: [null, { chocolates: 30, open: false }, null, null, null],
  stacks: [{ slot: 2, x: -0.55, z: 0.45, seed: 5, remaining: '00000003fffffff', wrapped: true }],
  tray: { x: 4.6, z: 0.6, chocolates: 5 },
  pry: { '2': 2 },
};
const v5Total = legacyTotal(v5);
const mv5 = core.normalizeData(v5);
eq('v5 -> v6 version', mv5.version, 6);
eq('v5 node remap to magic line', mv5.nodes, ['t1-crowbar', 't1-tray', 't1-stack1', 't2-auto-pry', 't2-auto-unwrap', 't2-auto-export', 't3-detector']);
eq('v5 removed machine refund 51+77', mv5.foil, 10 + 128);
eq('v5 counters from chocolatesRecycled', [mv5.manualUnwrapped, mv5.chocolatesUnwrapped, mv5.chocolatesExported, mv5.cratesOpened, mv5.cratesCleared], [15, 20, 20, 2, 2]);
eq('v5 tray dock -> home', mv5.tray, { x: 3.35, z: 0.45, chocolates: 5 });
eq('v5 stacks add auto:false', mv5.stacks.map(function (stack) { return [stack.slot, stack.auto, stack.wrapped, stack.goldenBit]; }), [[2, false, true, undefined]]);
eq('v5 pry preserved', mv5.pry, { '2': 2 });
eq('v5 openCrates preserved', mv5.openCrates, [0]);
eq('v5 table box auto:false', [mv5.table[1].auto, mv5.table[1].open], [false, false]);
eq('v5 no removed counters in output', [mv5.chocolatesRecycled, mv5.huntPieces, mv5.huntGolden], [undefined, undefined, undefined]);
eq('v5 migration conserves totalChocolates', core.totalChocolates(mv5), v5Total);
const v5gun = Object.assign({}, v5, { challenge: 3, huntGolden: 1, nodes: ['t1-crowbar', 't3-magnet', 't3-ratchet'] });
const mgun = core.normalizeData(v5gun);
check('v5 C3 + old T3 grants detector', mgun.nodes.indexOf('t3-detector') >= 0);
eq('v5 old T3 160 refunds 160-80', mgun.foil, 10 + (160 - 80));
check('v5 C3 claimed wrapper migrates revealed', mgun.golden && mgun.golden.state === 'revealed' && mgun.golden.source === 'migration', mgun.golden);
const v5unrefunded = Object.assign({}, v5, { nodes: ['t1-crowbar', 't2-pulley'] });
eq('v5 single removed machine refund 51', core.normalizeData(v5unrefunded).foil, 10 + 51);
const v5unknown = Object.assign({}, v5, { nodes: ['t1-crowbar', 'mystery-node'] });
eq('v5 unknown nodes dropped', core.normalizeData(v5unknown).nodes, ['t1-crowbar']);
const v5noTray = Object.assign({}, v5, { nodes: ['t1-crowbar'], tray: null });
eq('v5 without t1-tray forces tray null', core.normalizeData(v5noTray).tray, null);
const v5conflict = core.normalizeData(Object.assign({}, v5, {
  stacks: [{ slot: 1, remainder: '', remaining: '00000003fffffff', seed: 5, wrapped: true }],
}));
eq('v5 keeps its own stacks when a box conflicts', v5conflict.stacks.length, 1);

// --------------------------------------------------------------------- //
setGroup('migration-legacy');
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
const m4 = core.normalizeData(v4);
eq('v4 -> v6 version', m4.version, 6);
eq('v4 node remap', m4.nodes, ['t1-crowbar', 't1-stack1', 't1-tray']);
const fixedPile = m4.stacks.filter(function (stack) { return stack.slot === 1; })[0];
check('v4 tablePiles -> fixed wrapped stack', !!fixedPile && stackCount(m4, m4.stacks.indexOf(fixedPile)) === 30 && fixedPile.wrapped === true && fixedPile.auto === false, m4.stacks);
const padStack = m4.stacks.filter(function (stack) { return stack.slot === -1; })[0];
check('v4 tearPad -> wrapped free stack at the old pad point', !!padStack && Math.abs(padStack.x + 2.6) < 1e-9 && Math.abs(padStack.z - 0.95) < 1e-9 && stackCount(m4, m4.stacks.indexOf(padStack)) === 3, m4.stacks);
eq('v4 tray count -> home tray object', m4.tray, { x: 3.35, z: 0.45, chocolates: 18 });
eq('v4 pry fresh', m4.pry, {});
eq('v4 hand boxes -> v6 items', m4.hand.map(function (item) { return [item.kind, item.chocolates, item.auto]; }), [['box', 60, false]]);
check('v4 migration conserves totalChocolates', core.totalChocolates(m4) === v4Total + 0, { actual: core.totalChocolates(m4), expected: v4Total });
const v3 = {
  version: 3, started: true, foil: 4, chocolatesRecycled: 0, cratesOpened: 0,
  nodes: ['t1-tongs', 't1-stack'], challenge: 2, huntPieces: 0, huntGolden: 0,
  elapsedMs: 500, sugarRushMsLeft: 0,
  pile: new Array(50).fill(8), openCrates: [0], hand: [{ chocolates: 60 }],
  table: [null, null, { chocolates: 45, open: true }, null, null],
  openTableBox: 2, tearPad: { wrapped: 4 }, tray: { chocolates: 5 },
};
const v3Total = legacyTotal(v3);
const m3 = core.normalizeData(v3);
const v3fixed = m3.stacks.filter(function (stack) { return stack.slot === 2; })[0];
check('v3 openTableBox -> fixed 45-bit stack', !!v3fixed && stackCount(m3, m3.stacks.indexOf(v3fixed)) === 45 && m3.table[2] === null);
const v3pad = m3.stacks.filter(function (stack) { return stack.slot === -1; })[0];
check('v3 tearPad.wrapped -> free stack', !!v3pad && stackCount(m3, m3.stacks.indexOf(v3pad)) === 4);
eq('v3 nodes remapped', m3.nodes, ['t1-stack1', 't1-tray']);
eq('v3 tray count preserved at home', [m3.tray.x, m3.tray.z, m3.tray.chocolates], [3.35, 0.45, 5]);
check('v3 migration conserves totalChocolates', core.totalChocolates(m3) === v3Total);
const v2 = {
  version: 2, started: true, foil: 1, chocolatesRecycled: 0, cratesOpened: 0,
  nodes: ['t1-crowbar'], challenge: 1, huntPieces: 0, huntGolden: 0,
  elapsedMs: 0, sugarRushMsLeft: 0,
  pile: new Array(50).fill(8), openCrate: 0, hand: [{ chocolates: 60 }],
  table: [null, null, null, null, null], tearPad: null, tray: { chocolates: 2 },
};
const v2Total = legacyTotal(v2);
const m2 = core.normalizeData(v2);
eq('v2 openCrate migrated', m2.openCrates, [0]);
eq('v2 tray count preserved', [m2.tray.x, m2.tray.chocolates], [3.35, 2]);
eq('v2 no tear pad stack', m2.stacks.filter(function (stack) { return stack.slot === -1 && Math.abs(stack.x + 2.6) < 1e-9; }).length, 0);
check('v2 migration conserves totalChocolates', core.totalChocolates(m2) === v2Total);
eq('v2 hand box -> v6 item', m2.hand.length === 1 && m2.hand[0].kind === 'box', true);
const v1 = { version: 1, started: true, huntCrates: 3, foil: 9, nodes: [], challenge: 2, huntGolden: 0 };
const m1 = core.normalizeData(v1);
eq('v1 -> v6 version', m1.version, 6);
check('v1 gets fresh manual state', pileSum(m1) === 400 && m1.hand.length === 0 && m1.stacks.length === 0 && m1.manualUnwrapped === 0, [pileSum(m1), m1.hand.length]);
check('v1 legacy gets tray node + home tray', m1.nodes.indexOf('t1-tray') >= 0 && m1.tray && m1.tray.x === 3.35);
check('v1 has no hunt fields', m1.huntPieces === undefined && m1.huntGolden === undefined);
const v1c3 = Object.assign({}, v1, { challenge: 3 });
const m1c3 = core.normalizeData(v1c3);
check('v1 C3 migrates to pending detector golden', m1c3.golden && m1c3.golden.state === 'pending' && m1c3.nodes.indexOf('t3-detector') >= 0, m1c3.golden);

// --------------------------------------------------------------------- //
setGroup('normalize-v6');
const v6forged = {
  version: 6, started: true, foil: 7, manualUnwrapped: 3, chocolatesUnwrapped: 9,
  chocolatesExported: 5, cratesOpened: 0, cratesCleared: 0,
  nodes: ['t1-crowbar', 't1-tray', 't1-stack1', 'nope'], challenge: 2,
  elapsedMs: 0, sugarRushMsLeft: 0,
  pile: new Array(50).fill(8), openCrates: [0],
  hand: [{ kind: 'chocolate', wrapped: true, golden: true }, { kind: 'box', chocolates: 60, auto: true, golden: true }],
  table: [null, { chocolates: 20, open: false, auto: true, golden: true }, null, null, null],
  stacks: [
    { slot: 0, x: 99, z: 99, seed: 1, remaining: core.stacks.fullBits(4), wrapped: true, auto: true, goldenBit: 3 },
    { slot: -1, x: 9.5, z: 9.5, seed: 2, remaining: core.stacks.fullBits(2), wrapped: false },
  ],
  tray: { x: 99, z: -9, chocolates: 3 },
  pry: { '2': 2, '99': 3, abc: 1 },
  golden: { mode: 'detector', state: 'hidden', crate: 0, boxIndex: 2 },
  automation: { jobs: [], reservations: [] },
};
const nv6 = core.normalizeData(v6forged);
eq('v6 nodes keep known only', nv6.nodes, ['t1-crowbar', 't1-tray', 't1-stack1']);
check('v6 fixed stack keeps auto/goldenBit', nv6.stacks.filter(function (stack) { return stack.slot === 0; })[0].goldenBit === 3
  && nv6.stacks.filter(function (stack) { return stack.slot === 0; })[0].auto === true);
check('v6 free stack clamped into the 7.4 m table', (function () {
  const free = nv6.stacks.filter(function (stack) { return stack.slot === -1; })[0];
  const rect = core.tableRect();
  return free.x <= rect.maxX && free.x >= rect.minX && free.z <= rect.maxZ && free.z >= rect.minZ;
})());
check('v6 hand markers preserved', nv6.hand[0].golden === true && nv6.hand[1].auto === true && nv6.hand[1].golden === true);
check('v6 table markers preserved', nv6.table[1].auto === true && nv6.table[1].golden === true);
eq('v6 pry sanitised', nv6.pry, { '2': 2 });
eq('v6 tray clamped on table', [nv6.tray.chocolates, nv6.tray.x <= core.tableRect().maxX, nv6.tray.z >= core.tableRect().minZ], [3, true, true]);
eq('v6 hidden golden fallback kept', [nv6.golden.mode, nv6.golden.state, nv6.golden.crate, nv6.golden.boxIndex], ['detector', 'hidden', 0, 2]);
const conflict = core.normalizeData({
  version: 6, started: true, challenge: 2, pile: new Array(50).fill(8),
  table: [null, { chocolates: 60, open: false }, null, null, null],
  stacks: [{ slot: 1, remaining: core.stacks.fullBits(3), seed: 5, wrapped: true }],
});
check('v6 fixed stack conflicting with a box is demoted', conflict.stacks.length === 1 && conflict.stacks[0].slot === -1 && core.stacks.popcount(conflict.stacks[0].remaining) === 3);

// --------------------------------------------------------------------- //
setGroup('demo-v6');
const demo = demoState();
eq('demo v6 version', demo.data.version, 6);
eq('demo nodes 11', demo.data.nodes.length, 11);
eq('demo challenge 3', demo.data.challenge, 3);
eq('demo counters', [demo.data.manualUnwrapped, demo.data.chocolatesUnwrapped, demo.data.chocolatesExported], [96, 96, 96]);
eq('demo golden starts null', demo.data.golden, null);
eq('demo tray 18', core.tray.count(demo), 18);
eq('demo stacks 3', demo.data.stacks.length, 3);
check('demo auto stacks false', demo.data.stacks.every(function (stack) { return stack.auto === false; }));
const beforeDemo = JSON.stringify(TUNING.demo.state);
const demoWritable = demoState();
demoWritable.data.foil = 999;
core.pryCrate(demoWritable, 4);
check('demo fixture in tuning never mutated', JSON.stringify(TUNING.demo.state) === beforeDemo);
check('demo totalChocolates computes from its fields', core.totalChocolates(demo) === core.totalChocolates(core.clone(demo.data)), core.totalChocolates(demo));
check('demo fixture is a partial snapshot (< 24,000)', core.totalChocolates(demo) < 24000, core.totalChocolates(demo));
check('demo normalises cleanly', core.normalizeData(TUNING.demo.state).version === 6 && core.tray.count(core.createState({ mode: 'demo' })) === 18);

// --------------------------------------------------------------------- //
setGroup('save-v6');
core.save.clear();
eq('save.version 6', core.save.version, 6);
eq('save accepted versions 1-6', core.save.acceptedVersions, [1, 2, 3, 4, 5, 6]);
eq('empty save', [core.save.has(), core.save.load()], [false, null]);
const saveState = fresh();
saveState.data.started = true;
saveState.data.foil = 42;
saveState.data.manualUnwrapped = 4;
saveState.data.golden = { mode: 'detector', state: 'hidden', crate: 2, boxIndex: 5 };
check('save.write accepts a started v6 state', core.save.write(saveState.data) === true);
const loadedData = core.save.load();
check('save round-trip keeps v6 fields', loadedData && loadedData.version === 6 && loadedData.foil === 42
  && loadedData.manualUnwrapped === 4 && loadedData.golden && loadedData.golden.state === 'hidden', loadedData);
eq('save round-trip automation canonical', loadedData.automation, { jobs: [], reservations: [] });
check('save.write refuses an unstarted shift', core.save.write(fresh().data) === false);
core.save.clear();
check('save.clear works', core.save.has() === false);
globalThis.localStorage.setItem(core.save.key, JSON.stringify({ version: 99, started: true }));
eq('unknown save version rejected', core.save.load(), null);
globalThis.localStorage.setItem(core.save.key, '{not json');
eq('malformed save rejected', core.save.load(), null);
globalThis.localStorage.setItem(core.save.key, JSON.stringify(v5));
const migratedLoad = core.save.load();
check('v5 save migrates through load', !!migratedLoad && migratedLoad.version === 6 && migratedLoad.nodes.indexOf('t2-auto-pry') >= 0, migratedLoad && migratedLoad.nodes);
globalThis.localStorage.removeItem(core.save.key);

// --------------------------------------------------------------------- //
setGroup('conservation-fuzz');
(function conservationFuzz() {
  const state = fresh();
  state.data.started = true;
  // A capable hand + tray so the fuzz exercises every transfer path many times.
  state.data.nodes = ['t1-tray', 't1-stack1', 't1-stack2', 't1-stack3'];
  state.data.challenge = 2;
  giveTray(state, 0);
  const rng = makeRng(20261101);
  let exported = 0;
  let eaten = 0;
  let violations = 0;
  const coverage = { pry: 0, take: 0, place: 0, tableTake: 0, pour: 0, pick: 0, placeTable: 0, placeTray: 0, unwrap: 0, trayPick: 0, eat: 0, deposit: 0, exportTray: 0, autoTake: 0, autoUnwrap: 0, autoExport: 0, trayMove: 0 };
  function invariant(tag) {
    const data = state.data;
    if (data.version !== 6) { violations += 1; return; }
    if (data.pile.length !== 50) violations += 1;
    for (const boxes of data.pile) if (!(boxes >= 0 && boxes <= 8)) { violations += 1; break; }
    if (data.hand.length > core.hand.capacity(state)) violations += 1;
    for (const box of data.table) if (box && (box.open !== false || box.chocolates < 1 || box.chocolates > 60)) { violations += 1; break; }
    const seenFixed = {};
    for (const stack of data.stacks) {
      if (!hexOk(stack.remaining)) { violations += 1; break; }
      const count = core.stacks.popcount(stack.remaining);
      if (count <= 0 || count > 60) { violations += 1; break; }
      if (stack.slot >= 0) {
        if (seenFixed[stack.slot]) { violations += 1; break; }
        seenFixed[stack.slot] = true;
      }
    }
    if (data.tray) {
      if (data.tray.chocolates < 0 || data.tray.chocolates > TRAY_CAP) violations += 1;
      if (!wholeTrayOnTable(data)) violations += 1;
    }
    if (data.golden !== null) violations += 1;
    if (data.cratesCleared < data.cratesOpened) violations += 1;
    const expected = 24000 - exported - eaten;
    if (core.totalChocolates(state) !== expected) {
      violations += 1;
      if (violations <= 5) console.log('INV total ' + tag + ' expected ' + expected + ' actual ' + core.totalChocolates(state));
    }
    if (Math.abs(data.foil - (data.chocolatesUnwrapped + data.chocolatesExported)) > 1e-9) {
      violations += 1;
      if (violations <= 5) console.log('INV foil ' + tag + ' foil=' + data.foil + ' unwrapped=' + data.chocolatesUnwrapped + ' exported=' + data.chocolatesExported);
    }
  }
  for (let i = 0; i < 1000; i += 1) {
    invariant('pre ' + i);
    const kind = randInt(rng, 17);
    const handFree = core.hand.free(state);
    const hasBox = core.hand.boxCount(state) > 0;
    const chocolateState = core.hand.chocolateState(state);
    if (kind === 0) {
      if (handFree > 0) {
        const open = core.openCrates(state);
        if (open.length && core.takeBox(state, open[randInt(rng, open.length)]).ok) coverage.take += 1;
        else if (core.pryCrate(state, randInt(rng, 10)).ok) coverage.pry += 1;
      }
    } else if (kind === 1) {
      if (hasBox) {
        const slot = core.freeSlot(state);
        if (slot !== null && core.placeBox(state, slot).ok) coverage.place += 1;
      } else if (handFree > 0) {
        const open = core.openCrates(state);
        if (open.length && core.takeBox(state, open[randInt(rng, open.length)]).ok) coverage.take += 1;
      }
    } else if (kind === 2) {
      const boxes = [];
      for (let slot = 0; slot < 5; slot += 1) if (state.data.table[slot]) boxes.push(slot);
      if (boxes.length && core.takeTableBox(state, boxes[randInt(rng, boxes.length)]).ok) coverage.tableTake += 1;
    } else if (kind === 3) {
      const boxes = [];
      for (let slot = 0; slot < 5; slot += 1) if (state.data.table[slot]) boxes.push(slot);
      if (boxes.length && core.pourBox(state, boxes[randInt(rng, boxes.length)]).ok) coverage.pour += 1;
    } else if (kind === 4 || kind === 5 || kind === 6) {
      const stacks = core.stacks.list(state);
      const wantWrapped = chocolateState !== 'bare';
      const candidates = stacks.filter(function (stack) { return stack.wrapped === wantWrapped; });
      const target = candidates.length ? candidates[randInt(rng, candidates.length)] : null;
      if (target && handFree > 0 && core.pickChocolate(state, target.stackId).ok) coverage.pick += 1;
    } else if (kind === 7) {
      if (chocolateState === 'wrapped' && core.unwrapHeld(state).ok) coverage.unwrap += 1;
      else {
        const wrappedStacks = core.stacks.list(state).filter(function (stack) { return stack.wrapped === true; });
        if (wrappedStacks.length && handFree > 0 && core.pickChocolate(state, wrappedStacks[randInt(rng, wrappedStacks.length)].stackId).ok) {
          coverage.pick += 1;
          if (core.unwrapHeld(state).ok) coverage.unwrap += 1;
        }
      }
    } else if (kind === 8) {
      if (core.placeChocolates(state, { kind: 'table', x: 1.9 + rng() * 1.2, z: 0.2 + rng() * 0.9 }).ok) coverage.placeTable += 1;
    } else if (kind === 9) {
      if (core.placeChocolates(state, { kind: 'tray' }).ok) coverage.placeTray += 1;
    } else if (kind === 10) {
      const result = core.depositHeldChocolates(state);
      if (result.ok) { exported += result.count; coverage.deposit += 1; }
    } else if (kind === 11) {
      if (trayCount(state) > 0 && handFree > 0 && core.pickTrayChocolate(state).ok) coverage.trayPick += 1;
    } else if (kind === 12) {
      const bare = core.stacks.list(state).filter(function (stack) { return stack.wrapped === false && stack.goldenBit === null; })[0];
      const result = bare ? core.eatChocolate(state, { kind: 'stack', stackId: bare.stackId }) : core.eatChocolate(state, { kind: 'tray' });
      if (result.ok) { eaten += 1; coverage.eat += 1; }
    } else if (kind === 13) {
      const result = core.exportTray(state);
      if (result.ok) { exported += result.count; coverage.exportTray += 1; }
    } else if (kind === 14) {
      if (core.autoTakeBoxToTable(state, randInt(rng, PILE_LENGTH_JS)).ok) coverage.autoTake += 1;
    } else if (kind === 15) {
      const boxes = [];
      for (let slot = 0; slot < 5; slot += 1) if (state.data.table[slot]) boxes.push(slot);
      if (boxes.length && core.autoUnwrapPiece(state, boxes[randInt(rng, boxes.length)]).ok) coverage.autoUnwrap += 1;
    } else {
      const bareStacks = core.stacks.list(state).filter(function (stack) { return stack.wrapped === false; });
      let result = null;
      if (bareStacks.length) result = core.autoExportPiece(state, { kind: 'stack', stackId: bareStacks[randInt(rng, bareStacks.length)].stackId });
      if (!result || !result.ok) result = core.autoExportPiece(state, { kind: 'tray' });
      if (result && result.ok) { exported += 1; coverage.autoExport += 1; } else if (core.setTrayPosition(state, 1.6 + rng() * 1.6, 0.3 + rng() * 0.7).ok) coverage.trayMove += 1;
    }
    invariant('post ' + i);
  }
  check('1000 random v6 operations leave the stock conserved', violations === 0, violations);
  eq('fuzz final stock = 24,000 - exported - eaten', core.totalChocolates(state), 24000 - exported - eaten);
  check('fuzz keeps the 2-FOIL economy identity', Math.abs(state.data.foil - (state.data.chocolatesUnwrapped + state.data.chocolatesExported)) < 1e-9, [state.data.foil, state.data.chocolatesUnwrapped, state.data.chocolatesExported]);
  check('fuzz reached the manual line', coverage.pry >= 2 && coverage.take >= 2 && coverage.place >= 1 && coverage.pour >= 1 && coverage.pick >= 3 && coverage.unwrap >= 1, coverage);
  check('fuzz reached the window', coverage.deposit + coverage.exportTray >= 1, coverage);
  check('fuzz reached the automation primitives', coverage.autoTake >= 1 && coverage.autoUnwrap >= 1 && coverage.autoExport >= 1, coverage);
  check('fuzz reached the tray', coverage.placeTray + coverage.trayPick >= 1, coverage);
  check('fuzz reached eat', coverage.eat >= 1, coverage);
  check('fuzz keeps a coherent challenge state', state.data.challenge >= 2 && state.data.challenge <= 3, state.data.challenge);
  console.log('FUZZCOVER ' + JSON.stringify(coverage));
})();

// --------------------------------------------------------------------- //
setGroup('select-contract');
check('GW.core.select present', !!select && typeof select.classify === 'function' && typeof select.pick === 'function');
eq('select constants', [select.TARGET, select.BLOCKER, select.IGNORE, select.BLOCKED, select.NONE], ['target', 'blocker', 'ignore', 'blocked', 'none']);
eq('shell lookahead window exposed', select.SHELL_LOOKAHEAD, 12);
eq('classify unknown type -> ignore', select.classify({ type: 'nope' }, {}).kind, 'ignore');
eq('classify null -> ignore', select.classify(null, {}).kind, 'ignore');
eq('pick empty -> none', select.pick([]).verdict, 'none');
eq('golden hit ignored while hidden', select.classify({ type: 'golden' }, { data: { golden: { state: 'hidden' } } }).verdict, 'ignore');
eq('golden hit targets while revealed', select.classify({ type: 'golden' }, { data: { golden: { state: 'revealed' } } }).action, 'golden');
eq('detector hit targets prompt-only', select.classify({ type: 'detector' }, {}).action, 'detector');
eq('table-box action is pour', select.classify({ type: 'table-box', slot: 0 }, { data: { table: [{ chocolates: 60, open: false }] } }).action, 'pour');

// --------------------------------------------------------------------- //
// Optional integration groups: run only when the owning module is present.
// --------------------------------------------------------------------- //
if (loaded['golden.js'] && realGoldenModule) {
  GW.core.golden = realGoldenModule;
  setGroup('golden-module-interface');
  const frozen = ['normalize', 'ensureDetector', 'onChallengeThree', 'onCrateOpened', 'onTakeBox', 'onTakeTableBox',
    'onPlaceBox', 'onPourBox', 'onPick', 'onPlaceChocolates', 'onUnwrapHeld', 'reveal', 'claim', 'positionOf', 'hint'];
  for (const name of frozen) check('golden.js exposes ' + name, typeof realGoldenModule[name] === 'function');
  const normalizedDemo = core.createState({ mode: 'demo', rng: function () { return 0.5; } });
  check('demo normalises with the real golden module', normalizedDemo.data.version === 6 && normalizedDemo.data.golden === null);
  const legacyC3 = {
    version: 5, started: true, foil: 0, chocolatesRecycled: 0, cratesOpened: 0,
    nodes: ['t3-magnet'], challenge: 3, huntPieces: 0, huntGolden: 1, elapsedMs: 1,
    sugarRushMsLeft: 0, pile: new Array(50).fill(8), openCrates: [], hand: [],
    table: [null, null, null, null, null], stacks: [], tray: null, pry: {},
  };
  const migratedGolden = core.normalizeData(legacyC3);
  check('migrated C3 golden canonical with the real module',
    migratedGolden.golden === null
      || (typeof migratedGolden.golden === 'object'
        && ['detector', 'lastBox'].indexOf(migratedGolden.golden.mode) >= 0
        && ['pending', 'hidden', 'revealed', 'claimed'].indexOf(migratedGolden.golden.state) >= 0),
    migratedGolden.golden);
} else {
  skipped('golden-module-interface', loaded['golden.js'] ? 'load error: ' + loadErrors['golden.js'] : 'core/golden.js not written yet');
}
if (loaded['automation.js'] && realAutomationModule) {
  GW.core.automation = realAutomationModule;
  setGroup('automation-module-interface');
  for (const name of ['tick', 'status', 'reset', 'normalize', 'onNodeBought', 'pauseReason']) {
    check('automation.js exposes ' + name, typeof realAutomationModule[name] === 'function');
  }
  GW.core.automation = realAutomationModule;
  const automationNormalized = core.normalizeData({ version: 6, started: true, pile: new Array(50).fill(8), automation: { jobs: [{ stage: 1, slot: 0 }], reservations: [] } });
  check('automation.normalize returns >1 job canonical shape', !!automationNormalized.automation && Array.isArray(automationNormalized.automation.jobs));
  check('automation.normalize nests the stage-2 job (old slot-only -> pour)', (function () {
    const pourJob = realAutomationModule.normalize({ jobs: [{ stage: 2, slot: 0 }], reservations: [] }).jobs[0];
    const unwrapJob = realAutomationModule.normalize({ jobs: [{ stage: 2, slot: 0, phase: 'unwrap', stackId: 2 }], reservations: [] }).jobs[0];
    const badPhase = realAutomationModule.normalize({ jobs: [{ stage: 2, slot: 0, phase: 'unwrap' }], reservations: [] }).jobs[0];
    return pourJob.phase === 'pour' && unwrapJob.phase === 'unwrap' && unwrapJob.stackId === 2 && badPhase.phase === 'pour';
  })());
  check('automation stage 2 pours first, then unwraps the heap', (function () {
    const state = fresh();
    state.data.started = true;
    state.data.challenge = 2;
    state.data.nodes = ['t2-auto-unwrap'];
    state.data.table[0] = { chocolates: 60, open: false, auto: true };
    const beforeTotal = core.totalChocolates(state);
    for (let i = 0; i < 40; i += 1) core.tick(state, 100);
    const poured = eventsOf(state, 'autoPourBox');
    return poured.length === 1 && poured[0].slot === 0 && poured[0].count === 60
      && state.data.table[0] === null
      && state.data.stacks.some(function (stack) { return stack.slot === 0 && stack.wrapped === true; })
      && eventsOf(state, 'autoUnwrapPiece').length >= 1
      && state.data.chocolatesUnwrapped >= 1
      && state.data.manualUnwrapped === 0
      && core.totalChocolates(state) === beforeTotal;
  })());
} else {
  skipped('automation-module-interface', loaded['automation.js'] ? 'load error: ' + loadErrors['automation.js'] : 'core/automation.js not written yet');
}
GW.core.automation = realAutomationModule;
if (economyV6) {
  setGroup('economy-v6-integration');
  const claimState = fresh();
  claimState.data.challenge = 3;
  claimState.data.golden = { mode: 'detector', state: 'revealed', source: 'detector', x: 2.0, y: 1.0, z: 0.2 };
  const claimed = core.claimGolden(claimState);
  check('economy.claimGolden claims a revealed golden', !!claimed && claimed.ok === true && claimState.ended === true, claimed);
  check('goldenClaimed event fired', eventsOf(claimState, 'goldenClaimed').length === 1);
  bad('economy.claimGolden rejects a hidden golden', core.claimGolden((function () {
    const state = fresh();
    state.data.challenge = 3;
    state.data.golden = { mode: 'detector', state: 'hidden' };
    return state;
  })()), 'notRevealed');
  const demoRun = demoState();
  tickMs(demoRun, 6600);
  check('DEMO v6 reveals the golden within 6 s', !!(demoRun.data.golden && demoRun.data.golden.state === 'revealed')
    || eventsOf(demoRun, 'goldenReveal').length >= 1, demoRun.data.golden);
} else {
  skipped('economy-v6-integration', loaded['economy.js'] ? 'core/economy.js still v0.7.3 (auto-rules pending)' : 'core/economy.js missing');
}
function tickMs(state, ms) {
  let left = ms;
  while (left > 0) {
    const step = Math.min(100, left);
    core.tick(state, step);
    left -= step;
  }
}

closeGroup();
const modules = Object.keys(loaded).map(function (name) { return name + '=' + (loaded[name] ? 'ok' : 'absent'); }).join(',');
console.log('MODULES ' + modules);
for (const name of Object.keys(loadErrors)) console.log('LOADFAIL ' + name + ' :: ' + loadErrors[name].slice(0, 300));
console.log('RESULT pass=' + pass + ' fail=' + fail + ' skip=' + skip);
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
    parser = argparse.ArgumentParser(description="Run the v0.7.7 core rules test suite (Python + Node).")
    parser.add_argument("--node", default=None, help="path to the Node executable (default: found on PATH)")
    parser.add_argument("--verbose", action="store_true", help="print every passing check")
    parser.add_argument("--strict-skips", action="store_true", help="treat SKIP results (other modules absent) as failures")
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
    js_skip = 0
    groups: list[str] = []
    failure_lines: list[str] = []
    skip_lines: list[str] = []
    coverage_lines: list[str] = []
    modules_line = ""
    result_line = None
    for line in stdout.splitlines():
        if line.startswith("GROUP "):
            groups.append(line[len("GROUP "):])
        elif line.startswith("FAIL "):
            failure_lines.append(line[len("FAIL "):])
        elif line.startswith("SKIP "):
            skip_lines.append(line[len("SKIP "):])
        elif line.startswith("FUZZCOVER "):
            coverage_lines.append(line[len("FUZZCOVER "):])
        elif line.startswith("MODULES "):
            modules_line = line[len("MODULES "):]
        elif line.startswith("LOADFAIL "):
            skip_lines.append("(module load) " + line[len("LOADFAIL "):])
        elif line.startswith("RESULT "):
            match = re.search(r"pass=(\d+)\s+fail=(\d+)\s+skip=(\d+)", line)
            if match:
                js_pass = int(match.group(1))
                js_fail = int(match.group(2))
                js_skip = int(match.group(3))
            result_line = line
    if args.verbose:
        for line in stdout.splitlines():
            if line.startswith("GROUP "):
                print(f"  {line}")
    for line in failure_lines:
        print(f"  FAIL {line}")
    for line in skip_lines:
        print(f"  SKIP {line}")
    if coverage_lines:
        print(f"[core_test] fuzz coverage: {coverage_lines[-1]}")
    if modules_line:
        print(f"[core_test] core modules: {modules_line}")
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
    print(f"[core_test] node behaviour: {js_pass} pass / {js_fail} fail / {js_skip} skip across {len(groups)} groups")
    print(f"[core_test] TOTAL: {total_pass} pass / {total_fail} fail / {js_skip} skip")
    if total_fail == 0 and (js_skip == 0 or not args.strict_skips):
        if js_skip:
            print(f"[core_test] PASS (unit contract) - {js_skip} integration checks skipped until other owners land golden/automation/economy")
        else:
            print("[core_test] PASS - v0.7.7 core rules match docs/16 + docs/19 §5.2 + docs/20 §2")
        return 0
    print("[core_test] FAIL - see failing checks above", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
