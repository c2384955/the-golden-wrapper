/* OWNER: interaction-dev — v0.7.4 table/short-belt tray drag (docs/16 §3).
 *
 * v0.7.4 keeps the v0.7.3 rule that the ONLY draggable object is the recycle
 * tray.  The grab point is the crosshair ray intersected with the tabletop plane
 * (y = tableTopY); the tray keeps its initial offset from that point.
 *
 * The drag CLAMP is now the union of two rects (docs/16 §3):
 *   - the 7.4 m tabletop rect x[-3.3,4.1] z[-0.2,1.4] (inset dragInset), and
 *   - the short conveyor-belt rect x[6.3,7.5] z[.32,.88], where the tray rides at
 *     belt height (~1.00) instead of the tabletop.
 * The two rects are disjoint: the point snaps to the nearest rect edge when the
 * crosshair is in the 2.2 m walking gap, so the tray never floats between them.
 * X/Z are also clamped to interact.range − 0.05 so the tray can never be
 * telekinetically dragged beyond the player's physical reach — the player must
 * walk east towards the window to pour.
 *
 * release resolution is interaction.js: it reads getDropZone() ("table" or
 * "belt") and either commits a tabletop position (core.setTrayPosition) or runs
 * core.exportTray + rig.pourTrayToWindow.  The tray DATA position never follows
 * the visual to the belt; core.exportTray leaves the last tabletop position in
 * data (docs/16 §3/§9.1).
 *
 * This module never touches the cursor, pointer lock, focus or any DOM style:
 * it only moves the object the rig hands it.  begin/update/end/cancel keep the
 * v0.7.2 signatures because tools read them; "camera" mode is rejected (false)
 * for compatibility.
 */
(() => {
  const GW = window.GW;
  GW.world = GW.world || {};
  const L = (GW.TUNING && GW.TUNING.layout) || {};
  const INTERACT = L.interact || {};
  const INSET = typeof INTERACT.dragInset === "number" ? INTERACT.dragInset : 0.06;
  const BELT_INSET = 0.02;
  const RANGE = typeof INTERACT.range === "number" ? INTERACT.range : 2.6;
  // Frozen v0.7.4 layout fallbacks (docs/16 §2) for the window before
  // tuning.json lands: table 7.4 / centre (0.4,0.6) / top 0.95; short belt
  // x[6.3,7.5], z width 0.56, top 0.98, centred at z 0.60.
  const TABLE_DEFAULTS = { length: 7.4, width: 1.6, topY: 0.95, centerX: 0.4, centerZ: 0.6 };
  const BELT_DEFAULTS = { minX: 6.3, maxX: 7.5, width: 0.56, topY: 0.98, z: 0.6 };
  const REACH_MARGIN = 0.05;

  const CENTER = new THREE.Vector2(0, 0);
  const raycaster = new THREE.Raycaster();
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -TABLE_DEFAULTS.topY);
  const point = new THREE.Vector3();

  let target = null; // object being moved (tray)
  let kind = ""; // "tray"
  let mode = "table";
  let options = null;
  let start = null; // original {x,y,z} (restored by cancel)
  let offset = { x: 0, z: 0 }; // grab offset from the table plane hit
  let lastPlane = { x: 0, z: 0 }; // last clamped tray position
  let lastZone = "table"; // "table" | "belt"
  let lastAimPoint = { x: 0, y: 0, z: 0 };
  let moved = false;
  let startedAt = 0;

  function camera() {
    return (GW.world && GW.world.camera) || null;
  }

  function tableRect() {
    const world = GW.world || {};
    if (world.tableRect) return world.tableRect;
    const table = L.table || {};
    const center = table.center && typeof table.center.x === "number" ? table.center : null;
    const length = typeof table.length === "number" ? table.length : TABLE_DEFAULTS.length;
    const width = typeof table.width === "number" ? table.width : TABLE_DEFAULTS.width;
    const centerX = center ? center.x : TABLE_DEFAULTS.centerX;
    const centerZ = center ? center.z : TABLE_DEFAULTS.centerZ;
    return {
      minX: centerX - length / 2,
      maxX: centerX + length / 2,
      minZ: centerZ - width / 2,
      maxZ: centerZ + width / 2,
    };
  }

  function tableTopY() {
    const world = GW.world || {};
    if (typeof world.tableTopY === "number") return world.tableTopY;
    return (L.table && typeof L.table.topY === "number" && L.table.topY) || TABLE_DEFAULTS.topY;
  }

  // Short-belt zone: core.conveyorBelt() is authoritative once the v6 rules
  // land; the rig zone is the geometric fallback; tuning is the last resort.
  function beltInfo() {
    const core = GW.core || {};
    const source =
      (typeof core.conveyorBelt === "function" && safeCall(core, "conveyorBelt")) ||
      (function () {
        const rig = GW.world && GW.world.rig;
        if (rig && typeof rig.getConveyorZone === "function") {
          const zone = safeCall(rig, "getConveyorZone");
          if (zone && typeof zone.minX === "number") return zone;
        }
        return null;
      })() ||
      (GW.world && GW.world.zones && GW.world.zones.conveyor) ||
      null;
    const belt = (L.conveyor && L.conveyor.belt) || {};
    const minX = numOr(source && source.minX, numOr(belt.minX, BELT_DEFAULTS.minX));
    const maxX = numOr(source && source.maxX, numOr(belt.maxX, BELT_DEFAULTS.maxX));
    const width = numOr(belt.width, numOr(source && source.width, BELT_DEFAULTS.width));
    const z = numOr(
      source && typeof source.z === "number" ? source.z : null,
      numOr(belt.z, numOr(L.conveyor && L.conveyor.pour && L.conveyor.pour.z, BELT_DEFAULTS.z))
    );
    const minZ = numOr(source && source.minZ, z - width / 2);
    const maxZ = numOr(source && source.maxZ, z + width / 2);
    const topY = numOr(belt.topY, numOr(source && source.topY, BELT_DEFAULTS.topY));
    return { minX, maxX, minZ, maxZ, width, z, topY };
  }

  function safeCall(api, name) {
    try {
      if (!api || typeof api[name] !== "function") return null;
      return api[name]();
    } catch (error) {
      return null;
    }
  }

  function numOr(value, fallback) {
    return typeof value === "number" && isFinite(value) ? value : fallback;
  }

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function insideRect(x, z, rect, inset) {
    return x >= rect.minX + inset && x <= rect.maxX - inset && z >= rect.minZ + inset && z <= rect.maxZ - inset;
  }

  function clampRect(x, z, rect, inset) {
    return {
      x: clamp(x, rect.minX + inset, rect.maxX - inset),
      z: clamp(z, rect.minZ + inset, rect.maxZ - inset),
    };
  }

  function distanceSq(x, z, point2) {
    const dx = x - point2.x;
    const dz = z - point2.z;
    return dx * dx + dz * dz;
  }

  // Union clamp: inside either rect keeps the point; otherwise snap to the
  // nearest rect edge (the 2.2 m gap between table tail and short belt is never
  // a valid tray position).
  function clampToUnion(x, z) {
    const table = tableRect();
    const belt = beltInfo();
    if (insideRect(x, z, table, INSET)) return { x, z, zone: "table" };
    if (insideRect(x, z, belt, BELT_INSET)) return { x, z, zone: "belt" };
    const tablePoint = clampRect(x, z, table, INSET);
    const beltPoint = clampRect(x, z, belt, BELT_INSET);
    if (distanceSq(x, z, tablePoint) <= distanceSq(x, z, beltPoint)) {
      return { x: tablePoint.x, z: tablePoint.z, zone: "table" };
    }
    return { x: beltPoint.x, z: beltPoint.z, zone: "belt" };
  }

  // Interaction range clamp on the horizontal plane: the tray can never be
  // dragged further from the player than interact.range (docs/12 §1.2).
  function clampReach(x, z) {
    const cam = camera();
    if (!cam || !cam.position) return { x, z };
    const dx = x - cam.position.x;
    const dz = z - cam.position.z;
    const distance = Math.hypot(dx, dz);
    const max = Math.max(0.2, RANGE - REACH_MARGIN);
    if (!isFinite(distance) || distance <= max) return { x, z };
    const scale = max / distance;
    return { x: cam.position.x + dx * scale, z: cam.position.z + dz * scale };
  }

  // Intersect the current crosshair ray with the tabletop plane.  Returns null
  // when the camera looks up/away (parallel ray) so the tray holds still instead
  // of jumping to a wrap-around point.
  function planePoint() {
    const cam = camera();
    if (!cam || !cam.position) return null;
    if (typeof cam.updateMatrixWorld === "function") cam.updateMatrixWorld();
    raycaster.setFromCamera(CENTER, cam);
    plane.constant = -tableTopY();
    const hit = raycaster.ray.intersectPlane(plane, point);
    if (!hit) return null;
    lastAimPoint = { x: point.x, y: tableTopY(), z: point.z };
    return { x: point.x, z: point.z };
  }

  function applyPosition(x, z) {
    if (!target || !target.position) return;
    const union = clampToUnion(x, z);
    const reach = clampReach(union.x, union.z);
    if (Math.abs(reach.x - start.x) > 0.001 || Math.abs(reach.z - start.z) > 0.001) moved = true;
    // Recompute the drop zone AFTER the reach clamp: if the player is too far
    // away the clamp can pull the tray off the belt, and it must not count as a
    // belt drop (that would pour a tray the player never actually reached).
    const belt = beltInfo();
    const onBelt = insideRect(reach.x, reach.z, belt, 0);
    const wasOnBelt = lastZone === "belt";
    target.position.x = reach.x;
    target.position.z = reach.z;
    // The tray rides at belt height (~1.00) over the short belt; on the table the
    // rig keeps its own lift height (we only restore when coming back off the
    // belt).  This is visual only — the core data position never follows the
    // tray to the belt.
    if (onBelt) target.position.y = belt.topY + 0.02;
    else if (wasOnBelt) target.position.y = start && typeof start.y === "number" ? start.y : tableTopY();
    lastPlane = { x: reach.x, z: reach.z };
    lastZone = onBelt ? "belt" : "table";
  }

  function setDraggingFlag(value) {
    const rig = GW.world && GW.world.rig;
    if (rig && typeof rig.setDragState === "function") {
      try {
        rig.setDragState(value);
      } catch (error) {
        // Highlight is cosmetic; dragging itself must keep working.
      }
    }
  }

  function clear() {
    const previous = target;
    target = null;
    kind = "";
    mode = "table";
    options = null;
    start = null;
    offset = { x: 0, z: 0 };
    lastZone = "table";
    moved = false;
    return previous;
  }

  GW.world.drag = {
    /*
     * begin(obj, dragKind, opts)
     *   obj       rig object to move (the tray group; required)
     *   dragKind  only "tray" is supported in v0.7.4
     *   opts      optional; "camera" mode is rejected because the chocolate drag
     *             was removed in v0.7.3.
     */
    begin(obj, dragKind, opts) {
      if (target) return false;
      if (opts && opts.mode === "camera") return false; // removed in v0.7.3
      const chosenKind = dragKind || "tray";
      if (chosenKind !== "tray") return false;
      if (!obj || !obj.position) return false;
      target = obj;
      kind = chosenKind;
      mode = "table";
      options = opts || null;
      startedAt = performance.now();
      start = { x: obj.position.x, y: obj.position.y, z: obj.position.z };
      const hit = planePoint();
      if (hit) {
        offset.x = obj.position.x - hit.x;
        offset.z = obj.position.z - hit.z;
      } else {
        offset.x = 0;
        offset.z = 0;
      }
      lastPlane = { x: obj.position.x, z: obj.position.z };
      lastAimPoint = { x: obj.position.x, y: obj.position.y, z: obj.position.z };
      const belt = beltInfo();
      lastZone =
        obj.position.x >= belt.minX && obj.position.x <= belt.maxX && obj.position.z >= belt.minZ && obj.position.z <= belt.maxZ
          ? "belt"
          : "table";
      moved = false;
      setDraggingFlag(true);
      return true;
    },

    update() {
      if (!target) return;
      const hit = planePoint();
      if (!hit) return;
      applyPosition(hit.x + offset.x, hit.z + offset.z);
    },

    // Returns {kind, mode, target, x, y, z, zone, moved, start, aim, plane,
    // elapsedMs}; interaction decides keep/pour/restore.
    end() {
      if (!target) return null;
      const result = {
        kind,
        mode,
        target,
        x: lastPlane.x,
        y: target && target.position ? target.position.y : tableTopY(),
        z: lastPlane.z,
        zone: lastZone,
        moved,
        start: start ? { x: start.x, y: start.y, z: start.z } : null,
        aim: { x: lastAimPoint.x, y: lastAimPoint.y, z: lastAimPoint.z },
        plane: { x: lastPlane.x, z: lastPlane.z },
        elapsedMs: Math.max(0, performance.now() - startedAt),
      };
      setDraggingFlag(false);
      clear();
      return result;
    },

    // Restores the original table position (invalid drop / pause / lock loss).
    cancel() {
      if (!target) return null;
      const restored = start;
      if (target.position && restored) {
        target.position.x = restored.x;
        target.position.y = restored.y;
        target.position.z = restored.z;
      }
      const cancelledKind = kind;
      setDraggingFlag(false);
      clear();
      return restored
        ? { kind: cancelledKind, mode: "table", x: restored.x, y: restored.y, z: restored.z, zone: "table", cancelled: true }
        : { kind: cancelledKind, mode: "table", zone: "table", cancelled: true };
    },

    isDragging() {
      return !!target;
    },

    getTarget() {
      return target;
    },

    getKind() {
      return kind;
    },

    getMode() {
      return mode;
    },

    getPlanePoint() {
      return { x: lastPlane.x, z: lastPlane.z };
    },

    // "table" | "belt" — interaction.js uses this on release (docs/16 §3).
    getDropZone() {
      return { zone: lastZone, x: lastPlane.x, z: lastPlane.z };
    },

    getZone() {
      return lastZone;
    },

    getAim() {
      return { x: lastAimPoint.x, y: lastAimPoint.y, z: lastAimPoint.z };
    },

    getStart() {
      return start ? { x: start.x, y: start.y, z: start.z } : null;
    },

    getReach() {
      return RANGE;
    },

    getTableRect() {
      return tableRect();
    },

    getBeltRect() {
      return beltInfo();
    },

    isMoved() {
      return moved;
    },
  };
})();
