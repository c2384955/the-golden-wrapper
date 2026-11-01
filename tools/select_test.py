#!/usr/bin/env python3
"""Pure selection policy test runner for THE GOLDEN WRAPPER (v0.7.4).

Standard library only on the Python side: it scans `src/core/select.js` for the
forbidden browser dependencies and the v0.7.4 contract markers, then writes a
small Node harness to `.tmp/select_test/run.js` and runs it against the real
`src/core/select.js` (plus the v6 state factories for a few fallback cases).

Coverage (docs/16 §7/§9.4):
  * select API shape: classify/pick/classifyAll, verdict constants, lookahead
  * kept hit types: crate-pile, crate-box, table-box (long-hold pour),
    table-stack, tray, conveyor (the SHORT belt / window), golden (only while
    revealed), tech-board, table, occluder
  * new v0.7.4 type: detector (fixed brass prop on the table, prompt-only, no
    left-click action)
  * removed types stay ignored: tear-pad, wrapped-chocolate, press,
    pile-chocolate
  * classify targets: exposed crate, open-crate box, closed table box ->
    "pour", table stack, unlocked tray, short belt -> "deposit", revealed
    golden -> "golden", detector -> "detector", tech board, table with items
  * classify blockers: hidden/open/empty crate, bad crate mappings, closed
    crate boxes, empty table slots/boxes, table without held items, occluders
  * classify ignores: unknown type, stale/empty/pouring stacks, locked tray,
    hidden/pending/claimed golden (and the old huntGolden field is NOT a golden
    source any more), locked detector proxies, null hits
  * pick order: first target wins, first blocker stops, ignores are skipped
  * shell same-crate lookahead (frozen v0.7.3 rule): a shell hit does not stop
    the walk while a crate-box proxy of the SAME crate classifies as a target
    within the lookahead window; otherwise the shell keeps occluding
  * instance mappings: crateIndexFromInstance / boxFromOpenInstance /
    stackFromInstance (hit fields win over callbacks)
  * context callbacks and bare-data fallbacks; policy never mutates the hits

Usage:
    python tools/select_test.py
    python tools/select_test.py --verbose
    python tools/select_test.py --node "C:/Program Files/nodejs/node.exe"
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
SELECT_PATH = ROOT / "src" / "core" / "select.js"
RUNNER_PATH = ROOT / ".tmp" / "select_test" / "run.js"

FORBIDDEN_SELECT = (
    (r"\bTHREE\s*\.", "THREE"),
    (r"\bdocument\s*\.", "document"),
    (r"\bwindow\s*\.", "window"),
    (r"\bfetch\s*\(", "fetch"),
    (r"\brequire\s*\(", "require"),
)

REQUIRED_MARKERS = (
    "classify",
    "pick",
    "classifyAll",
    "SHELL_LOOKAHEAD",
    "shellLookaheadIndex",
    '"table-stack"',
    '"table-box"',
    '"crate-box"',
    '"conveyor"',
    '"detector"',
    '"tray"',
    '"occluder"',
    "goldenRevealed",
)

REMOVED_TYPES = ('"tear-pad"', '"wrapped-chocolate"', '"press"', '"pile-chocolate"')
REMOVED_V073 = ("trayDocked", "recycleTray", "conveyorDock", "huntGolden")


def strip_source_comments(text: str) -> str:
    without_blocks = re.sub(r"/\*.*?\*/", "", text, flags=re.DOTALL)
    return re.sub(r"//[^\n]*", "", without_blocks)


def build_scan_checks() -> list[tuple]:
    checks: list[tuple] = []
    exists = SELECT_PATH.exists()
    checks.append(("select.js exists", exists, "" if exists else str(SELECT_PATH)))
    if not exists:
        return checks
    text = SELECT_PATH.read_text(encoding="utf-8")
    scan = strip_source_comments(text)
    for pattern, label in FORBIDDEN_SELECT:
        hit = re.search(pattern, scan)
        checks.append((f"select.js has no {label}", hit is None, hit.group(0) if hit else ""))
    for marker in REQUIRED_MARKERS:
        checks.append((f"select.js exposes {marker}", marker in scan, ""))
    checks.append(("select.js golden hit needs state revealed", 'state === "revealed"' in scan))
    checks.append(("select.js table-box action is pour", 'setTarget(result, "pour")' in scan))
    checks.append(("select.js detector action", 'setTarget(result, "detector")' in scan))
    for gone in REMOVED_TYPES:
        checks.append((f"select.js removed v0.7.2 type {gone}", gone not in scan))
    for stale in REMOVED_V073:
        checks.append((f"select.js has no v0.7.3 {stale}", stale not in scan))
    return checks


JS_RUNNER = r"""
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = process.env.GW_ROOT;
const CORE = path.join(ROOT, 'src', 'core');
const TUNING = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'tuning.json'), 'utf8'));
const COPY = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'copy.json'), 'utf8'));
globalThis.GW = { TUNING: TUNING, COPY: COPY };
// Only the pure state factory + policy are needed here; golden/automation stay
// detached so this suite is deterministic while they are being integrated.
for (const name of ['state.js', 'challenges.js', 'save.js', 'select.js']) {
  vm.runInThisContext(fs.readFileSync(path.join(CORE, name), 'utf8'), { filename: 'src/core/' + name });
}
const core = GW.core;
const select = core.select;
const TARGET = select.TARGET;
const BLOCKER = select.BLOCKER;
const IGNORE = select.IGNORE;
const BLOCKED = select.BLOCKED;
const NONE = select.NONE;

let pass = 0;
let fail = 0;
let group = '';
let groupPass = 0;
let groupFail = 0;
function closeGroup() { if (group) console.log('GROUP ' + group + ' pass=' + groupPass + ' fail=' + groupFail); }
function setGroup(name) { closeGroup(); group = name; groupPass = 0; groupFail = 0; }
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
function verdictOf(result) {
  return result && typeof result === 'object' ? result.verdict || result.kind : result;
}
function verify(hit, ctx) { return select.classify(hit, ctx); }
function expectTarget(name, h, ctx) {
  const result = verify(h, ctx);
  check(name, result.verdict === TARGET, result);
  return result;
}
function expectBlocker(name, h, ctx) {
  const result = verify(h, ctx);
  check(name, result.verdict === BLOCKER, result);
  return result;
}
function expectIgnore(name, h, ctx) {
  const result = verify(h, ctx);
  check(name, result.verdict === IGNORE, result);
  return result;
}
function requireReason(name, result, reason) {
  check(name + ' (reason ' + reason + ')', result.reason === reason, result);
}
function hit(type, extra) { return Object.assign({ type: type }, extra || {}); }

// A complete v6 context over a fresh state, with optional overrides.
function fixtureCtx(overrides) {
  const state = core.createState({ mode: 'new', rng: function () { return 0.5; } });
  const data = state.data;
  if (!overrides || overrides.__tray !== false) {
    data.nodes.push('t1-tray');
    core.ensureTray(state);
    data.tray.chocolates = 3;
  }
  const ctx = {
    state: state,
    data: data,
    derived: core.derived(state),
    hand: [],
    handItems: [],
    handCount: 0,
    handCapacity: core.hand.capacity(state),
    trayUnlocked: core.tray.unlocked(state),
    trayCount: core.tray.count(state),
    golden: data.golden,
    stacks: data.stacks,
    stackCount: function (stackId) { return core.stacks.stackCount(state, stackId); },
    stackExists: function (stackId) { return !!core.stacks.list(state)[stackId]; },
    stackAt: function (stackId) { return core.stacks.list(state)[stackId] || null; },
    goldenRevealed: function () { return !!(data.golden && data.golden.state === 'revealed'); },
    detectorAvailable: function () { return true; },
    isExposed: function (index) { return core.isExposed(state, index); },
    isCrateOpen: function (index) { return core.isCrateOpen(state, index); },
    isSlotPouring: function () { return false; },
    pouring: [],
    crateIndexFromInstance: function () { return -1; },
    boxFromOpenInstance: function () { return null; },
    stackFromInstance: function () { return -1; },
    has: function (nodeId) { return data.nodes.indexOf(nodeId) >= 0; },
  };
  if (overrides) Object.assign(ctx, overrides);
  return ctx;
}
function withGolden(ctx, stateName) {
  ctx.data.golden = stateName === null ? null : { mode: 'detector', state: stateName, source: 'detector' };
  ctx.golden = ctx.data.golden;
  return ctx;
}
// Context with a poured fixed stack (slot 0, 60 bits, wrapped) and a tray.
function stackCtx(goldenState) {
  const state = core.createState({ mode: 'new', rng: function () { return 0.5; } });
  state.data.nodes.push('t1-tray');
  core.ensureTray(state);
  state.data.stacks = [{ slot: 0, x: -2.65, z: 0.45, seed: 7, remaining: core.stacks.fullBits(60), wrapped: true, auto: false }];
  if (goldenState) state.data.golden = { mode: 'detector', state: goldenState, source: 'detector' };
  return {
    state: state,
    data: state.data,
    derived: core.derived(state),
    hand: [],
    handItems: [],
    handCount: 0,
    handCapacity: core.hand.capacity(state),
    trayUnlocked: true,
    stacks: state.data.stacks,
    stackCount: function (stackId) { return core.stacks.stackCount(state, stackId); },
    stackExists: function (stackId) { return !!state.data.stacks[stackId]; },
    stackAt: function (stackId) { return state.data.stacks[stackId] || null; },
    golden: state.data.golden,
    goldenRevealed: function () { return !!(state.data.golden && state.data.golden.state === 'revealed'); },
    detectorAvailable: function () { return true; },
    isExposed: function (index) { return core.isExposed(state, index); },
    isCrateOpen: function (index) { return state.data.openCrates.indexOf(index) >= 0; },
    isSlotPouring: function () { return false; },
    pouring: [],
    crateIndexFromInstance: function () { return -1; },
    boxFromOpenInstance: function () { return null; },
    stackFromInstance: function () { return -1; },
    has: function () { return true; },
  };
}
// Bare-data context (no callbacks): pure fallbacks must still work.
function bareDataCtx(extra) {
  const data = {
    nodes: ['t1-tray'],
    pile: new Array(50).fill(8),
    openCrates: [0],
    table: [null, { chocolates: 60, open: false }, null, null, null],
    stacks: [{ slot: 0, x: -2.65, z: 0.45, seed: 1, remaining: core.stacks.fullBits(4), wrapped: true }],
    tray: { x: 3.35, z: 0.45, chocolates: 2 },
    hand: [{ kind: 'chocolate', wrapped: true }],
    golden: { mode: 'detector', state: 'revealed', source: 'detector' },
  };
  return Object.assign({ data: data }, extra || {});
}

// --------------------------------------------------------------------- //
setGroup('select-api');
check('GW.core.select exists', !!select);
check('classify and pick are functions', typeof select.classify === 'function' && typeof select.pick === 'function');
check('classifyAll is a debug helper', typeof select.classifyAll === 'function');
eq('policy constants', [select.TARGET, select.BLOCKER, select.IGNORE, select.BLOCKED, select.NONE], ['target', 'blocker', 'ignore', 'blocked', 'none']);
eq('shell lookahead window is 12', select.SHELL_LOOKAHEAD, 12);
check('classify returns a verdict object', (function () {
  const result = select.classify(hit('tray'), fixtureCtx());
  return !!result && result.verdict === TARGET && result.kind === TARGET && result.target === true;
})());
check('classify target exposes result fields', (function () {
  const result = select.classify(hit('tray'), fixtureCtx());
  return ['verdict', 'kind', 'target', 'type', 'reason', 'action', 'crateIndex', 'boxIndex', 'slot', 'stackId', 'nodeId', 'occluderType'].every(function (key) { return key in result; });
})());
check('classify blocker has target=false', (function () {
  const result = select.classify(hit('occluder', { occluderType: 'shell' }), fixtureCtx());
  return result.verdict === BLOCKER && result.target === false;
})());
eq('classify null -> ignore', verdictOf(select.classify(null, fixtureCtx())), IGNORE);
eq('classify unknown type -> ignore', verdictOf(select.classify(hit('mystery-node'), fixtureCtx())), IGNORE);
eq('classifyAll returns one result per hit', select.classifyAll([hit('tray'), hit('conveyor'), hit('detector'), hit('occluder')], fixtureCtx()).length, 4);
check('classify does not mutate the hit', (function () {
  const h = hit('table-stack', { stackId: 0, distance: 1 });
  const before = JSON.stringify(h);
  select.classify(h, stackCtx());
  return JSON.stringify(h) === before;
})());
check('pick does not mutate the hit list', (function () {
  const hits = [hit('occluder', { occluderType: 'shell', crateIndex: 0, distance: 0.8 }), hit('crate-box', { crateIndex: 0, boxIndex: 2, distance: 1.1 })];
  const before = JSON.stringify(hits);
  select.pick(hits, bareDataCtx());
  return JSON.stringify(hits) === before;
})());

// --------------------------------------------------------------------- //
setGroup('classify-targets');
expectTarget('exposed non-open crate -> pry', hit('crate-pile', { crateIndex: 0 }), fixtureCtx());
expectTarget('open-crate box -> takeBox', hit('crate-box', { crateIndex: 0, boxIndex: 3 }), Object.assign({}, fixtureCtx(), { isCrateOpen: function () { return true; } }));
const closedBoxCtx = fixtureCtx();
closedBoxCtx.data.table[1] = { chocolates: 60, open: false, auto: false, golden: false };
expectTarget('closed table box -> pour (long-press)', hit('table-box', { slot: 1 }), closedBoxCtx);
const stackCtx1 = stackCtx();
expectTarget('poured table stack -> pick', hit('table-stack', { stackId: 0 }), stackCtx1);
expectTarget('table stack via instance callback', hit('table-stack', { instanceId: 5 }), Object.assign({}, stackCtx1, { stackFromInstance: function () { return 0; } }));
expectTarget('unlocked tray -> tray', hit('tray'), fixtureCtx());
expectTarget('short-belt conveyor -> deposit', hit('conveyor'), fixtureCtx());
expectTarget('revealed golden -> golden', hit('golden'), withGolden(fixtureCtx(), 'revealed'));
expectTarget('detector prop -> prompt-only target', hit('detector'), fixtureCtx());
expectTarget('tech board -> buy', hit('tech-board', { nodeId: 't1-tray' }), fixtureCtx());
expectTarget('table with held items -> place', hit('table'), fixtureCtx({ handCount: 1, handItems: [{ kind: 'chocolate', wrapped: false }] }));
const trayLockedCtx = fixtureCtx({ trayUnlocked: false, __tray: false });
expectIgnore('locked tray is ignored (no mesh/target yet)', hit('tray'), trayLockedCtx);
eq('table-stack action', select.classify(hit('table-stack', { stackId: 0 }), stackCtx1).action, 'pick');
eq('conveyor action is deposit', select.classify(hit('conveyor'), fixtureCtx()).action, 'deposit');
eq('crate-box action', select.classify(hit('crate-box', { crateIndex: 0, boxIndex: 4 }), Object.assign({}, fixtureCtx(), { isCrateOpen: function () { return true; } })).action, 'takeBox');
eq('table-box action is pour', select.classify(hit('table-box', { slot: 1 }), closedBoxCtx).action, 'pour');
eq('table-stack slot from record', select.classify(hit('table-stack', { stackId: 0 }), stackCtx1).slot, 0);
eq('golden action', select.classify(hit('golden'), withGolden(fixtureCtx(), 'revealed')).action, 'golden');
eq('detector action', select.classify(hit('detector'), fixtureCtx()).action, 'detector');

// --------------------------------------------------------------------- //
setGroup('classify-blockers');
requireReason('hidden crate blocked', select.classify(hit('crate-pile', { crateIndex: 6 }), fixtureCtx()), 'notExposed');
requireReason('open crate blocked', select.classify(hit('crate-pile', { crateIndex: 0 }), fixtureCtx({ isCrateOpen: function () { return true; } })), 'crateOpen');
requireReason('empty crate blocked', select.classify(hit('crate-pile', { crateIndex: 0 }), (function () {
  const ctx = fixtureCtx();
  ctx.data.pile[0] = 0;
  return ctx;
})()), 'crateEmpty');
requireReason('crate pile bad mapping blocked', select.classify(hit('crate-pile', {}), fixtureCtx()), 'badMapping');
requireReason('crate-box in closed crate blocked', select.classify(hit('crate-box', { crateIndex: 1, boxIndex: 0 }), fixtureCtx({ isCrateOpen: function () { return false; } })), 'crateClosed');
requireReason('crate-box beyond stock blocked', select.classify(hit('crate-box', { crateIndex: 0, boxIndex: 7 }), (function () {
  const ctx = fixtureCtx({ isCrateOpen: function () { return true; } });
  ctx.data.pile[0] = 3;
  return ctx;
})()), 'boxEmpty');
requireReason('crate-box bad mapping blocked', select.classify(hit('crate-box', {}), fixtureCtx()), 'badMapping');
requireReason('empty table slot blocked', select.classify(hit('table-box', { slot: 0 }), fixtureCtx()), 'noClosedBox');
requireReason('bad table slot blocked', select.classify(hit('table-box', { slot: -1 }), fixtureCtx()), 'badSlot');
expectBlocker('table without held items blocks', hit('table'), fixtureCtx({ handCount: 0 }));
expectBlocker('generic occluder blocks', hit('occluder'), fixtureCtx());
expectBlocker('shell occluder blocks', hit('occluder', { occluderType: 'shell' }), fixtureCtx());
expectBlocker('empty-box occluder blocks', hit('occluder', { occluderType: 'empty-box' }), fixtureCtx());

// --------------------------------------------------------------------- //
setGroup('classify-ignores');
expectIgnore('table-stack bad mapping ignored', hit('table-stack', {}), fixtureCtx());
expectIgnore('stale table-stack ignored', hit('table-stack', { stackId: 4 }), fixtureCtx());
expectIgnore('pouring table-stack ignored', hit('table-stack', { stackId: 0 }), Object.assign({}, stackCtx(), { isSlotPouring: function () { return true; } }));
expectIgnore('empty table-stack ignored', hit('table-stack', { stackId: 0 }), (function () {
  const ctx = stackCtx();
  ctx.data.stacks[0].remaining = core.stacks.emptyBits();
  return ctx;
})());
expectIgnore('hidden golden ignored', hit('golden'), withGolden(fixtureCtx(), 'hidden'));
expectIgnore('pending golden ignored', hit('golden'), withGolden(fixtureCtx(), 'pending'));
expectIgnore('claimed golden ignored', hit('golden'), withGolden(fixtureCtx(), 'claimed'));
expectIgnore('golden with no golden state ignored', hit('golden'), fixtureCtx());
expectIgnore('legacy huntGolden field is not a golden source', hit('golden'), (function () {
  const ctx = fixtureCtx();
  ctx.data.huntGolden = 1;
  return ctx;
})());
expectIgnore('locked detector proxy ignored', hit('detector'), Object.assign({}, fixtureCtx(), { detectorAvailable: function () { return false; } }));
expectIgnore('null hit ignored', null, fixtureCtx());
expectIgnore('removed tear-pad type ignored', hit('tear-pad'), fixtureCtx());
expectIgnore('removed wrapped-chocolate type ignored', hit('wrapped-chocolate', { padSlot: 0 }), fixtureCtx());
expectIgnore('removed press type ignored', hit('press'), fixtureCtx());
expectIgnore('removed pile-chocolate type ignored', hit('pile-chocolate', { slot: 0, bit: 1 }), fixtureCtx());

// --------------------------------------------------------------------- //
setGroup('pick-order');
const firstBlocked = select.pick([hit('table', { distance: 0.5 }), hit('tray', { distance: 1.2 })], fixtureCtx({ handCount: 0 }));
eq('first blocker stops the walk (table without items)', firstBlocked.verdict, select.BLOCKED);
eq('blocked result index 0', firstBlocked.index, 0);
const targetFirst = select.pick([hit('tray', { distance: 0.4 }), hit('conveyor', { distance: 0.5 })], fixtureCtx());
eq('first target adopted', targetFirst.verdict, TARGET);
eq('target result keeps its own hit', targetFirst.hit.type, 'tray');
const ignoreThenTarget = select.pick([hit('unknown', { distance: 0.2 }), hit('tray', { distance: 1.0 })], fixtureCtx());
eq('ignores are skipped', ignoreThenTarget.verdict, TARGET);
eq('ignore-then-target index', ignoreThenTarget.index, 1);
const nearest = select.pick([hit('conveyor', { distance: 1.5 }), hit('tray', { distance: 1.6 })], fixtureCtx());
eq('nearest target adopted first', nearest.hit.type, 'conveyor');
const blocked = select.pick([hit('occluder', { distance: 0.3, occluderType: 'table' }), hit('tray', { distance: 1.0 })], fixtureCtx());
check('blocked result carries blockedBy', !!blocked.blockedBy && blocked.blockedBy.verdict === BLOCKER);
eq('blocked result occluderType', blocked.occluderType, 'table');
eq('all-ignored list -> none', select.pick([hit('unknown', { distance: 1 })], fixtureCtx()).verdict, select.NONE);
const shape = select.pick([hit('tray', { distance: 1 })], fixtureCtx());
check('pick target shape', ['verdict', 'kind', 'index', 'hit', 'target', 'result', 'blocked', 'blockedBy', 'occluderType'].every(function (key) { return key in shape; }), shape);
eq('pick target not blocked', [shape.blocked, shape.blockedBy], [false, null]);
const goldenPick = select.pick([hit('golden', { distance: 0.6 }), hit('tray', { distance: 1.2 })], withGolden(fixtureCtx(), 'revealed'));
eq('revealed golden wins the crosshair', goldenPick.hit.type, 'golden');
const detectorPick = select.pick([hit('detector', { distance: 0.6 }), hit('tray', { distance: 1.2 })], fixtureCtx());
eq('detector prompt target wins the crosshair', detectorPick.hit.type, 'detector');

// --------------------------------------------------------------------- //
setGroup('shell-lookahead');
const lookaheadCtx = Object.assign({}, fixtureCtx(), {
  crateIndexFromInstance: function (id) { return id === 77 ? 0 : -1; },
  boxFromOpenInstance: function (id) { return id === 88 ? { crateIndex: 0, boxIndex: 4 } : null; },
  isCrateOpen: function () { return true; },
});
const shellThenBox = select.pick([
  hit('occluder', { occluderType: 'shell', crateIndex: 0, distance: 0.9 }),
  hit('crate-box', { crateIndex: 0, boxIndex: 2, distance: 1.1 }),
], lookaheadCtx);
eq('shell yields to a same-crate crate-box proxy', shellThenBox.verdict, TARGET);
eq('lookahead picks the box hit index', shellThenBox.index, 1);
eq('lookahead target type', shellThenBox.hit.type, 'crate-box');
eq('shell alone still blocks', select.pick([hit('occluder', { occluderType: 'shell', crateIndex: 0, distance: 0.9 })], lookaheadCtx).verdict, BLOCKED);
const shellOtherCrate = select.pick([
  hit('occluder', { occluderType: 'shell', crateIndex: 1, distance: 0.9 }),
  hit('crate-box', { crateIndex: 0, boxIndex: 2, distance: 1.1 }),
], Object.assign({}, lookaheadCtx, { isCrateOpen: function (index) { return index === 0; } }));
eq('different-crate box does not break the shell', shellOtherCrate.verdict, BLOCKED);
const shellNoMapping = select.pick([
  hit('occluder', { occluderType: 'shell', distance: 0.9 }),
  hit('crate-box', { crateIndex: 0, boxIndex: 2, distance: 1.1 }),
], lookaheadCtx);
eq('shell without a crate mapping keeps blocking', shellNoMapping.verdict, BLOCKED);
const shellInstanceMap = select.pick([
  hit('occluder', { occluderType: 'shell', instanceId: 77, distance: 0.9 }),
  hit('crate-box', { instanceId: 88, distance: 1.2 }),
], lookaheadCtx);
eq('shell/crate-box resolve through instance callbacks', shellInstanceMap.verdict, TARGET);
eq('instance lookahead boxIndex', (shellInstanceMap.target || {}).boxIndex, 4);
const windowHits = [hit('occluder', { occluderType: 'shell', crateIndex: 0, distance: 0.9 })];
for (let i = 0; i < 12; i += 1) windowHits.push(hit('crate-box', { crateIndex: 5, boxIndex: 0, distance: 1 + i * 0.1 }));
windowHits.push(hit('crate-box', { crateIndex: 0, boxIndex: 1, distance: 3 }));
const windowPick = select.pick(windowHits, Object.assign({}, lookaheadCtx, { isCrateOpen: function (index) { return index === 0; }, boxFromOpenInstance: function () { return null; } }));
eq('box outside the 12-hit window does not break the shell', windowPick.verdict, BLOCKED);
const boxBeforeShell = select.pick([
  hit('crate-box', { crateIndex: 0, boxIndex: 2, distance: 0.9 }),
  hit('occluder', { occluderType: 'shell', crateIndex: 0, distance: 1.0 }),
], lookaheadCtx);
eq('box before the shell is adopted directly', boxBeforeShell.index, 0);
const nonShellOccluder = select.pick([
  hit('occluder', { occluderType: 'empty-box', crateIndex: 0, distance: 0.9 }),
  hit('crate-box', { crateIndex: 0, boxIndex: 2, distance: 1.1 }),
], lookaheadCtx);
eq('non-shell occluders are not looked through', nonShellOccluder.verdict, BLOCKED);
const shellClipped = select.pick([
  hit('occluder', { occluderType: 'shell', crateIndex: 0, distance: 0.9 }),
  hit('crate-box', { crateIndex: 0, boxIndex: 7, distance: 1.1 }),
], Object.assign({}, lookaheadCtx, { data: (function () { const data = { pile: (function () { const pile = new Array(50).fill(8); pile[0] = 3; return pile; })(), openCrates: [0], table: [] }; return data; })() }));
eq('empty box proxy does not break the shell', shellClipped.verdict, BLOCKED);

// --------------------------------------------------------------------- //
setGroup('instance-mapping');
const mapCtx = Object.assign({}, fixtureCtx(), {
  crateIndexFromInstance: function (id) { return id + 10; },
  boxFromOpenInstance: function (id) { return { crateIndex: 0, boxIndex: id }; },
  stackFromInstance: function (id) { return { stackId: id }; },
});
eq('crateIndexFromInstance resolves crate-pile', select.classify(hit('crate-pile', { instanceId: 0 }), mapCtx).crateIndex, 10);
eq('boxFromOpenInstance resolves boxIndex', select.classify(hit('crate-box', { instanceId: 3 }), mapCtx).boxIndex, 3);
eq('stackFromInstance resolves table-stack', select.classify(hit('table-stack', { instanceId: 1 }), Object.assign({}, stackCtx(), { stackFromInstance: function (id) { return { stackId: id }; } })).stackId, 1);
eq('direct hit fields win over callbacks', select.classify(hit('crate-box', { instanceId: 3, crateIndex: 0, boxIndex: 5 }), mapCtx).boxIndex, 5);
eq('hit.userData fallback', (function () {
  const ctx = stackCtx();
  const h = { type: 'table-stack', userData: { stackId: 0 } };
  return select.classify(h, ctx).verdict;
})(), TARGET);
eq('resolve helpers exposed', typeof select.helpers.resolveStackId, 'function');

// --------------------------------------------------------------------- //
setGroup('context-callbacks');
check('isExposed callback decides crate exposure', (function () {
  const ctx = fixtureCtx({ isExposed: function (index) { return index === 0; } });
  return select.classify(hit('crate-pile', { crateIndex: 0 }), ctx).verdict === TARGET
    && select.classify(hit('crate-pile', { crateIndex: 1 }), ctx).verdict === BLOCKER;
})());
check('isSlotPouring callback ignores a stack', (function () {
  const ctx = Object.assign({}, stackCtx(), { isSlotPouring: function (slot) { return slot === 0; } });
  return select.classify(hit('table-stack', { stackId: 0 }), ctx).verdict === IGNORE;
})());
check('handCount from ctx.hand array', (function () {
  const ctx = fixtureCtx({ hand: [{ kind: 'chocolate', wrapped: false }], handCount: undefined, handItems: undefined });
  return select.classify(hit('table'), ctx).verdict === TARGET;
})());
check('handCount from bare data', (function () {
  return select.classify(hit('table'), bareDataCtx()).verdict === TARGET;
})());
check('trayUnlocked from derived', (function () {
  const ctx = fixtureCtx({ trayUnlocked: undefined });
  return select.classify(hit('tray'), ctx).verdict === TARGET;
})());
check('trayUnlocked from data.nodes', (function () {
  return select.classify(hit('tray'), bareDataCtx()).verdict === TARGET;
})());
check('stackCount callback drives emptiness', (function () {
  const ctx = Object.assign({}, stackCtx(), { stackCount: function () { return 0; } });
  return select.classify(hit('table-stack', { stackId: 0 }), ctx).verdict === IGNORE;
})());
check('goldenRevealed variants: ctx boolean/function, data.golden', (function () {
  return select.classify(hit('golden'), { goldenRevealed: true }).verdict === TARGET
    && select.classify(hit('golden'), { goldenRevealed: function () { return true; } }).verdict === TARGET
    && select.classify(hit('golden'), { data: { golden: { state: 'revealed' } } }).verdict === TARGET
    && select.classify(hit('golden'), { golden: { state: 'revealed' } }).verdict === TARGET
    && select.classify(hit('golden'), { data: { golden: { state: 'hidden' } } }).verdict === IGNORE;
})());
check('legacy goldenSpawned callback still tolerated', (function () {
  return select.classify(hit('golden'), { goldenSpawned: true }).verdict === TARGET;
})());
check('locked detector default is tolerated', (function () {
  return select.classify(hit('detector'), { data: { nodes: [] } }).verdict === TARGET;
})());
check('missing ctx tolerates tray/locked fallbacks', (function () {
  return select.classify(hit('tray'), { data: { nodes: ['t1-tray'] } }).verdict === TARGET
    && select.classify(hit('tray'), undefined).verdict === IGNORE;
})());
check('context phase field is tolerated', (function () {
  return select.classify(hit('tray'), Object.assign({}, fixtureCtx(), { phase: 'look' })).verdict === TARGET;
})());

closeGroup();
console.log('RESULT pass=' + pass + ' fail=' + fail);
"""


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
    print(f"[select_test] {title}: {passed} pass / {failed} fail")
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
    parser = argparse.ArgumentParser(description="Run the v0.7.4 pure selection policy tests.")
    parser.add_argument("--node", default=None, help="path to the Node executable (default: found on PATH)")
    parser.add_argument("--verbose", action="store_true", help="print every passing check")
    args = parser.parse_args(argv)

    checks = build_scan_checks()
    py_pass, py_fail = print_checks("source contract", checks, args.verbose)

    node = find_node(args.node)
    if not node:
        print("[select_test] ERROR: Node.js not found; install Node or pass --node PATH", file=sys.stderr)
        return 1
    print(f"[select_test] node: {node_version(node)} ({node})")

    RUNNER_PATH.parent.mkdir(parents=True, exist_ok=True)
    RUNNER_PATH.write_text(JS_RUNNER, encoding="utf-8", newline="\n")
    env = os.environ.copy()
    env["GW_ROOT"] = str(ROOT)
    try:
        proc = subprocess.run(
            [node, str(RUNNER_PATH)],
            capture_output=True,
            text=True,
            timeout=120,
            env=env,
            cwd=str(ROOT),
        )
    except subprocess.TimeoutExpired:
        print("[select_test] ERROR: node harness timed out", file=sys.stderr)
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
        print("[select_test] node stderr:", file=sys.stderr)
        print(stderr.strip(), file=sys.stderr)
    if result_line is None:
        print("[select_test] ERROR: node harness produced no RESULT line", file=sys.stderr)
        if stdout.strip():
            print(stdout.strip()[-2000:], file=sys.stderr)
        return 1

    total_pass = py_pass + js_pass
    total_fail = py_fail + js_fail
    print(f"[select_test] node policy: {js_pass} pass / {js_fail} fail across {len(groups)} groups")
    print(f"[select_test] TOTAL: {total_pass} pass / {total_fail} fail")
    if total_fail == 0:
        print("[select_test] PASS - v0.7.4 selection policy matches docs/16 §7/§9.4")
        return 0
    print("[select_test] FAIL - see failing checks above", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
