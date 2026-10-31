#!/usr/bin/env python3
"""Audit the built single-file game for copy, licences and packaging rules.

Usage: python tools/check_copy.py [game/the-golden-wrapper.html]

Checks:
  * required concert facts are present verbatim in copy.json and the built HTML
  * required credits tokens are present
  * one inline <script>, no external scripts/stylesheets, no runtime fetch
  * no console.log / debugger / source-map comment
  * no browser code that positions, warps or clamps the OS cursor (the game may
    only hide it with CSS while pointer-locked and read movementX/Y)
  * file size is within the single-file budget
  * copy.json does not invent show time/price/line-up fields
  * v0.7.3 tuning contract: 14 nodes, 50 crates x 8 boxes x 60 chocolates,
    save v5, right-to-left table, tray + east conveyor hatch, no pad/press.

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
# cursor itself.  Pointer Lock may hide/manage the cursor, and the game reads
# movementX/Y, but there must be no absolute-cursor/warp code in the product.
# Comments are stripped before this scan so documentation of the old bug is OK.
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

# Only deterministic, confirmed facts may be displayed.  These patterns catch
# the most common ways an AI might invent show details; they are intentionally
# conservative and are backed by manual review of copy.json.
INVENTED_DETAIL_PATTERNS = [
    (r"\b(?:tickets?|price|admission)\b[^\n]{0,40}[$£€]\s*\d", "invented ticket price"),
    (r"\b\d{1,2}:\d{2}\s*(?:am|pm)\b", "invented show time"),
    (r"\b(?:doors?|show)\s+(?:open|starts?)\s+at\b", "invented show time"),
]


def fail(message: str) -> None:
    print(f"[copy] ERROR: {message}", file=sys.stderr)
    raise SystemExit(1)


def strip_js_comments(text: str) -> str:
    """Remove JS block/line comments before the cursor-control scan.

    The source deliberately documents the old warp bug in comments; the guard
    must only inspect executable code.
    """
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
    if size > 1_250_000:
        fail(f"built HTML is too large for the single-file target: {size:,} bytes")

    # v0.7.3 frozen tuning contract (docs/14).  Values that are deliberately
    # calibrated (gesture timings) are not asserted here; the structural ones are.
    nodes = tuning.get("nodes", [])
    if len(nodes) != 14:
        fail(f"tuning.json must define exactly 14 v0.7.3 tech nodes, found {len(nodes)}")
    node_ids = {node.get("id"): node for node in nodes}
    expected_nodes = {
        "t1-crowbar": (12, "tools", [], 1),
        "t1-tray": (12, "tools", [], 1),
        "t1-stack1": (18, "tools", [], 2),
        "t1-stack2": (45, "tools", ["t1-stack1"], 2),
        "t1-stack3": (90, "tools", ["t1-stack2"], 2),
        "t2-conveyor": (24, "machines", ["t1-crowbar", "t1-tray", "t1-stack1"], 2),
        "t2-winder": (36, "machines", ["t2-conveyor"], 2),
        "t2-chute": (54, "machines", ["t2-winder"], 2),
        "t2-pulley": (51, "machines", ["t2-chute"], 2),
        "t2-secondline": (77, "machines", ["t2-pulley"], 2),
        "t3-magnet": (60, "detectors", [], 3),
        "t3-ratchet": (100, "detectors", ["t3-magnet"], 3),
        "t3-xray": (150, "detectors", ["t3-ratchet"], 3),
        "t3-goldentongs": (240, "detectors", ["t3-xray"], 3),
    }
    for node_id, (cost, column, requires, unlock) in expected_nodes.items():
        node = node_ids.get(node_id)
        if not node:
            fail(f"tuning.json missing node {node_id}")
        if node.get("cost") != cost or node.get("column") != column or node.get("requires") != requires or node.get("unlockChallenge") != unlock:
            fail(f"tuning.json node {node_id} must be cost {cost}/{column}/requires {requires}/unlock {unlock}, found {node!r}")
    c2_min = sum(node_ids[node_id]["cost"] for node_id in ("t1-crowbar", "t1-tray", "t1-stack1", "t2-conveyor", "t2-winder", "t2-chute"))
    if c2_min != 156:
        fail(f"tuning.json C2 minimum must be 156, found {c2_min}")
    pile = tuning.get("pile", {})
    if pile.get("crates") != 50 or pile.get("boxesPerCrate") != 8 or pile.get("chocolatesPerBox") != 60:
        fail("tuning.json pile must be 50 x 8 x 60")
    if pile.get("grid") != [3, 2, 10]:
        fail("tuning.json pile.grid must be [3,2,10]")
    if pile.get("heapLayers") != [6, 6, 6, 6, 6, 6, 6, 6, 6, 6]:
        fail("tuning.json pile.heapLayers must be ten layers of 6 (60)")
    save_cfg = tuning.get("save", {})
    if save_cfg.get("version") != 5 or tuning.get("version") != 5:
        fail(f"tuning.json save.version/version must be 5 (v0.7.3), found {save_cfg.get('version')!r}/{tuning.get('version')!r}")
    tray_cfg = tuning.get("layout", {}).get("table", {}).get("tray", {})
    if tray_cfg.get("capacity") != 24 or round(tray_cfg.get("x", 0), 2) != 3.35 or round(tray_cfg.get("z", 0), 2) != 0.45:
        fail(f"tuning.json layout.table.tray must be (3.35,0.45)/24, found {tray_cfg!r}")
    hand_cfg = tuning.get("layout", {}).get("hand", {})
    if hand_cfg.get("baseCapacity") != 1 or hand_cfg.get("stackBonuses") != [1, 3, 5]:
        fail(f"tuning.json layout.hand must be base 1 + [1,3,5], found {hand_cfg!r}")
    stacks_cfg = tuning.get("layout", {}).get("stacks", {})
    if stacks_cfg.get("maxFree") != 8 or stacks_cfg.get("capacity") != 60:
        fail(f"tuning.json layout.stacks must be maxFree 8/capacity 60, found {stacks_cfg!r}")
    conveyor = tuning.get("layout", {}).get("conveyor", {})
    hatch = conveyor.get("hatch", {})
    if round(conveyor.get("x", 0), 2) != 4.60 or round(conveyor.get("z", 0), 2) != 0.60 or hatch.get("wall") != "east":
        fail(f"tuning.json layout.conveyor must be dock (4.60,0.60) with east hatch, found {conveyor!r}")
    layout = tuning.get("layout", {})
    room = layout.get("room", {})
    if (room.get("width"), room.get("depth"), room.get("height")) != (15.0, 10.0, 5.0):
        fail(f"tuning.json room must be 15x10x5, found {room!r}")
    table = layout.get("table", {})
    if (table.get("length"), table.get("width"), table.get("topY")) != (8.4, 1.6, 0.95):
        fail(f"tuning.json table must be 8.4x1.6x0.95, found {table!r}")
    slots = table.get("boxSlots", [])
    if len(slots) != 5 or [round(slot.get("x", -1), 2) for slot in slots] != [-2.65, -1.60, -0.55, 0.50, 1.55]:
        fail(f"tuning.json table.boxSlots must be 5 at x -2.65/-1.60/-0.55/0.50/1.55, found {slots!r}")
    if layout.get("interact", {}).get("range") != 2.6:
        fail(f"tuning.json layout.interact.range must be 2.6, found {layout.get('interact', {}).get('range')!r}")
    pile_origin = layout.get("pile", {})
    if round(pile_origin.get("origin", {}).get("x", 0), 3) != -5.505 or round(pile_origin.get("origin", {}).get("z", 0), 3) != -3.0:
        fail(f"tuning.json layout.pile.origin must be (-5.505,-3.0) [r=0 front/east], found {pile_origin!r}")
    sizes = {
        "crate": (tuning.get("crate", {}), ("w", "h", "d"), (1.19, 0.74, 0.49)),
        "chocolateBox": (tuning.get("chocolateBox", {}), ("w", "h", "d"), (0.572, 0.35, 0.222)),
        "chocolate": (tuning.get("chocolate", {}), ("w", "h", "d"), (0.18, 0.032, 0.095)),
    }
    for name, (value, keys, expected) in sizes.items():
        found = tuple(round(float(value.get(key, -1)), 3) for key in keys)
        if found != expected:
            fail(f"tuning.json {name} must be {expected}, found {found}")
    timings = tuning.get("timings", {})
    for forbidden in ("actionLockMs", "pressMs", "tongsMergeMs", "peelerMergeMs", "glovesMult"):
        if forbidden in timings:
            fail(f"tuning.json timings.{forbidden} must be removed in v0.7.3")
    for key in ("pryPanelMs", "pryShakeMs", "pourMs", "unwrapMs", "holdUnwrapMs", "takeBoxMs", "placeBoxMs", "eatMs", "conveyorOpenMs"):
        if not isinstance(timings.get(key), (int, float)) or timings.get(key) <= 0:
            fail(f"tuning.json timings.{key} missing/not positive")
    prompt = copy.get("prompt", {})
    for key in ("pourBox", "pickChocolate", "placeChocolate", "holdUnwrap", "unwrapFirst", "dragTray", "dockTray", "depositChocolate", "trayFull", "trayLocked", "pryMore"):
        if key not in prompt:
            fail(f"copy.json prompt.{key} missing (v0.7.3 flow)")
    hud = copy.get("hud", {})
    if "tray" not in hud or "pad" in hud:
        fail("copy.json hud must keep tray and remove pad")
    controls = copy.get("title", {}).get("controls", "")
    if "hold to unwrap" not in controls or "Right-drag tray" not in controls:
        fail("copy.json title.controls must describe hold-to-unwrap and right-drag tray")
    for forbidden_prompt in ("dropPad", "dragChocolate", "press", "padFull", "pressWrapped", "dragTrayToPress"):
        if forbidden_prompt in prompt:
            fail(f"copy.json prompt.{forbidden_prompt} is obsolete in v0.7.3")
    look = tuning.get("layout", {}).get("look", {})
    if look.get("lockGraceMs") != 400:
        fail(f"tuning.json lockGraceMs must be 400, found {look.get('lockGraceMs')!r}")
    for key in ("lockSettleQuietMs", "lockSettleCapMs", "startupLookBudgetMs", "startupLookBudgetRad", "noiseIdleMs", "noisePx"):
        if key not in look:
            fail(f"tuning.json layout.look missing {key}")

    print(f"[copy] OK: {target.relative_to(ROOT) if target.is_relative_to(ROOT) else target}")
    print(f"[copy] {size:,} bytes; 1 inline <script>; facts=5; credits tokens={len(CREDIT_TOKENS)}; cursor-control guards={len(FORBIDDEN_CURSOR_CONTROL)}")
    print(f"[copy] nodes={len(nodes)}; pile=50x8x60; save v5; heap 60/10x6; tray 24; C2 min 156; room 15x10x5; copy keys={len(copy)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
