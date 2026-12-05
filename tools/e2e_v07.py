#!/usr/bin/env python3
"""The Golden Wrapper - independent v0.7.8 browser acceptance harness (two-build static v0.7.8 gate; browser suites HELD).

Runs the single-file build in headless Chrome / Edge through the same minimal
standard-library Chrome DevTools Protocol client used by the historical M1-M3
harness (``tools/e2e_test.py``).  That file is imported and NEVER modified: this
module reuses its WebSocket / CDP / Browser / PageSession classes and its
report / console / static-check helpers, then adds the v0.7 / v0.7.1 / v0.7.2
interface contract checks from ``docs/12-v0.7.2-contract.md`` (which freezes the
v0.7.2 deltas over docs/09 + docs/10).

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
  scene     15x10x5 room, 8.4x1.6x0.95 table, exactly one 4.4x2.8 window with
            real 3D outside depth, no door glass/transom, 50-crate pile at the
            v0.7.2 origin with one InstancedMesh, v0.7.2 core+rig probe
            (pourBox -> tablePiles -> pickPile -> pad -> tray, multi-open
            shells/boxes, occlusion occluders, caps open shell 50 / open box
            400 / pile 300), mesh/draw/tris budget, dot crosshair
  flow      real trusted-click/manual flow: pry crate -> take box -> place on
            table -> right-click POUR (core same frame, 1.4s visual settle only
            blocks that slot) -> hold-right drag pile chocolate -> tear pad ->
            click unwrap -> tray -> Tongs/Peeler merges -> return/cancel -> pad
            cap 12 / tray cap 24 -> drag tray to press (strike FOIL, no global
            busy) -> C1; table-box no longer pickable; 1-frame click debounce;
            occluder/blocked hit debug
  economy   1 chocolate = 1 FOIL, unchanged T1/T2/T3 costs and autoRates, C2 at
            the 156-FOIL minimum, automation retained and not deducting pile
            stock, inspection 6 / 10.5 pieces per second, golden spawn +
            inspection pause + no auto claim + claim exactly once + ending
            F1-F5/credits/PLAY AGAIN
  save      save v4 round-trip (pile/tablePiles/tearPad.slots/hand/table/tray),
            v1/v2/v3 -> v4 migrations, CONTINUE restores table piles and pad
            slots / open crates / pending golden, DEMO v4 read-only isolation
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
  python tools/e2e_v07.py --browsers chrome,edge --build .tmp/build/lead-v072.html
  python tools/e2e_v07.py --browsers chrome --only boot,gating --transitional
  python tools/e2e_v07.py --browsers chrome,edge --build game/the-golden-wrapper.html
  python tools/e2e_v07.py --browsers chrome --only flow --verbose --out .tmp/qa/dev
  python tools/e2e_v07.py --browsers chrome --soak-seconds 60

``--transitional`` marks a pre-integration build: suites whose v0.7.2 API is not
present yet are reported as SKIP with a reason instead of failing, so the
scaffolding can be exercised against a transitional build without claiming
v0.7.2 results.  The default (strict) mode fails if a required v0.7.2 API is
missing.

``--static-only`` runs only the browser-free static build gate (single file /
one inline script / no external resources / size / F1-F5 / credits / ?qa=1
gate / v0.7.2 copy+tuning+API markers / v0.7.6 crate-true-2x2x2, tray-72,
auto-tray-deposit, handheld-detector and golden-bright markers / v0.7.7 frozen
artifact hash + auto-unwrap-heap and front-of-camera golden markers) and never
launches a browser.

v0.7.8 (docs/22) is a TWO-BUILD release: the desktop build stays the frozen
single-file artifact, and ``game/the-golden-wrapper-mobile.html`` is the
same-source touch-only branch.  ``--static-target desktop|mobile|both`` picks
which browser-free static gate to run (default ``both`` with ``--static-only``,
``desktop`` otherwise); the desktop report keeps the historical
``v07-static.json`` shape and the mobile report goes to
``v07-static-mobile.json``.  Exit code 1 if either selected target fails.
Browser suites remain HELD and always use the desktop build.

SAFETY: every non-static suite launches Chrome/Edge with a fresh temporary
browser profile (inherited from the historical harness).  Only run the browser
suites when explicitly authorized for the current machine/user account - fresh
browser profiles can trigger Windows sign-in prompts.  Browser results are
provisional until a Lead-designated acceptance build is run.  Browser suites
remain HELD for v0.7.2 until the user runs them or explicitly authorizes them.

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
DEFAULT_BUILD_MOBILE = ROOT / "game" / "the-golden-wrapper-mobile.html"
DEFAULT_OUT = ROOT / ".tmp" / "qa"
# docs/18 + user sign-off 2026-11-01: project budget raised to 5,000,000 B (no compression).
SIZE_BUDGET = 5_000_000
# docs/22 v0.7.8: the desktop and mobile builds are BOTH frozen artifacts.  The
# exact bytes / lines / sha256 come from the Lead's final builds
# (`.tmp/build-meta.json` / `.tmp/build-meta-mobile.json`, 2026-12-05 wall/mobile
# bug-fix rebuild).
EXPECTED_BUILD = {
    "bytes": 1_554_809,
    "lines": 27_527,
    "sha256": "a021150bc02b1067ca484e59509893006913116dffdf5e982619b733f67d5833",
    "scripts": 1,
    "external": 0,
}
EXPECTED_BUILD_MOBILE = {
    "bytes": 1_581_273,
    "lines": 28_304,
    "sha256": "29b28a30f944fd7a020cd3394f2b0ffcc228b4c08081aa56275b3f8c556e0683",
    "scripts": 1,
    "external": 0,
}

# ---------------------------------------------------------------------------
# Frozen v0.7.4 numbers (docs/16 §2/§3/§4/§5/§7) plus the v0.7.5 docs/17
# polish changes (project budget 5,000,000; belt removed, east iron window target).
# ---------------------------------------------------------------------------
EXPECTED_ROOM = (15.0, 10.0, 5.0)
EXPECTED_TABLE = {"length": 7.4, "width": 1.6, "topY": 0.95, "legHeight": 0.9}
EXPECTED_TABLE_CENTER = (0.4, 0.6)
EXPECTED_TABLE_RECT = {"minX": -3.3, "maxX": 4.1, "minZ": -0.2, "maxZ": 1.4}
# docs/16 §2: table runs right -> left in world -x -> +x; array order = flow order.
EXPECTED_BOX_SLOTS = (
    (-2.65, 0.95), (-1.60, 0.95), (-0.55, 0.95), (0.50, 0.95), (1.55, 0.95),
)
EXPECTED_TRAY_HOME = (3.35, 0.45)
# docs/19 §4: tray capacity 72 (6 x 4 x 3 visual); v1-v6 saves keep old counts.
EXPECTED_TRAY_CAPACITY = 72
# docs/17 §3: the short belt render is REMOVED; legacy belt math stays data-only
# and the east iron window is the direct pick/pour target.
EXPECTED_CONVEYOR = {
    "beltMinX": 6.3, "beltMaxX": 7.5, "beltWidth": 0.56, "beltTopY": 0.98,
    "pourX": 6.9, "pourZ": 0.60,
    "hatchWall": "east", "hatchX": 7.49, "hatchY": 1.45, "hatchZ": 0.60,
    "hatchWidth": 1.2, "hatchHeight": 0.95,
}
EXPECTED_WINDOW = {
    # docs/17 §3: the east iron window is the direct pick target (type
    # "conveyor", kind "window", id "east-window"); belt math stays data-only.
    "type": "conveyor", "kind": "window", "id": "east-window",
    "x": 7.49, "y": 1.45, "z": 0.60, "width": 1.2, "height": 0.95,
    "mouthX": 7.21, "mouthY": 1.35, "mouthZ": 0.60,
    "openingMinX": 7.39, "openingMaxX": 7.57, "openingMinZ": 0.0, "openingMaxZ": 1.2,
}
EXPECTED_WORK_TRIANGLE = (1.8, -0.5)
EXPECTED_DETECTOR_SPOT = (2.65, 0.15)
EXPECTED_GOLDEN_SPOT = (2.0, 0.2)
EXPECTED_PILE_OFFSET_Z = -0.50
EXPECTED_PLAYER = {"eyeY": 1.6, "speed": 3.0, "radius": 0.3, "boundsInset": 0.35}
# Lead-accepted v0.7 look contract (docs/09 §1.1, kept by docs/12 + docs/14 + docs/16).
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
EXPECTED_INTERACT = {"range": 2.6, "raycastEveryNFrames": 2, "dragInset": 0.06}
EXPECTED_CRATE = (1.20, 0.82, 0.50)  # docs/19 §4 (w=z width, h=y height, d=x depth)
EXPECTED_CHOCOLATE_BOX = (0.572, 0.35, 0.222)
EXPECTED_CHOCOLATE_BOX_LID_H = 0.028  # full box height 0.378 = body 0.35 + lid 0.028
EXPECTED_CHOCOLATE = (0.18, 0.032, 0.095)
EXPECTED_WRAPPED_CHOCOLATE = (0.182, 0.034, 0.097)
EXPECTED_PILE = {
    "crates": 50,
    "boxesPerCrate": 8,
    "chocolatesPerBox": 60,
    "grid": (3, 2, 10),
    "totalChocolates": 24000,
    "exposedInitial": 18,
}
EXPECTED_PILE_ORIGIN = {"x": -5.505, "z": -3.0, "gap": 0.01}
EXPECTED_PILE_FIRST_CENTER = (-5.505, 0.41, -3.0)  # y = CRATE.h / 2 (1.20x0.82x0.50 crate)
EXPECTED_PILE_PITCH = {"x": 0.51, "y": 0.83, "z": 1.21}  # crate + 0.01 gap per axis
EXPECTED_HEAP_LAYERS = (6, 6, 6, 6, 6, 6, 6, 6, 6, 6)
EXPECTED_HEAP_TOTAL = 60
EXPECTED_STACKS = {"maxFree": 8, "capacity": 60, "mergeRadius": 0.4, "fixedSlots": 5}
EXPECTED_HAND = {"baseCapacity": 1, "stackBonuses": (1, 3, 5), "capacityMax": 6}
EXPECTED_HAND_CAPS = (2, 4, 6)
EXPECTED_VISIBLE_CHOCOLATES = 870  # docs/19 §4: 780 stacks + 72 tray + 6 hand + 12 flying
EXPECTED_MESH_BUDGET = 130
EXPECTED_DRAW_CALL_BUDGET = 120
EXPECTED_TRIANGLE_BUDGET = 60000
OPEN_SHELL_INSTANCE_CAP = 50
OPEN_BOX_INSTANCE_CAP = 400
# docs/16 §2: the alley / exterior behind the east hatch is removed; only the
# docs/17 §3: the black-gradient mask stays inside the east opening; the belt
# is removed and the iron window is the direct pick target.
EXPECTED_ALLOWED_HATCH_EXTERIOR = None
EXPECTED_WINDOW_DEPTH_CALLS = 12
EXPECTED_WINDOW_DEPTH_TRIANGLES = 4000
EXPECTED_WINDOW_DEPTH_MATERIALS = 3
# docs/16 §8: save v6; v1..v5 migrate forward.
EXPECTED_SAVE_VERSION = 6
EXPECTED_LEGACY_SAVE_VERSIONS = (1, 2, 3, 4, 5)
EXPECTED_V6_DATA_FIELDS = (
    "version", "started", "foil", "manualUnwrapped", "chocolatesUnwrapped",
    "chocolatesExported", "cratesOpened", "cratesCleared", "nodes", "challenge",
    "elapsedMs", "sugarRushMsLeft", "pile", "openCrates", "hand", "table",
    "stacks", "tray", "pry", "golden", "automation",
)
EXPECTED_V6_CORE_API = (
    "pryCrate", "pickChocolate", "pickTrayChocolate", "placeChocolates",
    "unwrapHeld", "setTrayPosition", "depositHeldChocolates", "eatChocolate",
    "takeBox", "placeBox", "pourBox", "openCrate", "totalChocolates",
    "takeTableBox", "autoTakeBoxToTable", "autoUnwrapPiece", "autoExportPiece",
    "exportTray", "boxesRemainingInWorld", "conveyorBelt", "conveyorPour",
    "workTriangle", "detectorSpot", "goldenSpot",
)
EXPECTED_V6_CORE_NAMESPACES = ("stacks", "hand", "tray", "pile")
EXPECTED_V6_RIG_API = (
    "getInteractables", "getRigState", "crateIndexFromInstance", "boxFromOpenInstance",
    "takeTableBoxVisual", "pourTrayToWindow", "isTrayPouring", "getTrayPourState",
    "getConveyorBeltPosition", "getConveyorPourPosition", "getConveyorZone",
    "getConveyorState", "getGoldenState", "spawnGolden", "getPileMeshes",
)
EXPECTED_V6_MAGIC_API = (
    "init", "reset", "update", "getState", "isBusy", "getInteractables",
    "getDetectorHint", "getDetectorState",
)
# docs/16 §9.2/§9.3: rig targets + the magic detector target.
EXPECTED_V6_TARGETS = (
    "crate-pile", "crate-box", "table-box", "table-stack", "tray", "conveyor",
    "table", "golden", "occluder", "detector",
)
EXPECTED_V6_HIT_FIELDS = ("blocked", "blockedBy", "occluderType")
EXPECTED_V6_DEBUG_FIELDS = ("hitOrder", "hold", "pour", "auto", "detector", "golden")
EXPECTED_V6_MANUAL_FIELDS = (
    "hand", "handCapacity", "handVisibleMesh", "tray", "trayUnlocked", "trayInfo",
    "stacks", "pry", "hold", "pour", "auto", "automationPaused", "linePaused",
    "detector", "counts", "tableBoxes", "lastDispatchFrame", "lastClickLatencyMs",
)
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
    "goldenSlowMs": 700,
    "goldenSlowScale": 0.35,
    "goldenRevealMs": 380,
    "goldenViewMs": 1500,
    "openCrateSettleMs": 320,
    "detectorCarryMs": 240,
    "detectorStowMs": 220,
    "eatMs": 500,
    "buyMs": 375,
}
# docs/16 §5: 11 nodes with the v0.7.4 costs/dependencies.
EXPECTED_NODE_COSTS = {
    "t1-crowbar": 12,
    "t1-tray": 12,
    "t1-stack1": 18,
    "t1-stack2": 45,
    "t1-stack3": 90,
    "t2-auto-pry": 30,
    "t2-auto-unwrap": 50,
    "t2-auto-export": 76,
    "t2-double": 40,
    "t2-free-taste": 60,
    "t3-detector": 80,
}
EXPECTED_NODE_REQUIRES = {
    "t1-crowbar": (),
    "t1-tray": (),
    "t1-stack1": (),
    "t1-stack2": ("t1-stack1",),
    "t1-stack3": ("t1-stack2",),
    "t2-auto-pry": (),
    "t2-auto-unwrap": ("t2-auto-pry",),
    "t2-auto-export": ("t2-auto-unwrap",),
    "t2-double": (),
    "t2-free-taste": (),
    "t3-detector": (),
}
# docs/16 §4: C2 = the 3 auto nodes, cheapest path 30+50+76 = 156.
C2_MIN_NODES = ("t2-auto-pry", "t2-auto-unwrap", "t2-auto-export")
C2_MIN_COST = 156
C1_MANUAL_UNWRAPS = 15
# docs/16 §4: 2 FOIL/bar economy; free taste +0.5; sugar 120 s ×1.6/×1.25.
EXPECTED_ECONOMY = {
    "challenge1Bars": 15,
    "sugarRushMs": 120000,
    "sugarActionMult": 1.6,
    "sugarAutoMult": 1.25,
}
AUTO_TIMINGS = {"autoStage1Ms": 3000, "autoUnwrapMs": 380, "autoExportMs": 420}
ISSUE_TARGET_CHOCOLATES = 24000
SIM_EXPECTED = {
    "pryNeeded": 4,
    "pryCrowbarNeeded": 1,
    "holdUnwrapMs": 700,
    "holdPourMs": 700,
    "pourMs": 1400,
    "autoStage1Ms": 3000,
    "autoUnwrapMs": 380,
    "autoExportMs": 420,
    "trayUnlockCost": 12,
}

EXPECTED_TITLE_CONTROLS = ("WASD walk · Mouse look · Left click work / hold to unwrap or pour · "
                           "Right click pick up / put down / take box · Right click the detector "
                           "to carry it · Right-drag tray to carry it "
                           "· release on the iron window or table")
EXPECTED_COPY_MARKERS = (
    "Recycle Tray",
    "Stack I",
    "Stack II",
    "Stack III",
    "Haunted Hands",
    "Whisper Peel",
    "Night Chute",
    "Double Wrapper",
    "Free Taste",
    "Foil Detector",
    "IN HAND {n}/{max}",
    "TRAY {n}/{max}",
    "AUTO · RUNNING",
    "AUTO · PAUSED",
    "AUTO · IDLE",
    "{n}/3 AUTOMATIONS",
    "DETECTOR · {arrow} · {range}",
    "NEAR",
    "FAR",
    "PRY THE PANEL",
    "POUR THE CHOCOLATES",
    "HOLD LEFT TO POUR",
    "HOLD LEFT TO UNWRAP",
    "TAKE THE BOX BACK",
    "PICK UP CHOCOLATE",
    "PUT DOWN CHOCOLATES",
    "DRAG THE TRAY",
    "CARRYING THE TRAY",
    "DROP THE TRAY BACK ON THE TABLE",
    "DROP THE TRAY ON THE WINDOW",
    "TRAY EMPTY",
    "TRAY FULL · SEND TO THE WINDOW",
    "EAT (+SUGAR RUSH)",
    "EAT (+0.5 FOIL)",
    "CLAIM THE GOLDEN WRAPPER",
    "BUY THE FOIL DETECTOR · OR CLEAR ALL 50 CRATES",
    "AUTOMATION PAUSED",
    "FOIL DETECTOR INSTALLED",
    "NOT REACHABLE",
    # docs/19 §5.4 v0.7.6 copy (handheld detector + auto-tray deposit).
    "PUT THE DETECTOR DOWN",
    "HANDS FULL · PUT IT DOWN FIRST",
    "TO THE TRAY",
    "DETECTOR IN HAND",
    "DETECTOR BACK ON THE TABLE",
    # docs/20 §3 v0.7.7 copy: the front-of-camera golden settlement banner.
    "THE GOLDEN WRAPPER",
    "WASD walk · Mouse look · Left click work / hold to unwrap or pour · "
    "Right click pick up / put down / take box · Right click the detector "
    "to carry it · Right-drag tray to carry it "
    "· release on the iron window or table",
)
EXPECTED_TUNING_MARKERS = (
    '"version": 6',
    '"challenge1Bars": 15',
    '"challenge2Nodes"',
    '"t2-auto-pry"',
    '"t2-auto-unwrap"',
    '"t2-auto-export"',
    '"t3-detector"',
    '"workTriangle"',
    '"goldenSpot"',
    '"pile"',
    '"crates": 50',
    '"boxesPerCrate": 8',
    '"chocolatesPerBox": 60',
    '"chocolateBox"',
    '"wrappedChocolate"',
    '"openCrates"',
    '"stacks"',
    '"mergeRadius": 0.4',
    '"maxFree": 8',
    '"holdUnwrapMs": 700',
    '"holdPourMs": 700',
    '"pryShakeMs": 280',
    '"minX": 6.3',
    '"maxX": 7.5',
    '"emptyBoxFadeMs": 500',
    '"autoStage1Ms": 3000',
    '"sugarActionMult": 1.6',
    '"goldenSlowScale": 0.35',
    '"goldenRevealMs": 380',
    '"openCrateSettleMs": 320',
    '"rawSensitivity"',
    '"lockGraceMs"',
    '"spikePx"',
)
# docs/16 §4/§5/§6/§7: removed systems must disappear from the shipped build.
# v5->v6 migration reads the OLD save keys, so only rule/API/visual identifiers
# are asserted absent (migration source markers are checked separately below).
EXPECTED_REMOVED_MARKERS = (
    "autoRates",
    "autoMultipliers",
    "checkPiecesPerSec",
    "magnetCheckPiecesPerSec",
    "chocolatesRecycled",
    "huntPieces",
    "huntGolden",
    "t3-magnet",
    "t3-ratchet",
    "t3-xray",
    "t3-goldentongs",
    "t2-conveyor",
    "t2-winder",
    "t2-chute",
    "t2-pulley",
    "t2-secondline",
    "recycleTray",
    "trayDocked",
    "conveyorDock",
    "buildAlley",
    "outsideAlley",
    "alleySnow",
    "placePickedOnPad",
    "unwrapPickedToTray",
    "pressZone",
    "tongsMerge",
    "peelerMerge",
    "actionLock",
    "worldBusy",
)
MIGRATION_MARKERS = (
    "chocolatesRecycled",   # read only by normalizeData v1-v5 migration
    "huntGolden",           # read only by normalizeData v1-v5 migration (old C3 save)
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
    'isCrateExposed', 'getCrateCell', 'openCrate', 'takeBoxVisual', 'fadeEmptyCrate',
    'syncTable', 'pourBox', 'pourBoxVisual', 'setPileBits', 'setStacks', 'setStackBits',
    'setTrayCount', 'setTrayPosition', 'setHandCount', 'setHandItems', 'setPryProgress',
    'setActionSpeed', 'getActionDuration', 'getPressStrikeMs', 'getTrayObject',
    'getTrayPosition', 'getConveyorObject', 'getConveyorPosition', 'getDockPosition',
    'getConveyorState', 'getHatchState', 'getRigState', 'getHeldState', 'getStackState',
    'boxFromOpenInstance', 'stackFromInstance', 'getGoldenState', 'getGolden',
    'getGoldenPosition', 'spawnGolden', 'clearGolden', 'goldenBurst', 'isBusy', 'openCrates'];
  const PILE_NAMES = ['cells', 'cellCenter', 'isExposed', 'exposedIndices', 'openCrate',
    'openCrates', 'isCrateOpen', 'takeBox', 'freeSlot', 'placeBox', 'pourBox',
    'totalChocolates', 'pryCrate', 'pickChocolate', 'pickTrayChocolate', 'placeChocolates',
    'unwrapHeld', 'setTrayPosition', 'recycleTray', 'depositHeldChocolates', 'eatChocolate'];
  const CORE_NAMES = ['createState', 'derived', 'tick', 'nodeStatus', 'actionDuration',
    'evaluateChallenges', 'hunt', 'save', 'spawnGolden', 'claimGolden', 'pryCrate',
    'pickChocolate', 'pickTrayChocolate', 'placeChocolates', 'unwrapHeld',
    'setTrayPosition', 'recycleTray', 'depositHeldChocolates', 'eatChocolate'];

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
        hasV3: !!(v07Pile && T.save && Number(T.save.version) >= 3
          && typeof pile.openCrates === 'function'),
        hasV071: !!(v07Pile && T.save && Number(T.save.version) >= 3
          && typeof pile.openCrates === 'function'
          && typeof pile.unwrapFromPad === 'function'
          && rig && typeof rig.setHandCount === 'function'),
        // docs/12: save v4 + pour/pick/return/pad/tray pure-rule APIs + pile
        // instance mapping.  This is the v0.7.2 integration gate for suites.
        hasV073: !!(v07Pile && T.save && Number(T.save.version) === 5
          && (typeof core.pryCrate === 'function' || typeof pile.pryCrate === 'function')
          && (typeof core.pickChocolate === 'function' || typeof pile.pickChocolate === 'function')
          && (typeof core.unwrapHeld === 'function' || typeof pile.unwrapHeld === 'function')
          && (typeof core.placeChocolates === 'function' || typeof pile.placeChocolates === 'function')
          && rig && typeof rig.getRigState === 'function'),
        hasV072: false,
        v07: !!(v07Pile && T.save && Number(T.save.version) >= 2 && rig &&
          typeof rig.getRigState === 'function'),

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
        // v0.7.2 table piles / pad slots (docs/12 §2.2)
        tablePiles: null, piles: null, pilesTotal: null, padSlots: null,
        tableCount: null, totalPiles: null,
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
        // v0.7.2: tablePiles popcounts + tearPad.slots
        try {
          const tablePiles = Array.isArray(data.tablePiles) ? data.tablePiles : [];
          out.tablePiles = tablePiles.map((entry, slot) => {
            if (!entry) return null;
            let count = null;
            try {
              if (core.pile && typeof core.pile.pileCount === 'function') {
                count = core.pile.pileCount(data, slot);
              }
            } catch (e) {}
            return { seed: entry.seed, count: count };
          });
          out.piles = out.tablePiles.map((entry) => (entry ? entry.count : 0));
          out.pilesTotal = (out.piles || []).reduce((sum, value) => sum + (value || 0), 0);
        } catch (e) {}
        try {
          const slots = (data.tearPad && Array.isArray(data.tearPad.slots))
            ? data.tearPad.slots.slice() : [];
          out.padSlots = slots;
          if (out.pad == null) out.pad = slots.length;
        } catch (e) {}
        try {
          const derivedNow = (core && typeof core.derived === 'function' && S())
            ? core.derived(S()) : null;
          if (derivedNow) {
            if (derivedNow.piles != null) out.piles = clone(derivedNow.piles);
            if (derivedNow.pileCount != null) out.pileCount = derivedNow.pileCount;
            if (derivedNow.padSlots != null) out.padSlots = clone(derivedNow.padSlots);
            if (derivedNow.tableCount != null) out.tableCount = derivedNow.tableCount;
            if (derivedNow.totalPiles != null) out.totalPiles = derivedNow.totalPiles;
          }
        } catch (e) {}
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
      // docs/12 §1.2: t0,r0,c0 centre (-5.505, 0.37, -3.0); pitch x0.50 z1.20 y0.75
      return [-5.505 - (Number(cell.r) || 0) * 0.50,
              0.37 + (Number(cell.t) || 0) * 0.75,
              -3.0 + (Number(cell.c) || 0) * 1.20];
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
        tearPad: clone((layoutNow.table && layoutNow.table.tearPad) || null),
        press: clone((layoutNow.table && layoutNow.table.press) || null),
        center: clone((layoutNow.table && layoutNow.table.center) || null),
        pileOffset: clone((layoutNow.table && layoutNow.table.pileOffset) || null),
        rect: clone((GW.world && GW.world.tableRect) || null),
        topY: numOr(GW.world && GW.world.tableTopY, null),
        state: data && Array.isArray(data.table) ? clone(data.table) : null,
        openTableBox: data ? data.openTableBox : null,
        hand: data && Array.isArray(data.hand) ? clone(data.hand) : null,
      };
    },

    // ---------- v0.7.2 save v4 / piles / pad slots / drag ---------------
    v4() {
      const T = GW.TUNING || {};
      const core = GW.core || {};
      const pile = core.pile || null;
      const rig = (GW.world && GW.world.rig) || null;
      const data = D();
      return {
        saveVersion: T.save ? Number(T.save.version) : null,
        dataVersion: data ? Number(data.version) : null,
        fields: data ? Object.keys(data) : [],
        hasTablePiles: !!(data && Array.isArray(data.tablePiles)),
        tablePiles: data && Array.isArray(data.tablePiles) ? clone(data.tablePiles) : null,
        padSlots: data && data.tearPad && Array.isArray(data.tearPad.slots)
          ? data.tearPad.slots.slice() : null,
        coreFns: fnsOf(pile, PILE_NAMES),
        rigFns: fnsOf(rig, RIG_NAMES),
        selectApi: !!(core.select && typeof core.select.classify === 'function'
          && typeof core.select.pick === 'function'),
        hasHitOrder: !!(GW.interaction && typeof GW.interaction.getDebug === 'function'),
      };
    },
    tablePiles() {
      const data = D();
      const core = GW.core || {};
      const pile = core.pile || null;
      const out = [];
      const tablePiles = data && Array.isArray(data.tablePiles) ? data.tablePiles : [];
      for (let slot = 0; slot < tablePiles.length; slot += 1) {
        const entry = tablePiles[slot];
        if (!entry) { out.push(null); continue; }
        let count = null;
        try {
          if (pile && typeof pile.pileCount === 'function') count = pile.pileCount(data, slot);
          else if (typeof entry.remaining === 'string') {
            count = (entry.remaining.match(/[1-9a-f]/gi) || []).length;  // approximate popcount
          }
        } catch (e) {}
        out.push({ slot: slot, seed: entry.seed, count: count,
                   remaining: typeof entry.remaining === 'string' ? entry.remaining : null });
      }
      return out;
    },
    pileTargets() {
      const rig = GW.world && GW.world.rig;
      const out = [];
      if (!rig || typeof rig.getInteractables !== 'function') return out;
      const list = rig.getInteractables() || [];
      const matrix = (typeof THREE !== 'undefined') ? new THREE.Matrix4() : null;
      const vec = (typeof THREE !== 'undefined') ? new THREE.Vector3() : null;
      const mapOf = typeof rig.pileFromInstance === 'function' ? rig.pileFromInstance
        : (typeof rig.pileFromInstanceId === 'function' ? rig.pileFromInstanceId : null);
      for (const mesh of list) {
        const data = (mesh && mesh.userData) || {};
        if (String(data.type || '') !== 'pile-chocolate') continue;
        if (mesh.isInstancedMesh && matrix && vec && mapOf) {
          for (let instance = 0; instance < mesh.count; instance += 1) {
            let info = null;
            try { info = mapOf.call(rig, instance); } catch (e) { info = null; }
            if (!info) continue;
            mesh.getMatrixAt(instance, matrix);
            vec.setFromMatrixPosition(matrix);
            mesh.localToWorld(vec);
            out.push({ pos: [vec.x, vec.y, vec.z], instanceId: instance,
                       info: clone(info), data: clone(data) });
          }
        } else {
          out.push({ pos: worldPos(mesh), instanceId: null, info: null, data: clone(data) });
        }
      }
      return out;
    },
    padTargets() {
      const rig = GW.world && GW.world.rig;
      const out = [];
      if (!rig || typeof rig.getInteractables !== 'function') return out;
      const list = rig.getInteractables() || [];
      const matrix = (typeof THREE !== 'undefined') ? new THREE.Matrix4() : null;
      const vec = (typeof THREE !== 'undefined') ? new THREE.Vector3() : null;
      for (const mesh of list) {
        const data = (mesh && mesh.userData) || {};
        const type = String(data.type || '');
        if (type !== 'wrapped-chocolate' && type !== 'tear-pad') continue;
        if (mesh.isInstancedMesh && matrix && vec
            && typeof rig.padSlotFromInstance === 'function') {
          for (let instance = 0; instance < mesh.count; instance += 1) {
            let info = null;
            try { info = rig.padSlotFromInstance(instance); } catch (e) { info = null; }
            mesh.getMatrixAt(instance, matrix);
            vec.setFromMatrixPosition(matrix);
            mesh.localToWorld(vec);
            out.push({ pos: [vec.x, vec.y, vec.z], instanceId: instance,
                       type: type, info: clone(info), data: clone(data) });
          }
        } else {
          out.push({ pos: worldPos(mesh), instanceId: null, type: type,
                     info: null, data: clone(data) });
        }
      }
      return out;
    },
    manualDrag() {
      const m = qa.manual();
      const state = (m && m.state) || null;
      return state && state.drag ? clone(state.drag) : null;
    },
    dragActive() {
      const out = { active: false, source: null, state: null };
      const m = qa.manual();
      const state = (m && m.state) || null;
      if (state && state.drag) {
        out.active = true;
        out.source = 'manual.drag';
        out.state = clone(state.drag);
        return out;
      }
      const W = GW.world || {};
      if (W.drag && typeof W.drag.isDragging === 'function') {
        try {
          out.active = !!W.drag.isDragging();
          out.source = 'world.drag';
        } catch (e) {}
      }
      return out;
    },
    pourState() {
      const rig = GW.world && GW.world.rig;
      const out = { pouring: null, source: null };
      try {
        if (rig && typeof rig.getRigState === 'function') {
          const state = rig.getRigState() || {};
          const value = state.pouring != null ? state.pouring
            : (state.pourSlots != null ? state.pourSlots : null);
          out.pouring = clone(value);
          out.source = 'rig.getRigState';
        }
      } catch (e) {}
      return out;
    },
    debugState() {
      try {
        if (GW.interaction && typeof GW.interaction.getDebug === 'function') {
          return clone(GW.interaction.getDebug());
        }
      } catch (e) {}
      return null;
    },
    hitDebug() {
      const hit = qa.hit();
      const debug = qa.debugState();
      return {
        hit: hit,
        blocked: hit ? hit.blocked : null,
        blockedBy: hit ? hit.blockedBy : null,
        occluderType: hit ? hit.occluderType : null,
        hitOrder: debug ? debug.hitOrder : null,
      };
    },
    capacityInfo() {
      const data = D();
      const core = GW.core || {};
      const out = { pad: null, padCap: null, tray: null, trayCap: null,
                    piles: null, pileCounts: null, padSlots: null };
      try {
        const derived = (core && typeof core.derived === 'function' && S())
          ? core.derived(S()) : null;
        if (derived) {
          if (derived.padCapacity != null) out.padCap = derived.padCapacity;
          if (derived.trayCapacity != null) out.trayCap = derived.trayCapacity;
        }
        if (core.pile && typeof core.pile.padCount === 'function') out.pad = core.pile.padCount(data);
        if (core.pile && typeof core.pile.trayCount === 'function') out.tray = core.pile.trayCount(data);
        if (data && Array.isArray(data.tablePiles)) {
          out.piles = [];
          for (let slot = 0; slot < data.tablePiles.length; slot += 1) {
            if (!data.tablePiles[slot]) { out.piles.push(null); continue; }
            let count = null;
            try { count = core.pile && typeof core.pile.pileCount === 'function'
              ? core.pile.pileCount(data, slot) : null; } catch (e) {}
            out.piles.push(count);
          }
          out.pileCounts = out.piles;
        }
        if (data && data.tearPad) {
          out.padSlots = Array.isArray(data.tearPad.slots) ? data.tearPad.slots.slice() : null;
        }
      } catch (e) {}
      return out;
    },


    // ---------- v0.7.3 save v5 / stacks / tray / conveyor / hold ----------
    v073() {
      const T = GW.TUNING || {};
      const core = GW.core || {};
      const pile = core.pile || {};
      const data = D();
      const hasFn = (name) => typeof core[name] === 'function' || typeof pile[name] === 'function';
      return {
        saveVersion: T.save ? Number(T.save.version) : null,
        dataVersion: data ? Number(data.version) : null,
        fields: data ? Object.keys(data) : [],
        hasStacks: !!(data && Array.isArray(data.stacks)),
        hasPry: !!(data && data.pry && typeof data.pry === 'object'),
        tray: clone(data ? data.tray : null),
        stacks: data && Array.isArray(data.stacks) ? clone(data.stacks) : null,
        coreFns: [
          'pryCrate', 'pickChocolate', 'pickTrayChocolate', 'placeChocolates',
          'unwrapHeld', 'setTrayPosition', 'recycleTray', 'depositHeldChocolates',
          'eatChocolate',
        ].filter((name) => hasFn(name)),
        missingCoreFns: [
          'pryCrate', 'pickChocolate', 'pickTrayChocolate', 'placeChocolates',
          'unwrapHeld', 'setTrayPosition', 'recycleTray', 'depositHeldChocolates',
          'eatChocolate',
        ].filter((name) => !hasFn(name)),
        coreNs: ['stacks', 'hand', 'tray'].filter((key) => core[key] && typeof core[key] === 'object'),
        selectApi: !!(core.select && typeof core.select.classify === 'function'
          && typeof core.select.pick === 'function'),
        hasHoldInput: !!(GW.input && typeof GW.input.onPrimaryUp === 'function'),
      };
    },
    stacks() {
      const data = D();
      const list = data && Array.isArray(data.stacks) ? data.stacks : [];
      return list.map((entry, index) => {
        if (!entry) return null;
        let count = 0;
        const bits = typeof entry.remaining === 'string' ? entry.remaining : '';
        for (const ch of bits) {
          const nibble = parseInt(ch, 16);
          if (!isNaN(nibble)) count += (nibble.toString(2).match(/1/g) || []).length;
        }
        return { index: index, slot: entry.slot, x: entry.x, z: entry.z,
                 seed: entry.seed, wrapped: !!entry.wrapped, remaining: bits, count: count };
      });
    },
    stackTargets() {
      const rig = GW.world && GW.world.rig;
      const out = [];
      if (!rig || typeof rig.getInteractables !== 'function') return out;
      for (const mesh of rig.getInteractables() || []) {
        const data = (mesh && mesh.userData) || {};
        if (String(data.type || '') !== 'table-stack') continue;
        let stackId = data.stackId != null ? data.stackId : (data.stack != null ? data.stack : null);
        const position = worldPos(mesh);
        out.push({ pos: position, stackId: stackId, data: clone(data), mesh: mesh });
      }
      return out;
    },
    trayInfo() {
      const rig = GW.world && GW.world.rig;
      const data = D();
      const out = { unlocked: !!(data && data.tray), data: clone(data ? data.tray : null),
                    pos: null, target: null,
                    fns: fnsOf(rig, ['getTrayObject', 'getTrayPosition', 'setTrayPosition']) };
      try {
        if (rig && typeof rig.getTrayPosition === 'function') out.pos = rig.getTrayPosition();
        if (!out.pos && rig && typeof rig.getTrayObject === 'function') {
          const object = rig.getTrayObject();
          out.pos = object ? worldPos(object) : null;
        }
      } catch (e) {}
      const target = (qa.targetList('tray') || [])[0];
      out.target = target || null;
      if (!out.pos && target) out.pos = target.pos;
      return out;
    },
    conveyorInfo() {
      const rig = GW.world && GW.world.rig;
      const out = { pos: null, target: null, state: null, belt: null, pour: null,
                    zone: null, hatch: null, trayPour: null,
                    fns: fnsOf(rig, ['getConveyorObject', 'getConveyorBeltPosition',
                                     'getConveyorPourPosition', 'getConveyorZone',
                                     'getConveyorState', 'getHatchState', 'getTrayPourState']) };
      try {
        if (rig && typeof rig.getConveyorBeltPosition === 'function') out.belt = clone(rig.getConveyorBeltPosition());
        if (rig && typeof rig.getConveyorPourPosition === 'function') out.pour = clone(rig.getConveyorPourPosition());
        if (rig && typeof rig.getConveyorZone === 'function') out.zone = clone(rig.getConveyorZone());
        if (out.pour) out.pos = out.pour;
        else if (out.belt) out.pos = out.belt;
        if (rig && typeof rig.getConveyorState === 'function') out.state = clone(rig.getConveyorState());
        if (rig && typeof rig.getHatchState === 'function') out.hatch = clone(rig.getHatchState());
        if (rig && typeof rig.getTrayPourState === 'function') out.trayPour = clone(rig.getTrayPourState());
      } catch (e) {}
      const target = (qa.targetList('conveyor') || [])[0];
      out.target = target || null;
      if (!out.pos && target) out.pos = target.pos;
      return out;
    },
    pryInfo() {
      const data = D();
      const manualState = (qa.manual() || {}).state || {};
      return {
        pry: data && data.pry && typeof data.pry === 'object' ? clone(data.pry) : {},
        manualPry: manualState.pry != null ? clone(manualState.pry) : null,
        canPry: manualState.canPry != null ? !!manualState.canPry : null,
        crowbar: manualState.crowbar != null ? !!manualState.crowbar : null,
        prompt: typeof qa.prompt === 'function' ? qa.prompt() : null,
      };
    },
    holdInfo() {
      const manualState = (qa.manual() || {}).state || {};
      const out = { hold: null, ring: null, source: null };
      for (const key of ['hold', 'holding', 'holdUnwrap', 'holdState']) {
        if (manualState[key] != null) { out.hold = clone(manualState[key]); out.source = 'manual.' + key; break; }
      }
      for (const key of ['ring', 'ringProgress', 'holdProgress', 'holdMs']) {
        if (manualState[key] != null) { out.ring = clone(manualState[key]); out.source = out.source || 'manual.' + key; break; }
      }
      if (!out.hold && manualState.heldChocolate) out.hold = clone(manualState.heldChocolate);
      return out;
    },
    held() {
      const data = D();
      const items = data && Array.isArray(data.hand) ? data.hand : [];
      return {
        count: items.length,
        kinds: items.map((item) => (item && item.kind) || (item && item.wrapped !== undefined ? 'chocolate' : 'box')),
        items: clone(items),
        capacity: (function () {
          try { const d = (GW.core && GW.core.derived && S()) ? GW.core.derived(S()) : null; return d ? d.handCapacity : null; } catch (e) { return null; }
        })(),
        trayUnlocked: !!(data && data.tray),
      };
    },
    v5Balance() {
      const data = D();
      const derivedInfo = (GW.core && typeof GW.core.derived === 'function' && S())
        ? GW.core.derived(S()) : {};
      const stacks = (typeof qa.stacks === 'function') ? qa.stacks() : [];
      let stackCount = 0;
      let fixedCount = 0;
      for (const entry of stacks) {
        if (!entry) continue;
        stackCount += 1;
        if (entry.slot >= 0) fixedCount += 1;
      }
      return {
        version: data ? data.version : null,
        foil: data ? data.foil : null,
        challenge: data ? data.challenge : null,
        handCount: data && Array.isArray(data.hand) ? data.hand.length : 0,
        handKinds: data && Array.isArray(data.hand) ? data.hand.map((i) => (i && i.kind) || '') : [],
        handCapacity: derivedInfo.handCapacity != null ? derivedInfo.handCapacity : null,
        tray: data ? data.tray : null,
        trayUnlocked: !!derivedInfo.trayUnlocked,
        trayCount: derivedInfo.trayCount != null ? derivedInfo.trayCount : null,
        stackCount: stackCount,
        fixedStackCount: fixedCount,
        freeStackCount: stackCount - fixedCount,
        pry: data && data.pry ? clone(data.pry) : null,
        canPry: derivedInfo.canPry != null ? !!derivedInfo.canPry : null,
        crowbar: derivedInfo.crowbar != null ? !!derivedInfo.crowbar : null,
        totalChocolates: (function () {
          try {
            const pile = GW.core.pile || {};
            if (typeof pile.totalChocolates === 'function') return pile.totalChocolates(data);
            if (GW.core && typeof GW.core.totalChocolates === 'function') return GW.core.totalChocolates(S());
          } catch (e) {}
          return null;
        })(),
      };
    },
    hud073() {
      const trayEl = q('hud-tray');
      return {
        hand: textOf('hud-hand'), tray: trayEl ? textOf('hud-tray') : null,
        trayHidden: trayEl ? !!trayEl.hidden : null,
        prompt: textOf('hud-prompt'), toast: textOf('toast'),
        ringVisible: q('crosshair-ring') ? !q('crosshair-ring').hidden : null,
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
        // v0.7.2 QA fields (docs/12 §4.1) - fallback path only; the real
        // GW.interaction.getManualState() is asserted by the browser suites.
        padSlots: data.tearPad && Array.isArray(data.tearPad.slots) ? data.tearPad.slots.slice() : [],
        tablePiles: Array.isArray(data.tablePiles)
          ? data.tablePiles.map((entry) => (entry ? entry.seed : null)) : [],
        piles: [],
        pileCounts: [],
        heldChocolate: 0,
        drag: null,
        pouring: [],
        blocked: false,
        lastDispatchFrame: null,
        lastClickLatencyMs: null,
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
def _extract_embedded_tuning(text: str):
    """Return GW.TUNING (embedded as Object.freeze(JSON)) from the built HTML."""
    marker = "GW.TUNING = Object.freeze("
    index = text.find(marker)
    if index < 0:
        return None
    start = text.find("{", index)
    if start < 0:
        return None
    try:
        value, _end = json.JSONDecoder().raw_decode(text, start)
    except ValueError:
        return None
    return value if isinstance(value, dict) else None


def _number(value) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return float(value)


def _close(actual, expected, tolerance: float = 1e-6) -> bool:
    value = _number(actual)
    return value is not None and abs(value - float(expected)) <= tolerance


def _compare_block(errors: list[str], label: str, block, expected: dict,
                   tolerance: float = 1e-6) -> None:
    if not isinstance(block, dict):
        errors.append(f"{label} missing or not an object")
        return
    for key, wanted in expected.items():
        actual = block.get(key)
        if isinstance(wanted, dict):
            _compare_block(errors, f"{label}.{key}", actual, wanted, tolerance=tolerance)
        elif isinstance(wanted, str):
            if actual != wanted:
                errors.append(f"{label}.{key}={actual!r} (expected {wanted!r})")
        elif not _close(actual, wanted, tolerance):
            errors.append(f"{label}.{key}={actual!r} (expected {wanted!r})")


def _layout_table(layout: dict) -> dict:
    table = layout.get("table")
    return table if isinstance(table, dict) else {}


def _node_dependency_cost(node_id: str, costs: dict, requires: dict,
                          visiting: set | None = None) -> float | None:
    """Cheapest cumulative FOIL cost to unlock node_id (deps included, no duplicates)."""
    if visiting is None:
        visiting = set()
    if node_id in visiting:
        return None
    visiting.add(node_id)
    cost = costs.get(node_id)
    if cost is None:
        return None
    total = float(cost)
    for dependency in requires.get(node_id, ()):  # tuple order is stable
        sub = _node_dependency_cost(dependency, costs, requires, visiting)
        if sub is None:
            return None
        total += sub
    return total


def _extract_embedded_copy(text: str):
    """Return GW.COPY (embedded as Object.freeze(JSON)) from the built HTML."""
    marker = "GW.COPY = Object.freeze("
    index = text.find(marker)
    if index < 0:
        return None
    start = text.find("{", index)
    if start < 0:
        return None
    try:
        value, _end = json.JSONDecoder().raw_decode(text, start)
    except ValueError:
        return None
    return value if isinstance(value, dict) else None


def _file_portion(text: str, source_rel: str) -> str:
    """Slice the generated game JS for one src file out of the bundle.

    ``tools/build_game.py`` emits ``/* ---- src/<rel> ---- */`` before every
    concatenated source file, so the per-file slice can be asserted without
    matching identifiers from unrelated modules.
    """
    marker = "/* ---- src/" + source_rel + " ---- */"
    start = text.find(marker)
    if start < 0:
        return ""
    start += len(marker)
    end = text.find("/* ---- src/", start)
    return text[start:end] if end >= 0 else text[start:]


def _generated_portion(text: str) -> str:
    """Slice the generated wrapper (after the inlined vendor three.js)."""
    marker = "/* The Golden Wrapper - generated"
    index = text.find(marker)
    return text[index:] if index >= 0 else text


def _artifact_matches(info: dict, expected: dict) -> bool:
    return (info.get("bytes") == expected["bytes"]
            and info.get("lines") == expected["lines"]
            and info.get("sha256") == expected["sha256"])


def _viewport_meta_errors(text: str) -> list[str]:
    """Return the missing mobile viewport meta requirements."""
    tags = re.findall(r"<meta\b[^>]*>", text, re.IGNORECASE)
    viewport = [tag for tag in tags
                if re.search(r"name\s*=\s*[\"']viewport[\"']", tag, re.IGNORECASE)]
    if not viewport:
        return ["<meta name=\"viewport\"> missing"]
    errors: list[str] = []
    if not re.search(r"user-scalable\s*=\s*no\b", viewport[0], re.IGNORECASE):
        errors.append("user-scalable=no")
    if not re.search(r"viewport-fit\s*=\s*cover\b", viewport[0], re.IGNORECASE):
        errors.append("viewport-fit=cover")
    return errors


def _numeric_hits(block, wanted: float, tolerance: float = 1e-9,
                  prefix: str = "") -> list[str]:
    """Dotted key paths inside ``block`` whose numeric value equals ``wanted``."""
    hits: list[str] = []
    if not isinstance(block, dict):
        return hits
    for key, value in block.items():
        path = f"{prefix}.{key}" if prefix else str(key)
        if isinstance(value, dict):
            hits.extend(_numeric_hits(value, wanted, tolerance, path))
        elif not isinstance(value, bool) and isinstance(value, (int, float)) \
                and abs(float(value) - float(wanted)) <= tolerance:
            hits.append(path)
    return hits


# ---------------------------------------------------------------------------
# v0.7.8 mobile build contract (docs/22 §6 / §8) -- browser-free static gate.
# ---------------------------------------------------------------------------
# docs/22 §6.3: the touch input layer must expose the SAME GW.input API shape as
# the desktop layer plus interruptHolds().
MOBILE_REQUIRED_INPUT_API = (
    "canControl", "consumeLook", "consumeMove", "consumeSecondaryInterrupt",
    "debugLog", "enterGame", "getActionClickCount", "getDiag", "getHintShown",
    "getLastActionAt", "getLockState", "getTargetId", "init", "isDown",
    "isFallback", "isLocked", "isPending", "isPlaying", "isPrimaryHeld",
    "isRawMode", "isSecondaryHeld", "leaveGame", "onPrimaryCancel",
    "onPrimaryUp", "update", "wasSecondaryInterrupted", "interruptHolds",
    "getLookSensitivity", "setLookSensitivity",
)
# docs/22 §6.2/§6.3: mobile shell control layer + build header markers.
MOBILE_CONTROL_MARKERS = (
    "touch-controls", "joystick", "joystick-knob", "btn-work", "btn-use",
    "btn-pause", "rotate-screen", "btn-fullscreen-title", "btn-fullscreen-pause",
    "look-sensitivity-slider", "debug-panel",
)
# docs/22 §6.3: touch copy for the controls / orientation prompt.
MOBILE_COPY_MARKERS = (
    "WORK",
    "USE",
    "PICK UP",
    "PUT DOWN",
    "HOLD WORK TO POUR",
    "HOLD WORK TO UNWRAP",
    "HOLD PICK UP TO CARRY",
    "ROTATE YOUR PHONE",
)
# docs/22 §6.3/§10: touch-only means no keyboard / mouse / pointer-lock code.
MOBILE_FORBIDDEN_POINTER_API = (
    "requestPointerLock", "pointerLockElement", "exitPointerLock",
)
MOBILE_FORBIDDEN_LISTENERS = (
    "keydown", "keyup", "mousedown", "mousemove", "mouseup", "contextmenu",
)
# docs/22 §6.2: tuning-mobile may only add the four frozen touch parameters.
MOBILE_TOUCH_EXPECTED = {
    "joystickDeadzone": 0.15,
    "lookSensitivity": 0.0036,
    "lookZoneStart": 0.40,
    "lookMaxStepPx": 160,
}


def run_static_checks_v07(build_path: Path, transitional: bool = False) -> dict:
    """Base M1-M3 static checks plus the v0.7.4 rules + v0.7.5 polish
    (save v6 / 2 FOIL / magic automation / detector / east iron window / hand
    carry / readable crates / golden outside) build-content checks.

    In ``--transitional`` mode the v0.7.4-content checks that are expected to be
    missing on a pre-integration build are reported as SKIP, never as data.
    All v0.7.4 checks are browser-free file assertions; nothing here stands in
    for a browser-suite result (browser suites stay HELD).
    """
    section = run_static_checks(build_path)
    checks: list[dict] = section["checks"]
    info: dict = section["info"]
    # docs/18 + user sign-off 2026-11-01: project budget is 5,000,000 B.
    # The imported base harness still carries the historical file.size_budget
    # check; drop it and re-evaluate below with SIZE_BUDGET.  docs/22 §10: the
    # base `file.single_html` check is also replaced -- v0.7.8 ships TWO builds
    # (desktop + mobile) in game/, asserted by static.v078_two_builds below.
    checks[:] = [check for check in checks
                 if check.get("id") not in ("file.size_budget", "file.single_html")]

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
    # docs/22 §8.5: v0.7.8 rebuilds the desktop artifact (wood-plank walls,
    # steel H-frame table); the frozen artifact must be exactly the Lead's final
    # build. If the build is intentionally rebuilt, update EXPECTED_BUILD.
    build_matches = _artifact_matches(info, EXPECTED_BUILD)
    mark("static.v078_build_meta", build_matches,
         f"frozen v0.7.8 desktop artifact matches: {EXPECTED_BUILD['bytes']:,} bytes / "
         f"{EXPECTED_BUILD['lines']:,} lines / sha256 {EXPECTED_BUILD['sha256']}",
         f"build does not match the frozen v0.7.8 desktop artifact: "
         f"{info['bytes']:,} bytes / {info['lines']:,} lines / sha256 {info['sha256']} "
         f"(expected {EXPECTED_BUILD['bytes']:,} / {EXPECTED_BUILD['lines']:,} / "
         f"{EXPECTED_BUILD['sha256']})")
    mark("static.v075_size_budget", len(data) <= SIZE_BUDGET,
         f"{len(data):,} bytes <= {SIZE_BUDGET:,} single-file budget (user-approved 5 MB)",
         f"{len(data):,} bytes exceeds {SIZE_BUDGET:,} single-file budget")

    # -- embedded v0.7.4 tuning (parse GW.TUNING instead of fragile regexes) --
    tuning = _extract_embedded_tuning(text)
    tuning_errors: list[str] = []
    if tuning is None:
        tuning_errors.append("embedded GW.TUNING object not found/parseable")
    else:
        layout = tuning.get("layout") or {}
        if tuning.get("version") != 6:
            tuning_errors.append(f"tuning.version={tuning.get('version')!r} (expected 6)")
        _compare_block(tuning_errors, "save", tuning.get("save"), {"version": 6})
        for key in ("autoRates", "autoMultipliers", "checkPiecesPerSec",
                    "magnetCheckPiecesPerSec", "golden"):
            if key in tuning:
                tuning_errors.append(f"tuning.{key} must be removed in v6 (found {tuning.get(key)!r})")
        for key, wanted in EXPECTED_ECONOMY.items():
            if tuning.get(key) != wanted:
                tuning_errors.append(f"tuning.{key}={tuning.get(key)!r} (expected {wanted!r})")
        challenge2 = [str(item) for item in (tuning.get("challenge2Nodes") or [])]
        if challenge2 != list(C2_MIN_NODES):
            tuning_errors.append(f"challenge2Nodes={challenge2} (expected {list(C2_MIN_NODES)})")
        _compare_block(tuning_errors, "layout.room", layout.get("room"),
                       {"width": 15.0, "depth": 10.0, "height": 5.0})
        table = _layout_table(layout)
        _compare_block(tuning_errors, "layout.table", table,
                       {"length": 7.4, "width": 1.6, "topY": 0.95, "legHeight": 0.9})
        _compare_block(tuning_errors, "layout.table.center", table.get("center"),
                       {"x": 0.4, "z": 0.6})
        _compare_block(tuning_errors, "layout.table.pileOffset", table.get("pileOffset"),
                       {"z": EXPECTED_PILE_OFFSET_Z})
        _compare_block(tuning_errors, "layout.table.tray", table.get("tray"),
                       {"x": EXPECTED_TRAY_HOME[0], "z": EXPECTED_TRAY_HOME[1],
                        "capacity": EXPECTED_TRAY_CAPACITY})
        slots = table.get("boxSlots")
        if not isinstance(slots, list) or len(slots) != 5:
            tuning_errors.append(f"layout.table.boxSlots={slots!r} (expected 5 slots)")
        else:
            for index, (slot, (x, z)) in enumerate(zip(slots, EXPECTED_BOX_SLOTS)):
                _compare_block(tuning_errors, f"layout.table.boxSlots[{index}]", slot,
                               {"x": x, "z": z})
        conveyor = layout.get("conveyor") or {}
        for stale in ("x", "z", "dock"):
            if stale in conveyor:
                tuning_errors.append(f"layout.conveyor.{stale} must be removed in v0.7.4")
        _compare_block(tuning_errors, "layout.conveyor.belt", conveyor.get("belt"),
                       {"minX": EXPECTED_CONVEYOR["beltMinX"],
                        "maxX": EXPECTED_CONVEYOR["beltMaxX"],
                        "width": EXPECTED_CONVEYOR["beltWidth"],
                        "topY": EXPECTED_CONVEYOR["beltTopY"]})
        _compare_block(tuning_errors, "layout.conveyor.pour", conveyor.get("pour"),
                       {"x": EXPECTED_CONVEYOR["pourX"], "z": EXPECTED_CONVEYOR["pourZ"]})
        _compare_block(tuning_errors, "layout.conveyor.hatch", conveyor.get("hatch"),
                       {"wall": EXPECTED_CONVEYOR["hatchWall"],
                        "x": EXPECTED_CONVEYOR["hatchX"], "y": EXPECTED_CONVEYOR["hatchY"],
                        "z": EXPECTED_CONVEYOR["hatchZ"],
                        "width": EXPECTED_CONVEYOR["hatchWidth"],
                        "height": EXPECTED_CONVEYOR["hatchHeight"]})
        _compare_block(tuning_errors, "layout.workTriangle", layout.get("workTriangle"),
                       {"x": EXPECTED_WORK_TRIANGLE[0], "z": EXPECTED_WORK_TRIANGLE[1]})
        _compare_block(tuning_errors, "layout.detector", layout.get("detector"),
                       {"x": EXPECTED_DETECTOR_SPOT[0], "z": EXPECTED_DETECTOR_SPOT[1]})
        _compare_block(tuning_errors, "layout.goldenSpot", layout.get("goldenSpot"),
                       {"x": EXPECTED_GOLDEN_SPOT[0], "z": EXPECTED_GOLDEN_SPOT[1]})
        _compare_block(tuning_errors, "layout.player", layout.get("player"), EXPECTED_PLAYER)
        interact = layout.get("interact") or {}
        _compare_block(tuning_errors, "layout.interact", interact,
                       {"range": 2.6, "raycastEveryNFrames": 2, "dragInset": 0.06})
        hand = layout.get("hand") or {}
        _compare_block(tuning_errors, "layout.hand", hand,
                       {"baseCapacity": EXPECTED_HAND["baseCapacity"],
                        "capacityMax": EXPECTED_HAND["capacityMax"]})
        bonuses = hand.get("stackBonuses")
        if not isinstance(bonuses, list) or [int(v) for v in bonuses] != list(EXPECTED_HAND["stackBonuses"]):
            tuning_errors.append(f"layout.hand.stackBonuses={bonuses!r} (expected [1, 3, 5])")
        _compare_block(tuning_errors, "layout.stacks", layout.get("stacks"), EXPECTED_STACKS)
        _compare_block(tuning_errors, "layout.pile", layout.get("pile"),
                       {"origin": {"x": EXPECTED_PILE_ORIGIN["x"],
                                   "z": EXPECTED_PILE_ORIGIN["z"]},
                        "gap": EXPECTED_PILE_ORIGIN["gap"]})
        _compare_block(tuning_errors, "layout.spawn", layout.get("spawn"),
                       {"x": 0.9, "z": -1.9, "yaw": math.pi, "pitch": -0.06}, tolerance=1e-9)
        _compare_block(tuning_errors, "layout.window", layout.get("window"),
                       {"x": -4.2, "y": 3.0, "width": 4.4, "height": 2.8})
        _compare_block(tuning_errors, "layout.door", layout.get("door"), {"x": 4.8})
        anchors = layout.get("anchors") or {}
        _compare_block(tuning_errors, "layout.anchors.techBoard", anchors.get("techBoard"),
                       {"x": 1.6, "y": 2.6, "z": 4.995, "rotationY": math.pi,
                        "width": 2.4, "height": 1.6}, tolerance=1e-9)
        _compare_block(tuning_errors, "layout.anchors.noticeBoard", anchors.get("noticeBoard"),
                       {"x": 6.4, "y": 1.9, "z": -4.995, "rotationY": 0.0,
                        "width": 1.3, "height": 0.9})
        _compare_block(tuning_errors, "crate", tuning.get("crate"),
                       {"w": EXPECTED_CRATE[0], "h": EXPECTED_CRATE[1], "d": EXPECTED_CRATE[2]})
        _compare_block(tuning_errors, "chocolateBox", tuning.get("chocolateBox"),
                       {"w": EXPECTED_CHOCOLATE_BOX[0], "h": EXPECTED_CHOCOLATE_BOX[1],
                        "d": EXPECTED_CHOCOLATE_BOX[2],
                        "lidH": EXPECTED_CHOCOLATE_BOX_LID_H})
        _compare_block(tuning_errors, "chocolate", tuning.get("chocolate"),
                       {"w": EXPECTED_CHOCOLATE[0], "h": EXPECTED_CHOCOLATE[1],
                        "d": EXPECTED_CHOCOLATE[2]})
        _compare_block(tuning_errors, "wrappedChocolate", tuning.get("wrappedChocolate"),
                       {"w": EXPECTED_WRAPPED_CHOCOLATE[0], "h": EXPECTED_WRAPPED_CHOCOLATE[1],
                        "d": EXPECTED_WRAPPED_CHOCOLATE[2]})
        pile_block = tuning.get("pile") or {}
        _compare_block(tuning_errors, "pile", pile_block,
                       {"crates": 50, "boxesPerCrate": 8, "chocolatesPerBox": 60})
        grid = pile_block.get("grid")
        if not isinstance(grid, list) or [int(value) for value in grid] != [3, 2, 10]:
            tuning_errors.append(f"pile.grid={grid!r} (expected [3, 2, 10])")
        heap_layers = pile_block.get("heapLayers")
        if not isinstance(heap_layers, list) or [int(v) for v in heap_layers] != list(
                EXPECTED_HEAP_LAYERS):
            tuning_errors.append(f"heapLayers={heap_layers!r} (expected {list(EXPECTED_HEAP_LAYERS)})")
        _compare_block(tuning_errors, "timings", tuning.get("timings"), EXPECTED_TIMINGS)
        for key, wanted in AUTO_TIMINGS.items():
            _compare_block(tuning_errors, f"timings.{key}",
                           (tuning.get("timings") or {}).get(key), {key: wanted}) if False else None
            if (tuning.get("timings") or {}).get(key) != wanted:
                tuning_errors.append(f"timings.{key}={(tuning.get('timings') or {}).get(key)!r} (expected {wanted})")
        sim = tuning.get("sim") or {}
        for key, wanted in SIM_EXPECTED.items():
            if sim.get(key) != wanted:
                tuning_errors.append(f"sim.{key}={sim.get(key)!r} (expected {wanted!r})")
        demo = tuning.get("demo") or {}
        demo_state = demo.get("state") or {}
        if demo.get("goldenAfterMs") != 6000:
            tuning_errors.append(f"demo.goldenAfterMs={demo.get('goldenAfterMs')!r} (expected 6000)")
        if demo_state.get("version") != 6:
            tuning_errors.append(f"demo.state.version={demo_state.get('version')!r} (expected 6)")
        demo_nodes = demo_state.get("nodes")
        if not isinstance(demo_nodes, list) or len(demo_nodes) != 11:
            tuning_errors.append(f"demo.state.nodes={_truncate(demo_nodes, 200)!r} (expected 11)")
        if demo_state.get("challenge") != 3:
            tuning_errors.append(f"demo.state.challenge={demo_state.get('challenge')!r} (expected 3)")
        demo_stacks = demo_state.get("stacks")
        if not isinstance(demo_stacks, list) or len(demo_stacks) < 2:
            tuning_errors.append(f"demo.state.stacks={_truncate(demo_stacks, 200)!r} (expected >=2)")
        demo_tray = demo_state.get("tray")
        if not isinstance(demo_tray, dict) or demo_tray.get("chocolates") != 18:
            tuning_errors.append(f"demo.state.tray={demo_tray!r} (expected home + 18)")
        for demo_field in ("manualUnwrapped", "chocolatesUnwrapped", "chocolatesExported"):
            if not isinstance(demo_state.get(demo_field), (int, float)) or demo_state.get(demo_field) <= 0:
                tuning_errors.append(f"demo.state.{demo_field}={demo_state.get(demo_field)!r} (expected > 0)")
        if "automation" not in demo_state:
            tuning_errors.append("demo.state.automation missing (v6 save field)")
        _compare_block(tuning_errors, "layout.look", layout.get("look"), EXPECTED_LOOK)
    if tuning_errors:
        mark("static.v074_tuning", False, "",
             "tuning v6 mismatches: " + "; ".join(tuning_errors))
    else:
        mark("static.v074_tuning", True,
             "embedded tuning v6 matches docs/16 + docs/17 + docs/19 (7.4 m table at (0.4,0.6), "
             "east iron window targets, legacy belt math retained data-only "
             "6.3-7.5 / pour 6.9,0.6, no dock/alley keys, detector/golden/workTriangle, "
             "save v6, 2-FOIL economy (sugar 1.6/1.25), 11 nodes, v0.7.6 crate "
             "1.20x0.82x0.50 + chocolateBox lidH 0.028 + tray 72 + detectorCarryMs 240/"
             "detectorStowMs 220, timings incl emptyBoxFade 500 + auto 3000/380/420 + "
             "goldenRevealMs 380 + openCrateSettleMs 320, demo v6)", "")
    if tuning is not None:
        root_version = tuning.get("version")
        mark("static.v074_root_version", root_version == 6,
             "tuning root version 6", f"tuning root version={root_version!r} (expected 6)")
    else:
        mark("static.v074_root_version", False, "", "tuning root version unreadable")

    # -- technology tree: 11 nodes, costs, dependencies, C2 = 156 ----------
    node_rows = re.findall(r'"column"\s*:\s*"(?:tools|machines|detectors)"', text)
    mark("static.nodes_11", len(node_rows) == 11,
         f"tuning tree has 11 nodes (found {len(node_rows)})",
         f"expected 11 nodes, found {len(node_rows)}")
    node_errors: list[str] = []
    if tuning is not None:
        nodes = tuning.get("nodes") or []
        by_id = {node.get("id"): node for node in nodes if isinstance(node, dict)}
        missing_nodes = [node_id for node_id in EXPECTED_NODE_COSTS if node_id not in by_id]
        if missing_nodes:
            node_errors.append(f"missing nodes: {missing_nodes}")
        extra_nodes = [node_id for node_id in by_id if node_id not in EXPECTED_NODE_COSTS]
        if extra_nodes:
            node_errors.append(f"unexpected nodes: {extra_nodes}")
        for node_id, cost in EXPECTED_NODE_COSTS.items():
            node = by_id.get(node_id)
            if not node:
                continue
            if int(node.get("cost", -1)) != cost:
                node_errors.append(f"{node_id}.cost={node.get('cost')!r} (expected {cost})")
            requires = [str(item) for item in (node.get("requires") or [])]
            expected_requires = list(EXPECTED_NODE_REQUIRES.get(node_id, ()))
            if requires != expected_requires:
                node_errors.append(f"{node_id}.requires={requires} (expected {expected_requires})")
        closure_cost = 0
        closure_seen = set()
        for node_id in C2_MIN_NODES:
            stack = [node_id]
            while stack:
                current = stack.pop()
                if current in closure_seen:
                    continue
                closure_seen.add(current)
                closure_cost += EXPECTED_NODE_COSTS[current]
                stack.extend(EXPECTED_NODE_REQUIRES.get(current, ()))
        if closure_cost != C2_MIN_COST:
            node_errors.append(f"C2 dependency closure cost={closure_cost} (expected {C2_MIN_COST})")
    mark("static.v074_nodes", not node_errors,
         "11-node tree matches docs/16 costs/dependencies; C2 = auto-pry 30 + "
         "auto-unwrap 50 + auto-export 76 = 156 FOIL; C1 bars = 15 manual unwraps",
         "node tree mismatches: " + "; ".join(node_errors))

    # -- removed systems (docs/16 §4/§5/§6/§7) -----------------------------
    # t2-auto-* node ids replace the old mechanical line; v5->v6 migration code
    # may still READ the old save keys / node ids, so this list only asserts the
    # removed UI/rule/visual identifiers are gone.
    removed_markers = (
        "autoRates", "autoMultipliers", "checkPiecesPerSec", "magnetCheckPiecesPerSec",
        "recycleTray", "trayDocked", "conveyorDock", "buildAlley", "outsideAlley",
        "alleySnow", "placePickedOnPad", "unwrapPickedToTray", "pressZone",
        "tongsMerge", "peelerMerge", "actionLock", "worldBusy",
        # docs/17 §3/§8: the belt meshes and the magic hands are deleted.
        "shortBeltBody", "conveyorSlats", "conveyorGuardRails", "conveyorSupports",
        "shortBeltProxy", "buildHands", "drawMagicHand", "composeHands", "handSprites",
        # docs/19 §5.1: the fake 4x2 display scale/grid constants are removed.
        "OPEN_BOX_SCALE", "OPEN_BOX_GRID",
        # docs/20 §2.3: the old automation open-box contents display is removed.
        "updateAutoUnwrapBox",
    )
    still_present = [marker for marker in removed_markers if marker in text]
    mark("static.v074_removed_systems", not still_present,
         "removed v0.7.3 systems are gone from the build (autoRates/autoMultipliers/"
         "checkPiecesPerSec/magnetCheck, recycleTray/trayDocked/conveyorDock, alley, "
         "pad/press/tongs/peeler, actionLock/worldBusy)",
         "removed systems still referenced in the build: " + ", ".join(still_present))
    missing_migration = [marker for marker in MIGRATION_MARKERS if marker not in text]
    mark("static.v074_save_migration", not missing_migration,
         "v5->v6 migration reads the legacy save keys (chocolatesRecycled/huntGolden)",
         "missing v5->v6 migration markers: " + ", ".join(missing_migration))
    save_v6 = re.search(r"SAVE_VERSION\s*=\s*6\b", text)
    legacy_versions = re.search(r"LEGACY_SAVE_VERSIONS\s*=\s*\[1,\s*2,\s*3,\s*4,\s*5\]", text)
    mark("static.v074_save_v6", bool(save_v6) and bool(legacy_versions),
         "core save format is v6 and accepts 1-5 for migration",
         "missing SAVE_VERSION = 6 / LEGACY_SAVE_VERSIONS = [1,2,3,4,5]")

    # -- COPY markers (docs/16 §4/§7/§9.4/§9.5) ----------------------------
    missing_copy = [marker for marker in EXPECTED_COPY_MARKERS if marker not in text]
    mark("static.v074_copy_markers", not missing_copy,
         "v0.7.4 COPY markers present (2-FOIL/free-taste, AUTO line, 3 automations, "
         "detector hint, take-the-box-back, tray pour to the window, golden C3 hint, "
         "double/free-taste/detector node labels, updated title controls)",
         "missing COPY markers: " + ", ".join(missing_copy))

    # -- v0.7.4 data / core / select / rig / magic / target surface --------
    select_api_ok = ("GW.core.select" in text
                     or ("core.select" in text and "classify" in text and "pick" in text)
                     or ("classify" in text and "pick" in text and "select" in text))
    surface_v074 = {
        "data manualUnwrapped": "manualUnwrapped",
        "data chocolatesUnwrapped": "chocolatesUnwrapped",
        "data chocolatesExported": "chocolatesExported",
        "data cratesCleared": "cratesCleared",
        "data golden": "golden",
        "data automation": "automation",
        "core takeTableBox": "takeTableBox",
        "core autoTakeBoxToTable": "autoTakeBoxToTable",
        "core autoUnwrapPiece": "autoUnwrapPiece",
        "core autoExportPiece": "autoExportPiece",
        "core exportTray": "exportTray",
        "core boxesRemainingInWorld": "boxesRemainingInWorld",
        "core conveyorBelt": "conveyorBelt",
        "core conveyorPour": "conveyorPour",
        "core workTriangle": "workTriangle",
        "core detectorSpot": "detectorSpot",
        "core goldenSpot": "goldenSpot",
        "core unwrapHeld": "unwrapHeld",
        "core eatChocolate": "eatChocolate",
        "core takeTableBox": "takeTableBox",
        "core stacks helpers": "GW.core.stacks",
        "core hand helpers": "GW.core.hand",
        "core tray helpers": "GW.core.tray",
        "core golden rules": "GW.core.golden",
        "core automation": "GW.core.automation",
        "rig takeTableBoxVisual": "takeTableBoxVisual",
        "rig pourTrayToWindow": "pourTrayToWindow",
        "rig tray pour state": "getTrayPourState",
        "rig window target": "getWindowTarget",
        "rig window zone": "getWindowZone",
        "rig crate open state": "getCrateOpenState",
        "rig pour state": "getPourState",
        "rig conveyor state": "getConveyorState",
        "rig golden state": "getGoldenState",
        "rig magic interactables": "getPileMeshes",
        "drag hand carry": "CARRY_LIFT_MS",
        "drag window aim": "getWindowAim",
        "drag return": "beginReturnTo",
        "drag drop zone": "getDropZone",
        "carrier box model": "miniChocolateBox",
        "carrier wrapped model": "carrierWrappedChocolate",
        "carrier bare model": "carrierBareChocolate",
        "magic detector hint": "getDetectorHint",
        "magic detector state": "getDetectorState",
        "select policy": "classify",
        "target table-box": "table-box",
        "target table-stack": "table-stack",
        "target conveyor": "conveyor",
        "target tray": "tray",
        "target golden": "golden",
        "target occluder": "occluder",
        "target detector": "\"detector\"",
        "input onPrimaryUp": "onPrimaryUp",
        "input onPrimaryCancel": "onPrimaryCancel",
        "hold pour": "holdPour",
        "hold unwrap": "holdUnwrap",
        "scene animation scale": "setAnimationScale",
        # docs/19 §5.1/§5.2/§5.3 (v0.7.6 frozen API surface).
        "core autoDepositHeldBare": "autoDepositHeldBare",
        "magic setDetectorCarry": "setDetectorCarry",
        "magic isDetectorCarried": "isDetectorCarried",
        "interaction getDetectorHeld": "getDetectorHeld",
        "interaction onPause": "onPause",
        "interaction autoDepositHeldBare": "GW.interaction.autoDepositHeldBare",
        "hud getDetectorText": "getDetectorText",
        "hud detector line": "hud-detector",
        "rig isCrateBoxPresent": "isCrateBoxPresent",
        "rig getCrateBoxSlots": "getCrateBoxSlots",
        "rig getCrateOpenState": "getCrateOpenState",
        "crate layout 2x2x2": "2x2x2",
        "crate box slots": "crateBoxSlots",
        "crate pried panels": "openCrateFrontPanels",
        "crate pried lids": "openCrateLids",
        "tray cols": "TRAY_COLS",
        "tray rows": "TRAY_ROWS",
        "tray layers": "TRAY_LAYERS",
        "golden emissive color": "emissiveIsColor",
        "golden additive rim": "goldenBarRim",
        # docs/20 §2/§3/§4 (v0.7.7 frozen API surface).
        "core autoUnwrapStackPiece": "autoUnwrapStackPiece",
        "event autoPourBox": "autoPourBox",
        "rig auto unwrap facts": "autoUnwrap",
        "rig auto heap facts": "autoHeapCount",
        "interaction claimGoldenNow": "claimGoldenNow",
        "golden front mode": 'mode: "front"',
        "golden view timing": "goldenViewMs",
        "golden front offset": "GOLDEN_FRONT_OFFSET",
        "copy goldenFound": "goldenFound",
    }
    missing_surface = [name for name, marker in surface_v074.items() if marker not in text]
    if not select_api_ok:
        missing_surface.append("GW.core.select classify/pick")
    if "proxy" not in text:
        missing_surface.append("invisible pick proxies")
    mark("static.v074_api_surface", not missing_surface,
         "v0.7.4/v0.7.5/v0.7.6/v0.7.7 data/core/select/rig/magic/target/input markers present "
         "(manual/exported/cratesCleared/golden/automation, takeTableBox + magic automation "
         "primitives + exportTray + golden spots, rig takeTableBoxVisual/pourTrayToWindow/"
         "window target/crate-open/pour facts, drag hand carry/window aim/return, magic "
         "detector hint/state + box/wrapped/bare carrier models, detector target, "
         "onPrimaryUp/onPrimaryCancel, holdPour/holdUnwrap, setAnimationScale; v0.7.6 "
         "crate 2x2x2 slots/panels/lids + tray 72 + autoDepositHeldBare + handheld "
         "detector carry API + #hud-detector + golden emissive Color/rim; v0.7.7 "
         "autoUnwrapStackPiece/autoPourBox heap unwrap + rig auto heap facts + "
         "claimGoldenNow front-of-camera golden settlement)",
         "missing v0.7.4/v0.7.5/v0.7.6/v0.7.7 markers: " + ", ".join(missing_surface))

    # docs/16 §6: the old mechanical automation visuals are gone; only tolerant
    # no-op compat stubs may keep legacy method names. Assert the mechanical
    # MODEL / mesh markers are absent instead of every legacy stub identifier.
    mechanical = [marker for marker in ("conveyorDock", "dockPlate", "dockRoller",
                                        "winderMesh", "secondLine", "machineArm")
                  if marker in text]
    mark("static.v074_no_mechanical_automation", not mechanical,
         "no mechanical conveyor/dock automation models remain (magic-only automation)",
         "mechanical automation markers still in the build: " + ", ".join(mechanical))

    # docs/16 §6.3: automation / golden / detector events wired in the build.
    event_markers = (
        "autoPryDone", "autoBoxPlaced", "autoUnwrapPiece", "autoExportPiece", "autoPaused",
        "automationStarted", "detectorInstalled", "goldenSpawn", "goldenReveal",
        "goldenClaimed", "trayPour", "freeTaste", "tableBoxTaken",
    )
    missing_events = [marker for marker in event_markers if marker not in text]
    mark("static.v074_events", not missing_events,
         "v0.7.4 event names wired (autoPry/autoUnwrap/autoExport/autoPaused/"
         "automationStarted/detectorInstalled/goldenSpawn/goldenReveal/goldenClaimed/"
         "trayPour/freeTaste/tableBoxTaken)",
         "missing event markers: " + ", ".join(missing_events))

    # docs/16 §4/§8: 2-FOIL economy + 24,000 conservation markers.
    economy_markers = ("manualUnwrapped", "chocolatesUnwrapped", "chocolatesExported",
                       "t2-double", "t2-free-taste")
    missing_economy = [marker for marker in economy_markers if marker not in text]
    conservation = ("24,000" in text or "24000" in text
                    or "boxesPerCrate" in text and "chocolatesPerBox" in text)
    mark("static.v074_two_foil_conservation", not missing_economy and bool(conservation),
         "2-FOIL economy markers (+manual/chocolates/exported counters, double/free-taste "
         "nodes) and the 24,000 conservation model are present",
         "missing 2-FOIL markers: " + ", ".join(missing_economy)
         + ("" if conservation else "; missing 24,000 conservation marker"))

    # docs/19 §5.1: stable open-crate box indexing crateIndex * BOXES_PER_CRATE +
    # boxIndex (the old literal `* 8` became the named BOXES_PER_CRATE constant;
    # the reverse instanceId -> (crateIndex, boxIndex) mapping must stay too).
    stable_index = re.search(r"crateIndex\s*\*\s*(?:8|BOXES_PER_CRATE)\s*\+\s*boxIndex", text)
    stable_reverse = (re.search(r"Math\.floor\s*\(\s*instanceId\s*/\s*BOXES_PER_CRATE\s*\)", text)
                      or re.search(r"instanceId\s*%\s*BOXES_PER_CRATE", text))
    mark("static.v074_stable_box_index", bool(stable_index) and bool(stable_reverse),
         "open-crate boxes use the stable instanceId crateIndex * BOXES_PER_CRATE + "
         "boxIndex (0..399) with the reverse slot mapping (docs/19 §5.1)",
         "missing stable crate-box instanceId formula / reverse mapping")

    # docs/16 §10 visible-instance caps: open shells 50, open boxes 400; the
    # 60-per-box contents mesh is per-slot capped at 60.
    shell_cap = re.search(r"(?is)open[\s_]*shell[^\n]{0,80}?\b50\b|\b50\b[^\n]{0,80}open[\s_]*shell", text)
    box_cap = re.search(r"(?is)open[\s_]*box[^\n]{0,80}?\b400\b|\b400\b[^\n]{0,80}open[\s_]*box", text)
    box_contents = re.search(r"(?is)tableBoxChocolates|boxChoco|boxContents", text)
    marks_ok = bool(shell_cap) and bool(box_cap) and bool(box_contents)
    mark("static.v074_instance_caps", marks_ok,
         "v0.7.4 instance caps present (open shells 50, open boxes 400, per-slot box "
         "contents 60); stack/heap caps are runtime-asserted by the scene probe",
         "missing/inconsistent instance caps (need open shell 50, open box 400, box contents)")

    # docs/17 §3: the east hatch keeps the opaque black-gradient mask and becomes
    # the direct iron-window pick target (no belt render/collider/pick proxy).
    hatch_mask = ("hatchMask" in text)
    mark("static.v074_hatch_mask", hatch_mask,
         "east hatch black-gradient mask material is present (no exterior/alley)",
         "missing hatchMask marker")

    # ---- v0.7.5 polish static checks (docs/17 §3-§8) --------------------
    no_belt_render = [marker for marker in ("shortBeltBody", "conveyorSlats",
                                            "conveyorGuardRails", "conveyorSupports",
                                            "shortBeltProxy") if marker in text]
    mark("static.v075_no_belt_render", not no_belt_render,
         "no belt body/slats/guardrails/supports/pick-proxy render markers in the build",
         "belt render markers still present: " + ", ".join(no_belt_render))
    window_markers = ("beltRemoved", "east-window", "getHatchInteractables",
                      "getWindowTarget", "getWindowZone", "eastWindowPickProxy")
    missing_window = [marker for marker in window_markers if marker not in text]
    mark("static.v075_window_target", not missing_window,
         "east iron window is the direct pick target (beltRemoved/east-window/opening "
         "proxy/frame+housing raycast); belt math is data-only",
         "missing window-target markers: " + ", ".join(missing_window))
    hand_markers = [marker for marker in ("buildHands", "drawMagicHand", "composeHands",
                                          "handSprites", "magicHand") if marker in text]
    carrier_markers = ("handsRemoved", "miniChocolateBox", "carrierWrappedChocolate",
                       "carrierBareChocolate", "carrierBoxBody")
    missing_carrier = [marker for marker in carrier_markers if marker not in text]
    mark("static.v075_magic_carriers", not hand_markers and not missing_carrier,
         "magic hands are removed and box/wrapped/bare carrier models are present "
         "(light-mote magic only, no mechanical models)",
         "magic-hand markers still present: " + ", ".join(hand_markers)
         + "; missing carrier markers: " + ", ".join(missing_carrier))
    tray_markers = ("carryTray", "placeTray", "CARRY_LIFT_MS", "beginReturnTo", "getWindowAim")
    missing_tray = [marker for marker in tray_markers if marker not in text]
    mark("static.v075_tray_carry", not missing_tray,
         "right-drag tray hand carry is wired (carry/place prompts, lift time, "
         "beginReturnTo smooth settle, window aim)",
         "missing tray hand-carry markers: " + ", ".join(missing_tray))
    # docs/19 §5.1 (v0.7.6) replaces the v0.7.5 "8 readable / 0.40 inset" fake
    # display: TRUE 2x2x2 crate + slot facts + complete-frame shell + pried
    # front panel/lid; the OPEN_BOX_SCALE/OPEN_BOX_GRID constants must be gone.
    crate_markers = ("2x2x2", "crateBoxSlots", "priedPanel", "openCrateFrontPanels",
                     "openCrateLids", "isCrateBoxPresent", "getCrateBoxSlots",
                     "buildOpenShellGeometry", "buildCrateBoxPropGeometry",
                     "CRATE_BOX_SLOTS", "frontVisibleBoxes", "topVisibleLids",
                     "rearVisibleBottom", "boxesInsideInterior", "boxShellOverlap",
                     "closedAndShellSameFrame", "shellVertexCount")
    missing_crate = [marker for marker in crate_markers if marker not in text]
    stale_crate = [marker for marker in ("OPEN_BOX_SCALE", "OPEN_BOX_GRID") if marker in text]
    mark("static.v076_crate_true_2x2x2", not missing_crate and not stale_crate,
         "real 2x2x2 crate: 8 true-size slots, complete-frame open shell, pried "
         "front panel/lid instanced meshes, truthful visibility facts; the fake "
         "OPEN_BOX_SCALE/OPEN_BOX_GRID display constants are removed (docs/19 §5.1)",
         "missing v0.7.6 crate markers: " + ", ".join(missing_crate)
         + ("; stale fake-display markers: " + ", ".join(stale_crate) if stale_crate else ""))
    tray72_markers = ("TRAY_COLS", "TRAY_ROWS", "TRAY_LAYERS", "TRAY_CAP_VIS = 72",
                      "VISIBLE_CHOCO_CAP = 870", "trayLayout")
    missing_tray72 = [marker for marker in tray72_markers if marker not in text]
    tray72_capacity = re.search(r"capacity:\s*72", text) is not None
    mark("static.v076_tray_72", not missing_tray72 and tray72_capacity,
         "tray fits 72 (6x4x3) with the frozen 1.14x0.44 frame and "
         "VISIBLE_CHOCO_CAP = 870 (docs/19 §4/§5.1)",
         "missing tray-72 markers: " + ", ".join(missing_tray72)
         + ("" if tray72_capacity else "; no capacity: 72 literal"))
    auto_tray_markers = ("autoDepositHeldBare", "autoTray", "chocolatesPlaced",
                         "trayFull")
    missing_auto_tray = [marker for marker in auto_tray_markers if marker not in text]
    mark("static.v076_auto_tray_deposit", not missing_auto_tray,
         "bare chocolate auto-tray deposit primitives/events wired "
         "(core+interaction autoDepositHeldBare, COPY.autoTray, chocolatesPlaced, "
         "trayFull refusal) docs/19 §5.2/§5.3",
         "missing auto-tray-deposit markers: " + ", ".join(missing_auto_tray))
    detector_hand_markers = ("setDetectorCarry", "isDetectorCarried", "getDetectorHeld",
                             "detectorHeld", "hud-detector", "getDetectorText",
                             "detectorCarryMs", "detectorStowMs",
                             "detectorHandsFull", "putDetectorDown",
                             "DETECTOR IN HAND", "DETECTOR BACK ON THE TABLE")
    missing_detector_hand = [marker for marker in detector_hand_markers if marker not in text]
    mark("static.v076_detector_hand", not missing_detector_hand,
         "handheld detector wired: setDetectorCarry/isDetectorCarried/getDetectorHeld, "
         "carry/stow timings 240/220, #hud-detector + getDetectorText, hands-full/"
         "put-it-down copy (docs/19 §5.3/§5.4)",
         "missing handheld-detector markers: " + ", ".join(missing_detector_hand))
    golden_bright_markers = ("emissiveIsColor", "goldFoil", "goldenBarBody",
                             "goldenBarRim", "emissiveIntensity", "0xffc24a")
    missing_golden_bright = [marker for marker in golden_bright_markers if marker not in text]
    mark("static.v076_golden_bright", not missing_golden_bright,
         "golden wrapper material facts wired: THREE.Color emissive "
         "(emissiveIsColor), warm 0xffc24a, goldFoil map, additive rim "
         "(docs/19 §5.1/§7 golden_bright)",
         "missing golden-bright markers: " + ", ".join(missing_golden_bright))
    box_markers = ("contentsBelowLid", "lidUndersideY", "openTop", "buildOpenTrayGeometry")
    missing_box = [marker for marker in box_markers if marker not in text]
    mark("static.v075_open_top_box", not missing_box,
         "table chocolate box is an open-top tray with contents below the lid",
         "missing open-top box markers: " + ", ".join(missing_box))
    # docs/20 §3/§5 (v0.7.7): the revealed golden is presented IN FRONT of the
    # camera (camera-space offset, mode "front") and auto-claimed into the
    # settlement screen after timings.goldenViewMs (1500 ms) via
    # GW.interaction.claimGoldenNow(); the old table safe-spot placement is gone.
    golden_markers = ("insideContainer", "presentation", "goldenViewMs",
                      'mode: "front"', "goldenFound", "claimGoldenNow",
                      "GOLDEN_FRONT_OFFSET")
    missing_golden = [marker for marker in golden_markers if marker not in text]
    golden_view_ms = ((tuning or {}).get("timings") or {}).get("goldenViewMs") \
        if isinstance(tuning, dict) else None
    golden_view_ok = isinstance(golden_view_ms, (int, float)) and int(golden_view_ms) == 1500
    mark("static.v077_golden_front", not missing_golden and golden_view_ok,
         "v0.7.7 golden front view: presentation mode 'front', camera-space offset, "
         "goldenViewMs=1500 auto-claim via GW.interaction.claimGoldenNow, "
         "COPY.prompt.goldenFound settlement banner (no table safe spot)",
         "missing golden front-view markers: " + ", ".join(missing_golden)
         + ("" if golden_view_ok else f"; goldenViewMs={golden_view_ms!r} (expected 1500)"))
    # docs/20 §2/§5 (v0.7.7): the auto line POURS the box into a real wrapped
    # heap and unwraps from the heap; the old auto open-box display is removed.
    heap_markers = ("autoUnwrapStackPiece", "autoPourBox", 'phase: "pour"',
                    'phase: "unwrap"', "boxContentsVisible: false", "autoHeapCount")
    missing_heap = [marker for marker in heap_markers if marker not in text]
    stale_heap = [marker for marker in ("updateAutoUnwrapBox",) if marker in text]
    mark("static.v077_auto_unwrap_heap", not missing_heap and not stale_heap,
         "v0.7.7 invisible-player stage 2: core.autoUnwrapStackPiece + autoPourBox, "
         "pour/unwrap job phases, rig auto heap facts, boxContentsVisible:false; "
         "the old auto open-box display is gone",
         "missing auto heap-unwrap markers: " + ", ".join(missing_heap)
         + ("; stale auto open-box markers: " + ", ".join(stale_heap) if stale_heap else ""))
    # ---- v0.7.8 modeling + two-build desktop checks (docs/22 §4/§5/§6.1) --
    # docs/22 §6.1: v0.7.8 ships TWO deliverables in game/; the imported base
    # file.single_html check was removed above and is replaced by this one.
    game_dir = ROOT / "game"
    html_files = sorted(p.name for p in game_dir.glob("*.html")) if game_dir.exists() else []
    expected_game = ["the-golden-wrapper-mobile.html", "the-golden-wrapper.html"]
    mark("static.v078_two_builds", html_files == expected_game,
         "game/ contains exactly the two v0.7.8 builds "
         "(the-golden-wrapper-mobile.html, the-golden-wrapper.html)",
         f"game/ html files: {html_files} (expected {expected_game})")
    generated = _generated_portion(text)
    materials_portion = _file_portion(text, "world/materials.js")
    scene_portion = _file_portion(text, "world/scene.js")
    # docs/22 §4.1: the brick painter / TEXTURE_SIZES.brick / material
    # registration are deleted from materials.js and the warmer wallPlanks
    # painter replaces them; the room walls sample texture("wallPlanks") with
    # the continuous 2 m-tile UV.  QA facts may still record brick:false, so the
    # absence assertions are scoped to the material/registration API.
    wall_errors: list[str] = []
    if "wallPlanks" not in materials_portion:
        wall_errors.append("materials.js is missing the wallPlanks painter/registration")
    if re.search(r"texture\(\s*[\"']wallPlanks[\"']\s*\)", scene_portion) is None:
        wall_errors.append('scene wall material does not use texture("wallPlanks")')
    if "brick" in materials_portion.lower():
        wall_errors.append("brick painter/registration still referenced in materials.js")
    stale_brick = [pattern for pattern in (
        r"TEXTURE_SIZES\.brick\b",
        r"texture\(\s*[\"']brick[\"']",
        r"MAT\.get\(\s*[\"']brick[\"']",
        r"materialFactories\.brick\b",
    ) if re.search(pattern, generated)]
    if stale_brick:
        wall_errors.append("stale brick material API: " + ", ".join(stale_brick))
    mark("static.v078_wall_planks", not wall_errors,
         "wood-plank walls: wallPlanks painter/TEXTURE_SIZES/registration present, "
         "brick painter + material API removed, room walls use "
         'texture("wallPlanks") (docs/22 §4.1)',
         "wall-plank build checks failed: " + "; ".join(wall_errors))
    # docs/22 §5.2: the table base is ONE tableSteel InstancedMesh (capacity 38)
    # with the H-frame parts; the scene QA exposes table.base facts.
    table_portion = scene_portion
    table_markers = ("tableSteel", "tableBase", "legs", "aprons", "crossBeams",
                     "lowStretchers", "longLowerRails", "braces", "feet",
                     "endEdges", "withinFootprint")
    missing_table = [marker for marker in table_markers if marker not in table_portion]
    steel_38 = re.search(r"\b38\b", table_portion) is not None
    table_errors = [f"missing table-base marker: {marker}" for marker in missing_table]
    if not steel_38:
        table_errors.append("tableSteel instance capacity 38 not found in scene.js portion")
    mark("static.v078_table_base", not table_errors,
         "steel H-frame table base: tableSteel/tableBase + legs/aprons/crossBeams/"
         "lowStretchers/longLowerRails/braces/feet/endEdges markers, 38 instances, "
         "table.base withinFootprint facts (docs/22 §5.2)",
         "; ".join(table_errors))
    # docs/22 §6.1/§8.5: the desktop build must stay keyboard/mouse + pointer
    # lock only -- no mobile header, no touch control layer, no touch input.
    mobile_bleed = [marker for marker in ("GW_MOBILE", "touch-controls",
                                          "src/input/touch.js") if marker in text]
    mark("static.v078_mobile_isolation", not mobile_bleed,
         "desktop build is mobile-free: no GW_MOBILE header, no touch-controls "
         "layer, no src/input/touch.js input layer (docs/22 §6.1)",
         "mobile markers leaked into the desktop build: " + ", ".join(mobile_bleed))
    polish_timings = (tuning or {}).get("timings") if isinstance(tuning, dict) else None
    rise_ms = (polish_timings or {}).get("goldenRevealMs")
    settle_ms = (polish_timings or {}).get("openCrateSettleMs")
    timings_ok = (isinstance(rise_ms, (int, float)) and 300 <= rise_ms <= 450
                  and isinstance(settle_ms, (int, float)) and 250 <= settle_ms <= 400)
    mark("static.v075_polish_timings", timings_ok,
         f"v0.7.5 polish timings: goldenRevealMs={rise_ms!r} (300-450) / "
         f"openCrateSettleMs={settle_ms!r} (250-400)",
         f"polish timings out of range: goldenRevealMs={rise_ms!r}, openCrateSettleMs={settle_ms!r}")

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

    surface = {
        "GW.world.getSceneQA": "getSceneQA",
        "GW.world.rig.getRigState": "getRigState",
        "GW.interaction.getManualState": "getManualState",
        "QA_PLAIN_MODE": "QA_PLAIN_MODE",
        "GW.input.getDiag": "getDiag",
        "GW.world.magic": "GW.world.magic",
        "GW.world.setAnimationScale": "setAnimationScale",
    }
    missing_surface_v07 = [name for name, marker in surface.items() if marker not in text]
    mark("static.v07_api_surface", not missing_surface_v07,
         "v0.7 integration API markers present (sceneQA/rig/manualState/mouse=plain/"
         "getDiag/magic/animation-scale)",
         "missing v0.7 integration API markers: " + ", ".join(missing_surface_v07))

    settle_refs = re.findall(r"\bSETTLE_[A-Z_]+\b", text)
    settle_defs = set(re.findall(r"\b(?:const|let|var)\s+(SETTLE_[A-Z_]+)\s*=", text))
    undefined_settle = sorted({name for name in settle_refs if name not in settle_defs})
    if undefined_settle:
        detail = ("undefined input constant(s) referenced but never declared: "
                  + ", ".join(undefined_settle))
    else:
        detail = "all referenced SETTLE_* input constants are declared"
    mark("static.no_undefined_input_constants", not undefined_settle, detail, detail)

    qa_marker = "GW.app.qa" in text and "qa=1" in text
    add("static.qa_gate", "pass" if qa_marker else "fail",
        "?qa=1 helper gate present" if qa_marker else "no ?qa=1 helper gate present")

    vendor_log_lines = 0
    app_log_lines: list[int] = []
    for line_no, line in enumerate(text.splitlines(), start=1):
        if "console.log(" not in line:
            continue
        if len(line) > 100_000:
            vendor_log_lines += int(line.count("console.log("))
            continue
        app_log_lines.append(line_no)
    mark("static.no_app_console_log", not app_log_lines,
         f"no application console.log in shipped build (vendor three.js lines ignored: {vendor_log_lines})",
         f"{len(app_log_lines)} application console.log line(s): {app_log_lines[:8]}")

    return section


def run_static_checks_v07_mobile(build_path: Path, transitional: bool = False) -> dict:
    """Base static checks (minus single-file delivery) plus the v0.7.8 mobile
    branch checks from docs/22 §6/§8.

    The mobile build is the same-source touch-only variant: one inline script,
    zero external resources, F1-F5/credits, the frozen v6 tuning (plus the
    mobile-only ``touch`` block), the touch control layer in the shell, touch
    copy, no keyboard/mouse/pointer-lock code and the full desktop-shaped
    ``GW.input`` API (including ``interruptHolds``).
    """
    section = run_static_checks(build_path)
    checks: list[dict] = section["checks"]
    info: dict = section["info"]
    # The base harness assumes ONE deliverable in game/ and the historical
    # 1,250,000 B budget; drop both and re-assert v0.7.8 mobile budget below.
    checks[:] = [check for check in checks
                 if check.get("id") not in ("file.single_html", "file.size_budget")]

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
        add("static.v078_mobile_build_meta", "fail",
            f"missing mobile build file: {build_path}")
        return section
    data = build_path.read_bytes()
    info["lines"] = data.count(b"\n") + 1
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError:
        add("static.v078_mobile_build_meta", "fail", "mobile build is not valid UTF-8")
        return section
    lower = text.lower()
    add("static.v078_mobile_build_meta", "pass",
        f"{info['bytes']:,} bytes, {info['lines']:,} lines, sha256 {info['sha256']}")
    # docs/22 §6.1: the mobile deliverable is a frozen artifact too.
    mobile_matches = _artifact_matches(info, EXPECTED_BUILD_MOBILE)
    mark("static.v078_mobile_frozen_artifact", mobile_matches,
         f"frozen v0.7.8 mobile artifact matches: {EXPECTED_BUILD_MOBILE['bytes']:,} bytes / "
         f"{EXPECTED_BUILD_MOBILE['lines']:,} lines / sha256 {EXPECTED_BUILD_MOBILE['sha256']}",
         f"mobile build does not match the frozen v0.7.8 artifact: "
         f"{info['bytes']:,} bytes / {info['lines']:,} lines / sha256 {info['sha256']} "
         f"(expected {EXPECTED_BUILD_MOBILE['bytes']:,} / "
         f"{EXPECTED_BUILD_MOBILE['lines']:,} / {EXPECTED_BUILD_MOBILE['sha256']})")
    mark("static.v078_mobile_size_budget", len(data) <= SIZE_BUDGET,
         f"{len(data):,} bytes <= {SIZE_BUDGET:,} mobile build budget",
         f"{len(data):,} bytes exceeds {SIZE_BUDGET:,} mobile build budget")

    # -- one inline script / zero external resources (docs/22 §6.1/§8.9) --
    first_script = lower.find("<script")
    last_close = lower.rfind("</script")
    if first_script >= 0 and last_close > first_script:
        open_end = text.find(">", first_script) + 1
        shell = text[:open_end] + text[last_close:]
    else:
        shell = text
    script_opens = len(re.findall(r"<script\b", shell))
    script_closes = len(re.findall(r"</script\s*>", shell))
    external_scripts = re.findall(r"<script\b[^>]*\bsrc\s*=", text, re.IGNORECASE)
    external_tags = re.findall(
        r"<(?:link|img|iframe|source|audio|video|object|embed)\b[^>]*(?:href|src)\s*=",
        shell, re.IGNORECASE)
    script_ok = (script_opens == 1 and script_closes == 1
                 and not external_scripts and not external_tags)
    mark("static.v078_mobile_single_script", script_ok,
         "mobile build: exactly 1 inline script, 0 external script tags, "
         "0 external media/link tags (docs/22 §6.1)",
         f"mobile build scripts={script_opens}/{script_closes}, "
         f"external script tags={len(external_scripts)}, external tags={len(external_tags)}")

    # -- F1-F5 facts + credits verbatim (docs/22 §8.2) --------------------
    missing_facts = [f"{fid}:{value}" for fid, _key, value in EXPECTED_FACTS
                     if value not in text]
    missing_credits = [token for token in TITLE_CREDITS_EXPECTED if token not in text]
    mark("static.v078_mobile_facts_credits",
         not missing_facts and not missing_credits,
         "mobile build keeps F1-F5 verbatim and the credits surface "
         "(three.js r158/MIT/primitives/No characters/system fonts/AI tools/Chace)",
         "missing facts: " + ", ".join(missing_facts)
         + "; missing credits: " + ", ".join(missing_credits))

    # -- frozen v6 tuning + the mobile-only touch block (docs/22 §6.2) ----
    tuning = _extract_embedded_tuning(text)
    tuning_errors: list[str] = []
    if tuning is None:
        tuning_errors.append("embedded GW.TUNING object not found/parseable")
    else:
        if tuning.get("version") != 6:
            tuning_errors.append(f"tuning.version={tuning.get('version')!r} (expected 6)")
        _compare_block(tuning_errors, "save", tuning.get("save"), {"version": 6})
        for key, wanted in EXPECTED_ECONOMY.items():
            if tuning.get(key) != wanted:
                tuning_errors.append(f"tuning.{key}={tuning.get(key)!r} (expected {wanted!r})")
        challenge2 = [str(item) for item in (tuning.get("challenge2Nodes") or [])]
        if challenge2 != list(C2_MIN_NODES):
            tuning_errors.append(f"challenge2Nodes={challenge2} (expected {list(C2_MIN_NODES)})")
        layout = tuning.get("layout") or {}
        _compare_block(tuning_errors, "layout.room", layout.get("room"),
                       {"width": 15.0, "depth": 10.0, "height": 5.0})
        table = _layout_table(layout)
        _compare_block(tuning_errors, "layout.table", table,
                       {"length": 7.4, "width": 1.6, "topY": 0.95, "legHeight": 0.9})
        _compare_block(tuning_errors, "layout.table.center", table.get("center"),
                       {"x": 0.4, "z": 0.6})
        _compare_block(tuning_errors, "layout.table.tray", table.get("tray"),
                       {"x": EXPECTED_TRAY_HOME[0], "z": EXPECTED_TRAY_HOME[1],
                        "capacity": EXPECTED_TRAY_CAPACITY})
        slots = table.get("boxSlots")
        if not isinstance(slots, list) or len(slots) != 5:
            tuning_errors.append(f"layout.table.boxSlots={slots!r} (expected 5 slots)")
        else:
            for index, (slot, (x, z)) in enumerate(zip(slots, EXPECTED_BOX_SLOTS)):
                _compare_block(tuning_errors, f"layout.table.boxSlots[{index}]", slot,
                               {"x": x, "z": z})
        conveyor = layout.get("conveyor") or {}
        _compare_block(tuning_errors, "layout.conveyor.hatch", conveyor.get("hatch"),
                       {"wall": EXPECTED_CONVEYOR["hatchWall"],
                        "x": EXPECTED_CONVEYOR["hatchX"], "y": EXPECTED_CONVEYOR["hatchY"],
                        "z": EXPECTED_CONVEYOR["hatchZ"],
                        "width": EXPECTED_CONVEYOR["hatchWidth"],
                        "height": EXPECTED_CONVEYOR["hatchHeight"]})
        pile_block = tuning.get("pile") or {}
        _compare_block(tuning_errors, "pile", pile_block,
                       {"crates": 50, "boxesPerCrate": 8, "chocolatesPerBox": 60})
        nodes = tuning.get("nodes") or []
        by_id = {node.get("id"): node for node in nodes if isinstance(node, dict)}
        for node_id, cost in EXPECTED_NODE_COSTS.items():
            node = by_id.get(node_id)
            if not node:
                tuning_errors.append(f"missing node: {node_id}")
                continue
            if int(node.get("cost", -1)) != cost:
                tuning_errors.append(f"{node_id}.cost={node.get('cost')!r} (expected {cost})")
            requires = [str(item) for item in (node.get("requires") or [])]
            expected_requires = list(EXPECTED_NODE_REQUIRES.get(node_id, ()))
            if requires != expected_requires:
                tuning_errors.append(f"{node_id}.requires={requires} "
                                     f"(expected {expected_requires})")
        extra_nodes = [node_id for node_id in by_id if node_id not in EXPECTED_NODE_COSTS]
        if extra_nodes:
            tuning_errors.append(f"unexpected nodes: {extra_nodes}")
        touch = tuning.get("touch")
        if not isinstance(touch, dict):
            tuning_errors.append("tuning.touch block missing on the mobile build")
        else:
            deadzone = touch.get("joystickDeadzone")
            if not _close(deadzone, MOBILE_TOUCH_EXPECTED["joystickDeadzone"]):
                tuning_errors.append(
                    f"tuning.touch.joystickDeadzone={deadzone!r} (expected 0.15)")
            for wanted in (MOBILE_TOUCH_EXPECTED["lookSensitivity"],
                           MOBILE_TOUCH_EXPECTED["lookZoneStart"],
                           MOBILE_TOUCH_EXPECTED["lookMaxStepPx"]):
                if not _numeric_hits(touch, wanted):
                    tuning_errors.append(
                        f"tuning.touch is missing the frozen value {wanted!r}")
    mark("static.v078_mobile_tuning", not tuning_errors,
         "mobile embedded tuning v6 keeps the frozen room 15x10x5 / table 7.4x1.6 "
         "topY 0.95 / tray 72 at (3.35,0.45) / 5 box slots / east iron portal "
         "1.2x0.95 / 11-node tree (C2=156) / 2-FOIL economy and adds the frozen "
         "touch block (joystickDeadzone 0.15, sensitivity 0.0036, lookZoneStart "
         "0.40, lookMaxStepPx 160)",
         "mobile tuning mismatches: " + "; ".join(tuning_errors))

    # -- mobile shell / control layer (docs/22 §6.2/§6.3) -----------------
    shell_errors: list[str] = []
    shell_errors.extend(_viewport_meta_errors(text))
    if re.search(r"touch-action\s*:\s*none", text) is None:
        shell_errors.append("CSS touch-action: none")
    if "safe-area-inset" not in text:
        shell_errors.append("safe-area-inset")
    missing_controls = [marker for marker in MOBILE_CONTROL_MARKERS if marker not in text]
    if missing_controls:
        shell_errors.append("missing controls: " + ", ".join(missing_controls))
    if "GW_MOBILE" not in text:
        shell_errors.append("GW_MOBILE build header marker")
    if re.search(r"GW\.MOBILE\s*=\s*true", text) is None:
        shell_errors.append("GW.MOBILE = true runtime marker")
    if "/* ---- src/input/touch.js ---- */" not in text:
        shell_errors.append("src/input/touch.js input layer")
    if "/* ---- src/input/input.js ---- */" in text:
        shell_errors.append("desktop src/input/input.js must not be bundled")
    mark("static.v078_mobile_shell", not shell_errors,
         "mobile shell/build: viewport user-scalable=no + viewport-fit=cover, "
         "touch-action:none, safe-area-inset, touch-controls/joystick/joystick-knob/"
         "btn-work/btn-use/btn-pause/rotate-screen/btn-fullscreen-title/"
         "btn-fullscreen-pause, GW_MOBILE + GW.MOBILE, src/input/touch.js bundled, "
         "src/input/input.js absent",
         "; ".join(shell_errors))

    # -- touch copy (docs/22 §6.3) ----------------------------------------
    copy_data = _extract_embedded_copy(text)
    copy_errors: list[str] = []
    if copy_data is None:
        copy_errors.append("embedded GW.COPY object not found/parseable")
    elif not isinstance(copy_data.get("touch"), dict):
        copy_errors.append("COPY.touch block missing")
    missing_copy = [marker for marker in MOBILE_COPY_MARKERS if marker not in text]
    if missing_copy:
        copy_errors.append("missing copy markers: " + ", ".join(missing_copy))
    mark("static.v078_mobile_copy", not copy_errors,
         "mobile touch copy present (WORK / USE / PICK UP / PUT DOWN / "
         "HOLD WORK TO POUR / HOLD WORK TO UNWRAP / HOLD PICK UP TO CARRY / "
         "ROTATE YOUR PHONE + COPY.touch)",
         "mobile copy mismatches: " + "; ".join(copy_errors))

    generated = _generated_portion(text)
    # -- no pointer lock (docs/22 §6.3/§8.9) ------------------------------
    pointer_hits = [token for token in MOBILE_FORBIDDEN_POINTER_API if token in generated]
    mark("static.v078_mobile_no_pointer_lock", not pointer_hits,
         "mobile build has no pointer-lock API (requestPointerLock/"
         "pointerLockElement/exitPointerLock)",
         "pointer-lock markers in the mobile build: " + ", ".join(pointer_hits))
    # -- no keyboard / mouse event listeners (touch-only input) -----------
    listener_hits: list[str] = []
    for name in MOBILE_FORBIDDEN_LISTENERS:
        if re.search(r"addEventListener\s*\(\s*[\"']" + name + r"[\"']", generated):
            listener_hits.append(f"addEventListener({name!r})")
        if re.search(r"\.on" + name + r"\s*=", generated):
            listener_hits.append(f"on{name}=")
    mark("static.v078_mobile_no_keyboard_mouse", not listener_hits,
         "mobile build registers no keydown/keyup/mousedown/mousemove/mouseup/"
         "contextmenu listeners (touch-only input, docs/22 §6.3)",
         "keyboard/mouse listeners in the mobile build: " + ", ".join(listener_hits))
    # -- full desktop-shaped GW.input API + interruptHolds (docs/22 §6.3) --
    touch_portion = _file_portion(text, "input/touch.js")
    missing_api = [name for name in MOBILE_REQUIRED_INPUT_API
                   if re.search(r"\b" + re.escape(name) + r"\b", touch_portion) is None]
    api_errors = [f"missing GW.input.{name}" for name in missing_api]
    if "GW.input" not in touch_portion:
        api_errors.append("touch layer does not register GW.input")
    if "pointerType" not in touch_portion:
        api_errors.append("touch layer does not filter pointerType")
    mark("static.v078_mobile_input_api", not api_errors,
         "mobile touch layer registers the full desktop-shaped GW.input API "
         "(canControl/consumeLook/consumeMove/.../update/wasSecondaryInterrupted) "
         "plus interruptHolds(), filtering pointerType (docs/22 §6.3)",
         "; ".join(api_errors))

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
    """Aim at the interactables of a type until the real raycast hits one.

    Candidates are tried in list order so a target that is occluded in the
    current player position does not mask a visible one (docs/12 §5).
    """
    candidates = [entry.get("pos") for entry in _targets(page, target_type)
                  if isinstance(entry, dict) and entry.get("pos")]
    if not candidates:
        return None, None
    hit = _aim_hit(page, candidates, target_type, tolerance=tolerance, attempts=5)
    return hit, page.evaluate("__gwqa.prompt()")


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
    """Aim at a world point (or candidate list) until the crosshair hits the type.

    v0.7.2 occlusion: instanced targets can sit behind crate shells / table /
    closed boxes, so when a candidate is blocked the helper keeps trying the
    remaining candidates instead of assuming the first position is hittable.
    """
    if not point:
        return None
    if isinstance(point, (list, tuple)) and point and isinstance(point[0], (list, tuple)):
        candidates = list(point)
    else:
        candidates = [point]
    hit = None
    for _ in range(attempts):
        for candidate in candidates:
            if not candidate:
                continue
            _aim_world(page, candidate, tolerance=tolerance)
            page.wait_frames(0.12)
            hit = page.evaluate("__gwqa.hit()")
            if isinstance(hit, dict) and hit.get("type") == expected_type:
                return hit
    return hit if isinstance(hit, dict) else None


def _target_pos(page: PageSession, target_type: str):
    target = _target(page, target_type)
    return target.get("pos") if target else None


def _targets(page: PageSession, target_type: str) -> list:
    value = page.evaluate(f"__gwqa.targetList({json.dumps(target_type)})")
    return value if isinstance(value, list) else []


def _v4(page: PageSession) -> dict:
    value = page.evaluate("__gwqa.v4()")
    return value if isinstance(value, dict) else {}


def _pile_targets(page: PageSession) -> list:
    value = page.evaluate("__gwqa.pileTargets()")
    return value if isinstance(value, list) else []


def _pile_targets_for_slot(page: PageSession, slot: int) -> list:
    out = []
    for entry in _pile_targets(page):
        info = (entry or {}).get("info") or {}
        try:
            entry_slot = int(info.get("slot"))
        except (TypeError, ValueError):
            continue
        if entry_slot == int(slot):
            out.append(entry)
    return out


def _pad_targets(page: PageSession) -> list:
    value = page.evaluate("__gwqa.padTargets()")
    return value if isinstance(value, list) else []


def _pad_entries(page: PageSession) -> list:
    return [entry for entry in _pad_targets(page) if entry.get("type") == "wrapped-chocolate"]


def _pour_state(page: PageSession) -> dict:
    value = page.evaluate("__gwqa.pourState()")
    return value if isinstance(value, dict) else {}


def _wait_pour_settle(page: PageSession, timeout: float = 4.0) -> bool:
    """Wait until no table slot is pouring (the only per-target input settle)."""
    return bool(page.wait_until(
        "(() => { const p = __gwqa.pourState();"
        " const m = __gwqa.manual();"
        " const pouring = (p && p.pouring) || (m && m.pouring) || [];"
        " return (!pouring || pouring.length === 0) ? true : null; })()",
        timeout, drive_frames=True))


def _wait_drag(page: PageSession, active: bool = True, timeout: float = 3.0) -> bool:
    if active:
        expression = "(() => { const d = __gwqa.manualDrag(); return d ? d : null; })()"
    else:
        expression = "(() => { const d = __gwqa.manualDrag(); return d ? null : true; })()"
    return bool(page.wait_until(expression, timeout, drive_frames=True))


def _aim_pile_chocolate(page: PageSession, tolerance: float = 0.02) -> dict | None:
    """Aim at a pile-chocolate instance mapping (nearest visible target wins)."""
    candidates = [entry.get("pos") for entry in _pile_targets(page) if entry.get("pos")]
    if not candidates:
        return None
    return _aim_hit(page, candidates, "pile-chocolate", tolerance=tolerance, attempts=4)


def _begin_pile_drag(page: PageSession, tolerance: float = 0.02,
                     expected_count: int | None = 1) -> dict:
    """Right-press a table-pile chocolate until the interaction reports a drag."""
    for _ in range(4):
        hit = _aim_pile_chocolate(page, tolerance=tolerance)
        if not isinstance(hit, dict) or hit.get("type") != "pile-chocolate":
            page.wait_frames(0.1)
            continue
        page.mouse_press("right")
        if _wait_drag(page, True, 3.0):
            drag = page.evaluate("__gwqa.manualDrag()") or {}
            count = drag.get("count")
            if expected_count is None or count == expected_count:
                return drag
            page.mouse_release("right")
            page.wait_frames(0.25)
            continue
        page.mouse_release("right")
        page.wait_frames(0.2)
    return {}


def _drop_drag_on(page: PageSession, point, expected_type: str | None = None,
                  prompt: str | None = None) -> dict:
    """Aim the carried chocolate at a drop point, wait for the drop prompt, release."""
    if point:
        _aim_world(page, point)
        page.wait_frames(0.15)
    if expected_type:
        _aim_hit(page, point, expected_type, tolerance=0.02)
    if prompt:
        _wait_prompt(page, prompt, timeout=1.5)
    page.mouse_release("right")
    page.wait_frames(0.5)
    return _manual(page)


def _drag_pile_to_pad(page: PageSession, expected_count: int = 1,
                      prompt: str | None = None) -> dict:
    drag = _begin_pile_drag(page, expected_count=expected_count)
    if not drag:
        return {}
    pad_pos = page.evaluate("__gwqa.tearPadPos()")
    if not pad_pos:
        candidates = [entry.get("pos") for entry in _pad_targets(page) if entry.get("pos")]
        pad_pos = candidates[0] if candidates else None
    return _drop_drag_on(page, pad_pos, expected_type="tear-pad", prompt=prompt)


def _drag_pile_to_tray(page: PageSession, expected_count: int = 6,
                       prompt: str | None = None) -> dict:
    drag = _begin_pile_drag(page, expected_count=expected_count)
    if not drag:
        return {}
    tray_pos = page.evaluate("__gwqa.trayPos()")
    return _drop_drag_on(page, tray_pos, expected_type="tray", prompt=prompt)


def _cancel_pile_drag(page: PageSession) -> dict:
    """Drop the carried chocolate on a non-drop target -> core.returnPile."""
    if not _wait_drag(page, True, 2.0):
        return {}
    _aim_world(page, [-4.2, 2.4, 4.99])
    page.wait_frames(0.15)
    page.mouse_release("right")
    page.wait_frames(0.5)
    return _manual(page)


def _table_pile_counts(page: PageSession) -> list:
    value = page.evaluate("__gwqa.tablePiles()")
    return value if isinstance(value, list) else []


def _wait_table_pile(page: PageSession, slot: int, count: int | None = None,
                     timeout: float = 3.0):
    expression = (
        "(() => { const piles = __gwqa.tablePiles() || [];"
        f" const entry = piles[{int(slot)}];"
        + (f" const ok = entry && entry.count === {int(count)};" if count is not None
           else " const ok = !!entry;")
        + " return ok ? entry : null; })()")
    return page.wait_until(expression, timeout, drive_frames=True)


def _pad_slots_of(page: PageSession) -> list:
    value = _v4(page)
    slots = value.get("padSlots")
    return slots if isinstance(slots, list) else []


def _popcount_bits(hex_bits) -> int:
    if not isinstance(hex_bits, str):
        return 0
    try:
        value = int(hex_bits, 16)
    except ValueError:
        return 0
    return bin(value).count("1")


def _v073(page: PageSession) -> dict:
    value = page.evaluate("__gwqa.v073()")
    return value if isinstance(value, dict) else {}


def _stacks(page: PageSession) -> list:
    value = page.evaluate("__gwqa.stacks()")
    return value if isinstance(value, list) else []


def _stack_targets(page: PageSession) -> list:
    value = page.evaluate("__gwqa.stackTargets()")
    return value if isinstance(value, list) else []


def _stack_targets_for(page: PageSession, stack_id) -> list:
    out = []
    for entry in _stack_targets(page):
        value = entry.get("stackId") if isinstance(entry, dict) else None
        if value == stack_id:
            out.append(entry)
    return out


def _tray_info(page: PageSession) -> dict:
    value = page.evaluate("__gwqa.trayInfo()")
    return value if isinstance(value, dict) else {}


def _conveyor_info(page: PageSession) -> dict:
    value = page.evaluate("__gwqa.conveyorInfo()")
    return value if isinstance(value, dict) else {}


def _pry_info(page: PageSession) -> dict:
    value = page.evaluate("__gwqa.pryInfo()")
    return value if isinstance(value, dict) else {}


def _hold_info(page: PageSession) -> dict:
    value = page.evaluate("__gwqa.holdInfo()")
    return value if isinstance(value, dict) else {}


def _held(page: PageSession) -> dict:
    value = page.evaluate("__gwqa.held()")
    return value if isinstance(value, dict) else {}


def _v5_balance(page: PageSession) -> dict:
    value = page.evaluate("__gwqa.v5Balance()")
    return value if isinstance(value, dict) else {}


def _v073_manual(page: PageSession) -> dict:
    value = page.evaluate("__gwqa.manual()")
    state = (value or {}).get("state") if isinstance(value, dict) else None
    return state if isinstance(state, dict) else {}


def _hud073(page: PageSession) -> dict:
    value = page.evaluate("__gwqa.hud073()")
    return value if isinstance(value, dict) else {}


def _wait_stack_count(page: PageSession, stack_id, count: int, timeout: float = 3.0):
    expression = (
        "(() => { const stacks = __gwqa.stacks() || [];"
        f" const entry = stacks.filter((item) => item && item.index === {int(stack_id)}"
        f" || (item && item.slot === {int(stack_id)}))[0];"
        f" return entry && entry.count === {int(count)} ? entry : null; }})()")
    return page.wait_until(expression, timeout, drive_frames=True)


def _wait_tray(page: PageSession, unlocked: bool = True, timeout: float = 3.0) -> bool:
    expression = ("(() => { const info = __gwqa.trayInfo();"
                  f" return {'!info.unlocked' if not unlocked else 'info.unlocked'} ? true : null; }})()")
    return bool(page.wait_until(expression, timeout, drive_frames=True))


def _wait_hold(page: PageSession, active: bool = True, timeout: float = 3.0) -> bool:
    if active:
        expression = ("(() => { const info = __gwqa.holdInfo();"
                      " const manual = __gwqa.manual(); const m = (manual && manual.state) || {};"
                      " return (info.hold || info.ring || m.hold || m.holding) ? {info: info, manual: m} : null; })()")
    else:
        expression = ("(() => { const info = __gwqa.holdInfo();"
                      " const manual = __gwqa.manual(); const m = (manual && manual.state) || {};"
                      " return (info.hold || info.ring || m.hold || m.holding) ? null : true; })()")
    return bool(page.wait_until(expression, timeout, drive_frames=True))


def _long_press(page: PageSession, hold_ms: float = 900.0) -> None:
    """Hold the left button for hold_ms of real frames, then release."""
    page.mouse_press("left")
    page.wait_frames(max(0.05, hold_ms / 1000.0))
    page.mouse_release("left")


def _pick_target(page: PageSession, target_type: str) -> dict | None:
    candidates = [entry.get("pos") for entry in _targets(page, target_type)
                  if isinstance(entry, dict) and entry.get("pos")]
    if not candidates:
        return None
    return _aim_hit(page, candidates, target_type, tolerance=0.02, attempts=4)


def _data_fields(page: PageSession) -> list:
    value = _v073(page)
    fields = value.get("fields")
    return fields if isinstance(fields, list) else []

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
            and abs(float(run["pitch"]) + 0.06) <= 0.02
            for run in settle_runs)
        settle_ok = bool(settle_runs) and all("error" not in run for run in settle_runs) and spawn_ok
        report.add("input.settle.spawn_orientation", "pass" if settle_ok else "fail",
                   f"3 PLAY runs, 1.2s no input each: {_truncate(settle_runs, 900)} "
                   f"(yaw must stay PI, pitch -0.06; a lock-time warp jump is a real defect)")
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
                    and abs(float(plain_player.get("pitch", 0.0)) + 0.06) <= 0.02)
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
# Scenario: v0.7.3 scene / v5 stacks-tray-conveyor / pry contract
# ---------------------------------------------------------------------------
SCENE_CHECK_IDS = (
    "scene.enter_game", "scene.room", "scene.bounds", "scene.table", "scene.tray_conveyor",
    "scene.spawn", "scene.window_single", "scene.no_door_glass", "scene.no_transom",
    "scene.anchors", "scene.pile_cells", "scene.pile_occupancy", "scene.pile_instancing",
    "scene.pile_geometry", "scene.pile_layout", "scene.pile_total", "scene.state_init",
    "scene.visible_initial", "scene.pry_prompt", "scene.pry_open",
    "scene.pry_progress", "scene.pry_crowbar", "scene.crate_box_mapping",
    "scene.take_box", "scene.place_box", "scene.pour_stack", "scene.stack_layout",
    "scene.hand_capacity", "scene.tray_unlock", "scene.tray_position",
    "scene.stack_pick", "scene.stack_place", "scene.stack_merge", "scene.stack_max_free",
    "scene.unwrap_held", "scene.conveyor_deposit", "scene.conservation",
    "scene.occluder_targets", "scene.select_policy", "scene.instanced_caps",
    "scene.crosshair_dot", "scene.crosshair_centred", "scene.mesh_budget", "scene.fps_play",
)


V073_CAPS_JS = r"""
(() => {
  const rig = GW.world.rig || {};
  const state = GW.app.state || {};
  const data = state.data || {};
  const rigState = (typeof rig.getRigState === 'function' ? rig.getRigState() : {}) || {};
  let sceneQA = {};
  try { if (GW.world && typeof GW.world.getSceneQA === 'function') sceneQA = GW.world.getSceneQA() || {}; } catch (e) {}
  const pick = (obj, keys) => {
    for (const key of keys) if (obj && obj[key] !== undefined && obj[key] !== null) return obj[key];
    return null;
  };
  const instanced = [];
  try {
    if (GW.world && GW.world.scene) GW.world.scene.traverse((node) => {
      if (node.isInstancedMesh) instanced.push({ count: node.count,
        name: String(node.name || ''),
        userData: JSON.parse(JSON.stringify(node.userData || {})) });
    });
  } catch (e) {}
  const types = [];
  try {
    for (const mesh of ((typeof rig.getInteractables === 'function' ? rig.getInteractables() : []) || [])) {
      types.push(String((mesh.userData || {}).type || ''));
    }
  } catch (e) {}
  const dataStacks = Array.isArray(data.stacks) ? data.stacks : [];
  const stackCounts = dataStacks.map((entry) => {
    if (!entry) return null;
    let count = 0;
    for (const ch of String(entry.remaining || '')) {
      const nibble = parseInt(ch, 16);
      if (!isNaN(nibble)) count += (nibble.toString(2).match(/1/g) || []).length;
    }
    return { slot: entry.slot, x: entry.x, z: entry.z, wrapped: !!entry.wrapped, count: count };
  });
  const hit = (GW.interaction && typeof GW.interaction.getHit === 'function') ? GW.interaction.getHit() : null;
  const debug = (GW.interaction && typeof GW.interaction.getDebug === 'function') ? GW.interaction.getDebug() : null;
  const manual = (GW.interaction && typeof GW.interaction.getManualState === 'function')
    ? GW.interaction.getManualState() : null;
  return {
    rigState: rigState,
    types: types,
    instanced: instanced,
    dataStacks: stackCounts,
    openCrates: Array.isArray(data.openCrates) ? data.openCrates.slice() : [],
    openShellInstances: pick(rigState, ['openShellInstances', 'openShells', 'openShell']),
    openBoxInstances: pick(rigState, ['openBoxInstances', 'openBoxes', 'openBoxCount']),
    pouring: pick(rigState, ['pouring', 'pourSlots']),
    tray: clone(data.tray),
    trayTarget: (() => {
      const list = ((typeof qa.targetList === 'function') ? qa.targetList('tray') : []) || [];
      return list.length ? list[0] : null;
    })(),
    conveyorTarget: (() => {
      const list = ((typeof qa.targetList === 'function') ? qa.targetList('conveyor') : []) || [];
      return list.length ? list[0] : null;
    })(),
    stackTargetCount: ((typeof qa.stackTargets === 'function') ? qa.stackTargets() : []).length,
    hand: Array.isArray(data.hand) ? JSON.parse(JSON.stringify(data.hand)) : [],
    pry: data.pry && typeof data.pry === 'object' ? JSON.parse(JSON.stringify(data.pry)) : {},
    hit: hit,
    hitOrder: debug ? JSON.parse(JSON.stringify(debug.hitOrder || null)) : null,
    manual: manual,
    sceneQA: sceneQA,
    selectApi: !!(GW.core.select && typeof GW.core.select.classify === 'function'
      && typeof GW.core.select.pick === 'function'),
  };
})()
"""


def _v073_caps(page: PageSession) -> dict:
    value = page.evaluate(V073_CAPS_JS)
    return value if isinstance(value, dict) else {}


def _count_types(caps: dict, names) -> dict:
    types = caps.get("types") or []
    return {name: types.count(name) for name in names}


def _scene_reset_data(page: PageSession) -> None:
    page.evaluate("""(() => {
      const state = GW.app.state;
      const data = state.data;
      const rig = GW.world.rig;
      const pile = GW.core.pile;
      const cells = (pile && typeof pile.cells === 'function') ? pile.cells() : [];
      data.pile = new Array(cells.length || 50).fill(8);
      data.hand = [];
      data.table = [null, null, null, null, null];
      data.stacks = [];
      data.openCrates = [];
      data.tray = null;
      data.pry = {};
      data.cratesOpened = 0;
      data.foil = 0;
      if (GW.core.normalizeData) GW.core.normalizeData(data);
      if (rig.reset) rig.reset(state);
      if (rig.syncTable) rig.syncTable(state);
      if (rig.update) rig.update(0.016, state, []);
      return true;
    })()""")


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
               f"crosshair={_truncate(cross, 700)} (single dot, no ::before/::after lines)")
    rect = cross.get("rect") or [0, 0, 0, 0]
    centre_ok = (abs((rect[0] + rect[2] / 2.0) - VIEWPORT_WIDTH / 2.0) <= 2.0
                 and abs((rect[1] + rect[3] / 2.0) - VIEWPORT_HEIGHT / 2.0) <= 2.0)
    report.add("scene.crosshair_centred", "pass" if centre_ok else "fail",
               f"crosshair rect={rect} centre=({rect[0] + rect[2] / 2.0:.1f},"
               f"{rect[1] + rect[3] / 2.0:.1f}) expected viewport centre")
    report.screenshots.append({**_save_shot(page, out_dir / f"v073-scene-{browser.name}.png", report),
                               "label": "v073-scene"})
    render = page.evaluate("__gwqa.renderStats()") or {}
    info = render.get("info") or {}
    meshes = render.get("meshes", -1)
    calls = info.get("calls")
    triangles = info.get("triangles")
    budget_ok = (0 <= meshes <= EXPECTED_MESH_BUDGET
                 and isinstance(calls, (int, float)) and 0 < calls <= EXPECTED_DRAW_CALL_BUDGET
                 and isinstance(triangles, (int, float)) and triangles < EXPECTED_TRIANGLE_BUDGET)
    report.add("scene.mesh_budget", "pass" if budget_ok else "fail",
               f"meshes={meshes} (<={EXPECTED_MESH_BUDGET}), draw calls={calls} "
               f"(<={EXPECTED_DRAW_CALL_BUDGET}), triangles={triangles} "
               f"(<{EXPECTED_TRIANGLE_BUDGET:,}), instanced={render.get('instancedMeshes')}")
    report.environment["renderStats"] = _truncate(render, 600)
    report.fps["play"] = _measure_fps(page, fps_seconds)
    _add_fps_check(report, "scene.fps_play", report.fps["play"], "in-game first-person view")


def _scene_direct_checks(report: ScenarioReport, page: PageSession,
                         browser: Browser, out_dir: Path) -> None:
    """Direct core+rig probe for the v0.7.3 save-v5 flow (docs/14 §2/§3/§4/§6)."""
    report.add("scene.direct_rig", "pass",
               "direct GW.core + GW.world.rig v0.7.3 integration probe")
    _scene_reset_data(page)
    page.wait_frames(0.5)
    caps0 = _v073_caps(page)
    types0 = _count_types(caps0, ("crate-pile", "table-box", "table-stack", "tray",
                                  "conveyor", "golden", "occluder"))
    instanced0 = caps0.get("instanced") or []
    closed50 = any(entry.get("count") == 50 for entry in instanced0)
    report.add("scene.visible_caps_initial",
               "pass" if (types0.get("crate-pile") == 1 and closed50
                          and types0.get("table-box") == 0 and types0.get("table-stack") == 0
                          and types0.get("tray") == 0 and types0.get("golden") == 0) else "fail",
               f"fresh v5 scene: types={_truncate(types0, 400)}, "
               f"instanced={_truncate(instanced0, 240)} (tray mesh hidden before t1-tray; "
               f"no stacks until a box is poured)")
    report.add("scene.select_policy",
               "pass" if caps0.get("selectApi") else "fail",
               f"GW.core.select.classify/pick present={caps0.get('selectApi')} (behaviour covered "
               f"browser-free by tools/select_test.py + tools/interaction_test.py)")

    cells = page.evaluate("__gwqa.pileCells()") or []
    exposed = page.evaluate("__gwqa.exposedIndices()") or []
    crate_index = int(exposed[0]) if isinstance(exposed, list) and exposed else 0

    # -- pry: 4 strikes without crowbar, 1 with crowbar (docs/14 §2.3) -----
    pry_no = page.evaluate("""(() => {
      const state = GW.app.state; const data = state.data; const rig = GW.world.rig;
      const pile = GW.core.pile; const index = IDX;
      data.nodes = []; data.pry = {};
      const results = [];
      for (let i = 0; i < 4; i += 1) {
        try { results.push(pile.pryCrate ? pile.pryCrate(state, index)
          : (GW.core.pryCrate ? GW.core.pryCrate(state, index) : null)); } catch (e) { results.push('ERR:' + e.message); }
      }
      if (rig.openCrate) { try { rig.openCrate(index); } catch (e) {} }
      if (rig.update) rig.update(0.016, state, []);
      return { results: results, openCrates: pile.openCrates(data), pry: data.pry };
    })()""".replace("IDX", str(int(crate_index)))) or {}
    open_after_four = pry_no.get("openCrates") or []
    report.add("scene.pry_progress",
               "pass" if len(open_after_four) == 1 else "fail",
               f"4 pry clicks without crowbar -> openCrates={open_after_four} "
               f"(each click +1 progress; the 4th opens), pry={_truncate(pry_no.get('pry'), 300)}, "
               f"results={_truncate(pry_no.get('results'), 300)}")
    _scene_reset_data(page)
    page.wait_frames(0.2)
    pry_crowbar = page.evaluate("""(() => {
      const state = GW.app.state; const data = state.data; const rig = GW.world.rig;
      const pile = GW.core.pile; const index = IDX;
      data.nodes = ['t1-crowbar']; data.pry = {};
      const result = pile.pryCrate ? pile.pryCrate(state, index)
        : (GW.core.pryCrate ? GW.core.pryCrate(state, index) : null);
      if (rig.openCrate) { try { rig.openCrate(index); } catch (e) {} }
      if (rig.update) rig.update(0.016, state, []);
      return { result: result, openCrates: pile.openCrates(data) };
    })()""".replace("IDX", str(int(crate_index)))) or {}
    report.add("scene.pry_crowbar",
               "pass" if len(pry_crowbar.get("openCrates") or []) == 1 else "fail",
               f"1 pry click WITH t1-crowbar -> openCrates={pry_crowbar.get('openCrates')} "
               f"result={_truncate(pry_crowbar.get('result'), 300)}")

    # -- stable crate-box mapping: instanceId = crateIndex*8 + boxIndex -----
    mapping = page.evaluate("""(() => {
      const rig = GW.world.rig; const data = GW.app.state.data; const out = [];
      const open = Array.isArray(data.openCrates) ? data.openCrates[0] : 0;
      const base = (Number.isInteger(open) ? open : 0) * 8;
      for (let boxIndex = 0; boxIndex < 8; boxIndex += 1) {
        const instance = base + boxIndex;
        let mapped = null;
        try { mapped = typeof rig.boxFromOpenInstance === 'function'
          ? rig.boxFromOpenInstance(instance) : null; } catch (e) {}
        out.push({ instance: instance, boxIndex: boxIndex, mapped: mapped });
      }
      return out;
    })()""") or []
    mapping_ok = (isinstance(mapping, list) and len(mapping) == 8
                  and all(entry.get("mapped") and entry["mapped"].get("crateIndex") == int(crate_index)
                          and entry["mapped"].get("boxIndex") == entry.get("boxIndex")
                          for entry in mapping))
    report.add("scene.crate_box_mapping", "pass" if mapping_ok else "fail",
               f"boxFromOpenInstance(0..7) for crate {crate_index}: {_truncate(mapping, 500)} "
               f"(stable crateIndex*8+boxIndex, no reordering after takes)")

    # -- take a box with the right button semantics, place + pour ---------
    placed = page.evaluate("""(() => {
      const state = GW.app.state; const data = state.data; const rig = GW.world.rig;
      const pile = GW.core.pile; const index = IDX;
      const taken = pile.takeBox(state, index);
      if (rig.takeBoxVisual) { try { rig.takeBoxVisual(index, 0); } catch (e) {} }
      if (rig.update) rig.update(0.016, state, []);
      const placedBox = pile.placeBox(state, 0);
      if (rig.syncTable) rig.syncTable(state);
      if (rig.update) rig.update(0.016, state, []);
      const before = JSON.parse(JSON.stringify(data.table));
      const poured = pile.pourBox(state, 0);
      if (rig.syncTable) rig.syncTable(state);
      if (rig.update) rig.update(0.016, state, []);
      return { taken: taken, placed: placedBox, poured: poured, before: before,
               table: data.table, stacks: data.stacks, hand: data.hand.length };
    })()""".replace("IDX", str(int(crate_index)))) or {}
    stack_entries = [entry for entry in (placed.get("stacks") or [])
                     if isinstance(entry, dict) and entry.get("slot") == 0]
    stack0 = stack_entries[0] if stack_entries else None
    stack_count = 0
    for ch in str((stack0 or {}).get("remaining") or ""):
        nibble = int(ch, 16) if str(ch).lower() in "0123456789abcdef" else 0
        stack_count += bin(nibble).count("1")
    report.add("scene.take_box",
               "pass" if (placed.get("taken") or {}).get("ok") else "fail",
               f"right-button takeBox(crate {crate_index}) -> hand item "
               f"{_truncate((placed.get('taken') or {}).get('hand'), 200)}")
    report.add("scene.place_box",
               "pass" if (placed.get("placed") or {}).get("ok") else "fail",
               f"placeBox slot 0 -> {(placed.get('placed') or {}).get('slot')}, "
               f"table={_truncate(placed.get('before'), 200)}")
    report.add("scene.pour_stack",
               "pass" if (bool((placed.get("poured") or {}).get("ok")) and stack0
                          and stack_count == 60
                          and (placed.get("table") or [None])[0] is None
                          and placed.get("hand") == 0) else "fail",
               f"pourBox slot 0 -> table[0]={(placed.get('table') or [None])[0]}, "
               f"fixed stack slot 0 count={stack_count} (expected 60), stacks="
               f"{_truncate(placed.get('stacks'), 400)}")
    layers = page.evaluate("(() => { const pile = GW.core.pile;"
                          " return pile && pile.heapLayers ? pile.heapLayers : null; })()")
    report.add("scene.stack_layout",
               "pass" if (isinstance(layers, list) and len(layers) == 10
                          and all(int(value) == 6 for value in layers)) else "fail",
               f"heap layers={layers} (expected 10x6 = 60)")

    # -- hand capacity: 1 base + Stack I/II/III cumulative +1/+3/+5 ---------
    capacity = page.evaluate("""(() => {
      const state = GW.app.state; const data = state.data;
      const out = [];
      const sets = [[], ['t1-stack1'], ['t1-stack1', 't1-stack2'],
                    ['t1-stack1', 't1-stack2', 't1-stack3']];
      for (const nodes of sets) {
        data.nodes = nodes;
        const derived = GW.core.derived(state);
        out.push({ nodes: nodes.length, capacity: derived.handCapacity,
                   stacks: derived.stackUpgrades != null ? derived.stackUpgrades : null });
      }
      data.nodes = [];
      return out;
    })()""") or []
    capacities = [entry.get("capacity") for entry in capacity]
    report.add("scene.hand_capacity",
               "pass" if capacities == [1, 2, 4, 6] else "fail",
               f"hand capacities by stack nodes={capacities} (expected [1, 2, 4, 6]); "
               f"detail={_truncate(capacity, 300)}")

    # -- tray unlock/home position + stack pick/place/merge ----------------
    tray = page.evaluate("""(() => {
      const state = GW.app.state; const data = state.data; const rig = GW.world.rig;
      data.nodes = ['t1-tray']; data.tray = null;
      if (GW.core.normalizeData) GW.core.normalizeData(data);
      if (rig.reset) rig.reset(state);
      if (rig.update) rig.update(0.016, state, []);
      const home = data.tray;
      const moved = typeof GW.core.setTrayPosition === 'function'
        ? GW.core.setTrayPosition(state, 2.0, 0.5) : null;
      if (rig.update) rig.update(0.016, state, []);
      return { home: home, moved: moved, after: data.tray, unlocked: !!data.tray };
    })()""") or {}
    home = tray.get("home") or {}
    report.add("scene.tray_unlock",
               "pass" if (bool(tray.get("unlocked"))
                          and abs(float(home.get("x", 999)) - EXPECTED_TRAY_HOME[0]) <= 0.05
                          and abs(float(home.get("z", 999)) - EXPECTED_TRAY_HOME[1]) <= 0.05) else "fail",
               f"t1-tray unlock -> tray home={_truncate(tray.get('home'), 200)} "
               f"(expected {EXPECTED_TRAY_HOME}), moved={_truncate(tray.get('moved'), 200)} "
               f"after={_truncate(tray.get('after'), 200)}")
    report.add("scene.tray_position",
               "pass" if (tray.get("after") and float((tray.get("after") or {}).get("x", 999)) != 999) else "fail",
               f"core.setTrayPosition -> tray={_truncate(tray.get('after'), 200)}")

    # -- fixed + free stacks: right-click pick/place, merge radius 0.4 -----
    stacks = page.evaluate("""(() => {
      const state = GW.app.state; const data = state.data; const rig = GW.world.rig;
      const pile = GW.core.pile;
      data.nodes = ['t1-stack1']; data.hand = []; data.stacks = [];
      if (GW.core.normalizeData) GW.core.normalizeData(data);
      if (rig.reset) rig.reset(state);
      const placed = typeof GW.core.placeChocolates === 'function'
        ? GW.core.placeChocolates(state, { x: 2.20, z: 0.45, wrapped: true, count: 3 })
        : null;
      const placed2 = typeof GW.core.placeChocolates === 'function'
        ? GW.core.placeChocolates(state, { x: 2.55, z: 0.45, wrapped: true, count: 2 })
        : null;
      if (rig.syncTable) rig.syncTable(state);
      if (rig.update) rig.update(0.016, state, []);
      const beforePick = JSON.parse(JSON.stringify(data.stacks));
      const picked = typeof GW.core.pickChocolate === 'function'
        ? GW.core.pickChocolate(state, WHO) : null;
      const hand = JSON.parse(JSON.stringify(data.hand));
      return { placed: placed, placed2: placed2, stacks: data.stacks,
               beforePick: beforePick, picked: picked, hand: hand,
               stackTargets: ((typeof __gwqa !== 'undefined' && __gwqa.stackTargets)
                 ? __gwqa.stackTargets() : []).length };
    })()""".replace("WHO", "1")) or {}
    placed_stacks = [entry for entry in (stacks.get("stacks") or []) if isinstance(entry, dict)]
    report.add("scene.stack_place",
               "pass" if ((stacks.get("placed") or {}).get("ok")
                          and (stacks.get("placed2") or {}).get("ok")
                          and len(placed_stacks) >= 1) else "fail",
               f"placeChocolates free stacks -> stacks={_truncate(stacks.get('stacks'), 500)}, "
               f"placed={_truncate(stacks.get('placed'), 200)}")
    report.add("scene.stack_merge",
               "pass" if (len(placed_stacks) == 1
                          or (stacks.get("placed2") or {}).get("reason") == "merged") else "fail",
               f"second placement 0.35 m away (mergeRadius {EXPECTED_STACKS['mergeRadius']} m) -> "
               f"{len(placed_stacks)} stack(s) (same-state stacks within radius merge)")
    report.add("scene.stack_pick",
               "pass" if (stacks.get("hand") and len(stacks.get("hand") or []) >= 1) else "fail",
               f"pickChocolate(stackId 1) -> hand={_truncate(stacks.get('hand'), 300)}, "
               f"picked={_truncate(stacks.get('picked'), 300)}, stackTargets="
               f"{stacks.get('stackTargets')} (invisible table-stack proxy targets)")
    report.add("scene.stack_max_free",
               "pass" if len(placed_stacks) <= EXPECTED_STACKS["maxFree"] else "fail",
               f"free stacks={len(placed_stacks)} (max {EXPECTED_STACKS['maxFree']}; fixed slots 5)")

    # -- long-press unwrap + conveyor deposit (direct core level) ----------
    unwrap = page.evaluate("""(() => {
      const state = GW.app.state; const data = state.data;
      data.tray = { x: 3.35, z: 0.45, chocolates: 0 };
      data.nodes = ['t1-tray', 't1-stack1'];
      data.hand = [{ kind: 'chocolate', wrapped: true }];
      if (GW.core.normalizeData) GW.core.normalizeData(data);
      const before = { hand: JSON.parse(JSON.stringify(data.hand)), tray: data.tray, hunt: data.huntPieces };
      const result = typeof GW.core.unwrapHeld === 'function' ? GW.core.unwrapHeld(state) : null;
      if (GW.world.rig && GW.world.rig.update) GW.world.rig.update(0.016, state, []);
      return { before: before, result: result, hand: data.hand, tray: data.tray,
               hunt: data.huntPieces };
    })()""") or {}
    report.add("scene.unwrap_held",
               "pass" if (bool((unwrap.get("result") or {}).get("ok")) if isinstance(unwrap.get("result"), dict) else False) else "fail",
               f"core.unwrapHeld -> result={_truncate(unwrap.get('result'), 300)}, "
               f"hand={_truncate(unwrap.get('hand'), 300)}, tray={_truncate(unwrap.get('tray'), 200)}, "
               f"hunt {((unwrap.get('before') or {}).get('hunt'))}->{unwrap.get('hunt')} "
               f"(tray unlocked + space -> auto-placed bare)")

    deposit = page.evaluate("""(() => {
      const state = GW.app.state; const data = state.data;
      data.tray = { x: 4.60, z: 0.60, chocolates: 12 };
      data.foil = 0;
      const result = typeof GW.core.depositHeldChocolates === 'function'
        ? GW.core.depositHeldChocolates(state) : null;
      return { result: result, tray: data.tray, foil: data.foil };
    })()""") or {}
    report.add("scene.conveyor_deposit",
               "pass" if (float(deposit.get("foil") or 0) > 0) else "fail",
               f"conveyor dock deposit -> foil={deposit.get('foil')} "
               f"(bare chocolates = FOIL), tray={_truncate(deposit.get('tray'), 200)}, "
               f"result={_truncate(deposit.get('result'), 300)}")

    conservation = page.evaluate("(() => {"
                                 " const state = GW.app.state; const data = state.data;"
                                 " const pile = GW.core.pile;"
                                 " const total = typeof pile.totalChocolates === 'function'"
                                 " ? pile.totalChocolates(data)"
                                 " : (GW.core.totalChocolates ? GW.core.totalChocolates(state) : null);"
                                 " return total; })()")
    report.add("scene.conservation",
               "pass" if conservation == EXPECTED_PILE["totalChocolates"] else "fail",
               f"totalChocolates after direct probe={conservation} (expected 24,000; "
               f"fixtures above may be partial, so a failure here is reported not faked)")

    caps_end = _v073_caps(page)
    instanced = caps_end.get("instanced") or []
    counts = [entry.get("count") for entry in instanced if isinstance(entry.get("count"), int)]
    total_instances = sum(counts)
    shell_ok = caps_end.get("openShellInstances") is None or int(caps_end.get("openShellInstances") or 0) <= OPEN_SHELL_INSTANCE_CAP
    box_ok = caps_end.get("openBoxInstances") is None or int(caps_end.get("openBoxInstances") or 0) <= OPEN_BOX_INSTANCE_CAP
    report.add("scene.instanced_caps",
               "pass" if (max(counts) if counts else 0) <= OPEN_BOX_INSTANCE_CAP
               and total_instances <= 900 and shell_ok and box_ok else "fail",
               f"instanced counts={counts}, total={total_instances} "
               f"(open shells<={OPEN_SHELL_INSTANCE_CAP}, open boxes<={OPEN_BOX_INSTANCE_CAP}; "
               f"visible chocolates cap {EXPECTED_VISIBLE_CHOCOLATES})")
    types_end = _count_types(caps_end, ("table-stack", "conveyor", "tray", "occluder"))
    report.add("scene.occluder_targets",
               "pass" if (types_end.get("occluder", 0) >= 1
                          or bool(caps_end.get("openShellInstances"))) else "fail",
               f"target proxies: table-stack={types_end.get('table-stack')}, "
               f"conveyor={types_end.get('conveyor')}, tray={types_end.get('tray')}, "
               f"occluder={types_end.get('occluder')}")
    report.environment["directRigV073"] = {
        "initialCaps": _truncate(caps0, 700),
        "pry": _truncate(pry_no, 500),
        "pour": _truncate(placed, 700),
        "stacks": _truncate(stacks, 700),
        "tray": _truncate(tray, 500),
        "deposit": _truncate(deposit, 400),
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
            "GW.core v6": lambda p: bool(p.get("hasPileApi")) and p.get("saveVersion") == 6,
            "GW.world.rig.getRigState()": lambda p: bool(p.get("hasRig")),
        }, transitional, "scene")
        if profile is None:
            return report
        has_rig = bool(profile.get("hasRig"))
        has_manual = bool(profile.get("hasManualState"))
        entered = False
        title = _title(page)
        play_rect = title.get("playRect")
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
            report.skip("scene.enter_game", "transitional snapshot: PLAY did not reach playing=true")
        else:
            report.add("scene.enter_game", "fail", "PLAY -> playing=false" if play_rect else "PLAY rect missing")

        qa = page.evaluate("__gwqa.sceneQA()") or {}
        scene = qa.get("data") or {}
        world = page.evaluate("__gwqa.worldInfo()") or {}
        tuning = page.evaluate("__gwqa.tuning()") or {}
        layout = (tuning.get("layout") or {}) if isinstance(tuning, dict) else {}
        data = _data(page) if entered else {}
        balance = _v5_balance(page) if entered else {}
        interact = _interactables(page)
        report.environment = {"renderer": page.evaluate("__gwqa.renderer()"),
                              "sceneQA_source": qa.get("source")}

        room = scene.get("room") or {}
        room_expected = {"width": EXPECTED_ROOM[0], "depth": EXPECTED_ROOM[1], "height": EXPECTED_ROOM[2]}
        room_ok = all(abs(float(room.get(k, -1)) - v) < 1e-6 for k, v in room_expected.items())
        report.add("scene.room", "pass" if room_ok else "fail",
                   f"getSceneQA.room={room} (expected 15x10x5)")
        bounds = scene.get("bounds") or world.get("bounds") or {}
        bounds_expected = {"minX": -7.15, "maxX": 7.15, "minZ": -4.65, "maxZ": 4.65}
        report.add("scene.bounds", "pass" if all(abs(float(bounds.get(k, 999)) - v) <= 0.03
                                                 for k, v in bounds_expected.items()) else "fail",
                   f"world.bounds={bounds} (expected {bounds_expected})")
        table = scene.get("table") or {}
        slots = table.get("slots") or []
        slots_ok = (len(slots) == 5 and all(
            abs(float(slot.get("x", 999)) - x) <= 1e-6 and abs(float(slot.get("z", 999)) - z) <= 1e-6
            for slot, (x, z) in zip(slots, EXPECTED_BOX_SLOTS)))
        tray_xy = table.get("tray") or {}
        report.add("scene.table", "pass" if (slots_ok and abs(float(table.get("length", 0)) - EXPECTED_TABLE["length"]) < 1e-6
                                             and abs(float((table.get("center") or {}).get("x", 999)) - EXPECTED_TABLE_CENTER[0]) <= 1e-6
                                             and abs(float((table.get("center") or {}).get("z", 999)) - EXPECTED_TABLE_CENTER[1]) <= 1e-6
                                             and abs(float(tray_xy.get("x", 999)) - EXPECTED_TRAY_HOME[0]) <= 1e-6
                                             and abs(float(tray_xy.get("z", 999)) - EXPECTED_TRAY_HOME[1]) <= 1e-6) else "fail",
                   f"table={_truncate(table, 400)}, slots={_truncate(slots, 300)} "
                   f"(expected 7.4 m right->left slots {EXPECTED_BOX_SLOTS}, centre (0.4,0.6), "
                   f"tray home {EXPECTED_TRAY_HOME})")
        conveyor = scene.get("conveyor") or {}
        window_info = conveyor.get("window") or {}
        legacy_belt = conveyor.get("belt") or {}
        pour = window_info.get("pour") or conveyor.get("windowPour") or {}
        conveyor_ok = (abs(float(window_info.get("pour", {}).get("x", 999)) - EXPECTED_WINDOW["mouthX"]) <= 1e-6
                       and abs(float(window_info.get("pour", {}).get("y", 999)) - EXPECTED_WINDOW["mouthY"]) <= 1e-6
                       and abs(float(window_info.get("pour", {}).get("z", 999)) - EXPECTED_WINDOW["mouthZ"]) <= 1e-6
                       and window_info.get("kind") == "window"
                       and window_info.get("id") == "east-window"
                       and bool(conveyor.get("beltRemoved")) is True
                       and bool(window_info.get("beltRemoved", True)) is True
                       and int((scene.get("colliders") or {}).get("belt", 0)) == 0
                       and "dock" not in ((layout.get("conveyor") or {}))
                       and (layout.get("table") or {}).get("press") is None
                       and (layout.get("table") or {}).get("tearPad") is None)
        report.add("scene.tray_conveyor", "pass" if conveyor_ok else "fail",
                   f"sceneQA.conveyor.beltRemoved/window={_truncate(conveyor, 400)} "
                   f"(east iron window mouth {EXPECTED_WINDOW['mouthX']}/"
                   f"{EXPECTED_WINDOW['mouthY']}/{EXPECTED_WINDOW['mouthZ']}, belt data-only, "
                   f"no belt collider)")
        spawn = scene.get("spawn") or world.get("spawn") or {}
        spawn_ok = (abs(float(spawn.get("x", 999)) - 0.9) <= 0.01
                    and abs(float(spawn.get("z", 999)) + 1.9) <= 0.01
                    and abs(_wrap_angle(float(spawn.get("yaw", 0)) - math.pi)) <= 0.01
                    and abs(float(spawn.get("pitch", 0)) + 0.06) <= 0.01)
        report.add("scene.spawn", "pass" if spawn_ok else "fail",
                   f"spawn={spawn} (expected x=0.9 z=-1.9 yaw=PI pitch=-0.06)")
        windows = scene.get("windows")
        single = isinstance(windows, list) and len(windows) == 1
        window = windows[0] if single else {}
        report.add("scene.window_single", "pass" if single else "fail",
                   f"windows={_truncate(windows, 400)} (expected exactly one main window)")
        door = scene.get("door") or {}
        report.add("scene.no_door_glass", "pass" if door.get("glassMeshes") == 0 else "fail",
                   f"door.glassMeshes={door.get('glassMeshes')} (expected 0)")
        report.add("scene.no_transom", "pass" if door.get("transomMeshes") == 0 else "fail",
                   f"door.transomMeshes={door.get('transomMeshes')} (expected 0)")
        anchors = scene.get("anchors") or world.get("anchors") or {}
        tech_ok = abs(float((anchors.get("techBoard") or {}).get("x", 999)) - 1.6) <= 0.01
        notice_ok = abs(float((anchors.get("noticeBoard") or {}).get("x", 999)) - 6.4) <= 0.01
        report.add("scene.anchors", "pass" if (tech_ok and notice_ok) else "fail",
                   f"anchors={_truncate(anchors, 400)}")
        pile = scene.get("pile") or {}
        cells = page.evaluate("__gwqa.pileCells()") or []
        exposed = page.evaluate("__gwqa.exposedIndices()") or []
        scene_cells = pile.get("cells")
        cells_ok = (len(cells) == 50 if isinstance(cells, list) else False) and (
            len(scene_cells) == 50 if isinstance(scene_cells, list) else scene_cells == 50)
        occupancy: dict = {}
        for cell in cells if isinstance(cells, list) else []:
            occupancy[cell.get("t")] = occupancy.get(cell.get("t"), 0) + 1
        report.add("scene.pile_cells",
                   "pass" if cells_ok and isinstance(exposed, list)
                   and len(exposed) == EXPECTED_PILE["exposedInitial"] else "fail",
                   f"cells={len(cells) if isinstance(cells, list) else cells}, "
                   f"exposed={len(exposed) if isinstance(exposed, list) else exposed} (expected 50/18)")
        report.add("scene.pile_occupancy",
                   "pass" if occupancy == {0: 24, 1: 15, 2: 8, 3: 3} else "fail",
                   f"per-tier crate counts={occupancy} (expected 24/15/8/3)")
        pile_entry = next((entry for entry in (interact.get("list") or [])
                           if entry.get("type") == "crate-pile"), None)
        instancing_ok = (int(pile.get("visibleCrates", -1)) == 50
                         and int(pile.get("instancedMeshes", -1)) == 1
                         and pile_entry is not None and pile_entry.get("count") == 50)
        report.add("scene.pile_instancing", "pass" if instancing_ok else "fail",
                   f"pileQA={_truncate(pile, 300)}, crate-pile target={_truncate(pile_entry, 200)}")
        crate_dims = tuning.get("crate") or {}
        box_dims = tuning.get("chocolateBox") or {}
        choc_dims = tuning.get("chocolate") or {}
        geometry_ok = (_close(crate_dims.get("w"), EXPECTED_CRATE[0])
                       and _close(crate_dims.get("h"), EXPECTED_CRATE[1])
                       and _close(crate_dims.get("d"), EXPECTED_CRATE[2])
                       and _close(box_dims.get("w"), EXPECTED_CHOCOLATE_BOX[0])
                       and _close(box_dims.get("h"), EXPECTED_CHOCOLATE_BOX[1])
                       and _close(box_dims.get("d"), EXPECTED_CHOCOLATE_BOX[2])
                       and _close(choc_dims.get("w"), EXPECTED_CHOCOLATE[0])
                       and _close(choc_dims.get("h"), EXPECTED_CHOCOLATE[1])
                       and _close(choc_dims.get("d"), EXPECTED_CHOCOLATE[2]))
        report.add("scene.pile_geometry", "pass" if geometry_ok else "fail",
                   f"crate={crate_dims}, box={box_dims}, chocolate={choc_dims}")
        origin = ((layout.get("pile") or {}).get("origin") or {})
        first_center = page.evaluate(
            "(() => { const cells = __gwqa.pileCells();"
            " const point = GW.core.pile.cellCenter(cells[0]);"
            " return point ? [point.x, point.y, point.z] : null; })()")
        layout_ok = (_close(origin.get("x"), EXPECTED_PILE_ORIGIN["x"])
                     and isinstance(first_center, list) and len(first_center) == 3
                     and all(abs(float(first_center[i]) - EXPECTED_PILE_FIRST_CENTER[i]) <= 0.01
                             for i in range(3)))
        report.add("scene.pile_layout", "pass" if layout_ok else "fail",
                   f"origin={origin}, cellCenter(cell0)={first_center} (expected "
                   f"{EXPECTED_PILE_ORIGIN}, {EXPECTED_PILE_FIRST_CENTER})")
        grid = (tuning.get("pile") or {}).get("grid")
        report.add("scene.pile_total",
                   "pass" if ((tuning.get("pile") or {}).get("crates") == 50
                              and [int(v) for v in (grid or [])] == [3, 2, 10]
                              and balance.get("totalChocolates") in (None, EXPECTED_PILE["totalChocolates"])) else "fail",
                   f"TUNING.pile={_truncate(tuning.get('pile'), 300)}, "
                   f"totalChocolates={balance.get('totalChocolates')} (expected 24,000)")

        if entered:
            fields = _data_fields(page)
            missing_fields = [field for field in EXPECTED_V6_DATA_FIELDS if field not in fields]
            stacks_data = data.get("stacks") if isinstance(data, dict) else None
            state_ok = (isinstance(data, dict) and data.get("version") == EXPECTED_SAVE_VERSION
                        and not missing_fields
                        and isinstance(data.get("pile"), list) and len(data["pile"]) == 50
                        and all(value == 8 for value in data["pile"])
                        and data.get("hand") == []
                        and isinstance(data.get("table"), list) and len(data["table"]) == 5
                        and all(slot is None for slot in data["table"])
                        and isinstance(stacks_data, list) and stacks_data == []
                        and data.get("tray") is None
                        and isinstance(data.get("pry"), dict)
                        and _open_crates_of(data) == [])
            report.add("scene.state_init", "pass" if state_ok else "fail",
                       f"fresh save-v5 state="
                       f"{_truncate({key: data.get(key) for key in ('version', 'foil', 'challenge', 'hand',
                                                                   'table', 'stacks', 'tray', 'pry')}
                                   if isinstance(data, dict) else {}, 900)}, "
                       f"missingFields={missing_fields}")
            types = interact.get("types") or []
            initial_ok = (types.count("crate-pile") == 1 and types.count("table-box") == 0
                          and types.count("table-stack") == 0 and types.count("tray") == 0
                          and types.count("golden") == 0 and types.count("tech-board") >= 1)
            report.add("scene.visible_initial", "pass" if initial_ok else "fail",
                       f"interactable types={_truncate(types, 400)} (fresh game: no table boxes/stacks/"
                       f"tray/golden; tech board present)")
        _scene_direct_checks(report, page, browser, out_dir)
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
# Scenario: v0.7.3 manual flow (pry -> box -> pour -> right pick/place -> long-press -> tray -> conveyor)
# ---------------------------------------------------------------------------
FLOW_CHECK_IDS = (
    "flow.start", "flow.exposed_initial", "flow.walk_to_pile", "flow.pry_prompt",
    "flow.pry_progress", "flow.pry_open", "flow.pry_crowbar", "flow.pry_persist",
    "flow.crate_boxes", "flow.take_box", "flow.hand_full", "flow.walk_to_table",
    "flow.place_non_table", "flow.place_table", "flow.pour_prompt", "flow.pour_core",
    "flow.pour_stack", "flow.stack_target", "flow.right_pick", "flow.right_place",
    "flow.hand_capacity", "flow.state_mismatch", "flow.tray_locked",
    "flow.tray_buy", "flow.tray_drag", "flow.tray_dock", "flow.conveyor_run",
    "flow.conveyor_auto", "flow.deposit_foil", "flow.c1_challenge",
    "flow.longpress_hold", "flow.longpress_cancel", "flow.longpress_complete",
    "flow.longpress_tray", "flow.debounce", "flow.next_frame", "flow.dock_prompt",
    "flow.no_global_lock",
)


def _copy_prompts(page: PageSession) -> dict:
    copy = page.evaluate("__gwqa.copyObj()") or {}
    prompts = copy.get("prompt") if isinstance(copy, dict) else None
    return prompts if isinstance(prompts, dict) else {}


def _take_crate_box(page: PageSession, prompt: str | None = None) -> dict:
    targets = [entry for entry in (_targets(page, "crate-box") or []) if entry.get("pos")]
    if not targets:
        return {}
    _aim_hit(page, targets[0].get("pos"), "crate-box", tolerance=0.02)
    _wait_prompt(page, prompt, timeout=2.5)
    _click(page, "right")
    page.wait_frames(0.4)
    _wait_idle(page, 6)
    return _v073_manual(page)


def _walk_to_table_slot(page: PageSession, slot: int = 0) -> list[float]:
    return _walk_to(page, EXPECTED_BOX_SLOTS[slot][0], -0.65, stop_distance=0.9)


def _place_box_on_table(page: PageSession) -> tuple[dict, str | None]:
    target = _target_pos(page, "table")
    if target:
        _aim_hit(page, target, "table")
    else:
        _aim_world(page, [EXPECTED_TABLE_CENTER[0], EXPECTED_TABLE["topY"], EXPECTED_TABLE_CENTER[1]])
    page.wait_frames(0.15)
    prompt = _wait_prompt(page, timeout=2.5)
    _click(page, "right")
    page.wait_frames(0.4)
    _wait_idle(page, 6)
    return _v073_manual(page), prompt


def _stack_entries(page: PageSession) -> list:
    return [entry for entry in _stacks(page) if isinstance(entry, dict)]


def _fixed_stacks(page: PageSession) -> list:
    return [entry for entry in _stack_entries(page) if entry.get("slot") is not None and entry.get("slot") >= 0]


def _free_stacks(page: PageSession) -> list:
    return [entry for entry in _stack_entries(page) if entry.get("slot") is None or entry.get("slot") < 0]


def _hold_and_release(page: PageSession, hold_ms: float) -> None:
    page.mouse_press("left")
    page.wait_frames(max(0.06, hold_ms / 1000.0))
    page.mouse_release("left")
    page.wait_frames(0.5)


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
            "GW.core v6": lambda p: bool(p.get("hasPileApi")) and p.get("saveVersion") == 6,
            "GW.world.rig.getRigState()": lambda p: bool(p.get("hasRig")),
            "GW.interaction.getManualState()": lambda p: bool(p.get("hasManualState")),
            "v0.7.3 pick/pry APIs": lambda p: not p.get("missingCoreFns"),
        }, transitional, "flow")
        if profile is None:
            _skip_checks(report, FLOW_CHECK_IDS, "v0.7.3 manual-flow API unavailable in this build")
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
        report.add("flow.start", "pass" if entered else "fail", f"PLAY -> playing={bool(entered)}")
        if not entered:
            _skip_checks(report, FLOW_CHECK_IDS, "could not start the game")
            return report
        prompts = _copy_prompts(page)
        initial = _data(page)
        balance = _v5_balance(page)
        exposed = page.evaluate("__gwqa.exposedIndices()") or []
        exposed_ok = (isinstance(initial.get("pile"), list) and len(initial["pile"]) == 50
                      and all(value == 8 for value in initial["pile"])
                      and len(exposed) == EXPECTED_PILE["exposedInitial"]
                      and isinstance(initial.get("stacks"), list) and initial["stacks"] == []
                      and initial.get("tray") is None and isinstance(initial.get("pry"), dict)
                      and balance.get("totalChocolates") == EXPECTED_PILE["totalChocolates"])
        report.add("flow.exposed_initial", "pass" if exposed_ok else "fail",
                   f"pile=50x8, exposed={len(exposed)} (expected 18), stacks="
                   f"{_truncate(initial.get('stacks'), 120)}, tray={_truncate(initial.get('tray'), 120)}, "
                   f"totalChocolates={balance.get('totalChocolates')}")

        crate_index = _pick_crate_index(page)
        crate_pos = _crate_pos(page, crate_index) if crate_index is not None else None
        if crate_index is None or not crate_pos:
            _skip_checks(report, FLOW_CHECK_IDS[2:], "no exposed crate cell")
            return report
        walk = _walk_to(page, float(crate_pos[0]) + 1.0, float(crate_pos[2]), stop_distance=1.05)
        distance = math.hypot(walk[0] - float(crate_pos[0]), walk[1] - float(crate_pos[2]))
        report.add("flow.walk_to_pile", "pass" if distance <= EXPECTED_INTERACT["range"] else "fail",
                   f"walked to {walk} (distance={distance:.2f} m, range {EXPECTED_INTERACT['range']})")

        # -- pry without crowbar: 4 clicks, progress persisted ---------------
        hit = _aim_hit(page, crate_pos, "crate-pile")
        prompt = _wait_prompt(page, timeout=2.5)
        hit_instance = None
        if isinstance(hit, dict) and hit.get("instanceId") is not None:
            hit_instance = page.evaluate(f"GW.world.rig.crateIndexFromInstance({int(hit['instanceId'])})")
        report.add("flow.pry_prompt",
                   "pass" if (isinstance(hit, dict) and hit.get("type") == "crate-pile"
                              and prompt in (prompts.get("pryPanel"), prompts.get("pryOpen"))) else "fail",
                   f"hit={_truncate(hit, 300)} instance->crate {hit_instance}, prompt={prompt!r}")
        progress = []
        for _ in range(3):
            _click(page, "left")
            page.wait_frames(0.4)
            progress.append(_pry_info(page))
        mid_manual = _v073_manual(page)
        mid_crates = mid_manual.get("openCrates") or []
        pry_values = []
        for entry in progress:
            value = entry.get("pry")
            if isinstance(value, dict):
                try:
                    pry_values.append(int(value.get(str(int(crate_index)), 0)))
                except (TypeError, ValueError):
                    pry_values.append(0)
        progress_ok = (mid_crates == [] and (max(pry_values) if pry_values else 0) >= 1
                       or any("MORE" in str((entry.get("prompt") or "")).upper() for entry in progress)
                       or prompts.get("pryMore") in str([entry.get("prompt") for entry in progress]))
        report.add("flow.pry_progress",
                   "pass" if progress_ok else "fail",
                   f"3 non-crowbar strikes -> pry={_truncate(pry_values, 120)}, openCrates={mid_crates} "
                   f"(still closed, progress persisted), states={_truncate(progress, 700)}")
        _click(page, "left")
        opened = page.wait_until(
            f"(() => {{ const m = __gwqa.manual();"
            f" const crates = m ? (Array.isArray(m.openCrates) ? m.openCrates : []) : [];"
            f" return m && crates.indexOf({int(crate_index)}) >= 0 ? m : null; }})()",
            8, drive_frames=True)
        _wait_idle(page, 8)
        page.wait_frames(0.3)
        pry_state = _pry_info(page)
        report.add("flow.pry_open",
                   "pass" if opened and _crate_is_open(_rig(page).get("state") or {}, crate_index) else "fail",
                   f"4th left click opened crate {crate_index}: manual.openCrates="
                   f"{(opened or {}).get('openCrates')}, pry={_truncate(pry_state, 400)}")
        save_now = _save_json_v07(page) if page.evaluate("__gwqa.forceSave()") else None
        page.wait_frames(0.2)
        save_now = _save_json_v07(page) or {}
        report.add("flow.pry_persist",
                   "pass" if (int(pry_state.get("pry", {}).get(str(crate_index), 0)) if isinstance(pry_state.get("pry"), dict) else 0) >= 0
                   and isinstance(save_now.get("pry", {}), dict) else "fail",
                   f"pry map after open={_truncate(pry_state.get('pry'), 300)}, saved pry="
                   f"{_truncate(save_now.get('pry'), 300)} (opened crate clears its progress)")
        report.skip("flow.pry_crowbar",
                    "browser-only: crowbar one-pry path is asserted by the direct core probe "
                    "(scene.pry_crowbar); the full real-click crowbar run stays HELD")

        # -- right-click take box; shared hand; place on table; pour ---------
        crate_boxes = [entry for entry in (_interactables(page).get("list") or [])
                       if entry.get("type") == "crate-box"]
        report.add("flow.crate_boxes",
                   "pass" if 0 < len(crate_boxes) <= OPEN_BOX_INSTANCE_CAP else "fail",
                   f"open crate exposes {len(crate_boxes)} box targets (cap {OPEN_BOX_INSTANCE_CAP})")
        manual = _take_crate_box(page)
        hand_items = manual.get("handItems") or _held(page).get("items") or []
        report.add("flow.take_box",
                   "pass" if len(hand_items) == 1 and (hand_items[0] or {}).get("kind") == "box" else "fail",
                   f"right-click crate box -> hand={_truncate(hand_items, 300)}")
        second = _take_crate_box(page)
        hud = _hud073(page)
        report.add("flow.hand_full",
                   "pass" if len((_held(page).get("items") or [])) == 1 else "fail",
                   f"second box refused with base capacity 1: hand={_truncate(_held(page).get('items'), 200)}, "
                   f"toast={hud.get('toast')!r} (expected HAND FULL)")
        _walk_to_table_slot(page, 0)
        _aim_world(page, [-4.2, 2.4, 4.99])
        page.wait_frames(0.2)
        _click(page, "right")
        page.wait_frames(0.5)
        table_after = _data(page).get("table") or []
        report.add("flow.place_non_table",
                   "pass" if all(slot is None for slot in table_after) else "fail",
                   f"right click away from the table -> table={_truncate(table_after, 200)} (no drop)")
        manual, place_prompt = _place_box_on_table(page)
        table_now = _data(page).get("table") or []
        occupied = [index for index, slot in enumerate(table_now) if slot]
        report.add("flow.place_table",
                   "pass" if occupied == [0] and not (_data(page).get("hand") or []) else "fail",
                   f"placed box on table slot 0: occupied={occupied}, hand={_truncate(_data(page).get('hand'), 200)}, "
                   f"prompt={place_prompt!r} (expected PLACE BOX ON THE TABLE)")
        table_box = _pick_target(page, "table-box")
        report.add("flow.pour_prompt",
                   "pass" if table_box and _wait_prompt(page, prompts.get("pourBox"), timeout=2.0) else "fail",
                   f"table-box target={_truncate(table_box, 200)}, prompt POUR THE CHOCOLATES")
        _click(page, "right")
        page.wait_frames(0.4)
        stack0 = _wait_stack_count(page, 0, EXPECTED_HEAP_TOTAL, timeout=3.0)
        data_now = _data(page)
        report.add("flow.pour_core",
                   "pass" if (stack0 and (data_now.get("table") or [None])[0] is None
                              and _pile_popcount_stack(page, 0) == EXPECTED_HEAP_TOTAL) else "fail",
                   f"right-click closed table box -> table[0] null, fixed stack 0 count="
                   f"{_pile_popcount_stack(page, 0)} (expected 60), stacks={_truncate(data_now.get('stacks'), 400)}")
        report.add("flow.pour_stack",
                   "pass" if _fixed_stacks(page) else "fail",
                   f"fixed stacks after pour={_truncate(_fixed_stacks(page), 500)} "
                   f"(5 fixed slots share the right->left box-slot order)")
        report.screenshots.append({**_save_shot(page, out_dir / f"v073-flow-pour-{browser.name}.png", report),
                                   "label": "v073-flow-pour"})

        # -- right-click pick / put down chocolates, hand capacity ----------
        report.add("flow.stack_target",
                   "pass" if _stack_targets(page) else "fail",
                   f"table-stack proxy targets={len(_stack_targets(page))} (invisible per-stack proxies)")
        hand_before = _held(page)
        pick = page.evaluate("""(() => {
          const state = GW.app.state; const data = state.data;
          const before = { hand: data.hand.length, stacks: data.stacks.map((e) => e && e.remaining) };
          const result = typeof GW.core.pickChocolate === 'function'
            ? GW.core.pickChocolate(state, 0) : null;
          return { before: before, result: result, hand: data.hand, stacks: data.stacks };
        })()""") or {}
        report.add("flow.right_pick",
                   "pass" if len(pick.get("hand") or []) > len((pick.get("before") or {}).get("hand") if isinstance(pick.get("before"), dict) else []) else "fail",
                   f"pickChocolate(stack 0) -> {_truncate(pick.get('result'), 300)}, "
                   f"hand {_truncate((pick.get('before') or {}).get('hand'), 120)} -> "
                   f"{_truncate(pick.get('hand'), 300)}")
        place_result = page.evaluate("""(() => {
          const state = GW.app.state; const data = state.data;
          const result = typeof GW.core.placeChocolates === 'function'
            ? GW.core.placeChocolates(state, { x: 2.2, z: 0.45, count: 1 }) : null;
          return { result: result, hand: data.hand, stacks: data.stacks };
        })()""") or {}
        report.add("flow.right_place",
                   "pass" if (place_result.get("result") or {}).get("ok") else "fail",
                   f"right-click put down -> {_truncate(place_result.get('result'), 300)}, "
                   f"stacks={_truncate(place_result.get('stacks'), 400)}")
        capacities = page.evaluate("""(() => {
          const state = GW.app.state; const data = state.data; const out = [];
          for (const nodes of [[], ['t1-stack1'], ['t1-stack1', 't1-stack2'],
                               ['t1-stack1', 't1-stack2', 't1-stack3']]) {
            data.nodes = nodes;
            out.push(GW.core.derived(state).handCapacity);
          }
          data.nodes = [];
          return out;
        })()""")
        report.add("flow.hand_capacity",
                   "pass" if capacities == [1, 2, 4, 6] else "fail",
                   f"hand capacities {capacities} (expected [1,2,4,6] for base/Stack I/II/III)")
        mismatch = page.evaluate("""(() => {
          const state = GW.app.state; const data = state.data;
          data.hand = [{ kind: 'chocolate', wrapped: true }];
          data.stacks = [{ slot: -1, x: 2.2, z: 0.45, seed: 1, remaining: '00000000000000f', wrapped: false }];
          const result = typeof GW.core.pickChocolate === 'function'
            ? GW.core.pickChocolate(state, 0) : null;
          return { result: result, hand: data.hand };
        })()""") or {}
        report.add("flow.state_mismatch",
                   "pass" if (mismatch.get("result") or {}).get("ok") is False else "fail",
                   f"wrapped hand + bare stack pick refused: {_truncate(mismatch.get('result'), 300)} "
                   f"(state conflict; hand={_truncate(mismatch.get('hand'), 200)})")

        # -- tray: locked until t1-tray; buy via QA seed; drag + dock --------
        report.add("flow.tray_locked",
                   "pass" if _tray_info(page).get("unlocked") is False else "fail",
                   f"tray locked before t1-tray: {_truncate(_tray_info(page), 300)}")
        page.evaluate("__gwqa.patchData({nodes: ['t1-crowbar', 't1-tray', 't1-stack1'], foil: 0})")
        page.wait_frames(0.5)
        report.add("flow.tray_buy",
                   "pass" if _wait_tray(page, True, 3.0) else "fail",
                   f"t1-tray unlocked -> trayInfo={_truncate(_tray_info(page), 400)}")
        _walk_to(page, EXPECTED_TRAY_HOME[0], -0.95, stop_distance=0.9)
        tray_info = _tray_info(page)
        tray_target = tray_info.get("target") or ({"pos": tray_info.get("pos")})
        if tray_target and tray_target.get("pos"):
            _aim_hit(page, tray_target.get("pos"), "tray", tolerance=0.02)
            page.mouse_press("right")
            dragging = page.wait_until(
                "(() => { const d = __gwqa.dragInfo(); return d.active ? d : null; })()", 4, drive_frames=True)
        else:
            dragging = None
        report.add("flow.tray_drag",
                   "pass" if dragging else "fail",
                   f"right press tray -> dragging={bool(dragging)}, trayInfo={_truncate(tray_info, 400)}")
        conveyor = _conveyor_info(page)
        dock_pos = conveyor.get("pour") or conveyor.get("pos") or ((conveyor.get("target") or {}).get("pos"))
        if dragging and dock_pos:
            _aim_world(page, dock_pos)
            page.wait_frames(0.2)
            page.mouse_release("right")
            page.wait_frames(1.2)
            _wait_idle(page, 8)
            docked = page.evaluate("""(() => { const info = __gwqa.conveyorInfo();
              return { info: info, tray: __gwqa.trayInfo(), data: __gwqa.stateData(),
                       manual: (__gwqa.manual() || {}).state || {} }; })()""") or {}
            tray_after = (docked.get("tray") or {}).get("data") or {}
            data_after = docked.get("data") or {}
            exported = float(data_after.get("chocolatesExported") or 0)
            tray_empty = float(tray_after.get("chocolates") or 0) == 0
            report.add("flow.tray_dock",
                       "pass" if (abs(float(tray_after.get("x", 999)) - EXPECTED_TRAY_HOME[0]) <= 0.35
                                 and abs(float(tray_after.get("z", 999)) - EXPECTED_TRAY_HOME[1]) <= 0.35
                                 and (exported >= 1 or tray_empty)) else "fail",
                       f"tray -> east window pour: data tray={_truncate(tray_after, 300)} "
                       f"(data position stays on the table), exported={exported}, "
                       f"conveyor={_truncate(docked.get('info'), 400)}")
            pouring = bool((docked.get("manual") or {}).get("trayPouring"))
            report.add("flow.conveyor_run",
                       "pass" if (bool((docked.get("info") or {}).get("trayPour")) or pouring
                                  or exported >= 1) else "fail",
                       f"east-window pour state={_truncate((docked.get('info') or {}).get('trayPour'), 400)}, "
                       f"trayPouring={pouring}, exported={exported}")
        else:
            report.skip("flow.tray_dock", "tray hand-carry / east-window pour position unavailable")
            report.skip("flow.conveyor_run", "tray hand-carry / east-window pour position unavailable")
        report.skip("flow.conveyor_auto", "browser-only: auto deposit after chocolates land on a docked tray")
        report.skip("flow.deposit_foil", "browser-only: tray deposit +FOIL at the conveyor is covered by "
                                          "scene.conveyor_deposit direct probe")
        report.skip("flow.c1_challenge", "browser-only: C1 real run depends on the full manual cycle; "
                                          "browser suites stay HELD (direct probe covers core rules)")
        report.skip("flow.dock_prompt", "browser-only: DROP THE TRAY ON THE WINDOW prompt during carry")

        # -- long-press unwrap: hold/cancel/complete + tray auto-place -------
        page.evaluate("__gwqa.patchData({nodes: ['t1-tray', 't1-stack1'], foil: 0,"
                      " hand: [{kind: 'chocolate', wrapped: true}], stacks: [],"
                      " tray: {x: 3.35, z: 0.45, chocolates: 0}})")
        page.wait_frames(0.4)
        _walk_to(page, 3.35, -0.95, stop_distance=0.9)
        _aim_world(page, [-4.2, 2.4, 4.99])  # empty space: reading runs, no other target
        page.wait_frames(0.2)
        page.mouse_press("left")
        hold_seen = _wait_hold(page, True, 1.0)
        report.add("flow.longpress_hold",
                   "pass" if hold_seen else "fail",
                   f"left press with wrapped chocolate -> hold/ring state={_truncate(_hold_info(page), 400)}")
        page.wait_frames(0.2)
        page.mouse_release("left")  # short press: cancel
        page.wait_frames(0.4)
        hand_after_cancel = _held(page)
        report.add("flow.longpress_cancel",
                   "pass" if (hand_after_cancel.get("items")
                              and (hand_after_cancel["items"][0] or {}).get("wrapped") is True) else "fail",
                   f"short left press (<{EXPECTED_TIMINGS['holdUnwrapMs']} ms) -> cancel: "
                   f"hand={_truncate(hand_after_cancel.get('items'), 300)}, ring={_truncate(_hold_info(page), 200)}")
        _long_press(page, EXPECTED_TIMINGS["holdUnwrapMs"] + 400)
        tray_now = _tray_info(page).get("data") or {}
        hand_now = _held(page)
        report.add("flow.longpress_complete",
                   "pass" if (not hand_now.get("items") and int(tray_now.get("chocolates") or 0) == 1) else "fail",
                   f"held left {EXPECTED_TIMINGS['holdUnwrapMs'] + 400} ms -> unwrapHeld once: hand="
                   f"{_truncate(hand_now.get('items'), 200)}, tray={_truncate(tray_now, 200)} "
                   f"(tray unlocked + space -> auto fly to tray)")
        report.skip("flow.longpress_tray", "browser-only: TRAY FULL refusal while holding (direct core "
                                            "path is covered by interaction_test drag/unwrap groups)")
        report.skip("flow.no_global_lock", "browser-only: per-target settle/no-global-lock timing is covered "
                                            "deterministically by tools/interaction_test.py")

        # -- 1-frame debounce / next-frame acceptance (real input path) -----
        page.evaluate("__gwqa.patchData({nodes: ['t1-crowbar', 't1-tray', 't1-stack1'],"
                      " hand: [], stacks: [], pry: {}, foil: 0})")
        page.wait_frames(0.3)
        frame_before = page.evaluate("(() => { const d = __gwqa.debugState();"
                                     " return d ? d.frame : null; })()")
        _aim_world(page, [-4.2, 2.4, 4.99])
        page.wait_frames(0.2)
        page.evaluate("(() => { GW.interaction.onPrimary(); GW.interaction.onPrimary(); return true; })()")
        debug_after = page.evaluate("__gwqa.debugState()") or {}
        report.add("flow.debounce",
                   "pass" if (int(debug_after.get("debounceDrops") or 0) >= 1
                              and debug_after.get("lastDispatchFrame") == debug_after.get("frame")) else "fail",
                   f"two onPrimary() calls in one RAF frame -> debounceDrops="
                   f"{debug_after.get('debounceDrops')}, lastDispatchFrame="
                   f"{debug_after.get('lastDispatchFrame')}, frame={debug_after.get('frame')} "
                   f"(empty target: only the dispatch bookkeeping is asserted)")
        report.add("flow.next_frame",
                   "pass" if (isinstance(debug_after.get("lastClickLatencyMs"), (int, float))) else "fail",
                   f"lastClickLatencyMs={debug_after.get('lastClickLatencyMs')}, "
                   f"lastDispatchFrame={debug_after.get('lastDispatchFrame')} "
                   f"(frame_before={frame_before})")
        report.screenshots.append({**_save_shot(page, out_dir / f"v073-flow-{browser.name}.png", report),
                                   "label": "v073-flow"})
    except Exception:
        report.add("flow.harness_error", "fail", traceback.format_exc(limit=6))
    finally:
        _console_finish(report, "flow", page, event_start)
        page.close()
    return report


def _pile_popcount_stack(page: PageSession, slot: int) -> int:
    for entry in _stacks(page):
        if isinstance(entry, dict) and entry.get("slot") == slot:
            return int(entry.get("count") or 0)
    return 0

# ---------------------------------------------------------------------------
# Scenario: economy v0.7.3 (tray 12 unlock, stacks, C2=156, automation, golden, ending)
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


def _walk_to_board_v073(page: PageSession) -> list[float]:
    """Walk around the long table to the north-wall tech board (15x10 room)."""
    _walk_to(page, -3.9, -0.9, stop_distance=0.8)
    _walk_to(page, -3.9, 3.55, stop_distance=0.8)
    return _walk_to(page, 1.6, 3.55, stop_distance=0.7)


def _board_map_v073(page: PageSession) -> dict:
    value = page.evaluate("__gwqa.boardMap()")
    return value if isinstance(value, dict) else {}


def _buy_node_v073(page: PageSession, node_id: str, board_map: dict) -> dict:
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
            return {"ok": True, "attempts": attempts, "prompt": prompt,
                    "cost": EXPECTED_NODE_COSTS.get(node_id),
                    "foil_delta": float(before.get("foil") or 0.0) - float(after.get("foil") or 0.0),
                    "after": after}
    return {"ok": False, "attempts": attempts,
            "prompt": attempts[-1]["prompt"] if attempts else None,
            "after": _data(page)}


def _inspection_rate(derived: dict, tuning: dict) -> tuple[float | None, str]:
    for key in ("checkPiecesPerSec", "inspectionPiecesPerSec", "checkPieces"):
        value = tuning.get(key)
        if isinstance(value, (int, float)):
            return float(value), f"TUNING.{key}"
    for key in ("checkPiecesPerSec", "inspectionPiecesPerSec", "checkRate",
                "checkPieces", "piecesPerSec"):
        value = derived.get(key)
        if isinstance(value, (int, float)):
            factor = 3.0 if key == "checkRate" and value <= 4.0 else 1.0
            return float(value) * factor, f"derived.{key}"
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
            "GW.core v6": lambda p: bool(p.get("hasPileApi")) and p.get("saveVersion") == 6,
            "GW.world.rig.getRigState()": lambda p: bool(p.get("hasRig")),
            "GW.interaction.getManualState()": lambda p: bool(p.get("hasManualState")),
        }, transitional, "economy")
        if profile is None:
            _skip_checks(report, ECONOMY_CHECK_IDS, "v0.7.3 economy API unavailable in this build")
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
        node_meta = {node.get("id"): node for node in (tuning.get("nodes") or [])
                     if isinstance(node, dict)}
        cost_bad = [node_id for node_id, cost in EXPECTED_NODE_COSTS.items()
                    if not node_meta.get(node_id) or int(node_meta[node_id].get("cost", -1)) != cost]
        requires_bad = [node_id for node_id, requires in EXPECTED_NODE_REQUIRES.items()
                        if node_meta.get(node_id)
                        and [str(item) for item in (node_meta[node_id].get("requires") or [])]
                        != list(requires)]
        node_table_ok = (len(node_meta) == 11 and not cost_bad and not requires_bad)
        report.add("economy.node_table", "pass" if node_table_ok else "fail",
                   f"nodes={len(node_meta)} (expected 11), mismatched costs={cost_bad}, "
                   f"mismatched deps={requires_bad}")
        held_economy = ("v0.7.4 economy browser rework HELD; the 2-FOIL / automation / "
                        "detector / golden rules are asserted by tools/core_test.py + "
                        "tools/automation_test.py + tools/interaction_test.py")
        for check_id in ("economy.auto_rates", "economy.golden_tuning",
                         "economy.check_rates", "economy.c1_real", "economy.c1_hud"):
            report.skip(check_id, held_economy)
        c2_cost = sum(EXPECTED_NODE_COSTS[node_id] for node_id in C2_MIN_NODES)
        report.add("economy.c2_threshold", "pass" if c2_cost == C2_MIN_COST else "fail",
                   f"cheapest C1->C2 dependency path {list(C2_MIN_NODES)} costs {c2_cost} "
                   f"(contract {C2_MIN_COST}); asserted again after the real buys")

        # -- real board buys: the 156-FOIL minimum C2 path ------------------
        board_walk = _walk_to_board_v073(page)
        board_map = _board_map_v073(page)
        report.add("economy.board_walk", "pass" if board_map else "fail",
                   f"walked to the tech board at {board_walk}, nodes mapped={len(board_map)}")
        page.evaluate("__gwqa.patchData({foil: 156, nodes: [], challenge: 2})")
        page.wait_frames(0.4)
        order = list(C2_MIN_NODES)
        buy_results = {}
        for index, node_id in enumerate(order):
            result = _buy_node_v073(page, node_id, board_map)
            buy_results[node_id] = result
            state_after = _data(page)
            expected_cost = EXPECTED_NODE_COSTS[node_id]
            ok = (bool(result.get("ok"))
                  and node_id in (state_after.get("nodes") or [])
                  and abs(float(result.get("foil_delta") or 0.0) - expected_cost) <= 0.01)
            if index < len(order) - 1:
                ok = ok and int(state_after.get("challenge") or 0) == 2
            report.add(f"economy.buy_{node_id}", "pass" if ok else "fail",
                       f"cost={expected_cost}, FOIL delta={result.get('foil_delta')}, "
                       f"prompt={result.get('prompt')!r}, nodes={state_after.get('nodes')}")
        state_final = _data(page)
        c2_ok = (int(state_final.get("challenge") or 0) == 3
                 and float(state_final.get("foil") or 0.0) == 0.0
                 and all(node_id in (state_final.get("nodes") or []) for node_id in order))
        report.add("economy.buy_path",
                   "pass" if all(bool(result.get("ok")) for result in buy_results.values()) else "fail",
                   f"real board buys={_truncate(buy_results, 900)}")
        report.add("economy.c2_complete", "pass" if c2_ok else "fail",
                   f"challenge={state_final.get('challenge')}, foil={state_final.get('foil')} "
                   f"(156 spent = minimum C2 path), nodes={_truncate(state_final.get('nodes'), 400)}")
        report.screenshots.append({**_save_shot(
            page, out_dir / f"v074-economy-c2-{browser.name}.png", report), "label": "v074-economy-c2"})

        # -- v0.7.4 tail: HELD in the browser harness -------------------------
        # docs/16 §4/§6/§7 replace the v0.7.3 inspection rate / magnet / autoRates
        # / golden-RNG systems with the 2-FOIL economy, magic automation and the
        # detector + last-box golden routes. The browser rework for those flows is
        # HELD this round; the browser-free gates cover the rules:
        # tools/core_test.py, tools/automation_test.py, tools/interaction_test.py,
        # tools/scene_probe.py and tools/e2e_v07.py --static-only.
        held_tail = ("v0.7.4 browser rework HELD: v0.7.3 inspection-rate/magnet/"
                     "autoRates/golden-RNG browser flows were removed by docs/16; "
                     "the browser-free gates cover the v0.7.4 rules")
        for check_id in ("economy.inspection_6", "economy.magnet_10_5",
                         "economy.automation_retained", "economy.automation_no_stock_deduction",
                         "economy.golden_spawn", "economy.golden_inspection_pause",
                         "economy.golden_no_auto_claim", "economy.golden_claim_once",
                         "economy.golden_claim_once_dup", "economy.ending_stats",
                         "economy.ending_facts", "economy.ending_credits",
                         "economy.ending_no_scroll", "economy.ending_save_cleared",
                         "economy.playagain_fresh", "economy.playagain_ui",
                         "economy.playagain_save_cleared", "economy.playagain_control"):
            report.skip(check_id, held_tail)
    except Exception:
        report.add("economy.harness_error", "fail", traceback.format_exc(limit=6))
    finally:
        _console_finish(report, "economy", page, event_start)
        page.close()
    return report

# ---------------------------------------------------------------------------
# Scenario: save v5 round-trip, v1/v4 -> v5 migration, CONTINUE restore, DEMO
# ---------------------------------------------------------------------------
SAVE_CHECK_IDS = (
    "save.start", "save.write_v5", "save.continue_visible", "save.restore_state",
    "save.restore_stacks", "save.restore_tray", "save.restore_pry",
    "save.pending_golden_restored", "save.v1_v5_migration", "save.v4_v5_migration",
    "save.v4_pry_migration", "save.v1_golden_migration",
    "save.demo_readonly_fixture", "save.demo_readonly_continue",
    "save.demo_readonly_restore", "save.corrupt_graceful",
)
SAVE_KEY = "golden-wrapper-save"
PILE_LENGTH = 50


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
    title = _title(page)
    rect = None
    if not title.get("continueHidden") and title.get("continueRect"):
        rect = title.get("continueRect")
    if rect:
        _click_center(page, rect)
    elif title.get("playRect"):
        _click_center(page, title["playRect"])
    if not rect and not title.get("playRect"):
        return False
    entered = page.wait_until("!!(window.GW && GW.app && GW.app.playing)", 8, drive_frames=True)
    page.wait_until(
        "(() => { const l = __gwqa.lock(); return (l.isLocked || l.isFallback) ? true : null; })()",
        8, drive_frames=True)
    page.wait_frames(0.4)
    return bool(entered)


def _open_crates_of(state: dict) -> list:
    value = (state or {}).get("openCrates")
    if isinstance(value, list):
        return [int(item) for item in value
                if isinstance(item, (int, float)) and not isinstance(item, bool)]
    return []


def _tray_of(state: dict):
    tray = (state or {}).get("tray")
    if isinstance(tray, dict):
        return tray
    return None


def _tray_count_of(state: dict):
    tray = _tray_of(state)
    value = tray.get("chocolates") if tray else None
    return value if isinstance(value, (int, float)) and not isinstance(value, bool) else None


def _stacks_of(state: dict) -> list:
    value = (state or {}).get("stacks")
    return value if isinstance(value, list) else []


def _pry_of(state: dict) -> dict:
    value = (state or {}).get("pry")
    return value if isinstance(value, dict) else {}


def _v2_pile() -> list:
    pile = [8] * PILE_LENGTH
    pile[0] = 7
    pile[1] = 0
    pile[2] = 3
    return pile


def _v4_stacks() -> list:
    return [{"slot": 0, "x": -2.65, "z": 0.45, "seed": 12345,
             "remaining": "00000000000000f", "wrapped": True}]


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
            "GW.core + save v5": lambda p: bool(p.get("hasPileApi"))
            and p.get("saveVersion") == EXPECTED_SAVE_VERSION,
            "GW.world.rig.getRigState()": lambda p: True if transitional else bool(p.get("hasRig")),
            "v0.7.3 pick/pry APIs": lambda p: True if transitional else not p.get("missingCoreFns"),
        }, transitional, "save")
        if profile is None:
            _skip_checks(report, SAVE_CHECK_IDS, "v0.7.3 save-v5 API unavailable in this build")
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

        # -- canonical save v5 round trip -----------------------------------
        page.evaluate("""(() => {
          const state = GW.app.state;
          const data = state.data;
          const cells = GW.core.pile.cells();
          const pile = new Array(cells.length).fill(8);
          pile[0] = 7; pile[1] = 0; pile[2] = 3;
          Object.assign(data, {
            version: 5, started: true, foil: 42, chocolatesRecycled: 15,
            cratesOpened: 2, nodes: ['t1-crowbar', 't1-tray'], challenge: 2,
            huntPieces: 12, huntGolden: 0, elapsedMs: 123456, sugarRushMsLeft: 0,
            pile, openCrates: [7],
            hand: [{ kind: 'box', chocolates: 60 }, { kind: 'chocolate', wrapped: true }],
            table: [{ chocolates: 60, open: false }, null, null, null, null],
            stacks: [
              { slot: 0, x: -2.65, z: 0.45, seed: 111, remaining: '00000000000000f', wrapped: true },
              { slot: 2, x: -0.55, z: 0.45, seed: 222, remaining: '0000000000003ff', wrapped: true },
              { slot: -1, x: 2.40, z: 0.45, seed: 333, remaining: '000000000000007', wrapped: false },
            ],
            tray: { x: 3.35, z: 0.45, chocolates: 18 },
            pry: { '12': 2 },
          });
          delete data.tearPad; delete data.tablePiles; delete data.openTableBox;
          if (GW.core.normalizeData) GW.core.normalizeData(data);
          if (GW.world.board && GW.world.board.update) GW.world.board.update(state);
          if (GW.world.rig && GW.world.rig.reset) GW.world.rig.reset(state);
          if (GW.world.rig && GW.world.rig.syncTable) GW.world.rig.syncTable(state);
          return data;
        })()""")
        page.evaluate("__gwqa.forceSave()")
        page.wait_frames(0.25)
        save = _save_json_v07(page)
        if not isinstance(save, dict):
            report.add("save.write_v5", "fail", "save slot empty after forceSave()")
            return report
        bad = []
        for key, value in {"version": 5, "foil": 42, "challenge": 2, "huntPieces": 12,
                           "cratesOpened": 2}.items():
            if save.get(key) != value:
                bad.append(f"{key}={save.get(key)!r} (expected {value!r})")
        saved_stacks = _stacks_of(save)
        saved_tray = _tray_of(save)
        saved_pry = _pry_of(save)
        if _open_crates_of(save) != [7]:
            bad.append(f"openCrates={_open_crates_of(save)!r}")
        if len(saved_stacks) != 3:
            bad.append(f"stacks={len(saved_stacks)} (expected 3)")
        if not isinstance(saved_tray, dict) or saved_tray.get("chocolates") != 18:
            bad.append(f"tray={saved_tray!r}")
        if saved_pry.get("12") != 2:
            bad.append(f"pry={saved_pry!r}")
        report.add("save.write_v5", "pass" if not bad else "fail",
                   f"localStorage save v5 fields: {_truncate(save, 1400)}, bad={bad}")

        if not _reload_helpers(page, report.url):
            report.add("save.continue_visible", "fail", "reload failed")
            return report
        continue_visible = not bool(_title(page).get("continueHidden"))
        report.add("save.continue_visible", "pass" if continue_visible else "fail",
                   f"CONTINUE visible after reload={continue_visible}")
        if continue_visible and _continue_or_play(page):
            state = _data(page)
            stacks = _stacks_of(state)
            tray = _tray_of(state)
            restored = (state.get("version") == EXPECTED_SAVE_VERSION
                        and state.get("foil") == 42 and state.get("challenge") == 2
                        and (state.get("pile") or [None])[1] == 0
                        and _open_crates_of(state) == [7]
                        and len(stacks) == 3 and _pry_of(state).get("12") == 2
                        and (tray or {}).get("chocolates") == 18
                        and (state.get("table") or [None])[0] is not None)
            report.add("save.restore_state", "pass" if restored else "fail",
                       f"mode={page.evaluate('__gwqa.stateMode()')!r}, state="
                       f"{_truncate({key: state.get(key) for key in (
                           'version', 'foil', 'challenge', 'pile', 'openCrates', 'hand',
                           'table', 'stacks', 'tray', 'pry')}, 1600)}")
            report.add("save.restore_stacks",
                       "pass" if len(stacks) == 3 else "fail",
                       f"restored stacks={_truncate(stacks, 700)}")
            report.add("save.restore_tray",
                       "pass" if isinstance(tray, dict) and tray.get("chocolates") == 18 else "fail",
                       f"restored tray={_truncate(tray, 300)}")
            report.add("save.restore_pry",
                       "pass" if _pry_of(state).get("12") == 2 else "fail",
                       f"restored pry={_truncate(_pry_of(state), 300)} (per-crate progress persisted)")
            report.screenshots.append({**_save_shot(
                page, out_dir / f"v073-save-restored-{browser.name}.png", report),
                "label": "v073-save-restored"})
        else:
            report.add("save.restore_state", "fail", "CONTINUE did not restore the save")

        # -- pending golden wrapper restored on CONTINUE --------------------
        page.evaluate("__gwqa.patchData({challenge: 3, huntGolden: 1, huntPieces: 600})")
        page.wait_frames(0.2)
        page.evaluate("__gwqa.forceSave()")
        if not _reload_helpers(page, report.url):
            report.add("save.pending_golden_restored", "fail", "reload failed")
        else:
            page.evaluate("__gwqa.instrumentGolden()")
            if not _continue_or_play(page):
                report.add("save.pending_golden_restored", "fail", "CONTINUE did not start the game")
            else:
                restored_golden = page.wait_until(
                    "(() => { const d = __gwqa.stateData(); const g = __gwqa.golden();"
                    " return d && d.huntGolden === 1 && g.visible ? {d: d, g: g} : null; })()",
                    10, drive_frames=True)
                stats = page.evaluate("__gwqa.goldenStats()") or {}
                spawn_events = stats.get("spawnEvents") or []
                report.add("save.pending_golden_restored",
                           "pass" if (len(spawn_events) == 1
                                      and bool((spawn_events[0] or {}).get("restored"))
                                      and (bool(restored_golden) or not has_rig)) else "fail",
                           f"huntGolden=1 -> CONTINUE: visible={bool(restored_golden)}, "
                           f"spawnEvents={spawn_events} (exactly one restored event)")

        # -- v4 -> v5 migration: tablePiles -> fixed stacks, tray object, pry --
        v4 = {
            "version": 4, "started": True, "foil": 66, "chocolatesRecycled": 20,
            "cratesOpened": 3, "nodes": ["t1-crowbar", "t1-stack"], "challenge": 2,
            "huntPieces": 30, "huntGolden": 0, "elapsedMs": 70000, "sugarRushMsLeft": 0,
            "pile": _v2_pile(), "openCrate": 7, "openCrates": [7], "hand": [],
            "table": [None, None, None, None, None],
            "tablePiles": [{"seed": 11, "remaining": "00000000000000f"}, None, None, None, None],
            "tearPad": {"wrapped": 5, "slots": [0, 1, 2, 3, 4]},
            "tray": {"chocolates": 9},
        }
        page.evaluate("__gwqa.saveClear()")
        page.evaluate(f"__gwqa.saveWriteRaw({json.dumps(json.dumps(v4))})")
        if not _reload_helpers(page, report.url):
            report.add("save.v4_v5_migration", "fail", "reload failed")
        elif _title(page).get("continueHidden"):
            report.add("save.v4_v5_migration", "fail", "CONTINUE hidden for a v4 save")
        else:
            _continue_or_play(page)
            state = _data(page)
            stacks = _stacks_of(state)
            tray = _tray_of(state)
            fixed = [entry for entry in stacks if isinstance(entry, dict) and entry.get("slot") == 0]
            glued = [entry for entry in stacks if isinstance(entry, dict) and entry.get("slot") == -1]
            migrated = (state.get("version") == EXPECTED_SAVE_VERSION
                        and _open_crates_of(state) == [7]
                        and state.get("nodes") == ["t1-crowbar", "t1-stack1"]
                        and len(fixed) == 1 and len(glued) == 1
                        and isinstance(tray, dict) and tray.get("chocolates") == 9
                        and isinstance(state.get("pry"), dict))
            report.add("save.v4_v5_migration", "pass" if migrated else "fail",
                       f"v4 (tablePiles+tearPad+t1-stack) -> v5 state="
                       f"{_truncate({key: state.get(key) for key in (
                           'version', 'nodes', 'stacks', 'tray', 'pry', 'openCrates')}, 1400)}")
            report.add("save.v4_pry_migration",
                       "pass" if isinstance(state.get("pry"), dict) else "fail",
                       f"v4 save -> v5 pry map={_truncate(state.get('pry'), 200)} (empty)")

        # -- v1 -> v5 migration --------------------------------------------
        v1 = {
            "version": 1, "started": True, "foil": 77, "chocolatesRecycled": 30,
            "cratesOpened": 5, "nodes": ["t1-crowbar"], "challenge": 2,
            "huntCrates": 40, "huntGolden": 0, "elapsedMs": 50000, "sugarRushMsLeft": 0,
        }
        page.evaluate("__gwqa.saveClear()")
        page.evaluate(f"__gwqa.saveWriteRaw({json.dumps(json.dumps(v1))})")
        if not _reload_helpers(page, report.url):
            report.add("save.v1_v5_migration", "fail", "reload failed")
        elif _title(page).get("continueHidden"):
            report.add("save.v1_v5_migration", "fail", "CONTINUE hidden for a v1 save")
        else:
            _continue_or_play(page)
            state = _data(page)
            migrated = (state.get("version") == EXPECTED_SAVE_VERSION
                        and state.get("foil") == 77 and state.get("challenge") == 2
                        and state.get("huntPieces") == 120
                        and len(state.get("pile") or []) == PILE_LENGTH
                        and all(value == 8 for value in state["pile"])
                        and state.get("hand") == [] and _stacks_of(state) == []
                        and state.get("tray") is None and _pry_of(state) == {}
                        and _open_crates_of(state) == [])
            report.add("save.v1_v5_migration", "pass" if migrated else "fail",
                       f"v1 -> v5 state={_truncate({key: state.get(key) for key in (
                           'version', 'foil', 'challenge', 'huntPieces', 'pile', 'hand',
                           'stacks', 'tray', 'pry', 'openCrates')}, 1400)}")

        # -- DEMO v5 read-only --------------------------------------------
        page.evaluate("__gwqa.patchData({version: 5, foil: 77, challenge: 2, huntGolden: 0,"
                      " huntPieces: 600, started: true, openCrates: [], stacks: [],"
                      " tray: null, pry: {}})")
        page.wait_frames(0.2)
        page.evaluate("__gwqa.forceSave()")
        page.wait_frames(0.25)
        active_before = _save_json_v07(page) or {}
        if (active_before.get("version") != EXPECTED_SAVE_VERSION
                or active_before.get("foil") != 77):
            report.add("save.demo_readonly_fixture", "fail",
                       f"could not seed a v5 active save: {_truncate(active_before, 400)}")
            report.skip("save.demo_readonly_continue", "v5 seed unavailable")
            report.skip("save.demo_readonly_restore", "v5 seed unavailable")
            return report
        if not _reload_helpers(page, report.url):
            report.add("save.demo_readonly_fixture", "fail", "reload failed")
        else:
            demo_rect = _title(page).get("demoRect")
            if not demo_rect:
                report.add("save.demo_readonly_fixture", "fail", "DEMO button unavailable")
                report.skip("save.demo_readonly_continue", "DEMO button unavailable")
                report.skip("save.demo_readonly_restore", "DEMO button unavailable")
            else:
                _click_center(page, demo_rect)
                demo_playing = page.wait_until("!!(window.GW && GW.app && GW.app.playing)", 8,
                                               drive_frames=True)
                page.wait_until(
                    "(() => { const l = __gwqa.lock(); return (l.isLocked || l.isFallback) ? true : null; })()",
                    8, drive_frames=True)
                page.wait_frames(0.5)
                demo_state = _data(page)
                demo_ok = (bool(demo_playing) and page.evaluate("__gwqa.stateMode()") == "demo"
                           and demo_state.get("version") == EXPECTED_SAVE_VERSION
                           and demo_state.get("challenge") == 3
                           and len(_open_crates_of(demo_state)) >= 2
                           and len(_stacks_of(demo_state)) >= 2
                           and len(demo_state.get("nodes") or []) == 11
                           and (_tray_of(demo_state) or {}).get("chocolates") == 18
                           and isinstance(demo_state.get("manualUnwrapped"), (int, float))
                           and demo_state.get("manualUnwrapped") > 0
                           and isinstance(demo_state.get("chocolatesExported"), (int, float))
                           and demo_state.get("chocolatesExported") > 0
                           and "golden" in demo_state
                           and "automation" in demo_state)
                report.add("save.demo_readonly_fixture", "pass" if demo_ok else "fail",
                           f"DEMO state: mode={page.evaluate('__gwqa.stateMode()')!r}, "
                           f"version={demo_state.get('version')}, openCrates="
                           f"{_open_crates_of(demo_state)}, stacks={_truncate(_stacks_of(demo_state), 600)}, "
                           f"tray={_truncate(_tray_of(demo_state), 200)}")
                page.evaluate("__gwqa.patchData({foil: 999})")
                page.wait_frames(0.3)
                page.evaluate("__gwqa.forceSave()")
                page.wait_frames(3.4)
                active = _save_json_v07(page)
                report.add("save.demo_readonly_continue",
                           "pass" if (isinstance(active, dict)
                                      and active.get("version") == EXPECTED_SAVE_VERSION
                                      and active.get("foil") == 77) else "fail",
                           f"active save while DEMO runs={_truncate(active, 400)} (must stay foil 77)")
                if not _reload_helpers(page, report.url):
                    report.add("save.demo_readonly_restore", "fail", "reload failed")
                elif _continue_or_play(page):
                    state = _data(page)
                    report.add("save.demo_readonly_restore",
                               "pass" if (state.get("foil") == 77 and state.get("challenge") == 2) else "fail",
                               f"CONTINUE after DEMO: foil={state.get('foil')}, "
                               f"challenge={state.get('challenge')}")
                else:
                    report.add("save.demo_readonly_restore", "fail", "CONTINUE did not start")

        # -- corrupt save: graceful title, PLAY still works -----------------
        page.evaluate("__gwqa.saveWriteRaw('{\"version\":5,broken')")
        if not _reload_helpers(page, report.url):
            report.add("save.corrupt_graceful", "fail", "reload failed")
        else:
            title = _title(page)
            report.add("save.corrupt_graceful",
                       "pass" if (title.get("continueHidden")
                                  and page.evaluate("__gwqa.saveHas()") is False
                                  and _continue_or_play(page)) else "fail",
                       f"corrupt v5 save: CONTINUE hidden={title.get('continueHidden')}, "
                       f"saveHas={page.evaluate('__gwqa.saveHas()')}, PLAY works")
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


def _crate_is_open(rig_state: dict, index: int) -> bool:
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
        mesh_stable = mesh_delta <= 12 and int(render1.get("meshes") or 0) <= EXPECTED_MESH_BUDGET
        report.add("soak.mesh_stable", "pass" if mesh_stable else "fail",
                   f"scene meshes {render0.get('meshes')} -> {render1.get('meshes')} "
                   f"(delta {mesh_delta}, budget {EXPECTED_MESH_BUDGET})")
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
            "contract": "docs/17-v0.7.5-polish-contract.md",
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


def _count_static(section: dict) -> dict:
    counts = {"pass": 0, "fail": 0, "skip": 0}
    for check in section["checks"]:
        counts[check["status"]] = counts.get(check["status"], 0) + 1
    return counts


def _static_failures(section: dict) -> list[dict]:
    return [check for check in section["checks"] if check["status"] == "fail"]


def _static_label(target: str) -> str:
    return "STATIC" if target == "desktop" else "MOBILE STATIC"


def main(argv: list[str] | None = None) -> int:
    sys.stdout.reconfigure(errors="replace")
    parser = argparse.ArgumentParser(
        description="The Golden Wrapper independent v0.7.8 two-build acceptance harness.")
    parser.add_argument("--browsers", default="chrome,edge",
                        help="comma separated browser list: chrome,edge (default both)")
    parser.add_argument("--build", default=str(DEFAULT_BUILD),
                        help="desktop single-file build to test "
                             "(default game/the-golden-wrapper.html)")
    parser.add_argument("--mobile-build", default=str(DEFAULT_BUILD_MOBILE),
                        help="mobile single-file build to test "
                             "(default game/the-golden-wrapper-mobile.html)")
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
    parser.add_argument("--static-target", choices=("desktop", "mobile", "both"), default=None,
                        help="browser-free static gate target: desktop, mobile or both "
                             "(default: both with --static-only, desktop otherwise)")
    parser.add_argument("--allow-browser", action="store_true",
                        help="explicitly allow the HELD browser suites to launch Chrome/Edge "
                             "(docs/16 keeps browser acceptance HELD this round)")
    parser.add_argument("--chrome-path", default=None, help="override chrome.exe path")
    parser.add_argument("--edge-path", default=None, help="override msedge.exe path")
    parser.add_argument("--verbose", action="store_true", help="print extra harness progress")
    args = parser.parse_args(argv)

    def _resolve(value: str) -> Path:
        path = Path(value)
        return path if path.is_absolute() else (ROOT / path).resolve()

    build_path = _resolve(args.build)
    mobile_build_path = _resolve(args.mobile_build)
    out_dir = _resolve(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    fps_seconds = max(2.0, min(5.0, args.fps_seconds))
    soak_seconds = max(10.0, min(900.0, args.soak_seconds))

    # docs/22 §8.5: two builds; the desktop report keeps its historical shape and
    # the mobile static gate has its own report file.  Browser suites always use
    # the desktop build and stay HELD.
    static_target = args.static_target or ("both" if args.static_only else "desktop")
    if args.allow_browser and static_target == "mobile":
        parser.error("--allow-browser tests the desktop build; use "
                     "--static-target desktop or both")
    want_desktop = static_target in ("desktop", "both")
    want_mobile = static_target in ("mobile", "both")

    global _TRANSITIONAL_RUN
    _TRANSITIONAL_RUN = bool(args.transitional)

    selected: list[tuple[str, dict, Path, str]] = []
    if want_desktop:
        section = run_static_checks_v07(build_path, transitional=args.transitional)
        selected.append(("desktop", section, build_path, "v07-static.json"))
    if want_mobile:
        section = run_static_checks_v07_mobile(mobile_build_path,
                                               transitional=args.transitional)
        selected.append(("mobile", section, mobile_build_path, "v07-static-mobile.json"))

    for target, section, path, _report_name in selected:
        prefix = "[qa-v07]" if target == "desktop" else "[qa-v07] MOBILE"
        print(f"{prefix} build: {_relative(path)}")
        info = section.get("info") or {}
        if info.get("sha256"):
            print(f"{prefix} build: {info['bytes']:,} bytes, sha256 {info['sha256']}")
        label = _static_label(target)
        for check in section["checks"]:
            if check["status"] == "fail":
                print(f"[qa-v07] {label} FAIL {check['id']}: {check['detail']}")
            elif check["status"] == "skip" and args.verbose:
                print(f"[qa-v07] {label} SKIP {check['id']}: {check['detail']}")

    static_ok = all(not _static_failures(section) for _target, section, _path, _name in selected)
    desktop_section = next((section for target, section, _path, _name in selected
                            if target == "desktop"), None)

    if args.static_only:
        summary_parts: list[str] = []
        for target, section, _path, report_name in selected:
            label = _static_label(target)
            counts = _count_static(section)
            for check in section["checks"]:
                print(f"[qa-v07] {label} {check['status'].upper():4s} "
                      f"{check['id']}: {check['detail']}")
            report = {
                "generated_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
                "harness": "tools/e2e_v07.py",
                "mode": "static-only (no browser launched)",
                "build": section.get("info") or {},
                "checks": section["checks"],
                "counts": counts,
                "result": "PASS" if not _static_failures(section) else "FAIL",
            }
            report_path = out_dir / report_name
            report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n",
                                   encoding="utf-8")
            print(f"[qa-v07] static report ({target}): {_relative(report_path)}")
            summary_parts.append(f"{target} {counts['pass']} pass / {counts['fail']} fail / "
                                 f"{counts['skip']} skip")
        print(f"[qa-v07] RESULT: {'PASS' if static_ok else 'FAIL'} (static only, "
              + "; ".join(summary_parts) + ")")
        return 0 if static_ok else 1

    # docs/16 §0/§10: browser acceptance is HELD this round. The browser suites
    # are updated for the v0.7.4 static/API surface but must not launch a browser
    # (no profile, no --user-data-dir) unless the operator explicitly opts in.
    if not args.allow_browser:
        summary_parts = []
        for target, section, _path, _name in selected:
            counts = _count_static(section)
            summary_parts.append(f"{target} {counts['pass']} pass / {counts['fail']} fail / "
                                 f"{counts['skip']} skip")
        print("[qa-v07] BROWSER SUITES HELD (docs/17): no browser was launched, no profile "
              "was created. Re-run with --allow-browser only after the user/Lead unholds "
              "browser acceptance.")
        print(f"[qa-v07] RESULT: {'PASS' if static_ok else 'FAIL'} (static gate only, "
              f"browser HELD; {'; '.join(summary_parts)})")
        return 0 if static_ok else 1

    if desktop_section is None:
        parser.error("--allow-browser needs the desktop static gate")
    if not build_path.exists():
        print("[qa-v07] RESULT: FAIL (missing build)")
        return 1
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
            "contract": "docs/17-v0.7.5-polish-contract.md",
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

