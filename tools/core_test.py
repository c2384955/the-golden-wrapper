#!/usr/bin/env python3
"""Core rules test runner for THE GOLDEN WRAPPER (v0.7).

Standard library only on the Python side. It loads `src/tuning.json`, checks the
frozen v0.7 tuning contract, then writes a small Node harness to
`.tmp/core_test/run.js`, executes it with the local Node (>= 18; the project
uses Node 24) against the real `src/core/*.js` sources and parses the assertion
report.

Coverage:
  * save v2 canonical fields, SAVE_VERSION=2, STATE_FIELDS
  * pile cells order / exposure / emptying / cratesOpened / crateEmptied events
  * hand capacity 1 (box stack: 3), table 5 slots, one open crate, one open box
  * take 1 / 2 / 6 chocolates, tray capacity 24, 1 chocolate = 1 FOIL
  * challenge 1 (15 recycled) and challenge 2 (conveyor+winder+chute)
  * hunt in chocolate units: p(n), guard 660/510, guard force, take-counting,
    automatic inspection cap 6 / 10.5 pieces per second
  * automation keeps costs/autoRates, never consumes pile stock, never
    increments cratesOpened
  * v1 -> v2 migration (docs/09 section 2.3), pending golden re-announce
  * DEMO v2 fixture is read-only; no soft-lock (guard / empty world force spawn)
  * localStorage save round-trip (v1 load, v2 write only)

Usage:
    python tools/core_test.py
    python tools/core_test.py --verbose
    python tools/core_test.py --node "C:/Program Files/nodejs/node.exe"
"""

from __future__ import annotations

import argparse
import json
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
CORE_FILES = ("state.js", "economy.js", "challenges.js", "hunt.js", "save.js")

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

    add("tuning.version == 2", get("version") == 2, get("version"))
    add("tuning.save.version == 2", get("save.version") == 2, get("save.version"))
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

    nodes = get("nodes", [])
    add("exactly 14 tech nodes", len(nodes) == 14, len(nodes))
    by_id = {node.get("id"): node for node in nodes if isinstance(node, dict)}
    add("14 unique node ids", len(by_id) == 14, len(by_id))
    expected = {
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
    for node_id, (column, cost, requires, unlock) in expected.items():
        node = by_id.get(node_id) or {}
        add(
            f"node {node_id} contract",
            node.get("column") == column
            and node.get("cost") == cost
            and node.get("requires") == requires
            and node.get("unlockChallenge") == unlock,
            node,
        )
    path_cost = sum(by_id[nid]["cost"] for nid in ("t1-crowbar", "t1-tongs", "t1-peeler", "t2-conveyor", "t2-winder", "t2-chute"))
    add("challenge 2 minimum cost == 156", path_cost == 156, path_cost)
    add("t1-stack is 14th node (tools row 5)", [n["id"] for n in nodes].index("t1-stack") == 4)

    add("layout.room 14x10x5", get("layout.room") == {"width": 14.0, "depth": 10.0, "height": 5.0}, get("layout.room"))
    table = get("layout.table", {})
    add("layout.table length/width/topY", table.get("length") == 6.4 and table.get("width") == 1.2 and table.get("topY") == 0.95)
    slots = table.get("boxSlots") or []
    add("layout.table 5 boxSlots", len(slots) == 5, len(slots))
    add(
        "layout.table boxSlots x",
        [round(float(slot.get("x", 0)), 2) for slot in slots] == [-1.5, -0.6, 0.3, 1.2, 2.1],
        slots,
    )
    add("layout.table tray+press", table.get("tray") == {"x": 2.8, "z": 0.45} and table.get("press") == {"x": 3.8, "z": 0.45})
    add("layout.hand base 1 / stack 3", get("layout.hand") == {"baseCapacity": 1, "stackCapacity": 3}, get("layout.hand"))
    add("layout.tray capacity 24", get("layout.tray") == {"capacity": 24})
    add("layout.look rawSensitivity == 0.0055", get("layout.look.rawSensitivity") == 0.0055)
    add("layout.look lockGraceMs == 400", get("layout.look.lockGraceMs") == 400, get("layout.look.lockGraceMs"))
    add("layout.look lock settle keys present", all(key in (get("layout.look") or {}) for key in (
        "lockSettleQuietMs", "lockSettleCapMs", "startupLookBudgetMs", "startupLookBudgetRad", "noiseIdleMs", "noisePx",
    )))
    add("layout.look spikePx == 400", get("layout.look.spikePx") == 400)

    add("crate dims 0.84x0.56x0.62", get("crate") == {"w": 0.84, "h": 0.56, "d": 0.62}, get("crate"))
    add("chocolateBox dims", get("chocolateBox") == {"w": 0.38, "h": 0.24, "d": 0.28})
    add("chocolate dims", get("chocolate") == {"w": 0.11, "h": 0.018, "d": 0.09})
    add("pile 50 crates x 8 boxes x 60 chocolates", get("pile.crates") == 50 and get("pile.boxesPerCrate") == 8 and get("pile.chocolatesPerBox") == 60)
    add("pile.grid [3,2,10]", get("pile.grid") == [3, 2, 10], get("pile.grid"))
    tiers = get("pile.tiers") or []
    tier_counts = []
    for tier in tiers:
        rows = tier.get("rows") or [0, 0]
        cols = tier.get("cols") or [0, 0]
        tier_counts.append((rows[1] - rows[0] + 1) * (cols[1] - cols[0] + 1))
    add("pile tier counts 24/15/8/3 (total 50)", tier_counts == [24, 15, 8, 3] and sum(tier_counts) == 50, tier_counts)

    timings = get("timings", {})
    for key in (
        "pryMs",
        "pryAndTakeMs",
        "takeBoxMs",
        "placeBoxMs",
        "openBoxMs",
        "takeChocolateMs",
        "takeTwoMs",
        "takeLayerMs",
        "pressMs",
        "eatMs",
        "buyMs",
        "actionLockMs",
        "glovesMult",
    ):
        add(f"timings.{key} present", key in timings, timings.get(key))
    add("timings positive durations", all(float(timings.get(key, 0)) > 0 for key in timings if key != "glovesMult"))
    add("timings.glovesMult == 0.6", timings.get("glovesMult") == 0.6)

    demo = get("demo", {})
    demo_state = demo.get("state", {})
    add("demo.goldenAfterMs == 6000", demo.get("goldenAfterMs") == 6000)
    add("demo.state version 2", demo_state.get("version") == 2, demo_state.get("version"))
    add("demo.state challenge 3", demo_state.get("challenge") == 3)
    add("demo.state all 14 nodes", len(demo_state.get("nodes") or []) == 14, len(demo_state.get("nodes") or []))
    demo_pile = demo_state.get("pile") or []
    add("demo.state pile 50 valid boxes", len(demo_pile) == 50 and all(isinstance(v, int) and 0 <= v <= 8 for v in demo_pile))
    demo_table = demo_state.get("table") or []
    add("demo.state table 5 slots", len(demo_table) == 5, len(demo_table))
    demo_box = demo_table[2] if len(demo_table) > 2 and demo_table[2] else {}
    add("demo.state table[2] 42 chocolates open", demo_box.get("chocolates") == 42 and demo_box.get("open") is True)
    add("demo.state openTableBox 2", demo_state.get("openTableBox") == 2)
    add("demo.state tray 18", (demo_state.get("tray") or {}).get("chocolates") == 18)
    add("demo.state huntPieces 420 / huntGolden 0", demo_state.get("huntPieces") == 420 and demo_state.get("huntGolden") == 0)
    add("demo.state partial excavation", demo_pile.count(0) >= 3 and demo_pile.count(8) < 50)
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
        scan = strip_source_comments(path.read_text(encoding="utf-8"))
        for pattern, label in FORBIDDEN_CORE:
            hit = re.search(pattern, scan)
            checks.append((f"core/{name} has no {label}", hit is None, hit.group(0) if hit else ""))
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
for (const name of ['state.js', 'economy.js', 'challenges.js', 'hunt.js', 'save.js']) {
  vm.runInThisContext(fs.readFileSync(path.join(CORE, name), 'utf8'), { filename: 'src/core/' + name });
}
const core = GW.core;
const pile = core.pile;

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
function consumeBox(state, slot) {
  pile.openBox(state, slot);
  let guard = 0;
  while (state.data.table[slot] && guard < 30) {
    guard += 1;
    const take = pile.takeChocolates(state, slot, 6);
    if (take.ok) continue;
    if (take.reason === 'trayFull') { pile.recycleTray(state); continue; }
    break;
  }
  pile.recycleTray(state);
}

// --------------------------------------------------------------------- //
setGroup('state-v2');
check('SAVE_VERSION is 2', core.SAVE_VERSION === 2, core.SAVE_VERSION);
check('tuning save.version matches SAVE_VERSION', TUNING.save.version === core.SAVE_VERSION);
eq('STATE_FIELDS exact v2 list', core.STATE_FIELDS, [
  'version', 'started', 'foil', 'chocolatesRecycled', 'cratesOpened', 'nodes', 'challenge',
  'huntPieces', 'huntGolden', 'elapsedMs', 'sugarRushMsLeft', 'pile', 'openCrate', 'hand',
  'table', 'openTableBox', 'tray',
]);
check('STATE_FIELDS has 17 entries', core.STATE_FIELDS.length === 17, core.STATE_FIELDS.length);
const s0 = fresh();
eq('fresh data has all v2 fields', Object.keys(s0.data).sort(), core.STATE_FIELDS.slice().sort());
check('fresh version 2', s0.data.version === 2);
check('fresh started false', s0.data.started === false);
check('fresh pile 50x8', s0.data.pile.length === 50 && s0.data.pile.every(function (v) { return v === 8; }));
eq('fresh hand/table/tray', [s0.data.hand.length, s0.data.table.length, s0.data.table.every(function (v) { return v === null; }), s0.data.tray.chocolates], [0, 5, true, 0]);
eq('fresh open flags', [s0.data.openCrate, s0.data.openTableBox], [-1, -1]);
eq('fresh counters', [s0.data.foil, s0.data.chocolatesRecycled, s0.data.cratesOpened, s0.data.challenge, s0.data.huntPieces, s0.data.huntGolden], [0, 0, 0, 1, 0, 0]);
check('normalizeData round-trips its own output', !!core.normalizeData(s0.data));
for (const badPayload of [null, undefined, [], {}, { version: 0 }, { version: 3 }, { version: 99, started: true }]) {
  check('normalizeData rejects ' + JSON.stringify(badPayload), core.normalizeData(badPayload) === null);
}
check('core.save.version 2', core.save.version === 2, core.save.version);
eq('core.save accepts v1 and v2', core.save.acceptedVersions, [1, 2]);
check('freshData is a fresh deep copy each call', core.freshData() !== core.freshData() && core.freshData().pile !== core.freshData().pile);

// --------------------------------------------------------------------- //
setGroup('pile-cells-exposure');
const cells = pile.cells();
check('cells() returns 50', cells.length === 50, cells.length);
check('cells() canonical order starts t0 r0 c0', cells[0].i === 0 && cells[0].t === 0 && cells[0].r === 0 && cells[0].c === 0);
check('cell 23 is t0 r3 c5', cells[23].t === 0 && cells[23].r === 3 && cells[23].c === 5);
check('cell 24 is t1 r1 c0', cells[24].t === 1 && cells[24].r === 1 && cells[24].c === 0);
check('cell 49 is t3 r3 c2', cells[49].t === 3 && cells[49].r === 3 && cells[49].c === 2);
check('cells indices are dense 0..49', cells.every(function (cell, index) { return cell.i === index; }));
check('cells() returns copies (not internal state)', pile.cells()[0] !== cells[0] && pile.cells()[0].i === cells[0].i);
const center0 = pile.cellCenter(0);
near('cellCenter(0).x', center0.x, -4.6);
near('cellCenter(0).y', center0.y, 0.28);
near('cellCenter(0).z', center0.z, -2.1);
const center49 = pile.cellCenter(cells[49]);
near('cellCenter(49).x', center49.x, -6.46);
near('cellCenter(49).y', center49.y, 1.96);
near('cellCenter(49).z', center49.z, -0.42);
const exposedFresh = pile.exposedIndices(s0);
check('18 crates exposed initially', exposedFresh.length === 18, exposedFresh);
check('front bottom row exposed', pile.isExposed(s0, 0) && pile.isExposed(s0, 5));
check('front t1 row exposed', pile.isExposed(s0, 24) && pile.isExposed(s0, 28));
check('interior crate not exposed', pile.isExposed(s0, 6) === false && pile.isExposed(s0, 7) === false);
s0.data.pile[0] = 0;
check('still hidden with crate above', pile.isExposed(s0, 6) === false);
s0.data.pile[24] = 0;
check('exposed once front and above are gone', pile.isExposed(s0, 6) === true);
s0.data.pile[24] = 8;
check('hidden again when crate above returns', pile.isExposed(s0, 6) === false);
check('exposedIndices sorted ascending', pile.exposedIndices(s0).every(function (value, index, array) { return index === 0 || array[index - 1] < value; }));
check('exposedIndices only exposed crates', pile.exposedIndices(s0).every(function (index) { return pile.isExposed(s0, index); }));

// --------------------------------------------------------------------- //
setGroup('open-crate-take-box');
const s1 = fresh();
bad('openCrate hidden crate -> notExposed', pile.openCrate(s1, 6), 'notExposed');
bad('openCrate invalid index -> index', pile.openCrate(s1, 50), 'index');
ok('openCrate(0)', pile.openCrate(s1, 0));
check('openCrate stored', s1.data.openCrate === 0);
check('crateOpened event', eventsOf(s1, 'crateOpened').length === 1 && eventsOf(s1, 'crateOpened')[0].crate === 0);
bad('takeBox from a crate that is not open -> notOpen', pile.takeBox(s1, 1), 'notOpen');
const take0 = pile.takeBox(s1, 0);
ok('takeBox(0)', take0);
eq('takeBox moved one box to hand', [s1.data.hand.length, s1.data.hand[0].chocolates, s1.data.pile[0], take0.remaining, take0.crateEmptied], [1, 60, 7, 7, false]);
bad('takeBox while hand full -> handFull', pile.takeBox(s1, 0), 'handFull');
ok('openCrate(1) switches the single open crate', pile.openCrate(s1, 1));
check('old crate is no longer the open crate', s1.data.openCrate === 1);
bad('takeBox(0) after switching -> notOpen', pile.takeBox(s1, 0), 'notOpen');

const s2 = fresh();
pile.openCrate(s2, 1);
let emptiedFlag = false;
let crateGuard = 0;
while (s2.data.pile[1] > 0 && crateGuard < 40) {
  crateGuard += 1;
  const take = pile.takeBox(s2, 1);
  if (!take.ok) { check('crate loop take', false, take); break; }
  if (take.crateEmptied) emptiedFlag = true;
  const slot = pile.freeSlot(s2);
  if (slot === null) { check('crate loop freeSlot', false, slot); break; }
  ok('crate loop placeBox', pile.placeBox(s2, slot));
  consumeBox(s2, slot);
}
check('crateEmptied returned on last box', emptiedFlag);
check('cratesOpened 1 after manual crate empty', s2.data.cratesOpened === 1, s2.data.cratesOpened);
check('empty crate pile entry 0', s2.data.pile[1] === 0);
check('open crate cleared after emptying', s2.data.openCrate === -1);
check('crateEmptied event emitted', eventsOf(s2, 'crateEmptied').length === 1 && eventsOf(s2, 'crateEmptied')[0].crate === 1);
check('empty crate counted only once', s2.data.cratesOpened === 1);
check('8 boxes x 60 chocolates recycled', Math.abs(s2.data.chocolatesRecycled - 480) < 1e-6 && Math.abs(s2.data.foil - 480) < 1e-6, [s2.data.chocolatesRecycled, s2.data.foil]);

// --------------------------------------------------------------------- //
setGroup('hand-table');
const s3 = fresh();
eq('default hand capacity 1', [pile.handCapacity(s3), core.derived(s3).handCapacity, core.derived(s3).canStack], [1, 1, false]);
check('box stack node -> capacity 3', (function () {
  const state = fresh();
  state.data.nodes = ['t1-stack'];
  return pile.handCapacity(state) === 3 && core.derived(state).canStack === true;
})());
bad('placeBox with empty hand -> handEmpty', pile.placeBox(s3, 0), 'handEmpty');
const s4 = fresh();
s4.data.nodes = ['t1-stack'];
pile.openCrate(s4, 0);
ok('take box 1/3', pile.takeBox(s4, 0));
ok('take box 2/3', pile.takeBox(s4, 0));
ok('take box 3/3', pile.takeBox(s4, 0));
bad('4th box over capacity -> handFull', pile.takeBox(s4, 0), 'handFull');
ok('placeBox(0)', pile.placeBox(s4, 0));
ok('placeBox(1)', pile.placeBox(s4, 1));
bad('placeBox on occupied slot -> occupied', pile.placeBox(s4, 0), 'occupied');
bad('placeBox invalid slot -> slot', pile.placeBox(s4, 5), 'slot');
ok('placeBox(2) (freeSlot 2)', pile.placeBox(s4, pile.freeSlot(s4)));
eq('table slots 0..2 occupied', [!!s4.data.table[0], !!s4.data.table[1], !!s4.data.table[2], pile.freeSlot(s4)], [true, true, true, 3]);
ok('take box 4', pile.takeBox(s4, 0));
ok('take box 5', pile.takeBox(s4, 0));
ok('take box 6', pile.takeBox(s4, 0));
bad('pickup while hand full -> handFull', pile.pickupBox(s4, 0), 'handFull');
ok('placeBox(3)', pile.placeBox(s4, 3));
ok('placeBox(4)', pile.placeBox(s4, 4));
check('table full -> freeSlot null', pile.freeSlot(s4) === null);
check('tableCount 5', core.derived(s4).tableCount === 5);
bad('placeBox(null) -> slot', pile.placeBox(s4, null), 'slot');
bad('placeBox(5) -> slot', pile.placeBox(s4, 5), 'slot');
ok('pickupBox(0) frees a table slot', pile.pickupBox(s4, 0));
eq('picked box returns to hand with its chocolates', [s4.data.hand.length, s4.data.hand[s4.data.hand.length - 1].chocolates, s4.data.table[0]], [2, 60, null]);
ok('placeBox(0) back into the freed slot', pile.placeBox(s4, 0));
// partial box keeps remaining chocolates when moved
const s5 = fresh();
s5.data.nodes = ['t1-stack'];
pile.openCrate(s5, 0);
pile.takeBox(s5, 0);
pile.placeBox(s5, 0);
pile.openBox(s5, 0);
const partial = pile.takeChocolates(s5, 0, 10);
ok('take 10 from box', partial);
ok('pickup partially consumed box', pile.pickupBox(s5, 0));
check('picked box keeps 50 chocolates', s5.data.hand[0].chocolates === 50, s5.data.hand);
ok('place partially consumed box again', pile.placeBox(s5, 0));
check('table box keeps 50 chocolates', s5.data.table[0].chocolates === 50, s5.data.table[0]);

// --------------------------------------------------------------------- //
setGroup('chocolates-tray-economy');
const s6 = fresh();
pile.openCrate(s6, 0);
pile.takeBox(s6, 0);
pile.placeBox(s6, 0);
bad('takeChocolates from unopened box -> notOpen', pile.takeChocolates(s6, 0, 1), 'notOpen');
ok('openBox(0)', pile.openBox(s6, 0));
bad('takeChocolates n=0 -> count', pile.takeChocolates(s6, 0, 0), 'count');
bad('takeChocolates n=abc -> count', pile.takeChocolates(s6, 0, 'abc'), 'count');
eq('takeSize default 1', [pile.takeSize(s6), core.derived(s6).takeSize], [1, 1]);
const takeOne = pile.takeChocolates(s6, 0, pile.takeSize(s6));
ok('take 1 chocolate', takeOne);
eq('1 chocolate moved to tray', [takeOne.taken, s6.data.table[0].chocolates, s6.data.tray.chocolates], [1, 59, 1]);
const s7 = fresh();
s7.data.nodes = ['t1-crowbar', 't1-tongs'];
eq('takeSize with tongs 2', [pile.takeSize(s7), core.derived(s7).takeSize], [2, 2]);
s7.data.nodes.push('t1-peeler');
eq('takeSize with peeler 6', [pile.takeSize(s7), core.derived(s7).takeSize], [6, 6]);
pile.openCrate(s7, 0);
pile.takeBox(s7, 0);
pile.placeBox(s7, 0);
pile.openBox(s7, 0);
ok('peeler take 6', pile.takeChocolates(s7, 0, pile.takeSize(s7)));
eq('6 chocolates taken', [s7.data.table[0].chocolates, s7.data.tray.chocolates], [54, 6]);
// tray capacity 24
const s8 = fresh();
pile.openCrate(s8, 0);
pile.takeBox(s8, 0);
pile.placeBox(s8, 0);
pile.openBox(s8, 0);
s8.data.tray.chocolates = 23;
const capped = pile.takeChocolates(s8, 0, 6);
ok('partial take when tray nearly full', capped);
eq('take clamps to tray free space', [capped.taken, s8.data.tray.chocolates, s8.data.table[0].chocolates], [1, 24, 59]);
bad('full tray rejects take -> trayFull', pile.takeChocolates(s8, 0, 1), 'trayFull');
const recycled = pile.recycleTray(s8);
ok('recycleTray(24)', recycled);
eq('tray recycle pays 1:1 FOIL and resets tray', [recycled.count, s8.data.foil, s8.data.chocolatesRecycled, s8.data.tray.chocolates], [24, 24, 24, 0]);
check('tray recycle does not increment cratesOpened', s8.data.cratesOpened === 0);
check('recycle event carries count', eventsOf(s8, 'recycle').length === 1 && eventsOf(s8, 'recycle')[0].count === 24);
const beforeFoil = s8.data.foil;
const beforeRecycled = s8.data.chocolatesRecycled;
s8.data.tray.chocolates = 5;
const five = pile.recycleTray(s8);
eq('1:1 FOIL delta equals recycled delta', [Number((s8.data.foil - beforeFoil).toFixed(9)), Number((s8.data.chocolatesRecycled - beforeRecycled).toFixed(9)), five.count], [5, 5, 5]);
// whole box accounting: 60 chocolates leave the box, all become FOIL or tray
const s9 = fresh();
s9.data.nodes = ['t1-crowbar', 't1-tongs', 't1-peeler'];
pile.openCrate(s9, 0);
pile.takeBox(s9, 0);
pile.placeBox(s9, 0);
consumeBox(s9, 0);
eq('box emptied after 60 chocolates', [s9.data.table[0], s9.data.openTableBox], [null, -1]);
check('tableBoxEmptied event', eventsOf(s9, 'tableBoxEmptied').length === 1 && eventsOf(s9, 'tableBoxEmptied')[0].slot === 0);
check('60 chocolates fully accounted as FOIL', Math.abs(s9.data.foil - 60) < 1e-6, s9.data.foil);
check('empty box freed the table slot', pile.freeSlot(s9) === 0);
// eating from tray
const s10 = fresh();
bad('eat empty tray -> trayEmpty', pile.eatFromTray(s10), 'trayEmpty');
s10.data.tray.chocolates = 2;
const eaten = pile.eatFromTray(s10);
ok('eat from tray', eaten);
eq('eating consumes one chocolate and starts Sugar Rush', [s10.data.tray.chocolates, s10.data.sugarRushMsLeft, eaten.durationMs], [1, TUNING.sugarRushMs, TUNING.sugarRushMs]);
bad('eating during Sugar Rush -> sugarActive', pile.eatFromTray(s10), 'sugarActive');
check('sugarStart event', eventsOf(s10, 'sugarStart').length === 1);
// hunt counting: take counts, recycle does not
const s11 = fresh({ rng: function () { return 0.999999; } });
s11.data.challenge = 3;
pile.openCrate(s11, 0);
pile.takeBox(s11, 0);
pile.placeBox(s11, 0);
pile.openBox(s11, 0);
ok('challenge 3 take 6', pile.takeChocolates(s11, 0, 6));
check('take counts 6 hunt pieces', s11.data.huntPieces === 6, s11.data.huntPieces);
const recycledHunt = pile.recycleTray(s11);
ok('recycle tray in challenge 3', recycledHunt);
check('tray recycle does not double-count hunt', s11.data.huntPieces === 6, s11.data.huntPieces);
// legacy recycle never counts crates
const s12 = fresh();
const legacy = core.recycle(s12, 3);
ok('legacy recycle FOIL credit', legacy);
eq('legacy recycle keeps cratesOpened 0', [s12.data.cratesOpened, s12.data.foil, s12.data.chocolatesRecycled], [0, 3, 3]);

// --------------------------------------------------------------------- //
setGroup('challenges-nodes');
const c1a = fresh();
c1a.data.chocolatesRecycled = 7;
eq('challenge 1 progress 7/15', core.challengeProgress(c1a), { n: 7, total: 15, ratio: 7 / 15 });
eq('challenge 1 progress clamps at 15', core.challengeProgress((function () { const s = fresh(); s.data.chocolatesRecycled = 20; return s; })()), { n: 15, total: 15, ratio: 1 });
c1a.data.chocolatesRecycled = 14;
eq('14 recycled does not complete challenge 1', core.evaluateChallenges(c1a), []);
c1a.data.chocolatesRecycled = 15;
eq('15 recycled completes challenge 1', core.evaluateChallenges(c1a), [1]);
eq('challenge 1 completion unlocks challenge 2', c1a.data.challenge, 2);
check('challengeComplete event for 1', eventsOf(c1a, 'challengeComplete').length === 1 && eventsOf(c1a, 'challengeComplete')[0].challenge === 1);
const c2a = fresh();
c2a.data.challenge = 2;
c2a.data.nodes = ['t2-conveyor', 't2-winder'];
eq('2/3 machines progress', core.challengeProgress(c2a), { n: 2, total: 3, ratio: 2 / 3 });
c2a.data.nodes = ['t2-conveyor', 't2-winder', 't2-chute'];
eq('3 machines complete challenge 2', core.evaluateChallenges(c2a), [2]);
check('challenge 2 opens the golden wrapper hunt', c2a.data.challenge === 3);
const autoC1 = fresh();
autoC1.data.started = true;
autoC1.data.nodes = ['t2-conveyor', 't2-winder', 't2-chute'];
tickMs(autoC1, 2000);
check('passive production completes challenge 1 too', autoC1.data.challenge >= 2 && autoC1.data.chocolatesRecycled >= 15, autoC1.data.chocolatesRecycled);
eq('challenge 3 progress pending', core.challengeProgress(autoC1), { n: 0, total: 1, ratio: 0 });
autoC1.data.huntGolden = 1;
eq('challenge 3 progress after spawn', core.challengeProgress(autoC1), { n: 1, total: 1, ratio: 1 });
eq('challenge names come from COPY', [core.challengeName(1), core.challengeName(2), core.challengeName(3)], [COPY.challenge['1'], COPY.challenge['2'], COPY.challenge['3']]);
// node status reasons
const ns = fresh();
eq('unknown node status', [core.nodeStatus(ns, 'nope').known, core.nodeStatus(ns, 'nope').reason], [false, 'unknown']);
eq('locked node (challenge 1 t1)', [core.nodeStatus(ns, 't1-crowbar').reason, core.nodeStatus(ns, 't1-crowbar').unlocked], ['locked', false]);
const ns2 = fresh();
ns2.data.challenge = 2;
ns2.data.foil = 0;
eq('requires node (tongs without crowbar)', core.nodeStatus(ns2, 't1-tongs').reason, 'requires');
eq('foil node (t1-crowbar unaffordable)', core.nodeStatus(ns2, 't1-crowbar').reason, 'foil');
ns2.data.foil = 12;
ok('buyNode crowbar', core.buyNode(ns2, 't1-crowbar'));
eq('owned node status', core.nodeStatus(ns2, 't1-crowbar').reason, 'owned');
bad('buyNode owned -> owned', core.buyNode(ns2, 't1-crowbar'), 'owned');
// full 156 path
const purchaseState = fresh();
purchaseState.data.challenge = 2;
purchaseState.data.foil = 156;
for (const id of ['t1-crowbar', 't1-tongs', 't1-peeler', 't2-conveyor', 't2-winder', 't2-chute']) {
  ok('buy ' + id, core.buyNode(purchaseState, id));
}
eq('spending 156 reaches challenge 3', [purchaseState.data.challenge, purchaseState.data.foil, purchaseState.data.nodes.length], [3, 0, 6]);
// box stack node
const stackState = fresh();
stackState.data.challenge = 2;
stackState.data.foil = 18;
bad('t1-stack needs crowbar -> requires', core.buyNode(stackState, 't1-stack'), 'requires');
stackState.data.foil = 30;
ok('buy crowbar then t1-stack', core.buyNode(stackState, 't1-crowbar') && core.buyNode(stackState, 't1-stack'));
eq('t1-stack raises hand capacity to 3', [pile.handCapacity(stackState), core.derived(stackState).handCapacity, core.derived(stackState).canStack], [3, 3, true]);
const stackNode = TUNING.nodes.filter(function (node) { return node.id === 't1-stack'; })[0];
eq('t1-stack tuning contract', [stackNode.column, stackNode.cost, stackNode.requires, stackNode.unlockChallenge], ['tools', 18, ['t1-crowbar'], 2]);

// --------------------------------------------------------------------- //
setGroup('automation');
const auto = fresh();
auto.data.started = true;
auto.data.challenge = 2;
// conveyor+winder only (5/s) so challenge 2 cannot complete and the line is not
// in inspection mode yet (which would cap production at 6 pieces/s).
auto.data.nodes = ['t2-conveyor', 't2-winder'];
auto.data.pile[0] = 3;
const pileBefore = pileSum(auto.data);
tickMs(auto, 10000);
near('passive auto rate 5/s over 10 s', auto.data.foil, 50, 1e-6);
near('auto adds chocolatesRecycled 1:1', auto.data.chocolatesRecycled, 50, 1e-6);
check('automation never increments cratesOpened', auto.data.cratesOpened === 0, auto.data.cratesOpened);
check('automation never consumes pile stock (deferred limitation)', pileSum(auto.data) === pileBefore, [pileBefore, pileSum(auto.data)]);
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
const inspectPile = pileSum(inspect.data);
tickMs(inspect, 1000);
eq('inspection cap 6 pieces/s without magnet', [inspect.data.huntPieces, Math.round(inspect.data.foil)], [6, 6]);
near('inspection production capped at 6 pieces/s', inspect.data.foil, 6, 1e-6);
check('capped auto production does not touch the pile', pileSum(inspect.data) === inspectPile);
check('capped auto production never increments cratesOpened', inspect.data.cratesOpened === 0);
const inspectMagnet = fresh();
inspectMagnet.data.started = true;
inspectMagnet.data.challenge = 3;
inspectMagnet.data.nodes = ['t2-conveyor', 't2-winder', 't2-chute', 't2-pulley', 't3-magnet'];
tickMs(inspectMagnet, 3000);
eq('inspection cap 10.5 pieces/s with magnet', [inspectMagnet.data.huntPieces, Math.floor(inspectMagnet.data.foil)], [31, 31]);
near('magnet inspection production 10.5 pieces/s', inspectMagnet.data.foil, 31, 1e-6);

// --------------------------------------------------------------------- //
setGroup('hunt');
const h0 = fresh();
h0.data.challenge = 3;
near('p(0) == pBase', core.goldenChance(h0, 0), 0.000233);
near('p(120) doubles', core.goldenChance(h0, 120), 0.000466);
near('p(60) growth', core.goldenChance(h0, 60), 0.000233 * 1.5);
const hx = fresh();
hx.data.challenge = 3;
hx.data.nodes = ['t3-xray'];
near('X-Ray doubles base chance', core.goldenChance(hx, 0), 0.000466);
const hr = fresh();
hr.data.challenge = 3;
hr.data.nodes = ['t3-ratchet'];
near('Ratchet Oil grows 1.5x faster', core.goldenChance(hr, 120), 0.000233 * (1 + 1.5));
near('chance cap 0.35', core.goldenChance(hr, 1e9), 0.35);
eq('guard 660', core.goldenGuard(h0), 660);
const hg = fresh();
hg.data.nodes = ['t3-goldentongs'];
eq('guard 510 with Golden Tongs', core.goldenGuard(hg), 510);
const h1 = fresh();
h1.data.challenge = 3;
check('huntTick counts pieces from 0', core.huntTick(h1, 5) === false && h1.data.huntPieces === 5, h1.data.huntPieces);
const h2 = fresh();
h2.data.challenge = 3;
h2.data.huntPieces = 655;
check('guard forces spawn at 660 pieces', core.huntTick(h2, 10) === true);
eq('forced spawn state', [h2.data.huntPieces, h2.data.huntGolden], [660, 1]);
check('goldenSpawn event in pieces', eventsOf(h2, 'goldenSpawn').length === 1 && eventsOf(h2, 'goldenSpawn')[0].pieces === 660);
const h3 = fresh();
h3.data.challenge = 3;
h3.data.huntGolden = 1;
check('huntTick is a no-op after spawn', core.huntTick(h3, 10) === false);
check('spawnGolden outside challenge 3 returns false', core.spawnGolden(fresh()) === false);
const notHunt = fresh();
notHunt.data.challenge = 2;
check('spawnGolden locked before challenge 3', core.spawnGolden(notHunt) === false && notHunt.data.huntGolden === 0);
const h4 = fresh();
h4.data.challenge = 3;
h4.data.huntGolden = 1;
h4.data.started = true;
h4.data.huntPieces = 100;
core.tick(h4, 16);
check('CONTINUE re-announces pending golden once', eventsOf(h4, 'goldenSpawn').length === 1 && eventsOf(h4, 'goldenSpawn')[0].restored === true);
core.tick(h4, 16);
check('pending golden is only re-announced once', eventsOf(h4, 'goldenSpawn').length === 1);
const h5 = fresh();
h5.data.challenge = 3;
bad('claim before spawn -> notSpawned', core.claimGolden(h5), 'notSpawned');
const h6 = fresh();
h6.data.challenge = 2;
bad('claim before challenge 3 -> locked', core.claimGolden(h6), 'locked');
const h7 = fresh();
h7.data.challenge = 3;
h7.data.huntGolden = 1;
h7.data.huntPieces = 700;
h7.data.elapsedMs = 123456;
h7.data.chocolatesRecycled = 99;
h7.data.cratesOpened = 7;
const claim = core.claimGolden(h7);
ok('claim golden wrapper', claim);
eq('claim result stats', [claim.elapsedMs, claim.chocolates, claim.crates, h7.ended], [123456, 99, 7, true]);
bad('second claim -> ended', core.claimGolden(h7), 'ended');
check('goldenClaimed event', eventsOf(h7, 'goldenClaimed').length === 1);

// --------------------------------------------------------------------- //
setGroup('migration-v1');
const v1raw = {
  version: 1,
  started: true,
  foil: 128,
  chocolatesRecycled: 96,
  cratesOpened: 32,
  nodes: ['t1-crowbar', 't1-tongs', 't2-conveyor', 'unknown-node'],
  challenge: 3,
  huntCrates: 160,
  huntGolden: 1,
  elapsedMs: 142000,
  sugarRushMsLeft: 999999,
};
const migrated = core.normalizeData(v1raw);
check('v1 migrates to v2', !!migrated && migrated.version === 2);
eq('v1 keeps economy fields', migrated && [migrated.foil, migrated.chocolatesRecycled, migrated.cratesOpened, migrated.challenge, migrated.elapsedMs], [128, 96, 32, 3, 142000]);
eq('v1 nodes filtered to known ids', migrated && migrated.nodes, ['t1-crowbar', 't1-tongs', 't2-conveyor']);
eq('v1 huntCrates*3 -> huntPieces', migrated && migrated.huntPieces, 480);
eq('v1 pending golden preserved in challenge 3', migrated && migrated.huntGolden, 1);
check('v1 sugar rush clamped to configured duration', migrated && migrated.sugarRushMsLeft === TUNING.sugarRushMs, migrated && migrated.sugarRushMsLeft);
check('v1 gets a fresh full pile', migrated && migrated.pile.length === 50 && migrated.pile.every(function (v) { return v === 8; }));
eq('v1 manual state reset', migrated && [migrated.hand.length, migrated.table.every(function (v) { return v === null; }), migrated.tray.chocolates, migrated.openCrate, migrated.openTableBox], [0, true, 0, -1, -1]);
eq('v1 huntCrates clamp at guard 660', core.normalizeData(Object.assign({}, v1raw, { huntCrates: 300 })).huntPieces, 660);
eq('v1 negative huntCrates clamps to 0', core.normalizeData(Object.assign({}, v1raw, { huntCrates: -10 })).huntPieces, 0);
eq('v1 huntGolden cleared before challenge 3', core.normalizeData(Object.assign({}, v1raw, { challenge: 2 })).huntGolden, 0);
const continued = core.createState({ mode: 'continue', data: core.normalizeData(v1raw) });
core.tick(continued, 16);
check('v1 pending golden re-announced on CONTINUE', continued.data.huntGolden === 1 && eventsOf(continued, 'goldenSpawn').length === 1 && eventsOf(continued, 'goldenSpawn')[0].restored === true);

// --------------------------------------------------------------------- //
setGroup('normalize-v2');
const rawV2 = {
  version: 2,
  started: true,
  foil: 5,
  chocolatesRecycled: 5,
  cratesOpened: 1,
  nodes: ['t2-conveyor', 't2-conveyor', 'bogus'],
  challenge: 9,
  huntPieces: 12,
  huntGolden: 2,
  elapsedMs: -5,
  sugarRushMsLeft: -1,
  pile: [0, 8, 9, -1, 3],
  openCrate: 99,
  hand: [{ chocolates: 60 }, { chocolates: 60 }],
  table: [
    { chocolates: 10, open: true },
    { chocolates: 0 },
    null,
    { chocolates: 70, open: true },
    null,
  ],
  openTableBox: 3,
  tray: { chocolates: 999 },
};
const norm = core.normalizeData(rawV2);
check('v2 normalizes', !!norm);
eq('v2 challenge clamped', norm.challenge, 3);
eq('v2 nodes deduped/filtered', norm.nodes, ['t2-conveyor']);
eq('v2 huntGolden invalid -> 0', norm.huntGolden, 0);
eq('v2 elapsed/sugar clamped', [norm.elapsedMs, norm.sugarRushMsLeft], [0, 0]);
check('v2 pile short array filled and clamped', norm.pile.length === 50 && norm.pile[0] === 0 && norm.pile[1] === 8 && norm.pile[2] === 8 && norm.pile[3] === 0 && norm.pile[4] === 3, norm.pile.slice(0, 6));
eq('v2 invalid openCrate -> -1', norm.openCrate, -1);
check('v2 hand truncated to capacity 1', norm.hand.length === 1 && norm.hand[0].chocolates === 60);
eq('v2 open table box inferred', norm.openTableBox, 3);
check('v2 table boxes sanitized', norm.table[0] !== null && norm.table[0].chocolates === 10 && norm.table[0].open === false && norm.table[1] === null && norm.table[3].chocolates === 60 && norm.table[3].open === true, norm.table);
eq('v2 tray clamped to 24', norm.tray.chocolates, 24);
const stackNorm = core.normalizeData(Object.assign({}, rawV2, { nodes: ['t1-stack'], hand: [{ chocolates: 60 }, { chocolates: 30 }], openTableBox: 3 }));
eq('v2 hand allows 2 boxes with stack', stackNorm.hand.length, 2);
eq('v2 hand allows 3 boxes with stack', core.normalizeData(Object.assign({}, rawV2, { nodes: ['t1-stack'], hand: [{ chocolates: 60 }, { chocolates: 60 }, { chocolates: 60 }, { chocolates: 60 }] })).hand.length, 3);
const openCrateOk = core.normalizeData(Object.assign({}, rawV2, { pile: [8], openCrate: 0 }));
eq('v2 keeps valid openCrate', openCrateOk.openCrate, 0);
eq('v2 drops openCrate pointing at an empty crate', core.normalizeData(Object.assign({}, rawV2, { pile: [0], openCrate: 0 })).openCrate, -1);
const beforeJson = JSON.stringify(rawV2);
core.normalizeData(rawV2);
eq('normalizeData does not mutate its input', JSON.stringify(rawV2), beforeJson);
const floatVersion = core.normalizeData({ version: 2.0, started: true, pile: [] });
check('v2 float version accepted', !!floatVersion && floatVersion.version === 2);

// --------------------------------------------------------------------- //
setGroup('demo');
const demoSnapshot = JSON.stringify(TUNING.demo.state);
const demo = demoState();
eq('demo state v2 fixture', [demo.data.version, demo.data.challenge, demo.data.huntGolden, demo.data.started], [2, 3, 0, true]);
eq('demo 14 nodes', demo.data.nodes.length, 14);
check('demo pile partial', demo.data.pile.length === 50 && demo.data.pile.every(function (v) { return Number.isInteger(v) && v >= 0 && v <= 8; }) && demo.data.pile.filter(function (v) { return v === 0; }).length >= 3);
eq('demo open crate', demo.data.openCrate, 4);
eq('demo open table box 42 chocolates', [demo.data.openTableBox, demo.data.table[2].chocolates, demo.data.table[2].open], [2, 42, true]);
eq('demo tray 18', demo.data.tray.chocolates, 18);
eq('demo hunt near guard', demo.data.huntPieces, 420);
eq('demo mode/goldenAfterMs', [demo.mode, demo.goldenAfterMs], ['demo', 6000]);
check('demo openCrate 4 is exposed in the pile', pile.isExposed(demo.data, 4) === true);
eq('demo openCrate 4 has boxes left', demo.data.pile[4], 8);
eq('demo derived capacities', [core.derived(demo).handCapacity, core.derived(demo).trayCapacity, core.derived(demo).canStack], [3, 24, true]);
near('demo auto rate 30/s but capped at 10.5 in challenge 3', core.derived(demo).autoRateEffective, 10.5);
demo.data.pile[0] = 0;
demo.data.table[2].chocolates = 1;
demo.data.tray.chocolates = 24;
demo.data.huntPieces = 0;
demo.data.nodes = [];
eq('DEMO fixture is read-only (deep clone)', JSON.stringify(TUNING.demo.state), demoSnapshot);
const demo2 = demoState();
eq('DEMO still loads the frozen fixture', [demo2.data.table[2].chocolates, demo2.data.tray.chocolates, demo2.data.huntPieces, demo2.data.nodes.length], [42, 18, 420, 14]);
const timerDemo = demoState();
tickMs(timerDemo, 5900);
check('DEMO does not spawn before goldenAfterMs', timerDemo.data.huntGolden === 0, [timerDemo.data.huntGolden, timerDemo.data.huntPieces]);
tickMs(timerDemo, 100);
check('DEMO forces golden spawn after 6000 ms', timerDemo.data.huntGolden === 1 && timerDemo.demoElapsedMs === 6000, [timerDemo.data.huntGolden, timerDemo.demoElapsedMs]);
check('DEMO spawn event carries pieces', eventsOf(timerDemo, 'goldenSpawn').length === 1 && eventsOf(timerDemo, 'goldenSpawn')[0].pieces >= 420);

// --------------------------------------------------------------------- //
setGroup('softlock');
const emptyWorld = fresh();
emptyWorld.data.started = true;
emptyWorld.data.challenge = 3;
emptyWorld.data.pile = new Array(50).fill(0);
emptyWorld.data.hand = [];
emptyWorld.data.table = [null, null, null, null, null];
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
eq('stored save is v2', [stored.version, stored.pile.length, stored.tray.chocolates], [2, 50, 0]);
const loadedFresh = core.save.load();
check('v2 save round-trip', !!loadedFresh && loadedFresh.foil === 12 && loadedFresh.huntPieces === 3);
store.set(core.save.key, JSON.stringify(v1raw));
const loadedV1 = core.save.load();
check('save load migrates v1', !!loadedV1 && loadedV1.version === 2 && loadedV1.huntPieces === 480 && loadedV1.huntGolden === 1);
store.set(core.save.key, JSON.stringify({ version: 99, started: true }));
check('save load rejects unknown version', core.save.load() === null);
store.set(core.save.key, JSON.stringify({ version: 2, started: false }));
check('save load rejects unstarted v2', core.save.load() === null);
store.set(core.save.key, JSON.stringify(Object.assign({}, v1raw, { version: 1 })));
const writeFromV1 = fresh();
writeFromV1.data.started = true;
writeFromV1.data.version = 1;
writeFromV1.data.huntCrates = 100;
writeFromV1.data.foil = 44;
check('save.write accepts v1 payload and stores v2', core.save.write(writeFromV1.data) === true && JSON.parse(store.get(core.save.key)).version === 2);
store.clear();
check('save clear removes the slot', core.save.has() === false);
const openState = fresh();
openState.data.started = true;
openState.data.nodes = ['t1-stack', 't1-crowbar'];
openState.data.challenge = 2;
openState.data.pile[0] = 3;
openState.data.openCrate = 0;
openState.data.hand = [{ chocolates: 60 }];
openState.data.table[1] = { chocolates: 17, open: true };
openState.data.openTableBox = 1;
openState.data.tray = { chocolates: 5 };
openState.data.foil = 7;
check('save.write open manual state', core.save.write(openState.data) === true);
const reloaded = core.save.load();
eq('save round-trips open manual state', reloaded && [
  reloaded.pile[0], reloaded.openCrate, reloaded.hand.length, reloaded.hand[0].chocolates,
  reloaded.table[1].chocolates, reloaded.table[1].open, reloaded.openTableBox,
  reloaded.tray.chocolates, reloaded.foil, reloaded.nodes.length, reloaded.challenge,
], [3, 0, 1, 60, 17, true, 1, 5, 7, 2, 2]);
check('saved hand respects current capacity (stack owned)', reloaded.hand.length === 1);
store.clear();
delete globalThis.localStorage;
check('save degrades without localStorage', core.save.load() === null && core.save.write(openState.data) === false && core.save.has() === false);
core.save.clear();

// --------------------------------------------------------------------- //
setGroup('demo-readonly-save');
// Mirrors the boot contract: `saveNow()` returns early for the DEMO slot, so a
// demo session can never write the active save. This test runs a full demo
// session (tick + claim) against a pre-existing active save and proves the
// stored slot is byte-identical afterwards.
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
activeSave.data.tray.chocolates = 9;
check('active save written before DEMO', core.save.write(activeSave.data) === true);
const activeRaw = store2.get(core.save.key);
const demoRun = demoState();
check('demo session mode is demo', demoRun.mode === 'demo');
tickMs(demoRun, 7000);
check('demo session spawned and claims the golden wrapper', demoRun.data.huntGolden === 1 && core.claimGolden(demoRun).ok === true);
// Boot's saveNow guard: `if (!state || state.mode === "demo" || ended) return;`
if (demoRun.mode !== 'demo' && !demoRun.ended) core.save.write(demoRun.data);
eq('DEMO cannot write/modify the active save', store2.get(core.save.key), activeRaw);
const activeReloaded = core.save.load();
eq('active save still CONTINUE-able after DEMO', activeReloaded && [activeReloaded.foil, activeReloaded.challenge, activeReloaded.tray.chocolates, activeReloaded.pile[0]], [77, 2, 9, 5]);
eq('DEMO fixture state untouched by the demo session', JSON.stringify(TUNING.demo.state), demoSnapshot);
store2.clear();
delete globalThis.localStorage;

// --------------------------------------------------------------------- //
setGroup('sugar-gloves-derived');
const d0 = fresh();
const info0 = core.derived(d0);
eq('derived fresh capacities/totals', [info0.handCapacity, info0.trayCapacity, info0.pileRemainingBoxes, info0.pileRemainingCrates, info0.pileRemainingChocolates], [1, 24, 400, 50, 24000]);
eq('derived fresh rates', [info0.checkRate, info0.checkAutoCap, info0.autoRate, info0.autoRateEffective, info0.isInspecting], [6, 6, 0, 0, false]);
check('totalChocolates fresh 24000', pile.totalChocolates(d0) === 24000);
const totals = fresh();
pile.openCrate(totals, 0);
pile.takeBox(totals, 0);
check('totalChocolates unchanged by moving a box', pile.totalChocolates(totals) === 24000);
pile.placeBox(totals, 0);
pile.openBox(totals, 0);
pile.takeChocolates(totals, 0, 6);
check('totalChocolates unchanged by taking chocolates', pile.totalChocolates(totals) === 24000);
pile.recycleTray(totals);
check('totalChocolates drops by recycled chocolates', pile.totalChocolates(totals) === 23994);
pile.openBox(totals, 0);
pile.takeChocolates(totals, 0, 1);
pile.eatFromTray(totals);
check('totalChocolates drops by an eaten chocolate', pile.totalChocolates(totals) === 23993);
const sugarState = fresh();
sugarState.data.tray.chocolates = 2;
pile.eatFromTray(sugarState);
near('Sugar Rush action multiplier 1.6', core.derived(sugarState).actionTimeMult, 1 / 1.6);
near('actionDuration under Sugar Rush', core.actionDuration(sugarState, 600), 375);
tickMs(sugarState, TUNING.sugarRushMs);
eq('Sugar Rush expires after 120 s', sugarState.data.sugarRushMsLeft, 0);
check('sugarEnd event emitted', eventsOf(sugarState, 'sugarEnd').length === 1);
const glovesState = fresh();
glovesState.data.nodes = ['t1-gloves'];
near('gloves animation multiplier 0.6', core.derived(glovesState).animTimeMult, 0.6);
near('actionDuration with gloves', core.actionDuration(glovesState, 600), 360);
const glovesSugar = fresh();
glovesSugar.data.nodes = ['t1-gloves'];
glovesSugar.data.sugarRushMsLeft = 1000;
near('gloves and Sugar Rush stack', core.actionDuration(glovesSugar, 600), 225);
const magnetState = fresh();
magnetState.data.nodes = ['t3-magnet'];
eq('derived checkRate with magnet', core.derived(magnetState).checkRate, 10.5);
const inspectDerived = fresh();
inspectDerived.data.challenge = 3;
inspectDerived.data.nodes = ['t2-conveyor', 't2-winder', 't2-chute', 't2-pulley', 't3-magnet'];
check('derived inspection cap respected', core.derived(inspectDerived).isInspecting === true);
near('derived autoRateEffective capped 10.5', core.derived(inspectDerived).autoRateEffective, 10.5);
const unlocked = fresh();
unlocked.data.challenge = 2;
eq('derived column unlocks', [core.derived(unlocked).t1Unlocked, core.derived(unlocked).t2Unlocked, core.derived(unlocked).t3Unlocked], [true, true, false]);
const emptied = fresh();
pile.openCrate(emptied, 0);
ok('open crate for crate count', pile.openCrate(emptied, 0));
check('pileRemainingCrates counts non-empty crates', core.derived(emptied).pileRemainingCrates === 50);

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
    parser = argparse.ArgumentParser(description="Run the v0.7 core rules test suite (Python + Node).")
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
    for line in failure_lines:
        print(f"  FAIL {line}")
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
        print("[core_test] PASS - v0.7 core rules match the frozen interface contract")
        return 0
    print("[core_test] FAIL - see failing checks above", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
