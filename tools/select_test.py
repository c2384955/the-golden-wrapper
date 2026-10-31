#!/usr/bin/env python3
"""Selection-policy test runner for THE GOLDEN WRAPPER (v0.7.2).

Browser-free and THREE-free: it exercises the pure `src/core/select.js` policy
(`GW.core.select.classify` / `GW.core.select.pick`) against synthetic raycast
hits shaped exactly like `GW.interaction.raycastNow` produces. `state.js` is
loaded only so the policy's data fallbacks (crate exposure, heap bits, pad
slots) can be checked against a real v4 state; no mesh / THREE / DOM code runs.

Contract docs/12 section 5 cases covered:
  * crate in front of an open shell, box behind the shell back wall, above the
    opening, left/right shell gaps, multiple open crates, table occlusion
  * instanceId -> crate / open-crate box / table heap bit / tear-pad slot
  * non-actionable hits do not steal the prompt (blocker vs ignore semantics)
  * first target wins, first blocker stops, ignore continues
  * viewport-order (nearest-first) iteration through pick(hits, ctx)
  * context callbacks (isExposed/isCrateOpen/pileHasBit/isSlotPouring/padHasSlot)
    and plain-data fallbacks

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
TUNING_PATH = ROOT / "src" / "tuning.json"
SELECT_PATH = ROOT / "src" / "core" / "select.js"
STATE_PATH = ROOT / "src" / "core" / "state.js"
RUNNER_PATH = ROOT / ".tmp" / "select_test" / "run.js"

FORBIDDEN = (
    (r"\bTHREE\s*\.", "THREE"),
    (r"\bdocument\s*\.", "document"),
    (r"\bwindow\s*\.", "window"),
    (r"\bfetch\s*\(", "fetch"),
)


def strip_source_comments(text: str) -> str:
    without_blocks = re.sub(r"/\*.*?\*/", "", text, flags=re.DOTALL)
    return re.sub(r"//[^\n]*", "", without_blocks)


def build_scan_checks() -> list[tuple[str, bool, str]]:
    checks: list[tuple[str, bool, str]] = []
    exists = SELECT_PATH.exists()
    checks.append(("src/core/select.js exists", exists, "" if exists else str(SELECT_PATH)))
    if not exists:
        return checks
    text = SELECT_PATH.read_text(encoding="utf-8")
    scan = strip_source_comments(text)
    for pattern, label in FORBIDDEN:
        hit = re.search(pattern, scan)
        checks.append((f"select.js has no {label}", hit is None, hit.group(0) if hit else ""))
    for name in ("classify", "pick", "TARGET", "BLOCKER", "IGNORE"):
        checks.append((f"select.js exposes {name}", name in scan, ""))
    for target in (
        "crate-pile",
        "crate-box",
        "table-box",
        "pile-chocolate",
        "tear-pad",
        "wrapped-chocolate",
        "tray",
        "press",
        "tech-board",
        "occluder",
    ):
        checks.append((f"select.js knows target type '{target}'", f'"{target}"' in scan, ""))
    checks.append(("select.js has no actionLock timing", "actionLock" not in scan, ""))
    return checks


JS_RUNNER = r"""
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = process.env.GW_ROOT;
const TUNING = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'tuning.json'), 'utf8'));
globalThis.GW = { TUNING: TUNING, COPY: {} };
vm.runInThisContext(fs.readFileSync(path.join(ROOT, 'src', 'core', 'state.js'), 'utf8'), { filename: 'src/core/state.js' });
vm.runInThisContext(fs.readFileSync(path.join(ROOT, 'src', 'core', 'select.js'), 'utf8'), { filename: 'src/core/select.js' });
const core = GW.core;
const pile = core.pile;
const select = core.select;
const TARGET = 'target';
const BLOCKER = 'blocker';
const IGNORE = 'ignore';
const PAD_CAP = TUNING.layout.pad.capacity;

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
  if (typeof result === 'string') return result;
  if (!result || typeof result !== 'object') return '';
  return result.verdict || result.kind || '';
}
function expectKind(name, result, kind, value) {
  check(name, verdictOf(result) === kind, { verdict: verdictOf(result), result: result, note: value });
}
function hit(type, extra) {
  return Object.assign({ type: type, distance: 1 }, extra || {});
}

// A fresh v4 state with a poured 60-bit heap at slot 0 and a box in hand.
function buildFixture() {
  const state = core.createState({ mode: 'new', rng: function () { return 0.999999; } });
  state.data.started = true;
  state.data.nodes = ['t1-stack'];
  pile.openCrate(state, 0);
  pile.takeBox(state, 0);
  pile.placeBox(state, 0);
  pile.pourBox(state, 0);
  pile.pickPile(state, 0, 3, 1); // heap keeps bits 0..2,4..59
  return state;
}
function fixtureCtx(extra) {
  const state = buildFixture();
  return Object.assign({
    state: state,
    data: state.data,
    handCount: 1,
    pouring: [],
  }, extra || {});
}
function ctxWith(overrides) {
  const base = fixtureCtx();
  return Object.assign(base, overrides || {});
}

// Deterministic stand-in for the rig's instance maps.
const MAPS = {
  crateIndexFromInstance: function (id) { return id >= 0 && id < 50 ? id : -1; },
  boxFromOpenInstance: function (id) {
    if (id < 0) return null;
    return { crateIndex: Math.floor(id / 10), boxIndex: id % 10 };
  },
  pileFromInstance: function (id) {
    if (id < 0) return null;
    return { slot: Math.floor(id / 60), bit: id % 60 };
  },
  padSlotFromInstance: function (id) { return id >= 0 && id < PAD_CAP ? id : -1; },
  hitFromUV: function () { return 't1-crowbar'; },
};

// --------------------------------------------------------------------- //
function runChecks() {
setGroup('select-api');
check('GW.core.select exists', !!select);
check('classify and pick are functions', typeof select.classify === 'function' && typeof select.pick === 'function');
check('classifyAll is a debug helper', typeof select.classifyAll === 'function');
check('policy constants exposed', select.TARGET === 'target' && select.BLOCKER === 'blocker' && select.IGNORE === 'ignore' && select.BLOCKED === 'blocked' && select.NONE === 'none');
check('classify returns an object with verdict', (function () {
  const result = select.classify(hit('tray'), fixtureCtx());
  return !!result && typeof result === 'object' && typeof result.verdict === 'string';
})());
check('classify target also exposes kind/target booleans', (function () {
  const result = select.classify(hit('tray'), fixtureCtx());
  return result.verdict === TARGET && result.kind === TARGET && result.target === true;
})());
check('classify blocker has target=false', (function () {
  const result = select.classify(hit('occluder'), fixtureCtx());
  return result.verdict === BLOCKER && result.target === false;
})());
check('classify ignores a null hit', select.classify(null, fixtureCtx()).verdict === IGNORE);
check('classify ignores an unknown type', select.classify(hit('mystery-node'), fixtureCtx()).verdict === IGNORE);
check('classifyAll returns one result per hit', select.classifyAll([hit('tray'), hit('press'), hit('occluder')], fixtureCtx()).length === 3);
check('select does not mutate the hit list', (function () {
  const hits = [hit('crate-pile', { crateIndex: 0 }), hit('tray')];
  const before = JSON.stringify(hits);
  select.pick(hits, fixtureCtx());
  return JSON.stringify(hits) === before;
})());

// --------------------------------------------------------------------- //
setGroup('classify-targets');
const ctxT = fixtureCtx();
expectKind('tear-pad is a target', select.classify(hit('tear-pad'), ctxT), TARGET);
expectKind('tray is a target', select.classify(hit('tray'), ctxT), TARGET);
expectKind('press is a target', select.classify(hit('press'), ctxT), TARGET);
expectKind('golden is a target', select.classify(hit('golden'), ctxT), TARGET);
expectKind('tech-board is a target', select.classify(hit('tech-board', { nodeId: 't1-crowbar' }), ctxT), TARGET);
eq('tech-board result carries the nodeId', select.classify(hit('tech-board', { nodeId: 't1-crowbar' }), ctxT).nodeId, 't1-crowbar');
eq('target result action names the core call', select.classify(hit('tray'), ctxT).action, 'tray');
eq('press action', select.classify(hit('press'), ctxT).action, 'press');
eq('table with hand action = placeBox', select.classify(hit('table'), ctxT).action, 'placeBox');
eq('closed table box action = pour', select.classify(hit('table-box', { slot: 1 }), (function () {
  const state = buildFixture();
  pile.openCrate(state, 1);
  pile.takeBox(state, 1);
  pile.placeBox(state, 1);
  return { data: state.data, handCount: 0 };
})()).action, 'pour');
eq('exposed crate-pile action = pry', select.classify(hit('crate-pile', { crateIndex: 1 }), ctxT).action, 'pry');
eq('crate-box action = takeBox', select.classify(hit('crate-box', { crateIndex: 0, boxIndex: 0 }), ctxT).action, 'takeBox');
eq('valid pile-chocolate action = drag', select.classify(hit('pile-chocolate', { slot: 0, bit: 0 }), ctxT).action, 'drag');
const wrappedTarget = select.classify(hit('wrapped-chocolate', { padSlot: 2 }), ctxWith({
  data: Object.assign({}, ctxT.data, { tearPad: { wrapped: 3, slots: [0, 2, 4] } }),
}));
expectKind('wrapped-chocolate on the pad is a target', wrappedTarget, TARGET);
eq('wrapped-chocolate action = unwrap', wrappedTarget.action, 'unwrap');

// --------------------------------------------------------------------- //
setGroup('classify-blockers');
const ctxB = fixtureCtx();
expectKind('occluder is a blocker', select.classify(hit('occluder'), ctxB), BLOCKER);
for (const shellType of ['shell', 'table', 'closed-box', 'empty-box']) {
  const result = select.classify(hit('occluder', { occluderType: shellType }), ctxB);
  eq('occluder type "' + shellType + '" is preserved', [verdictOf(result), result.occluderType], [BLOCKER, shellType]);
}
eq('not-exposed crate-pile is a blocker', verdictOf(select.classify(hit('crate-pile', { crateIndex: 6 }), ctxB)), BLOCKER);
eq('hidden crate-pile reason = notExposed', select.classify(hit('crate-pile', { crateIndex: 6 }), ctxB).reason, 'notExposed');
eq('open crate-pile is a blocker', verdictOf(select.classify(hit('crate-pile', { crateIndex: 0 }), Object.assign({}, ctxB, { data: Object.assign({}, ctxB.data, { openCrates: [0] }) }))), BLOCKER);
const emptyCrateData = JSON.parse(JSON.stringify(ctxB.data));
emptyCrateData.pile[0] = 0;
eq('empty crate-pile is a blocker', verdictOf(select.classify(hit('crate-pile', { crateIndex: 0 }), Object.assign({}, ctxB, { data: emptyCrateData }))), BLOCKER);
eq('crate-box with a bad mapping is a blocker', verdictOf(select.classify(hit('crate-box', { instanceId: -1 }), ctxB)), BLOCKER);
eq('crate-box in a closed crate is a blocker', verdictOf(select.classify(hit('crate-box', { crateIndex: 1, boxIndex: 0 }), Object.assign({}, ctxB, { data: Object.assign({}, ctxB.data, { openCrates: [0] }) }))), BLOCKER);
eq('crate-box beyond boxesLeft is a blocker', verdictOf(select.classify(hit('crate-box', { crateIndex: 0, boxIndex: 8 }), ctxB)), BLOCKER);
eq('empty table-box slot is a blocker', verdictOf(select.classify(hit('table-box', { slot: 4 }), ctxB)), BLOCKER);
eq('invalid table-box slot is a blocker', verdictOf(select.classify(hit('table-box', { slot: 9 }), ctxB)), BLOCKER);
eq('table with no hand is a blocker', verdictOf(select.classify(hit('table'), Object.assign({}, ctxB, { handCount: 0 }))), BLOCKER);
eq('table blocker reason = handEmpty', select.classify(hit('table'), Object.assign({}, ctxB, { handCount: 0 })).reason, 'handEmpty');

// --------------------------------------------------------------------- //
setGroup('classify-ignores');
const ctxI = fixtureCtx();
eq('pouring pile-chocolate is ignored', verdictOf(select.classify(hit('pile-chocolate', { slot: 0, bit: 4 }), Object.assign({}, ctxI, { pouring: [0] }))), IGNORE);
eq('pouring reason = pouring', select.classify(hit('pile-chocolate', { slot: 0, bit: 4 }), Object.assign({}, ctxI, { pouring: [0] })).reason, 'pouring');
eq('only the pouring slot is ignored (other heap still target)', verdictOf(select.classify(hit('pile-chocolate', { slot: 1, bit: 4 }), Object.assign({}, ctxI, { pouring: [0] }))), IGNORE);
eq('stale heap bit is ignored', verdictOf(select.classify(hit('pile-chocolate', { slot: 0, bit: 3 }), ctxI)), IGNORE);
eq('stale heap bit reason = emptyBit', select.classify(hit('pile-chocolate', { slot: 0, bit: 3 }), ctxI).reason, 'emptyBit');
eq('heap slot without a heap is ignored', verdictOf(select.classify(hit('pile-chocolate', { slot: 4, bit: 0 }), ctxI)), IGNORE);
eq('bad pile mapping is ignored', verdictOf(select.classify(hit('pile-chocolate', { instanceId: -1 }), ctxI)), IGNORE);
eq('wrapped-chocolate with a stale pad slot is ignored', verdictOf(select.classify(hit('wrapped-chocolate', { padSlot: 2 }), ctxI)), IGNORE);
eq('wrapped-chocolate with a bad mapping is ignored', verdictOf(select.classify(hit('wrapped-chocolate', { instanceId: -1 }), ctxI)), IGNORE);

// --------------------------------------------------------------------- //
setGroup('pick-order');
const pkCtx = fixtureCtx();
const pkShell = select.pick([
  hit('occluder', { occluderType: 'shell', distance: 1.2 }),
  hit('crate-box', { crateIndex: 0, boxIndex: 0, distance: 1.6 }),
], pkCtx);
eq('pick stops at the first blocker', [pkShell.verdict, pkShell.blocked, pkShell.index, pkShell.occluderType], ['blocked', true, 0, 'shell']);
check('pick blocked result carries blockedBy', !!pkShell.blockedBy && pkShell.blockedBy.verdict === BLOCKER);
eq('pick blocked result has no target', pkShell.target, null);
const pkFirstTarget = select.pick([
  hit('tray', { distance: 1.0 }),
  hit('press', { distance: 1.5 }),
], pkCtx);
eq('pick adopts the first target', [pkFirstTarget.verdict, pkFirstTarget.index], ['target', 0]);
check('pick target result keeps the original hit', pkFirstTarget.hit.distance === 1.0);
check('pick target result carries a classify result', !!pkFirstTarget.target && pkFirstTarget.target.verdict === TARGET);
const pkIgnore = select.pick([
  hit('mystery', { distance: 0.5 }),
  hit('pile-chocolate', { slot: 0, bit: 3, distance: 0.8 }),
  hit('tray', { distance: 1.2 }),
], pkCtx);
eq('pick skips ignores and adopts the next target', [pkIgnore.verdict, pkIgnore.index], ['target', 2]);
const pkBlockerAfterIgnore = select.pick([
  hit('mystery', { distance: 0.5 }),
  hit('occluder', { occluderType: 'table', distance: 0.9 }),
  hit('tray', { distance: 1.4 }),
], pkCtx);
eq('pick stops at a blocker even after ignores', [pkBlockerAfterIgnore.verdict, pkBlockerAfterIgnore.index], ['blocked', 1]);
eq('pick empty list -> none', select.pick([], pkCtx).verdict, 'none');
eq('pick non-array -> none', select.pick(null, pkCtx).verdict, 'none');
eq('pick all-blocked-at-end -> none when only ignores', select.pick([hit('mystery'), hit('mystery')], pkCtx).verdict, 'none');
check('pick returns a stable shape', (function () {
  const r = select.pick([hit('tray')], pkCtx);
  return 'verdict' in r && 'index' in r && 'hit' in r && 'blocked' in r && 'blockedBy' in r && 'occluderType' in r;
})());

// --------------------------------------------------------------------- //
setGroup('contract-occlusion-cases');
const occCtx = fixtureCtx();
// 1) open shell in front of an exposed crate -> blocked by the shell
const shellInFront = select.pick([
  hit('occluder', { occluderType: 'shell', distance: 1.1 }),
  hit('crate-pile', { crateIndex: 0, distance: 1.7 }),
], occCtx);
eq('box in front of the shell: shell occludes the crate', [shellInFront.verdict, shellInFront.index, shellInFront.occluderType], ['blocked', 0, 'shell']);
// 2) box behind the shell back wall -> blocked
const boxBehindWall = select.pick([
  hit('occluder', { occluderType: 'shell', distance: 1.3 }),
  hit('crate-box', { crateIndex: 0, boxIndex: 0, distance: 2.1 }),
], occCtx);
eq('box behind the shell back wall is blocked', boxBehindWall.verdict, 'blocked');
// 3) the exposed crate above/behind the opening is reached first and wins
const aboveOpening = select.pick([
  hit('crate-pile', { crateIndex: 1, distance: 1.2 }),
  hit('crate-box', { crateIndex: 0, boxIndex: 0, distance: 2.0 }),
], occCtx);
eq('visible exposed crate above the opening wins', [aboveOpening.verdict, aboveOpening.index], ['target', 0]);
eq('visible exposed crate target type', (aboveOpening.target || {}).type, 'crate-pile');
// 4) left/right shell gap: a shell edge hit blocks what is behind it
const gapEdge = select.pick([
  hit('occluder', { occluderType: 'shell', distance: 1.0 }),
  hit('tray', { distance: 1.5 }),
], occCtx);
eq('left/right shell gap edge blocks the tray', gapEdge.verdict, 'blocked');
// 5) multiple open crates: nearest valid crate-box wins
const multiOpenCtx = fixtureCtx();
const multiOpenData = multiOpenCtx.data;
multiOpenData.openCrates = [0, 1];
multiOpenData.pile[1] = 8;
const multiOpen = select.pick([
  hit('crate-box', { crateIndex: 0, boxIndex: 0, distance: 1.2 }),
  hit('crate-box', { crateIndex: 1, boxIndex: 2, distance: 1.7 }),
], multiOpenCtx);
eq('multiple open crates: first visible box wins', [multiOpen.verdict, multiOpen.index], ['target', 0]);
check('multiple open crates: target crate is the first', !!multiOpen.target && multiOpen.target.crateIndex === 0 && multiOpen.target.boxIndex === 0);
// 6) table occlusion: no box in hand -> table blocks; box in hand -> table is the place target
const tableBlock = select.pick([hit('table', { distance: 1.2 }), hit('tray', { distance: 1.6 })], Object.assign({}, occCtx, { handCount: 0 }));
eq('table without a hand blocks the ray', [tableBlock.verdict, tableBlock.index], ['blocked', 0]);
const tableTarget = select.pick([hit('table', { distance: 1.2 }), hit('tray', { distance: 1.6 })], Object.assign({}, occCtx, { handCount: 1 }));
eq('table with a box in hand is the place target', [tableTarget.verdict, tableTarget.index], ['target', 0]);
// 7) empty-box / closed-box / closed crate occluders block
for (const shellType of ['empty-box', 'closed-box']) {
  const blocked = select.pick([hit('occluder', { occluderType: shellType, distance: 1 }), hit('tray', { distance: 2 })], occCtx);
  eq(shellType + ' occluder blocks the ray', blocked.verdict, 'blocked');
}
// 8) a stale heap instance in front must not steal the prompt from the pad behind it
const staleHeap = select.pick([
  hit('pile-chocolate', { slot: 0, bit: 3, distance: 1.0 }),
  hit('tear-pad', { distance: 1.4 }),
], occCtx);
eq('stale heap hit is ignored, pad behind stays target', [staleHeap.verdict, staleHeap.index, (staleHeap.target || {}).type], ['target', 1, 'tear-pad']);
// 9) pouring heap hit is ignored; the tray behind it stays usable
const pouringHeap = select.pick([
  hit('pile-chocolate', { slot: 0, bit: 4, distance: 1.0 }),
  hit('tray', { distance: 1.5 }),
], Object.assign({}, occCtx, { pouring: [0] }));
eq('pouring heap is ignored, tray behind stays target', [pouringHeap.verdict, pouringHeap.index, (pouringHeap.target || {}).type], ['target', 1, 'tray']);

// --------------------------------------------------------------------- //
setGroup('instance-mapping');
const mapCtx = fixtureCtx();
const mapCtxWith = Object.assign({}, mapCtx, MAPS);
const crateHit = select.classify(hit('crate-pile', { instanceId: 1 }), mapCtxWith);
eq('crate-pile instanceId -> crateIndex', [verdictOf(crateHit), crateHit.crateIndex], [TARGET, 1]);
const crateHitField = select.classify(hit('crate-pile', { instanceId: 7, crateIndex: 2 }), mapCtxWith);
eq('pre-resolved crateIndex wins over the mapping', crateHitField.crateIndex, 2);
const boxHit = select.classify(hit('crate-box', { instanceId: 6 }), mapCtxWith);
eq('crate-box instanceId -> {crateIndex, boxIndex}', [verdictOf(boxHit), boxHit.crateIndex, boxHit.boxIndex], [TARGET, 0, 6]);
const pileHit = select.classify(hit('pile-chocolate', { instanceId: 4 }), mapCtxWith);
eq('pile-chocolate instanceId -> {slot,bit}', [verdictOf(pileHit), pileHit.slot, pileHit.bit], [TARGET, 0, 4]);
const padHit = select.classify(hit('wrapped-chocolate', { instanceId: 2 }), Object.assign({}, mapCtxWith, {
  data: Object.assign({}, mapCtx.data, { tearPad: { wrapped: 3, slots: [0, 2, 4] } }),
}));
eq('wrapped-chocolate instanceId -> padSlot', [verdictOf(padHit), padHit.padSlot], [TARGET, 2]);
const badMap = select.classify(hit('crate-pile', { instanceId: -1 }), mapCtxWith);
eq('invalid instance mapping -> blocker', verdictOf(badMap), BLOCKER);
const badBoxMap = select.classify(hit('crate-box', { instanceId: -1 }), Object.assign({}, mapCtxWith, { boxFromOpenInstance: function () { return null; } }));
eq('invalid crate-box mapping -> blocker', verdictOf(badBoxMap), BLOCKER);
// userData fallbacks (interaction may leave resolved fields inside userData)
eq('crateIndex resolves from userData', select.classify({ type: 'crate-pile', userData: { crateIndex: 0 } }, mapCtx).crateIndex, 0);
eq('table-box slot resolves from userData', verdictOf(select.classify({ type: 'table-box', userData: { slot: 1 } }, (function () {
  const state = buildFixture();
  pile.openCrate(state, 1);
  pile.takeBox(state, 1);
  pile.placeBox(state, 1);
  return { data: state.data, handCount: 0 };
})())), TARGET);
eq('pile-chocolate slot/bit resolve from userData', verdictOf(select.classify({ type: 'pile-chocolate', userData: { slot: 0, bit: 0 } }, mapCtx)), TARGET);
eq('occluder type resolves from userData', select.classify({ type: 'occluder', userData: { occluder: 'shell' } }, mapCtx).occluderType, 'shell');

// --------------------------------------------------------------------- //
setGroup('context-callbacks');
const cbHits = {};
const cbCtx = fixtureCtx({
  handCount: 0,
  isExposed: function (index) { return index === 3; },
  isCrateOpen: function (index) { return index === 1; },
  pileHasBit: function (slot, bit) { return slot === 0 && bit === 9; },
  padHasSlot: function (padSlot) { return padSlot === 1; },
  isSlotPouring: function (slot) { return slot === 2; },
});
cbHits.exposed = select.classify(hit('crate-pile', { crateIndex: 3 }), cbCtx);
cbHits.hidden = select.classify(hit('crate-pile', { crateIndex: 4 }), cbCtx);
cbHits.openCrate = select.classify(hit('crate-pile', { crateIndex: 1 }), cbCtx);
cbHits.bit = select.classify(hit('pile-chocolate', { slot: 0, bit: 9 }), cbCtx);
cbHits.pouringSlot = select.classify(hit('pile-chocolate', { slot: 2, bit: 9 }), cbCtx);
cbHits.pad = select.classify(hit('wrapped-chocolate', { padSlot: 1 }), cbCtx);
eq('ctx.isExposed drives crate-pile exposure', [verdictOf(cbHits.exposed), verdictOf(cbHits.hidden)], [TARGET, BLOCKER]);
eq('ctx.isCrateOpen drives crate-pile open blocker', verdictOf(cbHits.openCrate), BLOCKER);
eq('ctx.pileHasBit drives heap validity', verdictOf(cbHits.bit), TARGET);
eq('ctx.isSlotPouring drives pouring ignore', verdictOf(cbHits.pouringSlot), IGNORE);
eq('ctx.padHasSlot drives wrapped-chocolate validity', verdictOf(cbHits.pad), TARGET);
eq('ctx.handCount drives the table target', verdictOf(select.classify(hit('table'), cbCtx)), BLOCKER);
eq('ctx.hand array drives the table target', verdictOf(select.classify(hit('table'), Object.assign({}, cbCtx, { handCount: undefined, hand: [{}] }))), TARGET);
eq('ctx.pouring object form is accepted', verdictOf(select.classify(hit('pile-chocolate', { slot: 0, bit: 9 }), Object.assign({}, cbCtx, { isSlotPouring: undefined, pouring: { 0: true } }))), IGNORE);
// data fallbacks: no callbacks, only the v4 state data (uses GW.core.pile)
const fbState = buildFixture();
const fbCtx = { data: fbState.data, handCount: 1 };
eq('data fallback: exposed crate-pile is a target', verdictOf(select.classify(hit('crate-pile', { crateIndex: 1 }), fbCtx)), TARGET);
eq('data fallback: hidden crate-pile is a blocker', verdictOf(select.classify(hit('crate-pile', { crateIndex: 6 }), fbCtx)), BLOCKER);
eq('data fallback: valid heap bit is a target', verdictOf(select.classify(hit('pile-chocolate', { slot: 0, bit: 0 }), fbCtx)), TARGET);
eq('data fallback: cleared heap bit is ignored', verdictOf(select.classify(hit('pile-chocolate', { slot: 0, bit: 3 }), fbCtx)), IGNORE);
eq('data fallback: closed table box is a target', verdictOf(select.classify(hit('table-box', { slot: 1 }), (function () {
  const state = buildFixture();
  pile.openCrate(state, 1);
  pile.takeBox(state, 1);
  pile.placeBox(state, 1);
  return { data: state.data, handCount: 0 };
})())), TARGET);
const fbPick = select.pick([
  hit('crate-pile', { crateIndex: 6, distance: 1 }),
  hit('press', { distance: 1.4 }),
], fbCtx);
eq('data fallback: hidden crate blocks the press behind it', fbPick.verdict, 'blocked');

// --------------------------------------------------------------------- //
}  // end runChecks()
try {
  runChecks();
} catch (error) {
  fail += 1;
  groupFail += 1;
  const message = error && error.stack ? String(error.stack).split('\n')[0] : String(error);
  console.log('FAIL harness :: uncaught ' + message);
}
closeGroup();
console.log('RESULT pass=' + pass + ' fail=' + fail);
process.exit(fail === 0 ? 0 : 1);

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


def print_checks(checks: list[tuple[str, bool, str]], verbose: bool) -> tuple[int, int]:
    passed = sum(1 for _, cond, _ in checks if cond)
    failed = len(checks) - passed
    print(f"[select_test] source contract: {passed} pass / {failed} fail")
    for name, cond, detail in checks:
        if cond and verbose:
            print(f"  PASS {name}")
        elif not cond:
            suffix = f" :: {detail}" if detail else ""
            print(f"  FAIL {name}{suffix}")
    return passed, failed


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Run the v0.7.2 selection policy tests (Python + Node).")
    parser.add_argument("--node", default=None, help="path to the Node executable (default: found on PATH)")
    parser.add_argument("--verbose", action="store_true", help="print every passing check")
    args = parser.parse_args(argv)

    if not TUNING_PATH.exists():
        print(f"[select_test] ERROR: missing {TUNING_PATH}", file=sys.stderr)
        return 1
    if not STATE_PATH.exists():
        print(f"[select_test] ERROR: missing {STATE_PATH}", file=sys.stderr)
        return 1

    checks = build_scan_checks()
    py_pass, py_fail = print_checks(checks, args.verbose)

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
        print("[select_test] PASS - v0.7.2 selection/occlusion policy matches docs/12 section 5")
        return 0
    print("[select_test] FAIL - see failing checks above", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
