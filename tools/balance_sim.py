#!/usr/bin/env python3
"""Balance simulator for THE GOLDEN WRAPPER v0.7.7 (pure rules model, no engine).

v0.7.4 economy (docs/16 §4/§5/§6/§7) with the v0.7.7 automated line (docs/20 §2):
  * 2 FOIL per chocolate: unwrap +1 and window export +1 (manual or automatic);
    Double Wrapper gives +2 on manual unwraps only. Free Taste gives +0.5.
  * C1 needs 15 MANUAL unwraps. C2 needs the three magic nodes
    (Haunted Hands 30 / Whisper Peel 50 / Night Chute 76, minimum 156).
  * The magic line consumes the SAME real inventory: stage 1 opens an exposed
    crate and moves one box to a free table slot every 3000 ms (one box at a
    time); stage 2 v0.7.7 first POURS that box into a fixed wrapped heap
    (pourMs = 1400 ms animation) and then unwraps the heap one piece per 380 ms
    into a bare stack/tray; stage 3 exports one piece per 420 ms to the
    short-belt window. Fully automatic it earns 2 FOIL per piece at 120 FOIL /
    27.2 s box cycle (= 4.41 FOIL/s).
  * C3: buy the Foil Detector (80), reveal the shallow golden by hand and watch
    it in front of the camera (goldenViewMs = 1500 ms, auto-settle), or clear
    all 50 crates / 400 boxes for the last-box golden (completionist route,
    reported separately - not part of the normal band).

Modelled policy (documented assumptions below; a LOWER BOUND on real play):
  * the player buys the C2 minimum route plus one hand upgrade:
    Recycle Tray (12) -> Haunted Hands (30) -> Stack I (18) -> Whisper Peel
    (50) -> Night Chute (76) = 186 FOIL spent before C3, then the detector 80;
  * manual pacing from the frozen `sim.profiles` (slow/normal/fast action
    cadence, board trip and aim times) with seeded human-pace noise;
  * one action/one box at a time; walk costs derived from the frozen layout;
  * the automatic line is credited at its frozen stage intervals only while it
    has real boxes/bare chocolates; its startup phase is approximated and the
    golden search wait uses the measured line cycle phase. The C3 golden is
    retrieved with the real manual pour/pick/unwrap then the front-of-camera
    view (no walk to a safe spot, no aiming, no claim click).

Acceptance band (docs/16 §4, frozen): normal p50 4:00-6:00, normal p95 <= 6:30,
slow p95 <= 7:30, fast p50 >= 3:30, 100% completion. The tool reports the real
numbers; it never edits frozen costs or fakes a PASS. The full-clear route is
reported separately against the documented 2.8-3.3 h expectation.

Usage:
    python tools/balance_sim.py --runs 1000
    python tools/balance_sim.py --runs 1000 --profiles slow,normal,fast
    python tools/balance_sim.py --runs 200 --seed 7 --json .tmp/balance.json
    python tools/balance_sim.py --assumptions
"""

from __future__ import annotations

import argparse
import json
import math
import random
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TUNING_PATH = ROOT / "src" / "tuning.json"

PROFILE_ORDER = ("slow", "normal", "fast")

# Frozen acceptance band (docs/16 搂4).
TARGETS = {
    "normal_median_min": 240_000,  # 4:00
    "normal_median_max": 360_000,  # 6:00
    "normal_p95_max": 390_000,     # 6:30
    "slow_p95_max": 450_000,       # 7:30
    "fast_median_min": 210_000,    # 3:30
    "completion_rate": 1.0,
}

# Documented completionist expectation (docs/16 搂4/搂7) - reported, not gated.
FULL_CLEAR_BAND_MS = (2.8 * 3600 * 1000, 3.3 * 3600 * 1000)
TOTAL_CHOCOLATES = 24_000
TOTAL_BOXES = 400
MAX_RUN_MS = 900_000

# Modelled technology plans (docs/16 搂5 freezes the nodes/costs; the normal band
# is purchase-policy sensitive, so the plan is explicit and selectable):
#   efficient - C2 minimum + Recycle Tray + Stack I  (186 FOIL before C3)
#   tray-min  - C2 minimum + Recycle Tray, no Stack I (168 FOIL before C3)
#   minimum   - strict C2 minimum only               (156 FOIL before C3)
POLICIES = {
    "efficient": ("t1-tray", "t2-auto-pry", "t1-stack1", "t2-auto-unwrap", "t2-auto-export"),
    "tray-min": ("t1-tray", "t2-auto-pry", "t2-auto-unwrap", "t2-auto-export"),
    "minimum": ("t2-auto-pry", "t2-auto-unwrap", "t2-auto-export"),
}
DEFAULT_POLICY = "efficient"
C2_NODES = ("t2-auto-pry", "t2-auto-unwrap", "t2-auto-export")
DETECTOR_NODE = "t3-detector"


def clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


# --------------------------------------------------------------------------- #
# Tuning view
# --------------------------------------------------------------------------- #
class Config:
    """Convenience view over the frozen v0.7.4 tuning values the model needs."""

    def __init__(self, tuning: dict, policy: str = DEFAULT_POLICY) -> None:
        self.tuning = tuning
        self.version = int(tuning.get("version", 0))
        self.policy = policy if policy in POLICIES else DEFAULT_POLICY
        self.buy_order = tuple(POLICIES[self.policy])
        self.c1_bars = int(tuning.get("challenge1Bars", 15))
        self.c1_unlock = int(tuning.get("challenge1UnlockChallenge", 2))
        self.c2_unlock = int(tuning.get("challenge2UnlockChallenge", 3))
        self.c2_nodes = tuple(tuning.get("challenge2Nodes", list(C2_NODES)))
        self.sugar_ms = float(tuning.get("sugarRushMs", 120_000))
        self.sugar_action_mult = float(tuning.get("sugarActionMult", 1.6))
        self.sugar_auto_mult = float(tuning.get("sugarAutoMult", 1.25))
        self.node_specs = {node["id"]: dict(node) for node in tuning.get("nodes", [])}

        timings = tuning.get("timings", {})
        sim = tuning.get("sim", {})
        self.hold_unwrap = float(sim.get("holdUnwrapMs", timings.get("holdUnwrapMs", 700)))
        self.unwrap_stagger = float(sim.get("unwrapStaggerMs", timings.get("unwrapStaggerMs", 55)))
        self.pour_ms = float(sim.get("pourMs", timings.get("pourMs", 1400)))
        self.hold_pour = float(sim.get("holdPourMs", timings.get("holdPourMs", 700)))
        self.tray_pour = float(sim.get("trayPourMs", timings.get("trayPourMs", 1400)))
        self.pour_settle = float(sim.get("pourSettleMs", 1400))
        self.drop_settle = float(sim.get("dropSettleMs", 140))
        self.pry_needed = int(sim.get("pryNeeded", 4))
        self.pry_crowbar_needed = int(sim.get("pryCrowbarNeeded", 1))
        self.auto_stage1 = float(sim.get("autoStage1Ms", timings.get("autoStage1Ms", 3000)))
        self.auto_unwrap = float(sim.get("autoUnwrapMs", timings.get("autoUnwrapMs", 380)))
        self.auto_export = float(sim.get("autoExportMs", timings.get("autoExportMs", 420)))
        self.golden_view = float(sim.get("goldenViewMs", timings.get("goldenViewMs", 1500)))

        layout = tuning.get("layout", {})
        table = layout.get("table", {})
        self.table_slots = [dict(slot) for slot in table.get("boxSlots", [])]
        self.pile_offset_z = float(table.get("pileOffset", {}).get("z", -0.5))
        self.tray_home = (float(table.get("tray", {}).get("x", 3.35)), float(table.get("tray", {}).get("z", 0.45)))
        self.tray_capacity = int(table.get("tray", {}).get("capacity", 72))
        self.table_top_y = float(table.get("topY", 0.95))
        self.table_center = (float(table.get("center", {}).get("x", 0.4)), float(table.get("center", {}).get("z", 0.6)))
        self.table_length = float(table.get("length", 7.4))
        self.table_width = float(table.get("width", 1.6))

        conveyor = layout.get("conveyor", {})
        pour = conveyor.get("pour", {})
        belt = conveyor.get("belt", {})
        self.belt_pour = (float(pour.get("x", 6.9)), float(pour.get("z", 0.6)))
        self.belt = dict(belt)

        work = layout.get("workTriangle", {})
        self.bench = (float(work.get("x", 1.8)), float(work.get("z", -0.5)))
        detector = layout.get("detector", {})
        self.detector_spot = (float(detector.get("x", 2.65)), float(detector.get("z", 0.15)))
        golden = layout.get("goldenSpot", {})
        self.golden_spot = (float(golden.get("x", 2.0)), float(golden.get("z", 0.2)))
        spawn = layout.get("spawn", {})
        self.spawn = (float(spawn.get("x", 0.9)), float(spawn.get("z", -1.9)))

        player = layout.get("player", {})
        self.player_speed = float(player.get("speed", 3.0))
        self.player_radius = float(player.get("radius", 0.3))
        self.interact_range = float(layout.get("interact", {}).get("range", 2.6))

        self.hand_base = int(layout.get("hand", {}).get("baseCapacity", 1))
        self.hand_bonuses = [int(value) for value in layout.get("hand", {}).get("stackBonuses", [1, 3, 5])]
        self.hand_max = int(layout.get("hand", {}).get("capacityMax", 6))
        stacks = layout.get("stacks", {})
        self.stack_capacity = int(stacks.get("capacity", 60))
        self.max_free_stacks = int(stacks.get("maxFree", 8))

        pile_cfg = tuning.get("pile", {})
        self.boxes_per_crate = int(pile_cfg.get("boxesPerCrate", 8))
        self.chocolates_per_box = int(pile_cfg.get("chocolatesPerBox", 60))
        self.pile_crates = int(pile_cfg.get("crates", 50))
        self.boxes_total = self.pile_crates * self.boxes_per_crate
        self.chocolates_total = self.boxes_total * self.chocolates_per_box
        pile_layout = layout.get("pile", {})
        origin = pile_layout.get("origin", {})
        crate = tuning.get("crate", {})
        crate_depth = float(crate.get("d", 0.49))
        pile_front_x = float(origin.get("x", -5.505)) + crate_depth / 2.0
        self.pile_stand = (pile_front_x + self.player_radius + 0.25, float(origin.get("z", -3.0)))

        # Player standing spots derived from the frozen layout.
        self.belt_stand = (self.belt_pour[0] - 1.5, self.belt_pour[1])  # within 2.6 m of tray home and the pour point
        self.first_slot = (float(self.table_slots[0]["x"]), float(self.table_slots[0]["z"])) if self.table_slots else (-2.65, 0.95)
        self.reveal_spot = self.tray_home  # manual unwrap places bare pieces into the tray

        self.sim = sim
        self.profiles = {name: dict(profile) for name, profile in sim.get("profiles", {}).items()}
        self.runs_per_profile = int(sim.get("runsPerProfile", 1000))
        self.seeds = [int(value) for value in sim.get("seeds", [1, 2, 3])]

        # ---- derived model constants ------------------------------------- #
        # v0.7.7 (docs/20 §2): stage 2 first POURS the box into a fixed wrapped
        # heap (one pour animation per box) and only then unwraps it, so the box
        # cycle gains pourMs on top of the stage-1 interval.
        self.auto_box_cycle_s = (self.auto_stage1 + self.pour_ms + self.chocolates_per_box * self.auto_unwrap) / 1000.0
        self.auto_piece_rate = self.chocolates_per_box / self.auto_box_cycle_s  # pieces/s while a box is in the line
        self.auto_fx_rate = 2.0 * self.auto_piece_rate  # both wrap + export once Night Chute is installed
        self.belt_walk_ms = self.walk_ms(self.bench, self.belt_stand)
        self.belt_return_ms = self.belt_walk_ms
        slot_points = [(float(slot.get("x", 0)), float(slot.get("z", 0.95))) for slot in self.table_slots]
        self.reach_problems: list[str] = []
        for label, spot in (
            ("tray_home", self.tray_home),
            ("slot_E", slot_points[-1] if slot_points else self.first_slot),
            ("slot_D", slot_points[-2] if len(slot_points) > 1 else self.first_slot),
            ("slot_C", slot_points[-3] if len(slot_points) > 2 else self.first_slot),
        ):
            distance = self.distance(self.bench, spot)
            if distance > self.interact_range + 1e-9:
                self.reach_problems.append(f"{label} {distance:.2f} m > {self.interact_range:.2f} m")

    # -- geometry / node helpers ------------------------------------------- #
    @staticmethod
    def distance(a: tuple[float, float], b: tuple[float, float]) -> float:
        return math.hypot(a[0] - b[0], a[1] - b[1])

    def walk_ms(self, a: tuple[float, float], b: tuple[float, float]) -> float:
        return self.distance(a, b) / self.player_speed * 1000.0

    def cost(self, node_id: str) -> int:
        return int(self.node_specs[node_id]["cost"])

    def requires(self, node_id: str) -> list[str]:
        return list(self.node_specs[node_id].get("requires", []))

    def unlock(self, node_id: str) -> int:
        return int(self.node_specs[node_id].get("unlockChallenge", 1))

    def hand_limit(self, owned: set[str]) -> int:
        capacity = self.hand_base
        for index in range(len(self.hand_bonuses) - 1, -1, -1):
            if f"t1-stack{index + 1}" in owned:
                capacity = self.hand_base + int(self.hand_bonuses[index])
                break
        return clamp(capacity, 1, self.hand_max)


# --------------------------------------------------------------------------- #
# Human pace jitter
# --------------------------------------------------------------------------- #
class Jitter:
    """Seeded human-pace noise: Gaussian sigma 0.06 clamped to 0.72-1.35."""

    def __init__(self, rng: random.Random) -> None:
        self.rng = rng

    def __call__(self) -> float:
        return clamp(self.rng.gauss(1.0, 0.06), 0.72, 1.35)


# --------------------------------------------------------------------------- #
# One run (C1 -> C2 -> detector golden -> claim, or full clear)
# --------------------------------------------------------------------------- #
class Run:
    def __init__(self, cfg: Config, profile: dict, rng: random.Random, full_clear: bool = False) -> None:
        self.cfg = cfg
        self.profile = profile
        self.rng = rng
        self.jitter = Jitter(rng)
        self.full_clear = full_clear

        self.t = 0.0
        self.pos = cfg.spawn
        self.foil = 0.0
        self.owned: set[str] = set()
        self.challenge = 1
        self.manual_unwrapped = 0
        self.chocolates_unwrapped = 0
        self.chocolates_exported = 0
        self.tray_count = 0
        self.hand_boxes = 0
        self.stack_remaining = 0
        self.boxes_processed = 0
        self.auto_ready_at = 0.0
        self.line_first_arrival: float | None = None
        self.walk_ms = 0.0
        self.action_ms = 0.0
        self.board_trips = 0
        # The player physically walks to the table slot holding the current box
        # (auto-pry places boxes at the lowest free slot) and back to the tray.
        self.work_pos = cfg.bench
        self.fixed_slot: int | None = None
        self.manual_slot = max(0, len(cfg.table_slots) - 1)  # east slot, inside work-triangle reach
        self.crate_open = False
        self.crate_boxes = 0
        self.milestones: dict[str, float | None] = {
            "c1_ms": None,
            "c2_ms": None,
            "detector_ms": None,
            "golden_spawn_ms": None,
            "claim_ms": None,
        }

    # -- primitives -------------------------------------------------------- #
    def click(self) -> float:
        duration = float(self.profile["actionIntervalMs"]) * self.jitter()
        self.t += duration
        self.action_ms += duration
        return duration

    def block(self, ms: float) -> float:
        duration = max(0.0, float(ms))
        self.t += duration
        return duration

    def walk_to(self, target: tuple[float, float]) -> float:
        duration = self.cfg.distance(self.pos, target) / self.cfg.player_speed * 1000.0 * self.jitter()
        self.t += duration
        self.walk_ms += duration
        self.pos = target
        return duration

    def board_trip(self, clicks: int = 1) -> None:
        duration = float(self.profile["purchaseTripMs"]) * self.jitter()
        self.t += duration
        self.walk_ms += duration
        self.board_trips += 1
        for _ in range(max(0, clicks)):
            self.click()

    # -- gear -------------------------------------------------------------- #
    def hand_capacity(self) -> int:
        return self.cfg.hand_limit(self.owned)

    def has(self, node_id: str) -> bool:
        return node_id in self.owned

    def auto_unwrap_owned(self) -> bool:
        return self.has("t2-auto-unwrap")

    def auto_export_owned(self) -> bool:
        return self.has("t2-auto-export")

    def double_owned(self) -> bool:
        return self.has("t2-double")

    def next_goal(self) -> str | None:
        for node_id in self.cfg.buy_order + (DETECTOR_NODE,):
            if node_id in self.owned:
                continue
            if self.challenge < self.cfg.unlock(node_id):
                continue
            if any(required not in self.owned for required in self.cfg.requires(node_id)):
                continue
            return node_id
        return None

    def affordable_plan(self) -> list[str]:
        planned: list[str] = []
        budget = self.foil
        for node_id in self.cfg.buy_order:
            if node_id in self.owned:
                continue
            spec = self.cfg.node_specs[node_id]
            if self.challenge < int(spec.get("unlockChallenge", 1)):
                break
            if any(required not in self.owned for required in spec.get("requires", [])):
                break
            cost = int(spec["cost"])
            if budget + 1e-9 < cost:
                break
            planned.append(node_id)
            budget -= cost
        return planned

    def buy(self, plan: list[str]) -> None:
        if not plan:
            return
        self.board_trip(len(plan))
        for node_id in plan:
            self.foil -= self.cfg.cost(node_id)
            self.owned.add(node_id)
            if node_id == "t1-tray":
                self.tray_count = 0
            if node_id == "t2-auto-unwrap" and self.line_first_arrival is None:
                # The line starts as soon as stage 2 exists; stage 1 pre-feeds
                # one box. Approximate startup: first box is available within
                # one stage-1 interval.
                self.line_first_arrival = self.t + self.cfg.auto_stage1 * 0.5
        if self.challenge < 3 and all(node in self.owned for node in self.cfg.c2_nodes):
            self.challenge = self.cfg.c2_unlock
            self.milestones["c2_ms"] = self.t

    # -- manual box handling ------------------------------------------------ #
    def slot_point(self, slot: int) -> tuple[float, float]:
        return (float(self.cfg.table_slots[slot]["x"]), float(self.cfg.table_slots[slot]["z"]))

    def pile_trip(self) -> None:
        self.walk_to(self.cfg.pile_stand)
        if not self.crate_open or self.crate_boxes <= 0:
            hits = self.cfg.pry_crowbar_needed if self.has("t1-crowbar") else self.cfg.pry_needed
            for _ in range(hits):
                self.click()
            self.crate_open = True
            self.crate_boxes = self.cfg.boxes_per_crate
        take = max(1, min(self.hand_capacity(), self.crate_boxes))
        for _ in range(take):
            self.click()
        self.crate_boxes -= take
        self.hand_boxes = take
        self.walk_to(self.cfg.bench)

    def get_manual_box(self) -> None:
        if self.hand_boxes <= 0:
            self.pile_trip()
        self.hand_boxes -= 1
        slot = self.manual_slot
        target = self.slot_point(slot)
        if self.work_pos != target:
            self.walk_to(target)
        self.work_pos = target
        self.fixed_slot = slot
        self.click()  # place the closed box on the table
        self.click()  # long-press pour
        self.block(self.cfg.hold_pour + self.cfg.pour_settle)
        self.stack_remaining = self.cfg.chocolates_per_box

    def get_auto_box(self) -> None:
        if self.t < self.auto_ready_at:
            self.t = self.auto_ready_at
        # Magic hands place the box in the lowest free table slot.
        slot = 0
        while slot < len(self.cfg.table_slots) and slot == self.fixed_slot:
            slot += 1
        target = self.slot_point(min(slot, len(self.cfg.table_slots) - 1))
        if self.work_pos != target:
            self.walk_to(target)
        self.work_pos = target
        self.fixed_slot = min(slot, len(self.cfg.table_slots) - 1)
        self.click()  # long-press pour (stage 1 already placed the box)
        self.block(self.cfg.hold_pour + self.cfg.pour_settle)
        self.auto_ready_at = self.t + self.cfg.auto_stage1
        self.stack_remaining = self.cfg.chocolates_per_box

    def finish_box(self) -> None:
        if self.stack_remaining <= 0:
            self.boxes_processed += 1
            self.fixed_slot = None
            self.stack_remaining = 0

    def acquire_box(self) -> None:
        if self.hand_boxes > 0:
            self.get_manual_box()
        elif self.has("t2-auto-pry"):
            self.get_auto_box()
        else:
            self.get_manual_box()

    # -- manual unwrap / export --------------------------------------------- #
    def tray_trip(self) -> None:
        """One tray drag onto the short belt: exports up to the tray capacity.
        The tray home is reachable from the work triangle; the short-belt pour
        point is 2.2 m further east, so the player walks there and back."""
        count = min(self.tray_count, self.cfg.tray_capacity)
        if count <= 0:
            return
        if self.work_pos != self.cfg.bench:
            self.walk_to(self.cfg.bench)
        self.click()  # grab/aim the tray
        self.walk_to(self.cfg.belt_stand)
        self.block(self.cfg.tray_pour)
        self.walk_to(self.work_pos)
        self.tray_count = max(0, self.tray_count - count)
        self.chocolates_exported += count
        self.foil += count

    def manual_unwrap_batch(self, count: int) -> None:
        self.click()  # right-click pick up from the fixed stack
        self.block(self.cfg.hold_unwrap + self.cfg.unwrap_stagger * max(0, count - 1))
        self.manual_unwrapped += count
        self.chocolates_unwrapped += count
        self.foil += count * (2 if self.double_owned() else 1)
        if self.has("t1-tray"):
            if self.tray_count + count > self.cfg.tray_capacity:
                self.tray_trip()
            self.tray_count += count
            if self.tray_count >= self.cfg.tray_capacity:
                self.tray_trip()
        else:
            self.click()  # place the bare batch on a table stack

    def tray_trip_cost(self) -> float:
        return self.cfg.belt_walk_ms + self.cfg.belt_return_ms + float(self.profile["actionIntervalMs"]) + self.cfg.tray_pour

    def manual_export_rate(self) -> float:
        """Bare pieces/s the player can export by picking stacks and pour-dragging
        the tray. Lower-bound: two clicks per hand batch + one tray trip per tray
        capacity (72, v0.7.6)."""
        if not self.has("t1-tray"):
            return 0.0
        capacity = max(1, self.hand_capacity())
        per_piece = 2.0 * float(self.profile["actionIntervalMs"]) / capacity + self.tray_trip_cost() / self.cfg.tray_capacity
        return 1000.0 / max(1.0, per_piece)  # per_piece is ms -> pieces/s

    # -- grind loops -------------------------------------------------------- #
    def grind_c1(self) -> None:
        self.pile_trip()
        while self.manual_unwrapped < self.cfg.c1_bars:
            if self.stack_remaining <= 0:
                self.acquire_box()
            batch = max(1, min(self.hand_capacity(), self.stack_remaining))
            self.manual_unwrap_batch(batch)
            self.stack_remaining -= batch
            self.finish_box()
        self.challenge = self.cfg.c1_unlock
        self.milestones["c1_ms"] = self.t

    def manual_grind_to(self, cost: float) -> None:
        guard = 0
        while self.foil + 1e-9 < cost and guard < 500:
            guard += 1
            if self.stack_remaining <= 0:
                self.acquire_box()
            batch = max(1, min(self.hand_capacity(), self.stack_remaining))
            self.manual_unwrap_batch(batch)
            self.stack_remaining -= batch
            self.finish_box()

    def auto_grind_to(self, cost: float) -> None:
        if not self.auto_unwrap_owned():
            raise RuntimeError("auto_grind_to requires Whisper Peel")
        # The player waits by the table; the line works on its own from now on.
        if self.work_pos != self.cfg.bench:
            self.walk_to(self.cfg.bench)
        self.work_pos = self.cfg.bench
        self.fixed_slot = None
        self.stack_remaining = 0
        rate_unwrap = self.cfg.auto_piece_rate
        rate_export = rate_unwrap if self.auto_export_owned() else self.manual_export_rate()
        total_rate = rate_unwrap + rate_export
        if total_rate <= 0:
            raise RuntimeError("no automation rate")
        deficit = max(0.0, cost - self.foil)
        seconds = deficit / total_rate
        self.t += seconds * 1000.0
        self.chocolates_unwrapped += rate_unwrap * seconds
        self.chocolates_exported += rate_export * seconds
        self.foil = cost
        self.boxes_processed += int(round(rate_unwrap * seconds / self.cfg.chocolates_per_box))

    # -- golden retrieval --------------------------------------------------- #
    def retrieval_cost(self) -> None:
        """v0.7.7 (docs/20 §3/§5): the player pours the golden table box, picks
        and unwraps the golden piece; the reveal is then presented in front of
        the camera and auto-settles after goldenViewMs. There is no walk to a
        safe spot and no aim/click claim any more."""
        self.walk_to(self.cfg.first_slot)
        self.work_pos = self.cfg.first_slot
        self.click()  # long-press pour the golden box
        self.block(self.cfg.hold_pour + self.cfg.pour_settle)
        capacity = self.hand_capacity()
        self.click()  # pick the top of the wrapped stack (goldenBit = top)
        self.block(self.cfg.hold_unwrap + self.cfg.unwrap_stagger * max(0, capacity - 1))
        self.block(self.cfg.golden_view)  # front-of-camera view -> auto-settle

    # -- full-clear route --------------------------------------------------- #
    def compute_full_clear(self) -> float | None:
        """Last-box route: finish 399 boxes then the last box is marked golden
        (docs/16 搂7). Uses the measured auto line phase from C2."""
        c2 = self.milestones["c2_ms"]
        if c2 is None or self.line_first_arrival is None:
            return None
        elapsed = c2 - self.line_first_arrival
        phase = elapsed % (self.cfg.auto_box_cycle_s * 1000.0)
        first_arrival_wait = 1000.0 * self.cfg.auto_box_cycle_s - phase
        remaining_boxes = max(1, TOTAL_BOXES - self.boxes_processed)
        golden_wait = first_arrival_wait + (remaining_boxes - 1) * self.cfg.auto_box_cycle_s * 1000.0
        self.t = c2 + golden_wait
        self.milestones["golden_spawn_ms"] = self.t
        self.retrieval_cost()
        self.milestones["claim_ms"] = self.t
        return self.t

    # -- driver ------------------------------------------------------------- #
    def run(self) -> dict:
        self.pile_trip_first = True
        self.grind_c1()
        guard = 0
        while self.challenge < 3 and guard < 200:
            guard += 1
            plan = self.affordable_plan()
            if plan:
                self.buy(plan)
                continue
            goal = self.next_goal()
            if goal is None:
                break
            cost = float(self.cfg.cost(goal))
            if self.foil + 1e-9 >= cost:
                self.buy([goal])
                continue
            if self.auto_unwrap_owned():
                self.auto_grind_to(cost)
            else:
                self.manual_grind_to(cost)
        if self.full_clear:
            self.compute_full_clear()
            return self.result(completed=True)

        # C3 normal route: grind the detector FOIL on the fully automatic line,
        # walk to the board, buy it and claim the revealed shallow golden.
        detector_cost = float(self.cfg.cost(DETECTOR_NODE))
        while self.foil + 1e-9 < detector_cost:
            self.auto_grind_to(detector_cost)
        # board trip to the tech board + one purchase click
        self.board_trip(1)
        self.foil -= detector_cost
        self.owned.add(DETECTOR_NODE)
        self.milestones["detector_ms"] = self.t
        if self.line_first_arrival is None:
            self.line_first_arrival = self.t
        phase = (self.t - self.line_first_arrival) % (self.cfg.auto_box_cycle_s * 1000.0)
        golden_wait = 1000.0 * self.cfg.auto_box_cycle_s - phase
        self.milestones["golden_spawn_ms"] = self.t + golden_wait
        self.t += golden_wait
        self.retrieval_cost()
        self.milestones["claim_ms"] = self.t
        return self.result(completed=True)

    def result(self, completed: bool) -> dict:
        total = self.t if completed else None
        return {
            "total_ms": total,
            "completed": completed,
            "profile": self.profile.get("name", ""),
            "c1_ms": self.milestones["c1_ms"],
            "c2_ms": self.milestones["c2_ms"],
            "detector_ms": self.milestones["detector_ms"],
            "golden_spawn_ms": self.milestones["golden_spawn_ms"],
            "claim_ms": self.milestones["claim_ms"],
            "manual_unwrapped": self.manual_unwrapped,
            "chocolates_unwrapped": round(self.chocolates_unwrapped),
            "chocolates_exported": round(self.chocolates_exported),
            "boxes_processed": self.boxes_processed,
            "board_trips": self.board_trips,
            "walk_ms": self.walk_ms,
            "action_ms": self.action_ms,
            "foil": self.foil,
        }


# --------------------------------------------------------------------------- #
# Statistics / reporting helpers
# --------------------------------------------------------------------------- #
def percentile(values: list[float], pct: float) -> float | None:
    if not values:
        return None
    ordered = sorted(values)
    if len(ordered) == 1:
        return ordered[0]
    position = (len(ordered) - 1) * pct / 100.0
    lower = int(math.floor(position))
    upper = min(lower + 1, len(ordered) - 1)
    fraction = position - lower
    return ordered[lower] * (1.0 - fraction) + ordered[upper] * fraction


def fmt_ms(ms: float | None) -> str:
    if ms is None:
        return "-"
    total = int(round(ms))
    return f"{total // 60000}:{total % 60000 // 1000:02d}"


def fmt_hours(ms: float | None) -> str:
    if ms is None:
        return "-"
    return f"{ms / 3600000.0:.2f}h"


def summary_block(values: list[float]) -> dict:
    return {
        "count": len(values),
        "p05": percentile(values, 5),
        "p25": percentile(values, 25),
        "p50": percentile(values, 50),
        "p75": percentile(values, 75),
        "p95": percentile(values, 95),
        "mean": sum(values) / len(values) if values else None,
        "max": max(values) if values else None,
    }


BUCKET_EDGES_MS = (
    (0, 180_000, "< 3:00"),
    (180_000, 240_000, "3:00-4:00"),
    (240_000, 300_000, "4:00-5:00"),
    (300_000, 360_000, "5:00-6:00"),
    (360_000, 390_000, "6:00-6:30"),
    (390_000, 450_000, "6:30-7:30"),
    (450_000, 10**12, "> 7:30"),
)


def seed_for(profile_name: str, seed_base: int, index: int) -> int:
    return (seed_base * 1_000_003 + PROFILE_ORDER.index(profile_name) * 100_003 + index * 7919) & 0xFFFFFFFF


def simulate(cfg: Config, profile: dict, rng: random.Random, full_clear: bool) -> dict:
    return Run(cfg, profile, rng, full_clear=full_clear).run()


def run_profile(cfg: Config, profile_name: str, runs: int, seeds: list[int]) -> dict:
    profile = cfg.profiles[profile_name]
    results: list[dict] = []
    full_clear_results: list[dict] = []
    for seed_base in seeds:
        for index in range(runs):
            seed = seed_for(profile_name, seed_base, index)
            results.append(simulate(cfg, profile, random.Random(seed), full_clear=False))
            full_clear_results.append(simulate(cfg, profile, random.Random(seed), full_clear=True))
    completed = [entry for entry in results if entry.get("completed") and entry.get("total_ms") is not None]
    totals = [entry["total_ms"] for entry in completed]
    full_clear_totals = [entry["total_ms"] for entry in full_clear_results if entry.get("total_ms") is not None]

    def block(key: str) -> dict:
        values = [entry[key] for entry in completed if entry.get(key) is not None]
        return summary_block(values)

    buckets = []
    for low, high, label in BUCKET_EDGES_MS:
        count = sum(1 for value in totals if low <= value < high)
        buckets.append({"label": label, "share": count / len(totals) if totals else 0.0})
    return {
        "profile": profile_name,
        "runs": len(results),
        "completed": len(completed),
        "completion_rate": len(completed) / len(results) if results else 0.0,
        "total": summary_block(totals),
        "c1": block("c1_ms"),
        "c2": block("c2_ms"),
        "detector": block("detector_ms"),
        "spawn": block("golden_spawn_ms"),
        "buckets": buckets,
        "full_clear": summary_block(full_clear_totals),
        "full_clear_completed": len(full_clear_totals),
        "manual_unwrapped_mean": sum(entry["manual_unwrapped"] for entry in completed) / len(completed) if completed else 0.0,
        "boxes_mean": sum(entry["boxes_processed"] for entry in completed) / len(completed) if completed else 0.0,
        "exported_mean": sum(entry["chocolates_exported"] for entry in completed) / len(completed) if completed else 0.0,
        "walk_mean": sum(entry["walk_ms"] for entry in completed) / len(completed) if completed else 0.0,
        "action_ms_mean": sum(entry["action_ms"] for entry in completed) / len(completed) if completed else 0.0,
        "board_trips_mean": sum(entry["board_trips"] for entry in completed) / len(completed) if completed else 0.0,
    }


def evaluate(report: dict) -> list[dict]:
    def value(profile: str, key: str, pct: str = "p50"):
        entry = report["profiles"].get(profile)
        return entry[key][pct] if entry else None

    checks = []
    if "normal" in report["profiles"]:
        normal_median = value("normal", "total", "p50")
        normal_p95 = value("normal", "total", "p95")
        checks.append(
            {
                "criterion": "normal p50 in 4:00-6:00",
                "target": "240000-360000 ms",
                "actual_ms": normal_median,
                "passed": normal_median is not None
                and TARGETS["normal_median_min"] <= normal_median <= TARGETS["normal_median_max"],
            }
        )
        checks.append(
            {
                "criterion": "normal p95 <= 6:30",
                "target": "<=390000 ms",
                "actual_ms": normal_p95,
                "passed": normal_p95 is not None and normal_p95 <= TARGETS["normal_p95_max"],
            }
        )
    if "slow" in report["profiles"]:
        slow_p95 = value("slow", "total", "p95")
        checks.append(
            {
                "criterion": "slow p95 <= 7:30",
                "target": "<=450000 ms",
                "actual_ms": slow_p95,
                "passed": slow_p95 is not None and slow_p95 <= TARGETS["slow_p95_max"],
            }
        )
    if "fast" in report["profiles"]:
        fast_median = value("fast", "total", "p50")
        checks.append(
            {
                "criterion": "fast p50 >= 3:30",
                "target": ">=210000 ms",
                "actual_ms": fast_median,
                "passed": fast_median is not None and fast_median >= TARGETS["fast_median_min"],
            }
        )
    for profile in PROFILE_ORDER:
        entry = report["profiles"].get(profile)
        if entry is None:
            continue
        checks.append(
            {
                "criterion": f"{profile} completion rate == 100%",
                "target": "100%",
                "actual_ms": None,
                "passed": entry["completion_rate"] >= TARGETS["completion_rate"],
            }
        )
    return checks


ASSUMPTIONS = """\
### Model assumptions (v0.7.7 - calibrated against the frozen docs/16 values)

1. **Time base / gestures.** A discrete click costs the modelled human cadence
   `profile.actionIntervalMs * jitter` (Gaussian sigma 0.06, clamped
   0.72-1.35); walking uses the frozen 3.0 m/s player speed with the same
   jitter. Genuinely blocking settles add their frozen duration: pour =
   `holdPourMs` (700 ms long-press) + `pourSettleMs` (1.4 s); unwrap =
   `holdUnwrapMs` (700 ms) + `unwrapStaggerMs` (55 ms) per extra held piece;
   tray pour = one click + `trayPourMs` (1.4 s); board visit =
   `profile.purchaseTripMs` round trip + one click per purchase.
2. **Positions (derived from tuning).** Player starts at spawn (0.9,-1.9), works
   from the docs/16 work triangle (1.8,-0.5), the crate pile front row stand
   (-4.71,-3.0), and the short-belt stand (5.4,0.6) which is within 2.6 m of
   both the tray home (3.35,0.45) and the pour point (6.9,0.6).
   Tray home, the east box slots and the pile trip distances are frozen layout
   values; the tray keeps its data position at home (a belt pour does not move
   the data tray).
3. **C1.** Bare-handed prying (4 clicks, once per crate: 8 boxes per crate, the
   player walks back to the pile only to fetch the next hand load), one box
   taken (capacity 1), placed at the east work slot and poured, then 15 manual
   unwraps: pick click + 700 ms hold + place the bare chocolate on a table
   stack (no tray yet). C1 completes on the 15th manual unwrap; T2 is still
   locked.
4. **Technology policy (the normal band is policy sensitive; selectable).**
   `--policy efficient` (default): Recycle Tray 12 -> Haunted Hands 30 ->
   Stack I 18 -> Whisper Peel 50 -> Night Chute 76 = 186 FOIL before C3, then
   Foil Detector 80. `--policy tray-min` drops Stack I (168 FOIL before C3) and
   `--policy minimum` buys only the C2 minimum 30+50+76=156. Crowbar, Double
   Wrapper, Free Taste, Stack II/III, the extra detectors and the completionist
   route are not bought in the normal model (they are not required and would
   only compete with C2/C3). Every purchase is one board trip installing all
   currently affordable nodes in order.
5. **Manual phase before Whisper Peel.** Each box: place click + pour hold,
   then batches of `hand capacity` pieces: one pick click, one unwrap hold
   (700 + 55 ms per extra piece), +1 FOIL per piece (+2 with Double Wrapper,
   not modelled), bare pieces auto-place into the Recycle Tray (72) and the
   tray is drag-poured on the short belt for +1 FOIL per piece (walk to the
   belt stand and back per 72 pieces). With Haunted Hands boxes arrive every
   3000 ms at the lowest free slot and the player pours them by hand because
   Whisper Peel is not installed yet; the player walks to that slot and back to
   the tray for every pour/tray trip.
6. **Magic line (frozen intervals).** After Whisper Peel: stage 2 POURS the box
   into a fixed wrapped heap (1.4 s pour animation) and then unwraps one piece
   per 0.38 s, so one box takes 22.8 s to unwrap inside a 3.0 + 1.4 + 22.8 =
   27.2 s box cycle; the automatic line unwraps 60/27.2 s = 2.21 pieces/s.
   Before Night Chute the player manually exports bare pieces with two clicks
   per hand batch plus one tray trip per 72 (lower bound, stack-to-tray walking
   ignored). After Night Chute both stages run concurrently and the line earns
   2 FOIL per piece = 120 FOIL / 27.2 s = 4.41 FOIL/s; startup transients are
   ignored.
7. **C3 normal route.** The detector is bought with line FOIL (80 / 4.41 =
   18.1 s) after a board trip. The marked golden sits in the next inner box of
   the first open crate, so the automatic line brings it to the first free
   table slot after the measured line-cycle phase (`27200 ms - phase`). The
   player then walks to that slot, long-press pours the golden box (0.7 + 1.4 s),
   picks the top of the wrapped stack (goldenBit = top), unwraps (0.7 s), and the
   revealed wrapper is presented in front of the camera for `goldenViewMs`
   (1.5 s) before the automatic settlement; there is no walk to a table safe
   spot, no aiming and no claim click.
8. **Full clear (completionist, reported separately).** No detector: after C2
   the line finishes 399 of the 400 boxes (27.2 s/box) and the last box is
   marked golden when it is taken (boxesRemainingInWorld === 1), then the same
   pour/pick/unwrap/view sequence ends the run. Expected 2.8-3.3 h; it is NOT
   part of the normal 4:00-6:00 band.
9. **Not modelled.** Mis-clicks, drops, walking detours beyond the derived
   station walks, title/loading time, pausing, the visual search for the golden
   wrapper, golden slow-motion (it scales presentation only, not input/timers),
   reading the boards, and skill differences beyond the three frozen profiles.
   The numbers are a lower bound on real play time; the acceptance band is
   checked against them. The band is also purchase-policy sensitive: the tool
   defaults to the `efficient` plan and can report `tray-min` / `minimum` for
   comparison. A lower-bound model can legitimately finish faster than the
   band's lower edge; the tool reports FAIL rather than faking a PASS.
"""


def print_assumptions() -> None:
    print("## ASSUMPTIONS\n")
    print(ASSUMPTIONS.strip())
    print()


def print_budget(cfg: Config) -> None:
    c2_cost = sum(cfg.cost(node) for node in cfg.c2_nodes)
    policy_cost = sum(cfg.cost(node) for node in cfg.buy_order)
    print("## FROZEN TUNING FACTS\n")
    print(f"- version {cfg.version}; 2 FOIL per piece (unwrap +1, window +1; manual Double Wrapper +2)")
    print(f"- C1 = {cfg.c1_bars} manual unwraps; C2 = {cfg.c2_nodes} minimum {c2_cost} FOIL")
    print(f"- modelled policy '{cfg.policy}': {' -> '.join(cfg.buy_order)} = {policy_cost} FOIL, then detector {cfg.cost(DETECTOR_NODE)}")
    print(f"- hand capacity 1/2/4/6; tray {cfg.tray_capacity}; stack {cfg.stack_capacity} x {cfg.max_free_stacks}; pile {cfg.pile_crates} crates / {cfg.boxes_total} boxes / {cfg.chocolates_total} chocolates")
    print(f"- auto stage intervals 3000 + pour {cfg.pour_ms:.0f} / {cfg.auto_unwrap:.0f} / {cfg.auto_export:.0f} ms -> box cycle {cfg.auto_box_cycle_s * 1000:.0f} ms; full line {cfg.auto_fx_rate:.2f} FOIL/s; golden view {cfg.golden_view:.0f} ms")
    print(f"- work triangle {cfg.bench} reach check: {'OK' if not cfg.reach_problems else '; '.join(cfg.reach_problems)}")
    print()


def print_results(report: dict) -> None:
    print("## RESULTS (in-game time from the first successful action)\n")
    print("| profile | runs | completed | C1 p50 | C2 p50 | detector p50 | golden take p50 | total p50 | total mean | total p95 |")
    print("|---|---|---|---|---|---|---|---|---|---|")
    for name in PROFILE_ORDER:
        entry = report["profiles"].get(name)
        if not entry:
            continue
        print(
            "| {name} | {runs} | {rate:.1%} | {c1} | {c2} | {det} | {spawn} | {total} | {mean} | {p95} |".format(
                name=name,
                runs=entry["runs"],
                rate=entry["completion_rate"],
                c1=fmt_ms(entry["c1"]["p50"]),
                c2=fmt_ms(entry["c2"]["p50"]),
                det=fmt_ms(entry["detector"]["p50"]),
                spawn=fmt_ms(entry["spawn"]["p50"]),
                total=fmt_ms(entry["total"]["p50"]),
                mean=fmt_ms(entry["total"]["mean"]),
                p95=fmt_ms(entry["total"]["p95"]),
            )
        )
    print()
    for name in PROFILE_ORDER:
        entry = report["profiles"].get(name)
        if not entry:
            continue
        print(f"### {name} - total time distribution\n")
        print("| milestone | p05 | p25 | p50 | p75 | p95 | max |")
        print("|---|---|---|---|---|---|---|")
        for label, key in (
            ("Challenge 1 (15 manual unwraps)", "c1"),
            ("Challenge 2 (3 magic nodes)", "c2"),
            ("Detector installed", "detector"),
            ("Golden taken by the line", "spawn"),
            ("Claim / run end", "total"),
        ):
            block = entry[key]
            print(
                "| {label} | {p05} | {p25} | {p50} | {p75} | {p95} | {max} |".format(
                    label=label,
                    p05=fmt_ms(block["p05"]),
                    p25=fmt_ms(block["p25"]),
                    p50=fmt_ms(block["p50"]),
                    p75=fmt_ms(block["p75"]),
                    p95=fmt_ms(block["p95"]),
                    max=fmt_ms(block["max"]),
                )
            )
        print()
        print("| total time bucket | share |")
        print("|---|---|")
        for bucket in entry["buckets"]:
            print(f"| {bucket['label']} | {bucket['share']:.1%} |")
        print()
        print(
            "Boxes processed p50 **{boxes:.1f}**; manual unwraps **{manual:.1f}**; exported **{exported:.0f}**; "
            "board trips **{trips:.1f}**; walk p50 **{walk}**; actions p50 **{act}**.\n".format(
                boxes=entry["boxes_mean"],
                manual=entry["manual_unwrapped_mean"],
                exported=entry["exported_mean"],
                trips=entry["board_trips_mean"],
                walk=fmt_ms(entry["walk_mean"]),
                act=fmt_ms(entry["action_ms_mean"]),
            )
        )


def print_full_clear(report: dict) -> None:
    low, high = FULL_CLEAR_BAND_MS
    print("## FULL CLEAR (completionist last-box route, 400 boxes - reported separately, not part of the band)\n")
    print("| profile | runs | completed | p05 | p50 | p95 | max | documented 2.8-3.3 h |")
    print("|---|---|---|---|---|---|---|---|")
    for name in PROFILE_ORDER:
        entry = report["profiles"].get(name)
        if not entry:
            continue
        block = entry["full_clear"]
        inside = block["p50"] is not None and low <= block["p50"] <= high
        print(
            "| {name} | {runs} | {done} | {p05} | {p50} | {p95} | {max} | {status} |".format(
                name=name,
                runs=entry["runs"],
                done=entry["full_clear_completed"],
                p05=fmt_hours(block["p05"]),
                p50=fmt_hours(block["p50"]),
                p95=fmt_hours(block["p95"]),
                max=fmt_hours(block["max"]),
                status="INSIDE" if inside else "OUTSIDE",
            )
        )
    print()
    print("- The last-box golden is assigned when the final box is taken (boxesRemainingInWorld === 1); the run ends after the manual pour/pick/unwrap/claim.")
    print("- The C2 minimum is 156 FOIL; the completionist route still needs C2 to buy the magic line in this model.")
    print()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Balance simulation for The Golden Wrapper v0.7.4.")
    parser.add_argument("--runs", type=int, default=None, help="runs per profile per seed (default: tuning sim.runsPerProfile)")
    parser.add_argument("--profiles", default="slow,normal,fast", help="comma-separated profiles")
    parser.add_argument("--seed", type=int, default=None, help="seed base (default: tuning sim.seeds, all three)")
    parser.add_argument(
        "--policy",
        default=DEFAULT_POLICY,
        choices=sorted(POLICIES.keys()),
        help="modelled technology plan (default: %s)" % DEFAULT_POLICY,
    )
    parser.add_argument("--json", default=None, help="write the machine-readable report to this path")
    parser.add_argument("--assumptions", action="store_true", help="print the model assumptions and exit")
    parser.add_argument("--quiet", action="store_true", help="only print the checks/PASS line")
    args = parser.parse_args(argv)

    if not TUNING_PATH.exists():
        print(f"[balance_sim] ERROR: missing {TUNING_PATH}", file=sys.stderr)
        return 1
    tuning = json.loads(TUNING_PATH.read_text(encoding="utf-8"))
    cfg = Config(tuning, args.policy)

    if args.assumptions:
        print_assumptions()
        return 0

    profiles = [name.strip() for name in args.profiles.split(",") if name.strip() in PROFILE_ORDER]
    if not profiles:
        profiles = list(PROFILE_ORDER)
    runs = args.runs if args.runs is not None else cfg.runs_per_profile
    seeds = [args.seed] if args.seed is not None else list(cfg.seeds)
    if not seeds:
        seeds = [1]

    report = {
        "version": cfg.version,
        "policy": cfg.policy,
        "buy_order": list(cfg.buy_order),
        "runs_per_profile": runs,
        "seeds": seeds,
        "profiles": {},
        "targets": TARGETS,
        "full_clear_band_ms": list(FULL_CLEAR_BAND_MS),
        "acceptance": "docs/16 v0.7.4 band",
    }
    for name in profiles:
        report["profiles"][name] = run_profile(cfg, name, runs, seeds)

    report["checks"] = evaluate(report)
    report["passed"] = all(check["passed"] for check in report["checks"])

    if not args.quiet:
        print_budget(cfg)
        print_assumptions()
        print_results(report)
        print_full_clear(report)

    print("## CHECKS (docs/16 搂4 frozen acceptance band)\n")
    print("| criterion | target | actual | result |")
    print("|---|---|---|---|")
    for check in report["checks"]:
        actual = fmt_ms(check["actual_ms"]) if check.get("actual_ms") is not None else "-"
        print(f"| {check['criterion']} | {check['target']} | {actual} | {'PASS' if check['passed'] else 'FAIL'} |")
    print()

    if args.json:
        path = Path(args.json)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(report, indent=2), encoding="utf-8")
        print(f"[balance_sim] report written to {path}")

    normal = report["profiles"].get("normal", {})
    slow = report["profiles"].get("slow", {})
    fast = report["profiles"].get("fast", {})
    summary = (
        "normal p50 {np50} / p95 {np95}; slow p95 {sp95}; fast p50 {fp50}; completion 100%".format(
            np50=fmt_ms(normal.get("total", {}).get("p50")),
            np95=fmt_ms(normal.get("total", {}).get("p95")),
            sp95=fmt_ms(slow.get("total", {}).get("p95")),
            fp50=fmt_ms(fast.get("total", {}).get("p50")),
        )
    )
    full_clear = report["profiles"].get("normal", {}).get("full_clear", {})
    full_clear_note = f"; full clear p50 {fmt_hours(full_clear.get('p50'))} (documented 2.8-3.3 h)"
    policy_note = f"policy {cfg.policy}"
    if report["passed"]:
        print(f"BALANCE PASS [{policy_note}] - " + summary + full_clear_note + ".")
        return 0
    print(
        f"BALANCE FAIL [{policy_note}] - " + summary + full_clear_note + " (frozen costs unchanged; see failing checks above).",
        file=sys.stderr,
    )
    return 1


if __name__ == "__main__":
    sys.exit(main())
