/* OWNER: interaction-dev — v0.7.3 table-plane tray drag (docs/14 §2.1/§2.4).
 *
 * v0.7.3 removed the camera-relative chocolate hold entirely: the only drag in
 * the game is the recycle tray.  The grab point is the crosshair ray intersected
 * with the tabletop plane (y = tableTopY); the tray keeps its initial offset from
 * that point.  X/Z are clamped to GW.world.tableRect (absolute world coords,
 * inset by TUNING.layout.interact.dragInset) AND to interact.range − 0.05 so the
 * tray can never be telekinetically dragged beyond the player's physical reach;
 * the core validates the final position (box/stack overlaps, dock) on release.
 *
 * This module never touches the cursor, pointer lock, focus or any DOM style:
 * it only moves the object the rig hands it.  begin/update/end/cancel keep the
 * v0.7.2 signatures because tools/e2e_v07.py and interaction_test.py snapshot
 * them; "camera" mode is rejected (false) for compatibility.
 */
(() => {
  const GW = window.GW;
  GW.world = GW.world || {};
  const L = (GW.TUNING && GW.TUNING.layout) || {};
  const INTERACT = L.interact || {};
  const INSET = typeof INTERACT.dragInset === "number" ? INTERACT.dragInset : 0.06;
  const RANGE = typeof INTERACT.range === "number" ? INTERACT.range : 2.6;
  const TABLE_TOP = (L.table && typeof L.table.topY === "number" && L.table.topY) || 0.95;
  const REACH_MARGIN = 0.05;

  const CENTER = new THREE.Vector2(0, 0);
  const raycaster = new THREE.Raycaster();
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -TABLE_TOP);
  const point = new THREE.Vector3();

  let target = null; // object being moved (tray)
  let kind = ""; // "tray"
  let mode = "table";
  let options = null;
  let start = null; // original {x,y,z} (restored by cancel)
  let offset = { x: 0, z: 0 }; // grab offset from the table plane hit
  let lastPlane = { x: 0, z: 0 }; // last clamped tray position
  let lastAimPoint = { x: 0, y: 0, z: 0 };
  let moved = false;
  let startedAt = 0;

  function camera() {
    return (GW.world && GW.world.camera) || null;
  }

  function tableRect() {
    const world = GW.world || {};
    if (world.tableRect) return world.tableRect;
    const table = L.table || { length: 8.4, width: 1.6 };
    const center = (table.center && typeof table.center.x === "number" ? table.center : null) || {};
    const centerX = typeof center.x === "number" ? center.x : 0.9;
    const centerZ = typeof center.z === "number" ? center.z : 0.6;
    return {
      minX: centerX - table.length / 2,
      maxX: centerX + table.length / 2,
      minZ: centerZ - table.width / 2,
      maxZ: centerZ + table.width / 2,
    };
  }

  function tableTopY() {
    const world = GW.world || {};
    return typeof world.tableTopY === "number" ? world.tableTopY : TABLE_TOP;
  }

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function clampToTable(x, z) {
    const rect = tableRect();
    return {
      x: clamp(x, rect.minX + INSET, rect.maxX - INSET),
      z: clamp(z, rect.minZ + INSET, rect.maxZ - INSET),
    };
  }

  // Interaction range clamp on the horizontal plane: the tray can never be
  // dragged further from the player than interact.range (docs/12 §1.2 / Lead
  // decision for v0.7.3) — "anywhere on the table" still means physically
  // reachable.  The player must walk toward the conveyor dock to dock the tray.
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

  // docs/14 §2.4: the tray may be dragged anywhere valid on the tabletop; the
  // core validates the final position (box/stack overlaps, dock) on release.
  function applyTablePosition(x, z) {
    if (!target || !target.position) return;
    const clamped = clampToTable(x, z);
    const reach = clampReach(clamped.x, clamped.z);
    if (Math.abs(reach.x - start.x) > 0.001 || Math.abs(reach.z - start.z) > 0.001) moved = true;
    target.position.x = reach.x;
    target.position.z = reach.z;
    lastPlane = { x: reach.x, z: reach.z };
  }

  // The rig owns the visual drag state (tray lift + highlight); keep the old
  // objects hook as a defensive fallback only.
  function setDraggingFlag(value) {
    const rig = GW.world && GW.world.rig;
    if (rig && typeof rig.setDragState === "function") {
      try {
        if (rig.setDragState(target, value) !== false) return;
      } catch (error) {
        // fall through to the legacy hook
      }
    }
    const api = GW.world.objects;
    if (api && typeof api.setDragState === "function") {
      try {
        api.setDragState(target, value);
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
    moved = false;
    return previous;
  }

  GW.world.drag = {
    /*
     * begin(obj, dragKind, opts)
     *   obj       rig object to move (the tray group; required)
     *   dragKind  only "tray" is supported in v0.7.3
     *   opts      ignored beyond optional offset compatibility; camera mode is
     *             rejected because the chocolate drag was removed.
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
      moved = false;
      setDraggingFlag(true);
      return true;
    },

    update() {
      if (!target) return;
      const hit = planePoint();
      if (!hit) return;
      applyTablePosition(hit.x + offset.x, hit.z + offset.z);
    },

    // Returns {kind, mode, target, x, y, z, moved, start, aim, plane, elapsedMs};
    // the caller decides keep/dock/restore.
    end() {
      if (!target) return null;
      const result = {
        kind,
        mode,
        target,
        x: lastPlane.x,
        y: target && target.position ? target.position.y : tableTopY(),
        z: lastPlane.z,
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
        target.position.z = restored.z;
      }
      const cancelledKind = kind;
      setDraggingFlag(false);
      clear();
      return restored
        ? { kind: cancelledKind, mode: "table", x: restored.x, y: restored.y, z: restored.z, cancelled: true }
        : { kind: cancelledKind, mode: "table", cancelled: true };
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

    getAim() {
      return { x: lastAimPoint.x, y: lastAimPoint.y, z: lastAimPoint.z };
    },

    getStart() {
      return start ? { x: start.x, y: start.y, z: start.z } : null;
    },

    getReach() {
      return RANGE;
    },

    isMoved() {
      return moved;
    },
  };
})();
