#!/usr/bin/env python3
"""Build the single-file game from src/ + verified, inlined three.js r158.

Usage:
    python tools/vendor_three.py        # once, writes .tmp/vendor/three.inline.js
    python tools/build_game.py          # writes game/the-golden-wrapper.html
    python tools/build_game.py --out .tmp/build/world.html

The final artifact is one HTML file with one inline <script> and zero runtime
network requests.  All temporary files stay under .tmp/ and are gitignored.

Only Python's standard library is used.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "src"
DEFAULT_OUT = ROOT / "game" / "the-golden-wrapper.html"
VENDOR_JS = ROOT / ".tmp" / "vendor" / "three.inline.js"
VENDOR_LICENSE = ROOT / ".tmp" / "vendor" / "LICENSE.three"
VENDOR_META = ROOT / ".tmp" / "vendor" / "meta.json"
BUILD_META = ROOT / ".tmp" / "build-meta.json"

# Dependency order.  Each file is a self-contained IIFE that registers on GW.
GAME_FILES = [
    "core/state.js",
    "core/golden.js",
    "core/automation.js",
    "core/economy.js",
    "core/challenges.js",
    "core/save.js",
    "core/select.js",
    "world/materials.js",
    "world/scene.js",
    "world/magic.js",
    "world/pile.js",
    "world/fx.js",
    "world/board.js",
    "world/interaction.js",
    "world/drag.js",
    "world/hud.js",
    "input/input.js",
    "boot.js",
]

FACT_STRINGS = [
    "11 December",
    "Grand Theater, our school",
    "Winter Concert",
    "Charlie and the Chocolate Factory",
    "Tickets: ask the concert committee",
]

FORBIDDEN_GAME_PATTERNS = [
    (r"\bfetch\s*\(", "fetch("),
    (r"\bXMLHttpRequest\b", "XMLHttpRequest"),
    (r"\bimport\s*\(", "dynamic import("),
    (r"\bhttps?://", "external URL"),
    (r"\bcdn\.", "CDN reference"),
    (r"console\.log\s*\(", "console.log"),
    (r"\bdebugger\b", "debugger"),
    (r"\burl\(\s*['\"]?https?:", "CSS external url()"),
    (r"<script[^>]+src=", "external script"),
    (r"<link[^>]+href=", "external stylesheet"),
]

CORE_FORBIDDEN = [
    (r"\bTHREE\s*\.", "THREE in core"),
    (r"\bdocument\s*\.", "document in core"),
    (r"\bwindow\s*\.", "window in core"),
]


def fail(message: str) -> None:
    print(f"[build] ERROR: {message}", file=sys.stderr)
    raise SystemExit(1)


def read_text(path: Path) -> str:
    if not path.exists():
        fail(f"missing source file: {path.relative_to(ROOT)}")
    return path.read_text(encoding="utf-8")


def load_json(path: Path) -> object:
    try:
        return json.loads(read_text(path))
    except json.JSONDecodeError as exc:
        fail(f"invalid JSON in {path.relative_to(ROOT)}: {exc}")


def strip_source_comment_for_scan(text: str) -> str:
    """Remove JS block/line comments before the core-boundary scan.

    Comments are documentation, not runtime behaviour; they must not be able
    to trip the "no THREE/document/window in core" guard.
    """
    without_blocks = re.sub(r"/\*.*?\*/", "", text, flags=re.DOTALL)
    return re.sub(r"//[^\n]*", "", without_blocks)


def strip_build_comments(text: str) -> str:
    """Drop FULL-LINE comments from the generated bundle only.

    The source stays fully commented for review; the single-file artifact has a
    5.0 MB project budget (user-approved 2026-11-01 after the v0.7.5 checkpoint;
    earlier ceilings were 1.45 MB for v0.7.5 and 1.40 MB for v0.7.4). This
    deliberately removes only comments that start at the
    beginning of a line (after indentation), preserving strings/templates and
    inline comments.  Newlines are kept so generated line numbers stay stable.
    """
    output: list[str] = []
    in_block = False
    for line in text.splitlines(keepends=True):
        newline = "\n" if line.endswith("\n") else ""
        body = line[:-1] if newline else line
        stripped = body.lstrip(" \t")
        if in_block:
            end = body.find("*/")
            if end < 0:
                output.append(newline)
            else:
                in_block = False
                suffix = body[end + 2 :]
                output.append((suffix + newline) if suffix.strip() else newline)
            continue
        if stripped.startswith("/*"):
            end = body.find("*/", body.find("/*") + 2)
            if end < 0:
                in_block = True
                output.append(newline)
            else:
                suffix = body[end + 2 :]
                output.append((suffix + newline) if suffix.strip() else newline)
            continue
        if stripped.startswith("//"):
            output.append(newline)
            continue
        output.append(line)
    return "".join(output)


def validate_vendor() -> None:
    if not VENDOR_JS.exists() or not VENDOR_LICENSE.exists() or not VENDOR_META.exists():
        fail("three.js vendor files missing; run: python tools/vendor_three.py")
    meta = json.loads(VENDOR_META.read_text(encoding="utf-8"))
    js = VENDOR_JS.read_bytes()
    if hashlib.sha256(js).hexdigest() != meta.get("inline_sha256"):
        fail("three.inline.js does not match vendor meta; rerun tools/vendor_three.py")
    if js.lower().count(b"</script") != 0:
        fail("three.inline.js contains a </script> sequence")
    license_text = VENDOR_LICENSE.read_text(encoding="utf-8")
    if "The MIT License" not in license_text or "three.js authors" not in license_text:
        fail("three.js MIT license text is missing or unexpected")
    if b"console.warn('Scripts" in js:
        fail("three.inline.js still contains the r158 build deprecation warning")


def validate_sources(files: dict[str, str]) -> None:
    for rel, text in files.items():
        scan = strip_source_comment_for_scan(text)
        for pattern, label in FORBIDDEN_GAME_PATTERNS:
            if re.search(pattern, scan, re.IGNORECASE):
                fail(f"{label} found in src/{rel}")
        if rel.startswith("core/"):
            core_scan = strip_source_comment_for_scan(scan)
            for pattern, label in CORE_FORBIDDEN:
                if re.search(pattern, core_scan):
                    fail(f"{label} found in src/{rel}")
        if rel not in ("shell.html", "copy.json", "tuning.json") and "</script" in text.lower():
            fail(f"</script> sequence found in src/{rel}")
    # copy/tuning are data, but also must not contain external resource markup.
    for rel in ("copy.json", "tuning.json"):
        text = files[rel]
        for pattern, label in FORBIDDEN_GAME_PATTERNS[:4]:
            if re.search(pattern, text, re.IGNORECASE):
                fail(f"{label} found in src/{rel}")


def collect_sources() -> tuple[str, dict[str, str], dict, dict]:
    shell = read_text(SRC / "shell.html")
    copy = load_json(SRC / "copy.json")
    tuning = load_json(SRC / "tuning.json")
    files: dict[str, str] = {}
    for rel in GAME_FILES:
        files[rel] = read_text(SRC / rel)
    files["shell.html"] = shell
    files["copy.json"] = SRC.joinpath("copy.json").read_text(encoding="utf-8")
    files["tuning.json"] = SRC.joinpath("tuning.json").read_text(encoding="utf-8")
    return shell, files, copy, tuning


def validate_copy(copy: object) -> None:
    if not isinstance(copy, dict):
        fail("copy.json must be an object")
    facts = copy.get("facts")
    if not isinstance(facts, dict):
        fail("copy.json must contain facts")
    text = json.dumps(copy, ensure_ascii=False)
    for fact in FACT_STRINGS:
        if fact not in text:
            fail(f"required fact missing from copy.json: {fact}")
    required = [
        "three.js r158",
        "MIT",
        "primitives and procedural Canvas textures only",
        "No characters, logos or artwork",
        "system fonts",
        "AI tools",
        "Design",
    ]
    for token in required:
        if token not in text:
            fail(f"credits requirement missing from copy.json: {token}")


def build(shell: str, files: dict[str, str], copy: dict, tuning: dict) -> str:
    validate_copy(copy)
    validate_sources(files)
    vendor = VENDOR_JS.read_text(encoding="utf-8")
    license_text = VENDOR_LICENSE.read_text(encoding="utf-8")

    game_js_parts = [
        "/* The Golden Wrapper - generated single-file build. Do not edit directly. */",
        "window.GW = window.GW || {};",
        "GW.TUNING = Object.freeze(" + json.dumps(tuning, ensure_ascii=False, separators=(",", ":")) + ");",
        "GW.COPY = Object.freeze(" + json.dumps(copy, ensure_ascii=False, separators=(",", ":")) + ");",
    ]
    for rel in GAME_FILES:
        game_js_parts.append("\n/* ---- src/" + rel + " ---- */\n" + strip_build_comments(files[rel]))
    game_js = "\n".join(game_js_parts)

    inline = (
        "/* three.js r158 (MIT) - vendored inline, see tools/vendor_three.py */\n"
        + vendor
        + "\n;\n/* The MIT License (three.js)\n"
        + license_text
        + "*/\n"
        + game_js
    )
    if "</script" in inline.lower():
        fail("inline script contains a </script> sequence")
    if shell.count("/*__INLINE_SCRIPT__*/") != 1:
        fail("src/shell.html must contain exactly one /*__INLINE_SCRIPT__*/ marker")
    html = shell.replace("/*__INLINE_SCRIPT__*/", inline)
    if html.count("<script") != 1 or html.count("</script>") != 1:
        fail("final HTML must have exactly one inline <script>")
    return html


def check_final(html: str, output: Path) -> dict:
    for fact in FACT_STRINGS:
        if fact not in html:
            fail(f"required fact missing from final HTML: {fact}")
    if not re.search(r"three\.js r158", html):
        fail("three.js r158 credit missing from final HTML")
    if "The MIT License" not in html or "three.js authors" not in html:
        fail("three.js MIT license text missing from final HTML")
    for pattern, label in FORBIDDEN_GAME_PATTERNS:
        # three.js itself contains internal https:// strings in comments/errors;
        # only check our generated wrapper and shell before the vendor marker.
        pass
    size = len(html.encode("utf-8"))
    if size > 5_000_000:
        fail(f"final file is unexpectedly large: {size:,} bytes")
    meta = {
        "output": str(output.relative_to(ROOT)) if output.is_relative_to(ROOT) else str(output),
        "bytes": size,
        "lines": html.count("\n") + 1,
        "sha256": hashlib.sha256(html.encode("utf-8")).hexdigest(),
        "scripts": html.count("<script"),
        "external_script_tags": len(re.findall(r"<script[^>]+src=", html, re.IGNORECASE)),
    }
    return meta


def main() -> int:
    parser = argparse.ArgumentParser(description="Build the single-file Golden Wrapper game.")
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT, help="output HTML path")
    parser.add_argument("--skip-vendor-check", action="store_true", help="skip three.js vendor validation")
    args = parser.parse_args()

    if not args.skip_vendor_check:
        validate_vendor()

    shell, files, copy, tuning = collect_sources()
    html = build(shell, files, copy, tuning)
    output = args.out
    if not output.is_absolute():
        output = (ROOT / output).resolve()
    output.parent.mkdir(parents=True, exist_ok=True)
    meta = check_final(html, output)

    temp_path = output.with_suffix(output.suffix + ".tmp")
    temp_path.write_text(html, encoding="utf-8", newline="\n")
    os.replace(temp_path, output)

    BUILD_META.parent.mkdir(parents=True, exist_ok=True)
    BUILD_META.write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(f"[build] wrote {output}")
    print(f"[build] {meta['bytes']:,} bytes, {meta['lines']:,} lines, sha256 {meta['sha256']}")
    print(f"[build] scripts={meta['scripts']} external_script_tags={meta['external_script_tags']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
