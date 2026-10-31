#!/usr/bin/env python3
"""The Golden Wrapper - independent v0.7.1 browser acceptance harness (v0.7.1: save v3 / multi-open / tear pad / held box).

Runs the single-file build in headless Chrome / Edge through the same minimal
standard-library Chrome DevTools Protocol client used by the historical M1-M3
harness (``tools/e2e_test.py``).  That file is imported and NEVER modified: this
module reuses its WebSocket / CDP / Browser / PageSession classes and its
report / console / static-check helpers, then adds the v0.7 (M5) interface
contract checks from ``docs/09-v0.7-interface-contract.md``.

Suites (one ScenarioReport each, per browser):

  gating    no ?qa=1 page: test helpers absent, title still renders, markup
            identical to the ?qa=1 page
  boot      file:// load, WebGL, ?qa=1 gate, title facts F1-F5, ending credits,
            controls copy, buttons, 1280x720 no scroll, dot crosshair, fps title
  input     trusted CDP pointer lock: target #game-canvas, single request,
            rawMode, first-spike filter, sensitivity, +/-80 pitch clamp,
            360-degree turn, pause/resume, cursor hide/restore, no repeated
            lock requests on ordinary clicks, ?diag=1 overlay, zero console
            errors/warnings and zero network requests
  fallback  forced requestPointerLock rejection -> keyboard fallback with one
            hint, Q/E/R/F available, no pause overlay, no request storm
  scene     14x10x5 room, exactly one layered main window, no door glass and no
            transom, 50-crate pile with one InstancedMesh, visible instance
            caps (<=8 boxes, <=6 chocolates, <=24 tray chocolates), empty crate
            fade + removal and collider/raycast deregistration, mesh/draw/tris
            budget, dot crosshair
  flow      pry an exposed crate -> take a chocolate box -> place it only on the
            table (5 slots, non-table rejected) -> open the box -> take 1/2/6
            chocolates -> tray -> drag tray to press -> +N FOIL -> C1; all
            capacity errors (HAND FULL / TABLE FULL / TRAY FULL), stack cap 3,
            empty table box fade
  economy   1 chocolate = 1 FOIL, unchanged T1/T2/T3 costs and autoRates, C2 at
            the 156-FOIL minimum, automation retained and not deducting pile
            stock, inspection 6 / 10.5 pieces per second, golden spawn +
            inspection pause + no auto claim + claim exactly once + ending
            F1-F5/credits/PLAY AGAIN
  save      save v2 round-trip, v1 -> v2 migration, CONTINUE restores pile /
            hand / table / tray / open crate / open table box / pending golden,
            DEMO read-only isolation
  layout    1280x720 and 1920x1080 at DPR 1 / 1.5 / 2: no scroll, canvas fill,
            title/game fit; offline file:// load; zero resource entries; in-game
            fps; screenshots per combination
  soak      long/repeated run: repeated state/reload cycles, heap/mesh/fps
            stability, no console errors/warnings

M4's five scripted timing runs are intentionally NOT part of v0.7 acceptance.

Tests are driven exclusively through the page's real API surface plus trusted
CDP input.  ``?qa=1`` helpers (injected at runtime by this harness, never part
of a normal page) are only used to read state, to deterministically aim through
the game's own ``GW.input.consumeLook`` path, and to seed documented QA state
(FOIL top-ups, node grants) where the report says so.

Outputs (gitignored, all under .tmp/qa by default):
  v07-report-<browser>.json   full machine readable report
  v07-title-<browser>.png     title screen
  v07-play-<browser>.png      first-person view
  v07-crosshair-<browser>.png dot crosshair zoom evidence
  v07-*-<browser>.png         per-suite evidence screenshots
  v07-summary.json            combined per-browser summary

Usage:
  python tools/e2e_v07.py --browsers chrome,edge --build .tmp/build/lead-v07.html
  python tools/e2e_v07.py --browsers chrome --only boot,gating --transitional
  python tools/e2e_v07.py --browsers chrome,edge --build game/the-golden-wrapper.html
  python tools/e2e_v07.py --browsers chrome --only flow --verbose --out .tmp/qa/dev
  python tools/e2e_v07.py --browsers chrome --soak-seconds 60

``--transitional`` marks a pre-integration build: suites whose v0.7 API is not
present yet are reported as SKIP with a reason instead of failing, so the
scaffolding can be exercised against the current transitional build without
claiming v0.7 results.  The default (strict) mode fails if a required v0.7 API
is missing.

``--static-only`` runs only the browser-free static build gate (single file /
one inline script / no external resources / size / F1-F5 / credits / ?qa=1
gate / v0.7 copy+tuning markers) and never launches a browser.

SAFETY: every non-static suite launches Chrome/Edge with a fresh temporary
browser profile (inherited from the historical harness).  Only run the browser
suites when explicitly authorized for the current machine/user account - fresh
browser profiles can trigger Windows sign-in prompts.  Browser results are
provisional until a Lead-designated acceptance build is run.

Exit code is 0 only when every executed check passes (skips are allowed and are
printed with their reason), 1 when a check fails or the harness itself errors.
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import math
import platform
import re
import sys
import time
import traceback
from pathlib import Path

TOOLS_DIR = Path(__file__).resolve().parent
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

import e2e_test as base  # noqa: E402  (historical M1-M3 harness, imported read-only)
from e2e_test import (  # noqa: E402
    BROWSER_CANDIDATES,
    EXPECTED_CREDITS,
    EXPECTED_FACTS,
    KEYS,
    MIN_FPS,
    VIEWPORT_HEIGHT,
    VIEWPORT_WIDTH,
    Browser,
    CDP,
    PageSession,
    ScenarioReport,
    WebSocket,
    _add_fps_check,
    _buy_board_node,
    _click_center,
    _click_current,
    _measure_fps,
    _png_size,
    _relative,
    _reload_page,
    _save_shot,
    _start_game,
    _summarize,
    _truncate,
    _walk_to_board,
    add_console_checks,
    classify_events,
    find_browser,
    run_static_checks,
)

ROOT = base.ROOT
DEFAULT_BUILD = ROOT / "game" / "the-golden-wrapper.html"
DEFAULT_OUT = ROOT / ".tmp" / "qa"
SIZE_BUDGET = 1_100_000

# ---------------------------------------------------------------------------
# Frozen v0.7 numbers (docs/09-v0.7-interface-contract.md, section 1)
# ---------------------------------------------------------------------------
EXPECTED_ROOM = (14.0, 10.0, 5.0)
EXPECTED_TABLE = {"length": 6.4, "width": 1.2, "topY": 0.95, "legHeight": 0.9}
EXPECTED_BOX_SLOTS = (
    (-1.5, 0.45), (-0.6, 0.45), (0.3, 0.45), (1.2, 0.45), (2.1, 0.45),
)
EXPECTED_TRAY_XY = (2.8, 0.45)
EXPECTED_PRESS_XY = (3.8, 0.45)
EXPECTED_PLAYER = {"eyeY": 1.6, "speed": 3.0, "radius": 0.3, "boundsInset": 0.35}
# Lead-accepted v0.7 look contract (docs/09 §1.1 updated 2026-10-31):
# lockGraceMs moved 150 -> 400 and the settle/startup/noise guard keys are
# Lead-directed additions from the mouse-hardening work.
EXPECTED_LOOK = {
    "fov": 70,
    "sensitivity": 0.0022,
    "rawSensitivity": 0.0055,
    "pitchLimitDeg": 80,
    "lockGraceMs": 400,
    "lockSettleQuietMs": 140,
    "lockSettleCapMs": 500,
    "startupLookBudgetMs": 900,
    "startupLookBudgetRad": 0.6,
    "noiseIdleMs": 100,
    "noisePx": 4,
    "spikePx": 400,
    "fallbackYawRate": 1.8,
    "fallbackPitchRate": 1.2,
}
EXPECTED_INTERACT = {"range": 2.4, "raycastEveryNFrames": 2, "dragInset": 0.06}
EXPECTED_CRATE = (0.84, 0.56, 0.62)
EXPECTED_CHOCOLATE_BOX = (0.38, 0.24, 0.28)
EXPECTED_CHOCOLATE = (0.11, 0.018, 0.09)
EXPECTED_PILE = {
    "crates": 50,
    "boxesPerCrate": 8,
    "chocolatesPerBox": 60,
    "grid": (3, 2, 10),
    "totalChocolates": 24000,
    "exposedInitial": 18,
}
EXPECTED_HAND = {"baseCapacity": 1, "stackCapacity": 3}
EXPECTED_TRAY_CAPACITY = 24
# v0.7.1 (docs/10): save v3, independent tear pad, multi-open crates and the
# instanced open-crate rendering caps.
EXPECTED_SAVE_VERSION = 3
EXPECTED_LEGACY_SAVE_VERSIONS = (1, 2)
EXPECTED_PAD_CAPACITY = 12
OPEN_SHELL_INSTANCE_CAP = 50
OPEN_BOX_INSTANCE_CAP = 400
EXPECTED_V071_DATA_FIELDS = ("openCrates", "tearPad", "tray", "table", "pile")
EXPECTED_V071_CORE_API = (
    "isCrateOpen", "openCrates", "unwrapFromPad", "takeAndUnwrap", "padCount",
)
EXPECTED_V071_RIG_API = (
    "setHandCount", "getHeldState", "getTearPadObject", "getTearPadPosition",
    "setPadCount", "crateIndexFromOpenInstance", "boxFromOpenInstance",
    "tossPanelsForOpen", "updatePanels",
)
EXPECTED_V071_TARGETS = ("tear-pad", "wrapped-chocolate")

EXPECTED_NODE_COSTS = {
    "t1-crowbar": 12,
    "t1-tongs": 26,
    "t1-peeler": 45,
    "t1-gloves": 60,
    "t1-stack": 18,
    "t2-conveyor": 14,
    "t2-winder": 24,
    "t2-chute": 35,
    "t2-pulley": 51,
    "t2-secondline": 77,
    "t3-magnet": 60,
    "t3-ratchet": 100,
    "t3-xray": 150,
    "t3-goldentongs": 240,
}
EXPECTED_AUTO_RATES = {"t2-conveyor": 2, "t2-winder": 3, "t2-chute": 5}
EXPECTED_AUTO_MULTIPLIERS = {"t2-pulley": 2.0, "t2-secondline": 1.5}
# Cheapest dependency path that completes challenge 2 (exactly 156 FOIL):
#   t1-crowbar 12 + t1-tongs 26 + t1-peeler 45 + t2-conveyor 14
#   + t2-winder 24 + t2-chute 35 = 156
C2_MIN_NODES = ("t1-crowbar", "t1-tongs", "t1-peeler", "t2-conveyor", "t2-winder", "t2-chute")
C2_MIN_COST = 156
C1_CHOCOLATES = 15
CHECK_PIECES_PER_SEC = 6.0
MAGNET_CHECK_PIECES_PER_SEC = 10.5
GOLDEN_GUARD = 660
GOLDEN_TONGS_GUARD = 510

EXPECTED_TITLE_CONTROLS = "WASD to walk · Mouse to look · Left click to work · Right click to carry boxes"
EXPECTED_COPY_MARKERS = (
    "t1-stack",
    "Box Stack",
    "Carry up to 3 chocolate boxes.",
    "IN HAND {n}/{max}",
    "TRAY {n}/{max}",
    "PRY THE PANEL",
    "PRY AND TAKE A BOX",
    "TAKE CHOCOLATE BOX",
    "HAND FULL",
    "PLACE BOX ON THE TABLE",
    "TABLE ONLY",
    "TABLE FULL",
    "OPEN CHOCOLATE BOX",
    "TAKE BOX",
    "TAKE CHOCOLATE",
    "TAKE 2 CHOCOLATES",
    "TAKE THE LAYER",
    "TRAY FULL · RECYCLE",
    "DRAG THE TRAY TO THE PRESS",
    "NOT REACHABLE",
    "EMPTY",
    "WASD to walk · Mouse to look · Left click to work · Right click to carry boxes",
    # v0.7.1 (docs/10 §2.3)
    "TAKE WRAPPED CHOCOLATE",
    "UNWRAP CHOCOLATE",
    "UNWRAP THE LAYER",
    "TAKE AND UNWRAP",
    "TEAR PAD FULL",
    "UNWRAP FIRST",
    "PAD {n}/{max}",
)
EXPECTED_TUNING_MARKERS = (
    '"pile"',
    '"crates": 50',
    '"boxesPerCrate": 8',
    '"chocolatesPerBox": 60',
    '"chocolateBox"',
    '"openCrates"',
    '"tearPad"',
    '"openTableBox"',
    '"handCapacity"',
    '"trayCapacity"',
    "rawSensitivity",
    "lockGraceMs",
    "spikePx",
)

TITLE_CREDITS_EXPECTED = (
    "three.js r158",
    "MIT",
    "primitives",
    "No characters",
    "system fonts",
    "AI tools",
    "Chace",
)

# ---------------------------------------------------------------------------
# v0.7 injected QA helpers.
#
# The historical HELPERS_JS from tools/e2e_test.py is installed first (it owns
# __gwqa.player/camera/ui/fps/renderer/aimAtPoint/boardMap/...); this block then
# augments window.__gwqa with the v0.7 probes.  Every probe is read-only except
# the explicitly documented QA seeding methods (patchData / saveWriteRaw /
# saveClear), and only exists on ?qa=1 pages.
# ---------------------------------------------------------------------------
V07_HELPERS_JS = r"""
(() => {
  if (location.search.indexOf('qa=1') < 0) return false;
  const GW = window.GW || {};
  const qa = window.__gwqa = window.__gwqa || {};
  const q = (id) => document.getElementById(id);
  const textOf = (id) => { const n = q(id); return n ? (n.textContent || '').trim() : null; };
  const boxOf = (id) => {
    const n = q(id);
    if (!n) return null;
    const r = n.getBoundingClientRect();
    return [r.left, r.top, r.right, r.bottom];
  };
  const styleOf = (id, pseudo) => {
    const n = q(id);
    if (!n) return null;
    const cs = getComputedStyle(n, pseudo || null);
    return {
      display: cs.display, visibility: cs.visibility, opacity: cs.opacity,
      width: cs.width, height: cs.height, backgroundColor: cs.backgroundColor,
      content: cs.content, cursor: cs.cursor,
    };
  };
  const S = () => (GW.app && GW.app.state) || null;
  const D = () => { const s = S(); return s && s.data ? s.data : null; };
  const clone = (value) => {
    try { return value === undefined ? null : JSON.parse(JSON.stringify(value)); }
    catch (e) { return null; }
  };
  const layout = () => ((GW.TUNING && GW.TUNING.layout) || {});
  const worldPos = (obj) => {
    if (!obj) return null;
    try { const v = new THREE.Vector3(); obj.getWorldPosition(v); return [v.x, v.y, v.z]; }
    catch (e) { return null; }
  };
  const fnsOf = (obj, names) => (!obj ? [] : names.filter((name) => typeof obj[name] === 'function'));
  const numOr = (value, fallback) => (typeof value === 'number' && isFinite(value)) ? value : fallback;
  const px = (value) => { const match = String(value || '').match(/^(-?[\d.]+)px$/); return match ? parseFloat(match[1]) : null; };

  const RIG_NAMES = ['init', 'reset', 'update', 'getInteractables', 'crateIndexFromInstance',
    'isCrateExposed', 'getCrateCell', 'openCrate', 'closeCrate', 'takeBoxVisual',
    'fadeEmptyCrate', 'syncTable', 'openTableBox', 'takeChocolateVisual',
    'fadeEmptyTableBox', 'pickupBoxVisual', 'setTrayCount', 'pressTray',
    'getPressStrikeMs', 'eatFromTrayVisual', 'spawnGolden', 'getGoldenState',
    'getGolden', 'clearGolden', 'getGoldenPosition', 'goldenBurst', 'getRigState',
    'setActionSpeed', 'getActionDuration', 'isBusy', 'getPressZone', 'getTrayPosition',
    // v0.7.1 multi-open + tear pad + held box
    'setHandCount', 'getHeldState', 'getTearPadObject', 'getTearPadPosition',
    'setPadCount', 'crateIndexFromOpenInstance', 'boxFromOpenInstance',
    'tossPanelsForOpen', 'updatePanels', 'openCrates'];
  const PILE_NAMES = ['cells', 'cellCenter', 'isExposed', 'exposedIndices',
    'totalChocolates', 'handCapacity', 'openCrate', 'takeBox', 'freeSlot',
    'placeBox', 'pickupBox', 'openBox', 'takeChocolates', 'trayCount',
    'recycleTray', 'eatFromTray', 'spawnGolden', 'claimGolden',
    // v0.7.1
    'isCrateOpen', 'openCrates', 'unwrapFromPad', 'takeAndUnwrap', 'padCount'];
  const CORE_NAMES = ['createState', 'derived', 'tick', 'nodeStatus', 'actionDuration',
    'evaluateChallenges', 'hunt', 'save', 'spawnGolden', 'claimGolden'];

  Object.assign(qa, {
    v07: true,

    // ---------- profile / API surface -----------------------------------
    buildProfile() {
      const T = GW.TUNING || {};
      const core = GW.core || {};
      const pile = core.pile || null;
      const rig = (GW.world && GW.world.rig) || null;
      const input = GW.input || {};
      let lockState = null;
      try { lockState = typeof input.getLockState === 'function' ? input.getLockState() : null; }
      catch (e) { lockState = { error: String(e) }; }
      const v07Pile = !!(pile && typeof pile.cells === 'function');
      return {
        saveVersion: T.save ? T.save.version : null,
        hasPileApi: v07Pile,
        pileFns: fnsOf(pile, PILE_NAMES),
        coreFns: fnsOf(core, CORE_NAMES),
        hasDerived: typeof core.derived === 'function',
        hasRig: !!(rig && typeof rig.getRigState === 'function'),
        rigFns: fnsOf(rig, RIG_NAMES),
        hasManualState: !!(GW.interaction && typeof GW.interaction.getManualState === 'function'),
        hasSceneQA: !!(GW.world && typeof GW.world.getSceneQA === 'function'),
        hasInspectionState: !!(GW.world && GW.world.objects &&
          typeof GW.world.objects.getInspectionState === 'function'),
        hasInspectionVisual: !!(GW.world && typeof GW.world.getInspectionVisual === 'function'),
        lockState: clone(lockState),
        hasDiag: typeof input.getDiag === 'function',
        hasV3: !!(v07Pile && T.save && Number(T.save.version) === 3
          && typeof pile.openCrates === 'function'),
        hasV071: !!(v07Pile && T.save && Number(T.save.version) === 3
          && typeof pile.openCrates === 'function'
          && typeof pile.unwrapFromPad === 'function'
          && rig && typeof rig.setHandCount === 'function'),
        v07: !!(v07Pile && T.save && Number(T.save.version) >= 2 && rig &&
          typeof rig.getRigState === 'function'),
      };
    },

    tuning() { return clone(GW.TUNING || null); },
    copyObj() { return clone(GW.COPY || null); },
    stateData() { return D() ? clone(D()) : null; },
    stateMode() { return S() ? S().mode : null; },
    stateEnded() { return !!(S() && S().ended); },
    patchData(patch) {
      const data = D();
      if (!data || !patch) return false;
      Object.assign(data, patch);
      if (GW.core && typeof GW.core.normalizeData === 'function') {
        try { GW.core.normalizeData(data); } catch (e) {}
      }
      if (GW.world && GW.world.board && typeof GW.world.board.update === 'function') {
        try { GW.world.board.update(S()); } catch (e) {}
      }
      return true;
    },
    forceSave() {
      try {
        if (GW.app && GW.app.qa && typeof GW.app.qa.saveNow === 'function') { GW.app.qa.saveNow(); return true; }
        if (GW.app && typeof GW.app.saveNow === 'function') { GW.app.saveNow(); return true; }
      } catch (e) {}
      return false;
    },

    // ---------- core balance / derived ----------------------------------
    derived() {
      try {
        if (!GW.core || typeof GW.core.derived !== 'function' || !S()) return null;
        const info = GW.core.derived(S());
        const out = {};
        for (const key of Object.keys(info || {})) {
          const value = info[key];
          const kind = typeof value;
          if (value === null || kind === 'number' || kind === 'string' || kind === 'boolean') out[key] = value;
        }
        return out;
      } catch (e) { return { error: String(e && e.message ? e.message : e) }; }
    },
    balance() {
      const data = D();
      const core = GW.core || {};
      const out = {
        pileLength: null, pileSum: null, handLength: null, tableLength: null,
        tray: null, pad: null, openCrates: null, openCrate: null,
        openTableBox: null, totalChocolates: null,
        remainingBoxes: null, remainingChocolates: null, handCapacity: null,
        trayCapacity: null, padCapacity: null, autoRate: null, checkRate: null,
        isInspecting: null, sugarActive: null, chocolatesRecycled: null,
        cratesOpened: null, foil: null, takeSize: null, tongsMerge: null,
        peelerMerge: null, heldVisual: null,
      };
      if (!data) return out;
      out.pileLength = Array.isArray(data.pile) ? data.pile.length : null;
      if (Array.isArray(data.pile)) out.pileSum = data.pile.reduce((a, b) => a + (Number(b) || 0), 0);
      out.handLength = Array.isArray(data.hand) ? data.hand.length : null;
      out.tableLength = Array.isArray(data.table) ? data.table.length : null;
      out.tray = data.tray && data.tray.chocolates != null ? data.tray.chocolates : null;
      out.openCrate = data.openCrate;
      out.openCrates = Array.isArray(data.openCrates) ? data.openCrates.slice() : null;
      out.pad = data.tearPad && typeof data.tearPad.wrapped === 'number'
        ? data.tearPad.wrapped : null;
      out.openTableBox = data.openTableBox;
      out.foil = data.foil;
      out.chocolatesRecycled = data.chocolatesRecycled;
      out.cratesOpened = data.cratesOpened;
      try {
        if (core.pile && typeof core.pile.totalChocolates === 'function') {
          out.totalChocolates = core.pile.totalChocolates(data);
        }
        if (core.pile && typeof core.pile.handCapacity === 'function') {
          out.handCapacity = core.pile.handCapacity(data);
        }
        if (core.pile && typeof core.pile.trayCount === 'function') {
          out.tray = core.pile.trayCount(data);
        }
        if (core.pile && typeof core.pile.padCount === 'function') {
          out.pad = core.pile.padCount(data);
        }
        if (core.pile && typeof core.pile.openCrates === 'function') {
          out.openCrates = core.pile.openCrates(data);
        }
      } catch (e) { out.pileError = String(e && e.message ? e.message : e); }
      try {
        const derived = (GW.core && typeof GW.core.derived === 'function' && S()) ? GW.core.derived(S()) : null;
        if (derived) {
          if (derived.pileRemainingBoxes != null) out.remainingBoxes = derived.pileRemainingBoxes;
          if (derived.pileRemainingChocolates != null) out.remainingChocolates = derived.pileRemainingChocolates;
          if (derived.handCapacity != null) out.handCapacity = derived.handCapacity;
          if (derived.trayCapacity != null) out.trayCapacity = derived.trayCapacity;
          if (derived.autoRate != null) out.autoRate = derived.autoRate;
          if (derived.autoRateEffective != null) out.autoRateEffective = derived.autoRateEffective;
          if (derived.checkRate != null) out.checkRate = derived.checkRate;
          if (derived.isInspecting != null) out.isInspecting = derived.isInspecting;
          if (derived.sugarActive != null) out.sugarActive = derived.sugarActive;
          if (derived.challenge != null) out.challenge = derived.challenge;
          if (derived.padCapacity != null) out.padCapacity = derived.padCapacity;
          if (derived.padCount != null) out.pad = derived.padCount;
          if (derived.takeSize != null) out.takeSize = derived.takeSize;
          if (derived.tongsMerge != null) out.tongsMerge = derived.tongsMerge;
          if (derived.peelerMerge != null) out.peelerMerge = derived.peelerMerge;
        }
      } catch (e) {}
      return out;
    },
    pileCells() {
      try {
        const pile = GW.core && GW.core.pile;
        return pile && typeof pile.cells === 'function' ? clone(pile.cells()) : null;
      } catch (e) { return null; }
    },
    exposedIndices() {
      try {
        const data = D();
        const pile = GW.core && GW.core.pile;
        if (!data || !pile || typeof pile.exposedIndices !== 'function') return null;
        return clone(pile.exposedIndices(data));
      } catch (e) { return null; }
    },
    crateCellPos(index) {
      let cell = null;
      try {
        const cells = (GW.core && GW.core.pile && typeof GW.core.pile.cells === 'function')
          ? GW.core.pile.cells() : [];
        cell = cells.find((item) => item && item.i === index) || null;
      } catch (e) { cell = null; }
      if (!cell) return null;
      try {
        const pile = GW.core.pile;
        if (pile && typeof pile.cellCenter === 'function') {
          const point = pile.cellCenter(cell);
          if (point) return [point.x, point.y, point.z];
        }
      } catch (e) {}
      return [-4.60 - (Number(cell.r) || 0) * 0.62,
              0.28 + (Number(cell.t) || 0) * 0.56,
              -2.10 + (Number(cell.c) || 0) * 0.84];
    },

    // ---------- world / scene -------------------------------------------
    sceneQA() {
      const W = GW.world || {};
      const out = { source: null, data: null, error: null };
      try {
        if (typeof W.getSceneQA === 'function') {
          out.source = 'GW.world.getSceneQA';
          out.data = clone(W.getSceneQA());
          return out;
        }
      } catch (e) { out.error = String(e && e.message ? e.message : e); }
      return out;
    },
    renderStats() {
      const W = GW.world || {};
      const renderer = GW.app && GW.app.renderer;
      const out = {
        meshes: 0, instancedMeshes: 0, instances: 0, points: 0, lines: 0,
        sprites: 0, lights: 0, info: null, worldStats: null,
        sceneChildren: W.scene ? W.scene.children.length : -1,
        pixelRatio: renderer ? renderer.getPixelRatio() : null,
      };
      try {
        if (W.scene) {
          W.scene.traverse((node) => {
            if (node.isMesh) out.meshes += 1;
            if (node.isInstancedMesh) { out.instancedMeshes += 1; out.instances += node.count || 0; }
            if (node.isPoints) out.points += 1;
            if (node.isLine) out.lines += 1;
            if (node.isSprite) out.sprites += 1;
            if (node.isLight) out.lights += 1;
          });
        }
      } catch (e) { out.error = String(e && e.message ? e.message : e); }
      try {
        if (renderer && renderer.info) {
          out.info = {
            calls: renderer.info.render.calls,
            triangles: renderer.info.render.triangles,
            points: renderer.info.render.points,
            lines: renderer.info.render.lines,
            geometries: renderer.info.memory.geometries,
            textures: renderer.info.memory.textures,
          };
        }
      } catch (e) {}
      try {
        if (typeof W.getMeshStats === 'function') out.worldStats = clone(W.getMeshStats());
      } catch (e) {}
      return out;
    },
    instancedMeshes() {
      const out = [];
      const scene = GW.world && GW.world.scene;
      if (!scene) return out;
      let order = 0;
      scene.traverse((node) => {
        if (node.isInstancedMesh) {
          out.push({
            index: order++, count: node.count, visible: node.visible,
            name: String(node.name || ''),
            userData: clone(node.userData || {}),
          });
        }
      });
      return out;
    },
    worldInfo() {
      const W = GW.world || {};
      return {
        bounds: clone(W.bounds || null),
        tableRect: clone(W.tableRect || null),
        tableTopY: numOr(W.tableTopY, null),
        spawn: clone(W.spawn || null),
        anchors: clone(W.anchors || null),
        colliders: Array.isArray(W.colliders) ? W.colliders.length : null,
        refs: Object.keys(W.refs || {}),
        hasScene: !!W.scene,
        hasCamera: !!W.camera,
        hasBoard: !!(W.board && typeof W.board.update === 'function'),
        objectsFns: fnsOf(W.objects, ['getInspectionState', 'isLinePaused', 'getAutomationState',
          'spawnGolden', 'getGoldenState', 'setAutomation', 'reset', 'update']),
      };
    },
    tableSlots() {
      const data = D();
      const layoutNow = layout();
      return {
        tuningSlots: clone((layoutNow.table && layoutNow.table.boxSlots) || null),
        tray: clone((layoutNow.table && layoutNow.table.tray) || null),
        press: clone((layoutNow.table && layoutNow.table.press) || null),
        rect: clone((GW.world && GW.world.tableRect) || null),
        topY: numOr(GW.world && GW.world.tableTopY, null),
        state: data && Array.isArray(data.table) ? clone(data.table) : null,
        openTableBox: data ? data.openTableBox : null,
        hand: data && Array.isArray(data.hand) ? clone(data.hand) : null,
      };
    },

    // ---------- rig / interactables -------------------------------------
    rig() {
      const rig = GW.world && GW.world.rig;
      if (!rig) return { available: false };
      const out = { available: true, fns: fnsOf(rig, RIG_NAMES), state: null, error: null };
      try {
        if (typeof rig.getRigState === 'function') out.state = clone(rig.getRigState());
      } catch (e) { out.error = String(e && e.message ? e.message : e); }
      return out;
    },
    interactables() {
      const rig = GW.world && GW.world.rig;
      const out = { count: -1, list: [], types: [], error: null };
      if (!rig || typeof rig.getInteractables !== 'function') return out;
      try {
        const list = rig.getInteractables() || [];
        out.count = list.length;
        out.list = list.map((mesh) => {
          const data = (mesh && mesh.userData) || {};
          const entry = {
            type: String(data.type || ''),
            data: clone(data),
            pos: worldPos(mesh),
            instanced: !!(mesh && mesh.isInstancedMesh),
            count: mesh && mesh.isInstancedMesh ? mesh.count : null,
            instanceId: null,
          };
          return entry;
        });
        out.types = out.list.map((entry) => entry.type);
      } catch (e) { out.error = String(e && e.message ? e.message : e); }
      return out;
    },
    targetList(type) {
      const all = (typeof qa.interactables === 'function') ? qa.interactables() : { list: [] };
      const list = (all.list || []);
      if (!type) return list;
      return list.filter((entry) => entry.type === type);
    },
    openBoxTargets() {
      // v0.7.1: open crate boxes are rendered by one InstancedMesh (cap 400);
      // map every instance to {crateIndex,boxIndex} + a real world position.
      const rig = GW.world && GW.world.rig;
      const out = [];
      if (!rig || typeof rig.getInteractables !== 'function') return out;
      const list = rig.getInteractables() || [];
      const matrix = (typeof THREE !== 'undefined') ? new THREE.Matrix4() : null;
      const vec = (typeof THREE !== 'undefined') ? new THREE.Vector3() : null;
      for (const mesh of list) {
        const data = (mesh && mesh.userData) || {};
        const type = String(data.type || '');
        if (type !== 'crate-box' && type !== 'open-box') continue;
        if (mesh.isInstancedMesh && matrix && vec) {
          for (let instance = 0; instance < mesh.count; instance += 1) {
            let info = null;
            try { info = typeof rig.boxFromOpenInstance === 'function'
              ? rig.boxFromOpenInstance(instance) : null; } catch (e) {}
            mesh.getMatrixAt(instance, matrix);
            vec.setFromMatrixPosition(matrix);
            mesh.localToWorld(vec);
            out.push({ pos: [vec.x, vec.y, vec.z], instanceId: instance,
                       data: clone(data), info: clone(info) });
          }
        } else {
          out.push({ pos: worldPos(mesh), instanceId: null, data: clone(data), info: null });
        }
      }
      return out;
    },
    wrappedTargets() {
      const list = (qa.targetList('wrapped-chocolate') || []);
      if (list.length) return list;
      // some builds keep the pad wrapped chocolates under the generic type
      return (qa.targetList('chocolate') || []).filter((entry) =>
        (entry.data || {}).pad === true || (entry.data || {}).slot === 'pad');
    },
    tearPadPos() {
      const rig = GW.world && GW.world.rig;
      try {
        if (rig && typeof rig.getTearPadPosition === 'function') {
          const point = rig.getTearPadPosition();
          if (point) return [point.x, point.y, point.z];
        }
      } catch (e) {}
      const target = (qa.targetList('tear-pad') || [])[0];
      return target ? target.pos : null;
    },
    heldBox() {
      const rig = GW.world && GW.world.rig;
      const out = { available: false, api: null, state: null, hand: null };
      try {
        if (rig && typeof rig.getHeldState === 'function') {
          out.available = true;
          out.api = 'getHeldState';
          out.state = clone(rig.getHeldState());
        }
      } catch (e) { out.error = String(e && e.message ? e.message : e); }
      const data = D();
      out.hand = data && Array.isArray(data.hand) ? data.hand.length : null;
      return out;
    },
    trayPos() {
      const rig = GW.world && GW.world.rig;
      try {
        if (rig && typeof rig.getTrayPosition === 'function') {
          const point = rig.getTrayPosition();
          if (point) return [point.x, point.y, point.z];
        }
      } catch (e) {}
      const target = (qa.targetList('tray') || [])[0];
      return target ? target.pos : null;
    },
    pressZone() {
      const W = GW.world || {};
      const rig = W.rig || {};
      try {
        if (typeof rig.getPressZone === 'function') {
          const zone = rig.getPressZone();
          if (zone) return { minX: zone.minX, maxX: zone.maxX, minZ: zone.minZ, maxZ: zone.maxZ, source: 'rig.getPressZone' };
        }
      } catch (e) {}
      try {
        if (W.zones && W.zones.press) {
          const zone = W.zones.press;
          return { minX: zone.minX, maxX: zone.maxX, minZ: zone.minZ, maxZ: zone.maxZ, source: 'world.zones.press' };
        }
      } catch (e) {}
      const target = (qa.targetList('press') || [])[0];
      if (target && target.pos) {
        const r = 0.30;
        return { minX: target.pos[0] - r, maxX: target.pos[0] + r, minZ: target.pos[2] - r, maxZ: target.pos[2] + r, source: 'press-target' };
      }
      const table = layout().table || {};
      if (table.press) {
        const r = 0.35;
        return { minX: table.press.x - r, maxX: table.press.x + r, minZ: table.press.z - r, maxZ: table.press.z + r, source: 'tuning.table.press' };
      }
      return null;
    },
    manual() {
      const I = GW.interaction;
      const out = { source: null, state: null, error: null };
      if (!I) return out;
      try {
        if (typeof I.getManualState === 'function') {
          out.source = 'GW.interaction.getManualState';
          out.state = clone(I.getManualState());
          return out;
        }
      } catch (e) { out.error = String(e && e.message ? e.message : e); }
      const data = D();
      if (!data) return out;
      out.source = 'fallback(state.data)';
      out.state = {
        prompt: typeof I.getPrompt === 'function' ? I.getPrompt() : null,
        hand: Array.isArray(data.hand) ? data.hand.length : 0,
        table: Array.isArray(data.table)
          ? data.table.map((slot, index) => (slot ? { slot: index, chocolates: slot.chocolates, open: !!slot.open } : null))
          : [],
        tray: data.tray ? data.tray.chocolates : 0,
        pad: data.tearPad && typeof data.tearPad.wrapped === 'number' ? data.tearPad.wrapped : 0,
        openCrates: Array.isArray(data.openCrates) ? data.openCrates.slice() : [],
        openCrate: Array.isArray(data.openCrates) && data.openCrates.length
          ? data.openCrates[0] : -1,
        openTableBox: data.openTableBox,
        remainingBoxes: null,
        remainingChocolates: null,
        busy: typeof I.isBusy === 'function' ? !!I.isBusy() : null,
        dragging: typeof I.isDragging === 'function' ? !!I.isDragging() : null,
        golden: null,
      };
      return out;
    },
    prompt() {
      return GW.interaction && typeof GW.interaction.getPrompt === 'function'
        ? GW.interaction.getPrompt() : null;
    },
    hit() {
      return GW.interaction && typeof GW.interaction.getHit === 'function'
        ? clone(GW.interaction.getHit()) : null;
    },
    busy() {
      try {
        if (GW.interaction && typeof GW.interaction.isBusy === 'function') return !!GW.interaction.isBusy();
      } catch (e) {}
      return null;
    },
    dragInfo() {
      const W = GW.world || {};
      const drag = W.drag || null;
      const out = { available: !!drag, active: false, target: null, fns: fnsOf(drag, ['begin', 'end', 'cancel', 'update', 'isDragging', 'getTarget', 'getPlanePoint']), error: null };
      if (!drag) return out;
      try {
        if (typeof drag.isDragging === 'function') out.active = !!drag.isDragging();
        if (typeof drag.getTarget === 'function') out.target = worldPos(drag.getTarget());
      } catch (e) { out.error = String(e && e.message ? e.message : e); }
      return out;
    },
    hudHandTray() {
      const node = (n) => {
        if (!n) return null;
        const cs = getComputedStyle(n);
        const r = n.getBoundingClientRect();
        return {
          hidden: !!n.hidden, text: (n.textContent || '').trim(),
          display: cs.display, visibility: cs.visibility,
          rect: [r.left, r.top, r.width, r.height],
        };
      };
      return { hand: node(q('hud-hand')), tray: node(q('hud-tray')) };
    },
    crosshair() {
      const el = q('crosshair');
      const out = { exists: !!el };
      if (!el) return out;
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      const dot = q('crosshair-dot');
      const dotStyle = dot ? getComputedStyle(dot) : null;
      const dotRect = dot ? dot.getBoundingClientRect() : null;
      out.display = cs.display;
      out.visibility = cs.visibility;
      out.opacity = cs.opacity;
      out.rect = [r.left, r.top, r.width, r.height];
      out.kind = String(el.className || '');
      out.before = { content: getComputedStyle(el, '::before').content, display: getComputedStyle(el, '::before').display, width: getComputedStyle(el, '::before').width, height: getComputedStyle(el, '::before').height };
      out.after = { content: getComputedStyle(el, '::after').content, display: getComputedStyle(el, '::after').display, width: getComputedStyle(el, '::after').width, height: getComputedStyle(el, '::after').height };
      out.dot = dot ? {
        exists: true,
        rect: dotRect ? [dotRect.left, dotRect.top, dotRect.width, dotRect.height] : null,
        width: dotStyle ? dotStyle.width : null,
        height: dotStyle ? dotStyle.height : null,
        backgroundColor: dotStyle ? dotStyle.backgroundColor : null,
        borderRadius: dotStyle ? dotStyle.borderRadius : null,
        hidden: !!dot.hidden,
      } : { exists: false };
      let wideChildren = 0;
      el.querySelectorAll('*').forEach((child) => {
        const rect = child.getBoundingClientRect();
        if (rect.width > 12 || rect.height > 12) wideChildren += 1;
      });
      out.wideChildren = wideChildren;
      return out;
    },
    inspection() {
      const data = D();
      const W = GW.world || {};
      const O = W.objects || {};
      const out = {
        challenge: data ? data.challenge : null,
        huntPieces: data ? data.huntPieces : null,
        huntGolden: data ? data.huntGolden : null,
        linePaused: data ? data.linePaused : null,
        objects: null, visual: null, objectApi: false, visualApi: false,
      };
      try {
        if (typeof O.getInspectionState === 'function') {
          out.objectApi = true;
          out.objects = clone(O.getInspectionState());
        }
      } catch (e) { out.objectsError = String(e && e.message ? e.message : e); }
      try {
        if (typeof W.getInspectionVisual === 'function') {
          out.visualApi = true;
          out.visual = clone(W.getInspectionVisual());
        }
      } catch (e) { out.visualError = String(e && e.message ? e.message : e); }
      return out;
    },
    automation() {
      const O = GW.world && GW.world.objects;
      const out = { available: false, api: null, state: null, error: null };
      if (!O) return out;
      for (const name of ['getAutomationState', 'getMachineStates']) {
        if (typeof O[name] === 'function') {
          out.available = true;
          out.api = name;
          try { out.state = clone(O[name]()); }
          catch (e) { out.error = String(e && e.message ? e.message : e); }
          break;
        }
      }
      return out;
    },
    golden() {
      const rig = GW.world && GW.world.rig;
      const data = D();
      const out = {
        visible: false, pos: null, rigState: null, challenge: data ? data.challenge : null,
        huntPieces: data ? data.huntPieces : null, huntGolden: data ? data.huntGolden : null,
        ended: qa.stateEnded(), error: null,
      };
      try {
        if (rig && typeof rig.getGoldenState === 'function') out.rigState = clone(rig.getGoldenState());
        if (rig && typeof rig.getGoldenPosition === 'function') {
          const point = rig.getGoldenPosition();
          out.pos = point ? [point.x, point.y, point.z] : null;
        }
      } catch (e) { out.error = String(e && e.message ? e.message : e); }
      if (out.rigState && out.rigState.visible != null) out.visible = !!out.rigState.visible;
      else out.visible = !!out.pos;
      return out;
    },
    instrumentGolden() {
      window.__qaGolden = { coreSpawns: 0, claims: 0, claimOk: 0, spawnEvents: [], bursts: 0, rigSpawns: 0 };
      const rig = GW.world && GW.world.rig;
      const fx = GW.world && GW.world.fx;
      if (rig && typeof rig.spawnGolden === 'function') {
        const origRigSpawn = rig.spawnGolden;
        rig.spawnGolden = function () {
          window.__qaGolden.rigSpawns += 1;
          return origRigSpawn.apply(this, arguments);
        };
      }
      if (rig && typeof rig.goldenBurst === 'function') {
        const origBurst = rig.goldenBurst;
        rig.goldenBurst = function () {
          window.__qaGolden.bursts += 1;
          return origBurst.apply(this, arguments);
        };
      }
      if (fx && typeof fx.goldenBurst === 'function') {
        const origFx = fx.goldenBurst;
        fx.goldenBurst = function () {
          window.__qaGolden.bursts += 1;
          return origFx.apply(this, arguments);
        };
      }
      if (GW.core && typeof GW.core.spawnGolden === 'function') {
        const origSpawn = GW.core.spawnGolden;
        GW.core.spawnGolden = function () {
          const result = origSpawn.apply(this, arguments);
          if (result) window.__qaGolden.coreSpawns += 1;
          return result;
        };
      }
      if (GW.core && typeof GW.core.claimGolden === 'function') {
        const origClaim = GW.core.claimGolden;
        GW.core.claimGolden = function () {
          const result = origClaim.apply(this, arguments);
          window.__qaGolden.claims += 1;
          if (result && result.ok) window.__qaGolden.claimOk += 1;
          return result;
        };
      }
      if (GW.core && typeof GW.core.tick === 'function') {
        const origTick = GW.core.tick;
        GW.core.tick = function (state, dt) {
          const out = origTick(state, dt);
          const events = (out && out.length) ? out : (state && state.events);
          if (Array.isArray(events)) {
            for (const event of events) {
              if (event && event.type === 'goldenSpawn') {
                window.__qaGolden.spawnEvents.push({ restored: !!event.restored, pieces: event.pieces });
              }
            }
          }
          return out;
        };
      }
      return true;
    },
    goldenStats() { return clone(window.__qaGolden || null); },

    // ---------- pointer lock / diagnostics ------------------------------
    lock() {
      const I = GW.input || {};
      let state = null;
      let diag = null;
      try { state = typeof I.getLockState === 'function' ? clone(I.getLockState()) : null; }
      catch (e) { state = { error: String(e && e.message ? e.message : e) }; }
      try { diag = typeof I.getDiag === 'function' ? clone(I.getDiag()) : null; }
      catch (e) { diag = { error: String(e && e.message ? e.message : e) }; }
      const el = document.pointerLockElement;
      const body = document.body;
      const canvas = q('game-canvas');
      const canvasStyle = canvas ? getComputedStyle(canvas) : null;
      const bodyStyle = body ? getComputedStyle(body) : null;
      const pick = (key) => {
        if (state && state[key] !== undefined) return state[key];
        if (diag && diag[key] !== undefined) return diag[key];
        return null;
      };
      return {
        state, diag,
        pointerLockId: el ? (el.id || el.tagName) : null,
        pointerLockTag: el ? el.tagName : null,
        bodyLocked: !!(body && body.classList.contains('is-locked')),
        bodyCursor: bodyStyle ? bodyStyle.cursor : null,
        canvasCursor: canvasStyle ? canvasStyle.cursor : null,
        isLocked: typeof I.isLocked === 'function' ? !!I.isLocked() : null,
        isFallback: typeof I.isFallback === 'function' ? !!I.isFallback() : null,
        canControl: I.canControl != null ? !!I.canControl : null,
        isPlaying: typeof I.isPlaying === 'function' ? !!I.isPlaying() : null,
        isPending: typeof I.isPending === 'function' ? !!I.isPending() : null,
        hintShown: typeof I.getHintShown === 'function' ? !!I.getHintShown() : null,
        rawMode: pick('rawMode'),
        requestCount: pick('requestCount'),
        lockLossCount: pick('lockLossCount'),
        spikeDrops: pick('spikeDrops'),
        lastError: pick('lastError'),
        targetId: pick('targetId'),
        debugLog: Array.isArray(I.debugLog) ? clone(I.debugLog.slice(-16)) : null,
        forcedCalls: window.__qaForcedLock ? window.__qaForcedLock.calls : null,
        qaPatchError: window.__qaPatchError || null,
      };
    },
    diagOverlay() {
      const panel = q('diag-panel');
      const body = q('diag-body');
      const cs = panel ? getComputedStyle(panel) : null;
      return {
        exists: !!panel,
        hidden: panel ? !!panel.hidden : null,
        display: cs ? cs.display : null,
        visibility: cs ? cs.visibility : null,
        text: body ? (body.textContent || '').trim() : null,
        diagArg: location.search.indexOf('diag=1') >= 0,
      };
    },

    // ---------- save ------------------------------------------------
    saveRaw() {
      try { return localStorage.getItem('golden-wrapper-save'); } catch (e) { return null; }
    },
    saveWriteRaw(text) {
      try { localStorage.setItem('golden-wrapper-save', String(text)); return true; }
      catch (e) { return false; }
    },
    saveClear() {
      try { localStorage.removeItem('golden-wrapper-save'); return true; }
      catch (e) { return false; }
    },
    saveData() {
      if (!GW.core || !GW.core.save) return null;
      try { return clone(GW.core.save.load()); } catch (e) { return null; }
    },
    saveHas() {
      if (!GW.core || !GW.core.save || typeof GW.core.save.has !== 'function') return null;
      try { return !!GW.core.save.has(); } catch (e) { return false; }
    },

    // ---------- HUD / ending ----------------------------------------
    hud() {
      return {
        hand: qa.hudHandTray().hand,
        tray: qa.hudHandTray().tray,
        foil: textOf('hud-foil-value'),
        time: textOf('hud-time-value'),
        pad: textOf('hud-pad'),
        challenge: (textOf('hud-challenge-title') || '') + ' ' + (textOf('hud-challenge-progress') || ''),
        prompt: textOf('hud-prompt'),
        toast: textOf('toast'),
        toastVisible: q('toast') ? q('toast').classList.contains('visible') : false,
        banner: textOf('hud-banner'),
        sugarVisible: q('hud-sugar') ? !q('hud-sugar').hidden : null,
      };
    },
    endInfo() {
      const text = (id) => textOf(id);
      return {
        visible: q('end-screen') ? !q('end-screen').hidden : null,
        title: text('end-title'),
        time: text('end-time'),
        chocolates: text('end-chocolates'),
        crates: text('end-crates'),
        facts: {
          date: text('end-fact-date'), venue: text('end-fact-venue'),
          event: text('end-fact-event'), theme: text('end-fact-theme'),
          tickets: text('end-fact-tickets'),
        },
        credits: {
          design: text('credit-design'), aiTools: text('credit-ai-tools'),
          engine: text('credit-engine'), art: text('credit-art'),
          noCopyright: text('credit-no-copyright'), fonts: text('credit-fonts'),
        },
        text: q('end-screen') ? (q('end-screen').textContent || '') : '',
      };
    },
    titleInfo() {
      return {
        name: textOf('title-name'),
        subtitle: textOf('title-subtitle'),
        controls: textOf('title-controls'),
        facts: {
          date: textOf('title-fact-date'), venue: textOf('title-fact-venue'),
          event: textOf('title-fact-event'), theme: textOf('title-fact-theme'),
          tickets: textOf('title-fact-tickets'),
        },
        playRect: q('btn-play') ? (() => { const r = q('btn-play').getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; })() : null,
        demoRect: q('btn-demo') ? (() => { const r = q('btn-demo').getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; })() : null,
        continueRect: q('btn-continue') ? (() => { const r = q('btn-continue').getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; })() : null,
        againRect: q('btn-again') ? (() => { const r = q('btn-again').getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; })() : null,
        pauseRect: q('pause-screen') ? (() => { const r = q('pause-screen').getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; })() : null,
        continueHidden: q('btn-continue') ? !!q('btn-continue').hidden : null,
        titleHidden: q('title-screen') ? !!q('title-screen').hidden : null,
        endHidden: q('end-screen') ? !!q('end-screen').hidden : null,
        pauseHidden: q('pause-screen') ? !!q('pause-screen').hidden : null,
        hudHidden: q('hud') ? !!q('hud').hidden : null,
        webglHidden: q('webgl-screen') ? !!q('webgl-screen').hidden : null,
        pauseText: q('pause-screen') ? (q('pause-screen').textContent || '').replace(/\s+/g, ' ').trim() : null,
      };
    },
    endFit() {
      const de = document.documentElement;
      const body = document.body;
      const screen = q('end-screen');
      return {
        inner: [window.innerWidth, window.innerHeight],
        deClient: [de.clientWidth, de.clientHeight],
        deScroll: [de.scrollWidth, de.scrollHeight],
        bodyScroll: [body.scrollWidth, body.scrollHeight],
        screenHidden: screen ? screen.hidden : null,
        screenScroll: screen ? [screen.scrollWidth, screen.scrollHeight] : null,
        screenClient: screen ? [screen.clientWidth, screen.clientHeight] : null,
        grid: boxOf('end-grid') || (document.querySelector('#end-screen .end-grid') ? (() => { const r = document.querySelector('#end-screen .end-grid').getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; })() : null),
        credits: boxOf('end-credits'),
        actions: boxOf('end-actions'),
      };
    },
    domButtons() {
      return {
        total: document.querySelectorAll('button').length,
        hud: document.querySelectorAll('#hud button').length,
        title: document.querySelectorAll('#title-screen button').length,
      };
    },
  });

  return true;
})()
"""

# ---------------------------------------------------------------------------
# Static checks (file only, independent of any browser)
# ---------------------------------------------------------------------------
def _regex_marker(text: str, pattern: str) -> bool:
    return re.search(pattern, text) is not None


def run_static_checks_v07(build_path: Path, transitional: bool = False) -> dict:
    """Base M1-M3 static checks plus v0.7 build-content checks.

    In ``--transitional`` mode the v0.7-content checks that are expected to be
    missing on a pre-integration build are reported as SKIP, never as data.
    """
    section = run_static_checks(build_path)
    checks: list[dict] = section["checks"]
    info: dict = section["info"]

    def add(check_id: str, status: str, detail: str) -> None:
        checks.append({"id": check_id, "status": status, "detail": base._truncate(detail)})

    def mark(check_id: str, ok: bool, pass_detail: str, fail_detail: str) -> None:
        if ok:
            add(check_id, "pass", pass_detail)
        elif transitional:
            add(check_id, "skip", fail_detail + " (transitional build: not asserted)")
        else:
            add(check_id, "fail", fail_detail)

    if not build_path.exists():
        add("static.build_meta", "fail", f"missing build file: {build_path}")
        return section
    data = build_path.read_bytes()
    info["lines"] = data.count(b"\n") + 1
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError:
        add("static.build_meta", "fail", "build is not valid UTF-8")
        return section
    lower = text.lower()
    add("static.build_meta", "pass",
        f"{info['bytes']:,} bytes, {info['lines']:,} lines, sha256 {info['sha256']}")

    missing_copy = [marker for marker in EXPECTED_COPY_MARKERS if marker not in text]
    mark("static.v07_copy_markers", not missing_copy,
         "all v0.7 COPY keys/nodes/controls present",
         "missing: " + ", ".join(missing_copy))

    tuning_patterns = {
        "pile": r'"pile"\s*:\s*\{',
        "pile.crates": r'"crates"\s*:\s*50',
        "pile.boxesPerCrate": r'"boxesPerCrate"\s*:\s*8',
        "pile.chocolatesPerBox": r'"chocolatesPerBox"\s*:\s*60',
        "crate": r'"crate"\s*:\s*\{',
        "chocolateBox": r'"chocolateBox"\s*:\s*\{',
        "chocolate": r'"chocolate"\s*:\s*\{',
        "save.version3": r'"save"\s*:\s*\{[^{}]*?"version"\s*:\s*3',
        "tearPad.capacity": r'"(?:tearPad|pad)"\s*:\s*\{[^{}]*?"capacity"\s*:\s*12', 
        "t1-stack.node": r'"id"\s*:\s*"t1-stack"',
        "look.rawSensitivity": r'"rawSensitivity"\s*:\s*0\.0055',
        "look.lockGraceMs": r'"lockGraceMs"\s*:\s*400',
        "look.lockSettleQuietMs": r'"lockSettleQuietMs"\s*:\s*140',
        "look.lockSettleCapMs": r'"lockSettleCapMs"\s*:\s*500',
        "look.startupLookBudgetMs": r'"startupLookBudgetMs"\s*:\s*900',
        "look.startupLookBudgetRad": r'"startupLookBudgetRad"\s*:\s*0\.6',
        "look.noiseIdleMs": r'"noiseIdleMs"\s*:\s*100',
        "look.noisePx": r'"noisePx"\s*:\s*4',
        "look.spikePx": r'"spikePx"\s*:\s*400',
    }
    missing_tuning = [name for name, pattern in tuning_patterns.items()
                      if not _regex_marker(text, pattern)]
    mark("static.v07_tuning", not missing_tuning,
         "tuning.json v0.7.1 fields embedded (pile/crate/box/chocolate/save v3/"
         "tearPad 12/t1-stack/look 400ms+settle+startup+noise)",
         "missing/mismatched: " + ", ".join(missing_tuning))

    node_rows = re.findall(r'"column"\s*:\s*"(?:tools|machines|detectors)"', text)
    mark("static.nodes_14", len(node_rows) == 14,
         f"tuning tree has 14 nodes (found {len(node_rows)})",
         f"expected 14 nodes, found {len(node_rows)}")

    # v0.7.1 data/API surface (docs/10 §5): save v3 openCrates + tearPad,
    # wrapped->bare unwrap APIs, multi-open instance mapping, held-box visual,
    # tear-pad / wrapped-chocolate raycast targets.
    surface_v071 = {
        "data openCrates": "openCrates",
        "data tearPad": "tearPad",
        "core isCrateOpen": "isCrateOpen",
        "core unwrapFromPad": "unwrapFromPad",
        "core takeAndUnwrap": "takeAndUnwrap",
        "core padCount": "padCount",
        "rig setHandCount": "setHandCount",
        "rig open-instance crate mapping": "crateIndexFromOpenInstance",
        "rig open-instance box mapping": "boxFromOpenInstance",
        "rig held box state": "getHeldState",
        "rig tear-pad object": "getTearPadObject",
        "rig tear-pad position": "getTearPadPosition",
        "rig pad count setter": "setPadCount",
        "tear-pad raycast target": "tear-pad",
        "wrapped-chocolate raycast target": "wrapped-chocolate",
    }
    missing_v071 = [name for name, marker in surface_v071.items() if marker not in text]
    mark("static.v071_api_surface", not missing_v071,
         "v0.7.1 data/core/rig/target markers present "
         "(openCrates/tearPad/unwrap/multi-open mapping/held box/tear-pad targets)",
         "missing v0.7.1 markers: " + ", ".join(missing_v071))

    # docs/10 §3.2 visible-instance caps: open shells <=50, open boxes <=400.
    # Accept any reasonable constant/field naming near the number.
    shell_cap = re.search(r"(?is)open[\s_]*shell[^\n]{0,80}?\b50\b|\b50\b[^\n]{0,80}open[\s_]*shell", text)
    box_cap = re.search(r"(?is)open[\s_]*box[^\n]{0,80}?\b400\b|\b400\b[^\n]{0,80}open[\s_]*box", text)
    caps_ok = bool(shell_cap) and bool(box_cap)
    mark("static.v071_instance_caps", caps_ok,
         "multi-open instance caps present in build (open shells <=50, open boxes <=400)",
         "missing/inconsistent multi-open instance caps (need open shell 50 and open box 400 markers)")

    static_shell = text
    first_script = lower.find("<script")
    last_close = lower.rfind("</script")
    if first_script >= 0 and last_close > first_script:
        open_end = text.find(">", first_script) + 1
        static_shell = text[:open_end] + text[last_close:]

    css_external = re.findall(r"@import\b|url\(\s*['\"]?\s*(?:https?:)?//", static_shell, re.I)
    add("static.no_external_css", "pass" if not css_external else "fail",
        "no CSS @import or url(http(s)) references" if not css_external
        else f"{len(css_external)} external CSS reference(s): {css_external[:4]}")

    module_scripts = re.findall(r"<script\b[^>]*type\s*=\s*['\"]module", static_shell, re.I)
    add("static.no_module_script", "pass" if not module_scripts else "fail",
        "single classic inline script (no type=module)" if not module_scripts
        else "found type=module script tag")

    non_http_external = re.findall(
        r"<(?:link|img|iframe|source|audio|video|object|embed)\b[^>]*(?:href|src)\s*=", static_shell, re.I)
    add("static.no_external_tags_any", "pass" if not non_http_external else "fail",
        "no link/img/iframe/audio/video/object/embed tags at all" if not non_http_external
        else f"{len(non_http_external)} external media/link tag(s)")

    diag_gated = ("diag=1" in text and "getDiag" in text and "diag-panel" in text)
    mark("static.diag_gate", diag_gated,
         "?diag=1 diagnostics overlay wired (diag-panel + getDiag)",
         "missing diag=1 / getDiag / diag-panel markers")

    designer = "Chace" in text
    mark("static.credits_designer", designer,
         "designer credit present",
         "designer credit 'Chace' missing")

    # v0.7 integration-surface presence (file-level smoke gate; the browser
    # suites verify behaviour).  These are the APIs the acceptance harness and
    # the Lead's acceptance plan depend on.
    surface = {
        "GW.world.getSceneQA": "getSceneQA",
        "GW.world.rig.getRigState": "getRigState",
        "GW.interaction.getManualState": "getManualState",
        "?qa=1&mouse=plain": "mouse=plain",
        "GW.input.getDiag": "getDiag",
    }
    missing_surface = [name for name, marker in surface.items() if marker not in text]
    mark("static.v07_api_surface", not missing_surface,
         "v0.7 integration API markers present (sceneQA/rig/manualState/mouse=plain/getDiag)",
         "missing v0.7 integration API markers: " + ", ".join(missing_surface))

    # Undefined input constants are a real boot/getDiag hazard: SETTLE_* were
    # referenced while undefined in a 2026-10-31 integration snapshot.
    settle_refs = re.findall(r"\bSETTLE_[A-Z_]+\b", text)
    settle_defs = set(re.findall(r"\b(?:const|let|var)\s+(SETTLE_[A-Z_]+)\s*=", text))
    undefined_settle = sorted({name for name in settle_refs if name not in settle_defs})
    if undefined_settle:
        detail = ("undefined input constant(s) referenced but never declared: "
                  + ", ".join(undefined_settle))
    else:
        detail = "all referenced SETTLE_* input constants are declared"
    mark("static.no_undefined_input_constants", not undefined_settle, detail, detail)

    qa_marker = page_marker = "GW.app.qa" in text and "qa=1" in text
    add("static.qa_gate", "pass" if qa_marker else "fail",
        "?qa=1 helper gate present" if qa_marker else "no ?qa=1 helper gate present")
    # docs/02 section 4.1: the shipped build must not keep our own console.log.
    # The vendored three.js r158 UMD is a single minified line and is allowed to
    # contain vendor logging; only application lines are counted here.
    vendor_log_lines = 0
    app_log_lines: list[int] = []
    for line_no, line in enumerate(text.splitlines(), start=1):
        if "console.log(" not in line:
            continue
        if len(line) > 100_000:  # minified vendored three.js single-line UMD
            vendor_log_lines += int(line.count("console.log("))
            continue
        app_log_lines.append(line_no)
    mark("static.no_app_console_log", not app_log_lines,
         f"no application console.log in shipped build (vendor three.js lines ignored: {vendor_log_lines})",
         f"{len(app_log_lines)} application console.log line(s): {app_log_lines[:8]}")

    return section


# ---------------------------------------------------------------------------
# Shared v0.7 helpers
# ---------------------------------------------------------------------------
MAX_LOOK_STEP_PX = 300.0


def _wrap_angle(value: float) -> float:
    return math.atan2(math.sin(value), math.cos(value))


def _player(page: PageSession) -> dict:
    value = base.snapshot_player(page)
    return value if isinstance(value, dict) else {}


def _camera(page: PageSession):
    return page.evaluate("__gwqa.camera()")


def _lock(page: PageSession) -> dict:
    value = page.evaluate("__gwqa.lock()")
    return value if isinstance(value, dict) else {}


def _data(page: PageSession) -> dict:
    value = page.evaluate("__gwqa.stateData()")
    return value if isinstance(value, dict) else {}


def _derived(page: PageSession) -> dict:
    value = page.evaluate("__gwqa.derived()")
    return value if isinstance(value, dict) else {}


def _balance(page: PageSession) -> dict:
    value = page.evaluate("__gwqa.balance()")
    return value if isinstance(value, dict) else {}


def _manual(page: PageSession) -> dict:
    value = page.evaluate("__gwqa.manual()")
    state = (value or {}).get("state") if isinstance(value, dict) else None
    return state if isinstance(state, dict) else {}


def _hud(page: PageSession) -> dict:
    value = page.evaluate("__gwqa.hud()")
    return value if isinstance(value, dict) else {}


def _title(page: PageSession) -> dict:
    value = page.evaluate("__gwqa.titleInfo()")
    return value if isinstance(value, dict) else {}


def _rig(page: PageSession) -> dict:
    value = page.evaluate("__gwqa.rig()")
    return value if isinstance(value, dict) else {}


def _interactables(page: PageSession) -> dict:
    value = page.evaluate("__gwqa.interactables()")
    return value if isinstance(value, dict) else {}


def _target(page: PageSession, target_type: str) -> dict | None:
    value = page.evaluate(f"__gwqa.targetList({json.dumps(target_type)})")
    if isinstance(value, list) and value:
        return value[0]
    return None


def _install_helpers(page: PageSession) -> bool:
    try:
        if not page.evaluate(base.HELPERS_JS):
            return False
        return bool(page.evaluate(V07_HELPERS_JS))
    except Exception:
        return False


def _open_page(page: PageSession, url: str, inject_js: str | None = None) -> bool:
    if inject_js:
        page.cdp.call("Page.addScriptToEvaluateOnNewDocument", {"source": inject_js})
    page.cdp.phase = "load"
    if not page.navigate(url):
        return False
    page.bring_to_front()
    if not _install_helpers(page):
        return False
    page.pump(0.35)
    return True


def _reload_helpers(page: PageSession, url: str) -> bool:
    page.cdp.phase = "reload"
    if not page.navigate(url):
        return False
    page.bring_to_front()
    return _install_helpers(page)


def _active_sensitivity(page: PageSession) -> tuple[float, bool]:
    lock = _lock(page)
    tuning = page.evaluate("__gwqa.tuning()") or {}
    look = ((tuning.get("layout") or {}).get("look") or {}) if isinstance(tuning, dict) else {}
    raw = bool(lock.get("rawMode"))
    fallback = float(look.get("rawSensitivity") if raw else look.get("sensitivity"))
    if not fallback:
        fallback = EXPECTED_LOOK["rawSensitivity" if raw else "sensitivity"]
    return float(fallback), raw


def _dispatch_look(page: PageSession, dx: float, dy: float) -> None:
    """Dispatch a look delta in <=300 px events so the v0.7 spike filter accepts it."""
    steps = max(1, int(math.ceil(max(abs(dx), abs(dy)) / MAX_LOOK_STEP_PX)))
    for _ in range(steps):
        page.relative_mouse(dx / steps, dy / steps)
        page.wait_frames(0.07)


def _set_look(page: PageSession, target_yaw: float, target_pitch: float,
              tolerance: float = 0.018, attempts: int = 12) -> bool:
    for _ in range(attempts):
        player = _player(page)
        if not player:
            return False
        delta_yaw = _wrap_angle(target_yaw - float(player.get("yaw", 0.0)))
        delta_pitch = target_pitch - float(player.get("pitch", 0.0))
        if abs(delta_yaw) <= tolerance and abs(delta_pitch) <= tolerance:
            return True
        sensitivity, _raw = _active_sensitivity(page)
        _dispatch_look(page, -delta_yaw / sensitivity, -delta_pitch / sensitivity)
        page.wait_frames(0.04)
    player = _player(page)
    if not player:
        return False
    return (abs(_wrap_angle(target_yaw - float(player.get("yaw", 0.0)))) <= tolerance * 3
            and abs(target_pitch - float(player.get("pitch", 0.0))) <= tolerance * 3)


def _aim_world(page: PageSession, point, tolerance: float = 0.014,
               allow_override: bool = True) -> bool:
    if not point:
        return False
    camera = _camera(page)
    if not camera:
        return False
    eye = (float(camera[0]), float(camera[1]), float(camera[2]))
    dx = float(point[0]) - eye[0]
    dy = float(point[1]) - eye[1]
    dz = float(point[2]) - eye[2]
    distance = math.sqrt(dx * dx + dy * dy + dz * dz)
    if distance < 1e-6:
        return False
    yaw = math.atan2(-dx, -dz)
    pitch = math.asin(max(-1.0, min(1.0, dy / distance)))
    if _set_look(page, yaw, pitch, tolerance=tolerance):
        page.wait_frames(0.12)
        return True
    if allow_override:
        ok = base.aim_override(page, [float(point[0]), float(point[1]), float(point[2])])
        page.wait_frames(0.12)
        return bool(ok)
    return False


def _walk_to(page: PageSession, target_x: float, target_z: float,
             stop_distance: float = 1.15, max_seconds: float = 14.0,
             allow_override: bool = True) -> list[float]:
    """Walk to an XZ point with real WASD keys, turning with the real look path."""
    started = time.monotonic()
    stuck = 0
    last = _player(page)
    while time.monotonic() - started < max_seconds:
        player = _player(page)
        px = float(player.get("x", 0.0))
        pz = float(player.get("z", 0.0))
        distance = math.hypot(target_x - px, target_z - pz)
        if distance <= stop_distance:
            return [px, pz]
        yaw = math.atan2(-(target_x - px), -(target_z - pz))
        aimed = _set_look(page, yaw, -0.06, tolerance=0.06, attempts=4)
        if not aimed and allow_override:
            camera = _camera(page)
            if camera:
                base.aim_override(page, [target_x, float(camera[1]) - 0.3, target_z])
        step_ms = int(min(650, max(140, (distance - stop_distance) / float(EXPECTED_PLAYER["speed"]) * 1000)))
        page.hold_key("KeyW", step_ms)
        page.wait_frames(0.05)
        now = _player(page)
        moved = math.hypot(float(now.get("x", 0.0)) - last.get("x", px),
                           float(now.get("z", 0.0)) - last.get("z", pz))
        last = now
        if moved < 0.06:
            stuck += 1
        else:
            stuck = 0
        if stuck >= 3:
            return [float(now.get("x", 0.0)), float(now.get("z", 0.0))]
    player = _player(page)
    return [float(player.get("x", 0.0)), float(player.get("z", 0.0))]


def _wait_prompt(page: PageSession, expected: str | None = None, timeout: float = 3.0):
    if expected is None:
        return page.wait_until("(() => { const p = __gwqa.prompt(); return p || null; })()",
                               timeout, drive_frames=True)
    expression = ("(() => { const p = __gwqa.prompt();"
                  f" return p === {json.dumps(expected)} ? p : null; }})()")
    return page.wait_until(expression, timeout, drive_frames=True)


def _click(page: PageSession, button: str = "left") -> None:
    page.mouse_press(button)
    page.mouse_release(button)


def _wait_idle(page: PageSession, timeout: float = 6.0) -> bool:
    return bool(page.wait_until(
        "(() => { const b = __gwqa.busy(); return b === null || b === false ? true : null; })()",
        timeout, drive_frames=True))


def _wait_hit(page: PageSession, target_type: str, timeout: float = 3.0,
              tolerance: float = 0.014):
    """Aim at the first interactable of a type until the real raycast hits it."""
    target = _target(page, target_type)
    if not target or not target.get("pos"):
        return None, None
    point = target["pos"]
    for _ in range(5):
        _aim_world(page, point, tolerance=tolerance)
        page.wait_frames(0.12)
        hit = page.evaluate("__gwqa.hit()")
        if isinstance(hit, dict) and hit.get("type") == target_type:
            return hit, page.evaluate("__gwqa.prompt()")
    return page.evaluate("__gwqa.hit()"), page.evaluate("__gwqa.prompt()")


def _skip_checks(report: ScenarioReport, check_ids, reason: str) -> None:
    for check_id in check_ids:
        report.skip(check_id, reason)


def _save_shot_clip(page: PageSession, path: Path, report: ScenarioReport,
                    x: float, y: float, width: float, height: float,
                    scale: float = 4.0, label: str = "clip") -> dict:
    """Capture a zoomed viewport crop (e.g. dot-crosshair evidence) via CDP."""
    try:
        page.bring_to_front()
        result = page.cdp.call(
            "Page.captureScreenshot",
            {"format": "png", "fromSurface": True,
             "clip": {"x": x, "y": y, "width": width, "height": height, "scale": scale}},
            timeout=60,
        )
        data = base64.b64decode(result["data"])
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        report.add(f"screenshot.{path.stem}", "pass", f"{_relative(path)} ({len(data):,} bytes)")
        return {"path": _relative(path), "bytes": len(data)}
    except Exception as exc:
        report.add(f"screenshot.{path.stem}", "fail", f"screenshot failed: {exc}")
        return {"path": _relative(path), "bytes": 0}


def _px(value) -> float | None:
    match = re.match(r"^(-?[\d.]+)px$", str(value or ""))
    return float(match.group(1)) if match else None


def _pick_crate_index(page: PageSession, tier: int = 0, row: int = 0,
                      col: int = 2) -> int | None:
    """Return a cell index matching (tier,row,col), else the first exposed crate."""
    cells = page.evaluate("__gwqa.pileCells()") or []
    for cell in cells:
        if not isinstance(cell, dict):
            continue
        if (cell.get("t") == tier and cell.get("r") == row and cell.get("c") == col
                and isinstance(cell.get("i"), int)):
            return int(cell["i"])
    exposed = page.evaluate("__gwqa.exposedIndices()") or []
    if exposed and isinstance(exposed[0], int):
        return int(exposed[0])
    return None


def _crate_pos(page: PageSession, index: int):
    return page.evaluate(f"__gwqa.crateCellPos({int(index)})")


def _aim_hit(page: PageSession, point, expected_type: str,
             tolerance: float = 0.012, attempts: int = 7) -> dict | None:
    """Aim at a world point and keep retrying until the crosshair hits a target type."""
    if not point:
        return None
    hit = None
    for _ in range(attempts):
        _aim_world(page, point, tolerance=tolerance)
        page.wait_frames(0.12)
        hit = page.evaluate("__gwqa.hit()")
        if isinstance(hit, dict) and hit.get("type") == expected_type:
            return hit
    return hit if isinstance(hit, dict) else None


def _target_pos(page: PageSession, target_type: str):
    target = _target(page, target_type)
    return target.get("pos") if target else None


def _numeric_changes(before: dict, after: dict) -> dict:
    changes = {}
    for key, value in (before or {}).items():
        new = (after or {}).get(key)
        if isinstance(value, (int, float)) and not isinstance(value, bool) \
                and isinstance(new, (int, float)) and not isinstance(new, bool):
            delta = new - value
            if abs(delta) > 1e-9:
                changes[key] = delta
    return changes


_TRANSITIONAL_RUN = False
# Boot-level errors that are an expected integration gap on pre-integration
# snapshots (missing API in a not-yet-integrated layer).  They are recorded in
# the report as expected_transitional entries instead of page failures, and only
# when the harness runs with --transitional.
TRANSITIONAL_BOOT_GAP_PATTERNS = (
    "objects.spawnGolden is not a function",
    "SETTLE_CAP_MS is not defined",
    "SETTLE_MAX_MS is not defined",
)


def _console_finish(report: ScenarioReport, prefix: str, page: PageSession,
                    event_start: int) -> None:
    try:
        page.pump(0.3)
    except Exception:
        pass
    console = classify_events(page.cdp.events[event_start:])
    if _TRANSITIONAL_RUN:
        expected = []
        remaining = []
        for item in console.get("errors") or []:
            item_text = str(item.get("text") or "")
            if any(pattern in item_text for pattern in TRANSITIONAL_BOOT_GAP_PATTERNS):
                expected.append(item)
            else:
                remaining.append(item)
        console["errors"] = remaining
        if expected:
            console["expected_transitional"] = expected
    report.console = console
    add_console_checks(report, prefix, report.console)


def _resource_entries(page: PageSession):
    value = page.evaluate("performance.getEntriesByType('resource').map((e) => e.name)")
    return value if isinstance(value, list) else []


def _check_v07_api(report: ScenarioReport, page: PageSession, required: dict,
                   transitional: bool, prefix: str) -> dict | None:
    """Gate a suite on the v0.7 API surface; returns the build profile or None."""
    profile = page.evaluate("__gwqa.buildProfile()")
    if not isinstance(profile, dict):
        report.add(f"{prefix}.api", "fail", "buildProfile() probe unavailable")
        return None
    missing = [name for name, ok in required.items() if not ok(profile)]
    if missing:
        detail = "v0.7 API missing for " + prefix + ": " + ", ".join(missing)
        if transitional:
            report.skip(f"{prefix}.api", detail + " (transitional build: not asserted)")
        else:
            report.add(f"{prefix}.api", "fail", detail)
        return None
    report.add(f"{prefix}.api", "pass", "required v0.7 API present")
    return profile


# ---------------------------------------------------------------------------
# Scenario: boot (title screen, facts, credits, layout 1280x720, fps)
# ---------------------------------------------------------------------------
def run_boot_scenario(browser: Browser, build_uri: str, out_dir: Path,
                      fps_seconds: float) -> ScenarioReport:
    report = ScenarioReport("boot")
    report.url = build_uri + "?qa=1"
    page = PageSession(browser, "boot")
    event_start = len(page.cdp.events)
    try:
        loaded = _open_page(page, report.url)
        report.add("boot.load", "pass" if loaded else "fail",
                   "document complete, GW.app + ?qa=1 helpers ready" if loaded
                   else "load/ready timeout (document.readyState, GW.app or helpers)")
        if not loaded:
            return report
        app = base.snapshot_app(page) or {}
        ui = base.snapshot_ui(page) or {}
        title = _title(page)
        facts = page.evaluate("__gwqa.facts()") or {}
        viewport = page.evaluate("__gwqa.viewport()") or {}
        fit = page.evaluate("__gwqa.titleFit()") or {}
        end = page.evaluate("__gwqa.endInfo()") or {}
        end_fit = page.evaluate("__gwqa.endFit()") or {}

        report.environment = {
            "renderer": page.evaluate("__gwqa.renderer()"),
            "titleFingerprint": page.evaluate("__gwqa.domFingerprint()"),
        }

        report.add("boot.ready_state",
                   "pass" if page.evaluate("document.readyState") == "complete" else "fail",
                   f"readyState={page.evaluate('document.readyState')}")
        report.add("boot.game_ready", "pass" if app.get("renderer") else "fail",
                   "GW.app renderer created" if app.get("renderer") else "GW.app.renderer is null")
        report.add("boot.webgl_overlay_hidden", "pass" if title.get("webglHidden") else "fail",
                   "no WebGL failure overlay" if title.get("webglHidden")
                   else "webgl-screen visible: WebGL unavailable")
        report.add("boot.qa_gate_exposed", "pass" if app.get("qa") else "fail",
                   "GW.app.qa exposed on ?qa=1 page" if app.get("qa")
                   else "GW.app.qa missing on ?qa=1 page")
        report.add("boot.document_title",
                   "pass" if "The Golden Wrapper" in str(page.evaluate("document.title")) else "fail",
                   f"document.title={page.evaluate('document.title')!r}")

        # -- title overlay --------------------------------------------------
        report.add("boot.title_visible", "pass" if not title.get("titleHidden") else "fail",
                   "title overlay visible")
        report.add("boot.title_name",
                   "pass" if title.get("name") == "THE GOLDEN WRAPPER" else "fail",
                   f"title name={title.get('name')!r}")
        report.add("boot.title_subtitle",
                   "pass" if "Winter Concert" in str(title.get("subtitle") or "") else "fail",
                   f"title subtitle={title.get('subtitle')!r}")

        dom_facts = (facts.get("dom") or {}) if isinstance(facts, dict) else {}
        bad_dom = []
        for fact_id, key, value in EXPECTED_FACTS:
            actual = dom_facts.get(key)
            if actual != value:
                bad_dom.append(f"{fact_id} expected {value!r} got {actual!r}")
        report.add("boot.title_facts_dom", "pass" if not bad_dom else "fail",
                   "F1-F5 rendered verbatim on the title screen" if not bad_dom else " | ".join(bad_dom))
        copy_facts = (facts.get("copy") or {}) if isinstance(facts, dict) else {}
        bad_copy = []
        for fact_id, key, value in EXPECTED_FACTS:
            actual = copy_facts.get(key) if isinstance(copy_facts, dict) else None
            if actual != value:
                bad_copy.append(f"{fact_id} copy={actual!r}")
        report.add("boot.title_facts_copy", "pass" if not bad_copy else "fail",
                   "COPY.facts matches F1-F5" if not bad_copy else " | ".join(bad_copy))

        controls = title.get("controls") or ""
        controls_ok = controls == EXPECTED_TITLE_CONTROLS
        report.add("boot.title_controls", "pass" if controls_ok else "fail",
                   f"controls={controls!r} (expected {EXPECTED_TITLE_CONTROLS!r})")

        end_facts = end.get("facts") or {}
        missing_end_facts = [f"{fid}:{value}" for fid, key, value in EXPECTED_FACTS
                             if end_facts.get(key) != value]
        report.add("boot.ending_facts_dom", "pass" if not missing_end_facts else "fail",
                   "F1-F5 present verbatim on the ending screen DOM" if not missing_end_facts
                   else "missing: " + ", ".join(missing_end_facts))

        credits = end.get("credits") or {}
        credits_blob = " ".join(str(value or "") for value in credits.values())
        credits_text = (end.get("text") or "") + " " + credits_blob
        missing_credits = [token for token in TITLE_CREDITS_EXPECTED if token not in credits_text]
        report.add("boot.ending_credits_dom", "pass" if not missing_credits else "fail",
                   "ending credits include three.js r158/MIT/primitives/no-copyright/fonts/AI tools/designer"
                   if not missing_credits else "missing: " + ", ".join(missing_credits))

        report.add("boot.play_button",
                   "pass" if title.get("playRect") and not ((ui.get("play") or {}).get("hidden")) else "fail",
                   f"PLAY rect={title.get('playRect')}")
        report.add("boot.demo_button",
                   "pass" if title.get("demoRect") and not ((ui.get("demo") or {}).get("hidden")) else "fail",
                   f"DEMO rect={title.get('demoRect')}")
        report.add("boot.continue_hidden_fresh", "pass" if title.get("continueHidden") else "fail",
                   "CONTINUE hidden on a fresh profile (no save)")
        report.add("boot.hud_hidden_title", "pass" if title.get("hudHidden") else "fail",
                   "in-game HUD hidden on the title screen")
        report.add("boot.pause_hidden_title", "pass" if title.get("pauseHidden") else "fail",
                   "pause overlay hidden on the title screen")

        # -- 1280x720 layout -------------------------------------------------
        inner = viewport.get("inner") or [0, 0]
        de_client = viewport.get("deClient") or [0, 0]
        de_scroll = viewport.get("deScroll") or [0, 0]
        body_scroll = viewport.get("bodyScroll") or [0, 0]
        canvas_rect = viewport.get("canvasRect") or [0, 0, 0, 0]
        report.add("boot.viewport_1280x720",
                   "pass" if inner == [VIEWPORT_WIDTH, VIEWPORT_HEIGHT] else "fail",
                   f"inner={inner}, devicePixelRatio={viewport.get('dpr')}")
        no_scroll = de_scroll == de_client and body_scroll[0] <= inner[0] and body_scroll[1] <= inner[1]
        report.add("boot.no_scrollbars", "pass" if no_scroll else "fail",
                   f"documentElement client={de_client} scroll={de_scroll}, body scroll={body_scroll}")
        canvas_ok = (abs(canvas_rect[0]) < 0.5 and abs(canvas_rect[1]) < 0.5
                     and abs(canvas_rect[2] - VIEWPORT_WIDTH) < 0.5
                     and abs(canvas_rect[3] - VIEWPORT_HEIGHT) < 0.5)
        report.add("boot.canvas_fills_window", "pass" if canvas_ok else "fail",
                   f"canvas rect={canvas_rect}, drawing buffer={viewport.get('canvasSize')}")

        screen = fit.get("screen") or [0, 0, 0, 0]
        grid = fit.get("grid")
        screen_scroll = fit.get("screenScroll") or [0, 0]
        screen_client = fit.get("screenClient") or [0, 0]
        title_fits = (
            screen[0] <= 0.5 and screen[1] <= 0.5
            and screen[2] >= VIEWPORT_WIDTH - 0.5 and screen[3] >= VIEWPORT_HEIGHT - 0.5
            and screen_scroll[0] <= screen_client[0] + 1 and screen_scroll[1] <= screen_client[1] + 1
            and (grid is None or (grid[0] >= -0.5 and grid[1] >= -0.5
                                  and grid[2] <= VIEWPORT_WIDTH + 0.5 and grid[3] <= VIEWPORT_HEIGHT + 0.5))
        )
        report.add("boot.title_fits_1280x720", "pass" if title_fits else "fail",
                   f"title-screen scroll={screen_scroll} client={screen_client}, grid={grid}")

        report.fps["title"] = _measure_fps(page, fps_seconds)
        _add_fps_check(report, "boot.fps_title", report.fps["title"],
                       "title screen (scene renders behind the overlay)")
        report.screenshots.append({**_save_shot(page, out_dir / f"v07-title-{browser.name}.png", report),
                                   "label": "v07-title"})

        # -- integrity: no runtime network / console noise -------------------
        resources = _resource_entries(page)
        report.add("boot.no_resource_entries", "pass" if not resources else "fail",
                   f"resource timing entries={resources}")
        report.add("boot.end_screen_hidden", "pass" if title.get("endHidden") else "fail",
                   f"end screen hidden on title; endFit.screenHidden={end_fit.get('screenHidden')}")
        report.add("boot.no_buttons_in_hud",
                   "pass" if int((page.evaluate("__gwqa.domButtons()") or {}).get("hud", -1)) == 0 else "fail",
                   f"buttons: {page.evaluate('__gwqa.domButtons()')}")
    except Exception:
        report.add("boot.harness_error", "fail", traceback.format_exc(limit=6))
    finally:
        _console_finish(report, "boot", page, event_start)
        page.close()
    return report


# ---------------------------------------------------------------------------
# Scenario: gating (no ?qa=1 -> helpers absent, markup identical)
# ---------------------------------------------------------------------------
GATING_PROBE_V07 = r"""
(() => {
  const root = document.getElementById('game-root');
  const title = document.getElementById('title-screen');
  return {
    qaApi: typeof (window.GW && window.GW.app && window.GW.app.qa),
    helperInstalled: !!window.__gwqa,
    rootChildren: root ? root.children.length : -1,
    bodyChildren: document.body ? document.body.children.length : -1,
    titleText: title ? (title.textContent || '').replace(/\s+/g, ' ').trim() : '',
    titleVisible: title ? !title.hidden : false,
    qaMarkers: document.querySelectorAll('[data-qa], [id^="qa-"], [class*="qa-"]').length,
    readyState: document.readyState,
    hasSceneQA: !!(window.GW && window.GW.world && typeof window.GW.world.getSceneQA === 'function'),
  };
})()
"""


def run_gating_scenario_v07(browser: Browser, build_uri: str,
                            normal_fingerprint: dict | None) -> ScenarioReport:
    report = ScenarioReport("gating")
    report.url = build_uri
    page = PageSession(browser, "gating")
    event_start = len(page.cdp.events)
    try:
        page.cdp.phase = "load"
        loaded = page.navigate(build_uri)
        report.add("gating.load", "pass" if loaded else "fail",
                   "plain page (no ?qa=1) loaded" if loaded else "load timeout without ?qa=1")
        if not loaded:
            return report
        page.pump(0.4)
        probe = page.evaluate(GATING_PROBE_V07) or {}
        report.add("gating.qa_api_absent", "pass" if probe.get("qaApi") == "undefined" else "fail",
                   f"typeof GW.app.qa={probe.get('qaApi')!r} without ?qa=1")
        report.add("gating.helpers_absent", "pass" if not probe.get("helperInstalled") else "fail",
                   f"window.__gwqa installed={probe.get('helperInstalled')} on a plain page")
        report.add("gating.title_visible", "pass" if probe.get("titleVisible") else "fail",
                   "title screen visible without ?qa=1")
        report.add("gating.no_qa_dom", "pass" if probe.get("qaMarkers") == 0 else "fail",
                   f"qa DOM markers={probe.get('qaMarkers')}")
        if normal_fingerprint:
            same = (probe.get("rootChildren") == normal_fingerprint.get("rootChildren")
                    and probe.get("bodyChildren") == normal_fingerprint.get("bodyChildren")
                    and probe.get("titleText") == normal_fingerprint.get("titleText"))
            report.add("gating.markup_identical_to_qa_page", "pass" if same else "fail",
                       f"q=1 fingerprint={_truncate(normal_fingerprint, 400)} | plain={_truncate(probe, 400)}")
        else:
            report.skip("gating.markup_identical_to_qa_page", "boot-scenario fingerprint unavailable")
        resources = _resource_entries(page)
        report.add("gating.no_resource_entries", "pass" if not resources else "fail",
                   f"resource timing entries={resources}")
    except Exception:
        report.add("gating.harness_error", "fail", traceback.format_exc(limit=6))
    finally:
        _console_finish(report, "gating", page, event_start)
        page.close()
    return report


# ---------------------------------------------------------------------------
# Scenario: pointer lock / input hardening
# ---------------------------------------------------------------------------
PLAIN_LOOK_CHECK_IDS = (
    "input.spike_filter", "input.look.sensitivity", "input.look.pitch_clamp",
    "input.look.turn360",
)
INPUT_CHECK_IDS = (
    "input.play_click", "input.enters_game", "input.lock.acquired",
    "input.lock.target_canvas", "input.lock.request_once", "input.lock.raw_mode",
    "input.lock.lock_loss_zero", "input.diag.fields_present",
    "input.cursor_hidden_locked", "input.settle.spawn_orientation",
    "input.look.sensitivity_values", "input.qe_rf_inactive_when_locked",
    "input.actions_no_repeat_requests",
    "input.pause.lock_loss", "input.pause.resume", "input.pause.resume_request_once",
    "input.pause.cursor_restored", "input.diag.panel_hidden_without_flag",
    "input.diag.panel_visible_with_flag", "input.diag.contents",
    "input.plain.load", "input.plain.mode", "input.plain.request_once", "input.plain.settle",
    "input.spike_filter", "input.look.sensitivity", "input.look.pitch_clamp",
    "input.look.turn360",
)


def run_input_scenario(browser: Browser, build_uri: str, out_dir: Path,
                       fps_seconds: float, transitional: bool) -> ScenarioReport:
    report = ScenarioReport("input")
    report.url = build_uri + "?qa=1"
    page = PageSession(browser, "input")
    event_start = len(page.cdp.events)
    try:
        loaded = _open_page(page, report.url)
        report.add("input.load", "pass" if loaded else "fail",
                   "build loaded with ?qa=1" if loaded else "load/helpers timeout")
        if not loaded:
            return report
        profile = page.evaluate("__gwqa.buildProfile()") or {}
        lock_probe = profile.get("lockState") or {}
        v07_input = (bool(profile.get("hasDiag"))
                     and isinstance(lock_probe, dict)
                     and "rawMode" in lock_probe and "requestCount" in lock_probe)
        if not v07_input:
            if transitional:
                _skip_checks(report, INPUT_CHECK_IDS,
                             "transitional build: input.js v0.7 getLockState()/getDiag() fields "
                             "not integrated yet; pointer-lock hardening not asserted")
            else:
                report.add("input.v07_api", "fail",
                           "input.js missing v0.7 getLockState()/getDiag() fields: "
                           + _truncate(profile, 800))
            return report
        report.add("input.v07_api", "pass",
                   "getLockState()/getDiag() expose rawMode/requestCount/lockLossCount/spikeDrops/targetId")

        title = _title(page)
        play_rect = title.get("playRect")
        if play_rect:
            report.add("input.play_click", "pass",
                       _click_center(page, play_rect) + " (trusted CDP mouse click)")
        else:
            report.add("input.play_click", "fail", "PLAY button rect unavailable")
        entered = page.wait_until("!!(window.GW && GW.app && GW.app.playing)", 8, drive_frames=True)
        lock_wait = page.wait_until(
            "(() => { const l = __gwqa.lock(); return (l.isLocked || l.isFallback) ? l : null; })()",
            8, drive_frames=True)
        page.wait_frames(0.25)
        lock = _lock(page)
        report.add("input.enters_game", "pass" if entered else "fail",
                   "GW.app.playing=true" if entered else "GW.app.playing never became true after PLAY")
        locked = bool(lock.get("isLocked"))
        fallback = bool(lock.get("isFallback"))
        report.add("input.lock.acquired", "pass" if locked else "fail",
                   f"locked={locked}, fallback={fallback}, pointerLockId={lock.get('pointerLockId')!r}, "
                   f"rawMode={lock.get('rawMode')}, requestCount={lock.get('requestCount')}, "
                   f"lastError={lock.get('lastError')!r}")
        report.add("input.lock.target_canvas",
                   "pass" if lock.get("pointerLockId") == "game-canvas" else "fail",
                   f"document.pointerLockElement={lock.get('pointerLockId')!r} (expected 'game-canvas')")
        raw = bool(lock.get("rawMode"))
        requests = lock.get("requestCount")
        request_ok = (isinstance(requests, int)
                      and (requests == 1 if raw else requests <= 2))
        report.add("input.lock.request_once", "pass" if request_ok else "fail",
                   f"requestCount={requests}, rawMode={raw}, lastError={lock.get('lastError')!r} "
                   f"(expected 1 when rawMode, <=2 when raw unavailable)")
        report.add("input.lock.raw_mode", "pass" if raw else "fail",
                   f"unadjustedMovement raw mode active={raw}, lastError={lock.get('lastError')!r}")
        loss = lock.get("lockLossCount")
        report.add("input.lock.lock_loss_zero",
                   "pass" if loss in (0, None) else "fail",
                   f"lockLossCount={loss} after initial lock")
        state_fields = lock.get("state") or {}
        diag_fields = lock.get("diag") or {}
        wanted_fields = ("rawMode", "requestCount", "lockLossCount", "spikeDrops", "lastError", "targetId")
        missing_state = [name for name in wanted_fields if name not in state_fields]
        missing_diag = [name for name in wanted_fields if name not in diag_fields]
        first_deltas = diag_fields.get("firstDeltas", "missing")
        report.add("input.diag.fields_present",
                   "pass" if (not missing_state or not missing_diag) else "fail",
                   f"getLockState missing={missing_state}, getDiag missing={missing_diag}, "
                   f"firstDeltas type={type(first_deltas).__name__}")

        cursor_hidden = bool(lock.get("bodyLocked")) and (
            lock.get("bodyCursor") == "none" or lock.get("canvasCursor") == "none")
        report.add("input.cursor_hidden_locked", "pass" if cursor_hidden else "fail",
                   f"body.is-locked={lock.get('bodyLocked')}, body cursor={lock.get('bodyCursor')!r}, "
                   f"canvas cursor={lock.get('canvasCursor')!r}")

        # -- settle guard: lock-time cursor warp must not move the view ------
        # A headed browser cursor warp on lock acquisition can arrive as a burst
        # of small mousemove deltas; the view must stay at the spawn orientation
        # for 1.2 s with no user input.  Three PLAY runs catch intermittent warps.
        page.relative_mouse(0, 0)
        page.wait_frames(0.2)
        settle_runs = []
        for run_index in range(3):
            if run_index > 0:
                page.cdp.phase = f"settle-{run_index}"
                if not _reload_helpers(page, report.url):
                    settle_runs.append({"run": run_index, "error": "reload failed"})
                    break
                _click_center(page, _title(page).get("playRect") or [0, 0, 0, 0])
                page.wait_until("!!(window.GW && GW.app && GW.app.playing)", 8, drive_frames=True)
                page.wait_until(
                    "(() => { const l = __gwqa.lock(); return (l.isLocked || l.isFallback) ? l : null; })()",
                    8, drive_frames=True)
            page.wait_frames(1.2)  # no input at all: any look change is a browser warp
            player = _player(page)
            lock_now = _lock(page)
            lock_state_now = lock_now.get("state") or {}
            diag_now = lock_now.get("diag") or {}
            settle_runs.append({
                "run": run_index,
                "yaw": player.get("yaw"),
                "pitch": player.get("pitch"),
                "locked": lock_now.get("isLocked"),
                "graceDrops": lock_state_now.get("graceDrops"),
                "spikeDrops": lock_now.get("spikeDrops"),
                "moveCount": diag_now.get("moveCount"),
                "firstDeltas": diag_now.get("firstDeltas"),
            })
        spawn_ok = all(
            "error" not in run
            and isinstance(run.get("yaw"), (int, float))
            and abs(_wrap_angle(float(run["yaw"]) - math.pi)) <= 0.03
            and isinstance(run.get("pitch"), (int, float))
            and abs(float(run["pitch"]) + 0.08) <= 0.02
            for run in settle_runs)
        settle_ok = bool(settle_runs) and all("error" not in run for run in settle_runs) and spawn_ok
        report.add("input.settle.spawn_orientation", "pass" if settle_ok else "fail",
                   f"3 PLAY runs, 1.2s no input each: {_truncate(settle_runs, 900)} "
                   f"(yaw must stay PI, pitch -0.08; a lock-time warp jump is a real defect)")
        report.environment["settleRuns"] = settle_runs

        tuning = page.evaluate("__gwqa.tuning()") or {}
        look_tuning = ((tuning.get("layout") or {}).get("look") or {}) if isinstance(tuning, dict) else {}
        look_mismatch = [
            f"{key}={look_tuning.get(key)!r} (expected {value!r})"
            for key, value in EXPECTED_LOOK.items()
            if not isinstance(look_tuning.get(key), (int, float))
            or abs(float(look_tuning[key]) - value) > 1e-9
        ]
        report.add("input.look.sensitivity_values", "pass" if not look_mismatch else "fail",
                   f"look tuning={_truncate(look_tuning, 600)}, mismatches={look_mismatch}")
        page.relative_mouse(0, 0)
        page.wait_frames(0.15)

        # -- Q/E/R/F must be inert while locked -------------------------------
        before_qe = _player(page)
        page.hold_key("KeyE", 400)
        page.wait_frames(0.1)
        after_qe = _player(page)
        qe_delta = abs(_wrap_angle(float(after_qe.get("yaw", 0.0)) - float(before_qe.get("yaw", 0.0))))
        report.add("input.qe_rf_inactive_when_locked", "pass" if qe_delta <= 0.02 else "fail",
                   f"E 400ms while pointer-locked -> dyaw={qe_delta:.4f} rad (keyboard fallback keys "
                   f"must be inert while locked)")

        # -- ordinary action clicks must not request pointer lock again -------
        requests_before_actions = _lock(page).get("requestCount")
        for _ in range(3):
            _click(page, "left")
            page.wait_frames(0.06)
        for _ in range(2):
            _click(page, "right")
            page.wait_frames(0.06)
        page.wait_frames(0.3)
        lock_actions = _lock(page)
        requests_after_actions = lock_actions.get("requestCount")
        actions_ok = (requests_before_actions == requests_after_actions
                      and bool(lock_actions.get("isLocked")))
        report.add("input.actions_no_repeat_requests", "pass" if actions_ok else "fail",
                   f"requestCount {requests_before_actions} -> {requests_after_actions} after 5 ordinary "
                   f"action clicks; still locked={lock_actions.get('isLocked')}")

        # -- lock loss -> pause overlay; cursor restored ----------------------
        pause_ready = page.evaluate(
            "(() => { if (document.pointerLockElement) { document.exitPointerLock(); return true; }"
            " return false; })()")
        paused = page.wait_until("!!(window.GW && GW.app && GW.app.paused)", 5, drive_frames=True)
        ui_pause = base.snapshot_ui(page) or {}
        pause_visible = not bool((ui_pause.get("pause") or {}).get("hidden"))
        lock_loss = _lock(page)
        loss_count = lock_loss.get("lockLossCount")
        loss_ok = paused and pause_visible and (loss_count in (1, None))
        report.add("input.pause.lock_loss", "pass" if loss_ok else "fail",
                   f"exitPointerLock()={pause_ready} -> paused={paused}, pauseOverlay={pause_visible}, "
                   f"lockLossCount={loss_count}")
        cursor_restored = (not bool(lock_loss.get("bodyLocked"))
                           and lock_loss.get("bodyCursor") != "none")
        report.add("input.pause.cursor_restored", "pass" if cursor_restored else "fail",
                   f"after lock loss: body.is-locked={lock_loss.get('bodyLocked')}, "
                   f"body cursor={lock_loss.get('bodyCursor')!r} (cursor must be visible)")
        report.screenshots.append({**_save_shot(page, out_dir / f"v07-pause-{browser.name}.png", report),
                                   "label": "v07-pause"})

        requests_before_resume = lock_loss.get("requestCount")
        pause_rect = _title(page).get("pauseRect")
        if pause_rect:
            _click_center(page, pause_rect)
        else:
            page.evaluate("document.getElementById('pause-screen').click()")
        resumed = page.wait_until(
            "(() => { const a = GW.app; return a && a.playing && !a.paused ? true : null; })()",
            8, drive_frames=True)
        relocked = page.wait_until(
            "(() => { const l = __gwqa.lock(); return (l.isLocked || l.isFallback) ? l : null; })()",
            8, drive_frames=True)
        lock_resumed = _lock(page)
        report.add("input.pause.resume",
                   "pass" if resumed and relocked and lock_resumed.get("isLocked") else "fail",
                   f"click pause overlay -> resumed={bool(resumed)}, relocked={bool(relocked)}, "
                   f"pointerLockId={lock_resumed.get('pointerLockId')!r}, "
                   f"lastError={lock_resumed.get('lastError')!r}")
        requests_after_resume = lock_resumed.get("requestCount")
        resume_ok = (isinstance(requests_after_resume, int)
                     and isinstance(requests_before_resume, int)
                     and requests_after_resume == requests_before_resume + 1)
        report.add("input.pause.resume_request_once", "pass" if resume_ok else "fail",
                   f"requestCount {requests_before_resume} -> {requests_after_resume} after resume "
                   f"(exactly +1)")
        # The movement-based grace/spike assertions run in the QA plain-mouse
        # phase below: headed browsers do not deliver movementX for synthetic
        # CDP mouse moves while raw pointer lock is active, while plain mode
        # exercises the same input.js filter code through the real lock path.
        page.relative_mouse(0, 0)
        page.wait_frames(0.1)

        # -- ?diag=1 overlay ---------------------------------------------------
        diag_off = page.evaluate("__gwqa.diagOverlay()") or {}
        report.add("input.diag.panel_hidden_without_flag",
                   "pass" if diag_off.get("hidden") else "fail",
                   f"diag-panel hidden without ?diag=1: hidden={diag_off.get('hidden')}")
        report.screenshots.append({**_save_shot(page, out_dir / f"v07-play-{browser.name}.png", report),
                                   "label": "v07-play"})

        page.cdp.phase = "diag"
        diag_url = build_uri + "?qa=1&diag=1"
        if _reload_helpers(page, diag_url):
            _click_center(page, _title(page).get("playRect") or [0, 0, 0, 0])
            page.wait_until("!!(window.GW && GW.app && GW.app.playing)", 8, drive_frames=True)
            page.wait_frames(1.2)
            diag_on = page.evaluate("__gwqa.diagOverlay()") or {}
            text = str(diag_on.get("text") or "")
            lines = [line for line in text.splitlines() if ":" in line]
            report.add("input.diag.panel_visible_with_flag",
                       "pass" if not diag_on.get("hidden") else "fail",
                       f"?diag=1 panel hidden={diag_on.get('hidden')}, display={diag_on.get('display')}")
            report.add("input.diag.contents",
                       "pass" if len(lines) >= 6 else "fail",
                       f"diag lines={len(lines)}: {_truncate(text, 300)}")
            report.screenshots.append(
                {**_save_shot(page, out_dir / f"v07-diag-{browser.name}.png", report), "label": "v07-diag"})
        else:
            report.add("input.diag.panel_visible_with_flag", "fail", "?diag=1 page failed to load")
            report.skip("input.diag.contents", "?diag=1 page failed to load")

        # ================= phase B: QA plain-mouse look checks ==============
        # Headed browsers do not deliver movementX for CDP synthetic mouse moves
        # while unadjustedMovement (raw) pointer lock is active, so every
        # movement-based look assertion runs against the QA-only
        # ?qa=1&mouse=plain mode (real pointer-lock path, plain request; normal
        # play stays raw).  Phase A above proves rawMode/requestCount/cursor/
        # lock target/settle/pause-resume; this phase proves sensitivity, the
        # spike filter, the +/-80 pitch clamp and the unbounded 360 turn.
        console_a = classify_events(page.cdp.events[event_start:])
        page.close()
        page = PageSession(browser, "input-plain")
        event_start = len(page.cdp.events)
        plain_loaded = _open_page(page, build_uri + "?qa=1&mouse=plain")
        report.add("input.plain.load", "pass" if plain_loaded else "fail",
                   "?qa=1&mouse=plain page loaded" if plain_loaded else "plain-mouse page load timeout")
        if plain_loaded:
            title_plain = _title(page)
            _click_center(page, title_plain.get("playRect") or [0, 0, 0, 0])
            plain_entered = page.wait_until("!!(window.GW && GW.app && GW.app.playing)", 8, drive_frames=True)
            page.wait_until(
                "(() => { const l = __gwqa.lock(); return l.isLocked ? l : null; })()",
                8, drive_frames=True)
            page.wait_frames(0.4)
            plain_lock = _lock(page)
            plain_state = plain_lock.get("state") or {}
            plain_mode_ok = (bool(plain_entered) and bool(plain_lock.get("isLocked"))
                             and plain_state.get("mode") == "plain"
                             and plain_lock.get("rawMode") is False
                             and abs(float(plain_state.get("activeSensitivity") or 0.0)
                                     - EXPECTED_LOOK["sensitivity"]) < 1e-9)
            if plain_mode_ok:
                report.add("input.plain.mode", "pass",
                           "?qa=1&mouse=plain -> mode=plain, rawMode=false, "
                           f"activeSensitivity={plain_state.get('activeSensitivity')} "
                           f"(normal ?qa=1 play stayed rawMode={lock.get('rawMode')})")
                plain_requests = plain_lock.get("requestCount")
                report.add("input.plain.request_once",
                           "pass" if isinstance(plain_requests, int) and plain_requests == 1 else "fail",
                           f"plain pointer-lock requestCount={plain_requests} (expected 1)")
                page.wait_frames(0.9)
                plain_player = _player(page)
                plain_settle_ok = (
                    abs(_wrap_angle(float(plain_player.get("yaw", 0.0)) - math.pi)) <= 0.03
                    and abs(float(plain_player.get("pitch", 0.0)) + 0.08) <= 0.02)
                report.add("input.plain.settle", "pass" if plain_settle_ok else "fail",
                           f"plain-mode spawn orientation after 0.9s: "
                           f"yaw={plain_player.get('yaw')}, pitch={plain_player.get('pitch')}")
                sensitivity, raw_plain = _active_sensitivity(page)

                # spike / warp filter
                baseline = _player(page)
                drops_before = _lock(page).get("spikeDrops")
                page.relative_mouse(1200, 0)
                page.wait_frames(0.25)
                after_spike = _player(page)
                drops_after = _lock(page).get("spikeDrops")
                spike_delta = (drops_after - drops_before
                               if isinstance(drops_after, int) and isinstance(drops_before, int) else None)
                spike_jump = abs(_wrap_angle(float(after_spike.get("yaw", 0.0))
                                             - float(baseline.get("yaw", 0.0))))
                report.add("input.spike_filter",
                           "pass" if (spike_delta == 1 and spike_jump <= 0.03) else "fail",
                           f"plain mode, single 1200px event: spikeDrops {drops_before} -> {drops_after}, "
                           f"yaw jump={spike_jump:.4f} rad (expected drop + no view change)")

                # sensitivity
                reference_yaw = float(_player(page).get("yaw", 0.0))
                reference_pitch = float(_player(page).get("pitch", 0.0))
                page.relative_mouse(200, 0)
                page.wait_frames(0.2)
                after_move = _player(page)
                yaw_delta = _wrap_angle(float(after_move.get("yaw", 0.0)) - reference_yaw)
                expected_yaw = -200.0 * sensitivity
                yaw_ok = abs(yaw_delta - expected_yaw) <= 0.03
                page.relative_mouse(0, 80)
                page.wait_frames(0.2)
                after_pitch = _player(page)
                pitch_delta = float(after_pitch.get("pitch", 0.0)) - reference_pitch
                expected_pitch = -80.0 * sensitivity
                pitch_ok = abs(pitch_delta - expected_pitch) <= 0.03
                report.add("input.look.sensitivity", "pass" if (yaw_ok and pitch_ok) else "fail",
                           f"plain mode: 200px right -> dyaw={yaw_delta:.5f} rad "
                           f"(expected {expected_yaw:.5f}); 80px down -> dpitch={pitch_delta:.5f} rad "
                           f"(expected {expected_pitch:.5f}); active sensitivity={sensitivity} "
                           f"(rawMode={raw_plain})")

                # +/-80 degree pitch clamp
                _set_look(page, math.pi, 0.0, tolerance=0.03)
                limit = math.radians(EXPECTED_LOOK["pitchLimitDeg"])
                for _ in range(12):
                    page.relative_mouse(0, 380)
                    page.wait_frames(0.06)
                pitch_over = float(_player(page).get("pitch", 0.0))
                for _ in range(12):
                    page.relative_mouse(0, -380)
                    page.wait_frames(0.06)
                pitch_under = float(_player(page).get("pitch", 0.0))
                clamp_ok = abs(pitch_over + limit) <= 0.035 and abs(pitch_under - limit) <= 0.035
                report.add("input.look.pitch_clamp", "pass" if clamp_ok else "fail",
                           f"plain mode: pitch after 12x380px down={pitch_over:.4f} rad "
                           f"(expected {-limit:.4f}); after 12x380px up={pitch_under:.4f} rad "
                           f"(expected {limit:.4f})")

                # 360 degree turn
                _set_look(page, math.pi, 0.0, tolerance=0.03)
                base_yaw = float(_player(page).get("yaw", 0.0))
                total_px = 2.0 * math.pi / sensitivity
                chunks = max(2, int(math.ceil(total_px / 280.0)))
                step_px = total_px / chunks
                samples = []
                for _ in range(chunks):
                    page.relative_mouse(step_px, 0)
                    page.wait_frames(0.07)
                    samples.append(float(_player(page).get("yaw", 0.0)))
                final_yaw = float(_player(page).get("yaw", 0.0))
                turn_back = abs(_wrap_angle(final_yaw - base_yaw))
                travelled = max(abs(_wrap_angle(sample - base_yaw)) for sample in samples) if samples else 0.0
                report.add("input.look.turn360",
                           "pass" if (turn_back <= 0.12 and travelled >= 2.0) else "fail",
                           f"plain mode: drove {total_px:.0f}px look (~360deg) in {chunks} events: "
                           f"final yaw offset={turn_back:.3f} rad, max intermediate offset="
                           f"{travelled:.3f} rad (no yaw clamp)")
                report.screenshots.append({**_save_shot(
                    page, out_dir / f"v07-play-plain-{browser.name}.png", report),
                    "label": "v07-play-plain"})
            else:
                detail = (f"?qa=1&mouse=plain not honoured: entered={bool(plain_entered)}, "
                          f"locked={plain_lock.get('isLocked')}, rawMode={plain_lock.get('rawMode')}, "
                          f"mode={plain_state.get('mode')!r}, requestCount={plain_lock.get('requestCount')}, "
                          f"lastError={plain_lock.get('lastError')!r}")
                if transitional:
                    report.skip("input.plain.mode",
                                "transitional build: QA mouse=plain mode not integrated yet; " + detail)
                else:
                    report.add("input.plain.mode", "fail", detail)
                _skip_checks(report, PLAIN_LOOK_CHECK_IDS,
                             "QA plain-mouse look checks not runnable: " + detail)
        else:
            report.add("input.plain.mode", "fail", "?qa=1&mouse=plain page failed to load")
            _skip_checks(report, PLAIN_LOOK_CHECK_IDS, "?qa=1&mouse=plain page failed to load")
        plain_console = classify_events(page.cdp.events[event_start:])
        merged = {
            "errors": (console_a.get("errors") or []) + (plain_console.get("errors") or []),
            "warnings": (console_a.get("warnings") or []) + (plain_console.get("warnings") or []),
            "environment": (console_a.get("environment") or []) + (plain_console.get("environment") or []),
            "network": (console_a.get("network") or []) + (plain_console.get("network") or []),
        }
        report.console = merged
        add_console_checks(report, "input", merged)
        report.environment["inputDebug"] = {
            "rawLock": _truncate(lock, 500),
            "settleRuns": settle_runs,
        }
    except Exception:
        report.add("input.harness_error", "fail", traceback.format_exc(limit=6))
    finally:
        try:
            if not report.console:
                _console_finish(report, "input", page, event_start)
        except Exception:
            pass
        try:
            page.close()
        except Exception:
            pass
    return report


# ---------------------------------------------------------------------------
# Scenario: forced pointer-lock failure -> keyboard fallback
# ---------------------------------------------------------------------------
FALLBACK_CHECK_IDS = (
    "fallback.play_click", "fallback.enters_game", "fallback.triggered",
    "fallback.not_locked", "fallback.hint_once", "fallback.not_paused",
    "fallback.can_control", "fallback.qe_turns", "fallback.rf_look",
    "fallback.wasd_moves", "fallback.request_count",
)


def run_fallback_scenario_v07(browser: Browser, build_uri: str, out_dir: Path,
                              transitional: bool) -> ScenarioReport:
    report = ScenarioReport("fallback")
    report.url = build_uri + "?qa=1"
    page = PageSession(browser, "fallback")
    event_start = len(page.cdp.events)
    try:
        loaded = _open_page(page, report.url, inject_js=base.FORCE_LOCK_FAILURE_JS)
        report.add("fallback.load", "pass" if loaded else "fail",
                   "build loaded with a forced requestPointerLock rejection hook" if loaded
                   else "load/helpers timeout")
        if not loaded:
            return report
        patch_error = page.evaluate("window.__qaPatchError || null")
        report.add("fallback.injection", "pass" if not patch_error else "fail",
                   "Element.prototype.requestPointerLock override installed" if not patch_error
                   else f"patch failed: {patch_error}")
        title = _title(page)
        if title.get("playRect"):
            report.add("fallback.play_click", "pass", _click_center(page, title["playRect"]))
        else:
            report.add("fallback.play_click", "fail", "PLAY button rect unavailable")
        entered = page.wait_until("!!(window.GW && GW.app && GW.app.playing)", 8, drive_frames=True)
        fallback_wait = page.wait_until(
            "(() => { const l = __gwqa.lock(); return l.isFallback ? l : null; })()",
            8, drive_frames=True)
        page.wait_frames(0.3)
        lock = _lock(page)
        forced_calls = lock.get("forcedCalls")
        report.add("fallback.enters_game", "pass" if entered else "fail",
                   f"playing={bool(entered)}")
        report.add("fallback.triggered", "pass" if lock.get("isFallback") else "fail",
                   f"isFallback={lock.get('isFallback')}, requestPointerLock calls={forced_calls}, "
                   f"requestCount={lock.get('requestCount')}, lastError={lock.get('lastError')!r}")
        report.add("fallback.not_locked", "pass" if not lock.get("isLocked") else "fail",
                   f"locked={lock.get('isLocked')}, pointerLockId={lock.get('pointerLockId')!r}")
        copy_error = page.evaluate("GW.COPY && GW.COPY.errors ? GW.COPY.errors.pointerLock : null")
        hud = _hud(page)
        hint_ok = bool(lock.get("hintShown")) and hud.get("toastVisible") and hud.get("toast") == copy_error
        report.add("fallback.hint_once", "pass" if hint_ok else "fail",
                   f"hintShown={lock.get('hintShown')}, toast={hud.get('toast')!r}, "
                   f"expected={copy_error!r}, visible={hud.get('toastVisible')}")
        report.add("fallback.not_paused", "pass" if not (base.snapshot_app(page) or {}).get("paused") else "fail",
                   f"paused={(base.snapshot_app(page) or {}).get('paused')} "
                   f"(a rejected lock must not raise the Esc pause overlay)")
        report.add("fallback.can_control", "pass" if lock.get("canControl") else "fail",
                   f"canControl={lock.get('canControl')}")

        yaw_rate = float(page.evaluate("GW.TUNING.layout.look.fallbackYawRate"))
        pitch_rate = float(page.evaluate("GW.TUNING.layout.look.fallbackPitchRate"))
        before = _player(page)
        page.hold_key("KeyE", 400)
        after_e = _player(page)
        delta_yaw = float(after_e.get("yaw", 0.0)) - float(before.get("yaw", 0.0))
        yaw_ok = abs(abs(delta_yaw) - yaw_rate * 0.4) <= 0.3 and delta_yaw < 0
        report.add("fallback.qe_turns", "pass" if yaw_ok else "fail",
                   f"E 400ms -> dyaw={delta_yaw:.3f} rad (rate={yaw_rate} rad/s)")
        page.hold_key("KeyR", 350)
        after_r = _player(page)
        delta_pitch = float(after_r.get("pitch", 0.0)) - float(after_e.get("pitch", 0.0))
        pitch_ok = abs(delta_pitch - pitch_rate * 0.35) <= 0.25
        report.add("fallback.rf_look", "pass" if pitch_ok else "fail",
                   f"R 350ms -> dpitch={delta_pitch:.3f} rad (rate={pitch_rate} rad/s)")
        page.hold_key("KeyF", 200)
        before_move = _player(page)
        page.hold_key("KeyW", 400)
        after_move = _player(page)
        moved = math.hypot(float(after_move.get("x", 0.0)) - float(before_move.get("x", 0.0)),
                           float(after_move.get("z", 0.0)) - float(before_move.get("z", 0.0)))
        report.add("fallback.wasd_moves", "pass" if moved >= 0.15 else "fail",
                   f"W 400ms moved {moved:.2f} m without pointer lock")

        request_count = lock.get("requestCount")
        if request_count is None:
            report.skip("fallback.request_count",
                        "getLockState().requestCount unavailable in this build")
        else:
            ok = isinstance(forced_calls, int) and isinstance(request_count, int) and \
                request_count == forced_calls <= 2
            report.add("fallback.request_count", "pass" if ok else "fail",
                       f"requestCount={request_count}, forced calls={forced_calls} "
                       f"(NotSupportedError -> at most 2 attempts, then keyboard fallback)")
        report.screenshots.append({**_save_shot(page, out_dir / f"v07-fallback-{browser.name}.png", report),
                                   "label": "v07-fallback"})
    except Exception:
        report.add("fallback.harness_error", "fail", traceback.format_exc(limit=6))
    finally:
        _console_finish(report, "fallback", page, event_start)
        page.close()
    return report


# ---------------------------------------------------------------------------
# Scenario: scene / visible-instance contract
# ---------------------------------------------------------------------------
SCENE_CHECK_IDS = (
    "scene.enter_game", "scene.room", "scene.bounds", "scene.table", "scene.spawn",
    "scene.window_single", "scene.window_layers", "scene.no_door_glass", "scene.no_transom",
    "scene.anchors", "scene.pile_cells", "scene.pile_occupancy", "scene.pile_instancing",
    "scene.pile_geometry", "scene.pile_total", "scene.state_init", "scene.visible_initial",
    "scene.pry_prompt", "scene.open_crate", "scene.crate_box_cap", "scene.crate_box_cap_after_take",
    "scene.multi_open", "scene.multi_open_caps", "scene.single_box_crate",
    "scene.empty_crate_fade", "scene.crate_collider_removed", "scene.crate_state_empty",
    "scene.place_box", "scene.open_table_box", "scene.chocolate_cap",
    "scene.tear_pad_targets", "scene.pad_cap", "scene.unwrap_to_tray", "scene.tray_cap",
    "scene.held_box", "scene.empty_table_box",
    "scene.instanced_caps", "scene.open_box_instance_cap", "scene.open_shell_instance_cap",
    "scene.crosshair_dot", "scene.crosshair_centred",
    "scene.mesh_budget", "scene.fps_play",
)


SCENE_RUNTIME_CHECK_IDS = (
    "scene.state_init", "scene.visible_initial", "scene.pry_prompt", "scene.open_crate",
    "scene.crate_box_cap", "scene.crate_box_cap_after_take", "scene.multi_open",
    "scene.multi_open_caps", "scene.single_box_crate",
    "scene.empty_crate_fade", "scene.crate_collider_removed", "scene.crate_state_empty",
    "scene.place_box", "scene.open_table_box", "scene.chocolate_cap",
    "scene.tear_pad_targets", "scene.pad_cap", "scene.unwrap_to_tray", "scene.tray_cap",
    "scene.held_box", "scene.empty_table_box",
    "scene.instanced_caps", "scene.open_box_instance_cap", "scene.open_shell_instance_cap",
    "scene.crosshair_dot", "scene.crosshair_centred",
    "scene.mesh_budget", "scene.fps_play",
)


def _crate_exposed_cells(cells: list, exposed: list) -> bool:
    """Initial stepped pile: exposed cells are exactly (t,r) in {(0,0),(1,1),(2,2),(3,3)}."""
    if not isinstance(cells, list) or not isinstance(exposed, list):
        return False
    tiers = {0: 0, 1: 1, 2: 2, 3: 3}
    expected = set()
    for cell in cells:
        if not isinstance(cell, dict):
            continue
        t = cell.get("t")
        if tiers.get(t) is not None and cell.get("r") == tiers[t]:
            expected.add(cell.get("i"))
    return set(exposed or []) == expected


def _scene_render_checks(report: ScenarioReport, page: PageSession, browser: Browser,
                         out_dir: Path, fps_seconds: float) -> None:
    """Dot crosshair + mesh/draw/triangle budget + in-game fps (shared scene checks)."""
    cross = page.evaluate("__gwqa.crosshair()") or {}
    dot = cross.get("dot") or {}
    dot_w = _px(dot.get("width"))
    dot_h = _px(dot.get("height"))
    before = cross.get("before") or {}
    after = cross.get("after") or {}
    no_lines = (
        (before.get("content") in (None, "none", "normal") or _px(before.get("width")) in (0.0, None))
        and (after.get("content") in (None, "none", "normal") or _px(after.get("width")) in (0.0, None))
        and int(cross.get("wideChildren", -1)) == 0)
    dot_ok = (cross.get("exists") and dot.get("exists")
              and dot_w is not None and dot_h is not None
              and 0 < dot_w <= 8 and 0 < dot_h <= 8
              and str(dot.get("backgroundColor")) not in ("rgba(0, 0, 0, 0)", "transparent")
              and cross.get("display") != "none" and no_lines)
    report.add("scene.crosshair_dot", "pass" if dot_ok else "fail",
               f"crosshair={_truncate(cross, 700)} (expected a single ~dot: no ::before/::after "
               f"lines, dot <=8px, wide children=0)")
    rect = cross.get("rect") or [0, 0, 0, 0]
    centre_ok = (abs((rect[0] + rect[2] / 2.0) - VIEWPORT_WIDTH / 2.0) <= 2.0
                 and abs((rect[1] + rect[3] / 2.0) - VIEWPORT_HEIGHT / 2.0) <= 2.0)
    report.add("scene.crosshair_centred", "pass" if centre_ok else "fail",
               f"crosshair rect={rect} centre=({rect[0] + rect[2] / 2.0:.1f},"
               f"{rect[1] + rect[3] / 2.0:.1f}) expected viewport centre "
               f"({VIEWPORT_WIDTH / 2}, {VIEWPORT_HEIGHT / 2})")
    report.screenshots.append({**_save_shot(page, out_dir / f"v07-scene-{browser.name}.png", report),
                               "label": "v07-scene"})
    if cross.get("exists"):
        centre_x = rect[0] + rect[2] / 2.0
        centre_y = rect[1] + rect[3] / 2.0
        clip = _save_shot_clip(page, out_dir / f"v07-crosshair-{browser.name}.png", report,
                               max(0.0, centre_x - 40), max(0.0, centre_y - 40),
                               80, 80, scale=6.0)
        report.screenshots.append({**clip, "label": "v07-crosshair"})

    render = page.evaluate("__gwqa.renderStats()") or {}
    info = render.get("info") or {}
    meshes = render.get("meshes", -1)
    calls = info.get("calls")
    triangles = info.get("triangles")
    budget_ok = (0 <= meshes <= 120
                 and isinstance(calls, (int, float)) and 0 < calls <= 110
                 and isinstance(triangles, (int, float)) and triangles < 50000)
    report.add("scene.mesh_budget", "pass" if budget_ok else "fail",
               f"meshes={meshes} (<=120), draw calls={calls} (<=110), "
               f"triangles={triangles} (<50,000), instanced={render.get('instancedMeshes')}, "
               f"sprites={render.get('sprites')}, points={render.get('points')}")
    report.environment["renderStats"] = _truncate(render, 600)

    report.fps["play"] = _measure_fps(page, fps_seconds)
    _add_fps_check(report, "scene.fps_play", report.fps["play"],
                   "in-game first-person view")


def _scene_direct_rig_checks(report: ScenarioReport, page: PageSession,
                             browser: Browser, out_dir: Path) -> None:
    """Direct core+rig probe for the v0.7.1 multi-open / tear-pad contract.

    Exercises the documented docs/10 API surface without relying on the new
    interaction layer: multiple simultaneously open crates, instanced open shells
    and open boxes (caps 50 / 400), crate empties, wrapped -> tear pad -> bare
    tray unwrap, held-box visual group and the instance budget.  Real-click
    interactive flow is covered by the flow/economy scenarios.
    """
    report.add("scene.direct_rig", "pass",
               "direct GW.core.pile + GW.world.rig v0.7.1 integration probe")

    def settle(seconds: float = 0.35) -> None:
        page.wait_frames(seconds)

    def v071_caps() -> dict:
        return page.evaluate("""(() => {
          const rig = GW.world.rig || {};
          const state = GW.app.state || {};
          const data = state.data || {};
          const rigState = (typeof rig.getRigState === 'function' ? rig.getRigState() : {}) || {};
          let sceneQA = {};
          try { if (GW.world && typeof GW.world.getSceneQA === 'function') sceneQA = GW.world.getSceneQA() || {}; } catch (e) {}
          const qaPile = sceneQA.pile || {};
          const pick = (obj, keys) => {
            for (const key of keys) {
              if (obj && obj[key] !== undefined && obj[key] !== null) return obj[key];
            }
            return null;
          };
          const instanced = [];
          try {
            if (GW.world && GW.world.scene) GW.world.scene.traverse((node) => {
              if (node.isInstancedMesh) instanced.push({ count: node.count, name: String(node.name || '') });
            });
          } catch (e) {}
          const types = [];
          try {
            const list = (typeof rig.getInteractables === 'function' ? rig.getInteractables() : []) || [];
            for (const mesh of list) types.push(String((mesh.userData || {}).type || ''));
          } catch (e) {}
          const pileApi = GW.core && GW.core.pile;
          let openCrates = pick(rigState, ['openCrates']);
          if (openCrates === null) openCrates = pick(qaPile, ['openCrates']);
          if (openCrates === null && pileApi && typeof pileApi.openCrates === 'function') {
            try { openCrates = pileApi.openCrates(data); } catch (e) {}
          }
          return {
            rigState: rigState,
            openCrates: openCrates,
            openShellInstances: pick(rigState, ['openShellInstances', 'openShells', 'openShell'])
              !== null ? pick(rigState, ['openShellInstances', 'openShells', 'openShell'])
              : pick(qaPile, ['openShellInstances', 'openShells', 'openShellCount']),
            openBoxInstances: pick(rigState, ['openBoxInstances', 'openBoxes'])
              !== null ? pick(rigState, ['openBoxInstances', 'openBoxes'])
              : pick(qaPile, ['openBoxInstances', 'openBoxes', 'openBoxCount']),
            pad: (() => {
              if (typeof rigState.padCount === 'number') return rigState.padCount;
              if (rigState.pad && typeof rigState.pad.wrapped === 'number') return rigState.pad.wrapped;
              if (data.tearPad && typeof data.tearPad.wrapped === 'number') return data.tearPad.wrapped;
              return null;
            })(),
            tray: (() => {
              if (typeof rigState.tray === 'number') return rigState.tray;
              if (rigState.tray && typeof rigState.tray.chocolates === 'number') return rigState.tray.chocolates;
              if (data.tray && typeof data.tray.chocolates === 'number') return data.tray.chocolates;
              return null;
            })(),
            held: (typeof rig.getHeldState === 'function') ? rig.getHeldState() : null,
            hand: data.hand ? data.hand.length : null,
            instanced,
            types,
            cratesOpened: data.cratesOpened,
            exposed: (() => {
              try { return pileApi && typeof pileApi.exposedIndices === 'function'
                ? pileApi.exposedIndices(data).length : null; } catch (e) { return null; }
            })(),
            colliders: Array.isArray(GW.world.colliders) ? GW.world.colliders.length : null,
          };
        })()""") or {}

    def count_types(caps: dict, names) -> dict:
        types = caps.get("types") or []
        return {name: types.count(name) for name in names}

    # deterministic fresh v3 state through the real core+rig API surface
    page.evaluate("""(() => {
      const state = GW.app.state;
      const data = state.data;
      const rig = GW.world.rig;
      const pile = GW.core.pile;
      data.pile = new Array(pile.cells().length).fill(8);
      data.hand = [];
      data.table = [null, null, null, null, null];
      data.openCrates = [];
      data.openTableBox = -1;
      data.tearPad = { wrapped: 0 };
      data.tray = { chocolates: 0 };
      data.cratesOpened = 0;
      data.foil = 0;
      if (GW.core.normalizeData) GW.core.normalizeData(data);
      if (rig.reset) rig.reset(state);
      if (rig.syncTable) rig.syncTable(state);
      if (rig.update) rig.update(0.016, state, []);
      return true;
    })()""")
    settle(0.5)
    caps0 = v071_caps()
    types0 = count_types(caps0, ("crate-pile", "crate-box", "chocolate", "table-box",
                                 "tear-pad", "wrapped-chocolate", "golden"))
    instanced0 = caps0.get("instanced") or []
    closed50 = any(entry.get("count") == 50 for entry in instanced0)
    report.add("scene.visible_caps_initial",
               "pass" if (types0.get("crate-pile") == 1 and closed50
                          and not caps0.get("openCrates")
                          and not caps0.get("openCrates")) else "fail",
               f"fresh v3 scene: types={types0}, instanced={_truncate(instanced0, 300)}, "
               f"openCrates={caps0.get('openCrates')}, openShellInstances="
               f"{caps0.get('openShellInstances')}, openBoxInstances={caps0.get('openBoxInstances')}, "
               f"pad={caps0.get('pad')}, tray={caps0.get('tray')}")

    # -- multiple open crates (openCrates array, instanced rendering) -------
    cells = page.evaluate("__gwqa.pileCells()") or []
    exposed = page.evaluate("__gwqa.exposedIndices()") or []
    candidates = [int(index) for index in exposed[:2]] if isinstance(exposed, list) else []
    if len(candidates) < 2:
        candidates = [int(cell["i"]) for cell in cells[:2]] if len(cells) >= 2 else []
    crate_a = candidates[0] if candidates else 0
    crate_b = candidates[1] if len(candidates) > 1 else 1
    multi = page.evaluate("""(() => {
      const state = GW.app.state;
      const data = state.data;
      const rig = GW.world.rig;
      const pile = GW.core.pile;
      const a = A_INDEX, b = B_INDEX;
      const openedA = pile.openCrate(data, a);
      const openedB = pile.openCrate(data, b);
      if (rig.openCrate) { rig.openCrate(a); rig.openCrate(b); }
      if (rig.update) rig.update(0.016, state, []);
      return { a: openedA, b: openedB, openCrates: pile.openCrates(data) };
    })()""".replace("A_INDEX", str(int(crate_a))).replace("B_INDEX", str(int(crate_b)))) or {}
    settle(0.6)
    caps1 = v071_caps()
    open_crates_1 = caps1.get("openCrates") or []
    multi_ok = (len(open_crates_1) == 2 and int(crate_a) in open_crates_1
                and int(crate_b) in open_crates_1)
    report.add("scene.multi_open", "pass" if multi_ok else "fail",
               f"opened exposed crates {crate_a} and {crate_b}: result="
               f"{_truncate(multi, 400)}, core openCrates={open_crates_1} "
               f"(no auto-close; order preserved)")
    shells_1 = caps1.get("openShellInstances")
    boxes_1 = caps1.get("openBoxInstances")
    multi_caps_ok = ((shells_1 in (2, None))
                     and (boxes_1 in (16, None)
                          or (isinstance(boxes_1, int)
                              and 0 <= boxes_1 <= OPEN_BOX_INSTANCE_CAP)))
    report.add("scene.multi_open_caps", "pass" if multi_caps_ok else "fail",
               f"openShellInstances={shells_1} (expected 2), openBoxInstances={boxes_1} "
               f"(expected 16 = 8+8; cap {OPEN_BOX_INSTANCE_CAP})")
    report.add("scene.open_shell_instance_cap",
               "pass" if (shells_1 is None or 0 <= int(shells_1) <= OPEN_SHELL_INSTANCE_CAP) else "fail",
               f"open shell instances={shells_1} (cap {OPEN_SHELL_INSTANCE_CAP})")
    report.add("scene.open_box_instance_cap",
               "pass" if (boxes_1 is None or 0 <= int(boxes_1) <= OPEN_BOX_INSTANCE_CAP) else "fail",
               f"open box instances={boxes_1} (cap {OPEN_BOX_INSTANCE_CAP})")

    # -- take a box from crate A while both stay open -----------------------
    taken = page.evaluate("""(() => {
      const state = GW.app.state;
      const data = state.data;
      const rig = GW.world.rig;
      const pile = GW.core.pile;
      const a = A_INDEX;
      const result = pile.takeBox(data, a);
      if (result.ok && rig.takeBoxVisual) { try { rig.takeBoxVisual(a, -1); } catch (e) {} }
      if (rig.update) rig.update(0.016, state, []);
      return { result: result, hand: data.hand.length, openCrates: pile.openCrates(data) };
    })()""".replace("A_INDEX", str(int(crate_a)))) or {}
    settle(0.4)
    caps2 = v071_caps()
    boxes_2 = caps2.get("openBoxInstances")
    take_ok = (taken.get("result", {}).get("ok")
               and taken.get("hand") == 1
               and len(taken.get("openCrates") or []) == 2
               and (boxes_2 is None or boxes_2 == 15))
    report.add("scene.crate_box_cap_after_take", "pass" if take_ok else "fail",
               f"takeBox from open crate {crate_a}: hand={taken.get('hand')}, "
               f"openCrates={taken.get('openCrates')} (both stay open), "
               f"openBoxInstances={boxes_2} (expected 15, cap {OPEN_BOX_INSTANCE_CAP})")
    report.add("scene.crate_box_cap",
               "pass" if (boxes_2 is None or 0 <= int(boxes_2) <= OPEN_BOX_INSTANCE_CAP) else "fail",
               f"open box instances={boxes_2} (cap {OPEN_BOX_INSTANCE_CAP}, not 24,000 meshes)")

    # -- taking the last box of crate B removes it from openCrates ----------
    emptied = page.evaluate("""(() => {
      const state = GW.app.state;
      const data = state.data;
      const rig = GW.world.rig;
      const pile = GW.core.pile;
      const b = B_INDEX;
      data.pile[b] = 1;
      if (GW.core.normalizeData) GW.core.normalizeData(data);
      if (rig.reset) rig.reset(state);
      if (rig.update) rig.update(0.016, state, []);
      const before = rig.getRigState();
      const result = pile.takeBox(data, b);
      if (result.ok && rig.takeBoxVisual) { try { rig.takeBoxVisual(b, -1); } catch (e) {} }
      if (rig.update) rig.update(0.016, state, []);
      return { result: result, openCrates: pile.openCrates(data),
               cratesOpened: data.cratesOpened, before: before };
    })()""".replace("B_INDEX", str(int(crate_b)))) or {}
    settle(1.5)
    caps3 = v071_caps()
    open_crates_3 = caps3.get("openCrates") or []
    empty_ok = (emptied.get("result", {}).get("ok")
                and len(open_crates_3) == 1 and int(crate_b) not in open_crates_3
                and int(emptied.get("cratesOpened") or 0) >= 1)
    report.add("scene.single_box_crate", "pass" if empty_ok else "fail",
               f"one-box crate {crate_b}: result={_truncate(emptied.get('result'), 300)}, "
               f"openCrates {_truncate(emptied.get('openCrates'), 200)} -> {open_crates_3}, "
               f"cratesOpened={emptied.get('cratesOpened')}")
    report.add("scene.empty_crate_fade",
               "pass" if (caps3.get("openShellInstances") in (1, None)) else "fail",
               f"after emptying crate {crate_b}: openShellInstances="
               f"{caps3.get('openShellInstances')} (expected 1), openBoxInstances="
               f"{caps3.get('openBoxInstances')} (closed + ghost fade); rigState="
               f"{_truncate(caps3.get('rigState'), 400)}")
    colliders_after = caps3.get("colliders")
    colliders_before = caps1.get("colliders")
    report.add("scene.crate_collider_removed",
               "pass" if (isinstance(colliders_after, int) and isinstance(colliders_before, int)
                          and colliders_after <= colliders_before) else "fail",
               f"colliders {colliders_before} -> {colliders_after} after the crate emptied")
    report.add("scene.crate_state_empty",
               "pass" if (int(crate_b) not in open_crates_3
                          and int(emptied.get("cratesOpened") or 0) >= 1) else "fail",
               f"crate {crate_b} removed from openCrates after its last box; "
               f"cratesOpened={emptied.get('cratesOpened')}, exposed now={caps3.get('exposed')}")

    # -- wrapped -> tear pad -> bare tray ----------------------------------
    page.evaluate("""(() => {
      const state = GW.app.state;
      const data = state.data;
      const rig = GW.world.rig;
      const pile = GW.core.pile;
      data.hand = [];
      data.table = [null, null, null, null, null];
      data.openTableBox = -1;
      data.tearPad = { wrapped: 0 };
      data.tray = { chocolates: 0 };
      if (GW.core.normalizeData) GW.core.normalizeData(data);
      if (rig.reset) rig.reset(state);
      return true;
    })()""")
    placed = page.evaluate("""(() => {
      const state = GW.app.state;
      const data = state.data;
      const rig = GW.world.rig;
      const pile = GW.core.pile;
      data.hand = [{ chocolates: 60 }];
      const placedBox = pile.placeBox(data, 0);
      if (rig.syncTable) rig.syncTable(state);
      const opened = pile.openBox(data, 0);
      if (opened.ok && rig.openTableBox) rig.openTableBox(0);
      if (rig.update) rig.update(0.016, state, []);
      const first = pile.takeChocolates(data, 0, 6);
      if (first.ok && rig.setPadCount) rig.setPadCount(first.pad);
      if (rig.update) rig.update(0.016, state, []);
      return { placed: placedBox, opened: opened, first: first };
    })()""") or {}
    settle(0.6)
    caps4 = v071_caps()
    types4 = count_types(caps4, ("tear-pad", "wrapped-chocolate", "chocolate"))
    pad4 = caps4.get("pad")
    report.add("scene.place_box", "pass" if placed.get("placed", {}).get("ok") else "fail",
               f"direct placeBox -> {_truncate(placed.get('placed'), 300)}")
    report.add("scene.open_table_box",
               "pass" if placed.get("opened", {}).get("ok") and types4.get("chocolate", 0) <= 6 else "fail",
               f"direct openBox -> {_truncate(placed.get('opened'), 300)}, "
               f"top-layer target types={types4} (wrapped chocolates on the open box)")
    report.add("scene.chocolate_cap",
               "pass" if types4.get("chocolate", 0) <= 6 else "fail",
               f"visible top-layer chocolates={types4.get('chocolate')} (cap 6; only the top layer is materialised)")
    report.add("scene.tear_pad_targets",
               "pass" if (types4.get("tear-pad", 0) >= 1
                          and pad4 == 6 and types4.get("wrapped-chocolate", 0) <= EXPECTED_PAD_CAPACITY) else "fail",
               f"tear-pad targets={types4.get('tear-pad')}, wrapped-chocolate targets="
               f"{types4.get('wrapped-chocolate')}, pad={pad4}/12 (expected 6 on the pad)")
    report.screenshots.append({**_save_shot(
        page, out_dir / f"v071-scene-tearpad-{browser.name}.png", report),
        "label": "v071-scene-tearpad"})

    # pad capacity 12: fill it, one more take must not exceed it
    pad_cap = page.evaluate("""(() => {
      const state = GW.app.state;
      const data = state.data;
      const rig = GW.world.rig;
      const pile = GW.core.pile;
      let guard = 0;
      let derived = null;
      try { derived = (GW.core.derived && GW.app.state) ? GW.core.derived(GW.app.state) : null; } catch (e) {}
      const padCapacity = (derived && derived.padCapacity) || 12;
      while (pile.padCount(data) < padCapacity && guard < 8) {
        const step = pile.takeChocolates(data, 0, 6);
        if (!step.ok) break;
        guard += 1;
      }
      const atCap = pile.padCount(data);
      const overflow = pile.takeChocolates(data, 0, 6);
      if (rig.setPadCount) rig.setPadCount(pile.padCount(data));
      if (rig.update) rig.update(0.016, state, []);
      return { atCap: atCap, overflow: overflow, pad: pile.padCount(data),
               capacity: padCapacity };
    })()""") or {}
    settle(0.4)
    report.add("scene.pad_cap",
               "pass" if (int(pad_cap.get("atCap") or 0) == EXPECTED_PAD_CAPACITY
                          and int(pad_cap.get("pad") or 0) <= EXPECTED_PAD_CAPACITY) else "fail",
               f"fill tear pad -> {pad_cap.get('atCap')}/12, overflow take result="
               f"{_truncate(pad_cap.get('overflow'), 300)}, final pad={pad_cap.get('pad')}")

    # unwrap 6 wrapped -> 6 bare tray; hunt counts on unwrap
    unwrapped = page.evaluate("""(() => {
      const state = GW.app.state;
      const data = state.data;
      const rig = GW.world.rig;
      const pile = GW.core.pile;
      const before = { hunt: data.huntPieces, pad: pile.padCount(data), tray: pile.trayCount(data) };
      const result = pile.unwrapFromPad(data, 6);
      if (rig.setPadCount) rig.setPadCount(pile.padCount(data));
      if (rig.setTrayCount) rig.setTrayCount(pile.trayCount(data));
      if (rig.update) rig.update(0.016, state, []);
      return { before: before, result: result, pad: pile.padCount(data),
               tray: pile.trayCount(data), hunt: data.huntPieces };
    })()""") or {}
    settle(0.4)
    caps5 = v071_caps()
    unwrap_ok = (unwrapped.get("result", {}).get("ok")
                 and unwrapped.get("tray") == 6
                 and unwrapped.get("pad") == int(pad_cap.get("pad") or 0) - 6
                 and (unwrapped.get("hunt") or 0) >= (unwrapped.get("before", {}).get("hunt") or 0) + 6
                 and caps5.get("tray") == 6)
    report.add("scene.unwrap_to_tray", "pass" if unwrap_ok else "fail",
               f"unwrapFromPad(6): result={_truncate(unwrapped.get('result'), 300)}, "
               f"pad={unwrapped.get('pad')}/12, tray={unwrapped.get('tray')}/24 bare, "
               f"huntPieces {unwrapped.get('before', {}).get('hunt')} -> {unwrapped.get('hunt')}")
    report.add("scene.tray_cap",
               "pass" if ((caps5.get("tray") in (6, None))) else "fail",
               f"tray bare={caps5.get('tray')}/24 via unwrap (tray only holds bare chocolates)")

    # -- held box visual (no raycast, lower centre) ------------------------
    held = page.evaluate("""(() => {
      const state = GW.app.state;
      const data = state.data;
      const rig = GW.world.rig;
      data.hand = [{ chocolates: 60 }, { chocolates: 60 }];
      if (GW.core.normalizeData) GW.core.normalizeData(data);
      if (rig.setHandCount) rig.setHandCount(2);
      if (rig.update) rig.update(0.016, state, []);
      const two = (typeof rig.getHeldState === 'function') ? rig.getHeldState() : null;
      if (rig.setHandCount) rig.setHandCount(0);
      if (rig.update) rig.update(0.016, state, []);
      const zero = (typeof rig.getHeldState === 'function') ? rig.getHeldState() : null;
      return { two: two, zero: zero };
    })()""") or {}
    settle(0.4)
    held_two = held.get("two") or {}
    held_zero = held.get("zero") or {}

    def held_state_ok(state: dict, visible: bool, minimum: int = 0) -> bool:
        if not isinstance(state, dict):
            return False
        count = state.get("count")
        if not isinstance(count, (int, float)):
            count = state.get("boxes")
        if not isinstance(count, (int, float)):
            count = state.get("hand")
        shown = state.get("visible")
        if not isinstance(shown, bool):
            shown = state.get("shown")
        if not isinstance(shown, bool):
            shown = bool(count and count > 0)
        return bool(shown) == visible and (not isinstance(count, (int, float)) or count >= minimum)

    report.add("scene.held_box",
               "pass" if (held_state_ok(held_two, True, 2) and held_state_ok(held_zero, False)) else "fail",
               f"rig.setHandCount(2) -> getHeldState={_truncate(held_two, 400)}; "
               f"setHandCount(0) -> {_truncate(held_zero, 400)} "
               f"(lower-centre held box group, hidden at 0; not a raycast target)")

    # -- empty table box frees its slot -----------------------------------
    seeded = page.evaluate("""(() => {
      const state = GW.app.state;
      const data = state.data;
      const rig = GW.world.rig;
      data.table[1] = { chocolates: 1, open: true };
      data.openTableBox = 1;
      if (GW.core.normalizeData) GW.core.normalizeData(data);
      if (rig.syncTable) rig.syncTable(state);
      if (rig.openTableBox) rig.openTableBox(1);
      if (rig.update) rig.update(0.016, state, []);
      const pile = GW.core.pile;
      const taken = pile.takeChocolates(data, 1, 6);
      if (rig.setPadCount) rig.setPadCount(pile.padCount(data));
      if (rig.syncTable) rig.syncTable(state);
      if (result && result.empty && rig.fadeEmptyTableBox) rig.fadeEmptyTableBox(1);
      if (rig.update) rig.update(0.016, state, []);
      return { taken: taken, table: data.table, openTableBox: data.openTableBox };
    })()""") or {}
    page.wait_frames(1.3)
    table_after = (_data(page).get("table") or [None] * 5)
    report.add("scene.empty_table_box",
               "pass" if (table_after[1] is None) else "fail",
               f"emptied table box slot 1: take={_truncate(seeded.get('taken'), 300)}, "
               f"slot now={_truncate(table_after[1], 120)}, openTableBox={_data(page).get('openTableBox')}")

    # -- instance draw budget: caps + no 24,000 materialisation ------------
    caps6 = v071_caps()
    instanced6 = caps6.get("instanced") or []
    counts6 = [entry.get("count") for entry in instanced6
               if isinstance(entry.get("count"), int)]
    max_count = max(counts6) if counts6 else 0
    total_instances = sum(counts6)
    shell_cap_ok = (caps6.get("openShellInstances") is None
                    or 0 <= int(caps6.get("openShellInstances") or 0) <= OPEN_SHELL_INSTANCE_CAP)
    box_cap_ok = (caps6.get("openBoxInstances") is None
                  or 0 <= int(caps6.get("openBoxInstances") or 0) <= OPEN_BOX_INSTANCE_CAP)
    report.add("scene.instanced_caps",
               "pass" if (max_count <= OPEN_BOX_INSTANCE_CAP and total_instances <= 700
                          and shell_cap_ok and box_cap_ok) else "fail",
               f"instanced counts={counts6}, total instances={total_instances} "
               f"(open shells<={OPEN_SHELL_INSTANCE_CAP}, open boxes<={OPEN_BOX_INSTANCE_CAP}, "
               f"budget <700 instances; 24,000 logical chocolates are never materialised)")
    report.environment["directRigV071"] = {
        "initialCaps": _truncate(caps0, 600),
        "multiOpenCaps": _truncate(caps1, 600),
        "emptyCaps": _truncate(caps3, 600),
        "padCaps": _truncate(caps4, 600),
        "held": {"two": _truncate(held_two, 300), "zero": _truncate(held_zero, 300)},
    }


def run_scene_scenario(browser: Browser, build_uri: str, out_dir: Path,
                       fps_seconds: float, transitional: bool) -> ScenarioReport:
    report = ScenarioReport("scene")
    report.url = build_uri + "?qa=1"
    page = PageSession(browser, "scene")
    event_start = len(page.cdp.events)
    try:
        loaded = _open_page(page, report.url)
        report.add("scene.load", "pass" if loaded else "fail",
                   "build loaded with ?qa=1" if loaded else "load/helpers timeout")
        if not loaded:
            return report
        probe = page.evaluate("__gwqa.buildProfile()") or {}
        profile = _check_v07_api(report, page, {
            "GW.world.getSceneQA()": lambda p: bool(p.get("hasSceneQA")),
        }, transitional, "scene")
        if profile is None:
            return report
        has_rig = bool(profile.get("hasRig"))
        has_pile = bool(profile.get("hasPileApi"))
        has_manual = bool(profile.get("hasManualState"))
        runtime_ready = has_rig and has_pile
        if runtime_ready:
            report.add("scene.runtime_api", "pass",
                       "GW.world.rig.getRigState() + GW.core.pile present "
                       f"(hasManualState={has_manual})")
        elif transitional:
            report.skip("scene.runtime_api",
                        "transitional snapshot: rig/core not integrated yet "
                        f"(hasRig={has_rig}, hasPile={has_pile}, hasManualState={has_manual}); "
                        "scene structure still asserted below, rig/gameplay checks skipped")
        else:
            report.add("scene.runtime_api", "fail",
                       "missing v0.7 runtime API: " + _truncate(probe, 800))

        title = _title(page)
        play_rect = title.get("playRect")
        entered = False
        if play_rect:
            _click_center(page, play_rect)
            entered = page.wait_until("!!(window.GW && GW.app && GW.app.playing)", 8, drive_frames=True)
            page.wait_until(
                "(() => { const l = __gwqa.lock(); return (l.isLocked || l.isFallback) ? true : null; })()",
                8, drive_frames=True)
            page.wait_frames(0.5)
        if entered:
            report.add("scene.enter_game", "pass", "PLAY -> playing=true")
        elif transitional:
            report.skip("scene.enter_game",
                        "transitional snapshot: PLAY did not reach playing=true "
                        "(old interaction against v2 core); gameplay checks skipped")
        else:
            report.add("scene.enter_game", "fail",
                       "PLAY -> playing=false" if play_rect else "PLAY button rect unavailable")
            return report

        qa = page.evaluate("__gwqa.sceneQA()") or {}
        scene = qa.get("data") or {}
        world = page.evaluate("__gwqa.worldInfo()") or {}
        tuning = page.evaluate("__gwqa.tuning()") or {}
        layout = (tuning.get("layout") or {}) if isinstance(tuning, dict) else {}
        data = _data(page) if entered else {}
        balance = _balance(page) if entered else {}
        interact = _interactables(page)
        render = (page.evaluate("__gwqa.renderStats()") or {}) if entered else {}
        instanced = (page.evaluate("__gwqa.instancedMeshes()") or []) if entered else []
        report.environment = {
            "renderer": page.evaluate("__gwqa.renderer()"),
            "sceneQA_source": qa.get("source"),
        }

        # -- room / bounds / table / spawn ----------------------------------
        room = scene.get("room") or {}
        room_tuning = layout.get("room") or {}
        room_expected = {"width": EXPECTED_ROOM[0], "depth": EXPECTED_ROOM[1], "height": EXPECTED_ROOM[2]}
        room_ok = (isinstance(room, dict)
                   and all(abs(float(room.get(k, -1)) - v) < 1e-6 for k, v in room_expected.items())
                   and all(abs(float(room_tuning.get(k, -1)) - v) < 1e-6 for k, v in room_expected.items()))
        report.add("scene.room", "pass" if room_ok else "fail",
                   f"getSceneQA.room={room}, TUNING.layout.room={room_tuning} (expected 14x10x5)")

        bounds = scene.get("bounds") or world.get("bounds") or {}
        bounds_expected = {"minX": -6.65, "maxX": 6.65, "minZ": -4.65, "maxZ": 4.65}
        bounds_ok = all(abs(float(bounds.get(k, 999.0)) - v) <= 0.03
                        for k, v in bounds_expected.items())
        report.add("scene.bounds", "pass" if bounds_ok else "fail",
                   f"world.bounds={bounds} (expected {bounds_expected} = 14x10 room inset 0.35)")

        table = scene.get("table") or {}
        slots = table.get("slots") or []
        table_dims_ok = all(abs(float(table.get(k, -1)) - v) < 1e-6
                            for k, v in (("length", 6.4), ("width", 1.2), ("topY", 0.95)))
        slots_ok = (len(slots) == 5 and all(
            abs(float(slot.get("x", 999.0)) - x) <= 1e-6 and abs(float(slot.get("z", 999.0)) - z) <= 1e-6
            for slot, (x, z) in zip(slots, EXPECTED_BOX_SLOTS)))
        tray_xy = table.get("tray") or {}
        press_xy = table.get("press") or {}
        tray_press_ok = (abs(float(tray_xy.get("x", 999.0)) - EXPECTED_TRAY_XY[0]) <= 1e-6
                         and abs(float(tray_xy.get("z", 999.0)) - EXPECTED_TRAY_XY[1]) <= 1e-6
                         and abs(float(press_xy.get("x", 999.0)) - EXPECTED_PRESS_XY[0]) <= 1e-6
                         and abs(float(press_xy.get("z", 999.0)) - EXPECTED_PRESS_XY[1]) <= 1e-6)
        rect = table.get("rect") or world.get("tableRect") or {}
        rect_expected = {"minX": -2.3, "maxX": 4.1, "minZ": -0.1, "maxZ": 1.1}
        rect_ok = all(abs(float(rect.get(k, 999.0)) - v) <= 0.02 for k, v in rect_expected.items())
        report.add("scene.table", "pass" if (table_dims_ok and slots_ok and tray_press_ok and rect_ok) else "fail",
                   f"table={table}, slots={_truncate(slots, 300)}, rect={rect} "
                   f"(expected 6.4x1.2 topY 0.95, 5 slots, tray 2.8/0.45, press 3.8/0.45, rect {rect_expected})")

        spawn = scene.get("spawn") or world.get("spawn") or {}
        spawn_ok = (abs(float(spawn.get("x", 999.0)) - 0.9) <= 0.01
                    and abs(float(spawn.get("z", 999.0)) + 1.9) <= 0.01
                    and abs(_wrap_angle(float(spawn.get("yaw", 0.0)) - math.pi)) <= 0.01
                    and abs(float(spawn.get("pitch", 0.0)) + 0.08) <= 0.01)
        report.add("scene.spawn", "pass" if spawn_ok else "fail",
                   f"getSceneQA.spawn={spawn} (expected x=0.9 z=-1.9 yaw=PI pitch=-0.08)")

        # -- exactly one layered main window; no door glass / transom -------
        windows = scene.get("windows")
        window = windows[0] if isinstance(windows, list) and windows else {}
        single_ok = isinstance(windows, list) and len(windows) == 1
        window_pos_ok = (abs(float(window.get("x", 999.0)) + 3.8) <= 0.05
                         and abs(float(window.get("y", 999.0)) - 2.9) <= 0.05
                         and abs(float(window.get("z", 999.0)) - 4.995) <= 0.25)
        window_dims_ok = (abs(float(window.get("width", 0.0)) - 3.4) <= 0.02
                          and abs(float(window.get("height", 0.0)) - 2.2) <= 0.02)
        report.add("scene.window_single", "pass" if (single_ok and window_pos_ok and window_dims_ok) else "fail",
                   f"windows={_truncate(windows, 500)} (expected exactly 1 main window "
                   f"x=-3.8 y=2.9 3.4x2.2 on the north wall)")
        layers = window.get("layers")
        layers_ok = isinstance(layers, (int, float)) and layers >= 3
        glass_ok = isinstance(window.get("glassMeshes"), (int, float)) and window.get("glassMeshes") >= 1
        parallax_ok = window.get("parallax") is True
        report.add("scene.window_layers", "pass" if (layers_ok and glass_ok and parallax_ok) else "fail",
                   f"window layers={layers}, glassMeshes={window.get('glassMeshes')}, "
                   f"parallax={window.get('parallax')} (expected layers>=3, glass>=1, parallax=true)")
        door = scene.get("door") or {}
        report.add("scene.no_door_glass",
                   "pass" if door.get("glassMeshes") == 0 else "fail",
                   f"door.glassMeshes={door.get('glassMeshes')} (expected 0 - no glass in/around the door)")
        report.add("scene.no_transom",
                   "pass" if door.get("transomMeshes") == 0 else "fail",
                   f"door.transomMeshes={door.get('transomMeshes')} "
                   f"(expected 0 - no window above the door)")

        anchors = scene.get("anchors") or world.get("anchors") or {}

        def anchor_ok(anchor, expected: dict) -> bool:
            if not isinstance(anchor, dict):
                return False
            return all(abs(float(anchor.get(key, 999.0)) - value) <= 0.01
                       for key, value in expected.items())

        tech_ok = anchor_ok(anchors.get("techBoard"), {
            "x": 1.0, "y": 2.5, "z": 4.995, "rotationY": math.pi, "width": 2.4, "height": 1.6})
        notice_ok = anchor_ok(anchors.get("noticeBoard"), {
            "x": 5.8, "y": 1.8, "z": -4.995, "rotationY": 0.0, "width": 1.3, "height": 0.9})
        report.add("scene.anchors", "pass" if (tech_ok and notice_ok) else "fail",
                   f"anchors={_truncate(anchors, 500)}")

        # -- 50-crate stepped pile, one InstancedMesh, visible caps ----------
        pile = scene.get("pile") or {}
        # getSceneQA().pile.cells is a count in the first integration snapshot;
        # the authoritative cell objects come from the pure core API.
        cells = page.evaluate("__gwqa.pileCells()") or []
        scene_cells = pile.get("cells")
        if isinstance(scene_cells, list):
            cells_ok = len(scene_cells) == 50
        else:
            cells_ok = scene_cells == 50
        exposed = page.evaluate("__gwqa.exposedIndices()") or []
        cells_ok = cells_ok and (isinstance(cells, list) and len(cells) == 50
                                 and all(isinstance(cell.get("i"), int) and isinstance(cell.get("t"), int)
                                         and isinstance(cell.get("r"), int) and isinstance(cell.get("c"), int)
                                         for cell in cells))
        exposed_ok = None
        if isinstance(exposed, list) and exposed:
            exposed_ok = _crate_exposed_cells(cells, exposed)
            cells_ok = cells_ok and exposed_ok
        report.add("scene.pile_cells", "pass" if cells_ok else "fail",
                   f"getSceneQA.pile.cells={scene_cells}, core.pile.cells="
                   f"{len(cells) if isinstance(cells, list) else cells}, "
                   f"exposed={len(exposed) if isinstance(exposed, list) else exposed} "
                   f"(expected 50 cells, 18 exposed: (t,r) in (0,0),(1,1),(2,2),(3,3); "
                   f"exposed_ok={exposed_ok})")
        occupancy: dict = {}
        for cell in cells if isinstance(cells, list) else []:
            occupancy[cell.get("t")] = occupancy.get(cell.get("t"), 0) + 1
        report.add("scene.pile_occupancy",
                   "pass" if occupancy == {0: 24, 1: 15, 2: 8, 3: 3} else "fail",
                   f"per-tier crate counts={occupancy} (expected 24/15/8/3)")
        pile_entry = next((entry for entry in (interact.get("list") or [])
                           if entry.get("type") == "crate-pile"), None)
        if not has_rig:
            if transitional:
                report.skip("scene.pile_instancing",
                            "transitional snapshot: GW.world.rig is still a stub "
                            f"(getSceneQA.pile.visibleCrates={pile.get('visibleCrates')}); "
                            "50-crate instancing asserted once the rig lands")
            else:
                report.add("scene.pile_instancing", "fail",
                           "GW.world.rig.getRigState() missing; cannot verify 50-crate InstancedMesh "
                           f"(getSceneQA.pile={_truncate(pile, 300)})")
        else:
            instancing_ok = (int(pile.get("visibleCrates", -1)) == 50
                             and int(pile.get("instancedMeshes", -1)) == 1
                             and pile_entry is not None and bool(pile_entry.get("instanced"))
                             and pile_entry.get("count") == 50)
            report.add("scene.pile_instancing", "pass" if instancing_ok else "fail",
                       f"getSceneQA.pile={{visibleCrates:{pile.get('visibleCrates')}, "
                       f"instancedMeshes:{pile.get('instancedMeshes')}}}, crate-pile target="
                       f"{_truncate(pile_entry, 300)}")

        crate_dims = tuning.get("crate") or layout.get("crate") or {}
        box_dims = tuning.get("chocolateBox") or {}
        choc_dims = tuning.get("chocolate") or {}
        pile_tuning = tuning.get("pile") or {}
        geometry_ok = (
            abs(float(crate_dims.get("w", 0.0)) - EXPECTED_CRATE[0]) <= 1e-6
            and abs(float(crate_dims.get("h", 0.0)) - EXPECTED_CRATE[1]) <= 1e-6
            and abs(float(crate_dims.get("d", 0.0)) - EXPECTED_CRATE[2]) <= 1e-6
            and abs(float(box_dims.get("w", 0.0)) - EXPECTED_CHOCOLATE_BOX[0]) <= 1e-6
            and abs(float(box_dims.get("h", 0.0)) - EXPECTED_CHOCOLATE_BOX[1]) <= 1e-6
            and abs(float(box_dims.get("d", 0.0)) - EXPECTED_CHOCOLATE_BOX[2]) <= 1e-6
            and abs(float(choc_dims.get("w", 0.0)) - EXPECTED_CHOCOLATE[0]) <= 1e-6
            and abs(float(choc_dims.get("h", 0.0)) - EXPECTED_CHOCOLATE[1]) <= 1e-6
            and abs(float(choc_dims.get("d", 0.0)) - EXPECTED_CHOCOLATE[2]) <= 1e-6)
        report.add("scene.pile_geometry", "pass" if geometry_ok else "fail",
                   f"crate={crate_dims}, chocolateBox={box_dims}, chocolate={choc_dims} "
                   f"(expected 0.84x0.56x0.62 / 0.38x0.24x0.28 / 0.11x0.018x0.09)")
        grid = pile_tuning.get("grid")
        pile_ok = (pile_tuning.get("crates") == 50 and pile_tuning.get("boxesPerCrate") == 8
                   and pile_tuning.get("chocolatesPerBox") == 60
                   and isinstance(grid, list) and [int(value) for value in grid] == [3, 2, 10])
        report.add("scene.pile_total",
                   "pass" if (pile_ok and (balance.get("totalChocolates") in (None, EXPECTED_PILE["totalChocolates"]))) else "fail",
                   f"TUNING.pile={_truncate(pile_tuning, 400)}, "
                   f"core.pile.totalChocolates={balance.get('totalChocolates')} (expected 24,000)")
        if not (runtime_ready and entered):
            reason = ("transitional snapshot: v0.7 rig/interaction not integrated yet; "
                      "runtime scene checks skipped"
                      if transitional else "v0.7 runtime API / game start missing; runtime checks blocked")
            _skip_checks(report, SCENE_RUNTIME_CHECK_IDS, reason)
            report.screenshots.append({**_save_shot(
                page, out_dir / f"v07-scene-title-{browser.name}.png", report),
                "label": "v07-scene-title"})
            return report

        pile_values = data.get("pile") if isinstance(data, dict) else None
        state_ok = (
            isinstance(data, dict) and data.get("version") == EXPECTED_SAVE_VERSION
            and isinstance(pile_values, list) and len(pile_values) == 50
            and all(value == 8 for value in pile_values)
            and data.get("hand") == []
            and isinstance(data.get("table"), list) and len(data["table"]) == 5
            and all(slot is None for slot in data["table"])
            and _open_crates_of(data) == []
            and _pad_of(data) == 0
            and _tray_of(data) == 0
            and data.get("openTableBox") == -1
            and data.get("foil") == 0 and data.get("challenge") == 1
            and data.get("huntPieces") == 0 and data.get("huntGolden") == 0)
        report.add("scene.state_init", "pass" if state_ok else "fail",
                   f"fresh save-v3 state={_truncate({key: data.get(key) for key in (
                       'version', 'foil', 'challenge', 'openCrates', 'tearPad', 'openTableBox',
                       'tray', 'hand', 'table') if isinstance(data, dict)}, 900)}")

        types = interact.get("types") or []

        def count_type(target_type: str) -> int:
            return types.count(target_type)

        initial_caps_ok = (count_type("crate-box") == 0 and count_type("table-box") == 0
                           and count_type("chocolate") == 0 and count_type("golden") == 0
                           and count_type("tray") >= 1 and count_type("press") >= 1)
        report.add("scene.visible_initial", "pass" if initial_caps_ok else "fail",
                   f"interactable types={ _truncate(types, 500)} (fresh game: no crate/table boxes, "
                   f"no chocolates, no golden; tray+press present)")

        if not has_manual:
            report.skip("scene.pry_prompt",
                        "rig-only snapshot: interaction.js is still M3, the new left/right manual "
                        "flow is not wired yet; rig visible-instance caps and the empty-crate test "
                        "run through direct core+rig calls instead")
            _scene_direct_rig_checks(report, page, browser, out_dir)
            _scene_render_checks(report, page, browser, out_dir, fps_seconds)
            return report

        # -- open an exposed crate: pry panel, 8 visible boxes --------------
        crate_index = _pick_crate_index(page)
        crate_pos = _crate_pos(page, crate_index) if crate_index is not None else None
        if crate_index is None or not crate_pos:
            for check_id in ("scene.pry_prompt", "scene.open_crate", "scene.crate_box_cap",
                             "scene.crate_box_cap_after_take"):
                report.skip(check_id, "no exposed crate cell available")
        else:
            _walk_to(page, float(crate_pos[0]) + 1.0, float(crate_pos[2]), stop_distance=1.05)
            hit = _aim_hit(page, crate_pos, "crate-pile")
            prompt = _wait_prompt(page, timeout=2.5)
            copy_prompt = page.evaluate("GW.COPY && GW.COPY.prompt ? GW.COPY.prompt : null") or {}
            expected_prompts = {copy_prompt.get("pryPanel"), copy_prompt.get("pryAndTake")}
            report.add("scene.pry_prompt",
                       "pass" if (isinstance(hit, dict) and hit.get("type") == "crate-pile"
                                  and prompt in expected_prompts) else "fail",
                       f"hit={_truncate(hit, 300)}, prompt={prompt!r} (expected one of "
                       f"{_truncate(sorted(str(value) for value in expected_prompts), 200)})")
            _click(page, "left")
            opened = page.wait_until(
                f"(() => {{ const m = __gwqa.manual();"
                f" const crates = m ? (Array.isArray(m.openCrates) ? m.openCrates"
                f" : (m.openCrate >= 0 ? [m.openCrate] : [])) : [];"
                f" return m && crates.indexOf({int(crate_index)}) >= 0 ? m : null; }})()",
                8, drive_frames=True)
            _wait_idle(page, 8)
            page.wait_frames(0.3)
            rig_state = (_rig(page).get("state") or {})
            crate_boxes = _crate_box_targets(page)
            open_boxes_visible = (rig_state.get("openBoxInstances")
                                  if rig_state.get("openBoxInstances") is not None
                                  else rig_state.get("openBoxes"))
            report.add("scene.open_crate",
                       "pass" if (opened and _crate_is_open(rig_state, crate_index)) else "fail",
                       f"pried crate {crate_index}: manual.openCrates="
                       f"{(opened or {}).get('openCrates')}, rig.openCrates="
                       f"{_rig_open_crates(rig_state)}, rigState={_truncate(rig_state, 500)}")
            boxes_cap_ok = ((isinstance(open_boxes_visible, int)
                             and 0 < open_boxes_visible <= OPEN_BOX_INSTANCE_CAP)
                            or (0 < len(crate_boxes) <= OPEN_BOX_INSTANCE_CAP))
            report.add("scene.crate_box_cap", "pass" if boxes_cap_ok else "fail",
                       f"open crate exposes {len(crate_boxes)} box targets / openBoxInstances="
                       f"{open_boxes_visible} (cap {OPEN_BOX_INSTANCE_CAP}; v0.7.1 instanced open boxes)")
            if crate_boxes:
                target = crate_boxes[0]
                _aim_hit(page, target.get("pos"), "crate-box")
                _wait_prompt(page, timeout=2.0)
                _click(page, "right")
                taken = page.wait_until(
                    "(() => { const d = __gwqa.stateData();"
                    " return d && Array.isArray(d.hand) && d.hand.length === 1 ? d : null; })()",
                    6, drive_frames=True)
                _wait_idle(page, 6)
                page.wait_frames(0.25)
                rig_after = _rig(page).get("state") or {}
                boxes_after_visible = (rig_after.get("openBoxInstances")
                                       if rig_after.get("openBoxInstances") is not None
                                       else rig_after.get("openBoxes"))
                boxes_after = (boxes_after_visible
                               if isinstance(boxes_after_visible, int)
                               else len(_crate_box_targets(page)))
                report.add("scene.crate_box_cap_after_take",
                           "pass" if (taken and 0 <= boxes_after <= OPEN_BOX_INSTANCE_CAP) else "fail",
                           f"after taking 1 box: open box instances={boxes_after} "
                           f"(cap {OPEN_BOX_INSTANCE_CAP}), hand={(taken or {}).get('hand')}")
            else:
                report.skip("scene.crate_box_cap_after_take", "no crate-box targets visible")

        # -- empty crate: 0.8s ghost fade, removal from exposed/collider -----
        reseed = page.evaluate("""(() => {
          const state = GW.app.state;
          const data = state.data;
          const rig = GW.world.rig;
          const cells = (GW.core.pile && GW.core.pile.cells) ? GW.core.pile.cells() : [];
          const target = cells.find((c) => c.t === 0 && c.r === 0 && c.c === 2) || cells[0];
          data.pile = new Array(cells.length).fill(0);
          data.pile[target.i] = 1;
          data.hand = [];
          data.table = [null, null, null, null, null];
          data.openCrates = [];
          data.openTableBox = -1;
          data.tearPad = { wrapped: 0 };
          data.tray = { chocolates: 0 };
          data.cratesOpened = 0;
          if (GW.core.normalizeData) GW.core.normalizeData(data);
          if (rig.reset) rig.reset(state);
          if (rig.syncTable) rig.syncTable(state);
          return { index: target.i, exposed: GW.core.pile.exposedIndices(data) };
        })()""") or {}
        empty_index = reseed.get("index")
        page.evaluate("""(() => {
          window.__qaFade = { crate: 0, tableBox: 0, crateArgs: [], tableSlots: [] };
          const rig = GW.world && GW.world.rig;
          if (rig && typeof rig.fadeEmptyCrate === 'function') {
            const orig = rig.fadeEmptyCrate;
            rig.fadeEmptyCrate = function (index) {
              window.__qaFade.crate += 1;
              window.__qaFade.crateArgs.push(index);
              return orig.apply(this, arguments);
            };
          }
          if (rig && typeof rig.fadeEmptyTableBox === 'function') {
            const orig = rig.fadeEmptyTableBox;
            rig.fadeEmptyTableBox = function (slot) {
              window.__qaFade.tableBox += 1;
              window.__qaFade.tableSlots.push(slot);
              return orig.apply(this, arguments);
            };
          }
          return true;
        })()""")
        single_crate_pos = _crate_pos(page, empty_index) if empty_index is not None else None
        colliders_before = page.evaluate("(GW.world.colliders || []).length")
        rig_before = (_rig(page).get("state") or {})
        if single_crate_pos:
            _walk_to(page, float(single_crate_pos[0]) + 1.0, float(single_crate_pos[2]),
                     stop_distance=1.05)
            _aim_hit(page, single_crate_pos, "crate-pile")
            _wait_prompt(page, timeout=2.5)
            _click(page, "left")
            page.wait_until(
                f"(() => {{ const m = __gwqa.manual(); return m && m.openCrate === {int(empty_index)} ? m : null; }})()",
                8, drive_frames=True)
            _wait_idle(page, 8)
            page.wait_frames(0.3)
            single_boxes = [entry for entry in (_interactables(page).get("list") or [])
                            if entry.get("type") == "crate-box"]
            report.add("scene.single_box_crate",
                       "pass" if len(single_boxes) == 1 else "fail",
                       f"reseeded one-box crate shows {len(single_boxes)} crate-box target(s) (expected 1)")
            if single_boxes:
                _aim_hit(page, single_boxes[0].get("pos"), "crate-box")
                _wait_prompt(page, timeout=2.0)
                _click(page, "right")
                emptied = page.wait_until(
                    "(() => { const d = __gwqa.stateData();"
                    " return d && d.pile && d.pile.every((n) => n === 0) && d.hand.length === 1 ? d : null; })()",
                    6, drive_frames=True)
                page.wait_frames(1.3)  # 0.8s ghost fade + margin
                data_after = _data(page)
                rig_after = (_rig(page).get("state") or {})
                fade = page.evaluate("window.__qaFade || null") or {}
                exposed_after = page.evaluate("__gwqa.exposedIndices()") or []
                colliders_after = page.evaluate("(GW.world.colliders || []).length")
                crate_boxes_after = [entry for entry in (_interactables(page).get("list") or [])
                                     if entry.get("type") == "crate-box"]
                changes = _numeric_changes(rig_before, rig_after)
                crate_field_changed = any("crate" in str(key).lower() and abs(delta + 1) < 1e-6
                                          for key, delta in changes.items())
                faded_ok = (fade.get("crate", 0) >= 1 or crate_field_changed
                            or (isinstance(colliders_after, int) and isinstance(colliders_before, int)
                                and colliders_after == colliders_before - 1))
                report.add("scene.empty_crate_fade", "pass" if (faded_ok and emptied) else "fail",
                           f"last box taken -> cratesOpened={data_after.get('cratesOpened')}, "
                           f"fadeEmptyCrate calls={fade.get('crate')} args={fade.get('crateArgs')}, "
                           f"rig numeric changes={_truncate(changes, 300)}")
                report.add("scene.crate_collider_removed",
                           "pass" if (isinstance(colliders_after, int)
                                      and isinstance(colliders_before, int)
                                      and colliders_after == colliders_before - 1) else "fail",
                           f"colliders {colliders_before} -> {colliders_after} after the crate emptied")
                report.add("scene.crate_state_empty",
                           "pass" if (data_after.get("pile", [999])[int(empty_index)] == 0
                                      and int(empty_index) not in exposed_after
                                      and not crate_boxes_after
                                      and data_after.get("cratesOpened") == 1) else "fail",
                           f"pile[{empty_index}]={data_after.get('pile', [None] * 50)[int(empty_index)]}, "
                           f"exposed={exposed_after}, crate-box targets={len(crate_boxes_after)}, "
                           f"cratesOpened={data_after.get('cratesOpened')}")
            else:
                report.skip("scene.empty_crate_fade", "single-box crate did not expose its box")
                report.skip("scene.crate_collider_removed", "single-box crate did not expose its box")
                report.skip("scene.crate_state_empty", "single-box crate did not expose its box")
        else:
            for check_id in ("scene.single_box_crate", "scene.empty_crate_fade",
                             "scene.crate_collider_removed", "scene.crate_state_empty"):
                report.skip(check_id, "QA pile reseed failed")

        # -- table box + top-layer chocolate cap + tray cap ------------------
        hand_now = _data(page).get("hand") or []
        if not hand_now:
            report.skip("scene.place_box", "no chocolate box in hand to place")
            table_placed = False
        else:
            _walk_to(page, EXPECTED_BOX_SLOTS[0][0], -0.65, stop_distance=0.9)
            table_target = _target_pos(page, "table")
            place_point = table_target or [0.9, 0.95, 0.5]
            _aim_hit(page, place_point, "table")
            _wait_prompt(page, timeout=2.5)
            _click(page, "right")
            placed = page.wait_until(
                "(() => { const d = __gwqa.stateData();"
                " return d && d.hand && d.hand.length === 0 && d.table && d.table.filter(Boolean).length >= 1"
                " ? d : null; })()",
                6, drive_frames=True)
            _wait_idle(page, 6)
            report.add("scene.place_box", "pass" if placed else "fail",
                       f"placed box on table: hand={(placed or {}).get('hand')}, "
                       f"table={(placed or {}).get('table')}")
            table_placed = bool(placed)
        if table_placed:
            table_box = _target(page, "table-box")
            if table_box:
                _aim_hit(page, table_box.get("pos"), "table-box")
                _wait_prompt(page, timeout=2.5)
                _click(page, "left")
                opened_box = page.wait_until(
                    "(() => { const m = __gwqa.manual();"
                    " return m && m.openTableBox >= 0 ? m : null; })()", 8, drive_frames=True)
                _wait_idle(page, 8)
                page.wait_frames(0.3)
                chocolates = [entry for entry in (_interactables(page).get("list") or [])
                              if entry.get("type") == "chocolate"]
                report.add("scene.open_table_box",
                           "pass" if (opened_box and len(chocolates) <= 6 and len(chocolates) >= 1) else "fail",
                           f"open table box: manual={_truncate(opened_box, 300)}, "
                           f"visible top-layer chocolates={len(chocolates)} (cap 6)")
                report.add("scene.chocolate_cap",
                           "pass" if len(chocolates) == 6 else "fail",
                           f"visible chocolates in the open box={len(chocolates)} (expected exactly 6)")
                report.screenshots.append({**_save_shot(
                    page, out_dir / f"v07-open-box-{browser.name}.png", report),
                    "label": "v07-open-box"})
                # peeler: 4 layer takes -> tray 24 (tray cap)
                page.evaluate("__gwqa.patchData({nodes: ['t1-crowbar', 't1-tongs', 't1-peeler']})")
                page.wait_frames(0.3)
                take_errors = []
                for _ in range(6):
                    balance_now = _balance(page)
                    if (balance_now.get("tray") or 0) >= 24:
                        break
                    chocolate = _target(page, "chocolate")
                    if not chocolate:
                        take_errors.append("no chocolate target")
                        break
                    _aim_hit(page, chocolate.get("pos"), "chocolate")
                    _wait_prompt(page, timeout=2.0)
                    _click(page, "left")
                    page.wait_frames(0.6)
                    _wait_idle(page, 6)
                tray_value = _balance(page).get("tray")
                rig_tray_state = (_rig(page).get("state") or {}).get("tray")
                rig_tray = (rig_tray_state.get("chocolates")
                            if isinstance(rig_tray_state, dict) else rig_tray_state)
                tray_instanced = [entry for entry in (page.evaluate("__gwqa.instancedMeshes()") or [])
                                  if entry.get("count") == tray_value]
                report.add("scene.tray_cap",
                           "pass" if (tray_value == 24 and rig_tray == 24 and tray_instanced) else "fail",
                           f"tray={tray_value}/24, rig.tray={rig_tray}, "
                           f"instanced mesh with count={tray_value}: {_truncate(tray_instanced, 300)}, "
                           f"errors={take_errors}")
                instanced_list = page.evaluate("__gwqa.instancedMeshes()") or []
                counts = [entry.get("count") for entry in instanced_list
                          if isinstance(entry.get("count"), int)]
                pile_instanced = [entry for entry in instanced_list
                                  if entry.get("count") == 50]
                instanced_ok = (bool(pile_instanced) and bool(counts)
                                and max(counts) <= 60 and sum(counts) <= 600)
                report.add("scene.instanced_caps", "pass" if instanced_ok else "fail",
                           f"instanced meshes (count)={counts}; total instances={sum(counts)} "
                           f"(crate pile InstancedMesh count 50 present={bool(pile_instanced)}; "
                           f"manual caps: 50 crates / <=8 boxes / <=6 chocolates / 24 tray; "
                           f"total <600 proves 24,000 logical chocolates are never materialised)")
            else:
                report.skip("scene.open_table_box", "no table-box interactable after placement")
                report.skip("scene.chocolate_cap", "no table-box interactable after placement")
                report.skip("scene.tray_cap", "no table-box interactable after placement")
                report.skip("scene.instanced_caps", "no table-box interactable after placement")
        else:
            for check_id in ("scene.open_table_box", "scene.chocolate_cap",
                             "scene.tray_cap", "scene.instanced_caps"):
                report.skip(check_id, "no box on the table")

        _scene_direct_rig_checks(report, page, browser, out_dir)
        _scene_render_checks(report, page, browser, out_dir, fps_seconds)
    except Exception:
        report.add("scene.harness_error", "fail", traceback.format_exc(limit=6))
    finally:
        _console_finish(report, "scene", page, event_start)
        page.close()
    return report


# ---------------------------------------------------------------------------
# Scenario: layout / DPR / offline / fps (build-agnostic viewport contract)
# ---------------------------------------------------------------------------
LAYOUT_COMBOS = (
    (1280, 720, 1.0), (1280, 720, 1.5), (1280, 720, 2.0),
    (1920, 1080, 1.0), (1920, 1080, 1.5), (1920, 1080, 2.0),
)
PIXEL_RATIO_CAP = 1.5


def run_layout_scenario(browser: Browser, build_uri: str, out_dir: Path,
                        fps_seconds: float, transitional: bool) -> ScenarioReport:
    report = ScenarioReport("layout")
    report.url = build_uri + "?qa=1"
    page = PageSession(browser, "layout")
    event_start = len(page.cdp.events)
    try:
        loaded = _open_page(page, report.url)
        report.add("layout.load", "pass" if loaded else "fail",
                   "build loaded with ?qa=1" if loaded else "load/helpers timeout")
        if not loaded:
            return report
        for (width, height, dpr) in LAYOUT_COMBOS:
            label = f"{width}x{height}@{dpr:g}"
            page.set_viewport(width, height, dpr)
            if not _reload_helpers(page, build_uri + f"?qa=1&layout={width}x{height}x{dpr:g}"):
                report.add(f"layout.{label}.load", "fail", "reload timeout")
                continue
            page.set_viewport(width, height, dpr)
            page.wait_frames(0.35)
            viewport = page.evaluate("__gwqa.viewport()") or {}
            title = _title(page)
            fit = page.evaluate("__gwqa.titleFit()") or {}
            inner = viewport.get("inner") or [0, 0]
            de_client = viewport.get("deClient") or [0, 0]
            de_scroll = viewport.get("deScroll") or [0, 0]
            body_scroll = viewport.get("bodyScroll") or [0, 0]
            canvas_rect = viewport.get("canvasRect") or [0, 0, 0, 0]
            canvas_size = viewport.get("canvasSize") or [0, 0]
            expected_ratio = min(float(dpr), PIXEL_RATIO_CAP)
            expected_canvas = [round(width * expected_ratio), round(height * expected_ratio)]
            viewport_ok = (inner == [width, height]
                           and abs(float(viewport.get("dpr", 0)) - float(dpr)) <= 0.01)
            report.add(f"layout.{label}.viewport", "pass" if viewport_ok else "fail",
                       f"inner={inner}, devicePixelRatio={viewport.get('dpr')} "
                       f"(expected {width}x{height} @ {dpr})")
            no_scroll = (de_scroll == de_client
                         and body_scroll[0] <= inner[0] and body_scroll[1] <= inner[1]
                         and (viewport.get("scroll") or [0, 0]) == [0, 0])
            report.add(f"layout.{label}.no_scroll", "pass" if no_scroll else "fail",
                       f"documentElement client={de_client} scroll={de_scroll}, "
                       f"body scroll={body_scroll}, scrollXY={viewport.get('scroll')}")
            canvas_ok = (abs(canvas_rect[0]) < 0.5 and abs(canvas_rect[1]) < 0.5
                         and abs(canvas_rect[2] - width) < 0.5 and abs(canvas_rect[3] - height) < 0.5
                         and abs(canvas_size[0] - expected_canvas[0]) <= 2
                         and abs(canvas_size[1] - expected_canvas[1]) <= 2)
            report.add(f"layout.{label}.canvas", "pass" if canvas_ok else "fail",
                       f"canvas rect={canvas_rect}, drawing buffer={canvas_size}, "
                       f"expected buffer={expected_canvas} (pixel ratio min({dpr:g}, "
                       f"{PIXEL_RATIO_CAP})={expected_ratio:g})")
            screen = fit.get("screen") or [0, 0, 0, 0]
            grid = fit.get("grid")
            screen_scroll = fit.get("screenScroll") or [0, 0]
            screen_client = fit.get("screenClient") or [0, 0]
            title_fit = (
                screen[0] <= 0.5 and screen[1] <= 0.5
                and screen[2] >= width - 0.5 and screen[3] >= height - 0.5
                and screen_scroll[0] <= screen_client[0] + 1
                and screen_scroll[1] <= screen_client[1] + 1
                and (grid is None or (grid[0] >= -1 and grid[1] >= -1
                                      and grid[2] <= width + 1 and grid[3] <= height + 1)))
            play_rect = title.get("playRect") or [0, 0, 0, 0]
            buttons_inside = (play_rect[0] >= 0 and play_rect[1] >= 0
                              and play_rect[0] + play_rect[2] <= width + 0.5
                              and play_rect[1] + play_rect[3] <= height + 0.5)
            report.add(f"layout.{label}.title_fit", "pass" if (title_fit and buttons_inside) else "fail",
                       f"title scroll={screen_scroll} client={screen_client}, grid={grid}, "
                       f"PLAY rect={play_rect}")
            report.screenshots.append({**_save_shot(
                page, out_dir / f"v07-title-{width}x{height}@{dpr:g}-{browser.name}.png", report),
                "label": f"v07-title-{label}"})

            _click_center(page, title.get("playRect") or [0, 0, 0, 0])
            entered = page.wait_until("!!(window.GW && GW.app && GW.app.playing)", 8,
                                      drive_frames=True)
            page.wait_frames(0.4)
            game_view = page.evaluate("__gwqa.viewport()") or {}
            game_de_client = game_view.get("deClient") or [0, 0]
            game_de_scroll = game_view.get("deScroll") or [0, 0]
            game_body_scroll = game_view.get("bodyScroll") or [0, 0]
            game_canvas = game_view.get("canvasRect") or [0, 0, 0, 0]
            report.add(f"layout.{label}.game", "pass" if entered else "fail",
                       f"PLAY -> playing={bool(entered)}; titleHidden="
                       f"{(base.snapshot_ui(page) or {}).get('title', {}).get('hidden')}")
            game_no_scroll = (game_de_scroll == game_de_client
                              and game_body_scroll[0] <= width
                              and game_body_scroll[1] <= height
                              and abs(game_canvas[0]) < 0.5 and abs(game_canvas[1]) < 0.5
                              and abs(game_canvas[2] - width) < 0.5
                              and abs(game_canvas[3] - height) < 0.5)
            report.add(f"layout.{label}.game_no_scroll", "pass" if game_no_scroll else "fail",
                       f"in game: client={game_de_client} scroll={game_de_scroll}, "
                       f"body scroll={game_body_scroll}, canvas={game_canvas}")
            report.fps[f"play-{label}"] = _measure_fps(page, min(2.0, fps_seconds))
            _add_fps_check(report, f"layout.{label}.fps", report.fps[f"play-{label}"],
                           f"in-game at {label}")
            report.screenshots.append({**_save_shot(
                page, out_dir / f"v07-game-{width}x{height}@{dpr:g}-{browser.name}.png", report),
                "label": f"v07-game-{label}"})

        # -- offline file:// load (network stack forced offline) ------------
        page.set_viewport(VIEWPORT_WIDTH, VIEWPORT_HEIGHT, 1.0)
        try:
            page.cdp.call("Network.emulateNetworkConditions", {
                "offline": True, "latency": 0, "downloadThroughput": 0,
                "uploadThroughput": 0,
            })
            offline_url = build_uri + "?qa=1&offline=1"
            offline_loaded = _reload_helpers(page, offline_url)
            report.add("layout.offline.load", "pass" if offline_loaded else "fail",
                       "file:// build loaded with the network stack forced offline"
                       if offline_loaded else "offline file:// load timeout")
            if offline_loaded:
                offline_title = _title(page)
                _click_center(page, offline_title.get("playRect") or [0, 0, 0, 0])
                offline_play = page.wait_until(
                    "!!(window.GW && GW.app && GW.app.playing)", 8, drive_frames=True)
                page.wait_frames(0.5)
                resources = _resource_entries(page)
                report.add("layout.offline.play", "pass" if offline_play else "fail",
                           f"offline PLAY -> playing={bool(offline_play)}")
                report.add("layout.offline.no_resource_entries",
                           "pass" if not resources else "fail",
                           f"resource timing entries offline={resources}")
                report.screenshots.append({**_save_shot(
                    page, out_dir / f"v07-offline-{browser.name}.png", report),
                    "label": "v07-offline"})
        finally:
            try:
                page.cdp.call("Network.emulateNetworkConditions", {
                    "offline": False, "latency": 0, "downloadThroughput": -1,
                    "uploadThroughput": -1,
                })
            except Exception:
                pass
    except Exception:
        report.add("layout.harness_error", "fail", traceback.format_exc(limit=6))
    finally:
        _console_finish(report, "layout", page, event_start)
        page.close()
    return report


# ---------------------------------------------------------------------------
# Scenario: v0.7 manual flow (pile -> hand -> table -> open -> tray -> press)
# ---------------------------------------------------------------------------
FLOW_CHECK_IDS = (
    "flow.start", "flow.exposed_initial", "flow.walk_to_pile", "flow.pry_prompt",
    "flow.pry_open", "flow.crate_boxes", "flow.multi_open", "flow.take_box",
    "flow.hand_full", "flow.held_box_visual",
    "flow.walk_to_table", "flow.place_non_table", "flow.place_table",
    "flow.table_box_target", "flow.open_box", "flow.chocolate_cap",
    "flow.take_wrapped", "flow.unwrap", "flow.take_two", "flow.take_six",
    "flow.pad_full", "flow.tray_full",
    "flow.drag_tray", "flow.recycle_foil", "flow.c1_challenge",
    "flow.stack_capacity", "flow.stack_place", "flow.table_full",
    "flow.empty_table_box", "flow.empty_crate",
)


def _copy_prompts(page: PageSession) -> dict:
    copy = page.evaluate("__gwqa.copyObj()") or {}
    prompts = copy.get("prompt") if isinstance(copy, dict) else None
    return prompts if isinstance(prompts, dict) else {}


def _take_crate_box(page: PageSession, prompt: str | None = None) -> dict:
    targets = _crate_box_targets(page)
    target = targets[0] if targets else None
    if not target:
        return {}
    _aim_hit(page, target.get("pos"), "crate-box")
    _wait_prompt(page, prompt, timeout=2.5)
    _click(page, "right")
    page.wait_frames(0.4)
    _wait_idle(page, 6)
    return _manual(page)


def _place_box_on_table(page: PageSession) -> tuple[dict, str | None]:
    table_target = _target_pos(page, "table")
    if table_target:
        _aim_hit(page, table_target, "table")
    else:
        # The table raycast target is optional in getInteractables(); fall back to
        # the frozen tabletop centre so placement is still driven by a real click.
        _aim_world(page, [0.9, EXPECTED_TABLE["topY"], 0.5])
    page.wait_frames(0.15)
    prompt = _wait_prompt(page, timeout=2.5)
    _click(page, "right")
    page.wait_frames(0.4)
    _wait_idle(page, 6)
    return _manual(page), prompt


def _chocolate_targets(page: PageSession) -> list:
    """Box top-layer target list (wrapped in v0.7.1); never the tear pad."""
    chocolate = page.evaluate("__gwqa.targetList('chocolate')")
    if isinstance(chocolate, list) and chocolate:
        return chocolate
    wrapped = page.evaluate("__gwqa.wrappedTargets()")
    if isinstance(wrapped, list):
        return [entry for entry in wrapped if not (entry.get("data") or {}).get("pad")]
    return []


def _take_chocolate(page: PageSession, count: int, timeout: float = 8.0) -> dict:
    targets = _chocolate_targets(page)
    target = targets[0] if targets else None
    if not target:
        return {}
    _aim_hit(page, target.get("pos"), "chocolate")
    _wait_prompt(page, timeout=2.5)
    _click(page, "left")
    page.wait_frames(0.5)
    _wait_idle(page, timeout)


def run_flow_scenario(browser: Browser, build_uri: str, out_dir: Path,
                      fps_seconds: float, transitional: bool) -> ScenarioReport:
    report = ScenarioReport("flow")
    report.url = build_uri + "?qa=1"
    page = PageSession(browser, "flow")
    event_start = len(page.cdp.events)
    try:
        loaded = _open_page(page, report.url)
        report.add("flow.load", "pass" if loaded else "fail",
                   "build loaded with ?qa=1" if loaded else "load/helpers timeout")
        if not loaded:
            return report
        profile = _check_v07_api(report, page, {
            "GW.core.pile": lambda p: bool(p.get("hasPileApi")),
            "GW.world.rig.getRigState()": lambda p: bool(p.get("hasRig")),
            "GW.interaction.getManualState()": lambda p: bool(p.get("hasManualState")),
        }, transitional, "flow")
        if profile is None:
            _skip_checks(report, FLOW_CHECK_IDS,
                         "v0.7 manual-flow API unavailable in this build")
            return report

        title = _title(page)
        if not title.get("playRect"):
            report.add("flow.start", "fail", "PLAY button rect unavailable")
            return report
        _click_center(page, title["playRect"])
        entered = page.wait_until("!!(window.GW && GW.app && GW.app.playing)", 8, drive_frames=True)
        page.wait_until(
            "(() => { const l = __gwqa.lock(); return (l.isLocked || l.isFallback) ? true : null; })()",
            8, drive_frames=True)
        page.wait_frames(0.5)
        report.add("flow.start", "pass" if entered else "fail",
                   f"PLAY -> playing={bool(entered)}")
        if not entered:
            _skip_checks(report, FLOW_CHECK_IDS, "could not start the game")
            return report
        copy = _copy_prompts(page)
        prompts = {
            "pryPanel": copy.get("pryPanel") or "PRY THE PANEL",
            "pryAndTake": copy.get("pryAndTake") or "PRY AND TAKE A BOX",
            "takeBox": copy.get("takeBox") or "TAKE CHOCOLATE BOX",
            "handFull": copy.get("handFull") or "HAND FULL",
            "placeBox": copy.get("placeBox") or "PLACE BOX ON THE TABLE",
            "tableOnly": copy.get("tableOnly") or "TABLE ONLY",
            "tableFull": copy.get("tableFull") or "TABLE FULL",
            "openBox": copy.get("openBox") or "OPEN CHOCOLATE BOX",
            "takeOne": copy.get("takeOne") or "TAKE CHOCOLATE",
            "takeTwo": copy.get("takeTwo") or "TAKE 2 CHOCOLATES",
            "takeLayer": copy.get("takeLayer") or "TAKE THE LAYER",
            "trayFull": copy.get("trayFull") or "TRAY FULL · RECYCLE",
            "dragTray": copy.get("dragTray") or "DRAG THE TRAY TO THE PRESS",
        }
        initial_data = _data(page)
        initial_balance = _balance(page)
        exposed_initial = page.evaluate("__gwqa.exposedIndices()") or []
        exposed_ok = (isinstance(initial_data.get("pile"), list)
                      and len(initial_data["pile"]) == 50
                      and all(value == 8 for value in initial_data["pile"])
                      and len(exposed_initial) == EXPECTED_PILE["exposedInitial"]
                      and initial_balance.get("totalChocolates") == EXPECTED_PILE["totalChocolates"])
        report.add("flow.exposed_initial", "pass" if exposed_ok else "fail",
                   f"pile={len(initial_data.get('pile') or [])} crates, exposed={len(exposed_initial)} "
                   f"(expected 50/18), totalChocolates={initial_balance.get('totalChocolates')}")

        # -- prу an exposed crate ------------------------------------------
        crate_index = _pick_crate_index(page, 0, 0, 2)
        crate_pos = _crate_pos(page, crate_index) if crate_index is not None else None
        if crate_index is None or not crate_pos:
            _skip_checks(report, FLOW_CHECK_IDS[2:], "no exposed crate cell")
            return report
        walk = _walk_to(page, float(crate_pos[0]) + 1.0, float(crate_pos[2]),
                        stop_distance=1.05)
        distance = math.hypot(walk[0] - float(crate_pos[0]), walk[1] - float(crate_pos[2]))
        report.add("flow.walk_to_pile", "pass" if distance <= 2.6 else "fail",
                   f"walked to {walk} (crate {crate_pos}, distance={distance:.2f} m, "
                   f"interact range={EXPECTED_INTERACT['range']})")
        hit = _aim_hit(page, crate_pos, "crate-pile")
        prompt = _wait_prompt(page, timeout=2.5)
        hit_instance = None
        if isinstance(hit, dict) and hit.get("instanceId") is not None:
            hit_instance = page.evaluate(
                f"GW.world.rig.crateIndexFromInstance({int(hit['instanceId'])})")
        report.add("flow.pry_prompt",
                   "pass" if (isinstance(hit, dict) and hit.get("type") == "crate-pile"
                              and prompt in (prompts["pryPanel"], prompts["pryAndTake"])) else "fail",
                   f"crate hit={_truncate(hit, 300)} (instanceId maps to {hit_instance}), "
                   f"prompt={prompt!r} (expected {prompts['pryPanel']!r} or {prompts['pryAndTake']!r})")
        _click(page, "left")
        opened = page.wait_until(
            f"(() => {{ const m = __gwqa.manual(); return m && m.openCrate === {int(crate_index)} ? m : null; }})()",
            8, drive_frames=True)
        _wait_idle(page, 8)
        page.wait_frames(0.3)
        rig_state = (_rig(page).get("state") or {})
        report.add("flow.pry_open",
                   "pass" if (opened and rig_state.get("openCrate") == crate_index) else "fail",
                   f"manual.openCrate={(opened or {}).get('openCrate')}, "
                   f"rig.openCrate={rig_state.get('openCrate')}, rig={_truncate(rig_state, 400)}")
        crate_boxes = [entry for entry in (_interactables(page).get("list") or [])
                       if entry.get("type") == "crate-box"]
        open_boxes_visible = (_rig(page).get("state") or {}).get("openBoxInstances")
        if open_boxes_visible is None:
            open_boxes_visible = (_rig(page).get("state") or {}).get("openBoxes")
        boxes_cap_ok = ((isinstance(open_boxes_visible, int)
                         and 0 < open_boxes_visible <= OPEN_BOX_INSTANCE_CAP)
                        or (0 < len(crate_boxes) <= OPEN_BOX_INSTANCE_CAP))
        report.add("flow.crate_boxes", "pass" if boxes_cap_ok else "fail",
                   f"open crate shows {len(crate_boxes)} box targets / "
                   f"openBoxInstances={open_boxes_visible} (cap {OPEN_BOX_INSTANCE_CAP}; "
                   f"instanced, not 8 individual meshes required)")
        # v0.7.1: a second exposed crate can be opened at the same time (no auto-close)
        opened_crates_now = _manual(page).get("openCrates")
        if not isinstance(opened_crates_now, list) or len(opened_crates_now) < 2:
            second_index = _pick_crate_index(page, 0, 0, 3)
            second_pos = _crate_pos(page, second_index) if second_index is not None else None
            if second_pos:
                _walk_to(page, float(second_pos[0]) + 1.0, float(second_pos[2]), stop_distance=1.05)
                _aim_hit(page, second_pos, "crate-pile")
                _wait_prompt(page, timeout=2.0)
                _click(page, "left")
                page.wait_frames(0.8)
                _wait_idle(page, 8)
        multi_manual = _manual(page)
        multi_crates = multi_manual.get("openCrates")
        if not isinstance(multi_crates, list):
            multi_crates = _rig_open_crates(_rig(page).get("state") or {})
        rig_multi = _rig(page).get("state") or {}
        report.add("flow.multi_open",
                   "pass" if len(multi_crates) >= 2 else "fail",
                   f"openCrates={multi_crates} (expected >=2 simultaneously open; no auto-close), "
                   f"rig openShellInstances={rig_multi.get('openShellInstances')}")
        _walk_to(page, float(crate_pos[0]) + 1.0, float(crate_pos[2]), stop_distance=1.05)
        _aim_hit(page, crate_pos, "crate-pile")
        _wait_prompt(page, timeout=2.0)
        screenshot_crate = _save_shot(page, out_dir / f"v07-flow-crate-{browser.name}.png", report)
        report.screenshots.append({**screenshot_crate, "label": "v07-flow-crate"})

        # -- take a box into the hand; base capacity 1 ----------------------
        manual = _take_crate_box(page)
        hand = manual.get("hand")
        report.add("flow.take_box", "pass" if hand == 1 else "fail",
                   f"right click crate box -> hand={hand} (base capacity 1); manual={_truncate(manual, 400)}")
        # hand full: a second box must be refused with HAND FULL
        second = _take_crate_box(page)
        page.wait_frames(0.4)
        hud = _hud(page)
        hand_full_ok = (second.get("hand") == 1
                        and (hud.get("toast") == prompts["handFull"]
                             or hud.get("prompt") == prompts["handFull"]))
        report.add("flow.hand_full", "pass" if hand_full_ok else "fail",
                   f"second box refused: hand={second.get('hand')}, toast={hud.get('toast')!r}, "
                   f"prompt={hud.get('prompt')!r} (expected {prompts['handFull']!r})")

        # -- walk to the table ---------------------------------------------
        table_walk = _walk_to(page, EXPECTED_BOX_SLOTS[0][0], -0.65, stop_distance=0.9)
        report.add("flow.walk_to_table", "pass" if table_walk else "fail",
                   f"walked to table edge at {table_walk}")
        # non-table target: aiming at the north wall must refuse placement
        _aim_world(page, [1.0, 2.5, 4.99])
        page.wait_frames(0.2)
        _click(page, "right")
        page.wait_frames(0.5)
        hud = _hud(page)
        data_now = _data(page)
        table_after_reject = data_now.get("table") or []
        non_table_ok = (len(data_now.get("hand") or []) == 1
                        and not any(table_after_reject)
                        and (hud.get("toast") == prompts["tableOnly"]
                             or hud.get("prompt") == prompts["tableOnly"]))
        report.add("flow.place_non_table", "pass" if non_table_ok else "fail",
                   f"right click away from the table: hand={len(data_now.get('hand') or [])}, "
                   f"table={_truncate(table_after_reject, 300)}, toast={hud.get('toast')!r} "
                   f"(expected {prompts['tableOnly']!r})")
        manual, place_prompt = _place_box_on_table(page)
        data_now = _data(page)
        placed_slots = [index for index, slot in enumerate(data_now.get("table") or []) if slot]
        place_ok = (len(data_now.get("hand") or []) == 0 and placed_slots == [0])
        report.add("flow.place_table", "pass" if place_ok else "fail",
                   f"placed on table: hand={len(data_now.get('hand') or [])}, "
                   f"occupied slots={placed_slots} (expected free slot 0), "
                   f"prompt={place_prompt!r} (expected {prompts['placeBox']!r})")
        table_boxes = [entry for entry in (_interactables(page).get("list") or [])
                       if entry.get("type") == "table-box"]
        report.add("flow.table_box_target",
                   "pass" if len(table_boxes) == 1 else "fail",
                   f"table-box interactables after placement={len(table_boxes)} (expected 1)")
        if not table_boxes:
            _skip_checks(report, FLOW_CHECK_IDS[FLOW_CHECK_IDS.index("flow.open_box"):FLOW_CHECK_IDS.index("flow.empty_table_box")],
                         "no table box to open")
            return report

        # -- open the box, take 1 / 2 / 6 into the tray ---------------------
        _aim_hit(page, table_boxes[0].get("pos"), "table-box")
        _wait_prompt(page, prompts["openBox"], timeout=2.5)
        _click(page, "left")
        opened_box = page.wait_until(
            "(() => { const m = __gwqa.manual(); return m && m.openTableBox >= 0 ? m : null; })()",
            8, drive_frames=True)
        _wait_idle(page, 8)
        page.wait_frames(0.3)
        chocolates_visible = [entry for entry in (_interactables(page).get("list") or [])
                              if entry.get("type") == "chocolate"]
        report.add("flow.open_box",
                   "pass" if (opened_box and len(chocolates_visible) == 6) else "fail",
                   f"opened table box: manual={_truncate(opened_box, 300)}, "
                   f"visible top-layer chocolates={len(chocolates_visible)} (expected 6)")
        report.add("flow.chocolate_cap", "pass" if len(chocolates_visible) == 6 else "fail",
                   f"visible chocolates in the open box={len(chocolates_visible)} (cap 6)")
        report.screenshots.append({**_save_shot(
            page, out_dir / f"v07-flow-box-{browser.name}.png", report), "label": "v07-flow-box"})

        # v0.7.1 base flow: box top chocolates are WRAPPED; left click moves
        # one to the independent tear pad, then a second click unwraps it into
        # the bare tray.  huntPieces count on UNWRAP (docs/10 §2).
        tray_before = int((_balance(page).get("tray") or 0))
        pad_before = int((_balance(page).get("pad") or 0))
        hunt_before = int((_data(page).get("huntPieces") or 0))
        prompt_before = page.evaluate("__gwqa.prompt()")
        _take_chocolate(page, 1)
        after_wrapped = _data(page)
        pad_one = int((_balance(page).get("pad") or 0))
        slot_zero = (after_wrapped.get("table") or [None])[0] or {}
        take_wrapped_ok = (pad_one - pad_before == 1
                           and int((_balance(page).get("tray") or 0)) == tray_before
                           and slot_zero.get("chocolates") == 59)
        report.add("flow.take_wrapped", "pass" if take_wrapped_ok else "fail",
                   f"left click wrapped chocolate: pad {pad_before}->{pad_one}, "
                   f"tray stays {tray_before}, box=59, prompt={prompt_before!r} "
                   f"(expected {prompts.get('takeWrapped')!r})")
        # unwrap the wrapped chocolate from the pad into the bare tray
        pad_targets = page.evaluate("__gwqa.wrappedTargets()") or []
        prompt_unwrap = page.evaluate("__gwqa.prompt()")
        if pad_targets:
            _aim_hit(page, pad_targets[0].get("pos"), "wrapped-chocolate", tolerance=0.02)
            _wait_prompt(page, timeout=2.0)
        unwrap_prompt = page.evaluate("__gwqa.prompt()")
        _click(page, "left")
        page.wait_frames(0.6)
        _wait_idle(page, 8)
        tray_after_unwrap = int((_balance(page).get("tray") or 0))
        pad_after_unwrap = int((_balance(page).get("pad") or 0))
        hunt_after = int((_data(page).get("huntPieces") or 0))
        unwrap_ok = (tray_after_unwrap == tray_before + 1
                     and pad_after_unwrap == max(0, pad_one - 1)
                     and hunt_after >= hunt_before + 1)
        report.add("flow.unwrap", "pass" if unwrap_ok else "fail",
                   f"left click pad wrapped chocolate: pad {pad_one}->{pad_after_unwrap}, "
                   f"tray {tray_before}->{tray_after_unwrap}, huntPieces {hunt_before}->{hunt_after}; "
                   f"prompt before click={unwrap_prompt!r} (expected "
                   f"{prompts.get('unwrap')!r}); padTargets={len(pad_targets)}")
        # Tongs merge: take 1 + unwrap 1 in one action -> bare tray +1, pad unchanged
        page.evaluate("__gwqa.patchData({nodes: ['t1-crowbar', 't1-tongs']})")
        page.wait_frames(0.3)
        tray_before = int((_balance(page).get("tray") or 0))
        pad_before = int((_balance(page).get("pad") or 0))
        prompt_before = page.evaluate("__gwqa.prompt()")
        _take_chocolate(page, 1)
        tray_two = int((_balance(page).get("tray") or 0))
        pad_two = int((_balance(page).get("pad") or 0))
        report.add("flow.take_two", "pass" if (tray_two - tray_before == 1
                                               and pad_two == pad_before) else "fail",
                   f"t1-tongs merge: tray {tray_before}->{tray_two}, pad {pad_before}->{pad_two}, "
                   f"prompt={prompt_before!r} (expected {prompts.get('takeAndUnwrap')!r})")
        # Peeler merge: take a whole layer (6) + unwrap in one action -> tray +6
        page.evaluate("__gwqa.patchData({nodes: ['t1-crowbar', 't1-tongs', 't1-peeler']})")
        page.wait_frames(0.3)
        tray_before = int((_balance(page).get("tray") or 0))
        pad_before = int((_balance(page).get("pad") or 0))
        prompt_before = page.evaluate("__gwqa.prompt()")
        _take_chocolate(page, 6)
        tray_six = int((_balance(page).get("tray") or 0))
        pad_six = int((_balance(page).get("pad") or 0))
        report.add("flow.take_six", "pass" if (tray_six - tray_before == 6
                                               and pad_six == pad_before) else "fail",
                   f"t1-peeler layer merge: tray {tray_before}->{tray_six}, "
                   f"pad {pad_before}->{pad_six}, prompt={prompt_before!r} "
                   f"(expected {prompts.get('unwrapLayer')!r})")

        # -- tear pad capacity 12; extra take must be refused -----------------
        page.evaluate("__gwqa.patchData({nodes: ['t1-crowbar']})")
        page.wait_frames(0.3)
        pad_fill_errors = []
        for _ in range(4):
            if int((_balance(page).get("pad") or 0)) >= EXPECTED_PAD_CAPACITY:
                break
            _take_chocolate(page, 1)
        pad_value = int((_balance(page).get("pad") or 0))
        hud = _hud(page)
        _take_chocolate(page, 1)
        pad_after_extra = int((_balance(page).get("pad") or 0))
        pad_full_ok = (pad_value == EXPECTED_PAD_CAPACITY
                       and pad_after_extra == EXPECTED_PAD_CAPACITY
                       and (hud.get("toast") == prompts.get("padFull")
                            or hud.get("prompt") == prompts.get("padFull")))
        report.add("flow.pad_full", "pass" if pad_full_ok else "fail",
                   f"tear pad={pad_value}/12, extra take refused (pad={pad_after_extra}), "
                   f"toast={hud.get('toast')!r} (expected {prompts.get('padFull')!r})")
        # return to the peeler merge toolset for the tray-full test
        page.evaluate("__gwqa.patchData({nodes: ['t1-crowbar', 't1-tongs', 't1-peeler']})")
        page.wait_frames(0.3)

        # -- fill the tray to 24; extra take must be refused -----------------
        for _ in range(5):
            if int((_balance(page).get("tray") or 0)) >= EXPECTED_TRAY_CAPACITY:
                break
            _take_chocolate(page, 6)
        tray_full_value = int((_balance(page).get("tray") or 0))
        box_before = ((_data(page).get("table") or [{}])[0] or {}).get("chocolates")
        _take_chocolate(page, 1)
        tray_after = int((_balance(page).get("tray") or 0))
        box_after = ((_data(page).get("table") or [{}])[0] or {}).get("chocolates")
        hud = _hud(page)
        tray_full_ok = (tray_full_value == EXPECTED_TRAY_CAPACITY
                        and tray_after == EXPECTED_TRAY_CAPACITY
                        and box_after == box_before
                        and (hud.get("toast") == prompts["trayFull"]
                             or hud.get("prompt") == prompts["trayFull"]))
        report.add("flow.tray_full", "pass" if tray_full_ok else "fail",
                   f"tray={tray_full_value}/24; extra take refused (tray={tray_after}, "
                   f"box {box_before}->{box_after}), toast={hud.get('toast')!r} "
                   f"(expected {prompts['trayFull']!r})")

        # -- drag the tray to the press -> +N FOIL, C1 -----------------------
        page.evaluate("""(() => {
          window.__qaFlow = { recycle: 0, press: 0, last: null };
          const rig = GW.world && GW.world.rig;
          const pile = GW.core && GW.core.pile;
          if (pile && typeof pile.recycleTray === 'function') {
            const origRecycle = pile.recycleTray;
            pile.recycleTray = function () {
              const result = origRecycle.apply(this, arguments);
              window.__qaFlow.recycle += 1;
              window.__qaFlow.last = result;
              return result;
            };
          }
          if (rig && typeof rig.pressTray === 'function') {
            const origPress = rig.pressTray;
            rig.pressTray = function () {
              window.__qaFlow.press += 1;
              return origPress.apply(this, arguments);
            };
          }
          return true;
        })()""")
        _walk_to(page, 3.2, -0.95, stop_distance=0.85)
        tray_world = page.evaluate("__gwqa.trayPos()")
        tray_target = ({"pos": tray_world}
                       if isinstance(tray_world, list) and len(tray_world) == 3
                       else _target(page, "tray"))
        if not tray_target:
            report.add("flow.drag_tray", "fail", "no tray position/interactable found")
            _skip_checks(report, ("flow.recycle_foil", "flow.c1_challenge"),
                         "tray position unavailable")
        else:
            _aim_hit(page, tray_target.get("pos"), "tray", tolerance=0.02)
            tray_prompt = _wait_prompt(page, timeout=1.5)
            page.mouse_press("right")  # right-click on the tray starts the drag (left eats)
            dragging = page.wait_until(
                "(() => { const d = __gwqa.dragInfo(); return d.active ? d : null; })()",
                4, drive_frames=True)
            report.add("flow.drag_tray", "pass" if dragging else "fail",
                       f"right press tray -> dragging={bool(dragging)}, trayPrompt={tray_prompt!r}, "
                       f"{_truncate(dragging, 300)}")
            tray_count = int((_balance(page).get("tray") or 0))
            press_zone = page.evaluate("__gwqa.pressZone()") or {}
            if dragging and press_zone:
                target_xz = ((float(press_zone.get("minX", 0.0)) + float(press_zone.get("maxX", 0.0))) / 2.0,
                             (float(press_zone.get("minZ", 0.0)) + float(press_zone.get("maxZ", 0.0))) / 2.0)
                top_y = float((page.evaluate("__gwqa.worldInfo()") or {}).get("tableTopY") or 0.95)
                final_pos, samples = base.path_drag_to(
                    page, "__gwqa.trayPos()", target_xz, top_y, tolerance=0.08, iterations=14)
                page.mouse_release("right")
                page.wait_frames(0.8)
                _wait_idle(page, 8)
                foil_after = float(_data(page).get("foil") or 0.0)
                state_after = _data(page)
                flow_stats = page.evaluate("window.__qaFlow || null") or {}
                hud = _hud(page)
                foil_before = 0.0
                recycle_ok = (tray_count == EXPECTED_TRAY_CAPACITY
                              and abs(foil_after - tray_count) <= 0.01
                              and int((_balance(page).get("tray") or 0)) == 0
                              and int(flow_stats.get("recycle") or 0) >= 1
                              and int(flow_stats.get("press") or 0) >= 1)
                report.add("flow.recycle_foil", "pass" if recycle_ok else "fail",
                           f"tray {tray_count} -> press: FOIL={foil_after} (expected {tray_count}), "
                           f"trayAfter={_balance(page).get('tray')}, "
                           f"recycleTray calls={flow_stats.get('recycle')}, "
                           f"pressTray calls={flow_stats.get('press')}, "
                           f"chocolatesRecycled={state_after.get('chocolatesRecycled')}, "
                           f"trayPath={_truncate([[round(p[0], 2), round(p[2], 2)] for p in samples], 300)}")
                c1_ok = (int(state_after.get("challenge") or 1) == 2
                         and float(state_after.get("chocolatesRecycled") or 0) >= C1_CHOCOLATES
                         and "CHALLENGE 2/3" in (hud.get("challenge") or ""))
                report.add("flow.c1_challenge", "pass" if c1_ok else "fail",
                           f"challenge={state_after.get('challenge')}, "
                           f"chocolatesRecycled={state_after.get('chocolatesRecycled')}, "
                           f"HUD={hud.get('challenge')!r} (C1 needs 15 recycled)")
            else:
                _skip_checks(report, ("flow.recycle_foil", "flow.c1_challenge"),
                             "tray drag or press zone unavailable")

        # -- t1-stack: hand capacity 3, stack placements, then TABLE FULL ----
        page.evaluate("__gwqa.patchData({nodes: ['t1-crowbar', 't1-tongs', 't1-peeler',"
                      " 't1-stack'], challenge: 2})")
        page.wait_frames(0.4)
        capacity = int((_balance(page).get("handCapacity") or 0))
        _walk_to(page, float(crate_pos[0]) + 1.0, float(crate_pos[2]), stop_distance=1.05)
        for _ in range(3):
            manual = _take_crate_box(page)
        hand_after_stack = _manual(page).get("hand")
        fourth = _take_crate_box(page)
        page.wait_frames(0.4)
        hud = _hud(page)
        stack_ok = (capacity == EXPECTED_HAND["stackCapacity"] and hand_after_stack == 3
                    and fourth.get("hand") == 3
                    and (hud.get("toast") == prompts["handFull"]
                         or hud.get("prompt") == prompts["handFull"]))
        report.add("flow.stack_capacity", "pass" if stack_ok else "fail",
                   f"handCapacity={capacity} (expected 3), hand after 3 takes={hand_after_stack}, "
                   f"4th refused -> hand={fourth.get('hand')}, toast={hud.get('toast')!r}")
        held = page.evaluate("__gwqa.heldBox()") or {}
        held_state = held.get("state") if isinstance(held, dict) else None
        held_visible = None
        if isinstance(held_state, dict):
            held_visible = held_state.get("visible")
            if held_visible is None:
                held_visible = bool(held_state.get("count") or held_state.get("boxes"))
        elif isinstance(held_state, list):
            held_visible = len(held_state) > 0
        report.add("flow.held_box_visual",
                   "pass" if (held.get("available") and held_visible) else "fail",
                   f"hand={_manual(page).get('hand')} boxes -> rig held visual state="
                   f"{_truncate(held_state, 400)} (boxes shown lower-centre while carried)")
        _walk_to(page, EXPECTED_BOX_SLOTS[2][0], -0.65, stop_distance=0.9)
        placed = 0
        for _ in range(3):
            manual, _prompt = _place_box_on_table(page)
            if manual.get("hand") == 0 or len([slot for slot in (manual.get("table") or []) if slot]) >= 4:
                placed += 1
                if not manual.get("hand"):
                    break
        occupied = [index for index, slot in enumerate(_data(page).get("table") or []) if slot]
        report.add("flow.stack_place",
                   "pass" if len(occupied) >= 4 and not (_data(page).get("hand") or []) else "fail",
                   f"stacked placements -> occupied table slots={occupied}, "
                   f"hand={len(_data(page).get('hand') or [])}")

        # take two more boxes and fill the last table slot; a further placement
        # must be refused with TABLE FULL while the hand keeps its box.
        _walk_to(page, float(crate_pos[0]) + 1.0, float(crate_pos[2]), stop_distance=1.05)
        for _ in range(2):
            _take_crate_box(page)
        _walk_to(page, EXPECTED_BOX_SLOTS[2][0], -0.65, stop_distance=0.9)
        for _ in range(2):
            manual, _prompt = _place_box_on_table(page)
            if not manual.get("hand"):
                break
        table_slots = _data(page).get("table") or []
        occupied = [index for index, slot in enumerate(table_slots) if slot]
        hand_before = len(_data(page).get("hand") or [])
        table_target = _target_pos(page, "table") or [0.9, 0.95, 0.5]
        _aim_hit(page, table_target, "table")
        table_full_prompt = _wait_prompt(page, prompts["tableFull"], timeout=2.0)
        _click(page, "right")
        page.wait_frames(0.5)
        hand_after = len(_data(page).get("hand") or [])
        hud = _hud(page)
        table_full_ok = (len(occupied) == 5 and hand_before == 1 and hand_after == 1
                         and (table_full_prompt == prompts["tableFull"]
                              or hud.get("toast") == prompts["tableFull"]))
        report.add("flow.table_full", "pass" if table_full_ok else "fail",
                   f"table occupied={occupied} (5 slots), hand {hand_before}->{hand_after} after a "
                   f"TABLE FULL placement attempt, prompt={table_full_prompt!r}, "
                   f"toast={hud.get('toast')!r} (expected {prompts['tableFull']!r})")
        report.screenshots.append({**_save_shot(
            page, out_dir / f"v07-flow-table-{browser.name}.png", report), "label": "v07-flow-table"})

        # -- empty table box fades and frees its slot ------------------------
        page.evaluate("""(() => {
          window.__qaFade = window.__qaFade || { crate: 0, tableBox: 0 };
          const rig = GW.world && GW.world.rig;
          if (rig && typeof rig.fadeEmptyCrate === 'function') {
            const orig = rig.fadeEmptyCrate;
            rig.fadeEmptyCrate = function (index) {
              window.__qaFade.crate += 1;
              return orig.apply(this, arguments);
            };
          }
          if (rig && typeof rig.fadeEmptyTableBox === 'function') {
            const orig = rig.fadeEmptyTableBox;
            rig.fadeEmptyTableBox = function (slot) {
              window.__qaFade.tableBox += 1;
              return orig.apply(this, arguments);
            };
          }
          return true;
        })()""")
        seed_slot = 1
        seeded = page.evaluate(f"""(() => {{
          const state = GW.app.state;
          const data = state.data;
          const rig = GW.world.rig;
          data.table[{seed_slot}] = {{ chocolates: 1, open: true }};
          data.openTableBox = {seed_slot};
          if (GW.core.normalizeData) GW.core.normalizeData(data);
          if (rig.syncTable) rig.syncTable(state);
          if (rig.openTableBox) rig.openTableBox({seed_slot});
          return {{ slot: {seed_slot}, table: data.table, openTableBox: data.openTableBox }};
        }})()""") or {}
        page.wait_frames(0.5)
        target = _target(page, "chocolate")
        if target:
            _aim_hit(page, target.get("pos"), "chocolate")
            _wait_prompt(page, timeout=2.0)
            _click(page, "left")
            page.wait_frames(1.3)
            data_now = _data(page)
            fade_stats = page.evaluate("window.__qaFade || null") or {}
            slot_now = (data_now.get("table") or [None] * 5)[seed_slot]
            boxes_now = [entry for entry in (_interactables(page).get("list") or [])
                         if entry.get("type") == "table-box" and (entry.get("data") or {}).get("slot") == seed_slot]
            empty_ok = (slot_now is None and not boxes_now
                        and int(fade_stats.get("tableBox") or 0) >= 1)
            report.add("flow.empty_table_box", "pass" if empty_ok else "fail",
                       f"seeded slot {seed_slot} chocolates=1, took it: slot={_truncate(slot_now, 120)}, "
                       f"table-box targets={len(boxes_now)}, fadeEmptyTableBox calls="
                       f"{fade_stats.get('tableBox')} (slot must be freed)")
        else:
            report.skip("flow.empty_table_box",
                        f"seeded empty-box test could not aim a chocolate (seeded={_truncate(seeded, 300)})")

        # -- empty crate: 0.8s fade + removal --------------------------------
        reseed = page.evaluate("""(() => {
          const state = GW.app.state;
          const data = state.data;
          const rig = GW.world.rig;
          const cells = GW.core.pile.cells();
          const target = cells.find((c) => c.t === 0 && c.r === 0 && c.c === 2) || cells[0];
          data.pile = new Array(cells.length).fill(0);
          data.pile[target.i] = 1;
          data.hand = [];
          data.table = [null, null, null, null, null];
          data.openCrates = [];
          data.openTableBox = -1;
          data.tearPad = { wrapped: 0 };
          data.tray = { chocolates: 0 };
          data.cratesOpened = 0;
          if (GW.core.normalizeData) GW.core.normalizeData(data);
          if (rig.reset) rig.reset(state);
          if (rig.syncTable) rig.syncTable(state);
          return { index: target.i };
        })()""") or {}
        empty_index = reseed.get("index")
        if empty_index is not None:
            empty_pos = _crate_pos(page, empty_index)
            if empty_pos:
                _walk_to(page, float(empty_pos[0]) + 1.0, float(empty_pos[2]),
                         stop_distance=1.05)
                _aim_hit(page, empty_pos, "crate-pile")
                _wait_prompt(page, timeout=2.5)
                _click(page, "left")
                emptied = page.wait_until(
                    "(() => { const d = __gwqa.stateData();"
                    " return d && d.pile.every((n) => n === 0) ? d : null; })()",
                    8, drive_frames=True)
                page.wait_frames(1.4)
                data_after = _data(page)
                fade_stats = page.evaluate("window.__qaFade || null") or {}
                exposed_after = page.evaluate("__gwqa.exposedIndices()") or []
                rig_after = _rig(page).get("state") or {}
                crate_boxes_after = [entry for entry in (_interactables(page).get("list") or [])
                                     if entry.get("type") == "crate-box"]
                # The rig fades an emptied crate automatically from its pile diff
                # (detectPileChanges -> fadeEmptyCrate internal), so accept either the
                # wrapped fadeEmptyCrate call or the rig's own removal evidence.
                auto_faded = (int(fade_stats.get("crate") or 0) >= 1
                              or rig_after.get("visibleCrates") == 0
                              or (isinstance(rig_after.get("crateFades"), int)
                                  and rig_after.get("crateFades") == 0
                                  and bool(emptied)))
                empty_crate_ok = (bool(emptied) and data_after.get("pile", [999])[int(empty_index)] == 0
                                  and int(empty_index) not in exposed_after
                                  and not crate_boxes_after
                                  and int(data_after.get("cratesOpened") or 0) >= 1
                                  and auto_faded)
                report.add("flow.empty_crate", "pass" if empty_crate_ok else "fail",
                           f"last box taken from crate {empty_index}: cratesOpened="
                           f"{data_after.get('cratesOpened')}, exposed={exposed_after}, "
                           f"crate-box targets={len(crate_boxes_after)}, "
                           f"fadeEmptyCrate calls={fade_stats.get('crate')}, "
                           f"rig.visibleCrates={rig_after.get('visibleCrates')}")
            else:
                report.skip("flow.empty_crate", "empty-crate position unavailable")
        else:
            report.skip("flow.empty_crate", "empty-crate reseed failed")
    except Exception:
        report.add("flow.harness_error", "fail", traceback.format_exc(limit=6))
    finally:
        _console_finish(report, "flow", page, event_start)
        page.close()
    return report


# ---------------------------------------------------------------------------
# Scenario: economy, challenge chain, automation, inspection, golden, ending
# ---------------------------------------------------------------------------
ECONOMY_CHECK_IDS = (
    "economy.start", "economy.node_table", "economy.auto_rates", "economy.golden_tuning",
    "economy.check_rates", "economy.c2_threshold", "economy.c1_real", "economy.c1_hud",
    "economy.board_walk", "economy.buy_path", "economy.c2_complete",
    "economy.inspection_6", "economy.magnet_10_5",
    "economy.automation_retained", "economy.automation_no_stock_deduction",
    "economy.golden_spawn", "economy.golden_inspection_pause",
    "economy.golden_no_auto_claim", "economy.golden_claim_once",
    "economy.golden_claim_once_dup",
    "economy.ending_stats", "economy.ending_facts", "economy.ending_credits",
    "economy.ending_no_scroll", "economy.ending_save_cleared",
    "economy.playagain_fresh", "economy.playagain_ui", "economy.playagain_save_cleared",
    "economy.playagain_control",
)


def _walk_to_board_v07(page: PageSession) -> list[float]:
    """Walk around the long table to the north-wall tech board (14x10 room)."""
    _walk_to(page, -2.85, -0.9, stop_distance=0.8)
    _walk_to(page, -2.85, 3.55, stop_distance=0.8)
    return _walk_to(page, 1.0, 3.55, stop_distance=0.7)


def _board_map_v07(page: PageSession) -> dict:
    value = page.evaluate("__gwqa.boardMap()")
    return value if isinstance(value, dict) else {}


def _buy_node_v07(page: PageSession, node_id: str, board_map: dict) -> dict:
    """Buy one tech-board node with trusted CDP clicks and active-sensitivity aim."""
    entry = board_map.get(node_id) or {}
    point = entry.get("world")
    before = _data(page)
    attempts = []
    for _attempt in range(2):
        prompt = None
        hit = None
        for off_x, off_y in ((0.0, 0.0), (0.02, 0.0), (-0.02, 0.0),
                             (0.0, 0.02), (0.0, -0.02), (0.04, 0.0)):
            if not point:
                break
            _aim_world(page, [point[0] + off_x, point[1] + off_y, point[2]], tolerance=0.006)
            page.wait_frames(0.12)
            hit = page.evaluate("__gwqa.hit()")
            if (isinstance(hit, dict) and hit.get("type") == "tech-board"
                    and hit.get("nodeId") == node_id):
                prompt = page.evaluate("__gwqa.prompt()")
                break
        attempts.append({"node": node_id, "hit": hit, "prompt": prompt})
        if not prompt:
            continue
        _click(page, "left")
        purchased = page.wait_until(
            "(() => { const d = __gwqa.stateData();"
            f" return d && (d.nodes || []).indexOf({json.dumps(node_id)}) >= 0 ? d : null; }})()",
            8, drive_frames=True)
        if purchased:
            after = _data(page)
            before_foil = float(before.get("foil") or 0.0)
            after_foil = float(after.get("foil") or 0.0)
            return {"ok": True, "attempts": attempts, "prompt": prompt,
                    "cost": EXPECTED_NODE_COSTS.get(node_id),
                    "foil_delta": before_foil - after_foil,
                    "after": after}
    after = _data(page)
    return {"ok": False, "attempts": attempts,
            "prompt": attempts[-1]["prompt"] if attempts else None,
            "after": after}


def _inspection_rate(derived: dict, tuning: dict) -> tuple[float | None, str]:
    """Inspection-mode pieces/s from tuning or derived (contract: 6 / 10.5)."""
    for key in ("checkPiecesPerSec", "inspectionPiecesPerSec", "checkPieces"):
        value = tuning.get(key)
        if isinstance(value, (int, float)):
            return float(value), f"TUNING.{key}"
    for key in ("checkCratesPerSec",):
        value = tuning.get(key)
        if isinstance(value, (int, float)):
            return float(value) * 3.0, f"TUNING.{key}*3"
    for key in ("checkPiecesPerSec", "inspectionPiecesPerSec", "checkRate",
                "checkPieces", "piecesPerSec"):
        value = derived.get(key)
        if isinstance(value, (int, float)):
            factor = 3.0 if key == "checkRate" and value <= 4.0 else 1.0
            return float(value) * factor, f"derived.{key}" + ("*3" if factor != 1.0 else "")
    return None, "not found"


def _magnet_rate(derived: dict, tuning: dict) -> tuple[float | None, str]:
    for key in ("magnetCheckPiecesPerSec", "magnetInspectionPiecesPerSec"):
        value = tuning.get(key)
        if isinstance(value, (int, float)):
            return float(value), f"TUNING.{key}"
    for key in ("magnetCheckCratesPerSec",):
        value = tuning.get(key)
        if isinstance(value, (int, float)):
            return float(value) * 3.0, f"TUNING.{key}*3"
    for key in ("magnetCheckRate", "checkRateWithMagnet", "magnetRate"):
        value = derived.get(key)
        if isinstance(value, (int, float)):
            factor = 3.0 if value <= 4.0 else 1.0
            return float(value) * factor, f"derived.{key}" + ("*3" if factor != 1.0 else "")
    return None, "not found"


def run_economy_scenario(browser: Browser, build_uri: str, out_dir: Path,
                         fps_seconds: float, transitional: bool) -> ScenarioReport:
    report = ScenarioReport("economy")
    report.url = build_uri + "?qa=1"
    page = PageSession(browser, "economy")
    event_start = len(page.cdp.events)
    try:
        loaded = _open_page(page, report.url)
        report.add("economy.load", "pass" if loaded else "fail",
                   "build loaded with ?qa=1" if loaded else "load/helpers timeout")
        if not loaded:
            return report
        profile = _check_v07_api(report, page, {
            "GW.core.pile": lambda p: bool(p.get("hasPileApi")),
            "GW.world.rig.getRigState()": lambda p: bool(p.get("hasRig")),
            "GW.interaction.getManualState()": lambda p: bool(p.get("hasManualState")),
        }, transitional, "economy")
        if profile is None:
            _skip_checks(report, ECONOMY_CHECK_IDS, "v0.7 economy/flow API unavailable in this build")
            return report
        title = _title(page)
        _click_center(page, title.get("playRect") or [0, 0, 0, 0])
        entered = page.wait_until("!!(window.GW && GW.app && GW.app.playing)", 8, drive_frames=True)
        page.wait_until(
            "(() => { const l = __gwqa.lock(); return (l.isLocked || l.isFallback) ? true : null; })()",
            8, drive_frames=True)
        page.wait_frames(0.4)
        report.add("economy.start", "pass" if entered else "fail", f"playing={bool(entered)}")
        if not entered:
            _skip_checks(report, ECONOMY_CHECK_IDS, "could not start the game")
            return report
        tuning = page.evaluate("__gwqa.tuning()") or {}
        prompts = _copy_prompts(page)
        copy_challenge = page.evaluate("GW.COPY && GW.COPY.challenge ? GW.COPY.challenge : null") or {}
        node_meta = {node.get("id"): node for node in (tuning.get("nodes") or [])
                     if isinstance(node, dict)}
        cost_bad = [node_id for node_id, cost in EXPECTED_NODE_COSTS.items()
                    if not node_meta.get(node_id) or int(node_meta[node_id].get("cost", -1)) != cost]
        node_table_ok = (len(node_meta) == len(EXPECTED_NODE_COSTS) and not cost_bad
                         and any(node.get("id") == "t1-stack" for node in (tuning.get("nodes") or [])))
        report.add("economy.node_table", "pass" if node_table_ok else "fail",
                   f"nodes={len(node_meta)} (expected 14), mismatched costs={cost_bad}, "
                   f"t1-stack present={bool(node_meta.get('t1-stack'))}")
        auto_rates = tuning.get("autoRates") or {}
        multipliers = tuning.get("autoMultipliers") or {}
        auto_ok = (all(abs(float(auto_rates.get(key, -1)) - value) < 1e-9
                       for key, value in EXPECTED_AUTO_RATES.items())
                   and all(abs(float(multipliers.get(key, -1)) - value) < 1e-9
                           for key, value in EXPECTED_AUTO_MULTIPLIERS.items()))
        report.add("economy.auto_rates", "pass" if auto_ok else "fail",
                   f"autoRates={auto_rates} (expected {EXPECTED_AUTO_RATES}), "
                   f"autoMultipliers={multipliers}")
        golden_tuning = tuning.get("golden") or {}
        golden_expected = {"pBase": 0.000233, "growthDivisor": 120, "cap": 0.35,
                           "guard": GOLDEN_GUARD, "goldenTongsGuard": GOLDEN_TONGS_GUARD}
        golden_ok = all(abs(float(golden_tuning.get(key, -1)) - value) < 1e-9
                        for key, value in golden_expected.items())
        report.add("economy.golden_tuning", "pass" if golden_ok else "fail",
                   f"TUNING.golden={_truncate(golden_tuning, 400)} (expected "
                   f"2.33e-4 growth/120 cap 0.35 guard 660/510)")
        base_rate, base_source = _inspection_rate(_derived(page), tuning)
        check_ok = base_rate is not None and abs(base_rate - CHECK_PIECES_PER_SEC) < 1e-6
        report.add("economy.check_rates", "pass" if check_ok else "fail",
                   f"inspection rate before magnet={base_rate} (source {base_source}) "
                   f"(expected {CHECK_PIECES_PER_SEC} pieces/s; magnet expected "
                   f"{MAGNET_CHECK_PIECES_PER_SEC})")
        expected_c2_cost = sum(EXPECTED_NODE_COSTS[node_id] for node_id in C2_MIN_NODES)
        report.add("economy.c2_threshold",
                   "pass" if expected_c2_cost == C2_MIN_COST else "fail",
                   f"cheapest C1->C2 node path {list(C2_MIN_NODES)} costs {expected_c2_cost} "
                   f"(contract minimum {C2_MIN_COST}); asserted again after the real buys")

        # -- C1 with a real manual crate cycle -------------------------------
        initial = _data(page)
        crate_index = _pick_crate_index(page, 0, 0, 2)
        crate_pos = _crate_pos(page, crate_index)
        copy = prompts
        # seed only the take-size tools so the QA loop stays quick; the money
        # path (recycle -> FOIL -> challenge) is real.
        page.evaluate("__gwqa.patchData({nodes: ['t1-crowbar', 't1-tongs', 't1-peeler'],"
                      " challenge: 1, foil: 0, chocolatesRecycled: 0, cratesOpened: 0,"
                      " huntPieces: 0, huntGolden: 0})")
        page.wait_frames(0.3)
        _walk_to(page, float(crate_pos[0]) + 1.0, float(crate_pos[2]), stop_distance=1.05)
        _aim_hit(page, crate_pos, "crate-pile")
        _wait_prompt(page, timeout=2.5)
        _click(page, "left")
        page.wait_until(
            f"(() => {{ const m = __gwqa.manual(); return m && m.openCrate === {int(crate_index)} ? m : null; }})()",
            8, drive_frames=True)
        _wait_idle(page, 8)
        _walk_to(page, EXPECTED_BOX_SLOTS[0][0], -0.65, stop_distance=0.9)
        manual = _manual(page)
        if manual.get("hand") != 1:  # t1-crowbar auto-takes the first box on pry
            manual = _take_crate_box(page)
        if manual.get("hand") == 1:
            _place_box_on_table(page)
            table_box = _target(page, "table-box")
            if table_box:
                _aim_hit(page, table_box.get("pos"), "table-box")
                _wait_prompt(page, timeout=2.5)
                _click(page, "left")
                page.wait_until(
                    "(() => { const m = __gwqa.manual(); return m && m.openTableBox >= 0 ? m : null; })()",
                    8, drive_frames=True)
                _wait_idle(page, 8)
        for _ in range(4):
            if int((_balance(page).get("tray") or 0)) >= 18:
                break
            _take_chocolate(page, 6)
        tray_c1 = int((_balance(page).get("tray") or 0))
        page.evaluate("""(() => {
          window.__qaFlow = { recycle: 0, press: 0, last: null };
          const rig = GW.world && GW.world.rig;
          const pile = GW.core && GW.core.pile;
          if (pile && typeof pile.recycleTray === 'function') {
            const origRecycle = pile.recycleTray;
            pile.recycleTray = function () {
              const result = origRecycle.apply(this, arguments);
              window.__qaFlow.recycle += 1;
              window.__qaFlow.last = result;
              return result;
            };
          }
          if (rig && typeof rig.pressTray === 'function') {
            const origPress = rig.pressTray;
            rig.pressTray = function () {
              window.__qaFlow.press += 1;
              return origPress.apply(this, arguments);
            };
          }
          return true;
        })()""")
        _walk_to(page, 3.2, -0.95, stop_distance=0.85)
        tray_world = page.evaluate("__gwqa.trayPos()")
        tray_target = ({"pos": tray_world}
                       if isinstance(tray_world, list) and len(tray_world) == 3
                       else _target(page, "tray"))
        foil_after_c1 = None
        c1_ok = False
        if tray_target:
            _aim_hit(page, tray_target.get("pos"), "tray", tolerance=0.02)
            page.mouse_press("right")  # right-click on the tray starts the drag
            dragging = page.wait_until(
                "(() => { const d = __gwqa.dragInfo(); return d.active ? d : null; })()",
                4, drive_frames=True)
            if dragging:
                press_zone = page.evaluate("__gwqa.pressZone()") or {}
                if press_zone:
                    target_xz = ((float(press_zone.get("minX", 0.0)) + float(press_zone.get("maxX", 0.0))) / 2.0,
                                 (float(press_zone.get("minZ", 0.0)) + float(press_zone.get("maxZ", 0.0))) / 2.0)
                    top_y = float((page.evaluate("__gwqa.worldInfo()") or {}).get("tableTopY") or 0.95)
                    base.path_drag_to(page, "__gwqa.trayPos()", target_xz, top_y,
                                      tolerance=0.08, iterations=14)
                page.mouse_release("right")
                page.wait_frames(1.0)
                _wait_idle(page, 8)
                state_c1 = _data(page)
                foil_after_c1 = float(state_c1.get("foil") or 0.0)
                flow_stats = page.evaluate("window.__qaFlow || null") or {}
                hud = _hud(page)
                c1_ok = (tray_c1 >= C1_CHOCOLATES
                         and abs(foil_after_c1 - tray_c1) <= 0.01
                         and int(state_c1.get("challenge") or 1) == 2
                         and float(state_c1.get("chocolatesRecycled") or 0.0) >= C1_CHOCOLATES
                         and int(flow_stats.get("recycle") or 0) >= 1
                         and int(flow_stats.get("press") or 0) >= 1)
                report.add("economy.c1_real", "pass" if c1_ok else "fail",
                           f"recycled tray={tray_c1} -> FOIL={foil_after_c1} (1 chocolate = 1 FOIL), "
                           f"challenge={state_c1.get('challenge')}, "
                           f"chocolatesRecycled={state_c1.get('chocolatesRecycled')}, "
                           f"recycleTray calls={flow_stats.get('recycle')}, "
                           f"pressTray calls={flow_stats.get('press')}")
                report.add("economy.c1_hud",
                           "pass" if "CHALLENGE 2/3" in (hud.get("challenge") or "") else "fail",
                           f"HUD challenge={hud.get('challenge')!r}")
            else:
                report.add("economy.c1_real", "fail", "tray drag did not start")
                report.skip("economy.c1_hud", "tray drag did not start")
        else:
            report.add("economy.c1_real", "fail", "tray interactable unavailable")
            report.skip("economy.c1_hud", "tray interactable unavailable")
        report.screenshots.append({**_save_shot(
            page, out_dir / f"v07-economy-c1-{browser.name}.png", report), "label": "v07-economy-c1"})

        # -- real board buys: the 156-FOIL minimum C2 path -------------------
        board_walk = _walk_to_board_v07(page)
        board_map = _board_map_v07(page)
        report.add("economy.board_walk",
                   "pass" if board_map else "fail",
                   f"walked to the tech board at {board_walk}, "
                   f"board nodes mapped={len(board_map)}")
        # documented QA funding: the acceptance goal is cost/effect correctness,
        # not a full 156-chocolate grind (human 5-run is explicitly out of scope).
        page.evaluate("__gwqa.patchData({foil: 156, nodes: [], challenge: 2})")
        page.wait_frames(0.4)
        buy_results = {}
        order = list(C2_MIN_NODES)
        for index, node_id in enumerate(order):
            result = _buy_node_v07(page, node_id, board_map)
            buy_results[node_id] = result
            after = result.get("after") or {}
            state_after = _data(page)
            expected_cost = EXPECTED_NODE_COSTS[node_id]
            ok = (bool(result.get("ok"))
                  and node_id in (state_after.get("nodes") or [])
                  and abs(float(result.get("foil_delta") or 0.0) - expected_cost) <= 0.01)
            # challenge must still be 2 until the third machine is bought
            if index < len(order) - 1:
                ok = ok and int(state_after.get("challenge") or 0) == 2
            report.add(f"economy.buy_{node_id}", "pass" if ok else "fail",
                       f"cost={expected_cost}, FOIL delta={result.get('foil_delta')}, "
                       f"prompt={result.get('prompt')!r}, nodes={state_after.get('nodes')}")
        state_final = _data(page)
        total_spent = sum(EXPECTED_NODE_COSTS[node_id] for node_id in order)
        c2_ok = (int(state_final.get("challenge") or 0) == 3
                 and float(state_final.get("foil") or 0.0) == 0.0
                 and all(node_id in (state_final.get("nodes") or []) for node_id in order)
                 and total_spent == C2_MIN_COST)
        report.add("economy.buy_path",
                   "pass" if all(bool(result.get("ok")) for result in buy_results.values()) else "fail",
                   f"real board buys={_truncate({node: {k: v for k, v in result.items() if k in ('ok', 'foil_delta', 'prompt')} for node, result in buy_results.items()}, 900)}")
        report.add("economy.c2_complete", "pass" if c2_ok else "fail",
                   f"challenge={state_final.get('challenge')}, foil={state_final.get('foil')} "
                   f"(156 spent = minimum C2 path), nodes={state_final.get('nodes')}")
        derived = _derived(page)
        rate_after_c2, source_after_c2 = _inspection_rate(derived, tuning)
        report.add("economy.inspection_6",
                   "pass" if (rate_after_c2 is not None
                              and abs(rate_after_c2 - CHECK_PIECES_PER_SEC) < 0.01) else "fail",
                   f"inspection rate after C2={rate_after_c2} pieces/s (source {source_after_c2}) "
                   f"(expected {CHECK_PIECES_PER_SEC}); derived={_truncate(derived, 500)}")
        hud = _hud(page)
        report.environment["afterC2"] = {"state": _truncate(state_final, 400), "hud": hud}
        report.screenshots.append({**_save_shot(
            page, out_dir / f"v07-economy-c2-{browser.name}.png", report), "label": "v07-economy-c2"})

        # -- T3 magnet: inspection 10.5 pieces/s -----------------------------
        page.evaluate("__gwqa.patchData({foil: 60})")
        page.wait_frames(0.2)
        magnet = _buy_node_v07(page, "t3-magnet", board_map)
        derived = _derived(page)
        rate_magnet, source_magnet = _inspection_rate(derived, tuning)
        magnet_ok = (bool(magnet.get("ok")) and rate_magnet is not None
                     and abs(rate_magnet - MAGNET_CHECK_PIECES_PER_SEC) < 0.01)
        report.add("economy.magnet_10_5", "pass" if magnet_ok else "fail",
                   f"T3 magnet bought={bool(magnet.get('ok'))}, inspection rate with magnet="
                   f"{rate_magnet} pieces/s (source {source_magnet}) (expected "
                   f"{MAGNET_CHECK_PIECES_PER_SEC})")

        # -- automation retained but does not consume pile stock -------------
        pile_before = _balance(page)
        recycled_before = float(_data(page).get("chocolatesRecycled") or 0.0)
        page.wait_frames(3.0)
        pile_after = _balance(page)
        state_now = _data(page)
        recycled_after = float(state_now.get("chocolatesRecycled") or 0.0)
        automation_info = page.evaluate("__gwqa.automation()") or {}
        auto_rate = float(_derived(page).get("autoRate") or 0.0)
        automation_ok = (auto_rate > 0 and automation_info.get("available"))
        report.add("economy.automation_retained", "pass" if automation_ok else "fail",
                   f"derived.autoRate={auto_rate}, automation API={automation_info.get('api')}, "
                   f"recycled {recycled_before} -> {recycled_after} over 3s, "
                   f"state={_truncate({k: state_now.get(k) for k in ('nodes', 'challenge', 'chocolatesRecycled')}, 400)}")
        stock_unchanged = (pile_before.get("remainingChocolates") == pile_after.get("remainingChocolates")
                           and pile_before.get("pileSum") == pile_after.get("pileSum"))
        report.add("economy.automation_no_stock_deduction",
                   "pass" if stock_unchanged else "fail",
                   f"pileRemainingChocolates {pile_before.get('remainingChocolates')} -> "
                   f"{pile_after.get('remainingChocolates')}, pileSum "
                   f"{pile_before.get('pileSum')} -> {pile_after.get('pileSum')} "
                   f"(automation must not deduct pile stock this round)")
        report.screenshots.append({**_save_shot(
            page, out_dir / f"v07-economy-inspection-{browser.name}.png", report),
            "label": "v07-economy-inspection"})

        # -- golden wrapper: guard spawn, pause, no auto claim, claim once ---
        page.evaluate("__gwqa.instrumentGolden()")
        golden_guard = (tuning.get("golden") or {}).get("guard") or GOLDEN_GUARD
        golden_guard = int(golden_guard)
        page.evaluate(f"__gwqa.patchData({{challenge: 3, huntGolden: 0,"
                      f" huntPieces: {golden_guard - 1}}})")
        spawned = page.wait_until(
            "(() => { const d = __gwqa.stateData(); const g = __gwqa.golden();"
            " return d && d.huntGolden === 1 && g.visible ? {state: d, golden: g} : null; })()",
            15, drive_frames=True)
        page.wait_frames(0.8)
        golden_info = page.evaluate("__gwqa.golden()") or {}
        inspection = page.evaluate("__gwqa.inspection()") or {}
        stats = page.evaluate("__gwqa.goldenStats()") or {}
        spawn_events = stats.get("spawnEvents") or []
        report.add("economy.golden_spawn",
                   "pass" if (spawned and golden_info.get("visible")
                              and golden_info.get("pos")) else "fail",
                   f"guard={golden_guard}, huntPieces={(spawned or {}).get('state', {}).get('huntPieces')}, "
                   f"goldenVisible={golden_info.get('visible')}, pos={golden_info.get('pos')}, "
                   f"spawnEvents={spawn_events}, coreSpawns={stats.get('coreSpawns')}")
        inspection_objects = inspection.get("objects") or {}
        inspection_visual = inspection.get("visual") or {}
        line_scale = inspection_objects.get("lineScale")
        dim = inspection_visual.get("dim")
        pause_signal = (
            (inspection_objects.get("goldenActive") is True
             or (isinstance(line_scale, (int, float)) and abs(float(line_scale) - 0.12) <= 0.01))
            or (inspection_visual.get("goldenActive") is True
                or (isinstance(dim, (int, float)) and float(dim) < 0.9)))
        if inspection.get("objectApi") or inspection.get("visualApi"):
            report.add("economy.golden_inspection_pause",
                       "pass" if pause_signal else "fail",
                       f"inspection state={_truncate(inspection.get('objects'), 400)}, "
                       f"inspection visual={_truncate(inspection.get('visual'), 400)} "
                       f"(goldenActive / lineScale 0.12 / dim<1)")
        else:
            report.skip("economy.golden_inspection_pause",
                        "world inspection state API absent (getInspectionState/getInspectionVisual)")
        page.wait_frames(1.5)
        idle_state = _data(page)
        idle_golden = page.evaluate("__gwqa.golden()") or {}
        report.add("economy.golden_no_auto_claim",
                   "pass" if (not idle_golden.get("ended")
                              and int(idle_state.get("huntGolden") or 0) == 1
                              and not page.evaluate("__gwqa.stateEnded()")) else "fail",
                   f"after 1.5s idle: ended={page.evaluate('__gwqa.stateEnded()')}, "
                   f"huntGolden={idle_state.get('huntGolden')} (claiming must be manual)")
        report.screenshots.append({**_save_shot(
            page, out_dir / f"v07-economy-golden-{browser.name}.png", report),
            "label": "v07-economy-golden"})

        claims_before = int(stats.get("claims") or 0)
        _walk_to(page, 3.2, -0.95, stop_distance=0.85)  # the golden wrapper sits in the tray
        golden_info = page.evaluate("__gwqa.golden()") or {}
        golden_pos = golden_info.get("pos")
        claim_prompt = prompts.get("claim") or "CLAIM"
        claimed = False
        if golden_pos:
            _aim_hit(page, golden_pos, "golden", tolerance=0.02, attempts=8)
            page.wait_frames(0.2)
            prompt = page.evaluate("__gwqa.prompt()")
            _click(page, "left")
            ended = page.wait_until(
                "(() => { const e = __gwqa.endInfo(); return e && e.visible ? e : null; })()",
                8, drive_frames=True)
            stats_after = page.evaluate("__gwqa.goldenStats()") or {}
            state_after = _data(page)
            claims_after = int(stats_after.get("claims") or 0)
            claimed = bool(ended) and claims_after == claims_before + 1
            report.add("economy.golden_claim_once", "pass" if claimed else "fail",
                       f"claim prompt={prompt!r} (expected {claim_prompt!r}), "
                       f"core.claimGolden calls {claims_before} -> {claims_after}, ended={bool(ended)}")
            if ended:
                end_info = page.evaluate("__gwqa.endInfo()") or {}
                expected_stats = {
                    "time": base._format_game_time(state_after.get("elapsedMs")),
                    "chocolates": str(int(float(state_after.get("chocolatesRecycled") or 0))),
                    "crates": str(int(float(state_after.get("cratesOpened") or 0))),
                } if hasattr(base, "_format_game_time") else {}
                stats_ok = (not expected_stats
                            or (end_info.get("time") == expected_stats["time"]
                                and end_info.get("chocolates") == expected_stats["chocolates"]
                                and end_info.get("crates") == expected_stats["crates"]))
                report.add("economy.ending_stats", "pass" if stats_ok else "fail",
                           f"ending time/chocolates/crates={end_info.get('time')!r}/"
                           f"{end_info.get('chocolates')!r}/{end_info.get('crates')!r}, "
                           f"state={_truncate(expected_stats or {k: state_after.get(k) for k in ('elapsedMs', 'chocolatesRecycled', 'cratesOpened')}, 300)}")
                end_facts = end_info.get("facts") or {}
                facts_expected = {key: value for _fid, key, value in EXPECTED_FACTS}
                report.add("economy.ending_facts",
                           "pass" if all(end_facts.get(key) == value
                                         for key, value in facts_expected.items()) else "fail",
                           f"F1-F5={end_facts}")
                credits = end_info.get("credits") or {}
                credits_blob = " ".join(str(value or "") for value in credits.values())
                credits_ok = ("three.js r158" in credits_blob and "MIT" in credits_blob
                              and "primitives" in (credits.get("art") or "")
                              and "No characters" in (credits.get("noCopyright") or "")
                              and "system fonts" in (credits.get("fonts") or "")
                              and "AI tools" in (credits.get("aiTools") or "")
                              and bool(credits.get("design")))
                report.add("economy.ending_credits", "pass" if credits_ok else "fail",
                           f"credits={_truncate(credits, 500)}")
                fit = page.evaluate("__gwqa.endFit()") or {}
                fit_problems = []
                if (fit.get("deScroll") or [0, 0]) != (fit.get("deClient") or [0, 0]):
                    fit_problems.append(f"document scroll={fit.get('deScroll')} client={fit.get('deClient')}")
                scroll = fit.get("screenScroll") or [0, 0]
                client = fit.get("screenClient") or [0, 0]
                if scroll[0] > client[0] + 1 or scroll[1] > client[1] + 1:
                    fit_problems.append(f"end-screen scroll={scroll} client={client}")
                for key in ("grid", "credits", "actions"):
                    rect = fit.get(key)
                    if rect and (rect[2] > VIEWPORT_WIDTH + 1 or rect[3] > VIEWPORT_HEIGHT + 1):
                        fit_problems.append(f"{key} clipped={rect}")
                report.add("economy.ending_no_scroll", "pass" if not fit_problems else "fail",
                           f"1280x720 ending fit problems={fit_problems}, fit={_truncate(fit, 500)}")
                report.add("economy.ending_save_cleared",
                           "pass" if not page.evaluate("__gwqa.saveRaw()") else "fail",
                           "save slot cleared after a finished real run")
                report.screenshots.append({**_save_shot(
                    page, out_dir / f"v07-economy-ending-{browser.name}.png", report),
                    "label": "v07-economy-ending"})
                # duplicate clicks are inert
                _click(page, "left")
                _click(page, "left")
                page.wait_frames(0.4)
                dup_stats = page.evaluate("__gwqa.goldenStats()") or {}
                dup_info = page.evaluate("__gwqa.endInfo()") or {}
                report.add("economy.golden_claim_once_dup",
                           "pass" if (int(dup_stats.get("claims") or 0) <= claims_after
                                      and dup_info.get("visible")) else "fail",
                           f"claims after 2 extra clicks={dup_stats.get('claims')}, "
                           f"endVisible={dup_info.get('visible')}")
                # PLAY AGAIN -> fresh game
                again_rect = _title(page).get("againRect")
                if again_rect:
                    _click_center(page, again_rect)
                    replaying = page.wait_until("!!(window.GW && GW.app && GW.app.playing)", 8,
                                                drive_frames=True)
                    page.wait_until(
                        "(() => { const l = __gwqa.lock();"
                        " return (l.isLocked || l.isFallback) ? true : null; })()",
                        8, drive_frames=True)
                    page.wait_frames(0.5)
                else:
                    replaying = False
                fresh = _data(page)
                ui_after = base.snapshot_ui(page) or {}
                input_after = _lock(page)
                fresh_pile = fresh.get("pile") or []
                fresh_ok = (bool(replaying) and fresh.get("foil") == 0
                            and fresh.get("challenge") == 1
                            and (fresh.get("nodes") or []) == []
                            and (fresh.get("hand") or []) == []
                            and len(fresh.get("table") or []) == 5
                            and all(slot is None for slot in (fresh.get("table") or []))
                            and len(fresh_pile) == 50
                            and all(value == 8 for value in fresh_pile)
                            and fresh.get("version") == EXPECTED_SAVE_VERSION
                            and _open_crates_of(fresh) == []
                            and _pad_of(fresh) == 0
                            and _tray_of(fresh) == 0)
                report.add("economy.playagain_fresh", "pass" if fresh_ok else "fail",
                           f"playing={bool(replaying)}, state={_truncate(fresh, 400)}")
                report.add("economy.playagain_ui",
                           "pass" if (ui_after.get("hudFoil") == "0"
                                      and (ui_after.get("end") or {}).get("hidden")
                                      and (ui_after.get("title") or {}).get("hidden")) else "fail",
                           f"HUD FOIL={ui_after.get('hudFoil')!r}, "
                           f"endHidden={(ui_after.get('end') or {}).get('hidden')}, "
                           f"titleHidden={(ui_after.get('title') or {}).get('hidden')}")
                report.add("economy.playagain_save_cleared",
                           "pass" if (not page.evaluate("__gwqa.saveRaw()")
                                      and page.evaluate("__gwqa.saveHas()") is False) else "fail",
                           "PLAY AGAIN starts a fresh game and must not resurrect the finished save")
                report.add("economy.playagain_control",
                           "pass" if (input_after.get("isLocked") or input_after.get("isFallback")) else "fail",
                           f"input after PLAY AGAIN={_truncate(input_after.get('state'), 300)}")
                report.screenshots.append({**_save_shot(
                    page, out_dir / f"v07-economy-playagain-{browser.name}.png", report),
                    "label": "v07-economy-playagain"})
            else:
                for check_id in ("economy.ending_stats", "economy.ending_facts",
                                 "economy.ending_credits", "economy.ending_no_scroll",
                                 "economy.ending_save_cleared", "economy.playagain_fresh",
                                 "economy.playagain_ui", "economy.playagain_save_cleared",
                                 "economy.playagain_control"):
                    report.skip(check_id, "golden claim did not reach the ending screen")
        else:
            report.add("economy.golden_claim_once", "fail", "golden position unavailable")
            for check_id in ("economy.ending_stats", "economy.ending_facts",
                             "economy.ending_credits", "economy.ending_no_scroll",
                             "economy.ending_save_cleared", "economy.playagain_fresh",
                             "economy.playagain_ui", "economy.playagain_save_cleared",
                             "economy.playagain_control"):
                report.skip(check_id, "golden position unavailable")
    except Exception:
        report.add("economy.harness_error", "fail", traceback.format_exc(limit=6))
    finally:
        _console_finish(report, "economy", page, event_start)
        page.close()
    return report


# ---------------------------------------------------------------------------
# Scenario: save v2 round-trip, v1 -> v2 migration, CONTINUE restore, DEMO
# ---------------------------------------------------------------------------
SAVE_CHECK_IDS = (
    "save.start", "save.write_v3", "save.continue_visible", "save.restore_state",
    "save.restore_open_state", "save.pending_golden_restored",
    "save.v1_v3_migration", "save.v1_rewritten_as_v3", "save.v2_v3_migration",
    "save.v1_golden_migration", "save.demo_readonly_fixture",
    "save.demo_readonly_continue", "save.demo_readonly_restore",
    "save.corrupt_graceful",
)
SAVE_KEY = "golden-wrapper-save"
PILE_LENGTH_V071 = 50


def _save_json_v07(page: PageSession) -> dict | None:
    raw = page.evaluate("__gwqa.saveRaw()")
    if not raw:
        return None
    try:
        value = json.loads(raw)
    except (TypeError, ValueError):
        return None
    return value if isinstance(value, dict) else None


def _continue_or_play(page: PageSession) -> bool:
    """Click CONTINUE when the title offers it, otherwise PLAY; wait for control."""
    title = _title(page)
    rect = None
    if not title.get("continueHidden") and title.get("continueRect"):
        rect = title.get("continueRect")
    if rect:
        _click_center(page, rect)
    elif title.get("playRect"):
        _click_center(page, title.get("playRect"))
    if not rect and not title.get("playRect"):
        return False
    entered = page.wait_until("!!(window.GW && GW.app && GW.app.playing)", 8, drive_frames=True)
    page.wait_until(
        "(() => { const l = __gwqa.lock(); return (l.isLocked || l.isFallback) ? true : null; })()",
        8, drive_frames=True)
    page.wait_frames(0.4)
    return bool(entered)


def _open_crates_of(state: dict) -> list:
    """v0.7.1 openCrates array; tolerate legacy single openCrate."""
    value = (state or {}).get("openCrates")
    if isinstance(value, list):
        return [int(item) for item in value
                if isinstance(item, (int, float)) and not isinstance(item, bool)]
    legacy = (state or {}).get("openCrate")
    if isinstance(legacy, (int, float)) and not isinstance(legacy, bool) and legacy >= 0:
        return [int(legacy)]
    return []


def _pad_of(state: dict):
    pad = (state or {}).get("tearPad")
    if isinstance(pad, dict):
        value = pad.get("wrapped")
        return value if isinstance(value, (int, float)) and not isinstance(value, bool) else None
    return None


def _tray_of(state: dict):
    tray = (state or {}).get("tray")
    if isinstance(tray, dict):
        value = tray.get("chocolates")
        return value if isinstance(value, (int, float)) and not isinstance(value, bool) else None
    return None


def _v2_pile() -> list:
    pile = [8] * PILE_LENGTH_V071
    pile[0] = 7
    pile[1] = 0
    pile[2] = 3
    return pile


def run_save_scenario(browser: Browser, build_uri: str, out_dir: Path,
                      fps_seconds: float, transitional: bool) -> ScenarioReport:
    report = ScenarioReport("save")
    report.url = build_uri + "?qa=1"
    page = PageSession(browser, "save")
    event_start = len(page.cdp.events)
    try:
        loaded = _open_page(page, report.url)
        report.add("save.load", "pass" if loaded else "fail",
                   "build loaded with ?qa=1" if loaded else "load/helpers timeout")
        if not loaded:
            return report
        profile = _check_v07_api(report, page, {
            "GW.core.pile + save v3": lambda p: bool(p.get("hasPileApi"))
            and p.get("saveVersion") == EXPECTED_SAVE_VERSION,
            "GW.world.rig.getRigState()": lambda p: True if transitional else bool(p.get("hasRig")),
        }, transitional, "save")
        if profile is None:
            _skip_checks(report, SAVE_CHECK_IDS, "v0.7.1 save-v3 API unavailable in this build")
            return report
        has_rig = bool(profile.get("hasRig"))
        page.evaluate("__gwqa.saveClear()")
        if not _reload_helpers(page, report.url):
            report.add("save.start", "fail", "reload for a clean save slot failed")
            return report
        if not _title(page).get("continueHidden"):
            report.add("save.start", "fail", "CONTINUE visible on a cleared save slot")
            return report
        if not _continue_or_play(page):
            report.add("save.start", "fail", "could not start a fresh game")
            return report
        report.add("save.start", "pass", "cleared save slot -> PLAY -> playing")

        # -- canonical save v3 round trip -----------------------------------
        seeded = page.evaluate("""(() => {
          const state = GW.app.state;
          const data = state.data;
          const cells = GW.core.pile.cells();
          const pile = new Array(cells.length).fill(8);
          pile[0] = 7; pile[1] = 0; pile[2] = 3;
          Object.assign(data, {
            version: 3, started: true, foil: 42, chocolatesRecycled: 15,
            cratesOpened: 2, nodes: ['t1-crowbar'], challenge: 2,
            huntPieces: 12, huntGolden: 0, elapsedMs: 123456, sugarRushMsLeft: 0,
            pile, openCrates: [7], hand: [{ chocolates: 60 }],
            table: [{ chocolates: 60, open: false }, null, null, null, null],
            openTableBox: 0, tearPad: { wrapped: 5 }, tray: { chocolates: 9 },
          });
          if (GW.core.normalizeData) GW.core.normalizeData(data);
          if (GW.world.board && GW.world.board.update) GW.world.board.update(state);
          if (GW.world.rig && GW.world.rig.reset) GW.world.rig.reset(state);
          if (GW.world.rig && GW.world.rig.syncTable) GW.world.rig.syncTable(state);
          return data;
        })()""") or {}
        page.evaluate("__gwqa.forceSave()")
        page.wait_frames(0.2)
        save = _save_json_v07(page)
        if not isinstance(save, dict):
            report.add("save.write_v3", "fail", "save slot empty after forceSave()")
            return report
        expected_fields = {
            "version": 3, "foil": 42, "challenge": 2, "huntPieces": 12,
            "openTableBox": 0, "cratesOpened": 2,
        }
        bad_fields = []
        for key, value in expected_fields.items():
            if save.get(key) != value:
                bad_fields.append(f"{key}={save.get(key)!r} (expected {value!r})")
        saved_crates = _open_crates_of(save)
        saved_pad = _pad_of(save)
        pile = save.get("pile")
        hand = save.get("hand")
        table = save.get("table")
        shape_ok = (isinstance(pile, list) and len(pile) == PILE_LENGTH_V071
                    and saved_crates == [7]
                    and saved_pad == 5
                    and isinstance(hand, list) and len(hand) == 1
                    and isinstance(table, list) and len(table) == 5
                    and _tray_of(save) == 9)
        if saved_crates != [7]:
            bad_fields.append(f"openCrates={saved_crates!r} (expected [7])")
        if saved_pad != 5:
            bad_fields.append(f"tearPad.wrapped={saved_pad!r} (expected 5)")
        report.add("save.write_v3", "pass" if (not bad_fields and shape_ok) else "fail",
                   f"localStorage[{SAVE_KEY!r}] fields: {_truncate(save, 1000)}, "
                   f"bad={bad_fields}, shape_ok={shape_ok}")

        # -- reload -> CONTINUE restores the exact state --------------------
        if not _reload_helpers(page, report.url):
            report.add("save.continue_visible", "fail", "reload failed")
            return report
        title = _title(page)
        continue_visible = not bool(title.get("continueHidden"))
        report.add("save.continue_visible",
                   "pass" if continue_visible else "fail",
                   f"CONTINUE visible after reload={continue_visible}, saveHas="
                   f"{page.evaluate('__gwqa.saveHas()')}")
        if continue_visible:
            report.screenshots.append({**_save_shot(
                page, out_dir / f"v071-save-continue-{browser.name}.png", report),
                "label": "v071-save-continue"})
            if not _continue_or_play(page):
                report.add("save.restore_state", "fail", "CONTINUE click did not start the game")
            else:
                state = _data(page)
                mode = page.evaluate("__gwqa.stateMode()")
                restored = (mode == "continue" and state.get("version") == EXPECTED_SAVE_VERSION
                            and state.get("foil") == 42 and state.get("challenge") == 2
                            and (state.get("pile") or [None])[1] == 0
                            and _open_crates_of(state) == [7]
                            and _pad_of(state) == 5
                            and len(state.get("hand") or []) == 1
                            and len(state.get("table") or []) == 5
                            and _tray_of(state) == 9
                            and state.get("openTableBox") == 0
                            and state.get("huntPieces") == 12)
                report.add("save.restore_state", "pass" if restored else "fail",
                           f"mode={mode!r}, state={_truncate({key: state.get(key) for key in (
                               'version', 'foil', 'challenge', 'pile', 'openCrates', 'tearPad',
                               'tray', 'hand', 'table', 'openTableBox', 'huntPieces')}, 1000)}")
                visual = _rig(page).get("state") if has_rig else None
                manual = _manual(page)
                visual_crates = _open_crates_of(visual) if isinstance(visual, dict) else []
                shell_instances = None
                box_instances = None
                pad_visual = None
                if isinstance(visual, dict):
                    shell_instances = (visual.get("openShellInstances")
                                       if visual.get("openShellInstances") is not None
                                       else visual.get("openShells"))
                    box_instances = (visual.get("openBoxInstances")
                                     if visual.get("openBoxInstances") is not None
                                     else visual.get("openBoxes"))
                    pad_visual = _pad_of({"tearPad": {"wrapped": visual.get("padCount")
                                                      if visual.get("padCount") is not None
                                                      else visual.get("pad")}})
                open_restored = (
                    (not has_rig or (isinstance(visual, dict)
                                     and visual_crates == [7]
                                     and shell_instances in (1, None)
                                     and box_instances in (8, None)
                                     and pad_visual in (5, None)
                                     and _rig_tray_value(visual) == 9))
                    and (manual.get("openCrates") == [7]
                         if manual.get("openCrates") is not None else True)
                )
                table_boxes = [entry for entry in (_interactables(page).get("list") or [])
                               if entry.get("type") == "table-box"] if has_rig else []
                if has_rig:
                    report.add("save.restore_open_state",
                               "pass" if (open_restored and table_boxes) else "fail",
                               f"rig state={_truncate(visual, 800)}, table-box targets="
                               f"{len(table_boxes)}, manual.openCrates="
                               f"{manual.get('openCrates')}")
                else:
                    report.skip("save.restore_open_state",
                                "transitional build: GW.world.rig not integrated; open-state visuals "
                                "not asserted (state fields above are checked)")
                report.screenshots.append({**_save_shot(
                    page, out_dir / f"v071-save-restored-{browser.name}.png", report),
                    "label": "v071-save-restored"})

        # -- pending golden wrapper is restored on CONTINUE -----------------
        page.evaluate("__gwqa.patchData({challenge: 3, huntGolden: 1, huntPieces: 600})")
        page.wait_frames(0.2)
        page.evaluate("__gwqa.forceSave()")
        if not _reload_helpers(page, report.url):
            report.add("save.pending_golden_restored", "fail", "reload failed")
        else:
            page.evaluate("__gwqa.instrumentGolden()")
            if not _continue_or_play(page):
                report.add("save.pending_golden_restored", "fail",
                           "CONTINUE with a pending golden did not start the game")
            else:
                restored_golden = page.wait_until(
                    "(() => { const d = __gwqa.stateData(); const g = __gwqa.golden();"
                    " return d && d.huntGolden === 1 && g.visible ? {d: d, g: g} : null; })()",
                    10, drive_frames=True)
                stats = page.evaluate("__gwqa.goldenStats()") or {}
                spawn_events = stats.get("spawnEvents") or []
                event_ok = (len(spawn_events) == 1
                            and bool((spawn_events[0] or {}).get("restored")))
                restored_ok = event_ok and (bool(restored_golden) or not has_rig)
                report.add("save.pending_golden_restored",
                           "pass" if restored_ok else "fail",
                           f"save huntGolden=1 -> CONTINUE: golden visible="
                           f"{bool(restored_golden)}, spawnEvents={spawn_events} "
                           f"(expected exactly one restored event"
                           f"{'' if has_rig else '; rig absent so visibility not asserted'})")
                if restored_golden:
                    report.screenshots.append({**_save_shot(
                        page, out_dir / f"v071-save-golden-{browser.name}.png", report),
                        "label": "v071-save-golden"})

        # -- v1 -> v3 migration --------------------------------------------
        v1 = {
            "version": 1, "started": True, "foil": 77, "chocolatesRecycled": 30,
            "cratesOpened": 5, "nodes": ["t1-crowbar"], "challenge": 2,
            "huntCrates": 40, "huntGolden": 0, "elapsedMs": 50000,
            "sugarRushMsLeft": 0,
        }
        page.evaluate("__gwqa.saveClear()")
        page.evaluate(f"__gwqa.saveWriteRaw({json.dumps(json.dumps(v1))})")
        if not _reload_helpers(page, report.url):
            report.add("save.v1_v3_migration", "fail", "reload failed")
        else:
            title = _title(page)
            if title.get("continueHidden"):
                report.add("save.v1_v3_migration", "fail",
                           "CONTINUE hidden for a legacy v1 save (migration failed)")
            else:
                _continue_or_play(page)
                state = _data(page)
                migrated = (
                    state.get("version") == EXPECTED_SAVE_VERSION and state.get("foil") == 77
                    and state.get("challenge") == 2
                    and state.get("huntPieces") == 120  # clamp(40*3, 0, 660)
                    and isinstance(state.get("pile"), list) and len(state["pile"]) == PILE_LENGTH_V071
                    and all(value == 8 for value in state["pile"])
                    and state.get("hand") == []
                    and isinstance(state.get("table"), list) and len(state["table"]) == 5
                    and all(slot is None for slot in state["table"])
                    and _open_crates_of(state) == []
                    and _pad_of(state) == 0
                    and _tray_of(state) == 0
                    and state.get("openTableBox") == -1
                    and state.get("nodes") == ["t1-crowbar"])
                report.add("save.v1_v3_migration", "pass" if migrated else "fail",
                           f"v1 {(json.dumps(v1))[:200]} -> v3 state="
                           f"{_truncate({key: state.get(key) for key in (
                               'version', 'foil', 'challenge', 'huntPieces', 'pile', 'openCrates',
                               'tearPad', 'tray', 'hand', 'table', 'openTableBox', 'nodes')}, 1000)}")
                page.evaluate("__gwqa.forceSave()")
                page.wait_frames(0.25)
                save_after = _save_json_v07(page) or {}
                report.add("save.v1_rewritten_as_v3",
                           "pass" if save_after.get("version") == EXPECTED_SAVE_VERSION else "fail",
                           f"localStorage save version after migration={save_after.get('version')}, "
                           f"payload={_truncate(save_after, 400)}")

        # -- v2 -> v3 migration (openCrate -> openCrates[], tray stays bare) --
        v2 = {
            "version": 2, "started": True, "foil": 66, "chocolatesRecycled": 20,
            "cratesOpened": 3, "nodes": ["t1-crowbar"], "challenge": 2,
            "huntPieces": 30, "huntGolden": 0, "elapsedMs": 70000,
            "sugarRushMsLeft": 0, "pile": _v2_pile(),
            "openCrate": 7, "hand": [],
            "table": [{"chocolates": 60, "open": False}, None, None, None, None],
            "openTableBox": 0, "tray": {"chocolates": 9},
        }
        page.evaluate("__gwqa.saveClear()")
        page.evaluate(f"__gwqa.saveWriteRaw({json.dumps(json.dumps(v2))})")
        if not _reload_helpers(page, report.url):
            report.add("save.v2_v3_migration", "fail", "reload failed")
        else:
            if _title(page).get("continueHidden"):
                report.add("save.v2_v3_migration", "fail",
                           "CONTINUE hidden for a v2 save (migration failed)")
            else:
                _continue_or_play(page)
                state = _data(page)
                migrated = (
                    state.get("version") == EXPECTED_SAVE_VERSION
                    and state.get("foil") == 66
                    and state.get("challenge") == 2
                    and _open_crates_of(state) == [7]
                    and _pad_of(state) == 0
                    and _tray_of(state) == 9
                    and len(state.get("table") or []) == 5
                    and state.get("openTableBox") == 0)
                report.add("save.v2_v3_migration", "pass" if migrated else "fail",
                           f"v2 payload (openCrate 7, tray 9) -> v3 state="
                           f"{_truncate({key: state.get(key) for key in (
                               'version', 'foil', 'challenge', 'openCrates', 'tearPad', 'tray',
                               'table', 'openTableBox')}, 900)}")
                page.evaluate("__gwqa.forceSave()")
                page.wait_frames(0.2)
                save_after = _save_json_v07(page) or {}
                if save_after.get("version") != EXPECTED_SAVE_VERSION:
                    report.add("save.v2_rewritten_as_v3", "fail",
                               f"save version after v2 migration={save_after.get('version')}")

        # -- v1 pending golden -> CONTINUE re-emits one restored golden -----
        v1_golden = dict(v1)
        v1_golden.update({"version": 1, "challenge": 3, "huntCrates": 300,
                          "huntGolden": 1, "foil": 50})
        page.evaluate("__gwqa.saveClear()")
        page.evaluate(f"__gwqa.saveWriteRaw({json.dumps(json.dumps(v1_golden))})")
        if not _reload_helpers(page, report.url):
            report.add("save.v1_golden_migration", "fail", "reload failed")
        else:
            page.evaluate("__gwqa.instrumentGolden()")
            if not _continue_or_play(page):
                report.add("save.v1_golden_migration", "fail", "CONTINUE did not start the game")
            else:
                restored = page.wait_until(
                    "(() => { const d = __gwqa.stateData(); const g = __gwqa.golden();"
                    " return d && d.huntGolden === 1 && g.visible ? {d: d, g: g} : null; })()",
                    10, drive_frames=True)
                stats = page.evaluate("__gwqa.goldenStats()") or {}
                spawn_events = stats.get("spawnEvents") or []
                ok = (len(spawn_events) == 1
                      and bool((spawn_events[0] or {}).get("restored"))
                      and (_data(page).get("huntPieces") or 0) == GOLDEN_GUARD
                      and (bool(restored) or not has_rig))
                report.add("save.v1_golden_migration", "pass" if ok else "fail",
                           f"v1 pending golden -> CONTINUE: restored={bool(restored)}, "
                           f"huntPieces={_data(page).get('huntPieces')} (expected clamp(300*3)=660), "
                           f"spawnEvents={spawn_events}")

        # -- DEMO is read-only: it must not consume the CONTINUE slot -------
        page.evaluate("__gwqa.patchData({version: 3, foil: 77, challenge: 2,"
                      " huntGolden: 0, huntPieces: 600, started: true,"
                      " openCrates: [], tearPad: { wrapped: 0 }, tray: { chocolates: 0 }})")
        page.wait_frames(0.2)
        page.evaluate("__gwqa.forceSave()")
        page.wait_frames(0.25)
        active_before = _save_json_v07(page) or {}
        if (not isinstance(active_before, dict)
                or active_before.get("version") != EXPECTED_SAVE_VERSION
                or active_before.get("foil") != 77):
            report.add("save.demo_readonly_fixture", "fail",
                       f"could not seed a canonical v3 active save before DEMO: "
                       f"{_truncate(active_before, 500)}")
            report.skip("save.demo_readonly_continue",
                        "canonical v3 active save seed unavailable")
            report.skip("save.demo_readonly_restore",
                        "canonical v3 active save seed unavailable")
            return report
        if not _reload_helpers(page, report.url):
            report.add("save.demo_readonly_fixture", "fail", "reload failed")
        else:
            title = _title(page)
            demo_rect = title.get("demoRect")
            if demo_rect:
                _click_center(page, demo_rect)
                demo_playing = page.wait_until(
                    "!!(window.GW && GW.app && GW.app.playing)", 8, drive_frames=True)
                page.wait_until(
                    "(() => { const l = __gwqa.lock(); return (l.isLocked || l.isFallback) ? true : null; })()",
                    8, drive_frames=True)
                page.wait_frames(0.5)
                demo_state = _data(page)
                demo_crates = _open_crates_of(demo_state)
                demo_ok = (bool(demo_playing)
                           and page.evaluate("__gwqa.stateMode()") == "demo"
                           and demo_state.get("version") == EXPECTED_SAVE_VERSION
                           and demo_state.get("challenge") == 3
                           and demo_state.get("started") is True
                           and len(demo_crates) >= 2
                           and _pad_of(demo_state) == 5
                           and _tray_of(demo_state) == 18)
                report.add("save.demo_readonly_fixture", "pass" if demo_ok else "fail",
                           f"DEMO state: mode={page.evaluate('__gwqa.stateMode()')!r}, "
                           f"version={demo_state.get('version')}, challenge={demo_state.get('challenge')}, "
                           f"openCrates={demo_crates} (expected >=2 open), "
                           f"pad={_pad_of(demo_state)}, tray={_tray_of(demo_state)}, "
                           f"started={demo_state.get('started')}")
                # demo must never write the active (CONTINUE) slot
                page.evaluate("__gwqa.patchData({foil: 999})")
                page.wait_frames(0.3)
                page.evaluate("__gwqa.forceSave()")
                page.wait_frames(3.4)  # one autosave interval
                save_raw = page.evaluate("__gwqa.saveRaw()")
                active = None
                try:
                    active = json.loads(save_raw) if save_raw else None
                except (TypeError, ValueError):
                    active = None
                report.add("save.demo_readonly_continue",
                           "pass" if (isinstance(active, dict)
                                      and active.get("version") == EXPECTED_SAVE_VERSION
                                      and active.get("foil") == 77) else "fail",
                           f"active save while DEMO runs={_truncate(active, 400)} "
                           f"(expected v3 foil 77, demo must not overwrite it)")
                # reload -> CONTINUE still restores the active save (not the demo)
                if not _reload_helpers(page, report.url):
                    report.add("save.demo_readonly_restore", "fail", "reload failed")
                else:
                    if _continue_or_play(page):
                        state = _data(page)
                        report.add("save.demo_readonly_restore",
                                   "pass" if (state.get("foil") == 77
                                              and state.get("challenge") == 2) else "fail",
                                   f"CONTINUE after DEMO: foil={state.get('foil')}, "
                                   f"challenge={state.get('challenge')} (expected 77/2)")
                    else:
                        report.add("save.demo_readonly_restore", "fail",
                                   "CONTINUE after DEMO did not start")
            else:
                report.add("save.demo_readonly_fixture", "fail", "DEMO button rect unavailable")
                report.skip("save.demo_readonly_continue", "DEMO button unavailable")
                report.skip("save.demo_readonly_restore", "DEMO button unavailable")

        # -- corrupt save: graceful title, PLAY still works -----------------
        page.evaluate("__gwqa.saveWriteRaw('{\"version\":3,broken')")
        if not _reload_helpers(page, report.url):
            report.add("save.corrupt_graceful", "fail", "reload failed")
        else:
            title = _title(page)
            continue_hidden = bool(title.get("continueHidden"))
            save_has = page.evaluate("__gwqa.saveHas()")
            play_ok = _continue_or_play(page)
            report.add("save.corrupt_graceful",
                       "pass" if (continue_hidden and save_has is False and play_ok) else "fail",
                       f"corrupt save: CONTINUE hidden={continue_hidden}, saveHas={save_has}, "
                       f"PLAY works={play_ok}")
    except Exception:
        report.add("save.harness_error", "fail", traceback.format_exc(limit=6))
    finally:
        _console_finish(report, "save", page, event_start)
        page.close()
    return report


def _numeric_or_none(mapping: dict, keys: tuple[str, ...]):
    for key in keys:
        value = (mapping or {}).get(key)
        if isinstance(value, (int, float)) and not isinstance(value, bool):
            return value
    return None


def _rig_tray_value(rig_state: dict):
    """rig.getRigState().tray is {chocolates: n} in the frozen rig API."""
    tray = (rig_state or {}).get("tray")
    if isinstance(tray, dict):
        value = tray.get("chocolates")
        return value if isinstance(value, (int, float)) and not isinstance(value, bool) else None
    return _numeric_or_none(rig_state or {}, ("tray", "trayCount"))


def _crate_is_open(rig_state: dict, index: int) -> bool:
    """v0.7.1 multi-open: openCrates array first, legacy single openCrate fallback."""
    value = (rig_state or {}).get("openCrates")
    if isinstance(value, list):
        return int(index) in [int(item) for item in value
                              if isinstance(item, (int, float)) and not isinstance(item, bool)]
    legacy = (rig_state or {}).get("openCrate")
    return (isinstance(legacy, (int, float)) and not isinstance(legacy, bool)
            and int(legacy) == int(index))


def _rig_open_crates(rig_state: dict) -> list:
    value = (rig_state or {}).get("openCrates")
    if isinstance(value, list):
        return [int(item) for item in value
                if isinstance(item, (int, float)) and not isinstance(item, bool)]
    legacy = (rig_state or {}).get("openCrate")
    if isinstance(legacy, (int, float)) and not isinstance(legacy, bool) and legacy >= 0:
        return [int(legacy)]
    return []


def _crate_box_targets(page: PageSession) -> list:
    value = page.evaluate("__gwqa.openBoxTargets()")
    if isinstance(value, list) and value:
        return value
    value = page.evaluate("__gwqa.targetList('crate-box')")
    return value if isinstance(value, list) else []


# ---------------------------------------------------------------------------
# Scenario: long / repeated run (engine-time soak + reload cycles)
# ---------------------------------------------------------------------------
SOAK_CHECK_IDS = (
    "soak.load", "soak.start", "soak.seed_automation", "soak.elapsed_advances",
    "soak.auto_output", "soak.pile_stock_unchanged", "soak.fps", "soak.heap_growth",
    "soak.mesh_stable", "soak.no_auto_claim", "soak.repeat_reloads",
)
SOAK_HEAP_GROWTH_LIMIT_MB = 80.0
SOAK_NODES = (
    "t1-crowbar", "t1-tongs", "t1-peeler", "t1-gloves", "t1-stack",
    "t2-conveyor", "t2-winder", "t2-chute", "t2-pulley", "t2-secondline",
    "t3-magnet", "t3-ratchet", "t3-xray", "t3-goldentongs",
)


def _heap_used(page: PageSession) -> float:
    heap = page.heap() or {}
    value = heap.get("usedSize")
    return float(value) if isinstance(value, (int, float)) else 0.0


def run_soak_scenario(browser: Browser, build_uri: str, out_dir: Path,
                      fps_seconds: float, transitional: bool,
                      soak_seconds: float) -> ScenarioReport:
    report = ScenarioReport("soak")
    report.url = build_uri + "?qa=1"
    page = PageSession(browser, "soak")
    event_start = len(page.cdp.events)
    try:
        loaded = _open_page(page, report.url)
        report.add("soak.load", "pass" if loaded else "fail",
                   "build loaded with ?qa=1" if loaded else "load/helpers timeout")
        if not loaded:
            return report
        profile = _check_v07_api(report, page, {
            "GW.core.pile + derived": lambda p: bool(p.get("hasPileApi")) and bool(p.get("hasDerived")),
        }, transitional, "soak")
        if profile is None:
            _skip_checks(report, SOAK_CHECK_IDS, "v0.7 core API unavailable in this build")
            return report
        if not _continue_or_play(page):
            report.add("soak.start", "fail", "could not start the game")
            _skip_checks(report, SOAK_CHECK_IDS, "game did not start")
            return report
        report.add("soak.start", "pass", "game started (PLAY or CONTINUE)")
        seeds = page.evaluate(
            "__gwqa.patchData({nodes: " + json.dumps(list(SOAK_NODES)) + ","
            " challenge: 3, foil: 500, huntPieces: 0, huntGolden: 0,"
            " chocolatesRecycled: 0, cratesOpened: 0})")
        page.evaluate(
            "(() => { try { const st = GW.app.state;"
            " if (GW.world.objects && GW.world.objects.setAutomation) GW.world.objects.setAutomation(st);"
            " if (GW.world.board && GW.world.board.update) GW.world.board.update(st);"
            " } catch (e) {} return true; })()")
        page.wait_frames(0.6)
        derived0 = _derived(page)
        state0 = _data(page)
        balance0 = _balance(page)
        render0 = page.evaluate("__gwqa.renderStats()") or {}
        heap0 = _heap_used(page)
        seeded = (seeds
                  and float(derived0.get("autoRate") or 0.0) > 0
                  and int(state0.get("challenge") or 0) == 3)
        report.add("soak.seed_automation", "pass" if seeded else "fail",
                   f"autoRate={derived0.get('autoRate')}, autoRateEffective="
                   f"{derived0.get('autoRateEffective')}, challenge={state0.get('challenge')}, "
                   f"nodes={len(state0.get('nodes') or [])}, meshes={render0.get('meshes')}")
        duration = max(10.0, float(soak_seconds))
        chunk_seconds = 5.0
        total_frames = 0
        total_ms = 0.0
        remaining = duration
        while remaining > 0.05:
            window = min(chunk_seconds, remaining)
            result = page.wait_frames(window) or {}
            total_frames += int(result.get("frames") or 0)
            total_ms += float(result.get("elapsedMs") or window * 1000.0)
            remaining -= window
        fps_avg = total_frames * 1000.0 / max(1.0, total_ms)
        soak_fps = {
            "fps": round(fps_avg, 2),
            "frames": total_frames,
            "elapsedMs": round(total_ms, 1),
            "method": f"requestAnimationFrame count over {duration:.0f}s engine soak "
                      "(headless-new is not vsync-limited)",
            "renderer": (page.evaluate("__gwqa.renderer()") or {}).get("unmaskedRenderer"),
            "gpuMode": base.classify_gpu(page.evaluate("__gwqa.renderer()") or {}),
        }
        report.fps["soak"] = soak_fps
        _add_fps_check(report, "soak.fps", soak_fps, f"{duration:.0f}s engine-time soak")
        state1 = _data(page)
        balance1 = _balance(page)
        render1 = page.evaluate("__gwqa.renderStats()") or {}
        heap1 = _heap_used(page)
        elapsed0 = float(state0.get("elapsedMs") or 0.0)
        elapsed1 = float(state1.get("elapsedMs") or 0.0)
        elapsed_delta = elapsed1 - elapsed0
        elapsed_ok = elapsed_delta >= duration * 1000.0 * 0.7
        report.add("soak.elapsed_advances", "pass" if elapsed_ok else "fail",
                   f"state.elapsedMs {elapsed0:.0f} -> {elapsed1:.0f} (+{elapsed_delta:.0f}ms over "
                   f"{total_ms:.0f}ms wall) - game clock keeps running during the soak")
        recycled_delta = float(state1.get("chocolatesRecycled") or 0.0) - float(
            state0.get("chocolatesRecycled") or 0.0)
        foil_delta = float(state1.get("foil") or 0.0) - float(state0.get("foil") or 0.0)
        auto_ok = recycled_delta > 0 or foil_delta > 0
        report.add("soak.auto_output", "pass" if auto_ok else "fail",
                   f"automation output over {duration:.0f}s: chocolatesRecycled +{recycled_delta:.0f}, "
                   f"FOIL +{foil_delta:.0f}")
        stock_ok = (balance0.get("pileSum") == balance1.get("pileSum")
                    and balance0.get("remainingChocolates") == balance1.get("remainingChocolates"))
        report.add("soak.pile_stock_unchanged", "pass" if stock_ok else "fail",
                   f"pile stock {balance0.get('remainingChocolates')} -> "
                   f"{balance1.get('remainingChocolates')} (automation must not deduct pile stock)")
        heap_growth_mb = max(0.0, (heap1 - heap0) / (1024.0 * 1024.0))
        heap_ok = heap_growth_mb <= SOAK_HEAP_GROWTH_LIMIT_MB
        report.add("soak.heap_growth", "pass" if heap_ok else "fail",
                   f"JS heap {heap0 / (1024 * 1024):.1f}MB -> {heap1 / (1024 * 1024):.1f}MB "
                   f"(+{heap_growth_mb:.1f}MB over {duration:.0f}s, limit "
                   f"{SOAK_HEAP_GROWTH_LIMIT_MB:.0f}MB)")
        mesh_delta = abs(int(render1.get("meshes") or 0) - int(render0.get("meshes") or 0))
        mesh_stable = mesh_delta <= 12 and int(render1.get("meshes") or 0) <= 120
        report.add("soak.mesh_stable", "pass" if mesh_stable else "fail",
                   f"scene meshes {render0.get('meshes')} -> {render1.get('meshes')} "
                   f"(delta {mesh_delta}, budget 120)")
        ended = page.evaluate("__gwqa.stateEnded()")
        end_info = page.evaluate("__gwqa.endInfo()") or {}
        golden_state = _data(page)
        report.add("soak.no_auto_claim",
                   "pass" if (not ended and not end_info.get("visible")) else "fail",
                   f"ended={ended}, endVisible={end_info.get('visible')}, "
                   f"huntGolden={golden_state.get('huntGolden')} over the soak "
                   f"(a golden wrapper must never be auto-claimed)")
        report.screenshots.append({**_save_shot(
            page, out_dir / f"v07-soak-{browser.name}.png", report), "label": "v07-soak"})

        # -- repeated reload -> CONTINUE/PLAY cycles -------------------------
        cycle_results = []
        for cycle in range(3):
            page.cdp.phase = f"soak-cycle-{cycle}"
            if not _reload_helpers(page, report.url):
                cycle_results.append({"cycle": cycle, "ok": False, "error": "reload failed"})
                continue
            started = _continue_or_play(page)
            page.wait_frames(0.3)
            state = _data(page)
            title = _title(page)
            cycle_results.append({
                "cycle": cycle,
                "ok": bool(started),
                "mode": page.evaluate("__gwqa.stateMode()"),
                "foil": state.get("foil"),
                "challenge": state.get("challenge"),
                "titleHidden": title.get("titleHidden"),
            })
            page.evaluate("(() => { if (document.pointerLockElement) document.exitPointerLock(); return true; })()")
            page.wait_frames(0.2)
        reloads_ok = all(entry.get("ok") and entry.get("titleHidden") for entry in cycle_results)
        report.add("soak.repeat_reloads", "pass" if reloads_ok else "fail",
                   f"3 reload -> CONTINUE/PLAY cycles: {_truncate(cycle_results, 700)}")
        report.environment["soak"] = {
            "duration_s": duration,
            "elapsed_delta_ms": round(elapsed_delta, 1),
            "heap_growth_mb": round(heap_growth_mb, 2),
            "mesh_delta": mesh_delta,
            "cycles": cycle_results,
        }
    except Exception:
        report.add("soak.harness_error", "fail", traceback.format_exc(limit=6))
    finally:
        _console_finish(report, "soak", page, event_start)
        page.close()
    return report


# ---------------------------------------------------------------------------
# Per-browser runner, aggregate report and CLI
# ---------------------------------------------------------------------------
SCENARIO_ORDER = ("boot", "gating", "input", "fallback", "scene", "flow",
                  "economy", "save", "layout", "soak")


def _summarize_v07(scenarios: list[ScenarioReport]) -> dict:
    """Like base._summarize but keeps one scenario prefix in the printed label."""
    counts = {"pass": 0, "fail": 0, "skip": 0}
    failures: list[str] = []
    skips: list[str] = []
    for scenario in scenarios:
        for check in scenario.checks:
            counts[check["status"]] += 1
            label = str(check["id"])
            if not label.startswith(scenario.name + "."):
                label = f"{scenario.name}.{label}"
            if check["status"] == "fail":
                failures.append(f"{label}: {check['detail']}")
            elif check["status"] == "skip":
                skips.append(f"{label}: {check['detail']}")
    return {
        "counts": counts,
        "result": "PASS" if counts["fail"] == 0 else "FAIL",
        "failures": failures,
        "skips": skips,
    }


def _browser_report(name: str, executable: Path, browser: Browser, build_path: Path,
                    static_section: dict, scenarios: list[ScenarioReport],
                    started: float, args_summary: dict) -> dict:
    summary = _summarize_v07(scenarios)
    build_info = dict(static_section.get("info") or {})
    try:
        sha_after = hashlib.sha256(build_path.read_bytes()).hexdigest()
    except OSError:
        sha_after = None
    build_info["sha256_after_run"] = sha_after
    build_info["changed_during_run"] = bool(
        build_info.get("sha256") and sha_after and build_info["sha256"] != sha_after)
    report = {
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "harness": {
            "name": "tools/e2e_v07.py",
            "contract": "docs/09-v0.7-interface-contract.md",
            "python": sys.version.split()[0],
            "platform": platform.platform(),
            "args": args_summary,
            "duration_s": round(time.time() - started, 1),
        },
        "browser": {
            "name": name,
            "executable": str(executable),
            "version": browser.version,
            "user_agent": browser.user_agent,
            "headless": True,
            "flags": [flag for flag in browser.flags if not flag.startswith("--user-data-dir")],
        },
        "build": build_info,
        "static_checks": static_section.get("checks", []),
        "scenarios": [scenario.to_dict() for scenario in scenarios],
        "summary": summary,
    }
    return report


def run_browser_v07(name: str, executable: Path, build_path: Path, build_uri: str,
                    static_section: dict, fps_seconds: float, out_dir: Path,
                    verbose: bool, only: set[str] | None, transitional: bool,
                    soak_seconds: float) -> dict:
    started = time.time()
    browser = Browser(name, executable)
    scenarios: list[ScenarioReport] = []
    context: dict = {"fingerprint": None}
    only = only or set()
    args_summary = {
        "fps_seconds": fps_seconds,
        "viewport": [VIEWPORT_WIDTH, VIEWPORT_HEIGHT],
        "transitional": transitional,
        "only": sorted(only) if only else None,
        "soak_seconds": soak_seconds,
    }
    try:
        print(f"[qa-v07] {name}: {browser.version}")
        print(f"[qa-v07] {name}: headless=new, temp profile, file:// build, "
              f"{VIEWPORT_WIDTH}x{VIEWPORT_HEIGHT}")
        for scenario_name in SCENARIO_ORDER:
            if only and scenario_name not in only:
                continue
            print(f"[qa-v07] {name}: scenario {scenario_name}")
            scenarios.append(_run_one_scenario(scenario_name, browser, build_uri, out_dir,
                                               fps_seconds, transitional, soak_seconds, context))
    finally:
        browser.close()
    report = _browser_report(name, executable, browser, build_path, static_section,
                             scenarios, started, args_summary)
    report_path = out_dir / f"v07-report-{name}.json"
    report_path.parent.mkdir(parents=True, exist_ok=True)
    report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    report["_report_path"] = _relative(report_path)
    if verbose:
        for scenario in scenarios:
            print(f"[qa-v07]   scenario {scenario.name}: {len(scenario.checks)} checks")
    return report


def _run_one_scenario(scenario_name: str, browser: Browser, build_uri: str,
                      out_dir: Path, fps_seconds: float, transitional: bool,
                      soak_seconds: float, context: dict) -> ScenarioReport:
    if scenario_name == "boot":
        report = run_boot_scenario(browser, build_uri, out_dir, fps_seconds)
        context["fingerprint"] = (report.environment or {}).get("titleFingerprint")
        return report
    if scenario_name == "gating":
        return run_gating_scenario_v07(browser, build_uri, context.get("fingerprint"))
    if scenario_name == "input":
        return run_input_scenario(browser, build_uri, out_dir, fps_seconds, transitional)
    if scenario_name == "fallback":
        return run_fallback_scenario_v07(browser, build_uri, out_dir, transitional)
    if scenario_name == "scene":
        return run_scene_scenario(browser, build_uri, out_dir, fps_seconds, transitional)
    if scenario_name == "flow":
        return run_flow_scenario(browser, build_uri, out_dir, fps_seconds, transitional)
    if scenario_name == "economy":
        return run_economy_scenario(browser, build_uri, out_dir, fps_seconds, transitional)
    if scenario_name == "save":
        return run_save_scenario(browser, build_uri, out_dir, fps_seconds, transitional)
    if scenario_name == "layout":
        return run_layout_scenario(browser, build_uri, out_dir, fps_seconds, transitional)
    if scenario_name == "soak":
        return run_soak_scenario(browser, build_uri, out_dir, fps_seconds, transitional,
                                 soak_seconds)
    raise RuntimeError(f"unknown scenario {scenario_name!r}")


def _fps_for(report: dict, scenario_name: str, key: str):
    for scenario in report["scenarios"]:
        if scenario["name"] == scenario_name:
            return (scenario.get("fps") or {}).get(key)
    return None


def print_browser_report_v07(report: dict) -> None:
    summary = report["summary"]
    counts = summary["counts"]
    name = report["browser"]["name"]
    print(f"[qa-v07] === {name} ({report['browser']['version']}) ===")
    print(f"[qa-v07]   PASS {counts['pass']}  FAIL {counts['fail']}  SKIP {counts['skip']}")
    build = report.get("build") or {}
    if build.get("bytes"):
        print(f"[qa-v07]   build: {build['bytes']:,} bytes, sha256 {build.get('sha256')}")
    for fps_key in (("boot", "title"), ("scene", "play"), ("layout", "play")):
        fps = _fps_for(report, *fps_key)
        if fps:
            print(f"[qa-v07]   fps {fps_key[0]}.{fps_key[1]}: {fps['fps']:.1f} "
                  f"({fps.get('gpuMode')}, {fps.get('renderer')})")
    for failure in summary["failures"]:
        print(f"[qa-v07]   FAIL {failure}")
    for skip in summary["skips"]:
        print(f"[qa-v07]   SKIP {skip}")
    if build.get("changed_during_run"):
        print("[qa-v07]   WARNING build file changed while tests were running; results may be inconsistent")
    print(f"[qa-v07]   report: {report['_report_path']}")
    for scenario in report["scenarios"]:
        for shot in scenario.get("screenshots") or []:
            print(f"[qa-v07]   screenshot {shot['label']}: {shot['path']} ({shot['bytes']:,} bytes)")
    print(f"[qa-v07]   RESULT: {summary['result']}")


def main(argv: list[str] | None = None) -> int:
    sys.stdout.reconfigure(errors="replace")
    parser = argparse.ArgumentParser(
        description="The Golden Wrapper independent v0.7 browser acceptance harness.")
    parser.add_argument("--browsers", default="chrome,edge",
                        help="comma separated browser list: chrome,edge (default both)")
    parser.add_argument("--build", default=str(DEFAULT_BUILD),
                        help="single-file build to test (default game/the-golden-wrapper.html)")
    parser.add_argument("--out", default=str(DEFAULT_OUT),
                        help="output directory for reports/screenshots (default .tmp/qa)")
    parser.add_argument("--fps-seconds", type=float, default=3.0,
                        help="FPS measurement window in seconds (2-5)")
    parser.add_argument("--soak-seconds", type=float, default=120.0,
                        help="engine-time long-run soak duration for the soak suite (default 120)")
    parser.add_argument("--only", default=None,
                        help="debug: comma list of scenarios "
                             "(boot,gating,input,fallback,scene,flow,economy,save,layout,soak)")
    parser.add_argument("--transitional", action="store_true",
                        help="pre-integration build: suites whose v0.7 API is missing are SKIP, not FAIL")
    parser.add_argument("--static-only", action="store_true",
                        help="run only the browser-free static build gate; never launches a browser")
    parser.add_argument("--chrome-path", default=None, help="override chrome.exe path")
    parser.add_argument("--edge-path", default=None, help="override msedge.exe path")
    parser.add_argument("--verbose", action="store_true", help="print extra harness progress")
    args = parser.parse_args(argv)

    build_path = Path(args.build)
    if not build_path.is_absolute():
        build_path = (ROOT / build_path).resolve()
    out_dir = Path(args.out)
    if not out_dir.is_absolute():
        out_dir = (ROOT / out_dir).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    fps_seconds = max(2.0, min(5.0, args.fps_seconds))
    soak_seconds = max(10.0, min(900.0, args.soak_seconds))

    global _TRANSITIONAL_RUN
    _TRANSITIONAL_RUN = bool(args.transitional)
    static_section = run_static_checks_v07(build_path, transitional=args.transitional)
    static_failures = [check for check in static_section["checks"] if check["status"] == "fail"]
    print(f"[qa-v07] build: {_relative(build_path)}")
    info = static_section.get("info") or {}
    if info.get("sha256"):
        print(f"[qa-v07] build: {info['bytes']:,} bytes, sha256 {info['sha256']}")
    for check in static_section["checks"]:
        if check["status"] == "fail":
            print(f"[qa-v07] STATIC FAIL {check['id']}: {check['detail']}")
        elif check["status"] == "skip" and args.verbose:
            print(f"[qa-v07] STATIC SKIP {check['id']}: {check['detail']}")
    if not build_path.exists():
        print("[qa-v07] RESULT: FAIL (missing build)")
        return 1
    static_ok = not static_failures

    if args.static_only:
        counts = {"pass": 0, "fail": 0, "skip": 0}
        for check in static_section["checks"]:
            counts[check["status"]] = counts.get(check["status"], 0) + 1
            print(f"[qa-v07] STATIC {check['status'].upper():4s} {check['id']}: {check['detail']}")
        static_report = {
            "generated_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
            "harness": "tools/e2e_v07.py",
            "mode": "static-only (no browser launched)",
            "build": info,
            "checks": static_section["checks"],
            "counts": counts,
            "result": "PASS" if not static_failures else "FAIL",
        }
        static_path = out_dir / "v07-static.json"
        static_path.write_text(json.dumps(static_report, ensure_ascii=False, indent=2) + "\n",
                               encoding="utf-8")
        print(f"[qa-v07] static report: {_relative(static_path)}")
        print(f"[qa-v07] RESULT: {'PASS' if not static_failures else 'FAIL'} (static only, "
              f"{counts['pass']} pass / {counts['fail']} fail / {counts['skip']} skip)")
        return 0 if not static_failures else 1

    build_uri = build_path.as_uri()
    names = [part.strip().lower() for part in args.browsers.split(",") if part.strip()]
    if not names:
        parser.error("--browsers is empty")
    only = {part.strip() for part in (args.only or "").split(",") if part.strip()} or None
    if only:
        unknown = sorted(name for name in only if name not in SCENARIO_ORDER)
        if unknown:
            print(f"[qa-v07] unknown scenario(s) in --only: {', '.join(unknown)}")
            return 1
    reports: list[dict] = []
    exit_code = 0 if static_ok else 1
    for name in names:
        if name not in BROWSER_CANDIDATES:
            print(f"[qa-v07] unknown browser {name!r}; expected chrome or edge")
            exit_code = 1
            continue
        override = args.chrome_path if name == "chrome" else args.edge_path
        try:
            executable = find_browser(name, override)
        except SystemExit as exc:
            print(str(exc))
            exit_code = 1
            continue
        try:
            report = run_browser_v07(name, executable, build_path, build_uri, static_section,
                                     fps_seconds, out_dir, args.verbose, only,
                                     args.transitional, soak_seconds)
        except Exception:
            print(f"[qa-v07] {name}: harness crashed")
            traceback.print_exc()
            exit_code = 1
            continue
        reports.append(report)
        print_browser_report_v07(report)
        if report["summary"]["counts"]["fail"]:
            exit_code = 1

    if reports:
        combined = {
            "generated_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
            "harness": "tools/e2e_v07.py",
            "contract": "docs/09-v0.7-interface-contract.md",
            "build": static_section.get("info"),
            "static_checks": static_section.get("checks", []),
            "browsers": {
                report["browser"]["name"]: {
                    "version": report["browser"]["version"],
                    "summary": report["summary"],
                    "fps": {
                        scenario["name"]: scenario.get("fps")
                        for scenario in report["scenarios"] if scenario.get("fps")
                    },
                    "screenshots": [
                        shot["path"] for scenario in report["scenarios"]
                        for shot in scenario.get("screenshots") or []
                    ],
                    "report": report["_report_path"],
                }
                for report in reports
            },
        }
        summary_path = out_dir / "v07-summary.json"
        summary_path.write_text(json.dumps(combined, ensure_ascii=False, indent=2) + "\n",
                                encoding="utf-8")
        print(f"[qa-v07] combined summary: {_relative(summary_path)}")
    if not static_ok:
        print("[qa-v07] RESULT: FAIL (static build checks)")
        return 1
    print(f"[qa-v07] RESULT: {'PASS' if exit_code == 0 else 'FAIL'}")
    return exit_code


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        print("[qa-v07] interrupted")
        sys.exit(130)

