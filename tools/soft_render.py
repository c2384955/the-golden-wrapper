#!/usr/bin/env python3
"""Browser-free software audit renderer for THE GOLDEN WRAPPER (browser HELD).

Renders the REAL game scene without a browser: a Node worker loads the real
three.js r158 build (``.tmp/vendor/three.inline.js``), the real
``src/world/materials.js`` + ``scene.js`` + ``magic.js`` + ``pile.js`` +
``fx.js`` with a Canvas-2D/DOM stub, injects a QA game state, poses a
perspective camera and rasterises the visible scene graph to a PNG with a
software z-buffer and Lambert shading. No Chrome/Edge, no WebGL, no profile,
no network request, no external asset.

This is an AUDIT renderer for inspecting model/animation changes (e.g. the
v0.7.5 polish pass). It is NOT browser acceptance: real browser/manual
acceptance stays HELD exactly as in docs/16. Never launch a browser for it.

What is rasterised
------------------
* THREE.Mesh and THREE.InstancedMesh (instanceMatrix count, instanceColor),
  indexed and non-indexed BufferGeometry, position/normal/uv/color attributes,
  world matrices, per-object visibility, material colour/opacity/vertex colours.
* Canvas-2D textures are *really* painted by the stub (fillRect/paths/gradients/
  text blocks) and sampled through the material map + repeat/offset/wrap, so
  wood/box/tray/label colours read correctly; unknown texture content falls
  back to the material base colour.
* THREE.Sprite billboards, THREE.Points dots and THREE.LineSegments lines are
  drawn approximately (magic motes / glow / snow / trails).
* Simple Lambert shading from the real scene lights (ambient + directional +
  hemisphere, uniform-attenuated point lights), additive blending for glow and
  normal alpha blending for transparency, z-buffer, optionsl SSAA.
* No shadows (the game has no realtime shadows), no fog, no PBR/specular, no
  post-processing, no tone mapping: linear light -> sRGB PNG.
* fillText glyphs use a small 5x7 block font (approximate; text is decoration).

Usage
-----
    python tools/soft_render.py --pose pile
    python tools/soft_render.py --pose table --width 960 --height 540
    python tools/soft_render.py --pose tray,magic --ssaa 2
    python tools/soft_render.py --all
    python tools/soft_render.py --pose magic --qa magic --frames 6
    python tools/soft_render.py --pose pile --camera -2.6,2.2,-1.4 --target -5.4,0.4,-2.9
    python tools/soft_render.py --list-poses

Default output: ``.tmp/soft-render/renders/<pose>__<qa>__<w>x<h>.png`` plus an
aggregate manifest printed as JSON and written to
``.tmp/soft-render/manifest.json``. Everything under ``.tmp/`` stays untracked.
The Node worker lives at ``tools/soft_render_worker.js``; this wrapper only
validates the environment, builds the job JSON and parses the manifest.

Pose presets and QA states
--------------------------
poses: pile (open crate), crate-front, crate-corner, crate-top, table (closed
chocolate box), table-pour (pour animation), tray (tray + bare chocolates),
tray-72 (full 72 tray), tray-pour (tray pour animation), magic (automation
motes/carriers + detector), detector-hand (handheld detector at the camera),
auto-pour (automation pours its box into the fixed heap), auto-heap (automation
unwraps from the poured heap), golden-front/golden (revealed golden viewed in
front of the camera), window (east cargo window/hatch), overview (player-eye
room frame), wall-corner (v0.7.8 plank walls + timber posts/beams/skirting) and
table-under (v0.7.8 steel H-frame table base).
``--all`` renders pile, crate-front, crate-corner, crate-top, table, tray,
tray-72, magic, detector-hand, auto-pour, auto-heap, golden-front, window,
wall-corner, table-under.
qa states: default, open-crate, crate-2x2x2, crate-top, table-box, table-pour,
tray, tray-72, tray-pour, magic, detector-hand, auto-pour, auto-unwrap-heap,
golden-front, golden, window (each pose has a default QA state; ``--qa``
overrides it).

Exit code: 0 when every requested pose rendered and the manifest is complete,
1 otherwise. Requires only Node.js (stdlib) on the Python side.

Do not launch Chrome/Edge or create browser profiles; the audit renderer never
touches window/profile state.
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WORKER = ROOT / "tools" / "soft_render_worker.js"
THREE_JS = ROOT / ".tmp" / "vendor" / "three.inline.js"
TUNING_PATH = ROOT / "src" / "tuning.json"
OUT_ROOT = ROOT / ".tmp" / "soft-render"
MANIFEST_PATH = OUT_ROOT / "manifest.json"
JOB_DIR = OUT_ROOT / "jobs"

REQUIRED_FILES = (
    "src/tuning.json",
    "src/copy.json",
    "src/core/state.js",
    "src/core/golden.js",
    "src/core/automation.js",
    "src/core/economy.js",
    "src/core/challenges.js",
    "src/core/save.js",
    "src/core/select.js",
    "src/world/materials.js",
    "src/world/scene.js",
    "src/world/magic.js",
    "src/world/pile.js",
    "src/world/fx.js",
)

POSE_ALIASES = {
    "pile": "pile",
    "pile-open-crate": "pile",
    "open-crate": "pile",
    "crate": "crate-front",
    "crate-front": "crate-front",
    "crate-side": "crate-corner",
    "crate-corner": "crate-corner",
    "crate-top": "crate-top",
    "table": "table",
    "table-box": "table",
    "chocolate-box": "table",
    "table-pour": "table-pour",
    "pour": "table-pour",
    "tray": "tray",
    "tray-72": "tray-72",
    "tray-pour": "tray-pour",
    "magic": "magic",
    "automation": "magic",
    "magic-automation": "magic",
    "detector-hand": "detector-hand",
    "auto-pour": "auto-pour",
    "auto-pour-box": "auto-pour",
    "auto-heap": "auto-heap",
    "auto-unwrap-heap": "auto-heap",
    "golden-front": "golden-front",
    "golden-view": "golden-front",
    "detector": "detector-hand",
    "golden": "golden",
    "window": "window",
    "east-window": "window",
    "overview": "overview",
    "wall-corner": "wall-corner",
    "wall": "wall-corner",
    "wall-planks": "wall-corner",
    "table-under": "table-under",
    "table-base": "table-under",
    "under-table": "table-under",
}
ALL_POSES = ("pile", "crate-front", "crate-corner", "crate-top", "table", "tray", "tray-72", "magic", "detector-hand", "auto-pour", "auto-heap", "golden-front", "golden", "window", "wall-corner", "table-under")
QA_STATES = (
    "default", "open-crate", "crate-2x2x2", "crate-top", "table-box", "table-pour",
    "tray", "tray-72", "tray-pour", "magic", "detector-hand", "auto-pour",
    "auto-unwrap-heap", "golden-front", "golden", "window",
)


def find_node(explicit: str | None) -> str | None:
    if explicit:
        return explicit if Path(explicit).exists() else None
    for name in ("node", "node.exe"):
        try:
            proc = subprocess.run(["where", name], capture_output=True, text=True, timeout=10)
        except (OSError, subprocess.SubprocessError):
            proc = None
        if proc is not None and proc.returncode == 0:
            for line in (proc.stdout or "").splitlines():
                candidate = line.strip()
                if candidate and Path(candidate).exists():
                    return candidate
    for candidate in (
        r"C:\Program Files\nodejs\node.exe",
        r"C:\Program Files (x86)\nodejs\node.exe",
    ):
        if Path(candidate).exists():
            return candidate
    return None


def node_version(node: str) -> str:
    try:
        proc = subprocess.run([node, "--version"], capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=30)
        return (proc.stdout or proc.stderr).strip()
    except OSError as error:
        return f"unavailable ({error})"


def parse_vector(text: str, label: str) -> list[float]:
    parts = [part.strip() for part in str(text).split(",")]
    if len(parts) != 3:
        raise argparse.ArgumentTypeError(f"{label} must be three comma-separated numbers: x,y,z")
    try:
        return [float(part) for part in parts]
    except ValueError as error:
        raise argparse.ArgumentTypeError(f"{label} must be three numbers: {error}")


def resolve_poses(poses_arg: str, all_flag: bool) -> list[str]:
    if all_flag:
        return list(ALL_POSES)
    names = [part.strip() for part in str(poses_arg or "").split(",") if part.strip()]
    plan: list[str] = []
    for raw in names:
        key = raw.lower()
        if key == "all":
            for name in ALL_POSES:
                if name not in plan:
                    plan.append(name)
            continue
        mapped = POSE_ALIASES.get(key)
        if mapped is None:
            raise SystemExit(
                f"[soft_render] ERROR: unknown pose '{raw}'. Known poses: "
                + ", ".join(sorted(POSE_ALIASES.keys()))
                + " (or 'all')"
            )
        if mapped not in plan:
            plan.append(mapped)
    if not plan:
        plan = ["pile"]
    return plan


def validate_environment() -> list[str]:
    problems: list[str] = []
    if not THREE_JS.exists():
        problems.append(f"missing {THREE_JS.relative_to(ROOT)} (verified three.js vendor build)")
    if not WORKER.exists():
        problems.append(f"missing {WORKER.relative_to(ROOT)}")
    for relative in REQUIRED_FILES:
        if not (ROOT / relative).exists():
            problems.append(f"missing {relative}")
    return problems


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Browser-free software audit renderer for The Golden Wrapper (never launches a browser).",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=(
            "poses: " + ", ".join(ALL_POSES) + " (aliases accepted: pile-open-crate, chocolate-box, automation, ...)\n"
            "qa states: " + ", ".join(QA_STATES) + "\n"
            "examples:\n"
            "  python tools/soft_render.py --pose pile\n"
            "  python tools/soft_render.py --pose table,magic --ssaa 2\n"
            "  python tools/soft_render.py --all --width 960 --height 540\n"
            "  python tools/soft_render.py --pose tray --camera 2.4,1.6,-0.8 --target 3.4,1.0,0.5\n"
            "Browser acceptance stays HELD - this tool renders from the real scene graph only."
        ),
    )
    parser.add_argument("--pose", default="pile", help="comma-separated pose preset(s) or 'all' (default: pile)")
    parser.add_argument("--all", action="store_true", help="render pile, table, tray, magic, golden, window")
    parser.add_argument("--qa", default=None, help="override the QA game state (see --list-poses output)")
    parser.add_argument("--width", type=int, default=1280, help="output width in pixels (default: 1280)")
    parser.add_argument("--height", type=int, default=720, help="output height in pixels (default: 720)")
    parser.add_argument("--ssaa", type=int, default=1, help="supersampling factor 1-4 (default: 1)")
    parser.add_argument("--frames", type=int, default=0, help="extra settling frames after the QA script (default: 0)")
    parser.add_argument("--fov", type=float, default=None, help="vertical field of view in degrees (default: tuning look.fov)")
    parser.add_argument("--camera", default=None, help="custom camera position x,y,z (all requested poses)")
    parser.add_argument("--target", default=None, help="custom camera look-at x,y,z (all requested poses)")
    parser.add_argument("--out-dir", default=str(OUT_ROOT / "renders"), help="PNG output directory (default: .tmp/soft-render/renders)")
    parser.add_argument("--manifest", default=str(MANIFEST_PATH), help="aggregate manifest output path (default: .tmp/soft-render/manifest.json)")
    parser.add_argument("--no-manifest-file", action="store_true", help="do not write the aggregate manifest file")
    parser.add_argument("--background", default="#10151b", help="background colour (default: #10151b)")
    parser.add_argument("--exposure", type=float, default=1.0, help="linear exposure multiplier 0.1-4 (default: 1.0)")
    parser.add_argument("--node", default=None, help="path to the Node executable (default: found on PATH)")
    parser.add_argument("--timeout", type=float, default=900.0, help="worker timeout in seconds (default: 900)")
    parser.add_argument("--quiet", action="store_true", help="do not print the JSON manifest to stdout")
    parser.add_argument("--verbose", action="store_true", help="echo worker stderr/logs to stderr")
    parser.add_argument("--list-poses", action="store_true", help="list pose presets and QA states, then exit")
    args = parser.parse_args(argv)

    if args.list_poses:
        print("pose presets:")
        for name in ("pile", "crate-front", "crate-corner", "crate-top", "table", "table-pour", "tray", "tray-72", "tray-pour", "magic", "detector-hand", "golden", "window", "overview", "wall-corner", "table-under"):
            print(f"  {name}")
        print("aliases: " + ", ".join(sorted(POSE_ALIASES.keys())))
        print("qa states: " + ", ".join(QA_STATES))
        print("all: " + ", ".join(ALL_POSES))
        return 0

    problems = validate_environment()
    if problems:
        for problem in problems:
            print(f"[soft_render] ERROR: {problem}", file=sys.stderr)
        return 1
    node = find_node(args.node)
    if not node:
        print("[soft_render] ERROR: Node.js not found; install Node or pass --node PATH", file=sys.stderr)
        return 1
    if args.width < 16 or args.height < 16:
        print("[soft_render] ERROR: --width/--height must be >= 16", file=sys.stderr)
        return 1
    ssaa = max(1, min(4, int(args.ssaa)))
    camera = parse_vector(args.camera, "--camera") if args.camera else None
    target = parse_vector(args.target, "--target") if args.target else None
    if (camera is None) != (target is None):
        print("[soft_render] ERROR: --camera and --target must be supplied together", file=sys.stderr)
        return 1
    poses = resolve_poses(args.pose, args.all)
    qa_override = None
    if args.qa:
        qa_override = str(args.qa).strip().lower()
        if qa_override not in QA_STATES:
            print(
                f"[soft_render] ERROR: unknown --qa '{args.qa}'. Known: " + ", ".join(QA_STATES),
                file=sys.stderr,
            )
            return 1
    fov = None
    try:
        tuning = json.loads(TUNING_PATH.read_text(encoding="utf-8"))
        fov = float((tuning.get("layout", {}).get("look", {}) or {}).get("fov", 70))
    except (OSError, ValueError):
        tuning = {}
    if args.fov is not None:
        fov = float(args.fov)

    out_dir = Path(args.out_dir)
    if not out_dir.is_absolute():
        out_dir = ROOT / out_dir
    out_dir.mkdir(parents=True, exist_ok=True)
    JOB_DIR.mkdir(parents=True, exist_ok=True)
    job_poses = []
    for name in poses:
        entry = {"name": name}
        if qa_override:
            entry["qa"] = qa_override
        if camera is not None and target is not None:
            entry["camera"] = camera
            entry["target"] = target
        if args.frames:
            entry["frames"] = max(0, int(args.frames))
        job_poses.append(entry)
    job = {
        "root": str(ROOT),
        "outDir": str(out_dir),
        "width": int(args.width),
        "height": int(args.height),
        "ssaa": ssaa,
        "fov": fov,
        "exposure": max(0.1, min(4.0, float(args.exposure))),
        "background": args.background,
        "poses": job_poses,
    }
    stamp = time.strftime("%Y%m%d-%H%M%S")
    job_path = JOB_DIR / f"job-{stamp}.json"
    job_path.write_text(json.dumps(job, indent=2), encoding="utf-8")

    started = time.time()
    worker_cmd = [node, str(WORKER), str(job_path)]
    try:
        proc = subprocess.run(
            worker_cmd,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=float(args.timeout),
            cwd=str(ROOT),
        )
    except subprocess.TimeoutExpired:
        print(f"[soft_render] ERROR: worker timed out after {args.timeout}s", file=sys.stderr)
        return 1
    except OSError as error:
        print(f"[soft_render] ERROR: could not run Node worker: {error}", file=sys.stderr)
        return 1
    elapsed = time.time() - started
    stdout = proc.stdout or ""
    stderr = proc.stderr or ""
    if args.verbose and stderr.strip():
        print("[soft_render] worker stderr:", file=sys.stderr)
        print(stderr.strip(), file=sys.stderr)

    renders: list[dict] = []
    errors: list[str] = []
    done_count = None
    for line in stdout.splitlines():
        if line.startswith("__SOFT_RENDER__ "):
            try:
                renders.append(json.loads(line[len("__SOFT_RENDER__ "):]))
            except json.JSONDecodeError as error:
                errors.append(f"bad manifest line: {error}")
        elif line.startswith("__SOFT_RENDER_ERROR__ "):
            try:
                payload = json.loads(line[len("__SOFT_RENDER_ERROR__ "):])
            except json.JSONDecodeError:
                payload = {"error": line}
            errors.append(str(payload.get("error", payload)))
        elif line.startswith("__SOFT_RENDER_DONE__ "):
            try:
                done_count = int(line[len("__SOFT_RENDER_DONE__ "):].strip())
            except ValueError:
                done_count = None
    if proc.returncode != 0 and not errors:
        errors.append(f"worker exited with code {proc.returncode}")
    if errors and not renders:
        for error in errors:
            print(f"[soft_render] ERROR: {error}", file=sys.stderr)
        if stderr.strip():
            print(stderr.strip()[-4000:], file=sys.stderr)
        return 1
    missing = [entry["name"] for entry in job_poses if entry["name"] not in {render.get("pose") for render in renders}]
    failed = bool(errors) or (done_count is not None and done_count < len(job_poses)) or bool(missing)

    aggregate = {
        "tool": "soft_render",
        "toolVersion": 1,
        "manifestVersion": 1,
        "generatedAt": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "ok": not failed,
        "command": " ".join(worker_cmd),
        "root": str(ROOT),
        "node": node_version(node),
        "worker": str(WORKER.relative_to(ROOT)),
        "width": int(args.width),
        "height": int(args.height),
        "ssaa": ssaa,
        "background": args.background,
        "exposure": max(0.1, min(4.0, float(args.exposure))),
        "outDir": str(out_dir),
        "jobPath": str(job_path),
        "requestedPoses": [entry["name"] for entry in job_poses],
        "renderCount": len(renders),
        "elapsedMs": int(elapsed * 1000),
        "workers": {
            "three": str(THREE_JS.relative_to(ROOT)),
            "worker": proc.returncode,
        },
        "errors": errors + ([f"missing render(s): {', '.join(missing)}"] if missing else []),
        "renders": renders,
    }
    manifest_text = json.dumps(aggregate, indent=2)
    if not args.no_manifest_file:
        manifest_path = Path(args.manifest)
        if not manifest_path.is_absolute():
            manifest_path = ROOT / manifest_path
        manifest_path.parent.mkdir(parents=True, exist_ok=True)
        manifest_path.write_text(manifest_text + "\n", encoding="utf-8")
    if not args.quiet:
        print(manifest_text)
    if failed:
        for error in aggregate["errors"]:
            print(f"[soft_render] ERROR: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
