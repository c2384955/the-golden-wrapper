#!/usr/bin/env python3
"""The Golden Wrapper v0.7.8 mobile touch-input gate (browser-free).

Two independent checks, both required for PASS:

1. Static source scan of the REAL ``src/input/touch.js`` for the frozen
   ``GW.input`` API surface (docs/22 §6.3), the touch-only markers, and the
   forbidden keyboard / mouse / pointer-lock API + event listeners.
2. The Node/DOM-stub harness ``tools/mobile_input_test.js`` (owned by the
   mobile-input task) which loads ``src/input/touch.js`` in Node and exercises
   the joystick / look drag / WORK / USE / multitouch / pause / fullscreen
   behaviour without a browser.

No browser is launched, no profile is created, no real device is contacted.
Only Python's standard library is used.

Usage:
    python tools/mobile_test.py
    python tools/mobile_test.py --node "C:/Program Files/nodejs/node.exe" --verbose
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TOUCH_JS = ROOT / "src" / "input" / "touch.js"
HARNESS_JS = ROOT / "tools" / "mobile_input_test.js"
QA_DIR = ROOT / ".tmp" / "qa"
REPORT_PATH = QA_DIR / "mobile-input.json"

# docs/22 §6.3: the touch layer must expose the SAME GW.input API shape as the
# desktop layer, plus interruptHolds().  Keep in sync with tools/e2e_v07.py.
REQUIRED_INPUT_API = (
    "canControl", "consumeLook", "consumeMove", "consumeSecondaryInterrupt",
    "debugLog", "enterGame", "getActionClickCount", "getDiag", "getHintShown",
    "getLastActionAt", "getLockState", "getTargetId", "init", "isDown",
    "isFallback", "isLocked", "isPending", "isPlaying", "isPrimaryHeld",
    "isRawMode", "isSecondaryHeld", "leaveGame", "onPrimaryCancel",
    "onPrimaryUp", "update", "wasSecondaryInterrupted", "interruptHolds",
)
# docs/22 §6.2/§6.3: touch-only implementation markers the source must contain.
# (The touch-controls layer / rotate prompt live in src/shell-mobile.html and are
# asserted by tools/e2e_v07.py's mobile static gate, not by this JS scan.)
REQUIRED_TOUCH_MARKERS = (
    "GW.input",
    "interruptHolds",
    "pointerType",
    "joystickDeadzone",
    "joystick",
    "joystick-knob",
    "btn-work",
    "btn-use",
    "btn-pause",
    "btn-fullscreen-title",
    "btn-fullscreen-pause",
)
# docs/22 §6.3/§10: no keyboard / mouse / pointer-lock code in the touch layer.
FORBIDDEN_POINTER_API = (
    "requestPointerLock", "pointerLockElement", "exitPointerLock",
)
FORBIDDEN_LISTENER_EVENTS = (
    "keydown", "keyup", "mousedown", "mousemove", "mouseup", "contextmenu",
)
# docs/22 §10: touch coordinates must use event.x/event.y, not the mouse-style
# client/page/offset properties (they trip the desktop cursor-control guards).
FORBIDDEN_COORDINATE_PROPERTIES = (
    "clientX", "clientY", "pageX", "pageY", "offsetX", "offsetY",
)


def strip_js_comments(text: str) -> str:
    """Remove JS block/line comments before the forbidden-token scan."""
    without_blocks = re.sub(r"/\*.*?\*/", "", text, flags=re.DOTALL)
    return re.sub(r"//[^\n]*", "", without_blocks)


def find_node(explicit: str | None) -> str | None:
    if explicit:
        return explicit if Path(explicit).exists() else None
    for name in ("node", "node.exe"):
        found = None
        try:
            found = subprocess.run(["where", name], capture_output=True, text=True,
                                   timeout=10).stdout.strip().splitlines()
        except (OSError, subprocess.SubprocessError):
            found = None
        if found:
            return found[0].strip()
    for candidate in (
        r"C:\Program Files\nodejs\node.exe",
        r"C:\Program Files (x86)\nodejs\node.exe",
    ):
        if Path(candidate).exists():
            return candidate
    return None


def node_version(node: str) -> str:
    try:
        proc = subprocess.run([node, "--version"], capture_output=True, text=True,
                              timeout=30)
        return (proc.stdout or proc.stderr).strip()
    except OSError as error:
        return f"unavailable ({error})"


def check_node_syntax(node: str, path: Path) -> tuple[bool, str]:
    try:
        proc = subprocess.run([node, "--check", str(path)], capture_output=True,
                              text=True, timeout=60, encoding="utf-8", errors="replace")
    except (OSError, subprocess.SubprocessError) as error:
        return False, f"could not run node --check: {error}"
    if proc.returncode == 0:
        return True, f"node --check OK ({path.relative_to(ROOT)})"
    detail = (proc.stderr or proc.stdout or "").strip().splitlines()
    return False, (detail[0] if detail else f"node --check exit {proc.returncode}")


def parse_harness_output(output: str) -> dict:
    """Best-effort parse of the Node harness result + FAIL lines.

    The harness contract is a ``MOBILE TEST PASS n/n`` style result line; the
    parser accepts the FAIL form too (``MOBILE TEST FAIL n/total checks failed``)
    as well as ``pass=N fail=N`` lines and plain FAIL check lines so the wrapper
    does not depend on one exact format.
    """
    parsed = {"pass": None, "fail": None, "result": None, "groups": [],
              "failure_lines": []}
    for line in output.splitlines():
        stripped = line.strip()
        match = re.search(r"MOBILE TEST\s+(PASS|FAIL)\s+(\d+)\s*/\s*(\d+)", stripped,
                          re.IGNORECASE)
        if match:
            status = match.group(1).upper()
            first = int(match.group(2))
            total = int(match.group(3))
            parsed["result"] = status
            if status == "FAIL":
                parsed["fail"] = first
                parsed["pass"] = max(0, total - first)
            else:
                parsed["pass"] = first
                parsed["fail"] = max(0, total - first)
            continue
        match = re.search(r"pass\s*=\s*(\d+)\s+fail\s*=\s*(\d+)", stripped,
                          re.IGNORECASE)
        if match and parsed["pass"] is None:
            parsed["pass"] = int(match.group(1))
            parsed["fail"] = int(match.group(2))
            continue
        match = re.search(r"(\d+)\s*/\s*(\d+)\s+checks?\s+(?:failed|passed)", stripped,
                          re.IGNORECASE)
        if match and parsed["pass"] is None:
            first = int(match.group(1))
            total = int(match.group(2))
            if "fail" in stripped.lower():
                parsed["fail"] = first
                parsed["pass"] = max(0, total - first)
            else:
                parsed["pass"] = first
                parsed["fail"] = max(0, total - first)
            continue
        if stripped.startswith("GROUP "):
            parsed["groups"].append(stripped[len("GROUP "):].strip())
        elif stripped.startswith("FAIL "):
            parsed["failure_lines"].append(stripped[len("FAIL "):].strip())
            head = stripped[len("FAIL "):].strip()
            if " / " in head:
                group = head.split(" / ", 1)[0].strip()
                if group and group not in parsed["groups"]:
                    parsed["groups"].append(group)
    if parsed["result"] is None:
        parsed["result"] = "PASS" if parsed["fail"] in (0, None) else "FAIL"
    return parsed


def run_harness(node: str, verbose: bool) -> dict:
    if not HARNESS_JS.exists():
        print(f"[mobile_test] FAIL node harness: missing {HARNESS_JS.relative_to(ROOT)}")
        print("[mobile_test] the Node touch harness is owned by the mobile-input task; "
              "re-run after tools/mobile_input_test.js lands")
        return {"ok": False, "exit_code": None, "parsed": None,
                "error": f"missing {HARNESS_JS.relative_to(ROOT)}"}
    env = os.environ.copy()
    env["GW_ROOT"] = str(ROOT)
    started = time.monotonic()
    try:
        proc = subprocess.run(
            [node, str(HARNESS_JS)],
            capture_output=True, text=True, encoding="utf-8", errors="replace",
            timeout=300, env=env, cwd=str(ROOT),
        )
    except subprocess.TimeoutExpired:
        print("[mobile_test] FAIL node harness: timed out after 300 s")
        return {"ok": False, "exit_code": None, "parsed": None, "error": "timeout"}
    except OSError as error:
        print(f"[mobile_test] FAIL node harness: could not launch node: {error}")
        return {"ok": False, "exit_code": None, "parsed": None, "error": str(error)}
    elapsed = time.monotonic() - started
    stdout = proc.stdout or ""
    stderr = proc.stderr or ""
    output = stdout + (("\n" if stdout and stderr else "") + stderr)
    print(f"[mobile_test] node harness: {HARNESS_JS.relative_to(ROOT)}")
    if output:
        for line in output.rstrip("\n").splitlines():
            print(f"[mobile_test]   {line}")
    parsed = parse_harness_output(output)
    if verbose:
        print(f"[mobile_test]   harness exit={proc.returncode} elapsed={elapsed:.2f}s "
              f"groups={len(parsed['groups'])}")
    ok = proc.returncode == 0 and not parsed["failure_lines"] \
        and (parsed["fail"] in (None, 0))
    if parsed["pass"] is not None:
        detail = (f"node harness exit={proc.returncode}, {parsed['pass']} pass / "
                  f"{parsed['fail']} fail"
                  + (f", {len(parsed['groups'])} groups" if parsed["groups"] else ""))
    else:
        detail = (f"node harness exit={proc.returncode}"
                  + ("" if ok else " (behaviour checks failed)"))
    if ok:
        print(f"[mobile_test] PASS node harness: {detail}")
    else:
        print(f"[mobile_test] FAIL node harness: {detail}")
        for failure in parsed["failure_lines"][:12]:
            print(f"[mobile_test]        {failure}")
    return {"ok": ok, "exit_code": proc.returncode, "parsed": parsed,
            "elapsed_s": round(elapsed, 2)}


def static_checks(node: str | None) -> list[dict]:
    checks: list[dict] = []

    def add(check_id: str, ok: bool, detail: str) -> None:
        checks.append({"id": check_id, "status": "pass" if ok else "fail",
                       "detail": detail})

    if not TOUCH_JS.exists():
        add("source.touch_js", False, f"missing source file: {TOUCH_JS.relative_to(ROOT)}")
        return checks
    raw = TOUCH_JS.read_text(encoding="utf-8")
    code = strip_js_comments(raw)
    add("source.touch_js", True,
        f"{TOUCH_JS.relative_to(ROOT)} present ({len(raw.splitlines()):,} lines)")
    if node:
        add("source.touch_js_syntax", *check_node_syntax(node, TOUCH_JS))
    else:
        add("source.touch_js_syntax", False, "Node.js not found; cannot run node --check")

    missing_api = [name for name in REQUIRED_INPUT_API
                   if re.search(r"\b" + re.escape(name) + r"\b", code) is None]
    add("source.input_api", not missing_api,
        "full desktop-shaped GW.input API + interruptHolds() present"
        if not missing_api else "missing GW.input API: " + ", ".join(missing_api))

    missing_markers = [marker for marker in REQUIRED_TOUCH_MARKERS if marker not in code]
    add("source.touch_markers", not missing_markers,
        "touch implementation markers present (GW.input/interruptHolds/pointerType/"
        "joystickDeadzone/control ids)"
        if not missing_markers else "missing touch markers: " + ", ".join(missing_markers))

    pointer_hits = [token for token in FORBIDDEN_POINTER_API if token in code]
    add("source.no_pointer_lock", not pointer_hits,
        "no pointer-lock API in src/input/touch.js"
        if not pointer_hits else "pointer-lock API present: " + ", ".join(pointer_hits))

    listener_hits: list[str] = []
    for name in FORBIDDEN_LISTENER_EVENTS:
        if re.search(r"addEventListener\s*\(\s*[\"']" + name + r"[\"']", code):
            listener_hits.append(f"addEventListener({name!r})")
        if re.search(r"\.on" + name + r"\s*=", code):
            listener_hits.append(f"on{name}=")
        if re.search(r"[\"']" + name + r"[\"']", code):
            listener_hits.append(f"{name!r} event reference")
    add("source.no_keyboard_mouse_events", not listener_hits,
        "no keydown/keyup/mousedown/mousemove/mouseup/contextmenu listeners "
        "(touch-only input)"
        if not listener_hits else "keyboard/mouse event code present: "
        + ", ".join(sorted(set(listener_hits))))

    coordinate_hits = [token for token in FORBIDDEN_COORDINATE_PROPERTIES
                       if re.search(r"\b" + token + r"\b", code)]
    add("source.touch_coordinates", not coordinate_hits,
        "touch coordinates use event.x/event.y (no clientX/clientY/pageX/offsetX)"
        if not coordinate_hits else "mouse-style coordinate properties present: "
        + ", ".join(coordinate_hits))
    return checks


def print_checks(checks: list[dict], verbose: bool) -> tuple[int, int]:
    passed = sum(1 for check in checks if check["status"] == "pass")
    failed = len(checks) - passed
    for check in checks:
        if check["status"] == "pass":
            if verbose:
                print(f"[mobile_test] PASS {check['id']}: {check['detail']}")
        else:
            print(f"[mobile_test] FAIL {check['id']}: {check['detail']}")
    return passed, failed


def main(argv: list[str] | None = None) -> int:
    sys.stdout.reconfigure(errors="replace")
    parser = argparse.ArgumentParser(
        description="The Golden Wrapper v0.7.8 mobile touch-input gate "
                    "(src/input/touch.js static scan + Node DOM-stub harness).")
    parser.add_argument("--node", default=None,
                        help="path to the Node executable (default: found on PATH)")
    parser.add_argument("--verbose", action="store_true",
                        help="print every passing check and harness group")
    args = parser.parse_args(argv)

    print("[mobile_test] The Golden Wrapper v0.7.8 mobile touch gate "
          "(no browser, no device)")
    node = find_node(args.node)
    if node:
        print(f"[mobile_test] node: {node_version(node)} ({node})")
    else:
        print("[mobile_test] FAIL node: Node.js not found; install Node or pass --node PATH")
    checks = static_checks(node)
    print_checks(checks, args.verbose)

    harness = {"ok": False, "exit_code": None, "parsed": None}
    if node:
        harness = run_harness(node, args.verbose)
    checks.append({
        "id": "harness.mobile_input_test",
        "status": "pass" if harness["ok"] else "fail",
        "detail": ("tools/mobile_input_test.js behaviour checks PASS"
                   if harness["ok"] else
                   f"tools/mobile_input_test.js failed/missing"
                   + ("" if harness.get("exit_code") is None
                      else f" (node exit {harness['exit_code']})")),
    })

    passed = sum(1 for check in checks if check["status"] == "pass")
    failed = len(checks) - passed
    QA_DIR.mkdir(parents=True, exist_ok=True)
    report = {
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "harness": "tools/mobile_test.py",
        "mode": "browser-free (no browser launched, no real device)",
        "node": node,
        "source": "src/input/touch.js",
        "harness_file": "tools/mobile_input_test.js",
        "checks": checks,
        "counts": {"pass": passed, "fail": failed},
        "result": "PASS" if failed == 0 else "FAIL",
        "node_harness": harness,
    }
    REPORT_PATH.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n",
                           encoding="utf-8")
    print(f"[mobile_test] report: {REPORT_PATH.relative_to(ROOT)}")
    print(f"[mobile_test] RESULT: {'PASS' if failed == 0 else 'FAIL'} "
          f"({passed} pass / {failed} fail)")
    return 0 if failed == 0 else 1


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        print("[mobile_test] interrupted")
        sys.exit(130)
