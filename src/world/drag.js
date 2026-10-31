/* OWNER: interaction-dev — v0.7.2 hold-and-carry drag model.
 *
 * Two modalities share one small state machine (docs/12 §4.1):
 *
 *   "table"     the tray: the grab point is the crosshair ray intersected with
 *               the tabletop plane (y = tableTopY); the object keeps its initial
 *               offset from that point.  X/Z are clamped to GW.world.tableRect
 *               (absolute world coords, inset by TUNING.layout.interact.dragInset).
 *   "camera"    a held chocolate (1 or 6 pieces): the rig object is carried in
 *               front of the camera, lower area, and follows it every frame
 *               (camera-relative offset, never the table plane).  Reach is
 *               clamped to TUNING.layout.interact.range (2.6 m) so a carried
 *               item can never be "used" beyond the interaction range.
 *
 * This module never touches the cursor, pointer lock, focus or any DOM style:
 * it only moves the object the rig hands it, exactly as docs/12 §4.1 requires.
 * begin/update/end/cancel are kept because tools/e2e_v07.py snapshots them.
 */
(() => {
  const GW = window.GW;
  GW.world = GW.world || {};
  const L = (GW.TUNING && GW.TUNING.layout) || {};
  const INTERACT = L.interact || {};
  const INSET = typeof INTERACT.dragInset === "number" ? INTERACT.dragInset : 0.06;
  const RANGE = typeof INTERACT.range === "number" ? INTERACT.range : 2.6;
  const TABLE_TOP = (L.table && typeof L.table.topY === "number" && L.table.topY) || 0.95;
  // Carried chocolate sits below the crosshair so it can never hide the aim
  // point (docs/12 §3.1: hand model "相机下缘").
  const HELD_OFFSET = { x: 0.17, y: -0.235, z: -0.42 };
  const MIN_HELD_DISTANCE = 0.28;
  const REACH_MARGIN = 0.05;

  const CENTER = new THREE.Vector2(0, 0);
  const raycaster = new THREE.Raycaster();
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -TABLE_TOP);
  const point = new THREE.Vector3();
  const held = new THREE.Vector3();
  const forward = new THREE.Vector3();
  const quat = new THREE.Quaternion();

  let target = null; // object being moved (tray; optional for camera mode)
  let kind = ""; // "tray" | "chocolate"
  let mode = "table"; // "table" | "camera"
  let options = null;
  let start = null; // original {x,y,z} (restored by cancel in table mode)
  let offset = { x: 0, z: 0 }; // grab offset from the table plane hit
  let lastPlane = { x: 0, z: 0 }; // last clamped tray position / last aim (x,z)
  let lastAimPoint = { x: 0, y: 0, z: 0 };
  let heldLocal = HELD_OFFSET;
  let moved = false;
  let startedAt = 0;

  function camera() {
    return (GW.world && GW.world.camera) || null;
  }

  function tableRect() {
    const world = GW.world || {};
    if (world.tableRect) return world.tableRect;
    const table = L.table || { length: 6.4, width: 1.2 };
    const station = (world.stations && world.stations.table) || {};
    const centerX = typeof station.x === "number" ? station.x : 0.9;
    const centerZ = typeof station.z === "number" ? station.z : 0.6;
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

  // Interaction range clamp on the horizontal plane: a drag can never pull an
  // object further from the player than interact.range (docs/12 §1.2).
  function clampReach(x, z) {
    const cam = camera();
    if (!cam) return { x, z };
    const dx = x - cam.position.x;
    const dz = z - cam.position.z;
    const distance = Math.hypot(dx, dz);
    const max = Math.max(0.2, RANGE - REACH_MARGIN);
    if (!isFinite(distance) || distance <= max) return { x, z };
    const scale = max / distance;
    return { x: cam.position.x + dx * scale, z: cam.position.z + dz * scale };
  }

  // Intersect the current crosshair ray with the tabletop plane.  Returns null
  // when the camera looks up/away (parallel ray) so the tray simply holds still
  // instead of jumping to a wrap-around point.
  function planePoint() {
    const cam = camera();
    if (!cam) return null;
    cam.updateMatrixWorld();
    raycaster.setFromCamera(CENTER, cam);
    plane.constant = -tableTopY();
    const hit = raycaster.ray.intersectPlane(plane, point);
    if (!hit) return null;
    return { x: point.x, z: point.z };
  }

  function aimPoint() {
    const cam = camera();
    if (!cam) return null;
    cam.updateMatrixWorld();
    cam.getWorldDirection(forward);
    const distance = Math.min(RANGE, 2.0);
    lastAimPoint = {
      x: cam.position.x + forward.x * distance,
      y: cam.position.y + forward.y * distance,
      z: cam.position.z + forward.z * distance,
    };
    return lastAimPoint;
  }

  function applyTablePosition(x, z) {
    if (!target) return;
    const clamped = clampToTable(x, z);
    const reach = clampReach(clamped.x, clamped.z);
    if (Math.abs(reach.x - start.x) > 0.001 || Math.abs(reach.z - start.z) > 0.001) moved = true;
    target.position.x = reach.x;
    target.position.z = reach.z;
    lastPlane = { x: reach.x, z: reach.z };
  }

  // Camera-relative hold: object = camera position + camera-rotated offset.
  // No smoothing/spring so the item tracks the view exactly (scripted, no physics).
  function updateHeldPosition() {
    const cam = camera();
    if (!cam) return;
    cam.updateMatrixWorld();
    quat.copy(cam.quaternion);
    held.set(heldLocal.x, heldLocal.y, heldLocal.z).applyQuaternion(quat);
    const length = held.length();
    const max = Math.max(MIN_HELD_DISTANCE, RANGE - REACH_MARGIN);
    if (length > max) held.multiplyScalar(max / length);
    lastAimPoint = {
      x: cam.position.x + held.x,
      y: cam.position.y + held.y,
      z: cam.position.z + held.z,
    };
    if (target) {
      target.position.set(lastAimPoint.x, lastAimPoint.y, lastAimPoint.z);
      // Keep the carried chocolate roughly aligned with the view (no roll).
      target.rotation.set(cam.rotation.x, cam.rotation.y, cam.rotation.z, "YXZ");
    }
    lastPlane = { x: lastAimPoint.x, z: lastAimPoint.z };
    moved = true;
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
    heldLocal = HELD_OFFSET;
    return previous;
  }

  GW.world.drag = {
    /*
     * begin(obj, dragKind, opts)
     *   obj       rig object to move (required for "table"; optional for
     *             "camera" — the rig may own the visual and return null)
     *   dragKind  "tray" | "chocolate" (defaults to obj.userData.type)
     *   opts      {mode:"table"|"camera", offset:{x,y,z}}
     */
    begin(obj, dragKind, opts) {
      if (target) return false;
      const chosenKind = dragKind || (obj && obj.userData && obj.userData.type) || "tray";
      const chosenMode =
        (opts && (opts.mode === "table" || opts.mode === "camera") && opts.mode) ||
        (chosenKind === "chocolate" ? "camera" : "table");
      if (chosenMode === "table" && (!obj || !obj.position)) return false;
      target = obj || null;
      kind = chosenKind;
      mode = chosenMode;
      options = opts || null;
      startedAt = performance.now();
      if (opts && opts.offset) {
        heldLocal = {
          x: typeof opts.offset.x === "number" ? opts.offset.x : HELD_OFFSET.x,
          y: typeof opts.offset.y === "number" ? opts.offset.y : HELD_OFFSET.y,
          z: typeof opts.offset.z === "number" ? opts.offset.z : HELD_OFFSET.z,
        };
      } else {
        heldLocal = HELD_OFFSET;
      }
      if (chosenMode === "camera") {
        updateHeldPosition();
        if (target) {
          start = { x: target.position.x, y: target.position.y, z: target.position.z };
        } else {
          start = { x: lastAimPoint.x, y: lastAimPoint.y, z: lastAimPoint.z };
        }
        moved = false;
      } else {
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
        moved = false;
      }
      setDraggingFlag(true);
      return true;
    },

    update() {
      if (!target && mode !== "camera") return;
      if (!target && kind !== "chocolate") return;
      if (mode === "camera") {
        updateHeldPosition();
        return;
      }
      const hit = planePoint();
      if (!hit) return;
      applyTablePosition(hit.x + offset.x, hit.z + offset.z);
    },

    // Returns {kind, mode, target, x, y, z, moved, aim, plane}; the caller
    // decides snap/press/stay (tray) or pad/tray/return (chocolate).
    end() {
      if (!target && kind !== "chocolate") return null;
      const result = {
        kind,
        mode,
        target,
        x: lastPlane.x,
        y: target ? target.position.y : lastAimPoint.y,
        z: lastPlane.z,
        moved,
        aim: { x: lastAimPoint.x, y: lastAimPoint.y, z: lastAimPoint.z },
        plane: { x: lastPlane.x, z: lastPlane.z },
        elapsedMs: Math.max(0, performance.now() - startedAt),
      };
      setDraggingFlag(false);
      clear();
      return result;
    },

    // Table mode restores the original table position (tray snap-back).
    // Camera mode keeps the carried object where it is so the rig can animate
    // it home; it only detaches (no cursor tricks).
    cancel() {
      if (!target && kind !== "chocolate") return null;
      const restored = start;
      const cancelledKind = kind;
      const cancelledMode = mode;
      if (cancelledMode === "table" && target && restored) {
        target.position.x = restored.x;
        target.position.z = restored.z;
      }
      setDraggingFlag(false);
      clear();
      return restored
        ? {
            kind: cancelledKind,
            mode: cancelledMode,
            x: restored.x,
            y: restored.y,
            z: restored.z,
            cancelled: true,
          }
        : { kind: cancelledKind, mode: cancelledMode, cancelled: true };
    },

    isDragging() {
      return !!target || (mode === "camera" && !!kind);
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

    getReach() {
      return RANGE;
    },

    isMoved() {
      return moved;
    },
  };
})();
