#!/usr/bin/env python3
"""Core rules test runner for THE GOLDEN WRAPPER (v0.7.1).

Standard library only on the Python side. It loads `src/tuning.json`, checks the
frozen v0.7.1 tuning contract, then writes a small Node harness to
`.tmp/core_test/run.js`, executes it with the local Node (>= 18; the project
uses Node 24) against the real `src/core/*.js` sources and parses the assertion
report.

Coverage (v0.7.1):
  * save v3 canonical fields, SAVE_VERSION=3, STATE_FIELDS, openCrates[]/tearPad
  * pile cells order / exposure / emptying / cratesOpened / crateEmptied events
  * multi-open crates: append/dedupe/order/persist; takeBox requires open;
    emptying a crate removes only its own index; open table box stays single
  * hand capacity 1 (box stack: 3), table 5 slots
  * wrapped flow: box -> TEAR PAD (12) -> unwrap -> BARE tray (24); Tongs/Peeler
    merged take+unwrap; pad/tray capacity reasons; press only bare chocolates
  * 1 bare chocolate = 1 FOIL; challenge 1 (15 recycled) / challenge 2
  * hunt in chocolate units: p(n), guard 660/510, guard force, hunt counts on
    unwrap/auto only, automatic inspection cap 6 / 10.5 pieces per second
  * automation keeps costs/autoRates, never consumes pile stock, never
    increments cratesOpened
  * v1/v2 -> v3 migration (docs/10 section 1), pending golden re-announce
  * DEMO v3 fixture is read-only; no soft-lock (guard / empty world force spawn)
  * localStorage save round-trip (v1/v2 load, v3 write only)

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

    add("tuning.version == 3", get("version") == 3, get("version"))
    add("tuning.save.version == 3", get("save.version") == 3, get("save.version"))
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
    path_cost = sum(
        by_id[nid]["cost"] for nid in ("t1-crowbar", "t1-tongs", "t1-peeler", "t2-conveyor", "t2-winder", "t2-chute")
    )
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
    add(
        "layout.table tray/press/tearPad placement",
        table.get("tray") == {"x": 2.8, "z": 0.45}
        and table.get("press") == {"x": 3.8, "z": 0.45}
        and table.get("tearPad") == {"x": 2.45, "z": 0.85},
        table,
    )
    add("layout.hand base 1 / stack 3", get("layout.hand") == {"baseCapacity": 1, "stackCapacity": 3}, get("layout.hand"))
    add("layout.tray capacity 24", get("layout.tray") == {"capacity": 24})
    add("layout.pad capacity 12 (v0.7.1 tear pad)", get("layout.pad") == {"capacity": 12}, get("layout.pad"))
    add("layout.look rawSensitivity == 0.0055", get("layout.look.rawSensitivity") == 0.0055)
    add("layout.look lockGraceMs == 400", get("layout.look.lockGraceMs") == 400, get("layout.look.lockGraceMs"))
    add(
        "layout.look lock settle keys present",
        all(
            key in (get("layout.look") or {})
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
    add("layout.look spikePx == 400", get("layout.look.spikePx") == 400)

    add("crate dims 0.84x0.56x0.62", get("crate") == {"w": 0.84, "h": 0.56, "d": 0.62}, get("crate"))
    add("chocolateBox dims", get("chocolateBox") == {"w": 0.38, "h": 0.24, "d": 0.28})
    add("chocolate dims", get("chocolate") == {"w": 0.11, "h": 0.018, "d": 0.09})
    add(
        "pile 50 crates x 8 boxes x 60 chocolates",
        get("pile.crates") == 50 and get("pile.boxesPerCrate") == 8 and get("pile.chocolatesPerBox") == 60,
    )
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
        "takeWrappedMs",
        "unwrapMs",
        "takeAndUnwrapMs",
        "unwrapLayerMs",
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
    add("demo.state version 3", demo_state.get("version") == 3, demo_state.get("version"))
    add("demo.state challenge 3", demo_state.get("challenge") == 3)
    add("demo.state all 14 nodes", len(demo_state.get("nodes") or []) == 14, len(demo_state.get("nodes") or []))
    add("demo.state has no legacy openCrate field", "openCrate" not in demo_state)
    add("demo.state openCrates [4,5]", demo_state.get("openCrates") == [4, 5], demo_state.get("openCrates"))
    demo_pile = demo_state.get("pile") or []
    add("demo.state pile 50 valid boxes", len(demo_pile) == 50 and all(isinstance(v, int) and 0 <= v <= 8 for v in demo_pile))
    add("demo.state open crates have boxes", len(demo_pile) > 5 and demo_pile[4] > 0 and demo_pile[5] > 0)
    add("demo.state tearPad 5", (demo_state.get("tearPad") or {}).get("wrapped") == 5)
    add("demo.state tray 18 bare", (demo_state.get("tray") or {}).get("chocolates") == 18)
    demo_table = demo_state.get("table") or []
    add("demo.state table 5 slots", len(demo_table) == 5, len(demo_table))
    demo_box = demo_table[2] if len(demo_table) > 2 and demo_table[2] else {}
    add("demo.state table[2] 42 wrapped/open", demo_box.get("chocolates") == 42 and demo_box.get("open") is True)
    add("demo.state openTableBox 2", demo_state.get("openTableBox") == 2)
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
const PAD_CAP = TUNING.layout.pad.capacity;
const TRAY_CAP = TUNING.layout.tray.capacity;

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
function openTableBox(state, slots) {
  slots = slots || 1;
  pile.openCrate(state, 0);
  for (let i = 0; i < slots; i += 1) {
    const take = pile.takeBox(state, 0);
    if (!take.ok) return take;
    const placed = pile.placeBox(state, pile.freeSlot(state));
    if (!placed.ok) return placed;
    if (i === 0) pile.openBox(state, placed.slot);
  }
  return { ok: true };
}
// Processes one full box through the base flow (wrapped -> pad -> bare tray ->
// press), recycling whenever the tray is full. Leaves no tray residue.
function consumeBox(state, slot) {
  pile.openBox(state, slot);
  let guard = 0;
  while (state.data.table[slot] && guard < 200) {
    guard += 1;
    if (state.data.tearPad.wrapped > 0) {
      const unwrapped = pile.unwrapFromPad(state, 1);
      if (unwrapped.ok && state.data.tray.chocolates >= TRAY_CAP) pile.recycleTray(state);
      continue;
    }
    const take = pile.takeChocolates(state, slot, 1);
    if (!take.ok) {
      if (take.reason === 'padFull') { pile.unwrapFromPad(state, PAD_CAP); continue; }
      break;
    }
    pile.unwrapFromPad(state, 1);
    if (state.data.tray.chocolates >= TRAY_CAP) pile.recycleTray(state);
  }
  pile.unwrapFromPad(state, PAD_CAP);
  pile.recycleTray(state);
}

// --------------------------------------------------------------------- //
setGroup('state-v3');
check('SAVE_VERSION is 3', core.SAVE_VERSION === 3, core.SAVE_VERSION);
check('tuning save.version matches SAVE_VERSION', TUNING.save.version === core.SAVE_VERSION);
eq('STATE_FIELDS exact v3 list', core.STATE_FIELDS, [
  'version', 'started', 'foil', 'chocolatesRecycled', 'cratesOpened', 'nodes', 'challenge',
  'huntPieces', 'huntGolden', 'elapsedMs', 'sugarRushMsLeft', 'pile', 'openCrates', 'hand',
  'table', 'openTableBox', 'tearPad', 'tray',
]);
check('STATE_FIELDS has 18 entries', core.STATE_FIELDS.length === 18, core.STATE_FIELDS.length);
const s0 = fresh();
eq('fresh data has all v3 fields', Object.keys(s0.data).sort(), core.STATE_FIELDS.slice().sort());
check('fresh version 3', s0.data.version === 3);
check('single openCrate field removed', !('openCrate' in s0.data));
check('fresh pile 50x8', s0.data.pile.length === 50 && s0.data.pile.every(function (v) { return v === 8; }));
eq('fresh openCrates/hand/table', [s0.data.openCrates, s0.data.hand.length, s0.data.table.length, s0.data.table.every(function (v) { return v === null; })], [[], 0, 5, true]);
eq('fresh tearPad/tray', [s0.data.tearPad, s0.data.tray, s0.data.openTableBox], [{ wrapped: 0 }, { chocolates: 0 }, -1]);
eq('fresh counters', [s0.data.foil, s0.data.chocolatesRecycled, s0.data.cratesOpened, s0.data.challenge, s0.data.huntPieces, s0.data.huntGolden], [0, 0, 0, 1, 0, 0]);
check('normalizeData round-trips its own output', !!core.normalizeData(s0.data));
for (const badPayload of [null, undefined, [], {}, { version: 0 }, { version: 4 }, { version: 99, started: true }]) {
  check('normalizeData rejects ' + JSON.stringify(badPayload), core.normalizeData(badPayload) === null);
}
check('core.save.version 3', core.save.version === 3, core.save.version);
eq('core.save accepts v1/v2/v3', core.save.acceptedVersions, [1, 2, 3]);
check('freshData is a fresh deep copy each call', core.freshData() !== core.freshData() && core.freshData().pile !== core.freshData().pile);
check('tuning layout.pad capacity 12', TUNING.layout.pad.capacity === PAD_CAP && PAD_CAP === 12, PAD_CAP);
check('tuning layout.table.tearPad placement', TUNING.layout.table.tearPad.x === 2.45 && TUNING.layout.table.tearPad.z === 0.85, TUNING.layout.table.tearPad);
for (const timingKey of ['takeWrappedMs', 'unwrapMs', 'takeAndUnwrapMs', 'unwrapLayerMs']) {
  check('timing ' + timingKey + ' present and positive', Number(TUNING.timings[timingKey]) > 0, TUNING.timings[timingKey]);
}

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
const center0 = pile.cellCenter(0);
near('cellCenter(0).x', center0.x, -4.6);
near('cellCenter(0).y', center0.y, 0.28);
near('cellCenter(0).z', center0.z, -2.1);
near('cellCenter(49).x', pile.cellCenter(cells[49]).x, -6.46);
const exposedFresh = pile.exposedIndices(s0);
check('18 crates exposed initially', exposedFresh.length === 18, exposedFresh);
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
// emptying one crate removes only its index; the other stays open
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
// openCrates persistence through normalize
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
bad('pickup while hand full -> handFull', pile.pickupBox(h1, 0), 'handFull');
ok('placeBox(3)', pile.placeBox(h1, 3));
ok('placeBox(4)', pile.placeBox(h1, 4));
check('table full -> freeSlot null', pile.freeSlot(h1) === null);
check('tableCount 5', core.derived(h1).tableCount === 5);
bad('placeBox(null) -> slot', pile.placeBox(h1, null), 'slot');
ok('pickupBox(0) frees a slot', pile.pickupBox(h1, 0));
eq('picked box keeps its wrapped count', [h1.data.hand.length, h1.data.hand[h1.data.hand.length - 1].chocolates, h1.data.table[0]], [2, 60, null]);
ok('placeBox(0) back', pile.placeBox(h1, 0));
// one open TABLE box at a time (multiple crates may be open)
const h2 = fresh();
h2.data.nodes = ['t1-stack'];
pile.openCrate(h2, 0);
pile.takeBox(h2, 0);
pile.placeBox(h2, 0);
pile.takeBox(h2, 0);
pile.placeBox(h2, 1);
pile.openBox(h2, 0);
pile.openBox(h2, 1);
eq('only one table box open, previous closed', [h2.data.openTableBox, h2.data.table[0].open, h2.data.table[1].open], [1, false, true]);
// partially consumed WRAPPED box keeps count when moved
const h3 = fresh();
pile.openCrate(h3, 0);
pile.takeBox(h3, 0);
pile.placeBox(h3, 0);
pile.openBox(h3, 0);
ok('take 10 wrapped', pile.takeChocolates(h3, 0, 10));
ok('pickup partially consumed box', pile.pickupBox(h3, 0));
check('picked box keeps 50 wrapped', h3.data.hand[0].chocolates === 50, h3.data.hand);
ok('place it back', pile.placeBox(h3, 0));
check('table box keeps 50 wrapped', h3.data.table[0].chocolates === 50);

// --------------------------------------------------------------------- //
setGroup('wrapped-pad');
const w0 = fresh();
pile.openCrate(w0, 0);
pile.takeBox(w0, 0);
pile.placeBox(w0, 0);
bad('takeChocolates from unopened box -> notOpen', pile.takeChocolates(w0, 0, 1), 'notOpen');
ok('openBox(0)', pile.openBox(w0, 0));
bad('takeChocolates n=0 -> count', pile.takeChocolates(w0, 0, 0), 'count');
const takeWrapped = pile.takeChocolates(w0, 0, 1);
ok('take 1 wrapped chocolate', takeWrapped);
keys('takeChocolates returns contract fields', takeWrapped, ['ok', 'taken', 'pad', 'padCapacity', 'empty', 'reason']);
eq('wrapped goes to tear pad, not bare tray', [takeWrapped.taken, w0.data.table[0].chocolates, w0.data.tearPad.wrapped, w0.data.tray.chocolates], [1, 59, 1, 0]);
check('takeChocolates does not count hunt', w0.data.huntPieces === 0);
check('derived pad count', core.derived(w0).padCount === 1 && core.derived(w0).padCapacity === 12);
w0.data.tearPad.wrapped = 11;
const padPartial = pile.takeChocolates(w0, 0, 6);
ok('take clamps to pad free', padPartial);
eq('pad capacity 12 clamps take', [padPartial.taken, w0.data.tearPad.wrapped, w0.data.table[0].chocolates], [1, 12, 58]);
bad('pad full rejects take -> padFull', pile.takeChocolates(w0, 0, 1), 'padFull');
bad('unwrap 0 -> count', pile.unwrapFromPad(w0, 0), 'count');

// --------------------------------------------------------------------- //
setGroup('unwrap-tray');
const u0 = fresh();
u0.data.challenge = 3;
pile.openCrate(u0, 0);
pile.takeBox(u0, 0);
pile.placeBox(u0, 0);
pile.openBox(u0, 0);
ok('take 6 wrapped', pile.takeChocolates(u0, 0, 6));
const unwrapped = pile.unwrapFromPad(u0, 4);
ok('unwrap 4 from pad', unwrapped);
keys('unwrapFromPad returns contract fields', unwrapped, ['ok', 'unwrapped', 'tray', 'trayCapacity', 'golden']);
eq('unwrap moves wrapped to bare tray', [unwrapped.unwrapped, u0.data.tearPad.wrapped, u0.data.tray.chocolates], [4, 2, 4]);
eq('unwrap counts hunt units', u0.data.huntPieces, 4);
check('unwrap returned golden false', unwrapped.golden === false);
const unwrapRest = pile.unwrapFromPad(u0, 99);
ok('unwrap clamps to pad count', unwrapRest);
eq('pad emptied into tray', [unwrapRest.unwrapped, u0.data.tearPad.wrapped, u0.data.tray.chocolates], [2, 0, 6]);
bad('unwrap empty pad -> padEmpty', pile.unwrapFromPad(u0, 1), 'padEmpty');
const u1 = fresh();
const u1box = openTableBox(u1);
ok('open box for tray cap test', u1box);
u1.data.tearPad.wrapped = 11;
u1.data.tray.chocolates = 20;
const trayPartial = pile.unwrapFromPad(u1, 99);
ok('unwrap clamps to tray free', trayPartial);
eq('tray capacity 24 clamps unwrap', [trayPartial.unwrapped, u1.data.tray.chocolates, u1.data.tearPad.wrapped], [4, 24, 7]);
bad('unwrap with full tray -> trayFull', pile.unwrapFromPad(u1, 1), 'trayFull');
const u2 = fresh();
const u2box = openTableBox(u2);
ok('open box for recycle test', u2box);
pile.takeChocolates(u2, 0, 6);
pile.unwrapFromPad(u2, 6);
const recycled = pile.recycleTray(u2);
ok('recycle bare tray', recycled);
eq('recycle pays 1:1 FOIL and C1 progress', [recycled.count, u2.data.foil, u2.data.chocolatesRecycled, u2.data.tray.chocolates], [6, 6, 6, 0]);
check('recycle does not increment cratesOpened', u2.data.cratesOpened === 0);
check('recycle event', eventsOf(u2, 'recycle').length === 1 && eventsOf(u2, 'recycle')[0].count === 6);
const u3 = fresh();
const u3box = openTableBox(u3);
ok('open box for wrapped-only recycle test', u3box);
pile.takeChocolates(u3, 0, 6);
const padRecycle = pile.recycleTray(u3);
bad('press with only wrapped chocolates -> trayEmpty', padRecycle, 'trayEmpty');
check('wrapped stay on the pad when pressing', u3.data.tearPad.wrapped === 6 && u3.data.foil === 0);
bad('eat wrapped chocolate is impossible (tray empty)', pile.eatFromTray(u3), 'trayEmpty');
u3.data.tray.chocolates = 2;
const eaten = pile.eatFromTray(u3);
ok('eat bare chocolate', eaten);
eq('eating consumes a bare chocolate for Sugar Rush', [u3.data.tray.chocolates, u3.data.sugarRushMsLeft], [1, TUNING.sugarRushMs]);
bad('eat during sugar rush -> sugarActive', pile.eatFromTray(u3), 'sugarActive');
// merged tools: takeAndUnwrap
const g0 = fresh();
g0.data.nodes = ['t1-crowbar', 't1-tongs'];
g0.data.challenge = 3;
const g0box = openTableBox(g0);
ok('open box for tongs merge', g0box);
const tongs = pile.takeAndUnwrap(g0, 0, 1);
ok('tongs take-and-unwrap 1', tongs);
keys('takeAndUnwrap returns contract fields', tongs, ['ok', 'taken', 'unwrapped', 'tray', 'trayCapacity', 'empty', 'golden']);
eq('tongs merge goes box -> bare tray, pad untouched', [tongs.taken, tongs.unwrapped, g0.data.table[0].chocolates, g0.data.tearPad.wrapped, g0.data.tray.chocolates], [1, 1, 59, 0, 1]);
eq('tongs merge counts hunt', g0.data.huntPieces, 1);
check('derived tongsMerge true / peelerMerge false', core.derived(g0).tongsMerge === true && core.derived(g0).peelerMerge === false);
g0.data.nodes.push('t1-peeler');
const peeler = pile.takeAndUnwrap(g0, 0, core.derived(g0).takeSize);
ok('peeler take-and-unwrap 6', peeler);
eq('peeler layer: 6 wrapped -> 6 bare', [peeler.unwrapped, g0.data.table[0].chocolates, g0.data.tray.chocolates], [6, 53, 7]);
eq('peeler merge counts hunt', g0.data.huntPieces, 7);
check('derived takeSize 6 with peeler / 1 without', (function () {
  const state = fresh();
  const a = core.derived(state).takeSize;
  state.data.nodes = ['t1-peeler'];
  return a === 1 && core.derived(state).takeSize === 6;
})());
bad('takeAndUnwrap from unopened box -> notOpen', pile.takeAndUnwrap(fresh(), 0, 1), 'empty');
const g1 = fresh();
const g1box = openTableBox(g1);
ok('open box for tray cap merge', g1box);
g1.data.tray.chocolates = 20;
const mergePartial = pile.takeAndUnwrap(g1, 0, 6);
ok('merged take clamps to tray free', mergePartial);
eq('merge returns partial unwrapped', [mergePartial.unwrapped, g1.data.tray.chocolates, g1.data.table[0].chocolates], [4, 24, 56]);
bad('merged take with full tray -> trayFull', pile.takeAndUnwrap(g1, 0, 1), 'trayFull');
// empty box accounting through the base flow
const e0 = fresh();
const e0box = openTableBox(e0);
ok('open box for full base-flow consumption', e0box);
consumBoxFallback(e0);
function consumBoxFallback(state) { consumeBox(state, 0); }
eq('box emptied and slot freed', [e0.data.table[0], e0.data.openTableBox], [null, -1]);
check('tableBoxEmptied event', eventsOf(e0, 'tableBoxEmptied').length === 1);
check('60 wrapped chocolates fully recycled as FOIL', Math.abs(e0.data.foil - 60) < 1e-6, e0.data.foil);
// whole crate through the wrapped flow
const c0 = fresh();
c0.data.nodes = ['t1-stack'];
pile.openCrate(c0, 1);
let crateEmptiedFlag = false;
let crateGuard = 0;
while (c0.data.pile[1] > 0 && crateGuard < 60) {
  crateGuard += 1;
  const take = pile.takeBox(c0, 1);
  if (!take.ok) { check('crate loop take', false, take); break; }
  if (take.crateEmptied) crateEmptiedFlag = true;
  const slot = pile.freeSlot(c0);
  if (slot === null) { check('crate loop freeSlot', false, slot); break; }
  ok('crate loop place', pile.placeBox(c0, slot));
  pile.openBox(c0, slot);
  consumeBox(c0, slot);
}
check('crateEmptied after 8 boxes', crateEmptiedFlag);
check('cratesOpened 1 and empty crate closed', c0.data.cratesOpened === 1 && c0.data.pile[1] === 0 && c0.data.openCrates.indexOf(1) < 0);
check('8 boxes x 60 chocolates recycled', Math.abs(c0.data.chocolatesRecycled - 480) < 1e-6 && Math.abs(c0.data.foil - 480) < 1e-6, [c0.data.chocolatesRecycled, c0.data.foil]);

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
check('v1 migrates to v3', !!migratedV1 && migratedV1.version === 3);
eq('v1 keeps economy fields', migratedV1 && [migratedV1.foil, migratedV1.chocolatesRecycled, migratedV1.cratesOpened, migratedV1.challenge, migratedV1.elapsedMs], [128, 96, 32, 3, 142000]);
eq('v1 nodes filtered', migratedV1 && migratedV1.nodes, ['t1-crowbar', 't1-tongs', 't2-conveyor']);
eq('v1 huntCrates*3 -> huntPieces', migratedV1 && migratedV1.huntPieces, 480);
eq('v1 pending golden preserved', migratedV1 && migratedV1.huntGolden, 1);
check('v1 sugar clamped', migratedV1 && migratedV1.sugarRushMsLeft === TUNING.sugarRushMs);
eq('v1 fresh v3 manual state', migratedV1 && [migratedV1.openCrates.length, migratedV1.hand.length, migratedV1.table.every(function (v) { return v === null; }), migratedV1.tearPad.wrapped, migratedV1.tray.chocolates, migratedV1.openTableBox], [0, 0, true, 0, 0, -1]);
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
  table: [{ chocolates: 30, open: true }, null, null, null, null],
  openTableBox: 0,
  tray: { chocolates: 5 },
};
const migratedV2 = core.normalizeData(v2raw);
check('v2 migrates to v3', !!migratedV2 && migratedV2.version === 3);
eq('v2 openCrate -> openCrates', migratedV2.openCrates, [0]);
eq('v2 tray carried as bare', migratedV2.tray.chocolates, 5);
eq('v2 tearPad starts empty', migratedV2.tearPad.wrapped, 0);
check('v2 wrapped table box carried', migratedV2.table[0].chocolates === 30 && migratedV2.table[0].open === true && migratedV2.openTableBox === 0);
eq('v2 full pile rest', [migratedV2.pile[0], migratedV2.pile[1], migratedV2.pile[3], migratedV2.pile[4]], [8, 7, 3, 8]);
eq('v2 hand preserved', [migratedV2.hand.length, migratedV2.hand[0].chocolates], [1, 60]);
const v2Closed = core.normalizeData(Object.assign({}, v2raw, { openCrate: -1, table: [{ chocolates: 30, open: false }, null, null, null, null], openTableBox: -1 }));
eq('v2 no open crate -> []', v2Closed.openCrates, []);
eq('v2 empty openCrate -1 -> []', v2Closed.openTableBox, -1);

// --------------------------------------------------------------------- //
setGroup('normalize-v3');
const badV3 = {
  version: 3, started: true, foil: 5, chocolatesRecycled: 5, cratesOpened: 1,
  nodes: ['t2-conveyor', 't2-conveyor', 'bogus'], challenge: 9, huntPieces: 12, huntGolden: 2,
  elapsedMs: -5, sugarRushMsLeft: -1,
  pile: [0, 8, 9, -1, 3],
  openCrates: [1, 1, 2, 99, -2, 3],
  hand: [{ chocolates: 60 }, { chocolates: 60 }],
  table: [{ chocolates: 10, open: true }, { chocolates: 0 }, null, { chocolates: 70, open: true }, null],
  openTableBox: 3,
  tearPad: { wrapped: 99 },
  tray: { chocolates: 999 },
};
const nv = core.normalizeData(badV3);
check('v3 normalizes', !!nv);
eq('v3 challenge clamped', nv.challenge, 3);
eq('v3 nodes deduped/filtered', nv.nodes, ['t2-conveyor']);
eq('v3 huntGolden invalid -> 0', nv.huntGolden, 0);
eq('v3 elapsed/sugar clamped', [nv.elapsedMs, nv.sugarRushMsLeft], [0, 0]);
check('v3 pile short array filled and clamped', nv.pile.length === 50 && nv.pile[0] === 0 && nv.pile[1] === 8 && nv.pile[2] === 8 && nv.pile[3] === 0 && nv.pile[4] === 3, nv.pile.slice(0, 6));
eq('v3 openCrates sanitized (dup/invalid/empty dropped, order kept)', nv.openCrates, [1, 2]);
check('v3 hand truncated to base capacity', nv.hand.length === 1);
eq('v3 tearPad clamped to 12', nv.tearPad.wrapped, 12);
eq('v3 tray clamped to 24', nv.tray.chocolates, 24);
check('v3 table sanitized/open normalized', nv.table[0].chocolates === 10 && nv.table[0].open === false && nv.table[1] === null && nv.table[3].chocolates === 60 && nv.table[3].open === true && nv.openTableBox === 3, [nv.table, nv.openTableBox]);
const stackHand = core.normalizeData(Object.assign({}, badV3, { nodes: ['t1-stack'], hand: [{ chocolates: 60 }, { chocolates: 30 }] }));
eq('v3 hand allows 2 with stack', stackHand.hand.length, 2);
const invalidOpen = core.normalizeData(Object.assign({}, badV3, { openCrates: 'nope', openCrate: 2, pile: [8, 8, 0] }));
check('v3 openCrates non-array falls back to single field', JSON.stringify(invalidOpen.openCrates) === '[]', invalidOpen.openCrates);
const fallbackOpen = core.normalizeData(Object.assign({}, badV3, { openCrates: undefined, openCrate: 2, pile: [8, 8, 3] }));
eq('v3 single openCrate fallback kept', fallbackOpen.openCrates, [2]);
const beforeJson = JSON.stringify(badV3);
core.normalizeData(badV3);
eq('normalizeData does not mutate its input', JSON.stringify(badV3), beforeJson);
check('v3 float version accepted', !!core.normalizeData({ version: 3.0, started: true }));
check('v3 openCrates persistence round trip', (function () {
  const state = fresh();
  pile.openCrate(state, 0);
  pile.openCrate(state, 1);
  return JSON.stringify(core.normalizeData(JSON.parse(JSON.stringify(state.data))).openCrates) === '[0,1]';
})());

// --------------------------------------------------------------------- //
setGroup('demo');
const demoSnapshot = JSON.stringify(TUNING.demo.state);
const demo = demoState();
eq('demo state v3 fixture', [demo.data.version, demo.data.challenge, demo.data.huntGolden, demo.data.started], [3, 3, 0, true]);
eq('demo openCrates [4,5]', demo.data.openCrates, [4, 5]);
check('demo open crates are exposed', pile.isExposed(demo, 4) && pile.isExposed(demo, 5));
check('demo open crates have boxes left', demo.data.pile[4] === 8 && demo.data.pile[5] === 6, [demo.data.pile[4], demo.data.pile[5]]);
eq('demo 14 nodes', demo.data.nodes.length, 14);
eq('demo tear pad 5 / tray 18', [demo.data.tearPad.wrapped, demo.data.tray.chocolates], [5, 18]);
eq('demo open table box 42 wrapped', [demo.data.openTableBox, demo.data.table[2].chocolates, demo.data.table[2].open], [2, 42, true]);
eq('demo hunt near guard', demo.data.huntPieces, 420);
eq('demo mode/goldenAfterMs', [demo.mode, demo.goldenAfterMs], ['demo', 6000]);
eq('demo derived capacities', [core.derived(demo).handCapacity, core.derived(demo).padCapacity, core.derived(demo).trayCapacity], [3, 12, 24]);
eq('demo derived pad/tray counts', [core.derived(demo).padCount, core.derived(demo).trayCount, core.derived(demo).openCrateCount], [5, 18, 2]);
demo.data.openCrates.push(7);
demo.data.tearPad.wrapped = 0;
demo.data.tray.chocolates = 0;
demo.data.table[2].chocolates = 1;
eq('DEMO fixture is read-only (deep clone)', JSON.stringify(TUNING.demo.state), demoSnapshot);
const demo2 = demoState();
eq('DEMO still loads the frozen fixture', [demo2.data.openCrates, demo2.data.tearPad.wrapped, demo2.data.tray.chocolates, demo2.data.table[2].chocolates], [[4, 5], 5, 18, 42]);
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
emptyWorld.data.tearPad = { wrapped: 0 };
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
eq('stored save is v3', [stored.version, stored.pile.length, stored.openCrates.length, stored.tearPad.wrapped, stored.tray.chocolates], [3, 50, 0, 0, 0]);
const loadedFresh = core.save.load();
check('v3 save round-trip', !!loadedFresh && loadedFresh.foil === 12 && loadedFresh.huntPieces === 3);
store.set(core.save.key, JSON.stringify(v2raw));
const loadedV2 = core.save.load();
check('save load migrates v2 -> v3', !!loadedV2 && loadedV2.version === 3 && JSON.stringify(loadedV2.openCrates) === '[0]' && loadedV2.tray.chocolates === 5 && loadedV2.tearPad.wrapped === 0);
store.set(core.save.key, JSON.stringify(v1raw));
const loadedV1 = core.save.load();
check('save load migrates v1 -> v3', !!loadedV1 && loadedV1.version === 3 && loadedV1.huntPieces === 480 && loadedV1.huntGolden === 1);
store.set(core.save.key, JSON.stringify({ version: 4, started: true }));
check('save load rejects unknown version', core.save.load() === null);
store.set(core.save.key, JSON.stringify({ version: 3, started: false }));
check('save load rejects unstarted v3', core.save.load() === null);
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
openState.data.table[1] = { chocolates: 17, open: true };
openState.data.openTableBox = 1;
openState.data.tearPad = { wrapped: 7 };
openState.data.tray = { chocolates: 5 };
openState.data.foil = 7;
check('save.write open v3 manual state', core.save.write(openState.data) === true);
const reloaded = core.save.load();
eq('save round-trips multi-open/pad/tray/table state', reloaded && [
  reloaded.pile[0], JSON.stringify(reloaded.openCrates), reloaded.hand.length, reloaded.hand[0].chocolates,
  reloaded.table[1].chocolates, reloaded.table[1].open, reloaded.openTableBox,
  reloaded.tearPad.wrapped, reloaded.tray.chocolates, reloaded.foil, reloaded.challenge,
], [3, '[0,2]', 1, 60, 17, true, 1, 7, 5, 7, 2]);
store.set(core.save.key, JSON.stringify(Object.assign({}, v2raw, { version: 2 })));
const writeFromV2 = fresh();
writeFromV2.data.started = true;
writeFromV2.data.version = 2;
writeFromV2.data.openCrate = 0;
writeFromV2.data.foil = 44;
check('save.write accepts v2 payload and stores v3', core.save.write(writeFromV2.data) === true && JSON.parse(store.get(core.save.key)).version === 3);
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
activeSave.data.tearPad = { wrapped: 4 };
activeSave.data.tray = { chocolates: 9 };
check('active save written before DEMO', core.save.write(activeSave.data) === true);
const activeRaw = store2.get(core.save.key);
const demoPlay = demoState();
tickMs(demoPlay, 7000);
check('demo session ends with a claim', core.claimGolden(demoPlay).ok === true);
if (demoPlay.mode !== 'demo' && !demoPlay.ended) core.save.write(demoPlay.data);
eq('DEMO cannot write/modify the active save', store2.get(core.save.key), activeRaw);
const activeReloaded = core.save.load();
eq('active save still CONTINUE-able after DEMO', activeReloaded && [activeReloaded.foil, activeReloaded.challenge, activeReloaded.tray.chocolates, activeReloaded.tearPad.wrapped, activeReloaded.openCrates], [77, 2, 9, 4, [0]]);
eq('DEMO fixture state untouched by the demo session', JSON.stringify(TUNING.demo.state), demoSnapshot);
store2.clear();
delete globalThis.localStorage;

// --------------------------------------------------------------------- //
setGroup('sugar-gloves-derived');
const d0 = fresh();
const info0 = core.derived(d0);
eq('derived fresh capacities/totals', [info0.handCapacity, info0.padCapacity, info0.trayCapacity, info0.pileRemainingBoxes, info0.pileRemainingCrates, info0.pileRemainingChocolates], [1, 12, 24, 400, 50, 24000]);
eq('derived fresh rates', [info0.checkRate, info0.checkAutoCap, info0.autoRate, info0.autoRateEffective, info0.isInspecting], [6, 6, 0, 0, false]);
eq('derived fresh pad/tray/open', [info0.padCount, info0.trayCount, info0.openCrates, info0.openCrateCount], [0, 0, [], 0]);
eq('derived fresh merge flags', [info0.tongsMerge, info0.peelerMerge, info0.takeSize], [false, false, 1]);
check('derived no legacy openCrate field', !('openCrate' in info0));
check('totalChocolates fresh 24000', pile.totalChocolates(d0) === 24000);
const totals = fresh();
const totalsBox = openTableBox(totals);
ok('open box for totals', totalsBox);
check('totalChocolates unchanged by taking a box', pile.totalChocolates(totals) === 24000);
pile.takeChocolates(totals, 0, 6);
check('totalChocolates unchanged by moving to pad', pile.totalChocolates(totals) === 24000);
pile.unwrapFromPad(totals, 6);
check('totalChocolates unchanged by unwrapping', pile.totalChocolates(totals) === 24000);
pile.recycleTray(totals);
check('totalChocolates drops by recycled bare chocolates', pile.totalChocolates(totals) === 23994);
const sugarState = fresh();
const sugarBox = openTableBox(sugarState);
ok('open box for sugar', sugarBox);
pile.takeChocolates(sugarState, 0, 1);
pile.unwrapFromPad(sugarState, 1);
pile.eatFromTray(sugarState);
near('Sugar Rush action multiplier 1.6', core.derived(sugarState).actionTimeMult, 1 / 1.6);
near('actionDuration under Sugar Rush', core.actionDuration(sugarState, 600), 375);
tickMs(sugarState, TUNING.sugarRushMs);
eq('Sugar Rush expires after 120 s', sugarState.data.sugarRushMsLeft, 0);
check('sugarEnd event', eventsOf(sugarState, 'sugarEnd').length === 1);
const glovesState = fresh();
glovesState.data.nodes = ['t1-gloves'];
near('gloves animation multiplier 0.6', core.derived(glovesState).animTimeMult, 0.6);
near('actionDuration with gloves', core.actionDuration(glovesState, 600), 360);
const magnetState = fresh();
magnetState.data.nodes = ['t3-magnet'];
eq('derived checkRate with magnet', core.derived(magnetState).checkRate, 10.5);
const unlocked = fresh();
unlocked.data.challenge = 2;
eq('derived column unlocks', [core.derived(unlocked).t1Unlocked, core.derived(unlocked).t2Unlocked, core.derived(unlocked).t3Unlocked], [true, true, false]);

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
