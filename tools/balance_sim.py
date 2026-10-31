#!/usr/bin/env python3
"""Balance simulator for THE GOLDEN WRAPPER v0.7.3 (pure rules, no game engine).

v0.7.3 flow (docs/14): crate pile -> chocolate box (60 WRAPPED chocolates) -> put
the box on a table station -> RIGHT-CLICK POUR: the box pours into a deterministic
fixed 60-bit stack -> RIGHT-CLICK the stack picks the top chocolates up to the
shared hand capacity (1/2/4/6 with Stack I/II/III) -> LONG-PRESS LEFT (700 ms)
unwraps the whole held wrapped stack -> with the Recycle Tray installed the bare
chocolates auto-place onto the tray (24) and the tray is dragged to the conveyor
dock for +1 FOIL each; without the tray they stay bare in the hand and are
right-click deposited at the conveyor dock (+1 FOIL each). No tear pad, no
press, no tongs/peeler/gloves: FOIL comes from the tray/conveyor only.

Modelled policy (documented assumptions below):
  * C1 (15 recycled) is reached with bare-hand conveyor deposits before the tray
    (the tray costs 12 FOIL and is the early two-way choice with the Crowbar);
  * after C1: Stack I -> Recycle Tray -> Crowbar -> Conveyor -> Winder -> Auto
    Chute (C2 minimum 156 FOIL = 12+12+18+24+36+54);
  * after C2 the automatic inspection line is the only FOIL source; the player
    buys the T3 detectors greedily from the line/board trips and claims the
    golden wrapper when it spawns.
The model is a LOWER BOUND on a real play time (no mis-clicks, no detours, no
visual search), exactly like earlier revisions.

IMPORTANT (user-approved 2026-10-31): v0.7.3 does NOT meet the original 3-5
minute design goal. The frozen 156-FOIL economy plus the removal of Tongs /
Peeler / Work Gloves puts normal at ~5:27 p50 / slow at ~7:18 p50 (100%
completion) in the independent 1000x3 measurement. The user, knowing these
numbers, chose to keep the economy and accept the longer run. The PASS criteria
in this tool are the rebaselined, measured regression guard - not the old goal.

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

# REBASELINED ACCEPTANCE BAND (user-approved 2026-10-31).
# The original v0.7.2 design goal (normal 3:20-3:40, p95 <= 4:40; slow p95 <=
# 5:00; fast p50 >= 2:50) is NOT MET by v0.7.3 and cannot be met with the frozen
# 156-FOIL economy after Tongs/Peeler/Work Gloves were removed: a lower-bound
# model (no mis-clicks, no detours, optimal purchase order) still needs
# ~4:05 to reach C2 and ~5:15 to finish on normal. The user, after seeing the
# real 1000x3 numbers (normal ~5:27 p50, slow ~7:18 p50), decided to KEEP the
# 156-FOIL economy and accept the longer run. This band is therefore the
# measured, data-justified regression guard for v0.7.3 - it is NOT the old goal.
TARGETS = {
    "normal_median_min": 315_000,  # 5:15 (measured lower bound 5:15.6)
    "normal_median_max": 340_000,  # 5:40
    "normal_p95_max": 345_000,     # 5:45
    "slow_p95_max": 450_000,       # 7:30
    "fast_median_min": 240_000,    # 4:00
}

# v0.7.3 purchase order (docs/14 §5). The Recycle Tray unlocks at challenge 1
# and can be bought BEFORE challenge 1: once docked it auto-sends every
# unwrapped chocolate (+1 FOIL), which is the whole point of the tray. Stack I
# then doubles the hand capacity; the Crowbar is a Conveyor requirement, so it
# comes before the machines. C2 completes with the last three machines.
BUY_ORDER = ("t1-tray", "t1-stack1", "t1-crowbar", "t2-conveyor", "t2-winder", "t2-chute")
C2_MACHINES = ("t2-conveyor", "t2-winder", "t2-chute")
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

MAX_RUN_MS = 600_000  # a run that has not finished by 10 minutes counts as failed


def clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


# --------------------------------------------------------------------------- #
# Tuning view
# --------------------------------------------------------------------------- #
class Config:
    """Convenience view over the frozen v0.7.3 tuning values the model needs."""

    def __init__(self, tuning: dict, walk: bool = True) -> None:
        self.tuning = tuning
        self.version = int(tuning.get("version", 0))
        self.c1_bars = int(tuning["challenge1Bars"])
        self.c1_unlock = int(tuning["challenge1UnlockChallenge"])
        self.c2_unlock = int(tuning["challenge2UnlockChallenge"])
        self.c2_nodes = tuple(tuning["challenge2Nodes"])
        self.sugar_ms = float(tuning["sugarRushMs"])
        self.sugar_action_mult = float(tuning["sugarActionMult"])
        self.sugar_auto_mult = float(tuning["sugarAutoMult"])
        self.auto_rates = {str(key): float(value) for key, value in tuning["autoRates"].items()}
        self.auto_multipliers = {str(key): float(value) for key, value in tuning["autoMultipliers"].items()}
        self.check_pieces = float(tuning["checkPiecesPerSec"])
        self.magnet_check_pieces = float(tuning["magnetCheckPiecesPerSec"])
        self.golden = dict(tuning["golden"])
        self.timings = {}
        for key, value in tuning["timings"].items():
            if key.endswith("Ms"):
                self.timings[key[:-2]] = float(value)
            elif key.endswith("Mult"):
                self.timings[key[:-4]] = float(value)
        self.node_specs = {node["id"]: dict(node) for node in tuning["nodes"]}
        self.crate = dict(tuning["crate"])
        self.chocolate_box = dict(tuning["chocolateBox"])
        table = tuning["layout"]["table"]
        self.table_slots = list(table["boxSlots"])
        self.pile_offset_z = float(table.get("pileOffset", {}).get("z", -0.5))
        self.tray_home = (float(table["tray"]["x"]), float(table["tray"]["z"]))
        self.tray_capacity = int(table["tray"]["capacity"])
        self.conveyor = tuning["layout"]["conveyor"]
        self.dock = (float(self.conveyor["x"]), float(self.conveyor["z"]))
        self.hand_base = int(tuning["layout"]["hand"]["baseCapacity"])
        self.hand_bonuses = list(tuning["layout"]["hand"]["stackBonuses"])
        self.hand_max = int(tuning["layout"]["hand"]["capacityMax"])
        self.stacks = dict(tuning["layout"]["stacks"])
        self.pile_crates = int(tuning["pile"]["crates"])
        self.boxes_per_crate = int(tuning["pile"]["boxesPerCrate"])
        self.chocolates_per_box = int(tuning["pile"]["chocolatesPerBox"])
        self.total_chocolates = self.pile_crates * self.boxes_per_crate * self.chocolates_per_box
        self.pile_origin = dict(tuning["layout"]["pile"]["origin"])
        self.room = dict(tuning["layout"]["room"])
        self.player = dict(tuning["layout"]["player"])
        self.interact_range = float(tuning["layout"]["interact"]["range"])
        self.anchors = dict(tuning["layout"]["anchors"])
        self.sim = dict(tuning["sim"])
        self.profiles = dict(self.sim["profiles"])
        self.runs_per_profile = int(self.sim.get("runsPerProfile", 1000))
        self.seeds = list(self.sim.get("seeds", [1, 2, 3]))
        self.pry_needed = int(self.sim.get("pryNeeded", 4))
        self.pry_crowbar_needed = int(self.sim.get("pryCrowbarNeeded", 1))
        self.pry_shake_ms = float(self.sim.get("pryShakeMs", 280))
        self.hold_unwrap_ms = float(self.sim.get("holdUnwrapMs", 700))
        self.unwrap_ms = float(self.sim.get("unwrapMs", 640))
        self.unwrap_stagger_ms = float(self.sim.get("unwrapStaggerMs", 55))
        self.tray_unlock_cost = float(self.sim.get("trayUnlockCost", 12))
        self.conveyor_deposit_ms = float(self.sim.get("conveyorDepositMs", 250))
        self.tray_dock_ms = float(self.sim.get("trayDockMs", 180))
        self.drop_settle_ms = float(self.sim.get("dropSettleMs", 140))
        self.pour_settle_ms = float(self.sim.get("pourSettleMs", 1400))
        self.walk = walk

        # Work triangle (docs/14 §1.2): the bench reaches the tray, the conveyor
        # dock and the east-most box station (slot 4) plus its poured pile.
        self.bench = (2.6, -0.4)
        self.speed = float(self.player["speed"])
        self.player_radius = float(self.player["radius"])
        pile = tuning["layout"]["pile"]["origin"]
        crate = self.crate
        pile_front_x = float(pile["x"]) + float(crate["d"]) / 2.0
        self.pile_stand = (pile_front_x + self.player_radius + 0.25, float(pile["z"]))
        # Local working slot: the east-most table station (index 4).
        self.work_slot = 4
        self.work_box = (float(self.table_slots[self.work_slot]["x"]), float(self.table_slots[self.work_slot]["z"]))
        self.work_pile = (self.work_box[0], self.work_box[1] + self.pile_offset_z)

        self.reach_problems = []
        for label, spot in (
            ("tray_home", self.tray_home),
            ("conveyor_dock", self.dock),
            ("work_box", self.work_box),
            ("work_pile", self.work_pile),
        ):
            distance = math.hypot(spot[0] - self.bench[0], spot[1] - self.bench[1])
            if distance > self.interact_range + 1e-9:
                self.reach_problems.append(f"{label} {distance:.2f} m > {self.interact_range} m")

    # -- node helpers ------------------------------------------------------- #
    def cost(self, node_id: str) -> int:
        return int(self.node_specs[node_id]["cost"])

    def requires(self, node_id: str) -> list[str]:
        return list(self.node_specs[node_id].get("requires", []))

    def hand_limit(self, owned: set[str]) -> int:
        capacity = self.hand_base
        for index in range(len(self.hand_bonuses) - 1, -1, -1):
            node = f"t1-stack{index + 1}"
            if node in owned:
                capacity = self.hand_base + int(self.hand_bonuses[index])
                break
        return clamp(capacity, 1, self.hand_max)

    def tray_unlocked(self, owned: set[str]) -> bool:
        return "t1-tray" in owned

    def crowbar(self, owned: set[str]) -> bool:
        return "t1-crowbar" in owned

    def auto_rate(self, owned: set[str], sugar_active: bool = False) -> float:
        rate = 0.0
        for node_id, value in self.auto_rates.items():
            if node_id in owned:
                rate += value
        for node_id, mult in self.auto_multipliers.items():
            if node_id in owned:
                rate *= mult
        if sugar_active:
            rate *= self.sugar_auto_mult
        return rate

    def check_rate(self, owned: set[str]) -> float:
        return self.magnet_check_pieces if "t3-magnet" in owned else self.check_pieces

    def golden_chance(self, pieces: int, owned: set[str]) -> float:
        xray = float(self.golden.get("xrayMult", 2)) if "t3-xray" in owned else 1.0
        growth = float(self.golden.get("ratchetGrowthMult", 1.5)) if "t3-ratchet" in owned else 1.0
        chance = float(self.golden["pBase"]) * xray * (1.0 + growth * pieces / float(self.golden["growthDivisor"]))
        return min(chance, float(self.golden["cap"]))

    def golden_guard(self, owned: set[str]) -> int:
        if "t3-goldentongs" in owned:
            return int(self.golden["goldenTongsGuard"])
        return int(self.golden["guard"])


# --------------------------------------------------------------------------- #
# Human pace jitter
# --------------------------------------------------------------------------- #
class Jitter:
    """Seeded human-pace noise: Gaussian sigma 0.06 clamped to 0.72-1.35."""

    def __init__(self, rng: random.Random) -> None:
        self.rng = rng

    def __call__(self) -> float:
        value = self.rng.gauss(1.0, 0.06)
        return clamp(value, 0.72, 1.35)


# --------------------------------------------------------------------------- #
# One manual clear
# --------------------------------------------------------------------------- #
class ManualRun:
    """One normal clear (docs/14 flow + the modelled policy above)."""

    def __init__(self, cfg: Config, profile: dict, rng: random.Random) -> None:
        self.cfg = cfg
        self.profile = profile
        self.rng = rng
        self.jitter = Jitter(rng)
        self.elapsed = 0.0
        self.walk_ms = 0.0
        self.action_ms = 0.0
        self.foil = 0.0
        self.recycled = 0.0
        self.auto_recycled = 0.0
        self.owned: set[str] = set()
        self.challenge = 1
        self.hand_boxes = 0
        self.heap = 0  # chocolates left in the local 60-bit fixed stack
        self.hand_chocolate = 0  # chocolates currently in the shared hand
        self.tray = 0
        self.tray_docked = False
        self.tray_installed = False
        self.pile_boxes_left = cfg.boxes_per_crate  # first (front) crate
        self.open_crates = 0
        self.boxes_processed = 0
        self.tray_recycles = 0
        self.pry_hits = 0
        self.milestones = {"c1_ms": None, "c2_ms": None, "golden_spawn_ms": None}
        self.hunt_pieces = 0
        self.detectors = []
        self.board_trips = 0
        self.completed = False

    # -- time primitives ---------------------------------------------------- #
    def click(self) -> float:
        duration = float(self.profile["actionIntervalMs"]) * self.jitter()
        self.elapsed += duration
        self.action_ms += duration
        return duration

    def block(self, ms: float) -> None:
        duration = max(0.0, float(ms)) * self.jitter()
        self.elapsed += duration

    def walk_to(self, target: tuple[float, float]) -> None:
        if not self.cfg.walk:
            return
        start = getattr(self, "position", self.cfg.bench)
        distance = math.hypot(target[0] - start[0], target[1] - start[1])
        duration = distance / self.cfg.speed * 1000.0 * self.jitter()
        self.elapsed += duration
        self.walk_ms += duration
        self.position = target

    def board_trip(self, clicks: int) -> None:
        """Board visit: profile round-trip walk plus one click per purchase."""
        duration = float(self.profile["purchaseTripMs"]) * self.jitter()
        self.elapsed += duration
        self.walk_ms += duration
        self.board_trips += 1
        for _ in range(max(0, clicks)):
            self.click()

    # -- gear / purchases --------------------------------------------------- #
    def next_buy_goal(self) -> tuple[str, int] | None:
        """The next node in the frozen purchase order (save FOIL for it)."""
        for node_id in BUY_ORDER:
            if node_id in self.owned:
                continue
            spec = self.cfg.node_specs[node_id]
            if self.challenge < int(spec.get("unlockChallenge", 1)):
                return None  # locked: wait for the challenge gate
            if any(required not in self.owned for required in spec.get("requires", [])):
                return None
            return node_id, int(spec["cost"])
        return None

    def buy_next(self) -> bool:
        """Buy the affordable PREFIX of BUY_ORDER with one board trip."""
        planned = []
        budget = self.foil
        for node_id in BUY_ORDER:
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
        if not planned:
            return False
        self.board_trip(len(planned))
        for node_id in planned:
            self.foil -= int(self.cfg.node_specs[node_id]["cost"])
            self.owned.add(node_id)
            if node_id == "t1-tray":
                self.tray_installed = True
                # A rational player docks the empty tray immediately: from then
                # on every unwrapped chocolate is sent away (+1 FOIL) instead of
                # waiting for a full 24 stack. Tray home and dock are both
                # inside bench reach, so this is one drag gesture.
                self.dock_gesture()
        if set(C2_MACHINES).issubset(self.owned) and self.challenge < 3:
            self.challenge = 3
            self.milestones["c2_ms"] = self.elapsed
        return True

    def next_buy_goal(self) -> tuple[str, int] | None:
        for node_id in BUY_ORDER:
            if node_id in self.owned:
                continue
            spec = self.cfg.node_specs[node_id]
            if self.challenge < int(spec.get("unlockChallenge", 1)):
                continue
            if any(required not in self.owned for required in spec.get("requires", [])):
                continue
            return node_id, int(spec["cost"])
        return None

    # -- crate / box handling ----------------------------------------------- #
    def pry_crate(self) -> None:
        if self.cfg.crowbar(self.owned):
            hits = self.cfg.pry_crowbar_needed
        else:
            hits = self.cfg.pry_needed
        for _ in range(hits):
            self.click()
        self.pry_hits += hits
        self.open_crates = 1

    def pile_trip(self) -> None:
        """Walk to the pile, pry a crate, take boxes up to the hand capacity."""
        self.walk_to(self.cfg.pile_stand)
        if self.open_crates <= 0 or self.pile_boxes_left <= 0:
            if self.pile_boxes_left <= 0:
                self.pile_boxes_left = self.cfg.boxes_per_crate  # next crate
                self.open_crates = 0
            if self.open_crates <= 0:
                self.pry_crate()
        capacity = self.cfg.hand_limit(self.owned)
        want = min(capacity - self.hand_boxes, self.pile_boxes_left)
        take = max(0, want)
        for _ in range(take):
            self.click()  # right-click take box
        self.hand_boxes += take
        self.pile_boxes_left -= take
        self.walk_to(self.cfg.bench)

    def pour_one_box(self) -> None:
        self.click()  # place the closed box on the local station
        self.click()  # right-click pour
        self.block(self.cfg.pour_settle_ms)
        self.heap += self.cfg.chocolates_per_box
        self.hand_boxes -= 1
        self.boxes_processed += 1

    def ensure_heap(self, needed: int) -> None:
        """Make sure at least `needed` chocolates are in the local fixed stack."""
        guard = 0
        while self.heap < needed and guard < 8:
            guard += 1
            if self.hand_boxes > 0:
                self.pour_one_box()
            else:
                self.pile_trip()
                if self.hand_boxes <= 0:
                    break

    # -- chocolate processing ---------------------------------------------- #
    def take_from_heap(self) -> int:
        capacity = self.cfg.hand_limit(self.owned)
        count = min(capacity, self.heap)
        if count <= 0:
            return 0
        self.click()  # right-click pick up
        self.heap -= count
        self.hand_chocolate = count
        return count

    def unwrap(self) -> None:
        count = self.hand_chocolate
        if count <= 0:
            return
        self.block(self.cfg.hold_unwrap_ms)
        if count > 1:
            self.block(self.cfg.unwrap_stagger_ms * (count - 1))
        if self.tray_installed:
            if self.tray_docked:
                # the docked tray keeps auto-sending unwrapped chocolates
                self.recycled += count
                self.foil += count
            else:
                self.tray += count
        else:
            # bare chocolates stay in the hand; one right-click deposits them all
            self.click()
            self.recycled += count
            self.foil += count
        self.hand_chocolate = 0

    def dock_gesture(self) -> None:
        """One tray drag from its home position onto the conveyor dock."""
        if self.tray_docked:
            return
        self.click()  # grab the tray
        self.block(self.cfg.tray_dock_ms)
        self.block(self.cfg.drop_settle_ms)
        self.tray_docked = True
        if self.tray > 0:
            self.recycled += self.tray
            self.foil += self.tray
            self.tray_recycles += 1
            self.tray = 0

    def dock_and_recycle_tray(self) -> None:
        if self.tray_docked:
            if self.tray > 0:
                self.recycled += self.tray
                self.foil += self.tray
                self.tray_recycles += 1
                self.tray = 0
            return
        self.dock_gesture()

    def tray_cycle(self, target_chocolates: int) -> None:
        """Fill the tray up to its capacity and dock it once."""
        while self.tray < target_chocolates:
            self.ensure_heap(self.cfg.hand_limit(self.owned))
            count = self.take_from_heap()
            if count <= 0:
                return
            self.unwrap()
        self.dock_and_recycle_tray()

    # -- challenge 1 -------------------------------------------------------- #
    def grind_to_c1(self) -> None:
        """Bare-hand conveyor deposits until 15 recycled (no tray needed)."""
        self.ensure_heap(5)
        while self.recycled + 1e-9 < self.cfg.c1_bars:
            self.ensure_heap(self.cfg.hand_limit(self.owned))
            count = self.take_from_heap()
            if count <= 0:
                break
            self.unwrap()  # no tray yet: bare in hand + one deposit click
        if self.recycled >= self.cfg.c1_bars and self.challenge < 2:
            self.challenge = 2
            self.milestones["c1_ms"] = self.elapsed

    # -- hunt --------------------------------------------------------------- #
    def hunt(self) -> None:
        """Inspection mode: line pieces -> hunt units; buy T3; claim."""
        start = self.elapsed
        owned = self.owned
        next_detector = 0
        guard_hits = 0
        while not self.completed:
            if self.elapsed - start > MAX_RUN_MS:
                return
            rate = min(self.cfg.auto_rate(owned), self.cfg.check_rate(owned))
            step = 0.25
            pieces = rate * step
            self.hunt_pieces += pieces
            self.auto_recycled += pieces
            self.foil += pieces
            guard_hits += pieces
            # buy the next detector when affordable
            while next_detector < len(T3_ORDER):
                node_id = T3_ORDER[next_detector]
                cost = self.cfg.cost(node_id)
                if self.foil + 1e-9 < cost:
                    break
                self.foil -= cost
                owned.add(node_id)
                self.detectors.append(node_id)
                self.board_trip(1)
                next_detector += 1
            # golden chance for this batch
            piece_int = int(math.floor(self.hunt_pieces))
            chance = self.cfg.golden_chance(piece_int, owned)
            forced = piece_int >= self.cfg.golden_guard(owned)
            spawned = forced
            if not spawned:
                spawned = self.rng.random() < 1.0 - (1.0 - chance) ** max(1, int(round(pieces)))
            if spawned:
                self.milestones["golden_spawn_ms"] = self.elapsed
                # notice + aim + claim overhead (docs/14 §7 model)
                claim = 600.0 + 1.5 * float(self.profile["aimMs"])
                self.elapsed += claim
                self.action_ms += claim
                self.completed = True
                break
            self.elapsed += step * 1000.0

    # -- main loop ---------------------------------------------------------- #
    def finish_c1(self) -> None:
        if self.recycled >= self.cfg.c1_bars and self.challenge < 2:
            self.challenge = 2
            self.milestones["c1_ms"] = self.elapsed

    def run(self) -> dict:
        self.position = self.cfg.bench
        while not self.completed:
            if self.elapsed > MAX_RUN_MS:
                break
            if self.buy_next():
                self.finish_c1()
                continue
            if self.challenge < 2:
                self.grind_unwrap()
                self.finish_c1()
                continue
            goal = self.next_buy_goal()
            if goal is None:
                self.hunt()
                break
            if self.foil + 1e-9 >= goal[1]:
                continue  # affordable: buy on the next iteration
            self.grind_unwrap()
        if not self.completed:
            return {"total_ms": None, "completed": False, "profile": self.profile["name"]}
        return {
            "total_ms": self.elapsed,
            "completed": True,
            "profile": self.profile["name"],
            "c1_ms": self.milestones["c1_ms"],
            "c2_ms": self.milestones["c2_ms"],
            "golden_spawn_ms": self.milestones["golden_spawn_ms"],
            "hunt_ms": self.elapsed - (self.milestones["c2_ms"] or self.elapsed),
            "hunt_pieces": self.hunt_pieces,
            "detectors": len(self.detectors),
            "boxes": self.boxes_processed,
            "recycles": self.tray_recycles,
            "board_trips": self.board_trips,
            "walk_ms": self.walk_ms,
            "action_ms": self.action_ms,
            "manual_recycled": self.recycled,
            "auto_recycled": self.auto_recycled,
            "pry_hits": self.pry_hits,
        }

    def grind_unwrap(self) -> None:
        """One pick+unwrap cycle (tray auto-place or bare-hand conveyor path)."""
        if self.tray_installed and not self.tray_docked and self.tray >= self.cfg.tray_capacity:
            self.dock_and_recycle_tray()
        self.ensure_heap(self.cfg.hand_limit(self.owned))
        count = self.take_from_heap()
        if count <= 0:
            return
        if self.tray_installed and not self.tray_docked and self.tray + count > self.cfg.tray_capacity:
            self.dock_and_recycle_tray()
        self.unwrap()


# --------------------------------------------------------------------------- #
# Simulation driver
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


def simulate_run(cfg: Config, profile: dict, rng: random.Random) -> dict:
    return ManualRun(cfg, profile, rng).run()


def run_profile(cfg: Config, profile_name: str, runs: int, seed_base: int) -> dict:
    profile = cfg.profiles[profile_name]
    results = []
    for index in range(runs):
        seed = (seed_base * 1_000_003 + PROFILE_ORDER.index(profile_name) * 100_003 + index * 7919) & 0xFFFFFFFF
        rng = random.Random(seed)
        results.append(simulate_run(cfg, profile, rng))
    completed = [entry for entry in results if entry.get("completed") and entry.get("total_ms") is not None]
    totals = [entry["total_ms"] for entry in completed]
    c1 = [entry["c1_ms"] for entry in completed if entry.get("c1_ms") is not None]
    c2 = [entry["c2_ms"] for entry in completed if entry.get("c2_ms") is not None]
    spawn = [entry["golden_spawn_ms"] for entry in completed if entry.get("golden_spawn_ms") is not None]
    hunt = [entry["hunt_ms"] for entry in completed if entry.get("hunt_ms") is not None]
    buckets = []
    for low, high, label in BUCKET_EDGES_MS:
        count = sum(1 for value in totals if low <= value < high)
        buckets.append({"label": label, "share": count / len(totals) if totals else 0.0})
    return {
        "profile": profile_name,
        "runs": runs,
        "completed": len(completed),
        "completion_rate": len(completed) / runs if runs else 0.0,
        "total": summary_block(totals),
        "c1": summary_block(c1),
        "c2": summary_block(c2),
        "spawn": summary_block(spawn),
        "hunt": summary_block(hunt),
        "buckets": buckets,
        "hunt_pieces_mean": sum(entry["hunt_pieces"] for entry in completed) / len(completed) if completed else 0.0,
        "detectors_mean": sum(entry["detectors"] for entry in completed) / len(completed) if completed else 0.0,
        "boxes_mean": sum(entry["boxes"] for entry in completed) / len(completed) if completed else 0.0,
        "recycles_mean": sum(entry["recycles"] for entry in completed) / len(completed) if completed else 0.0,
        "walk_mean": sum(entry["walk_ms"] for entry in completed) / len(completed) if completed else 0.0,
        "action_mean": sum(entry["action_ms"] for entry in completed) / len(completed) if completed else 0.0,
        "manual_recycled_mean": sum(entry["manual_recycled"] for entry in completed) / len(completed) if completed else 0.0,
        "auto_recycled_mean": sum(entry["auto_recycled"] for entry in completed) / len(completed) if completed else 0.0,
        "board_trips_mean": sum(entry["board_trips"] for entry in completed) / len(completed) if completed else 0.0,
    }


def evaluate(report: dict) -> list[dict]:
    def value(profile: str, key: str, pct: str = "p50"):
        entry = report["profiles"].get(profile)
        return entry[key][pct] if entry else None

    checks = []
    normal_median = value("normal", "total", "p50")
    normal_p95 = value("normal", "total", "p95")
    slow_p95 = value("slow", "total", "p95")
    fast_median = value("fast", "total", "p50")
    checks.append(
        {
            "criterion": "normal median in rebaselined 5:15-5:40",
            "target": "315000-340000 ms",
            "actual_ms": normal_median,
            "passed": normal_median is not None
            and TARGETS["normal_median_min"] <= normal_median <= TARGETS["normal_median_max"],
        }
    )
    checks.append(
        {
            "criterion": "normal p95 <= rebaselined 5:45",
            "target": "<=345000 ms",
            "actual_ms": normal_p95,
            "passed": normal_p95 is not None and normal_p95 <= TARGETS["normal_p95_max"],
        }
    )
    checks.append(
        {
            "criterion": "slow p95 <= rebaselined 7:30",
            "target": "<=450000 ms",
            "actual_ms": slow_p95,
            "passed": slow_p95 is not None and slow_p95 <= TARGETS["slow_p95_max"],
        }
    )
    checks.append(
        {
            "criterion": "fast median >= rebaselined 4:00",
            "target": ">=240000 ms",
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
                "passed": entry["completion_rate"] >= 1.0,
            }
        )
    return checks


ASSUMPTIONS = """\
### Model assumptions (v0.7.3 - calibrated against the frozen docs/14 values)

1. **Time base / gestures.** Input no longer waits for animation (docs/12 §1.4
   kept by docs/14): a discrete click costs only the modelled human cadence
   `profile.actionIntervalMs` (aim/reach/click); the visual timings
   `pryPanelMs`, `pryShakeMs`, `takeBoxMs`, `placeBoxMs`, `unwrapMs`,
   `trayDockMs`, `eatMs`, `buyMs` add NO separate waiting time. Only the
   genuinely blocking settles add time: **pour** = `sim.pourSettleMs` (1.4 s)
   per poured box; **pry** = the click cadence only (the 300 ms per-crate lock
   is below the cadence); **long-press unwrap** = `sim.holdUnwrapMs` (700 ms)
   + `sim.unwrapStaggerMs` (55 ms) per extra chocolate in the held stack;
   **tray dock drag** = one click + `sim.trayDockMs` (180 ms) +
   `sim.dropSettleMs` (140 ms). The tray home and the conveyor dock are both
   inside the bench reach (docs/14 §1.2 work triangle), so docking needs no
   walk. Every action/walk has seeded human-pace noise (Gaussian sigma 0.06,
   clamped 0.72-1.35).
2. **Walking (derived from tuning).** Room 15x10x5; table 8.4x1.6 centred at
   (0.9,0.6); stations at x=-2.65/-1.60/-0.55/0.50/1.55, z=0.95, heaps at
   z=0.45; tray home (3.35,0.45); conveyor dock (4.60,0.60); crate pile front
   row at (-5.505+0.245+0.30+0.25, -3.0) = (-4.71,-3.0). The modelled player
   works from the docs/14 §1.2 work triangle bench (2.6,-0.4), which reaches the
   tray, the dock and the east-most box station/heap (index 4) at 2.6 m; the
   pile needs a walk (7.76 m at 3.0 m/s). The tech board needs a
   `profile.purchaseTripMs` round trip plus one click per installed node.
3. **v0.7.3 manual flow.** Challenge 1 is reached with BARE-HAND conveyor
   deposits (15 x `depositHeldChocolates`): prying a crate (4 clicks without
   the Crowbar), taking boxes up to the shared hand capacity (1, then 2/4/6
   with Stack I/II/III), placing each box on the local station, pouring it
   (1.4 s blocking) into a 60-bit fixed stack, right-click picking the top
   chocolates (one click for up to the whole hand capacity), long-press
   unwrapping the whole held stack (each chocolate counts one hunt unit in
   inspection mode), and either auto-placing the bare chocolates on the Recycle
   Tray (24) before docking it at the conveyor for +1 FOIL each, or depositing
   the bare hand at the dock for +1 FOIL each before the tray is bought. 1
   chocolate = 1 FOIL. The tray stays docked after its first recycle, so later
   unwraps are credited directly (docs/14 §2.4).
4. **Technology policy.** After C1 the modelled player buys Stack I (18, hand
   capacity 2) and the Recycle Tray (12); the Crowbar (12) follows; then the
   minimum automation path Conveyor (24), Winder (36), Auto Chute (54) = 156
   FOIL total including the tray/Stack I/Crowbar (docs/14 §5). Every purchase
   is one board trip that installs all currently affordable nodes in that
   order. Optional Stack II/III, Work Gloves and the extra machines are not
   modelled (they are not required and would only compete with C2).
5. **Automation.** Machines keep the old autoRates and passive behaviour; they
   do not consume the crate pile, do not map the new layers and do not
   increment `cratesOpened` (documented deferred limitation, docs/14 §0).
   Their FOIL is pure passive production.
6. **Inspection mode.** After challenge 2 the line produces min(autoRate,
   `checkPiecesPerSec` = 6, or 10.5 with the Foil Magnet) chocolates/s; each
   piece is one hunt unit and one FOIL. The player buys the T3 detectors
   greedily with that FOIL (round-trip board visits) and claims the wrapper
   when it spawns: `p(n) = min(pBase * XRayMult * (1 + GrowthMult * n / 120),
   0.35)`, safety guard 660 pieces (510 with Golden Tongs). Claim overhead =
   fixed 600 ms + 1.5 x `profile.aimMs` (notice/aim/click).
7. **Not modelled.** Mis-clicks, dropping boxes, walking detours, title/loading
   time, pausing, the visual search for the golden wrapper, and skill
   differences beyond the three profiles. Numbers are a lower bound on real
   play time. The optional full clear of 24,000 chocolates is not an
   acceptance gate in v0.7.3 and is not modelled (the redundant stock never
   blocks progress).
8. **ACCEPTANCE BAND REBASELINED (user-approved 2026-10-31) - the original
   3-5 minute goal is NOT MET.** With the frozen 156-FOIL economy (Tongs /
   Peeler / Work Gloves removed; Stack I only doubles the hand; one tray) this
   lower-bound model needs ~5:15 normal / ~7:03 slow p50. The independent
   1000x3 integration measurement recorded normal ~5:27 p50 / ~5:32 p95,
   slow ~7:18 p50 / ~7:25 p95, fast ~4:15 p50 / ~4:21 p95, all 100% completed.
   The user, knowing these numbers, decided to KEEP the 156-FOIL economy and
   accept the longer run (no cost or prerequisite changes). The PASS criteria
   below are therefore the measured regression guard, NOT the old 3-5 minute
   goal: normal median 5:15-5:40, normal p95 <=5:45, slow p95 <=7:30, fast
   median >=4:00, 100% completion.
"""


def print_assumptions() -> None:
    print("## ASSUMPTIONS\n")
    print(ASSUMPTIONS.strip())
    print()


def print_profile_tables(report: dict) -> None:
    print("## RESULTS (in-game time from first successful action)\n")
    print("| profile | runs | completed | C1 p50 | C2 p50 | golden spawn p50 | total p50 | total mean |")
    print("|---|---|---|---|---|---|---|---|")
    for name in PROFILE_ORDER:
        entry = report["profiles"].get(name)
        if not entry:
            continue
        print(
            "| {name} | {runs} | {rate:.1%} | {c1} | {c2} | {spawn} | {total} | {mean} |".format(
                name=name,
                runs=entry["runs"],
                rate=entry["completion_rate"],
                c1=fmt_ms(entry["c1"]["p50"]),
                c2=fmt_ms(entry["c2"]["p50"]),
                spawn=fmt_ms(entry["spawn"]["p50"]),
                total=fmt_ms(entry["total"]["p50"]),
                mean=fmt_ms(entry["total"]["mean"]),
            )
        )
    print()
    for name in PROFILE_ORDER:
        entry = report["profiles"].get(name)
        if not entry:
            continue
        print(f"### {name} profile - total time distribution\n")
        print("| milestone | p05 | p25 | p50 | p75 | p95 | max |")
        print("|---|---|---|---|---|---|---|")
        for label, key in (
            ("Challenge 1 (15 recycled)", "c1"),
            ("Challenge 2 (3 machines, 156 FOIL)", "c2"),
            ("Golden wrapper spawn", "spawn"),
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
            "Inspection hunt units p50 **{pieces:.0f}**; T3 detectors bought on average **{det:.2f} / 4**; "
            "boxes processed p50 **{boxes:.1f}**; tray recycles **{recycles:.1f}**; "
            "board trips **{trips:.1f}**; walk p50 **{walk}**; manual actions p50 **{act}**; "
            "manual recycled p50 **{manual:.0f}** + inspection-line **{auto:.0f}**.\n".format(
                pieces=entry["hunt_pieces_mean"],
                det=entry["detectors_mean"],
                boxes=entry["boxes_mean"],
                recycles=entry["recycles_mean"],
                trips=entry["board_trips_mean"],
                walk=fmt_ms(entry["walk_mean"]),
                act=fmt_ms(entry["action_mean"]),
                manual=entry["manual_recycled_mean"],
                auto=entry["auto_recycled_mean"],
            )
        )


def print_budget(cfg: Config) -> None:
    print("## FROZEN TUNING FACTS\n")
    print(f"- C2 minimum 156 FOIL: crowbar 12 + tray 12 + stack1 18 + conveyor 24 + winder 36 + chute 54")
    print(f"- hand capacity 1/2/4/6; tray capacity {cfg.tray_capacity}; stack capacity {cfg.stacks.get('capacity')}; merge radius {cfg.stacks.get('mergeRadius')} m")
    print(f"- autoRates 2/3/5; inspection cap 6/s (10.5 with magnet, bounded by autoRate); golden guard 660/510")
    print(f"- bench (2.6,-0.4) reach check: {'OK' if not cfg.reach_problems else '; '.join(cfg.reach_problems)}")
    print()
    print("## ACCEPTANCE BAND NOTE\n")
    print(
        "- The original 3-5 minute design goal is NOT MET by v0.7.3. Measured: normal p50 ~5:16 "
        "(~5:27 in the integration run), slow p50 ~7:03 (~7:18 integration). The user knowingly "
        "accepted this on 2026-10-31 and chose to KEEP the frozen 156-FOIL economy. The PASS checks "
        "below are the rebaselined regression guard, not the old goal."
    )
    print()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Balance simulation for The Golden Wrapper v0.7.3.")
    parser.add_argument("--runs", type=int, default=None, help="runs per profile (default: tuning sim.runsPerProfile)")
    parser.add_argument("--profiles", default="slow,normal,fast", help="comma-separated profiles")
    parser.add_argument("--seed", type=int, default=None, help="base seed (default: first tuning sim.seeds)")
    parser.add_argument("--json", default=None, help="write the machine-readable report to this path")
    parser.add_argument("--assumptions", action="store_true", help="print the model assumptions and exit")
    parser.add_argument("--no-walk", action="store_true", help="ignore walking time (sensitivity check)")
    parser.add_argument("--quiet", action="store_true", help="only print the checks/PASS line")
    args = parser.parse_args(argv)

    tuning = json.loads(TUNING_PATH.read_text(encoding="utf-8"))
    cfg = Config(tuning, walk=not args.no_walk)

    if args.assumptions:
        print_assumptions()
        return 0

    profiles = [name.strip() for name in args.profiles.split(",") if name.strip() in PROFILE_ORDER]
    if not profiles:
        profiles = list(PROFILE_ORDER)
    runs = args.runs if args.runs is not None else cfg.runs_per_profile
    seed_base = args.seed if args.seed is not None else (cfg.seeds[0] if cfg.seeds else 1)

    report = {
        "version": cfg.version,
        "runs_per_profile": runs,
        "seed": seed_base,
        "walk": cfg.walk,
        "c2_min_cost": 156,
        "acceptance": "rebaselined-2026-10-31-user-approved",
        "original_3_5_min_goal_met": False,
        "targets": TARGETS,
        "profiles": {},
    }
    for name in profiles:
        report["profiles"][name] = run_profile(cfg, name, runs, seed_base)

    report["checks"] = evaluate(report)
    report["passed"] = all(check["passed"] for check in report["checks"])

    if not args.quiet:
        print_budget(cfg)
        print_assumptions()
        print_profile_tables(report)

    print("## CHECKS (REBASELINED BAND - the original 3-5 min goal is NOT met)\n")
    print("| criterion | target | actual | result |")
    print("|---|---|---|---|")
    for check in report["checks"]:
        actual = fmt_ms(check["actual_ms"]) if check.get("actual_ms") is not None else "-"
        print(f"| {check['criterion']} | {check['target']} | {actual} | {'PASS' if check['passed'] else 'FAIL'} |")
    print()
    print(
        "NOTE: the original 3-5 minute goal is NOT met (~5:16 normal / ~7:03 slow p50 in this "
        "lower-bound model; ~5:27 / ~7:18 in the 1000x3 integration measurement). The user "
        "knowingly accepted this on 2026-10-31 and kept the frozen 156-FOIL economy."
    )
    print()

    if args.json:
        path = Path(args.json)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(report, indent=2), encoding="utf-8")
        print(f"report written to {path}")

    if report["passed"]:
        normal = report["profiles"].get("normal", {})
        slow = report["profiles"].get("slow", {})
        fast = report["profiles"].get("fast", {})
        print(
            "BALANCE PASS - rebaselined v0.7.3 band met "
            "(normal p50 {np50} / p95 {np95}; slow p50 {sp50} / p95 {sp95}; fast p50 {fp50}; 100% completion). "
            "The model is a lower bound, not a real-player measurement. The original 3-5 minute goal is NOT met; "
            "the user knowingly accepted this with the frozen 156-FOIL economy (2026-10-31).".format(
                np50=fmt_ms(normal.get("total", {}).get("p50")),
                np95=fmt_ms(normal.get("total", {}).get("p95")),
                sp50=fmt_ms(slow.get("total", {}).get("p50")),
                sp95=fmt_ms(slow.get("total", {}).get("p95")),
                fp50=fmt_ms(fast.get("total", {}).get("p50")),
            )
        )
        return 0
    print("BALANCE FAIL - see failing checks above", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
