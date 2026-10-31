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
  * v0.7 tuning contract: 14 nodes, 50 crates x 8 boxes x 60 chocolates, save v2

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
    if size > 1_100_000:
        fail(f"built HTML is too large for the single-file target: {size:,} bytes")

    # v0.7 frozen tuning contract (docs/09).  Values that are deliberately
    # calibrated (timings) are not asserted here; the structural ones are.
    nodes = tuning.get("nodes", [])
    if len(nodes) != 14:
        fail(f"tuning.json must define exactly 14 v0.7 tech nodes, found {len(nodes)}")
    node_ids = {node.get("id"): node for node in nodes}
    stack = node_ids.get("t1-stack")
    if not stack or stack.get("cost") != 18 or stack.get("column") != "tools" or stack.get("requires") != ["t1-crowbar"]:
        fail("tuning.json t1-stack must be tools/cost 18/requires t1-crowbar")
    pile = tuning.get("pile", {})
    if pile.get("crates") != 50 or pile.get("boxesPerCrate") != 8 or pile.get("chocolatesPerBox") != 60:
        fail("tuning.json pile must be 50 x 8 x 60")
    if pile.get("grid") != [3, 2, 10]:
        fail("tuning.json pile.grid must be [3,2,10]")
    save_cfg = tuning.get("save", {})
    if save_cfg.get("version") != 3:
        fail(f"tuning.json save.version must be 3 (v0.7.1), found {save_cfg.get('version')!r}")
    tear_pad = tuning.get("layout", {}).get("pad", {})
    if tear_pad.get("capacity") != 12:
        fail(f"tuning.json layout.pad.capacity must be 12, found {tear_pad.get('capacity')!r}")
    pad_pos = tuning.get("layout", {}).get("table", {}).get("tearPad", {})
    if not isinstance(pad_pos, dict) or "x" not in pad_pos or "z" not in pad_pos:
        fail("tuning.json layout.table.tearPad must have x/z")
    tray_cfg = tuning.get("layout", {}).get("tray", {})
    if tray_cfg.get("capacity") != 24:
        fail(f"tuning.json layout.tray.capacity must be 24, found {tray_cfg.get('capacity')!r}")
    prompt = copy.get("prompt", {})
    for key in ("takeWrapped", "takeAndUnwrap", "unwrap", "unwrapLayer", "padFull", "pressWrapped"):
        if key not in prompt:
            fail(f"copy.json prompt.{key} missing (v0.7.1 wrapped flow)")
    if "pad" not in copy.get("hud", {}):
        fail("copy.json hud.pad missing (v0.7.1 tear pad HUD)")
    look = tuning.get("layout", {}).get("look", {})
    if look.get("lockGraceMs") != 400:
        fail(f"tuning.json lockGraceMs must be 400, found {look.get('lockGraceMs')!r}")
    for key in ("lockSettleQuietMs", "lockSettleCapMs", "startupLookBudgetMs", "startupLookBudgetRad", "noiseIdleMs", "noisePx"):
        if key not in look:
            fail(f"tuning.json layout.look missing {key}")

    print(f"[copy] OK: {target.relative_to(ROOT) if target.is_relative_to(ROOT) else target}")
    print(f"[copy] {size:,} bytes; 1 inline <script>; facts=5; credits tokens={len(CREDIT_TOKENS)}; cursor-control guards={len(FORBIDDEN_CURSOR_CONTROL)}")
    print(f"[copy] nodes={len(nodes)}; pile=50x8x60; save v3; tear pad 12/tray 24; copy keys={len(copy)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
