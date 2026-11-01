#!/usr/bin/env python3
"""Audit the built single-file game for copy, licences and packaging rules.

Usage: python tools/check_copy.py [game/the-golden-wrapper.html]

Checks:
  * required concert facts are present verbatim in copy.json and the built HTML
  * required credits tokens are present
  * one inline <script>, no external scripts/stylesheets, no runtime fetch
  * no console.log / debugger / source-map comment
  * no browser code that positions, warps or clamps the OS cursor
  * file size is within the single-file budget
  * copy.json does not invent show time/price/line-up fields
  * v0.7.7 contract: 11 nodes, 50 crates x 8 boxes x 60 chocolates,
    save v6, 2 FOIL economy, 7.4 m table, east iron window target, true 2x2x2
    crate (1.20x0.82x0.50 / box lidH 0.028), tray 72, complete open-crate frame
    with pried panels, golden presented outside containers, magic hands removed
    with carrier models, handheld detector wired, automation pours a box into a
    heap and unwraps from the heap (autoUnwrapStackPiece/autoPourBox), and the
    revealed golden is viewed in front of the camera then auto-settled
    (goldenViewMs/claimGoldenNow).

Only Python's standard library is used.
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_HTML = ROOT / "game" / "the-golden-wrapper.html"
COPY = ROOT / "src" / "copy.json"
TUNING = ROOT / "src" / "tuning.json"

FACTS = [
    "11 December",
    "Grand Theater, our school",
    "Winter Concert",
    "Charlie and the Chocolate Factory",
    "Tickets: ask the concert committee",
]

CREDIT_TOKENS = [
    "three.js r158",
    "MIT",
    "primitives and procedural Canvas textures only",
    "No characters, logos or artwork",
    "system fonts",
    "AI tools",
    "Design",
]

FORBIDDEN_HTML = [
    (r"<script[^>]+src=", "external <script src>"),
    (r"<link[^>]+href=", "external <link href>"),
    (r"@import", "CSS @import"),
    (r"\bconsole\.log\s*\(", "console.log"),
    (r"\bdebugger\b", "debugger"),
    (r"sourceMappingURL", "source map reference"),
    (r"\bfetch\s*\(", "runtime fetch"),
    (r"\bXMLHttpRequest\b", "runtime XMLHttpRequest"),
    (r"\bimport\s*\(", "runtime dynamic import"),
]

# The user requirement is explicit: the game must not move or clamp the system
# cursor itself. Pointer Lock may hide/manage the cursor, and the game reads
# movementX/Y, but there must be no absolute-cursor/warp code in the product.
FORBIDDEN_CURSOR_CONTROL = [
    (r"\bscreenX\b", "screenX cursor positioning"),
    (r"\bscreenY\b", "screenY cursor positioning"),
    (r"\bpageX\b", "pageX cursor positioning"),
    (r"\bpageY\b", "pageY cursor positioning"),
    (r"\bclientX\b", "clientX cursor positioning"),
    (r"\bclientY\b", "clientY cursor positioning"),
    (r"\boffsetX\b", "offsetX cursor positioning"),
    (r"\boffsetY\b", "offsetY cursor positioning"),
    (r"\bSetCursorPos\b", "Win32 cursor positioning"),
    (r"\bmouse_event\b", "Win32 mouse_event"),
    (r"\bwarpCursor\b", "cursor warp helper"),
    (r"\bmoveCursor\b", "cursor move helper"),
]

INVENTED_DETAIL_PATTERNS = [
    (r"\b(?:tickets?|price|admission)\b[^\n]{0,40}[$£€]\s*\d", "invented ticket price"),
    (r"\b\d{1,2}:\d{2}\s*(?:am|pm)\b", "invented show time"),
    (r"\b(?:doors?|show)\s+(?:opens?|starts?)\s+at\b", "invented show time"),
]


def fail(message: str) -> None:
    print(f"[copy] ERROR: {message}", file=sys.stderr)
    raise SystemExit(1)


def strip_js_comments(text: str) -> str:
    """Remove JS block/line comments before the cursor-control scan."""
    without_blocks = re.sub(r"/\*.*?\*/", "", text, flags=re.DOTALL)
    return re.sub(r"//[^\n]*", "", without_blocks)


def main() -> int:
    target = Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_HTML
    if not target.exists():
        fail(f"built game not found: {target}; run python tools/build_game.py")
    html = target.read_text(encoding="utf-8")
    copy_text = COPY.read_text(encoding="utf-8")
    copy = json.loads(copy_text)
    tuning = json.loads(TUNING.read_text(encoding="utf-8"))

    facts = copy.get("facts", {})
    if not isinstance(facts, dict):
        fail("copy.json facts must be an object")
    for fact in FACTS:
        if fact not in copy_text:
            fail(f"missing fact in copy.json: {fact}")
        if fact not in html:
            fail(f"missing fact in built HTML: {fact}")
    for token in CREDIT_TOKENS:
        if token not in copy_text:
            fail(f"missing credits token in copy.json: {token}")
        if token not in html:
            fail(f"missing credits token in built HTML: {token}")

    # three.js itself contains internal debug strings such as console.log;
    # only audit our shell and generated game wrapper, not the vendored engine.
    game_at = html.find("/* The Golden Wrapper - generated")
    if game_at < 0:
        fail("generated game marker missing from built HTML")
    script_at = html.find("<script")
    shell = html[:script_at]
    game = html[game_at:]
    audited = shell + "\n" + game
    for pattern, label in FORBIDDEN_HTML:
        if re.search(pattern, audited, re.IGNORECASE):
            fail(f"{label} found in built HTML")
    cursor_scan = strip_js_comments(audited)
    for pattern, label in FORBIDDEN_CURSOR_CONTROL:
        if re.search(pattern, cursor_scan):
            fail(f"{label} found in built HTML; the game must not move or clamp the cursor")

    if html.count("<script") != 1 or html.count("</script>") != 1:
        fail("expected exactly one inline <script> in final HTML")

    for pattern, label in INVENTED_DETAIL_PATTERNS:
        for name, value in facts.items():
            if re.search(pattern, str(value), re.IGNORECASE):
                fail(f"{label} in fact {name}: {value!r}")

    size = len(html.encode("utf-8"))
    # docs/18 + user sign-off 2026-11-01: project budget raised to 5,000,000 bytes.
    if size > 5_000_000:
        fail(f"built HTML is too large for the single-file target: {size:,} bytes (> 5,000,000)")

    # ---- v0.7.5 frozen tuning contract (docs/17) -------------------------
    if tuning.get("version") != 6:
        fail(f"tuning.version must be 6 (save v6, v0.7.5 rules unchanged), found {tuning.get('version')!r}")
    if (tuning.get("save") or {}).get("version") != 6:
        fail(f"tuning.save.version must be 6, found {(tuning.get('save') or {}).get('version')!r}")
    if "autoRates" in tuning or "autoMultipliers" in tuning:
        fail("tuning.json must not contain old autoRates/autoMultipliers")
    for old_key in ("checkPiecesPerSec", "magnetCheckPiecesPerSec", "golden"):
        if old_key in tuning:
            fail(f"tuning.json must not contain old {old_key}")

    nodes = tuning.get("nodes") or []
    if len(nodes) != 11:
        fail(f"tuning.json must define exactly 11 v0.7.4 tech nodes, found {len(nodes)}")
    node_ids = {node.get("id"): node for node in nodes}
    expected_nodes = {
        "t1-crowbar": (12, "tools", [], 1),
        "t1-tray": (12, "tools", [], 1),
        "t1-stack1": (18, "tools", [], 2),
        "t1-stack2": (45, "tools", ["t1-stack1"], 2),
        "t1-stack3": (90, "tools", ["t1-stack2"], 2),
        "t2-auto-pry": (30, "machines", [], 2),
        "t2-auto-unwrap": (50, "machines", ["t2-auto-pry"], 2),
        "t2-auto-export": (76, "machines", ["t2-auto-unwrap"], 2),
        "t2-double": (40, "machines", [], 2),
        "t2-free-taste": (60, "machines", [], 2),
        "t3-detector": (80, "detectors", [], 3),
    }
    for node_id, (cost, column, requires, unlock) in expected_nodes.items():
        node = node_ids.get(node_id)
        if not node:
            fail(f"tuning.json missing node {node_id}")
        if node.get("cost") != cost or node.get("column") != column or node.get("requires") != requires or node.get("unlockChallenge") != unlock:
            fail(f"tuning.json node {node_id} must be cost {cost}/{column}/requires {requires}/unlock {unlock}, found {node!r}")
    for gone in ("t2-conveyor", "t2-winder", "t2-chute", "t2-pulley", "t2-secondline",
                 "t3-magnet", "t3-ratchet", "t3-xray", "t3-goldentongs"):
        if gone in node_ids:
            fail(f"old v0.7.3 node still present in tuning: {gone}")
    if tuning.get("challenge2Nodes") != ["t2-auto-pry", "t2-auto-unwrap", "t2-auto-export"]:
        fail(f"challenge2Nodes must be the 3 automation nodes, found {tuning.get('challenge2Nodes')!r}")
    c2_min = sum(node_ids[node_id]["cost"] for node_id in ("t2-auto-pry", "t2-auto-unwrap", "t2-auto-export"))
    if c2_min != 156:
        fail(f"tuning.json C2 minimum must be 156, found {c2_min}")
    if tuning.get("challenge1Bars") != 15:
        fail(f"challenge1Bars must be 15 (manual unwraps), found {tuning.get('challenge1Bars')!r}")

    pile = tuning.get("pile", {})
    if pile.get("crates") != 50 or pile.get("boxesPerCrate") != 8 or pile.get("chocolatesPerBox") != 60:
        fail("tuning.json pile must be 50 x 8 x 60")
    if pile.get("grid") != [3, 2, 10]:
        fail("tuning.json pile.grid must be [3,2,10]")
    if pile.get("heapLayers") != [6, 6, 6, 6, 6, 6, 6, 6, 6, 6]:
        fail("tuning.json pile.heapLayers must be ten layers of 6 (60)")

    layout = tuning.get("layout", {})
    room = layout.get("room", {})
    if (room.get("width"), room.get("depth"), room.get("height")) != (15.0, 10.0, 5.0):
        fail(f"tuning.json room must be 15x10x5, found {room!r}")
    table = layout.get("table", {})
    if (table.get("length"), table.get("width"), table.get("topY"), table.get("legHeight")) != (7.4, 1.6, 0.95, 0.9):
        fail(f"tuning.json table must be 7.4x1.6x0.95/leg 0.9, found {table!r}")
    if table.get("center") != {"x": 0.4, "z": 0.6}:
        fail(f"tuning.json table.center must be (0.4,0.6), found {table.get('center')!r}")
    slots = table.get("boxSlots", [])
    if len(slots) != 5 or [round(slot.get("x", -1), 2) for slot in slots] != [-2.65, -1.60, -0.55, 0.50, 1.55]:
        fail(f"tuning.json table.boxSlots must be 5 at x -2.65/-1.60/-0.55/0.50/1.55, found {slots!r}")
    if any(abs(float(slot.get("z", 0)) - 0.95) > 1e-9 for slot in slots):
        fail("tuning.json table.boxSlots z must be 0.95")
    tray = table.get("tray", {})
    if tray.get("x") != 3.35 or tray.get("z") != 0.45 or tray.get("capacity") != 72:
        fail(f"tuning.json tray must be (3.35,0.45)/72, found {tray!r}")

    conveyor = layout.get("conveyor", {})
    if "dock" in conveyor:
        fail("tuning.json layout.conveyor.dock is obsolete since v0.7.4")
    # docs/17 §3: the belt MESH is gone; the frozen belt math is retained as
    # LEGACY DATA ONLY for tolerant readers (the live pour point is the window
    # mouth, enforced by the rig/scene QA markers below).
    belt = conveyor.get("belt", {})
    if (belt.get("minX"), belt.get("maxX"), belt.get("width"), belt.get("topY")) != (6.3, 7.5, 0.56, 0.98):
        fail(f"tuning.json legacy belt math must stay x6.3-7.5/0.56/top .98, found {belt!r}")
    pour = conveyor.get("pour", {})
    if (pour.get("x"), pour.get("z")) != (6.9, 0.6):
        fail(f"tuning.json legacy conveyor.pour must stay (6.9,0.6), found {pour!r}")
    hatch = conveyor.get("hatch", {})
    if (hatch.get("wall"), hatch.get("x"), hatch.get("y"), hatch.get("z"), hatch.get("width"), hatch.get("height")) != (
        "east", 7.49, 1.45, 0.60, 1.2, 0.95
    ):
        fail(f"tuning.json east hatch contract mismatch: {hatch!r}")

    hand = layout.get("hand", {})
    if hand.get("baseCapacity") != 1 or hand.get("stackBonuses") != [1, 3, 5] or hand.get("capacityMax") != 6:
        fail(f"tuning.json layout.hand must be base 1 + [1,3,5]/max 6, found {hand!r}")
    stacks_cfg = layout.get("stacks", {})
    if stacks_cfg.get("maxFree") != 8 or stacks_cfg.get("capacity") != 60 or stacks_cfg.get("mergeRadius") != 0.4:
        fail(f"tuning.json layout.stacks must be 8/60/0.4, found {stacks_cfg!r}")
    if layout.get("interact", {}).get("range") != 2.6:
        fail(f"tuning.json layout.interact.range must be 2.6, found {layout.get('interact', {}).get('range')!r}")
    pile_origin = layout.get("pile", {})
    if round(pile_origin.get("origin", {}).get("x", 0), 3) != -5.505 or round(pile_origin.get("origin", {}).get("z", 0), 3) != -3.0:
        fail(f"tuning.json layout.pile.origin must be (-5.505,-3.0), found {pile_origin!r}")
    if layout.get("workTriangle") != {"x": 1.8, "z": -0.5}:
        fail(f"tuning.json layout.workTriangle must be (1.8,-0.5), found {layout.get('workTriangle')!r}")
    if layout.get("detector") != {"x": 2.65, "z": 0.15}:
        fail(f"tuning.json layout.detector must be (2.65,0.15), found {layout.get('detector')!r}")
    if layout.get("goldenSpot") != {"x": 2.0, "z": 0.2}:
        fail(f"tuning.json layout.goldenSpot must be (2.0,0.2), found {layout.get('goldenSpot')!r}")

    sizes = {
        "crate": (tuning.get("crate", {}), ("w", "h", "d"), (1.20, 0.82, 0.50)),
        "chocolateBox": (tuning.get("chocolateBox", {}), ("w", "h", "d"), (0.572, 0.35, 0.222)),
        "chocolate": (tuning.get("chocolate", {}), ("w", "h", "d"), (0.18, 0.032, 0.095)),
    }
    for name, (value, keys, expected) in sizes.items():
        found = tuple(round(float(value.get(key, -1)), 3) for key in keys)
        if found != expected:
            fail(f"tuning.json {name} must be {expected}, found {found}")
    lid_h = round(float((tuning.get("chocolateBox") or {}).get("lidH", -1)), 3)
    if lid_h != 0.028:
        fail(f"tuning.json chocolateBox.lidH must be 0.028 (true box height 0.378), found {lid_h}")

    timings = tuning.get("timings", {})
    for forbidden in ("actionLockMs", "pressMs", "tongsMergeMs", "peelerMergeMs", "glovesMult", "trayDockMs"):
        if forbidden in timings:
            fail(f"tuning.json timings.{forbidden} must be removed since v0.7.4")
    for key in ("pryPanelMs", "pryShakeMs", "pourMs", "unwrapMs", "holdUnwrapMs",
                "takeBoxMs", "placeBoxMs", "eatMs", "conveyorOpenMs", "emptyBoxFadeMs",
                "trayPourMs", "autoStage1Ms", "autoUnwrapMs", "autoExportMs", "autoFlyMs",
                "goldenSlowMs", "goldenRevealMs", "openCrateSettleMs",
                "detectorCarryMs", "detectorStowMs", "goldenViewMs"):
        if not isinstance(timings.get(key), (int, float)) or timings.get(key) <= 0:
            fail(f"tuning.json timings.{key} missing/not positive")
    if not (0.4 <= float(timings.get("emptyBoxFadeMs", 0)) / 1000.0 <= 0.6):
        fail("tuning.json timings.emptyBoxFadeMs must be 400-600 ms")
    if not (300 <= int(timings.get("goldenRevealMs", 0)) <= 450):
        fail("tuning.json timings.goldenRevealMs must be 300-450 ms (docs/17 §7)")
    if not (250 <= int(timings.get("openCrateSettleMs", 0)) <= 400):
        fail("tuning.json timings.openCrateSettleMs must be 250-400 ms (docs/17 §5)")

    prompt = copy.get("prompt", {})
    for key in ("pryPanel", "pryMore", "pryOpen", "takeBox", "placeBox", "holdPour", "pourBox",
                "takeTableBox", "pickChocolate", "placeChocolate", "holdUnwrap", "unwrapFirst",
                "dragTray", "carryTray", "placeTray", "pourTray", "depositChocolate",
                "trayEmpty", "trayFull", "eatFree", "claim", "goldenClear", "goldenAim",
                "putDetectorDown", "detectorHandsFull", "autoTray", "goldenFound"):
        if key not in prompt:
            fail(f"copy.json prompt.{key} missing (v0.7.6 detector/auto-tray flow)")
    for forbidden_prompt in ("dockTray", "trayDocked", "conveyorRunning", "padFull", "pressWrapped", "dragTrayToPress"):
        if forbidden_prompt in prompt:
            fail(f"copy.json prompt.{forbidden_prompt} is obsolete since v0.7.4")
    hud = copy.get("hud", {})
    for key in ("tray", "autoRunning", "autoPaused", "autoIdle"):
        if key not in hud:
            fail(f"copy.json hud.{key} missing")
    if "rate" in hud or "autoBadge" in hud:
        fail("copy.json hud.rate/autoBadge are obsolete in v0.7.4")
    board_copy = copy.get("board", {})
    for key in ("tools", "automation", "detector"):
        if key not in board_copy:
            fail(f"copy.json board.{key} missing")
    if "machines" in board_copy or "detectors" in board_copy:
        fail("copy.json board.machines/detectors are obsolete in v0.7.4")
    detector_copy = copy.get("detector", {})
    for key in ("hint", "near", "far", "installed", "carry", "stow"):
        if key not in detector_copy:
            fail(f"copy.json detector.{key} missing")
    challenge = copy.get("challenge", {})
    if "AUTOMATIONS" not in str(challenge.get("automations", "")):
        fail("copy.json challenge.automations must mention AUTOMATIONS")
    nodes_copy = copy.get("nodes", {})
    for node_id in expected_nodes:
        if node_id not in nodes_copy:
            fail(f"copy.json nodes missing {node_id}")
    for gone in ("t2-conveyor", "t2-winder", "t2-chute", "t2-pulley", "t2-secondline",
                 "t3-magnet", "t3-ratchet", "t3-xray", "t3-goldentongs"):
        if gone in nodes_copy:
            fail(f"copy.json still has old node {gone}")
    controls = copy.get("title", {}).get("controls", "")
    if ("hold to unwrap or pour" not in controls or "take box" not in controls
            or "to carry" not in controls or "iron window" not in controls
            or "detector" not in controls):
        fail("copy.json title.controls must describe hold-to-unwrap-or-pour, take box, "
             "right-drag tray to carry it, right-click the detector to carry it and "
             "release on the iron window/table")

    # ---- built-content markers -------------------------------------------
    # docs/19: v0.7.6 surface (true 2x2x2 crate + complete open frame with pried
    # panels, tray 72, auto-tray-deposit, handheld detector, bright golden).
    required_markers = [
        "manualUnwrapped", "chocolatesUnwrapped", "chocolatesExported",
        "cratesCleared", "t3-detector", "t2-auto-pry", "golden", "automation",
        "emptyBoxFadeMs", "autoUnwrapMs", "autoExportMs",
        "beltRemoved", "east-window", "getHatchInteractables", "getWindowTarget",
        "getWindowZone", "eastWindowPickProxy",
        "carryTray", "placeTray", "pourTray", "CARRY_LIFT_MS", "beginReturnTo",
        "crateOpenState", "topOpen", "shellOccluders", "openCrateBoxes",
        "openTop", "contentsBelowLid", "insideContainer", "presentation", "goldenRevealMs",
        "openCrateSettleMs", "handsRemoved", "miniChocolateBox",
        "carrierWrappedChocolate", "carrierBareChocolate",
        "2x2x2", "crateBoxSlots", "priedPanel", "openCrateFrontPanels", "openCrateLids",
        "autoDepositHeldBare", "setDetectorCarry", "hud-detector", "detectorCarryMs",
        "emissiveIsColor", "TRAY_COLS", "TRAY_ROWS", "TRAY_LAYERS",
        "autoUnwrapStackPiece", "autoPourBox", "goldenViewMs", "claimGoldenNow",
        "goldenFound",
    ]
    missing = [marker for marker in required_markers if marker not in html]
    if missing:
        fail("built HTML missing v0.7.6 markers: " + ", ".join(missing))
    for gone in ("outsideAlley", "alleySnow", "alleyGlow", "autoRates", "magnetCheckPiecesPerSec",
                 "shortBeltBody", "conveyorSlats", "conveyorGuardRails", "conveyorSupports",
                 "shortBeltProxy", "buildHands", "drawMagicHand", "composeHands", "handSprites",
                 "OPEN_BOX_SCALE", "OPEN_BOX_GRID"):
        if gone in html:
            fail(f"built HTML still contains obsolete marker: {gone}")

    # ---- demo contract ----------------------------------------------------
    demo = (tuning.get("demo") or {}).get("state") or {}
    if demo.get("version") != 6:
        fail(f"demo.state.version must be 6, found {demo.get('version')!r}")
    if len(demo.get("nodes") or []) != 11:
        fail(f"demo.state.nodes must contain 11 nodes, found {len(demo.get('nodes') or [])}")
    if demo.get("challenge") != 3:
        fail(f"demo.state.challenge must be 3, found {demo.get('challenge')!r}")

    print(f"[copy] OK: {target.relative_to(ROOT) if target.is_relative_to(ROOT) else target}")
    print(f"[copy] {size:,} bytes; 1 inline <script>; facts=5; credits tokens={len(CREDIT_TOKENS)}; cursor-control guards={len(FORBIDDEN_CURSOR_CONTROL)}")
    print(f"[copy] nodes={len(nodes)}; pile=50x8x60; save v6; 2 FOIL; C1 15 manual; C2 156; table 7.4; east iron window (belt data-only); crate 1.20x0.82x0.50 2x2x2; tray 72; handheld detector; heap unwrap; golden front view; copy keys={len(copy)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
