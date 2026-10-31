#!/usr/bin/env python3
"""Balance simulator for THE GOLDEN WRAPPER v0.7.1 (pure rules, no game engine).

v0.7.1 flow: crate pile -> chocolate box (60 WRAPPED chocolates) -> take wrapped
chocolate to the TEAR PAD (capacity 12) -> unwrap it -> BARE chocolate on the
tray (capacity 24) -> drag the tray to the press (1 bare chocolate = 1 FOIL).
Tongs merge take+unwrap into one action (1 chocolate), the Peeler merges a whole
3x2 layer (6 chocolates) into one action; the base flow needs 2 actions per
chocolate (take + unwrap). Challenge 1 = 15 recycled bare chocolates; challenge
2 = conveyor + winder + chute (156 FOIL including prerequisites); challenge 3 =
inspection mode where the capped automatic line (6 pieces/s, 10.5 with the Foil
Magnet) turns every chocolate into a golden-wrapper hunt unit.

Manual loop (normal clear only - the 24,000 stock is redundant; a full clear is
optional slow play and is reported separately, NOT a gate):

    walk to the crate pile -> pry a crate open -> take chocolate boxes (hand
    capacity 1, or 3 with Box Stack, batching the walk) -> walk back to the
    table -> place each box on one of the 5 table slots -> open it -> take
    wrapped chocolates to the tear pad -> unwrap them to the bare tray (or use
    the Tongs/Peeler merge) -> walk the full tray to the press (+FOIL) ->
    challenge 1 at 15 -> buy nodes on the tech board -> challenge 2 when
    conveyor+winder+chute are installed -> inspection mode.

The tool reads the single source of truth `src/tuning.json` (game + simulator),
prints model ASSUMPTIONS, milestone distributions, the acceptance gap analysis,
the optional full-clear estimate and machine-readable JSON. Standard library
only (Windows, system Python 3.13: `python tools/balance_sim.py`). The tool only
reads src/tuning.json; only action timings / pad capacity / hunt pacing / the
new node cost are calibration levers (node costs, C1/C2, autoRates and the base
hunt constants are frozen by contract).

Usage examples
--------------
    python tools/balance_sim.py
    python tools/balance_sim.py --runs 1000 --profiles slow,normal,fast
    python tools/balance_sim.py --timing-scale 0.9 --json-out .tmp/balance-v071.json
    python tools/balance_sim.py --pad-capacity 12 --policy tools-stack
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
# successful action; frozen by contract docs/09 section 1.3 + docs/10 section 6).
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


# --------------------------------------------------------------------------- #
# Tuning view
# --------------------------------------------------------------------------- #
class Config:
    """Convenience view over the frozen v0.7.1 tuning values the model needs."""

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
        self.drag_ms = float(tuning["sim"].get("dragMs", 900))
        self.sim = dict(tuning["sim"])
        self.timing_scale = float(timing_scale)
        self.policy = policy if policy in POLICIES else DEFAULT_POLICY
        self.purchase_order = list(POLICIES[self.policy])
        self.walk = bool(walk)

        # Walking targets reconstructed from the frozen scene plan
        # (contract section 1.1): pile west wall, table centre-east, tear pad
        # near x=2.45, tray near x=2.8, press near x=3.8, player speed 3 m/s.
        layout = tuning["layout"]
        self.player_speed = float(layout["player"]["speed"])
        self.player_radius = float(layout["player"]["radius"])
        self.pile_front_x = -4.60 + float(self.crate_dim["d"]) / 2.0
        self.pile_stand_x = self.pile_front_x + self.player_radius + 0.25
        self.pile_stand_z = -2.10 + 3.0 * float(self.crate_dim["w"])
        table = layout["table"]
        self.table_stand_z = 0.5 + float(table["width"]) / 2.0 + self.player_radius + 0.2
        self.slot_points = [(float(slot["x"]), self.table_stand_z) for slot in table["boxSlots"]]
        self.tray_point = (float(table["tray"]["x"]), self.table_stand_z)
        self.pad_point = (float(table["tearPad"]["x"]), self.table_stand_z)
        self.press_point = (float(table["press"]["x"]), self.table_stand_z)
        self.spawn_point = (0.9, -1.9)
        self.table_center_point = (0.9, self.table_stand_z)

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

    def timing_summary(self) -> str:
        keys = (
            "pry",
            "pryAndTake",
            "takeBox",
            "placeBox",
            "openBox",
            "takeWrapped",
            "unwrap",
            "takeAndUnwrap",
            "unwrapLayer",
            "press",
            "eat",
        )
        pieces = ", ".join(f"{key} {self.timings[key]:.0f}" for key in keys if key in self.timings)
        walk = "walking on" if self.walk else "walking off"
        return (
            f"action ms ({self.timing_scale:.2f}x): {pieces}; pad {self.pad_capacity}; "
            f"tray {self.tray_capacity}; hand {self.hand_capacity}/{self.hand_capacity_stack}; "
            f"policy {self.policy}; {walk}"
        )

    def effective_tuning_summary(self) -> dict:
        return {
            "timing_scale": self.timing_scale,
            "timings_ms": {key: round(value, 3) for key, value in self.timings.items()},
            "gloves_mult": self.gloves_mult,
            "drag_ms": self.drag_ms,
            "pad_capacity": self.pad_capacity,
            "tray_capacity": self.tray_capacity,
            "hand_capacity": self.hand_capacity,
            "hand_capacity_stack": self.hand_capacity_stack,
            "table_slots": self.table_slots,
            "crates": self.crates,
            "boxes_per_crate": self.boxes_per_crate,
            "chocolates_per_box": self.chocolates_per_box,
            "total_chocolates": self.total_chocolates,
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
            "geometry": {
                "pile_stand": [round(self.pile_stand_x, 3), round(self.pile_stand_z, 3)],
                "table_stand_z": round(self.table_stand_z, 3),
                "slot_points": [[round(x, 3), round(z, 3)] for x, z in self.slot_points],
                "tray_point": [round(self.tray_point[0], 3), round(self.tray_point[1], 3)],
                "pad_point": [round(self.pad_point[0], 3), round(self.pad_point[1], 3)],
                "press_point": [round(self.press_point[0], 3), round(self.press_point[1], 3)],
                "player_speed": self.player_speed,
            },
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
    """One normal clear: walk, carry boxes, take wrapped, unwrap, recycle, buy."""

    def __init__(self, cfg: Config, profile: dict, rng: random.Random, eat_policy: str) -> None:
        self.cfg = cfg
        self.rng = rng
        self.jitter = Jitter(rng)
        self.interval = float(profile["actionIntervalMs"])
        self.aim = float(profile["aimMs"])
        self.trip = float(profile["purchaseTripMs"])
        self.eat_policy = eat_policy
        self.max_ms = 2_400_000.0

        self.elapsed = 0.0
        self.foil = 0.0
        self.recycled = 0.0
        self.challenge = 1
        self.owned: set[str] = set()
        self.sugar_until = -1.0
        self.ate = False
        self.pad = 0
        self.tray = 0
        self.hand: list[dict] = []
        self.table: list[dict | None] = [None] * cfg.table_slots
        self.slot = -1
        self.open_crate = False
        self.crate_boxes_left = 0
        self.pile_crates_left = cfg.crates
        self.manual_crates = 0
        self.boxes_processed = 0
        self.recycles = 0
        self.walk_ms = 0.0
        self.action_ms = 0.0
        self.position = cfg.spawn_point
        self.purchases: dict[str, float] = {}
        self.milestones: dict[str, float | None] = {"c1_ms": None, "c2_ms": None}
        self.eat_count = 0

    # -- world helpers ---------------------------------------------------- #
    def sugar_active(self) -> bool:
        return self.elapsed < self.sugar_until

    def duration_mult(self) -> float:
        return 1.0 / self.cfg.sugar_action_mult if self.sugar_active() else 1.0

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

    def work_point(self) -> tuple[float, float]:
        return self.cfg.slot_points[self.slot] if self.slot >= 0 else self.cfg.table_center_point

    # -- clock ------------------------------------------------------------ #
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
        self.check_challenges()
        return total

    def action(self, anim_ms: float) -> None:
        before = self.elapsed
        anim = anim_ms * self.cfg.gloves_factor(self.owned)
        duration = (self.interval + anim) * self.duration_mult() * self.jitter()
        self.gap(duration)
        self.action_ms += self.elapsed - before

    def board_trip(self) -> None:
        self.gap(self.trip * self.jitter())

    def check_challenges(self) -> None:
        if self.challenge == 1 and self.recycled >= self.cfg.c1_bars:
            self.challenge = self.cfg.c1_unlock
            self.milestones["c1_ms"] = self.elapsed
        if self.challenge == 2 and all(node in self.owned for node in self.cfg.challenge2_nodes):
            self.challenge = self.cfg.c2_unlock
            self.milestones["c2_ms"] = self.elapsed

    def buy_available(self) -> None:
        while self.challenge < 3:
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
            if not batch:
                break
            self.board_trip()
            for node_id in batch:
                self.foil -= self.cfg.cost(node_id)
                self.owned.add(node_id)
                self.purchases[node_id] = self.elapsed
            self.check_challenges()
            if self.challenge >= 3:
                break

    # -- manual actions --------------------------------------------------- #
    def recycle(self) -> None:
        """Walks the BARE tray to the press: +FOIL/chocolatesRecycled, C1."""
        if self.tray <= 0:
            return
        count = self.tray
        self.tray = 0
        self.foil += count
        self.recycled += count
        self.recycles += 1
        self.walk_to(self.cfg.press_point)
        self.action(self.cfg.drag_ms)
        self.action(self.cfg.timings["press"])
        self.walk_to(self.work_point())
        self.check_challenges()
        self.buy_available()

    def maybe_eat(self) -> None:
        if self.eat_policy != "early" or self.ate or self.sugar_active() or self.tray <= 0:
            return
        self.action(self.cfg.timings["eat"])
        self.tray -= 1
        self.sugar_until = self.elapsed + self.cfg.sugar_ms
        self.ate = True
        self.eat_count += 1

    def flush_pad(self) -> None:
        """Unwrap the tear pad into the bare tray (clamped by tray free space)."""
        while self.pad > 0 and self.challenge < 3:
            if self.tray >= self.cfg.tray_capacity:
                self.recycle()
                continue
            room = self.cfg.tray_capacity - self.tray
            n = min(self.pad, room)
            self.action(self.cfg.timings["unwrap"])
            self.pad -= n
            self.tray += n
            self.maybe_eat()

    def take_wrapped(self) -> None:
        self.action(self.cfg.timings["takeWrapped"])
        self.pad += 1

    def merge_tongs(self) -> None:
        """Tongs: take 1 + unwrap 1 in one action, straight to the bare tray."""
        self.action(self.cfg.timings["takeAndUnwrap"])
        self.tray += 1
        self.maybe_eat()

    def merge_peeler(self, remaining: int) -> int:
        """Peeler: take + unwrap a whole layer (6, clamped by tray room/stock)."""
        room = self.cfg.tray_capacity - self.tray
        n = min(6, remaining, room)
        self.action(self.cfg.timings["unwrapLayer"])
        self.tray += n
        self.maybe_eat()
        return n

    # -- crate / box handling --------------------------------------------- #
    def open_new_crate(self) -> None:
        self.action(self.aim)  # find and face an exposed crate
        if "t1-crowbar" in self.owned:
            self.action(self.cfg.timings["pryAndTake"])  # pry panel + first box
            self.open_crate = True
            self.crate_boxes_left = self.cfg.boxes_per_crate - 1
            self.hand.append({"chocolates": self.cfg.chocolates_per_box})
        else:
            self.action(self.cfg.timings["pry"])
            self.open_crate = True
            self.crate_boxes_left = self.cfg.boxes_per_crate
        self.pile_crates_left -= 1

    def take_boxes_from_crate(self) -> None:
        capacity = self.cfg.hand_limit(self.owned)
        want = min(capacity - len(self.hand), self.crate_boxes_left)
        for _ in range(want):
            self.action(self.cfg.timings["takeBox"])
            self.hand.append({"chocolates": self.cfg.chocolates_per_box})
            self.crate_boxes_left -= 1
        if self.crate_boxes_left <= 0 and self.open_crate:
            self.open_crate = False
            self.manual_crates += 1

    def free_slot(self) -> int | None:
        for slot in range(self.cfg.table_slots - 1, -1, -1):
            if self.table[slot] is None:
                return slot
        return None

    def place_hand_on_table(self) -> None:
        while self.hand:
            slot = self.free_slot()
            if slot is None:
                return
            self.walk_to(self.cfg.slot_points[slot])
            self.action(self.cfg.timings["placeBox"])
            self.table[slot] = self.hand.pop()
            self.slot = slot

    def process_box(self, slot: int) -> None:
        box = self.table[slot]
        if box is None:
            return
        self.slot = slot
        self.walk_to(self.cfg.slot_points[slot])
        self.action(self.cfg.timings["openBox"])
        remaining = box["chocolates"]
        while remaining > 0 and self.challenge < 3:
            if self.cfg.peeler_owned(self.owned):
                if self.tray >= self.cfg.tray_capacity:
                    self.recycle()
                    continue
                remaining -= self.merge_peeler(remaining)
            elif self.cfg.tongs_owned(self.owned):
                if self.tray >= self.cfg.tray_capacity:
                    self.recycle()
                    continue
                self.merge_tongs()
                remaining -= 1
            else:
                # base flow: take WRAPPED to the pad, then unwrap to the bare tray
                if self.pad >= self.cfg.pad_capacity:
                    self.flush_pad()
                    continue
                self.take_wrapped()
                remaining -= 1
                if remaining == 0 or self.pad >= self.cfg.pad_capacity:
                    self.flush_pad()
        if self.challenge < 3:
            self.flush_pad()
            box["chocolates"] = remaining
            if remaining <= 0:
                self.table[slot] = None
                self.boxes_processed += 1
            self.buy_available()

    def current_box_slots(self) -> list[int]:
        return [slot for slot in range(self.cfg.table_slots) if self.table[slot] is not None]

    # -- main ------------------------------------------------------------- #
    def run(self) -> dict:
        self.walk_to((self.cfg.pile_stand_x, self.cfg.pile_stand_z))
        while self.challenge < 3 and self.elapsed < self.max_ms:
            if not self.hand:
                if not self.open_crate:
                    self.open_new_crate()
                else:
                    self.walk_to((self.cfg.pile_stand_x, self.cfg.pile_stand_z))
                if not self.hand:
                    self.take_boxes_from_crate()
                if self.hand:
                    self.place_hand_on_table()
                if not self.hand:
                    continue
            slots = self.current_box_slots()
            if not slots:
                self.place_hand_on_table()
                slots = self.current_box_slots()
            if not slots:
                continue
            self.process_box(max(slots))

        if self.challenge < 3 or self.milestones["c1_ms"] is None or self.milestones["c2_ms"] is None:
            return {"completed": False, "total_ms": None, "milestones": self.milestones}
        return {
            "completed": True,
            "c1_ms": self.milestones["c1_ms"],
            "c2_ms": self.milestones["c2_ms"],
            "manual_ms": self.elapsed,
            "foil_at_c2": self.foil,
            "recycled": self.recycled,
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
) -> dict:
    """Inspection mode: the capped automatic line makes each piece a hunt unit."""
    jitter = Jitter(rng)
    owned = set(owned_at_c2)
    foil = float(start_foil)
    elapsed = float(start_elapsed)
    aim = float(profile["aimMs"])
    trip = float(profile["purchaseTripMs"])
    rate = cfg.check_rate(owned)
    pieces = 0
    spawn_ms: float | None = None
    detectors: list[str] = []
    max_ms = start_elapsed + 900_000.0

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
                elapsed += trip * jitter()
                foil += rate * trip / 1000.0  # income during the walk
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
    hunt = simulate_hunt(cfg, profile, rng, result["c2_ms"], result["foil_at_c2"], set(result["owned"]))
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
    (docs/06 + docs/10 section 6); this figure is informational only.
    """
    interval = float(profile["actionIntervalMs"])
    aim = float(profile["aimMs"])
    sugar_mult = cfg.sugar_action_mult
    gloves = cfg.gloves_mult

    boxes = cfg.crates * cfg.boxes_per_crate
    chocolates = cfg.total_chocolates
    recycles = math.ceil(chocolates / cfg.tray_capacity)
    takes = math.ceil(chocolates / 6)  # Peeler merges take+unwrap for a layer
    hand = cfg.hand_capacity_stack
    crate_trips = math.ceil(cfg.boxes_per_crate / hand)

    slot_x = max(float(slot["x"]) for slot in cfg.tuning["layout"]["table"]["boxSlots"])
    to_table = math.hypot(slot_x - cfg.pile_stand_x, cfg.table_stand_z - cfg.pile_stand_z)
    to_press = math.hypot(cfg.press_point[0] - slot_x, 0.0)
    walk_ms = (
        cfg.crates * crate_trips * 2.0 * to_table / cfg.player_speed * 1000.0
        + recycles * 2.0 * to_press / cfg.player_speed * 1000.0
    )

    def action_ms(anim_ms: float) -> float:
        return (interval + anim_ms * gloves) / sugar_mult

    total = walk_ms
    total += cfg.crates * aim
    total += cfg.crates * action_ms(cfg.timings["pryAndTake"])
    total += (boxes - cfg.crates) * action_ms(cfg.timings["takeBox"])
    total += boxes * action_ms(cfg.timings["placeBox"])
    total += boxes * action_ms(cfg.timings["openBox"])
    total += takes * action_ms(cfg.timings["unwrapLayer"])
    total += recycles * (action_ms(cfg.drag_ms) + action_ms(cfg.timings["press"]))
    total += recycles * action_ms(cfg.timings["eat"])  # Sugar Rush upkeep
    return {
        "profile": profile.get("name", "?"),
        "total_chocolates": chocolates,
        "total_ms": total,
        "walk_ms": walk_ms,
        "boxes": boxes,
        "recycles": recycles,
        "takes": takes,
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
### Model assumptions (v0.7.1 - calibrated against the frozen contract values)

1. **Time base.** Every manual action costs `profile.actionIntervalMs` (human
   aim/reach/click cadence) **plus** the animation milliseconds in
   `src/tuning.json`: `timings.takeWrappedMs` (take 1 wrapped chocolate),
   `timings.unwrapMs` (unwrap the tear pad into the bare tray),
   `timings.takeAndUnwrapMs` (Tongs merge: take 1 + unwrap 1),
   `timings.unwrapLayerMs` (Peeler merge: take + unwrap a 3x2 layer of 6), and
   the box/crate/board timings (`pryMs`, `pryAndTakeMs`, `takeBoxMs`,
   `placeBoxMs`, `openBoxMs`, `pressMs`, `eatMs`; the tray-to-press drag uses
   `sim.dragMs`). Every action/walk has seeded human-pace noise (Gaussian
   sigma 0.06, clamped 0.72-1.35). Work Gloves shorten the animation part by
   `glovesMult` (0.6) when bought.
2. **Walking (3D flow).** The pile is on the west wall, the table in the middle,
   the tear pad near x=2.45, the tray near x=2.8 and the press near x=3.8. The
   model walks between them at `layout.player.speed` (3.0 m/s) using the frozen
   contract coordinates: one round trip per hand-load of boxes (crate pile <->
   table) and one walk to the press and back per tray recycle. One `aimMs` cost
   is paid per crate. Tech-board purchases are one `purchaseTripMs` walk per
   batch of affordable nodes.
3. **v0.7.1 manual flow.** Pry an exposed crate open (Crowbar also takes the
   first box; no Crowbar = pry + take are two actions). Take chocolate boxes up
   to the hand capacity (1 base, 3 with Box Stack, batching the pile walks) and
   place them on free table slots. Each box holds **60 WRAPPED** chocolates.
   Base flow: each left-click takes 1 **wrapped** chocolate from the open box
   onto the TEAR PAD (capacity 12), then each unwrap action moves up to the pad
   contents onto the BARE tray (capacity 24) - i.e. **2 actions per chocolate**
   with the base tools. Tongs merge take+unwrap into **1 action per
   chocolate**; the Peeler merges a whole layer into **1 action per 6
   chocolates** (partial layer when the tray has less room). The tray is
   recycled at the press for **1 bare chocolate = 1 FOIL** and challenge 1 (15);
   wrapped chocolates on the pad cannot be pressed or eaten. The modelling
   player fills the pad before unwrapping (pad capacity is a pipeline
   constraint here and is honoured by the model; it does not change the base
   action count, but it is a tunable value).
4. **Sugar Rush.** One BARE chocolate is eaten from the tray right after the
   first unwrap (losing 1 FOIL) to start a 120 s rush: manual action durations
   are divided by 1.6, automatic output is multiplied by 1.25 (still capped in
   inspection mode). Tongs/Peeler merged actions still need bare chocolates, so
   the eat can only happen after the first unwrap. `--eat-policy none` models a
   player who hoards every chocolate.
5. **Technology policy.** The default `passive` policy buys the Crowbar (12),
   then the cheap Conveyor (14, the first passive 2 FOIL/s), then the Tongs (26,
   half the base actions), the Peeler (45, one action per layer), then the
   Winder (24) and Auto Chute (35): 156 FOIL total - the minimum automation
   path, and the passive income starts early. `--policy tools-stack` models a
   tool-first player who also buys the optional Box Stack (174 FOIL, hand
   capacity 3 and fewer pile walks); `--policy full-tools` also buys the
   optional Work Gloves (234 FOIL, faster animations); `--policy necessary` is
   the strict tool-first 156-FOIL path without the early Conveyor;
   `--policy passive-stack` is the default plus the Box Stack. After every
   recycle and every emptied box the player spends one board trip installing
   every node that is currently affordable in that order. Auto production
   accrues continuously (also while walking), as `GW.core.tick` does.
6. **Automation (deferred limitation).** Machines keep their old autoRates and
   passive behaviour; in v0.7.1 they do **not** remove the new manual actions and
   do **not** consume the crate pile or increment cratesOpened. The model
   reflects exactly that: only passive FOIL/chocolates.
7. **Inspection mode.** After challenge 2 the pile line is replaced by the
   capped automatic inspection line: `checkPiecesPerSec` = 6 chocolates/s
   (10.5 with the Foil Magnet), and each chocolate is one hunt unit:
   `p(n) = min(0.000233 * XRayMult * (1 + GrowthMult * n / 120), 0.35)` with the
   safety guard at 660 pieces (510 with Golden Tongs). The player buys the T3
   detectors greedily with the FOIL produced by the same line, then notices,
   aims and claims the wrapper (fixed 600 ms + 1.5 x aimMs overhead). The
   modelled player does **not** keep doing manual box work during inspection.
8. **Stock.** 50 crates x 8 boxes x 60 wrapped chocolates = 24,000; a normal
   clear only processes the first few boxes of the first crate(s) - the
   redundant stock never blocks progress. A **full clear** of all 24,000 is
   optional; it is estimated separately and is **not** an acceptance gate
   (docs/06 + docs/10 section 6).
9. **Not modelled.** Mis-clicks, dropping boxes, walking detours, finding the
   tear pad visually, title/loading time, pausing, the visual search for the
   golden wrapper, multi-open-crate visuals/panel toss and the held-box visual
   (docs/10 section 6 says these are not part of the time model), and skill
   differences beyond the three profiles. Numbers are a lower bound on real
   play time.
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
            "boxes processed p50 **{boxes:.1f}**; manual walk p50 **{walk}**; "
            "manual actions p50 **{act}**.\n".format(
                p50=hunt["p50"] or 0.0,
                p95=hunt["p95"] or 0.0,
                detectors=summary["detectors_mean"],
                boxes=summary["boxes_processed_mean"],
                walk=fmt_ms(summary["walk_ms_mean"]),
                act=fmt_ms(summary["action_ms_mean"]),
            )
        )


def print_full_clear(report: dict) -> None:
    print("## OPTIONAL FULL CLEAR (all 24,000 chocolates - reported separately, NOT a gate)\n")
    print("| profile | total | walk | boxes | layer actions (peeler) | tray recycles |")
    print("|---|---|---|---|---|---|")
    for name in PROFILE_ORDER:
        if name not in report["profiles"]:
            continue
        full = report["profiles"][name].get("full_clear") or {}
        if not full:
            continue
        print(
            "| {name} | {total} | {walk} | {boxes} | {takes} | {recycles} |".format(
                name=name,
                total=fmt_ms(full.get("total_ms")),
                walk=fmt_ms(full.get("walk_ms")),
                boxes=full.get("boxes"),
                takes=full.get("takes"),
                recycles=full.get("recycles"),
            )
        )
    print()
    print(
        "The contract only targets the normal clear (a small part of the stock); clearing\n"
        "all 24,000 is optional slow play and is deliberately not an acceptance gate.\n"
    )


def print_gap_analysis(report: dict) -> None:
    print("## ACCEPTANCE GAP ANALYSIS (contract docs/09 section 1.3 + docs/10 section 6)\n")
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
            "Calibration levers allowed by docs/09+docs/10: action timings, tear-pad\n"
            "capacity, hunt pacing, new-node cost. Node costs, pre-requisites, C1/C2 and\n"
            "autoRates are frozen.\n"
            "\nUseful calibration commands (all read src/tuning.json, none write it):\n"
            "  python tools/balance_sim.py --timing-scale 0.9\n"
            "  python tools/balance_sim.py --pad-capacity 12 --runs 300\n"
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
        "model": "v0.7.1 wrapped->tear pad->bare tray manual flow + capped inspection hunt",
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
        description="Balance simulator for The Golden Wrapper v0.7.1 (stdlib only).",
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
    parser.add_argument("--timing-scale", type=float, default=1.0, help="multiply every action animation duration (calibration lever)")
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

    print("# The Golden Wrapper - v0.7.1 balance simulation\n")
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
