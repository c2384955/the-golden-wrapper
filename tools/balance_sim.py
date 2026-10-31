#!/usr/bin/env python3
"""Balance simulator for THE GOLDEN WRAPPER v0.7.2 (pure rules, no game engine).

v0.7.2 flow: crate pile -> chocolate box (60 WRAPPED chocolates) -> put the box
on the table -> RIGHT-CLICK POUR: the box tips and 60 chocolates become a
deterministic tabletop heap (60-bit mask) -> drag chocolates out of the heap
(HOLD RIGHT, release) -> drop them on the TEAR PAD (12 wrapped slots) and click
each one to unwrap (bare tray, 24) OR, with Tongs/Peeler, drag straight to the
tray and unwrap on the way -> drag the tray to the press (1 bare chocolate =
1 FOIL) -> challenge 1 = 15 recycled; challenge 2 = conveyor + winder + chute
(156 FOIL including prerequisites); challenge 3 = inspection mode where the
capped automatic line (6 pieces/s, 10.5 with the Foil Magnet) turns every
chocolate into a golden-wrapper hunt unit.

The tool reads the single source of truth `src/tuning.json` (game + simulator)
and derives the 3D walking geometry from it: room, table centre/stations,
crate-pile origin/pitch, tear pad, tray, press and the tech-board anchor. It
models the v0.7.2 gesture rules honestly:
  * a discrete click costs only the human cadence (`profile.actionIntervalMs`);
    animations no longer lock input, so `pryPanelMs/takeBoxMs/placeBoxMs/
    unwrapMs/eatMs/buyMs` do NOT add waiting time;
  * only genuinely blocking settles add time: pour (sim.pourSettleMs 1.4 s per
    poured box) and the press strike (timings.pressMs, credited at the strike);
  * a hold-right drag costs sim.dragChocolateMs (650 ms) + dropSettleMs (140 ms)
    per drag gesture (1 chocolate base/Tongs, up to 6 with the Peeler);
  * the tray-to-press drag uses sim.dragMs (900 ms);
  * Work Gloves scale the blocking settles by 0.6 and Sugar Rush speeds manual
    settles by 1/1.6 (the human click cadence itself is not sped up).
Printing: model ASSUMPTIONS, milestone distributions, acceptance gap analysis,
the optional full-clear estimate and machine-readable JSON. Standard library
only (Windows, system Python 3.13: `python tools/balance_sim.py`).

Acceptance targets (frozen by docs/09 + docs/10 + docs/12, unchanged):
normal p50 3:20-3:40, normal p95 <= 4:40, slow p95 <= 5:00, fast p50 >= 2:50.
Node costs, prerequisites, C1/C2, autoRates and the golden constants are
FROZEN by contract - this tool never changes them; it only reports what the
frozen tuning produces under the documented model.

Usage examples
--------------
    python tools/balance_sim.py --runs 1000
    python tools/balance_sim.py --runs 1000 --profiles slow,normal,fast
    python tools/balance_sim.py --timing-scale 0.9 --json-out .tmp/balance-v072.json
    python tools/balance_sim.py --policy tools-stack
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

# Acceptance targets for the normal clear (in-game milliseconds, from the first
# successful action; frozen by contract docs/09 section 1.3 + docs/10 section 6
# + docs/12 section 8 - the band is unchanged for v0.7.2).
TARGETS = {
    "normal_median_min": 200_000,  # 3:20
    "normal_median_max": 220_000,  # 3:40
    "normal_p95_max": 280_000,     # 4:40
    "slow_p95_max": 300_000,       # 5:00
    "fast_median_min": 170_000,    # 2:50
}

# Modelled normal player's board order. Costs/prereqs are frozen; only the
# purchase decision assumption is ours (documented in ASSUMPTIONS).
POLICIES = {
    "necessary": (
        "t1-crowbar",
        "t1-tongs",
        "t1-peeler",
        "t2-conveyor",
        "t2-winder",
        "t2-chute",
    ),
    "tools-stack": (
        "t1-crowbar",
        "t1-tongs",
        "t1-peeler",
        "t1-stack",
        "t2-conveyor",
        "t2-winder",
        "t2-chute",
    ),
    "full-tools": (
        "t1-crowbar",
        "t1-tongs",
        "t1-peeler",
        "t1-gloves",
        "t1-stack",
        "t2-conveyor",
        "t2-winder",
        "t2-chute",
    ),
    "passive": (
        "t1-crowbar",
        "t2-conveyor",
        "t1-tongs",
        "t1-peeler",
        "t2-winder",
        "t2-chute",
    ),
    "passive-stack": (
        "t1-crowbar",
        "t2-conveyor",
        "t1-tongs",
        "t1-peeler",
        "t1-stack",
        "t2-winder",
        "t2-chute",
    ),
}
DEFAULT_POLICY = "passive"
STACK_NODE = "t1-stack"
GLOVES_NODE = "t1-gloves"
TONGS_NODE = "t1-tongs"
PEELER_NODE = "t1-peeler"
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

# Tabletop heap: 60 chocolates per poured box (tuning.pile.chocolatesPerBox).


def clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


# --------------------------------------------------------------------------- #
# Tuning view
# --------------------------------------------------------------------------- #
class Config:
    """Convenience view over the frozen v0.7.2 tuning values the model needs."""

    def __init__(
        self,
        tuning: dict,
        timing_scale: float = 1.0,
        policy: str = DEFAULT_POLICY,
        walk: bool = True,
        pad_capacity: int | None = None,
    ) -> None:
        self.tuning = tuning
        self.version = tuning.get("version", 0)
        self.c1_bars = int(tuning["challenge1Bars"])
        self.c1_unlock = int(tuning["challenge1UnlockChallenge"])
        self.c2_unlock = int(tuning["challenge2UnlockChallenge"])
        self.sugar_ms = float(tuning["sugarRushMs"])
        self.sugar_action_mult = float(tuning["sugarActionMult"])
        self.sugar_auto_mult = float(tuning["sugarAutoMult"])
        self.auto_rates = {str(k): float(v) for k, v in tuning["autoRates"].items()}
        self.auto_multipliers = {str(k): float(v) for k, v in tuning["autoMultipliers"].items()}
        self.challenge2_nodes = tuple(tuning["challenge2Nodes"])
        self.check_pieces = float(tuning["checkPiecesPerSec"])
        self.magnet_check_pieces = float(tuning["magnetCheckPiecesPerSec"])
        self.golden = dict(tuning["golden"])
        self.timings = {}
        self.gloves_mult = 1.0
        for key, value in tuning["timings"].items():
            if key.endswith("Ms"):
                self.timings[key[:-2]] = float(value) * float(timing_scale)
            elif key == "glovesMult":
                self.gloves_mult = float(value)
        self.hand_capacity = int(tuning["layout"]["hand"]["baseCapacity"])
        self.hand_capacity_stack = int(tuning["layout"]["hand"]["stackCapacity"])
        self.tray_capacity = int(tuning["layout"]["tray"]["capacity"])
        self.pad_capacity = int(
            tuning["layout"]["pad"]["capacity"] if pad_capacity is None else pad_capacity
        )
        self.crate_dim = dict(tuning["crate"])
        self.table_slots = len(tuning["layout"]["table"]["boxSlots"])
        self.crates = int(tuning["pile"]["crates"])
        self.boxes_per_crate = int(tuning["pile"]["boxesPerCrate"])
        self.chocolates_per_box = int(tuning["pile"]["chocolatesPerBox"])
        self.total_chocolates = self.crates * self.boxes_per_crate * self.chocolates_per_box
        self.node_specs: dict[str, dict] = {}
        for node in tuning["nodes"]:
            self.node_specs[node["id"]] = dict(node)
        self.sim = dict(tuning["sim"])
        self.drag_ms = float(self.sim.get("dragMs", 900))
        self.drag_chocolate_ms = float(self.sim.get("dragChocolateMs", 650))
        self.drop_settle_ms = float(self.sim.get("dropSettleMs", 140))
        self.pour_settle_ms = float(self.sim.get("pourSettleMs", 1400))
        self.timing_scale = float(timing_scale)
        # Model assumption: at the tech board the player waits up to this long
        # for passive income to afford the next node before walking back (a
        # second round trip costs more than a short wait).
        self.board_wait_ms = 10_000.0
        self.policy = policy if policy in POLICIES else DEFAULT_POLICY
        self.purchase_order = list(POLICIES[self.policy])
        self.walk = bool(walk)
        self.geometry = self._derive_geometry()

    # -- geometry derived from src/tuning.json ---------------------------- #
    def _derive_geometry(self) -> dict:
        layout = self.tuning["layout"]
        table = layout["table"]
        player = layout["player"]
        interact = layout["interact"]
        pile_layout = layout["pile"]
        pile_cfg = self.tuning["pile"]
        anchors = layout.get("anchors") or {}

        self.player_speed = float(player["speed"])
        self.player_radius = float(player["radius"])
        self.interact_range = float(interact["range"])
        self.table_center = (float(table["center"]["x"]), float(table["center"]["z"]))
        self.table_length = float(table["length"])
        self.table_width = float(table["width"])
        self.box_slots = [(float(slot["x"]), float(slot["z"])) for slot in table["boxSlots"]]
        self.pile_offset_z = float(table.get("pileOffset", {}).get("z", -0.50))
        self.tray_target = (float(table["tray"]["x"]), float(table["tray"]["z"]))
        self.pad_target = (float(table["tearPad"]["x"]), float(table["tearPad"]["z"]))
        self.press_target = (float(table["press"]["x"]), float(table["press"]["z"]))

        # Crate-pile front face and pitch (canonical rows = max tier row + 1).
        tiers = pile_cfg.get("tiers") or []
        rows = 1
        for tier in tiers:
            tier_rows = tier.get("rows") or [0, 0]
            rows = max(rows, int(tier_rows[1]) + 1)
        gap = float(pile_layout.get("gap", 0.01))
        origin = pile_layout.get("origin") or {"x": -7.005, "z": -3.0}
        self.pile_origin = (float(origin["x"]), float(origin["z"]))
        self.pile_gap = gap
        self.pile_pitch_x = float(self.crate_dim["d"]) + gap
        # r = 0 is the EAST/room-facing front row (origin.x = front row centre);
        # further rows recede west, so the front face is origin.x + crate.d/2.
        self.pile_front_x = self.pile_origin[0] + float(self.crate_dim["d"]) / 2.0
        self.pile_back_x = self.pile_origin[0] - (rows - 1) * self.pile_pitch_x - float(self.crate_dim["d"]) / 2.0
        self.pile_rows = rows

        # Work line: the player stands on the north side of the table (the
        # contract work triangle is at (-1.5, -0.5)); the line z is derived from
        # the table rect and the player radius.
        self.work_z = self.table_center[1] - self.table_width / 2.0 - self.player_radius

        # Comfort margin for the pile stand (player radius + 0.25 m).
        self.pile_stand = (
            self.pile_front_x + self.player_radius + 0.25,
            self.work_z,
        )
        # Tech board anchor is on the north wall (z = +4.995 in tuning).
        board = anchors.get("techBoard") or {"x": 1.6, "z": 4.995}
        self.board_stand = (
            float(board["x"]),
            float(board["z"]) - self.player_radius - 0.15,
        )

        heap_z = [slot_z + self.pile_offset_z for (_, slot_z) in self.box_slots]
        self.heap_targets = [(self.box_slots[i][0], heap_z[i]) for i in range(self.table_slots)]

        # Ranges of x on the work line from which a target is within range.
        def stand_range(target_x: float, target_z: float) -> tuple[float, float]:
            dz = target_z - self.work_z
            half_sq = self.interact_range * self.interact_range - dz * dz
            half = math.sqrt(half_sq) if half_sq > 0 else 0.0
            return (target_x - half, target_x + half)

        self._stand_range = stand_range

        def intersection(targets: list[tuple[float, float]]) -> tuple[float, float] | None:
            low, high = -math.inf, math.inf
            for target in targets:
                left, right = stand_range(target[0], target[1])
                low = max(low, left)
                high = min(high, right)
            if low > high - 1e-9:
                return None
            return (low, high)

        self._intersection = intersection

        # Bench: one spot that can reach the tear pad, tray, first heap and press.
        bench_targets = [self.pad_target, self.tray_target, self.heap_targets[0], self.press_target]
        bench_range = intersection(bench_targets)
        if bench_range is None:
            bench_range = stand_range(self.pad_target[0], self.pad_target[1])
        self.bench = ((bench_range[0] + bench_range[1]) / 2.0, self.work_z)
        self.bench_range = bench_range

        # Press cycle: stand that reaches the tray and the press (drag target).
        press_range = intersection([self.tray_target, self.press_target])
        if press_range is None:
            press_range = stand_range(self.press_target[0], self.press_target[1])
        self.press_stand = ((press_range[0] + press_range[1]) / 2.0, self.work_z)

        # Place/pour stands per box slot (target = the slot top centre).
        self.slot_place_ranges = [
            stand_range(slot_x, slot_z) for (slot_x, slot_z) in self.box_slots
        ]
        self.slot_place_ranges_meta = [
            {
                "slot": index,
                "target": [round(self.box_slots[index][0], 3), round(self.box_slots[index][1], 3)],
                "x_range": [round(self.slot_place_ranges[index][0], 3), round(self.slot_place_ranges[index][1], 3)],
            }
            for index in range(self.table_slots)
        ]

        # Per-heap processing: base flow needs heap+tear pad; Tongs/Peeler need
        # heap+tray. A non-empty intersection means one stand serves the cycle.
        def processing_range(slot: int, targets: list[tuple[float, float]]) -> dict:
            heap_target = self.heap_targets[slot]
            both = intersection([heap_target] + targets)
            heap_range = stand_range(heap_target[0], heap_target[1])
            if both is not None:
                return {
                    "reachable_together": True,
                    "x_range": both,
                    "heap_range": heap_range,
                    "drop_range": None,
                }
            low, high = -math.inf, math.inf
            for target in targets:
                left, right = stand_range(target[0], target[1])
                low = max(low, left)
                high = min(high, right)
            drop_range = (low, high) if low <= high else stand_range(targets[0][0], targets[0][1])
            return {
                "reachable_together": False,
                "x_range": None,
                "heap_range": heap_range,
                "drop_range": drop_range,
            }

        self.base_flow_ranges = [
            processing_range(slot, [self.pad_target, self.tray_target])
            for slot in range(self.table_slots)
        ]
        self.merge_flow_ranges = [
            processing_range(slot, [self.tray_target]) for slot in range(self.table_slots)
        ]

        return {
            "room": dict(layout["room"]),
            "table_center": [round(self.table_center[0], 3), round(self.table_center[1], 3)],
            "table_rect": {
                "x": [round(self.table_center[0] - self.table_length / 2.0, 3), round(self.table_center[0] + self.table_length / 2.0, 3)],
                "z": [round(self.table_center[1] - self.table_width / 2.0, 3), round(self.table_center[1] + self.table_width / 2.0, 3)],
            },
            "work_z": round(self.work_z, 3),
            "pile_origin": [round(self.pile_origin[0], 3), round(self.pile_origin[1], 3)],
            "pile_front_x": round(self.pile_front_x, 3),
            "pile_back_x": round(self.pile_back_x, 3),
            "pile_pitch": {
                "x": round(self.pile_pitch_x, 3),
                "z": round(float(self.crate_dim["w"]) + self.pile_gap, 3),
                "y": round(float(self.crate_dim["h"]) + self.pile_gap, 3),
            },
            "pile_stand": [round(self.pile_stand[0], 3), round(self.pile_stand[1], 3)],
            "bench": [round(self.bench[0], 3), round(self.bench[1], 3)],
            "bench_x_range": [round(self.bench_range[0], 3), round(self.bench_range[1], 3)],
            "board_stand": [round(self.board_stand[0], 3), round(self.board_stand[1], 3)],
            "press_stand": [round(self.press_stand[0], 3), round(self.press_stand[1], 3)],
            "heap_targets": [[round(x, 3), round(z, 3)] for x, z in self.heap_targets],
            "slot_place_x_ranges": self.slot_place_ranges_meta,
            "interact_range": self.interact_range,
            "player_speed": self.player_speed,
            "player_radius": self.player_radius,
            "spawn": [float(layout["spawn"]["x"]), float(layout["spawn"]["z"])],
        }

    # -- tech tree -------------------------------------------------------- #
    def cost(self, node_id: str) -> int:
        return int(self.node_specs[node_id]["cost"])

    def requires(self, node_id: str) -> tuple[str, ...]:
        return tuple(self.node_specs[node_id].get("requires") or ())

    def unlock_challenge(self, node_id: str) -> int:
        return int(self.node_specs[node_id].get("unlockChallenge", 1))

    def hand_limit(self, owned: set[str]) -> int:
        return self.hand_capacity_stack if STACK_NODE in owned else self.hand_capacity

    def tongs_owned(self, owned: set[str]) -> bool:
        return TONGS_NODE in owned

    def peeler_owned(self, owned: set[str]) -> bool:
        return PEELER_NODE in owned

    def gloves_factor(self, owned: set[str]) -> float:
        return self.gloves_mult if GLOVES_NODE in owned else 1.0

    # -- golden wrapper --------------------------------------------------- #
    def guard(self, owned: set[str]) -> int:
        return int(self.golden["goldenTongsGuard"] if "t3-goldentongs" in owned else self.golden["guard"])

    def check_rate(self, owned: set[str]) -> float:
        return self.magnet_check_pieces if "t3-magnet" in owned else self.check_pieces

    # -- reporting -------------------------------------------------------- #
    def timing_summary(self) -> str:
        pieces = ", ".join(
            f"{key} {value:.0f}" for key, value in sorted(self.timings.items())
        )
        walk = "walking on" if self.walk else "walking off"
        return (
            f"blocking anim ms ({self.timing_scale:.2f}x): {pieces}; "
            f"gestures: click = profile interval, drag choc {self.drag_chocolate_ms:.0f}+"
            f"{self.drop_settle_ms:.0f}, pour settle {self.pour_settle_ms:.0f}, "
            f"tray drag {self.drag_ms:.0f}; pad {self.pad_capacity}; tray {self.tray_capacity}; "
            f"hand {self.hand_capacity}/{self.hand_capacity_stack}; policy {self.policy}; {walk}"
        )

    def effective_tuning_summary(self) -> dict:
        return {
            "timing_scale": self.timing_scale,
            "blocking_timings_ms": {key: round(value, 3) for key, value in self.timings.items()},
            "gesture_ms": {
                "click": "profile.actionIntervalMs (no animation lock)",
                "drag_chocolate": self.drag_chocolate_ms,
                "drop_settle": self.drop_settle_ms,
                "pour_settle": self.pour_settle_ms,
                "drag_tray": self.drag_ms,
            },
            "gloves_mult": self.gloves_mult,
            "pad_capacity": self.pad_capacity,
            "tray_capacity": self.tray_capacity,
            "hand_capacity": self.hand_capacity,
            "hand_capacity_stack": self.hand_capacity_stack,
            "table_slots": self.table_slots,
            "crates": self.crates,
            "boxes_per_crate": self.boxes_per_crate,
            "chocolates_per_box": self.chocolates_per_box,
            "total_chocolates": self.total_chocolates,
            "challenge1_bars": self.c1_bars,
            "challenge2_nodes": list(self.challenge2_nodes),
            "check_pieces_per_sec": self.check_pieces,
            "magnet_check_pieces_per_sec": self.magnet_check_pieces,
            "guard": int(self.golden["guard"]),
            "golden_tongs_guard": int(self.golden["goldenTongsGuard"]),
            "p_base": float(self.golden["pBase"]),
            "growth_divisor": float(self.golden["growthDivisor"]),
            "cap": float(self.golden["cap"]),
            "auto_rates": dict(self.auto_rates),
            "auto_multipliers": dict(self.auto_multipliers),
            "purchase_order": list(self.purchase_order),
            "policy": self.policy,
            "walk": self.walk,
            "geometry": self.geometry,
        }


def auto_rate(cfg: Config, owned: set[str], sugar_active: bool) -> float:
    rate = 0.0
    for node_id, pieces_per_s in cfg.auto_rates.items():
        if node_id in owned:
            rate += pieces_per_s
    for node_id, multiplier in cfg.auto_multipliers.items():
        if node_id in owned:
            rate *= multiplier
    if sugar_active:
        rate *= cfg.sugar_auto_mult
    return rate


def golden_chance(cfg: Config, pieces: int, owned: set[str]) -> float:
    """p(n) = min(pBase * XRayMult * (1 + GrowthMult * n / growthDivisor), cap)."""
    g = cfg.golden
    xray = float(g.get("xrayMult", 2)) if "t3-xray" in owned else 1.0
    growth = float(g.get("ratchetGrowthMult", 1.5)) if "t3-ratchet" in owned else 1.0
    p = float(g["pBase"]) * xray * (1.0 + growth * pieces / float(g["growthDivisor"]))
    return min(p, float(g["cap"]))


# --------------------------------------------------------------------------- #
# Player model helpers
# --------------------------------------------------------------------------- #
class Jitter:
    """Per-action human-pace noise, seeded so runs are reproducible."""

    def __init__(self, rng: random.Random, sigma: float = 0.06) -> None:
        self.rng = rng
        self.sigma = sigma

    def __call__(self) -> float:
        value = self.rng.gauss(1.0, self.sigma)
        return min(1.35, max(0.72, value))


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


# --------------------------------------------------------------------------- #
# Simulation: manual phase (challenge 1 + 2)
# --------------------------------------------------------------------------- #
class ManualRun:
    """One normal clear: walk, pour boxes into heaps, drag/unwrap, recycle, buy.

    v0.7.2 gesture model: a discrete click costs only the human cadence; only
    the blocking pour settle and the press strike add animation time. Drags are
    a fixed hold-right gesture (drag chocolate / tray).
    """

    def __init__(self, cfg: Config, profile: dict, rng: random.Random, eat_policy: str) -> None:
        self.cfg = cfg
        self.rng = rng
        self.jitter = Jitter(rng)
        self.interval = float(profile["actionIntervalMs"])
        self.aim = float(profile["aimMs"])
        self.eat_policy = eat_policy
        self.max_ms = 2_400_000.0

        self.elapsed = 0.0
        self.foil = 0.0
        self.recycled = 0.0          # manual recycled chocolates
        self.auto_recycled = 0.0     # passive line output (also counts for C1)
        self.challenge = 1
        self.owned: set[str] = set()
        self.sugar_until = -1.0
        self.ate = False
        self.eat_count = 0
        self.pad = 0
        self.tray = 0
        self.hand: list[dict] = []
        self.table: list[dict | None] = [None] * cfg.table_slots
        self.heap_counts = [0] * cfg.table_slots
        self.open_crate = False
        self.crate_boxes_left = 0
        self.pile_crates_left = cfg.crates
        self.manual_crates = 0
        self.boxes_processed = 0
        self.recycles = 0
        self.walk_ms = 0.0
        self.action_ms = 0.0
        self.purchases: dict[str, float] = {}
        self.milestones: dict[str, float | None] = {"c1_ms": None, "c2_ms": None}
        self.position = cfg.geometry["spawn"]

    # -- clock / production ---------------------------------------------- #
    def sugar_active(self) -> bool:
        return self.elapsed < self.sugar_until

    def total_recycled(self) -> float:
        return self.recycled + self.auto_recycled

    def gap(self, ms: float) -> float:
        """Advance the clock by `ms`, accruing passive FOIL with Sugar Rush split."""
        if ms <= 0:
            return 0.0
        start = self.elapsed
        end = start + ms
        total = 0.0
        while True:
            sugar = self.sugar_active()
            rate = auto_rate(self.cfg, self.owned, sugar)
            if sugar and self.sugar_until > start and self.sugar_until < end:
                chunk = self.sugar_until - start
            else:
                chunk = end - start
            if rate > 0:
                total += rate * chunk / 1000.0
            start += chunk
            if start >= end:
                break
        self.elapsed = end
        self.foil += total
        self.auto_recycled += total
        self.check_challenges()
        return total

    def gloves_factor(self) -> float:
        return self.cfg.gloves_factor(self.owned)

    def manual_duration(self, base_ms: float) -> float:
        """Blocking settle duration after Work Gloves and Sugar Rush scaling."""
        sugar = 1.0 / self.cfg.sugar_action_mult if self.sugar_active() else 1.0
        return float(base_ms) * self.gloves_factor() * sugar

    # -- atomic gestures -------------------------------------------------- #
    def click(self, settle_ms: float = 0.0) -> None:
        """One discrete click: human cadence + only genuinely blocking settle."""
        before = self.elapsed
        duration = self.interval + self.manual_duration(settle_ms)
        self.gap(duration * self.jitter())
        self.action_ms += self.elapsed - before

    def drag_chocolate(self, count: int = 1) -> None:
        """One hold-right drag of `count` heap chocolates: gesture + drop settle."""
        before = self.elapsed
        duration = self.cfg.drag_chocolate_ms + self.manual_duration(self.cfg.drop_settle_ms)
        self.gap(duration * self.jitter())
        self.action_ms += self.elapsed - before

    def drag_tray(self) -> None:
        before = self.elapsed
        self.gap(self.cfg.drag_ms * self.jitter())
        self.action_ms += self.elapsed - before

    def strike(self) -> None:
        before = self.elapsed
        self.gap(self.manual_duration(self.cfg.timings.get("press", 1050.0)) * self.jitter())
        self.action_ms += self.elapsed - before

    def walk_to(self, point: tuple[float, float]) -> float:
        if not self.cfg.walk:
            self.position = point
            return 0.0
        distance = math.hypot(point[0] - self.position[0], point[1] - self.position[1])
        self.position = point
        if distance <= 0.001:
            return 0.0
        duration = distance / self.cfg.player_speed * 1000.0 * self.jitter()
        self.walk_ms += duration
        self.gap(duration)
        return duration

    def walk_x(self, x: float) -> float:
        return self.walk_to((x, self.cfg.work_z))

    # -- bench / reach helpers ------------------------------------------- #
    def reach(self, target: tuple[float, float]) -> bool:
        return math.hypot(target[0] - self.position[0], target[1] - self.position[1]) <= self.cfg.interact_range

    def stand_x_for(self, x_range: tuple[float, float]) -> float:
        """Nearest x on the work line inside `x_range` (clamped to it)."""
        return clamp(self.position[0], x_range[0], x_range[1])

    def place_stand_for(self, slot: int) -> float:
        return self.stand_x_for(self.cfg.slot_place_ranges[slot])

    def processing_range(self, slot: int, flow: str) -> dict:
        return self.cfg.merge_flow_ranges[slot] if flow == "merge" else self.cfg.base_flow_ranges[slot]

    def move_for_processing(self, slot: int, flow: str) -> None:
        plan = self.processing_range(slot, flow)
        if plan["reachable_together"]:
            self.walk_x(self.stand_x_for(plan["x_range"]))
        else:
            # the heap and the drop target cannot be reached from one spot:
            # per cycle the player hops between the two stands (see the loop).
            self.walk_x(self.stand_x_for(plan["heap_range"]))

    # -- challenges / purchasing ----------------------------------------- #
    def check_challenges(self) -> None:
        if self.challenge == 1 and self.total_recycled() >= self.cfg.c1_bars:
            self.challenge = self.cfg.c1_unlock
            self.milestones["c1_ms"] = self.elapsed
        if self.challenge == 2 and all(node in self.owned for node in self.cfg.challenge2_nodes):
            self.challenge = self.cfg.c2_unlock
            self.milestones["c2_ms"] = self.elapsed

    def affordable_batch(self) -> list[str]:
        available = self.foil
        batch: list[str] = []
        tentative = set(self.owned)
        for node_id in self.cfg.purchase_order:
            if node_id in tentative:
                continue
            if self.challenge < self.cfg.unlock_challenge(node_id):
                continue
            if any(required not in tentative for required in self.cfg.requires(node_id)):
                continue
            cost = self.cfg.cost(node_id)
            if available >= cost - 1e-9:
                available -= cost
                batch.append(node_id)
                tentative.add(node_id)
        return batch

    def next_node_wait_ms(self) -> float | None:
        """Seconds of passive income needed to afford the next ordered node."""
        rate = auto_rate(self.cfg, self.owned, self.sugar_active())
        if rate <= 0:
            return None
        for node_id in self.cfg.purchase_order:
            if node_id in self.owned:
                continue
            if self.challenge < self.cfg.unlock_challenge(node_id):
                continue
            if any(required not in self.owned for required in self.cfg.requires(node_id)):
                continue
            missing = self.cfg.cost(node_id) - self.foil
            if missing <= 1e-9:
                return 0.0
            return missing / rate * 1000.0
        return None

    def buy_available(self) -> None:
        waited = False
        guard = 0
        while self.challenge < 3 and guard < 24:
            guard += 1
            batch = self.affordable_batch()
            if not batch:
                if waited:
                    break
                eta = self.next_node_wait_ms()
                if eta is None or eta > self.cfg.board_wait_ms:
                    break
                # Walk to the board and wait for the next node (cheaper than a
                # second round trip); the passive line keeps producing.
                self.walk_to(self.cfg.board_stand)
                self.gap(max(0.0, eta) * self.jitter())
                waited = True
                continue
            self.walk_to(self.cfg.board_stand)
            for _ in batch:
                self.click()  # one tech-board click per node
            for node_id in batch:
                self.foil -= self.cfg.cost(node_id)
                self.owned.add(node_id)
                self.purchases[node_id] = self.elapsed
            self.check_challenges()
            if self.challenge >= 3:
                # Challenge 3 completes on the board click: inspection starts
                # here, with the player already standing at the tech board.
                break
            self.walk_x(self.cfg.bench[0])

    # -- tray / press ----------------------------------------------------- #
    def recycle(self) -> None:
        """Walks the BARE tray to the press: +FOIL/chocolatesRecycled, C1."""
        if self.tray <= 0:
            return
        count = self.tray
        self.tray = 0
        self.foil += count
        self.recycled += count
        self.recycles += 1
        self.walk_to(self.cfg.press_stand)
        self.drag_tray()   # tray-to-press right-drag gesture
        self.strike()      # FOIL is credited when the piston lands
        self.walk_x(self.cfg.bench[0])
        self.check_challenges()
        self.buy_available()

    def maybe_eat(self) -> None:
        if self.eat_policy != "early" or self.ate or self.sugar_active() or self.tray <= 0:
            return
        self.click()  # eat: no blocking animation in v0.7.2
        self.tray -= 1
        self.sugar_until = self.elapsed + self.cfg.sugar_ms
        self.ate = True
        self.eat_count += 1

    # -- crate / box handling -------------------------------------------- #
    def open_new_crate(self) -> None:
        self.walk_to(self.cfg.pile_stand)
        self.action_ms += self.aim  # find and face an exposed crate
        self.gap(self.aim * self.jitter())
        if "t1-crowbar" in self.owned:
            self.click()  # pry panel AND take the first box in one click
            self.hand.append({"chocolates": self.cfg.chocolates_per_box})
            self.crate_boxes_left = self.cfg.boxes_per_crate - 1
        else:
            self.click()  # pry panel (animation does not lock input)
            self.click()  # take the first box
            self.hand.append({"chocolates": self.cfg.chocolates_per_box})
            self.crate_boxes_left = self.cfg.boxes_per_crate - 1
        self.open_crate = True
        self.pile_crates_left -= 1

    def take_boxes_from_crate(self) -> None:
        if self.crate_boxes_left <= 0:
            self.open_crate = False
            self.manual_crates += 1
            return
        capacity = self.cfg.hand_limit(self.owned)
        want = min(capacity - len(self.hand), self.crate_boxes_left)
        for _ in range(max(0, want)):
            self.click()
            self.hand.append({"chocolates": self.cfg.chocolates_per_box})
            self.crate_boxes_left -= 1
        if self.crate_boxes_left <= 0 and self.open_crate:
            self.open_crate = False
            self.manual_crates += 1

    def free_slot(self) -> int | None:
        for slot in range(self.cfg.table_slots):
            if self.table[slot] is None and self.heap_counts[slot] <= 0:
                return slot
        return None

    def fetch_and_pour(self) -> bool:
        """One crate trip + put the carried boxes on the table and pour them."""
        if not self.hand:
            self.walk_to(self.cfg.pile_stand)
            if not self.open_crate:
                self.open_new_crate()
            self.take_boxes_from_crate()
            if not self.hand:
                return False
            self.walk_x(self.cfg.bench[0])
        placed_any = False
        while self.hand:
            slot = self.free_slot()
            if slot is None:
                return placed_any
            self.walk_x(self.place_stand_for(slot))
            self.click()  # placeBox (right-click place, no lock)
            self.table[slot] = self.hand.pop()
            self.click(self.cfg.pour_settle_ms)  # pour: blocking 1.4 s settle
            self.table[slot] = None
            self.heap_counts[slot] = self.cfg.chocolates_per_box
            self.boxes_processed += 1
            placed_any = True
        return placed_any

    # -- heap processing -------------------------------------------------- #
    def unwrap_pad_batch(self) -> None:
        while self.pad > 0:
            self.click()  # unwrapFromPad: no input lock in v0.7.2
            self.pad -= 1
            self.tray += 1
            self.maybe_eat()
            if self.tray >= self.cfg.tray_capacity:
                self.recycle()

    def process_heap(self, slot: int, flow: str) -> None:
        plan = self.processing_range(slot, flow)
        self.move_for_processing(slot, flow)
        guard = 0
        while self.heap_counts[slot] > 0 and self.challenge < 3 and guard < 5000:
            guard += 1
            if self.tray >= self.cfg.tray_capacity:
                self.recycle()
                self.move_for_processing(slot, flow)
                continue
            if flow == "merge" or (
                self.cfg.peeler_owned(self.owned) or self.cfg.tongs_owned(self.owned)
            ):
                # Tongs/Peeler: drag straight to the tray, unwrap on the way.
                if self.cfg.peeler_owned(self.owned):
                    n = min(6, self.heap_counts[slot], self.cfg.tray_capacity - self.tray)
                else:
                    n = min(1, self.cfg.tray_capacity - self.tray)
                if n <= 0:
                    self.recycle()
                    continue
                if not plan["reachable_together"]:
                    self.walk_x(self.stand_x_for(plan["heap_range"]))
                self.drag_chocolate(n)
                if not plan["reachable_together"]:
                    self.walk_x(self.stand_x_for(plan["drop_range"]))
                self.heap_counts[slot] -= n
                self.tray += n
                self.maybe_eat()
            else:
                # Base flow: drag heap -> tear pad, click the pad chocolate.
                if self.pad >= self.cfg.pad_capacity:
                    self.walk_x(self.stand_x_for(plan["drop_range"] or plan["heap_range"]))
                    self.unwrap_pad_batch()
                    continue
                if not plan["reachable_together"]:
                    self.walk_x(self.stand_x_for(plan["heap_range"]))
                self.drag_chocolate(1)
                if not plan["reachable_together"]:
                    self.walk_x(self.stand_x_for(plan["drop_range"]))
                self.heap_counts[slot] -= 1
                self.pad += 1
                self.click()  # unwrap the pad chocolate straight away
                self.pad -= 1
                self.tray += 1
                self.maybe_eat()
            if self.tray >= self.cfg.tray_capacity:
                self.recycle()
                self.move_for_processing(slot, flow)
        if self.pad > 0 and self.challenge < 3:
            self.unwrap_pad_batch()
        self.buy_available()

    def active_flow(self) -> str:
        return "merge" if (self.cfg.peeler_owned(self.owned) or self.cfg.tongs_owned(self.owned)) else "base"

    def active_slots(self) -> list[int]:
        return [slot for slot in range(self.cfg.table_slots) if self.heap_counts[slot] > 0]

    # -- main ------------------------------------------------------------- #
    def run(self) -> dict:
        self.walk_to(self.cfg.pile_stand)
        while self.challenge < 3 and self.elapsed < self.max_ms:
            self.check_challenges()
            if self.challenge >= 3:
                break
            slots = self.active_slots()
            if not slots:
                if not self.fetch_and_pour():
                    # cannot make progress: out of stock or table full
                    self.buy_available()
                    if not self.active_slots() and not self.hand:
                        break
                    continue
                slots = self.active_slots()
            if not slots:
                continue
            flow = self.active_flow()
            self.process_heap(min(slots), flow)

        if (
            self.challenge < 3
            or self.milestones["c1_ms"] is None
            or self.milestones["c2_ms"] is None
        ):
            return {"completed": False, "total_ms": None, "milestones": self.milestones}
        return {
            "completed": True,
            "c1_ms": self.milestones["c1_ms"],
            "c2_ms": self.milestones["c2_ms"],
            "manual_ms": self.elapsed,
            "foil_at_c2": self.foil,
            "recycled": self.recycled,
            "auto_recycled": self.auto_recycled,
            "manual_crates": self.manual_crates,
            "boxes_processed": self.boxes_processed,
            "recycles": self.recycles,
            "purchases": dict(self.purchases),
            "owned": sorted(self.owned),
            "eat_count": self.eat_count,
            "walk_ms": self.walk_ms,
            "action_ms": self.action_ms,
        }


# --------------------------------------------------------------------------- #
# Simulation: inspection mode (challenge 3)
# --------------------------------------------------------------------------- #
def simulate_hunt(
    cfg: Config,
    profile: dict,
    rng: random.Random,
    start_elapsed: float,
    start_foil: float,
    owned_at_c2: set[str],
    eat_count: int = 0,
) -> dict:
    """Inspection mode: the capped automatic line makes each piece a hunt unit."""
    jitter = Jitter(rng)
    owned = set(owned_at_c2)
    foil = float(start_foil)
    elapsed = float(start_elapsed)
    aim = float(profile["aimMs"])
    interval = float(profile["actionIntervalMs"])
    rate = cfg.check_rate(owned)
    pieces = 0
    spawn_ms: float | None = None
    detectors: list[str] = []
    max_ms = start_elapsed + 900_000.0

    # Challenge 2 completes on the tech-board click that installs the third
    # machine, so the inspection phase starts with the player already standing
    # at the tech board: T3 detectors are bought with a board CLICK (human
    # cadence), not a fresh round trip.
    def board_click_ms() -> float:
        return interval * jitter()

    while elapsed < max_ms:
        # Buy the next affordable detector; the line keeps running.
        for node_id in T3_ORDER:
            if node_id in owned:
                continue
            if any(required not in owned for required in cfg.requires(node_id)):
                break
            if cfg.unlock_challenge(node_id) > 3:
                break
            cost = cfg.cost(node_id)
            if foil >= cost - 1e-9:
                click = board_click_ms()
                elapsed += click
                foil += rate * click / 1000.0  # income while clicking the board
                foil -= cost
                owned.add(node_id)
                detectors.append(node_id)
                if node_id == "t3-magnet":
                    rate = cfg.check_rate(owned)
                break
        # One chocolate piece on the capped line.
        dt = (1000.0 / rate) * jitter()
        elapsed += dt
        foil += rate * dt / 1000.0
        pieces += 1
        if pieces >= cfg.guard(owned) or rng.random() < golden_chance(cfg, pieces, owned):
            spawn_ms = elapsed
            break

    if spawn_ms is None:
        spawn_ms = elapsed
    claim_overhead_ms = 600.0 + aim * 1.5
    return {
        "spawn_ms": spawn_ms,
        "hunt_ms": spawn_ms - start_elapsed,
        "hunt_pieces": pieces,
        "detectors": detectors,
        "total_hunt_ms": (spawn_ms - start_elapsed) + claim_overhead_ms,
        "claim_overhead_ms": claim_overhead_ms,
        "foil_end": foil,
    }


def simulate_run(cfg: Config, profile: dict, rng: random.Random, eat_policy: str) -> dict:
    manual = ManualRun(cfg, profile, rng, eat_policy)
    result = manual.run()
    if not result["completed"]:
        return {
            "completed": False,
            "total_ms": None,
            "c1_ms": result["milestones"]["c1_ms"],
            "c2_ms": result["milestones"]["c2_ms"],
            "golden_spawn_ms": None,
            "hunt_pieces": None,
            "detectors": [],
            "purchases": result.get("purchases", {}),
        }
    hunt = simulate_hunt(
        cfg,
        profile,
        rng,
        result["c2_ms"],
        result["foil_at_c2"],
        set(result["owned"]),
        result.get("eat_count", 0),
    )
    return {
        "completed": True,
        "c1_ms": result["c1_ms"],
        "c2_ms": result["c2_ms"],
        "manual_ms": result["manual_ms"],
        "walk_ms": result["walk_ms"],
        "action_ms": result["action_ms"],
        "golden_spawn_ms": hunt["spawn_ms"],
        "hunt_ms": hunt["hunt_ms"],
        "total_ms": hunt["spawn_ms"] + hunt["claim_overhead_ms"],
        "hunt_pieces": hunt["hunt_pieces"],
        "detectors": hunt["detectors"],
        "purchases": result["purchases"],
        "foil_at_c2": result["foil_at_c2"],
        "recycled": result["recycled"],
        "auto_recycled": result["auto_recycled"],
        "manual_crates": result["manual_crates"],
        "boxes_processed": result["boxes_processed"],
        "recycles": result["recycles"],
        "eat_count": result["eat_count"],
    }


# --------------------------------------------------------------------------- #
# Optional full clear (all 24,000 chocolates) - reported separately, not a gate
# --------------------------------------------------------------------------- #
def estimate_full_clear(cfg: Config, profile: dict) -> dict:
    """Rough optional estimate: every chocolate processed with all T1 tools.

    The normal 3-5 minute goal explicitly does not require clearing the stock
    (docs/06 + docs/10 section 6 + docs/12 section 8); this figure is
    informational only.
    """
    interval = float(profile["actionIntervalMs"])
    gloves = cfg.gloves_mult
    sugar_mult = cfg.sugar_action_mult
    boxes = cfg.crates * cfg.boxes_per_crate
    chocolates = cfg.total_chocolates
    recycles = math.ceil(chocolates / cfg.tray_capacity)
    drags = math.ceil(chocolates / 6)  # Peeler: 6 chocolates per hold-right drag
    hand = cfg.hand_capacity_stack
    crate_trips = math.ceil(cfg.boxes_per_crate / hand)
    pile_dist = math.hypot(cfg.pile_stand[0] - cfg.bench[0], cfg.pile_stand[1] - cfg.bench[1])
    press_dist = math.hypot(cfg.press_stand[0] - cfg.bench[0], cfg.press_stand[1] - cfg.bench[1])
    walk_ms = (
        cfg.crates * crate_trips * 2.0 * pile_dist / cfg.player_speed * 1000.0
        + recycles * 2.0 * press_dist / cfg.player_speed * 1000.0
    )

    def settle_ms(raw_ms: float) -> float:
        return raw_ms * gloves / sugar_mult

    total = walk_ms
    total += cfg.crates * float(profile["aimMs"])
    total += cfg.crates * interval  # pry click (crowbar)
    total += (boxes - cfg.crates) * interval  # takeBox clicks
    total += boxes * interval  # placeBox clicks
    total += boxes * (interval + settle_ms(cfg.pour_settle_ms))  # pour per box
    total += drags * (cfg.drag_chocolate_ms + cfg.drop_settle_ms)
    total += recycles * (cfg.drag_ms + settle_ms(cfg.timings.get("press", 1050.0)))
    total += recycles * interval  # eat (Sugar Rush upkeep)
    return {
        "profile": profile.get("name", "?"),
        "total_chocolates": chocolates,
        "total_ms": total,
        "walk_ms": walk_ms,
        "boxes": boxes,
        "recycles": recycles,
        "drags": drags,
    }


# --------------------------------------------------------------------------- #
# Aggregation / reporting
# --------------------------------------------------------------------------- #
def summarize_profile(runs: list[dict]) -> dict:
    completed = [run for run in runs if run["completed"]]
    total = [run["total_ms"] for run in completed]
    c1 = [run["c1_ms"] for run in completed]
    c2 = [run["c2_ms"] for run in completed]
    hunt = [run["hunt_ms"] for run in completed]
    spawn = [run["golden_spawn_ms"] for run in completed]
    pieces = [float(run["hunt_pieces"] or 0) for run in completed]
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
        "hunt_ms": distribution(hunt),
        "golden_spawn_ms": distribution(spawn),
        "total_ms": distribution(total),
        "hunt_pieces": distribution(pieces),
        "detectors_mean": statistics.fmean(detector_counts) if detector_counts else 0.0,
        "boxes_processed_mean": statistics.fmean([run.get("boxes_processed") or 0 for run in completed]) if completed else 0.0,
        "recycles_mean": statistics.fmean([run.get("recycles") or 0 for run in completed]) if completed else 0.0,
        "manual_crates_mean": statistics.fmean([run.get("manual_crates") or 0 for run in completed]) if completed else 0.0,
        "walk_ms_mean": statistics.fmean([run.get("walk_ms") or 0 for run in completed]) if completed else 0.0,
        "action_ms_mean": statistics.fmean([run.get("action_ms") or 0 for run in completed]) if completed else 0.0,
        "recycled_mean": statistics.fmean([run.get("recycled") or 0 for run in completed]) if completed else 0.0,
        "auto_recycled_mean": statistics.fmean([run.get("auto_recycled") or 0 for run in completed]) if completed else 0.0,
        "eat_mean": statistics.fmean([run.get("eat_count") or 0 for run in completed]) if completed else 0.0,
        "total_buckets": buckets,
    }


def run_profile(cfg: Config, profile_name: str, runs: int, seed_base: int, eat_policy: str) -> dict:
    profile = cfg.sim["profiles"][profile_name]
    results = []
    for index in range(runs):
        seed = (seed_base * 1_000_003 + PROFILE_ORDER.index(profile_name) * 100_003 + index * 7919) & 0xFFFFFFFF
        rng = random.Random(seed)
        results.append(simulate_run(cfg, profile, rng, eat_policy))
    summary = summarize_profile(results)
    summary["seed_base"] = seed_base
    summary["runs_requested"] = runs
    summary["full_clear"] = estimate_full_clear(cfg, profile)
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
    return {"checks": checks, "all_passed": all(item["passed"] for item in checks)}


# --------------------------------------------------------------------------- #
# Markdown output
# --------------------------------------------------------------------------- #
ASSUMPTIONS = """\
### Model assumptions (v0.7.2 - calibrated against the frozen contract values)

1. **Time base / gestures.** Input no longer waits for animations (docs/12
   section 1.4 + 4.1). A **discrete click** costs only the modelled human
   cadence `profile.actionIntervalMs` (aim/reach/click); the animation timings
   `pryPanelMs`, `takeBoxMs`, `placeBoxMs`, `unwrapMs`, `eatMs`, `buyMs` are
   visual only and add NO waiting time. Only genuinely blocking settles add
   time: **pour** = `sim.pourSettleMs` (1.4 s) per poured box, and the **press
   strike** = `timings.pressMs` (FOIL is credited at the strike). A
   **hold-right chocolate drag** costs `sim.dragChocolateMs` (650 ms) +
   `sim.dropSettleMs` (140 ms) per drag (1 chocolate base/Tongs, up to 6 with
   the Peeler). These two gesture constants are the documented calibration
   lever (retuned 700->650 / 180->140 to land the normal-median band); no node
   cost, autoRate, C1 or economy constant is touched. The **tray-to-press drag** costs `sim.dragMs` (900 ms). Work
   Gloves scale blocking settles by `timings.glovesMult` (0.6) and Sugar Rush
   speeds manual settles by 1/1.6; the human click cadence itself is not sped
   up. Every action/walk has seeded human-pace noise (Gaussian sigma 0.06,
   clamped 0.72-1.35).
2. **Walking (derived from tuning).** The room is 15x10x5; the table is 8.4x1.6
   with centre (0.9, 0.6) and box stations at x 0.35/1.40/2.45/3.50/4.55,
   z 0.95; the tear pad is at (-2.60, 0.95), the tray at (-1.75, 0.45), the
   press at (-0.55, 0.60). The player stands on the table's north work line
   (z = table centre z - width/2 - player radius = -0.50, the contract work
   triangle) at 3.0 m/s. A "bench" x is derived as the midpoint of the interval
   from which the pad, tray, first heap and press are all within the 2.6 m
   interact range; box placement / heap processing stands are derived per
   station from the same range maths. The crate pile front is derived from
   `layout.pile.origin` + `(crate + gap)` pitch + `crate.d`; the player stands
   `player.radius + 0.25 m` in front of it. Tech-board purchases are walked to
   the north-wall anchor (`layout.anchors.techBoard`) at 3.0 m/s plus one click
   per node. No distance is hard-coded.
3. **v0.7.2 manual flow.** Pry an exposed crate open (Crowbar also takes the
   first box in the same click; without the Crowbar pry + take are two clicks).
   Take chocolate boxes up to the hand capacity (1 base, 3 with Box Stack,
   batching the pile walks). Place each box on the first free table station and
   **pour** it (1.4 s blocking settle) into a deterministic 60-chocolate heap.
   Base flow: each hold-right drag moves 1 wrapped chocolate from the heap to
   the TEAR PAD (12 slots), then each click unwraps it into the BARE tray
   (24) - **2 gestures per chocolate**. Tongs merge take+unwrap into **1 drag
   per chocolate** (straight to the tray); the Peeler moves a whole layer of
   **6 chocolates per drag** (clamped by tray room / heap stock). The tray is
   recycled at the press for **1 bare chocolate = 1 FOIL** and challenge 1
   (15); wrapped chocolates on the pad cannot be pressed or eaten. The bulk
   stock (24,000) is never the constraint.
4. **Sugar Rush.** One BARE chocolate is eaten after the first unwrap (losing
   1 FOIL) to start a 120 s rush: blocking settles run 1.6x faster and the
   automatic line produces 1.25x more (still capped in inspection mode).
   `--eat-policy none` models a player who hoards every chocolate.
5. **Technology policy.** The default `passive` policy buys the Crowbar (12),
   then the cheap Conveyor (14, the first passive 2 FOIL/s), then the Tongs
   (26, half the base gestures), the Peeler (45, one drag per layer), then the
   Winder (24) and Auto Chute (35): 156 FOIL total - the minimum automation
   path, and the passive income starts early. `--policy tools-stack` models a
   tool-first player who also buys the optional Box Stack (174 FOIL, hand
   capacity 3 and fewer pile walks); `--policy full-tools` also buys the
   optional Work Gloves (234 FOIL, faster settles); `--policy necessary` is
   the strict tool-first 156-FOIL path without the early Conveyor;
   `--policy passive-stack` is the default plus the Box Stack. After every
   recycle and every emptied heap the player spends one walk to the tech board
   installing every node that is currently affordable, in that order. Auto
   production accrues continuously (also while walking), as `GW.core.tick`
   does, and its pieces count towards challenge 1 (as in core).
6. **Automation (deferred limitation).** Machines keep their old autoRates and
   passive behaviour; in v0.7.2 they do **not** remove manual actions and do
   **not** consume the crate pile or increment cratesOpened. The model reflects
   exactly that: only passive FOIL/chocolates.
7. **Inspection mode.** After challenge 2 the pile line is replaced by the
   capped automatic inspection line: `checkPiecesPerSec` = 6 chocolates/s
   (10.5 with the Foil Magnet), and each chocolate is one hunt unit:
   `p(n) = min(0.000233 * XRayMult * (1 + GrowthMult * n / 120), 0.35)` with the
   safety guard at 660 pieces (510 with Golden Tongs). The player walks to the
   tech board (one derived round trip + click) to buy the T3 detectors greedily
   with the FOIL produced by the same line, then notices, aims and claims the
   wrapper (fixed 600 ms + 1.5 x aimMs overhead). The modelled player does
   **not** keep doing manual box work during inspection.
8. **Stock.** 50 crates x 8 boxes x 60 wrapped chocolates = 24,000; a normal
   clear only processes the first few heaps of the first crate(s) - the
   redundant stock never blocks progress. A **full clear** of all 24,000 is
   optional; it is estimated separately and is **not** an acceptance gate.
9. **Not modelled.** Mis-clicks, dropping boxes, walking detours, finding the
   tear pad visually, title/loading time, pausing, the visual search for the
   golden wrapper, the pour/tear/held-chocolate animation polish, and skill
   differences beyond the three profiles. The tray is modelled as unavailable
   during the press settle (it is in the press). Numbers are a lower bound on
   real play time.
"""


def print_assumptions() -> None:
    print("## ASSUMPTIONS\n")
    print(ASSUMPTIONS.strip())
    print()


def print_profile_tables(report: dict) -> None:
    print("## RESULTS (in-game time from first successful action)\n")
    print("| profile | runs | completed | C1 p50 | C2 p50 | hunt p50 | total p50 | total mean |")
    print("|---|---|---|---|---|---|---|---|")
    for name in PROFILE_ORDER:
        if name not in report["profiles"]:
            continue
        summary = report["profiles"][name]
        print(
            "| {name} | {runs} | {rate:.1%} | {c1} | {c2} | {hunt} | {total} | {mean} |".format(
                name=name,
                runs=summary["runs"],
                rate=summary["completion_rate"],
                c1=fmt_ms(summary["c1_ms"]["p50"]),
                c2=fmt_ms(summary["c2_ms"]["p50"]),
                hunt=fmt_ms(summary["hunt_ms"]["p50"]),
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
            ("Challenge 2 (3 machines, 156 FOIL)", "c2_ms"),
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
        hunt = summary["hunt_pieces"]
        print(
            "Inspection hunt units: p50 **{p50:.0f}**, p95 **{p95:.0f}**; "
            "T3 detectors bought on average **{detectors:.2f} / 4**; "
            "boxes processed p50 **{boxes:.1f}**; tray recycles **{recycles:.1f}**; "
            "manual walk p50 **{walk}**; manual actions p50 **{act}**; "
            "manual recycled p50 **{recycled:.0f}** + passive **{auto:.0f}**.\n".format(
                p50=hunt["p50"] or 0.0,
                p95=hunt["p95"] or 0.0,
                detectors=summary["detectors_mean"],
                boxes=summary["boxes_processed_mean"],
                recycles=summary["recycles_mean"],
                walk=fmt_ms(summary["walk_ms_mean"]),
                act=fmt_ms(summary["action_ms_mean"]),
                recycled=summary.get("recycled_mean", 0.0),
                auto=summary.get("auto_recycled_mean", 0.0),
            )
        )


def print_full_clear(report: dict) -> None:
    print("## OPTIONAL FULL CLEAR (all 24,000 chocolates - reported separately, NOT a gate)\n")
    print("| profile | total | walk | boxes | layer drags (peeler) | tray recycles |")
    print("|---|---|---|---|---|---|")
    for name in PROFILE_ORDER:
        if name not in report["profiles"]:
            continue
        full = report["profiles"][name].get("full_clear") or {}
        if not full:
            continue
        print(
            "| {name} | {total} | {walk} | {boxes} | {drags} | {recycles} |".format(
                name=name,
                total=fmt_ms(full.get("total_ms")),
                walk=fmt_ms(full.get("walk_ms")),
                boxes=full.get("boxes"),
                drags=full.get("drags"),
                recycles=full.get("recycles"),
            )
        )
    print()
    print(
        "The contract only targets the normal clear (a small part of the stock); clearing\n"
        "all 24,000 is optional slow play and is deliberately not an acceptance gate.\n"
    )


def print_gap_analysis(report: dict) -> None:
    print("## ACCEPTANCE GAP ANALYSIS (docs/09 section 1.3 + docs/10 section 6 + docs/12 section 8)\n")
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
            "Node costs, prerequisites, C1/C2, autoRates and the golden constants are\n"
            "FROZEN by contract; the v0.7.2 timings are frozen too. The remaining model\n"
            "levers are action cadence / gesture assumptions and optional tech policy:\n"
            "\nUseful calibration commands (all read src/tuning.json, none write it):\n"
            "  python tools/balance_sim.py --timing-scale 0.9\n"
            "  python tools/balance_sim.py --policy necessary --runs 300\n"
            "  python tools/balance_sim.py --policy full-tools --runs 300\n"
        )


def print_json(report: dict) -> None:
    print("## JSON RESULTS\n")
    print("```json")
    print(json.dumps(report, indent=2, ensure_ascii=False))
    print("```")


# --------------------------------------------------------------------------- #
# CLI
# --------------------------------------------------------------------------- #
def parse_profiles(raw: str) -> list[str]:
    names = [part.strip() for part in raw.split(",") if part.strip()]
    unknown = [name for name in names if name not in PROFILE_ORDER]
    if unknown:
        raise SystemExit(f"unknown profile(s): {', '.join(unknown)} (choose from {', '.join(PROFILE_ORDER)})")
    return names


def build_report(cfg: Config, profile_names: list[str], runs: int, seed_base: int, eat_policy: str) -> dict:
    profiles = {}
    for name in profile_names:
        profiles[name] = run_profile(cfg, name, runs, seed_base, eat_policy)
    report = {
        "generated_at": _dt.datetime.now().isoformat(timespec="seconds"),
        "tool": "tools/balance_sim.py",
        "model": "v0.7.2 pour->table-heap->drag->pad/tray manual flow + capped inspection hunt",
        "tuning_path": "src/tuning.json",
        "tuning_version": cfg.version,
        "timing_scale": cfg.timing_scale,
        "policy": cfg.policy,
        "walk": cfg.walk,
        "pad_capacity": cfg.pad_capacity,
        "tray_capacity": cfg.tray_capacity,
        "hand_capacity": cfg.hand_capacity,
        "purchase_order": list(cfg.purchase_order),
        "eat_policy": eat_policy,
        "runs_per_profile": runs,
        "effective_tuning": cfg.effective_tuning_summary(),
        "targets_ms": TARGETS,
        "profiles": profiles,
    }
    if all(name in profiles for name in PROFILE_ORDER):
        report["gap_analysis"] = gap_analysis(report)
    else:
        report["gap_analysis"] = {"checks": [], "all_passed": None, "note": "gap analysis needs slow+normal+fast"}
    return report


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Balance simulator for The Golden Wrapper v0.7.2 (stdlib only).",
        formatter_class=argparse.ArgumentDefaultsHelpFormatter,
    )
    parser.add_argument("--runs", type=int, default=None, help="runs per profile (default from tuning.sim.runsPerProfile)")
    parser.add_argument("--profiles", default="slow,normal,fast", help="comma-separated player profiles")
    parser.add_argument("--seed", type=int, default=1, help="base RNG seed (runs are reproducible)")
    parser.add_argument(
        "--eat-policy",
        choices=("early", "none"),
        default="early",
        help="eat one bare chocolate early for Sugar Rush, or hoard every chocolate",
    )
    parser.add_argument("--timing-scale", type=float, default=1.0, help="multiply every blocking animation duration (calibration lever)")
    parser.add_argument(
        "--policy",
        choices=tuple(POLICIES.keys()),
        default=DEFAULT_POLICY,
        help="modelled player purchase policy",
    )
    parser.add_argument("--pad-capacity", type=int, default=None, help="override the tear-pad capacity (calibration lever)")
    parser.add_argument("--no-walk", action="store_true", help="disable walking between pile/table/press (sensitivity only)")
    parser.add_argument("--json-out", type=Path, default=None, help="also write the JSON report to this path")
    args = parser.parse_args(argv)

    if not TUNING_PATH.exists():
        print(f"[balance_sim] ERROR: missing {TUNING_PATH}", file=sys.stderr)
        return 1
    if args.timing_scale <= 0:
        print("[balance_sim] ERROR: --timing-scale must be > 0", file=sys.stderr)
        return 1
    tuning = json.loads(TUNING_PATH.read_text(encoding="utf-8"))
    cfg = Config(
        tuning,
        timing_scale=args.timing_scale,
        policy=args.policy,
        walk=not args.no_walk,
        pad_capacity=args.pad_capacity,
    )
    runs = args.runs if args.runs is not None else int(cfg.sim.get("runsPerProfile", 1000))
    if runs < 1:
        print("[balance_sim] ERROR: --runs must be >= 1", file=sys.stderr)
        return 1
    profile_names = parse_profiles(args.profiles)
    report = build_report(cfg, profile_names, runs, args.seed, args.eat_policy)

    print("# The Golden Wrapper - v0.7.2 balance simulation\n")
    print(
        "Source: `src/tuning.json` (version {version}), profiles: {profiles}, "
        "{runs} runs each, eat-policy `{eat}`, policy `{policy}`.\n".format(
            version=cfg.version,
            profiles=", ".join(profile_names),
            runs=runs,
            eat=args.eat_policy,
            policy=cfg.policy,
        )
    )
    print(f"Model settings: {cfg.timing_summary()}.\n")
    print_assumptions()
    print_profile_tables(report)
    print_full_clear(report)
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
