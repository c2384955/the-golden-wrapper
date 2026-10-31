#!/usr/bin/env python3
"""Balance simulator for THE GOLDEN WRAPPER (pure rules, no game engine).

Reads the single source of truth `src/tuning.json`, models the intended player
loop from the manual First Shift through challenge 1, T1/T2 purchases, challenge
2 and the inspection-mode golden-wrapper hunt, and prints:

  1. the model ASSUMPTIONS (markdown),
  2. per-profile milestone distributions (markdown tables + time buckets),
  3. a GDD acceptance gap analysis (markdown),
  4. the full machine-readable results as a JSON block,
  5. optional cost-scale sensitivity table for M4 calibration (--sweep).

Standard library only (Windows, system Python 3.13: `python tools/balance_sim.py`).
The tool only reads src/tuning.json; it never edits it (Lead owns tuning).

Usage examples
--------------
    python tools/balance_sim.py
    python tools/balance_sim.py --runs 1000 --profiles slow,normal,fast
    python tools/balance_sim.py --eat-policy none
    python tools/balance_sim.py --json-out .tmp/balance-m1.json
    python tools/balance_sim.py --cost-scale 0.25
    python tools/balance_sim.py --machine-scale 0.20 --auto-scale 1.5
    python tools/balance_sim.py --machine-scale 0.20 --guard 220 --check-rate 2.5
    python tools/balance_sim.py --machine-scale 0.16 --guard 220 --golden-p-base 0.0007
    python tools/balance_sim.py --sweep --sweep-column machines

Exit code 0 when the run completed (the pass/fail report is informational; this
tool never fails the build because balance is calibrated in M4).
"""

from __future__ import annotations

import argparse
import datetime as _dt
import json
import math
import random
import statistics
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TUNING_PATH = ROOT / "src" / "tuning.json"

PROFILE_ORDER = ("slow", "normal", "fast")

# Acceptance targets from GDD section 9.4 (all values in milliseconds of in-game time).
TARGETS = {
    "normal_median_min": 200_000,   # 3:20
    "normal_median_max": 220_000,   # 3:40
    "normal_p95_max": 280_000,      # 4:40
    "slow_p95_max": 300_000,        # 5:00
    "fast_median_min": 170_000,     # 2:50
    "run_max": 300_000,             # no run above 5:00
}

# Tech-tree buy order used by the modelled player (GDD section 6.3 progression:
# T1 chain first, then the three machines; gloves are optional and skipped).
PURCHASE_ORDER = (
    "t1-crowbar",
    "t1-tongs",
    "t1-peeler",
    "t2-conveyor",
    "t2-winder",
    "t2-chute",
)

T3_ORDER = ("t3-magnet", "t3-ratchet", "t3-xray", "t3-goldentongs")

BUCKET_EDGES_MS = (
    (0, 180_000, "< 3:00"),
    (180_000, 200_000, "3:00-3:20"),
    (200_000, 220_000, "3:20-3:40"),
    (220_000, 240_000, "3:40-4:00"),
    (240_000, 280_000, "4:00-4:40"),
    (280_000, 300_000, "4:40-5:00"),
    (300_000, 10**12, "> 5:00"),
)


# --------------------------------------------------------------------------- #
# Tuning view
# --------------------------------------------------------------------------- #
class Config:
    """Convenience view over the frozen tuning values the model needs."""

    def __init__(
        self,
        tuning: dict,
        cost_scale: float = 1.0,
        tool_scale: float | None = None,
        machine_scale: float | None = None,
        detector_scale: float | None = None,
        auto_scale: float = 1.0,
        guard: int | None = None,
        check_rate: float | None = None,
        golden_p_base: float | None = None,
    ) -> None:
        self.tuning = tuning
        self.version = tuning.get("version", 0)
        self.crate_bars = int(tuning["crateBars"])
        self.c1_bars = int(tuning["challenge1Bars"])
        self.c1_unlock = int(tuning["challenge1UnlockChallenge"])
        self.c2_unlock = int(tuning["challenge2UnlockChallenge"])
        self.sugar_ms = float(tuning["sugarRushMs"])
        self.sugar_action_mult = float(tuning["sugarActionMult"])
        self.sugar_auto_mult = float(tuning["sugarAutoMult"])
        self.auto_scale = float(auto_scale)
        self.auto_rates = {
            str(k): float(v) * self.auto_scale for k, v in tuning["autoRates"].items()
        }
        self.auto_multipliers = {str(k): float(v) for k, v in tuning["autoMultipliers"].items()}
        self.check_base = float(tuning["checkCratesPerSec"] if check_rate is None else check_rate)
        self.check_rate_override = check_rate
        self.check_magnet = (
            float(tuning["magnetCheckCratesPerSec"]) if check_rate is None else float(check_rate) * 1.75
        )
        self.golden = dict(tuning["golden"])
        self.guard_override = guard
        self.p_base_override = golden_p_base
        if guard is not None:
            self.golden["guard"] = int(guard)
            self.golden["goldenTongsGuard"] = max(1, int(round(int(guard) * 200 / 260)))
        if golden_p_base is not None:
            self.golden["pBase"] = float(golden_p_base)
        self.challenge2_nodes = tuple(tuning["challenge2Nodes"])
        self.timings = dict(tuning["timings"])
        self.sim = dict(tuning["sim"])
        self.cost_scale = float(cost_scale)
        self.column_scales = {
            "tools": float(tool_scale if tool_scale is not None else cost_scale),
            "machines": float(machine_scale if machine_scale is not None else cost_scale),
            "detectors": float(detector_scale if detector_scale is not None else cost_scale),
        }
        self.node_specs: dict[str, dict] = {}
        for node in tuning["nodes"]:
            scaled = dict(node)
            scale = self.column_scales.get(node.get("column"), 1.0)
            scaled["cost"] = max(1, int(round(float(node["cost"]) * scale)))
            self.node_specs[node["id"]] = scaled
        self.drag_ms = float(self.sim.get("dragMs", 900))
        self.anim = {
            "drag": self.drag_ms,
            "press": float(self.timings.get("pressMs", 700)),
            "pry": float(self.timings.get("pryMs", 420)),
            "lift": float(self.timings.get("liftMs", 420)),
            "pick": float(self.timings.get("pickMs", 300)),
            "tear": float(self.timings.get("tearMs", 520)),
            "peel": float(self.timings.get("peelMs", 650)),
            "eat": float(self.timings.get("eatMs", 500)),
            "gloves_mult": float(self.timings.get("glovesMult", 0.6)),
        }

    def scale_summary(self) -> str:
        return (
            "tools x{:.2f}, machines x{:.2f}, detectors x{:.2f}, auto x{:.2f}, "
            "guard {}, inspection {:.2f} crates/s".format(
                self.column_scales["tools"],
                self.column_scales["machines"],
                self.column_scales["detectors"],
                self.auto_scale,
                int(self.golden.get("guard", 260)),
                self.check_base,
            )
        )

    def effective_tuning_summary(self) -> dict:
        return {
            "column_scales": dict(self.column_scales),
            "auto_scale": self.auto_scale,
            "auto_rates": {key: float(value) for key, value in self.auto_rates.items()},
            "guard": int(self.golden.get("guard", 260)),
            "golden_tongs_guard": int(self.golden.get("goldenTongsGuard", 200)),
            "p_base": float(self.golden.get("pBase", 0.004)),
            "check_crates_per_sec": self.check_base,
            "magnet_check_crates_per_sec": self.check_magnet,
        }

    def scaled_costs(self) -> dict[str, int]:
        return {node_id: int(spec["cost"]) for node_id, spec in self.node_specs.items()}

    def cost(self, node_id: str) -> int:
        return int(self.node_specs[node_id]["cost"])

    def requires(self, node_id: str) -> tuple[str, ...]:
        return tuple(self.node_specs[node_id].get("requires") or ())

    def unlock_challenge(self, node_id: str) -> int:
        return int(self.node_specs[node_id].get("unlockChallenge", 1))

    def max_guard(self) -> int:
        return int(self.golden.get("guard", 260))

    def guard_with(self, owned: set[str]) -> int:
        if "t3-goldentongs" in owned:
            return int(self.golden.get("goldenTongsGuard", 200))
        return self.max_guard()


def auto_rate(cfg: Config, owned: set[str]) -> float:
    rate = 0.0
    for node_id, bars_per_s in cfg.auto_rates.items():
        if node_id in owned:
            rate += bars_per_s
    for node_id, multiplier in cfg.auto_multipliers.items():
        if node_id in owned:
            rate *= multiplier
    return rate


def golden_chance(cfg: Config, inspected: int, owned: set[str]) -> float:
    """GDD section 8.2: p(n) = min(pBase * XRayMult * (1 + GrowthMult * n / divisor), cap)."""
    g = cfg.golden
    xray = float(g.get("xrayMult", 2)) if "t3-xray" in owned else 1.0
    growth = float(g.get("ratchetGrowthMult", 1.5)) if "t3-ratchet" in owned else 1.0
    p = float(g["pBase"]) * xray * (1.0 + growth * inspected / float(g["growthDivisor"]))
    return min(p, float(g["cap"]))


# --------------------------------------------------------------------------- #
# Player model helpers
# --------------------------------------------------------------------------- #
def crate_steps(cfg: Config, owned: set[str]) -> list[tuple[float, str]]:
    """Per-crate manual actions as (animation_ms, kind) per GDD section 4.2.

    Base 10 actions -> 9 (crowbar) -> 6 (tongs) -> 4 (peeler); the three
    machines remove their action groups entirely.
    """
    steps: list[tuple[float, str]] = []
    if "t2-conveyor" not in owned:
        steps.append((cfg.anim["drag"], "drag_crate"))
        if "t1-crowbar" in owned:
            steps.append((cfg.anim["pry"] + cfg.anim["lift"], "open"))
        else:
            steps.append((cfg.anim["pry"], "pry"))
            steps.append((cfg.anim["lift"], "lift"))
    if "t2-winder" not in owned:
        if "t1-peeler" in owned:
            steps.append((cfg.anim["peel"], "peel"))
        elif "t1-tongs" in owned:
            steps.extend((cfg.anim["pick"] + cfg.anim["tear"], "pick_tear") for _ in range(3))
        else:
            steps.extend((cfg.anim["pick"], "pick") for _ in range(3))
            steps.extend((cfg.anim["tear"], "tear") for _ in range(3))
    if "t2-chute" not in owned:
        steps.append((cfg.anim["drag"] + cfg.anim["press"], "drag_press"))
    return steps


def insert_eat(steps: list[tuple[float, str]], cfg: Config) -> list[tuple[float, str]]:
    """Eat one chocolate just before the tray is dragged to the press."""
    eat_step = (cfg.anim["eat"], "eat")
    result = list(steps)
    insert_at = len(result)
    for index in range(len(result) - 1, -1, -1):
        if result[index][1] == "drag_press":
            insert_at = index
            break
    result.insert(insert_at, eat_step)
    return result


class Jitter:
    """Per-action human-pace noise, seeded so runs are reproducible."""

    def __init__(self, rng: random.Random, sigma: float = 0.06) -> None:
        self.rng = rng
        self.sigma = sigma

    def __call__(self) -> float:
        value = self.rng.gauss(1.0, self.sigma)
        return min(1.35, max(0.72, value))


def sugar_duration_mult(cfg: Config, now_ms: float, sugar_until_ms: float) -> float:
    return 1.0 / cfg.sugar_action_mult if now_ms < sugar_until_ms else 1.0


def sugar_auto_mult(cfg: Config, now_ms: float, sugar_until_ms: float) -> float:
    return cfg.sugar_auto_mult if now_ms < sugar_until_ms else 1.0


# --------------------------------------------------------------------------- #
# Simulation
# --------------------------------------------------------------------------- #
def simulate_run(
    cfg: Config,
    profile: dict,
    rng: random.Random,
    eat_policy: str = "early",
) -> dict:
    """One full run.  Returns milestone times (ms, from first action) and stats."""
    jitter = Jitter(rng)
    interval = float(profile["actionIntervalMs"])
    aim = float(profile["aimMs"])
    trip = float(profile["purchaseTripMs"])
    gloves = False  # optional node deliberately not purchased by the model
    max_manual_ms = 2_400_000.0

    elapsed = 0.0
    foil = 0.0
    recycled = 0.0
    crates = 0
    challenge = 1
    owned: set[str] = set()
    sugar_until = -1.0
    ate = False
    purchases: dict[str, float] = {}
    milestones: dict[str, float | None] = {"c1_ms": None, "c2_ms": None}
    manual_crates = 0

    while challenge < 3 and elapsed < max_manual_ms:
        steps = crate_steps(cfg, owned)
        recycled_this_crate = cfg.crate_bars
        if eat_policy == "early" and not ate and challenge == 1:
            steps = insert_eat(steps, cfg)
            recycled_this_crate -= 1

        crate_start = elapsed
        elapsed += aim * jitter()  # find/aim at the crate once per cycle
        for anim_ms, kind in steps:
            duration = (interval + anim_ms) * sugar_duration_mult(cfg, elapsed, sugar_until)
            duration *= jitter()
            elapsed += duration
            if kind == "eat":
                ate = True
                sugar_until = elapsed + cfg.sugar_ms

        # Passive production accrues over the whole crate cycle.
        rate = auto_rate(cfg, owned) * sugar_auto_mult(cfg, crate_start, sugar_until)
        foil += rate * (elapsed - crate_start) / 1000.0
        foil += recycled_this_crate
        recycled += recycled_this_crate
        crates += 1
        manual_crates += 1

        if challenge == 1 and recycled >= cfg.c1_bars:
            challenge = cfg.c1_unlock
            milestones["c1_ms"] = elapsed

        # One trip to the board may install every node the player can afford.
        while challenge < 3:
            available = foil
            batch: list[str] = []
            tentative = set(owned)
            for node_id in PURCHASE_ORDER:
                if node_id in tentative:
                    continue
                if challenge < cfg.unlock_challenge(node_id):
                    continue
                if any(req not in tentative for req in cfg.requires(node_id)):
                    continue
                cost = cfg.cost(node_id)
                if available >= cost - 1e-9:
                    available -= cost
                    batch.append(node_id)
                    tentative.add(node_id)
            if not batch:
                break
            trip_start = elapsed
            elapsed += trip * jitter()
            rate = auto_rate(cfg, owned) * sugar_auto_mult(cfg, trip_start, sugar_until)
            foil += rate * (elapsed - trip_start) / 1000.0
            for node_id in batch:
                foil -= cfg.cost(node_id)
                owned.add(node_id)
                purchases[node_id] = elapsed
                if node_id == "t1-gloves":
                    gloves = True
            if challenge == 2 and all(node in owned for node in cfg.challenge2_nodes):
                challenge = cfg.c2_unlock
                milestones["c2_ms"] = elapsed
                break

    if challenge < 3 or milestones["c1_ms"] is None or milestones["c2_ms"] is None:
        return {
            "completed": False,
            "total_ms": None,
            "c1_ms": milestones["c1_ms"],
            "c2_ms": milestones["c2_ms"],
            "golden_spawn_ms": None,
            "hunt_crates": None,
            "purchases": purchases,
            "foil_at_c2": foil,
            "detectors": [],
        }

    c2_ms = float(milestones["c2_ms"])
    hunt = simulate_hunt(cfg, profile, rng, foil, owned)

    return {
        "completed": True,
        "c1_ms": float(milestones["c1_ms"]),
        "c2_ms": c2_ms,
        "golden_spawn_ms": hunt["spawn_ms"],
        "total_ms": c2_ms + hunt["total_hunt_ms"],
        "hunt_crates": hunt["hunt_crates"],
        "purchases": purchases,
        "foil_at_c2": foil,
        "detectors": hunt["detectors"],
        "manual_crates": manual_crates,
    }


def simulate_hunt(
    cfg: Config,
    profile: dict,
    rng: random.Random,
    foil_at_c2: float,
    owned_at_c2: set[str],
) -> dict:
    """Inspection mode: crates flow at the check rate until the golden spawns."""
    jitter = Jitter(rng)
    check_rate = cfg.check_magnet if "t3-magnet" in owned_at_c2 else cfg.check_base
    owned = set(owned_at_c2)
    foil = float(foil_at_c2)
    detectors: list[str] = []
    player_busy_until = 0.0
    hunt_ms = 0.0
    inspected = 0
    spawn_ms = None
    max_hunt_ms = 900_000.0

    while hunt_ms < max_hunt_ms:
        # Buy the next affordable detector; the automatic line keeps running.
        for node_id in T3_ORDER:
            if node_id in owned:
                continue
            if any(req not in owned for req in cfg.requires(node_id)):
                break
            cost = cfg.cost(node_id)
            if foil >= cost - 1e-9:
                foil -= cost
                owned.add(node_id)
                detectors.append(node_id)
                player_busy_until = hunt_ms + float(profile["purchaseTripMs"])
                if node_id == "t3-magnet":
                    check_rate = cfg.check_magnet
            break

        # The automatic line is capped in inspection mode (GDD section 8.2): every
        # crate delivers exactly crateBars bars at the crate cadence.
        crate_ms = 1000.0 / check_rate
        hunt_ms += crate_ms * jitter()
        inspected += 1
        foil += cfg.crate_bars

        guard = cfg.guard_with(owned)
        if inspected >= guard or rng.random() < golden_chance(cfg, inspected, owned):
            spawn_ms = hunt_ms
            break

    if spawn_ms is None:
        spawn_ms = hunt_ms

    # The player has to notice the golden gleam, aim and click it.  A shopping
    # trip that started before the spawn delays the claim.
    claim_overhead_ms = 600.0 + float(profile["aimMs"]) * 1.5
    if player_busy_until > spawn_ms:
        claim_overhead_ms += player_busy_until - spawn_ms

    return {
        "spawn_ms": spawn_ms,
        "hunt_ms": hunt_ms,
        "hunt_crates": inspected,
        "detectors": detectors,
        "total_hunt_ms": hunt_ms + claim_overhead_ms,
        "claim_overhead_ms": claim_overhead_ms,
    }


# --------------------------------------------------------------------------- #
# Aggregation / reporting
# --------------------------------------------------------------------------- #
def percentile(values: list[float], pct: float) -> float | None:
    if not values:
        return None
    ordered = sorted(values)
    if len(ordered) == 1:
        return ordered[0]
    position = (len(ordered) - 1) * (pct / 100.0)
    lower = int(math.floor(position))
    upper = int(math.ceil(position))
    if lower == upper:
        return ordered[lower]
    weight = position - lower
    return ordered[lower] * (1 - weight) + ordered[upper] * weight


def fmt_ms(ms: float | None) -> str:
    if ms is None:
        return "-"
    total = int(round(ms / 1000.0))
    return f"{total // 60}:{total % 60:02d}"


def fmt_sec(ms: float | None) -> str:
    if ms is None:
        return "-"
    return f"{ms / 1000.0:.1f}s"


def summarize_profile(runs: list[dict]) -> dict:
    completed = [run for run in runs if run["completed"]]
    total = [run["total_ms"] for run in completed]
    c1 = [run["c1_ms"] for run in completed]
    c2 = [run["c2_ms"] for run in completed]
    spawn = [run["c2_ms"] + run["golden_spawn_ms"] for run in completed]
    hunt_crates = [run["hunt_crates"] for run in completed]
    detector_counts = [len(run.get("detectors") or []) for run in completed]

    def distribution(values: list[float]) -> dict:
        if not values:
            return {"count": 0, "p05": None, "p25": None, "p50": None, "p75": None, "p95": None, "mean": None, "max": None}
        return {
            "count": len(values),
            "p05": percentile(values, 5),
            "p25": percentile(values, 25),
            "p50": percentile(values, 50),
            "p75": percentile(values, 75),
            "p95": percentile(values, 95),
            "mean": statistics.fmean(values),
            "max": max(values),
        }

    buckets = []
    for low, high, label in BUCKET_EDGES_MS:
        count = sum(1 for value in total if low <= value < high)
        buckets.append(
            {
                "label": label,
                "low_ms": low,
                "high_ms": None if high >= 10**11 else high,
                "count": count,
                "share": (count / len(total)) if total else 0.0,
            }
        )

    return {
        "runs": len(runs),
        "completed": len(completed),
        "completion_rate": (len(completed) / len(runs)) if runs else 0.0,
        "c1_ms": distribution(c1),
        "c2_ms": distribution(c2),
        "golden_spawn_ms": distribution(spawn),
        "total_ms": distribution(total),
        "hunt_crates": distribution([float(value) for value in hunt_crates]),
        "detectors_mean": statistics.fmean(detector_counts) if detector_counts else 0.0,
        "total_buckets": buckets,
    }


def run_profile(
    cfg: Config,
    profile_name: str,
    profile: dict,
    runs: int,
    seed_base: int,
    eat_policy: str,
) -> dict:
    results = []
    for index in range(runs):
        seed = (seed_base * 1_000_003 + PROFILE_ORDER.index(profile_name) * 100_003 + index * 7919) & 0xFFFFFFFF
        rng = random.Random(seed)
        results.append(simulate_run(cfg, profile, rng, eat_policy))
    summary = summarize_profile(results)
    summary["seed_base"] = seed_base
    summary["runs_requested"] = runs
    return summary


def gap_analysis(report: dict) -> dict:
    profiles = report["profiles"]

    def median(profile: str, key: str) -> float | None:
        return profiles[profile][key]["p50"] if profile in profiles else None

    def p95(profile: str, key: str) -> float | None:
        return profiles[profile][key]["p95"] if profile in profiles else None

    normal_median = median("normal", "total_ms")
    normal_p95 = p95("normal", "total_ms")
    slow_p95 = p95("slow", "total_ms")
    fast_median = median("fast", "total_ms")
    run_max = max(
        (profiles[name]["total_ms"]["max"] or 0.0) for name in profiles if profiles[name]["total_ms"]["max"] is not None
    ) if profiles else 0.0

    checks = []

    def check(name: str, target: str, actual: float | None, passed: bool) -> None:
        checks.append({"criterion": name, "target": target, "actual_ms": actual, "passed": passed})

    check(
        "normal median in 3:20-3:40",
        "3:20-3:40",
        normal_median,
        normal_median is not None and TARGETS["normal_median_min"] <= normal_median <= TARGETS["normal_median_max"],
    )
    check(
        "normal p95 <= 4:40",
        "<= 4:40",
        normal_p95,
        normal_p95 is not None and normal_p95 <= TARGETS["normal_p95_max"],
    )
    check(
        "slow p95 <= 5:00",
        "<= 5:00",
        slow_p95,
        slow_p95 is not None and slow_p95 <= TARGETS["slow_p95_max"],
    )
    check(
        "fast median >= 2:50",
        ">= 2:50",
        fast_median,
        fast_median is not None and fast_median >= TARGETS["fast_median_min"],
    )
    check(
        "no run above 5:00",
        "<= 5:00",
        run_max,
        run_max <= TARGETS["run_max"],
    )
    all_passed = all(item["passed"] for item in checks)
    return {"checks": checks, "all_passed": all_passed}


# --------------------------------------------------------------------------- #
# Markdown output
# --------------------------------------------------------------------------- #
ASSUMPTIONS = """\
### Model assumptions (v0/M1 - approximate by design; calibrated in M4)

1. **Time base.** Each manual action costs `profile.actionIntervalMs` (human
   aim/reach/click cadence) **plus** the animation milliseconds for that step
   from `TUNING.timings` (pry 420, lift 420, pick 300, tear 520, peel 650,
   press 700, drag = `sim.dragMs`). Merged tool actions sum their animations
   (Crowbar open+lift = 840 ms; Tongs pick+tear = 820 ms). One `aimMs`
   positioning cost is added once per crate cycle. Every action gets seeded
   human pace noise (Gaussian sigma 0.06, clamped to 0.72-1.35).
2. **Sugar Rush.** `eat` is modelled once, early (first crate, before the press
   drag), losing one chocolate of FOIL. While active the whole manual action
   duration is divided by `sugarActionMult` (1.6) for `sugarRushMs` (120 s); auto
   production is multiplied by `sugarAutoMult` (1.25). `--eat-policy none`
   models a player who hoards every chocolate.
3. **Actions per crate (GDD section 4.2).** 10 baseline actions (drag, pry, lift,
   3 picks, 3 tears, drag-to-press), 9 with Crowbar, 6 with Tongs, 4 with
   Peeler; machines remove their whole action group (Conveyor 1-3, Winder 4-5,
   Auto Chute 6). Work Gloves are *not* purchased by the modelled player, so
   the 543-FOIL minimum-cost path is used (GDD section 6.4).
4. **Technology.** The player always works one crate at a time and after each
   crate spends one tech-board trip (up to `purchaseTripMs` walking) installing
   **every** node that is currently affordable, in the order
   `crowbar, tongs, peeler, conveyor, winder, chute`. Auto production from any
   purchased machine accrues continuously (also during the walk to the board),
   exactly as `GW.core.tick` does.
5. **Inspection mode (GDD section 8.2).** After challenge 2 the crate line runs at
   `checkCratesPerSec` (2 crates/s, 3.5 with Foil Magnet) and passive income is
   capped at 3 bars per crate. Each crate is checked with
   `p(n) = min(0.004 * XRayMult * (1 + GrowthMult * n / 40), 0.35)`;
   the safety guard forces a spawn at 260 crates (200 with Golden Tongs).
   Detectors are bought greedily while searching (magnet -> ratchet -> xray ->
   golden tongs) whenever FOIL allows; the line keeps running during the walk.
   The claim adds a fixed notice/aim/click overhead (600 ms + 1.5 x aimMs), plus
   any remaining shopping-trip time if the golden spawned while walking.
6. **Not modelled.** Mis-clicks, dropping items, looking around for fun,
   walking speed inside the room (only board trips are charged), title/loading
   time, pausing, and player skill differences beyond the three profiles.
   Numbers are therefore a *lower bound* on real play time for the same pace.
"""


def markdown_for_strength(label: str, value: str) -> str:
    return f"**{label}**: {value}"


def print_assumptions() -> None:
    print("## ASSUMPTIONS\n")
    print(ASSUMPTIONS.strip())
    print()


def print_profile_tables(report: dict) -> None:
    print("## RESULTS (in-game time from first successful action)\n")
    print(
        "| profile | runs | completed | C1 p50 | C2 p50 | golden spawn p50 | total p50 | total mean |"
    )
    print("|---|---|---|---|---|---|---|---|")
    for name in PROFILE_ORDER:
        if name not in report["profiles"]:
            continue
        summary = report["profiles"][name]
        print(
            "| {name} | {runs} | {rate:.1%} | {c1} | {c2} | {spawn} | {total} | {mean} |".format(
                name=name,
                runs=summary["runs"],
                rate=summary["completion_rate"],
                c1=fmt_ms(summary["c1_ms"]["p50"]),
                c2=fmt_ms(summary["c2_ms"]["p50"]),
                spawn=fmt_ms(summary["golden_spawn_ms"]["p50"]),
                total=fmt_ms(summary["total_ms"]["p50"]),
                mean=fmt_ms(summary["total_ms"]["mean"]),
            )
        )
    print()

    for name in PROFILE_ORDER:
        if name not in report["profiles"]:
            continue
        summary = report["profiles"][name]
        print(f"### {name} profile - total time distribution\n")
        print("| milestone | p05 | p25 | p50 | p75 | p95 | max |")
        print("|---|---|---|---|---|---|---|")
        for label, key in (
            ("Challenge 1 (15 recycled)", "c1_ms"),
            ("Challenge 2 (3 machines)", "c2_ms"),
            ("Golden wrapper spawn", "golden_spawn_ms"),
            ("Claim / run end", "total_ms"),
        ):
            dist = summary[key]
            print(
                "| {label} | {p05} | {p25} | {p50} | {p75} | {p95} | {max} |".format(
                    label=label,
                    p05=fmt_ms(dist["p05"]),
                    p25=fmt_ms(dist["p25"]),
                    p50=fmt_ms(dist["p50"]),
                    p75=fmt_ms(dist["p75"]),
                    p95=fmt_ms(dist["p95"]),
                    max=fmt_ms(dist["max"]),
                )
            )
        print()
        print("| total time bucket | share |")
        print("|---|---|")
        for bucket in summary["total_buckets"]:
            print(f"| {bucket['label']} | {bucket['share']:.1%} |")
        print()
        hunt = summary["hunt_crates"]
        print(
            "Inspection crates checked: p50 **{p50:.0f}**, p95 **{p95:.0f}**; "
            "detectors bought on average **{detectors:.2f} / 4**.\n".format(
                p50=hunt["p50"] or 0.0,
                p95=hunt["p95"] or 0.0,
                detectors=summary["detectors_mean"],
            )
        )


def print_gap_analysis(report: dict) -> None:
    print("## GDD section 9.4 ACCEPTANCE GAP ANALYSIS\n")
    print("| criterion | target | actual | verdict |")
    print("|---|---|---|---|")
    for check in report["gap_analysis"]["checks"]:
        print(
            "| {criterion} | {target} | {actual} | {verdict} |".format(
                criterion=check["criterion"],
                target=check["target"],
                actual=fmt_ms(check["actual_ms"]),
                verdict="PASS" if check["passed"] else "**FAIL**",
            )
        )
    status = "PASS" if report["gap_analysis"]["all_passed"] else "FAIL"
    print()
    print(f"Overall acceptance status with the current `TUNING`: **{status}**.")
    print()
    if not report["gap_analysis"]["all_passed"]:
        print(
            "Calibration levers, in the priority order fixed by GDD section 9.4 "
            "(structure and design must not change):\n"
            "1. golden guard / inspection crate rate (shortens the search tail),\n"
            "2. T2 machine costs (the 543-FOIL wall is the dominant early bottleneck),\n"
            "3. T1 tool costs (earlier action reduction),\n"
            "4. auto rates / action pacing only if the first three are not enough.\n"
            "\nUseful calibration commands (all read src/tuning.json, none write it):\n"
            "  python tools/balance_sim.py --machine-scale 0.20\n"
            "  python tools/balance_sim.py --machine-scale 0.20 --auto-scale 1.5\n"
            "  python tools/balance_sim.py --machine-scale 0.20 --guard 220 --check-rate 2.5\n"
            "  python tools/balance_sim.py --sweep --sweep-column machines\n"
            "\nM4 must pick the final integer values and Lead applies them to src/tuning.json;\n"
            "this tool never edits tuning.\n"
        )


def print_json(report: dict) -> None:
    print("## JSON RESULTS\n")
    print("```json")
    print(json.dumps(report, indent=2, ensure_ascii=False))
    print("```")


# --------------------------------------------------------------------------- #
# Sweep / CLI
# --------------------------------------------------------------------------- #
def parse_profiles(raw: str) -> list[str]:
    names = [part.strip() for part in raw.split(",") if part.strip()]
    unknown = [name for name in names if name not in PROFILE_ORDER]
    if unknown:
        raise SystemExit(f"unknown profile(s): {', '.join(unknown)} (choose from {', '.join(PROFILE_ORDER)})")
    return names


def build_report(
    cfg: Config,
    profile_names: list[str],
    runs: int,
    seed_base: int,
    eat_policy: str,
) -> dict:
    profiles = {}
    for name in profile_names:
        profile = cfg.sim["profiles"][name]
        profiles[name] = run_profile(cfg, name, profile, runs, seed_base, eat_policy)
    report = {
        "generated_at": _dt.datetime.now().isoformat(timespec="seconds"),
        "tool": "tools/balance_sim.py",
        "tuning_path": "src/tuning.json",
        "tuning_version": cfg.version,
        "cost_scale": cfg.cost_scale,
        "column_scales": dict(cfg.column_scales),
        "scaled_costs": cfg.scaled_costs(),
        "effective_tuning": cfg.effective_tuning_summary(),
        "eat_policy": eat_policy,
        "runs_per_profile": runs,
        "assumptions": [line for line in ASSUMPTIONS.strip().splitlines() if line.strip() and not line.startswith("###")],
        "profiles": profiles,
        "targets_ms": TARGETS,
    }
    if all(name in profiles for name in PROFILE_ORDER):
        report["gap_analysis"] = gap_analysis(report)
    else:
        report["gap_analysis"] = {"checks": [], "all_passed": None, "note": "gap analysis needs slow+normal+fast"}
    return report


def run_sweep(
    cfg: Config,
    runs: int,
    seed_base: int,
    eat_policy: str,
    scales: list[float],
    column: str = "all",
) -> None:
    print(f"## COST-SCALE SENSITIVITY SWEEP (normal profile, column: {column})\n")
    print("| cost scale | C1 p50 | C2 p50 | total p50 | total p95 | normal target |")
    print("|---|---|---|---|---|---|")
    normal_profile = cfg.sim["profiles"]["normal"]
    column_kwargs = {"tools": "tool_scale", "machines": "machine_scale", "detectors": "detector_scale"}
    for scale in scales:
        kwargs = {
            "auto_scale": cfg.auto_scale,
            "guard": cfg.guard_override,
            "check_rate": cfg.check_rate_override,
            "golden_p_base": cfg.p_base_override,
        }
        if column == "all":
            kwargs["cost_scale"] = scale
        else:
            kwargs["cost_scale"] = 1.0
            kwargs[column_kwargs[column]] = scale
        scaled = Config(cfg.tuning, **kwargs)
        summary = run_profile(scaled, "normal", normal_profile, runs, seed_base, eat_policy)
        total_p50 = summary["total_ms"]["p50"]
        total_p95 = summary["total_ms"]["p95"]
        target_ok = (
            total_p50 is not None
            and TARGETS["normal_median_min"] <= total_p50 <= TARGETS["normal_median_max"]
            and total_p95 is not None
            and total_p95 <= TARGETS["normal_p95_max"]
        )
        print(
            "| x{scale:.2f} | {c1} | {c2} | {see_p50} | {see_p95} | {target} |".format(
                scale=scale,
                c1=fmt_ms(summary["c1_ms"]["p50"]),
                c2=fmt_ms(summary["c2_ms"]["p50"]),
                see_p50=fmt_ms(total_p50),
                see_p95=fmt_ms(total_p95),
                target="PASS" if target_ok else "fail",
            )
        )
    print()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Balance simulator for The Golden Wrapper (stdlib only).",
        formatter_class=argparse.ArgumentDefaultsHelpFormatter,
    )
    parser.add_argument("--runs", type=int, default=None, help="runs per profile (default from tuning.sim.runsPerProfile)")
    parser.add_argument("--profiles", default="slow,normal,fast", help="comma-separated player profiles")
    parser.add_argument("--seed", type=int, default=1, help="base RNG seed (runs are reproducible)")
    parser.add_argument(
        "--eat-policy",
        choices=("early", "none"),
        default="early",
        help="eat one chocolate early for Sugar Rush, or hoard every chocolate",
    )
    parser.add_argument("--cost-scale", type=float, default=1.0, help="multiply every node cost (M4 calibration lever)")
    parser.add_argument("--tool-scale", type=float, default=None, help="override the T1 tools cost scale")
    parser.add_argument("--machine-scale", type=float, default=None, help="override the T2 machines cost scale")
    parser.add_argument("--detector-scale", type=float, default=None, help="override the T3 detectors cost scale")
    parser.add_argument("--auto-scale", type=float, default=1.0, help="multiply every machine auto rate (M4 calibration lever)")
    parser.add_argument("--guard", type=int, default=None, help="override the golden-wrapper safety guard in crates")
    parser.add_argument("--check-rate", type=float, default=None, help="override inspection crates/sec (magnet scales x1.75)")
    parser.add_argument("--golden-p-base", type=float, default=None, help="override the golden-wrapper base chance pBase")
    parser.add_argument("--json-out", type=Path, default=None, help="also write the JSON report to this path")
    parser.add_argument("--sweep", action="store_true", help="print a cost-scale sensitivity table instead of the full report")
    parser.add_argument(
        "--sweep-column",
        choices=("all", "tools", "machines", "detectors"),
        default="all",
        help="column scaled by --sweep values",
    )
    parser.add_argument("--sweep-values", default="1.0,0.8,0.6,0.5,0.4,0.3,0.25,0.2,0.15,0.12,0.1", help="cost scales for --sweep")
    args = parser.parse_args(argv)

    if not TUNING_PATH.exists():
        print(f"[balance_sim] ERROR: missing {TUNING_PATH}", file=sys.stderr)
        return 1
    tuning = json.loads(TUNING_PATH.read_text(encoding="utf-8"))
    cfg = Config(
        tuning,
        cost_scale=args.cost_scale,
        tool_scale=args.tool_scale,
        machine_scale=args.machine_scale,
        detector_scale=args.detector_scale,
        auto_scale=args.auto_scale,
        guard=args.guard,
        check_rate=args.check_rate,
        golden_p_base=args.golden_p_base,
    )
    runs = args.runs if args.runs is not None else int(cfg.sim.get("runsPerProfile", 1000))
    if runs < 1:
        print("[balance_sim] ERROR: --runs must be >= 1", file=sys.stderr)
        return 1
    profile_names = parse_profiles(args.profiles)
    seeds = cfg.sim.get("seeds") or [1, 2, 3]
    seed_base = args.seed * 1000 + int(seeds[0])

    if args.sweep:
        scales = []
        for part in args.sweep_values.split(","):
            part = part.strip()
            if part:
                scales.append(float(part))
        sweep_runs = max(100, runs // 4) if args.runs is None else max(50, runs // 4)
        print(f"# Balance sweep - {sweep_runs} runs per scale, eat-policy `{args.eat_policy}`\n")
        print(f"Costs: {cfg.scale_summary()} -> sweeping column `{args.sweep_column}`.\n")
        print_assumptions()
        run_sweep(cfg, sweep_runs, seed_base, args.eat_policy, scales, args.sweep_column)
        return 0

    report = build_report(cfg, profile_names, runs, seed_base, args.eat_policy)

    print("# The Golden Wrapper - balance simulation (M1/M4)\n")
    print(
        "Source: `src/tuning.json` (version {version}), cost scales: {scales}, "
        "profiles: {profiles}, {runs} runs each, eat-policy `{eat}`.\n".format(
            version=cfg.version,
            scales=cfg.scale_summary(),
            profiles=", ".join(profile_names),
            runs=runs,
            eat=args.eat_policy,
        )
    )
    print_assumptions()
    print_profile_tables(report)
    print_gap_analysis(report)
    print_json(report)

    if args.json_out is not None:
        target = args.json_out if args.json_out.is_absolute() else ROOT / args.json_out
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        print(f"\n[balance_sim] wrote {target}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
