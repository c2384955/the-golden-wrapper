/* OWNER: interaction-dev — right-button tabletop drag for the v0.7 tray.
 *
 * Only the tray is draggable in v0.7 (boxes are carried with clicks).  The grab
 * point is the crosshair ray intersected with the tabletop plane
 * (y = GW.world.tableTopY); the object keeps its initial offset from that
 * point.  X/Z are clamped to GW.world.tableRect (absolute world coords, inset
 * by TUNING.layout.interact.dragInset) so the tray can never leave the table.
 * Y and rotation stay world-owned; the rig lifts the tray 2cm while dragging.
 */
(() => {
  const GW = window.GW;
  GW.world = GW.world || {};
  const L = GW.TUNING.layout;
  const INSET = L.interact.dragInset;
  const CENTER = new THREE.Vector2(0, 0);
  const raycaster = new THREE.Raycaster();
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -L.table.topY);
  const point = new THREE.Vector3();

  let target = null;
  let kind = "";
  let start = null;
  let offset = { x: 0, z: 0 };
  let lastPlane = { x: 0, z: 0 };
  let moved = false;

  function tableRect() {
    const world = GW.world || {};
    if (world.tableRect) return world.tableRect;
    const table = L.table;
    const station = (world.stations && world.stations.table) || {};
    const centerX = typeof station.x === "number" ? station.x : 0.9;
    const centerZ = typeof station.z === "number" ? station.z : 0.5;
    return {
      minX: centerX - table.length / 2,
      maxX: centerX + table.length / 2,
      minZ: centerZ - table.width / 2,
      maxZ: centerZ + table.width / 2,
    };
  }

  function tableTopY() {
    const world = GW.world || {};
    return typeof world.tableTopY === "number" ? world.tableTopY : L.table.topY;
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

  // Intersect the current crosshair ray with the tabletop plane.  Returns null
  // when the camera looks up/away (parallel ray) so the object simply holds
  // still instead of jumping to a wrap-around point.
  function planePoint() {
    const camera = GW.world.camera;
    if (!camera) return null;
    camera.updateMatrixWorld();
    raycaster.setFromCamera(CENTER, camera);
    plane.constant = -tableTopY();
    const hit = raycaster.ray.intersectPlane(plane, point);
    if (!hit) return null;
    return { x: point.x, z: point.z };
  }

  function applyPosition(x, z) {
    if (!target) return;
    const next = clampToTable(x, z);
    if (Math.abs(next.x - start.x) > 0.001 || Math.abs(next.z - start.z) > 0.001) moved = true;
    target.position.x = next.x;
    target.position.z = next.z;
    lastPlane = next;
  }

  // The rig owns the visual drag state (lift + highlight); keep the old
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
    start = null;
    offset = { x: 0, z: 0 };
    moved = false;
    return previous;
  }

  GW.world.drag = {
    begin(obj, dragKind) {
      if (target || !obj || !obj.position) return false;
      target = obj;
      kind = dragKind || (obj.userData && obj.userData.type) || "tray";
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
      setDraggingFlag(true);
      return true;
    },

    update() {
      if (!target) return;
      const hit = planePoint();
      if (!hit) return;
      applyPosition(hit.x + offset.x, hit.z + offset.z);
    },

    // Returns {kind, target, x, z, moved}; the caller decides snap/press/stay.
    end() {
      if (!target) return null;
      const result = {
        kind,
        target,
        x: target.position.x,
        z: target.position.z,
        moved,
      };
      setDraggingFlag(false);
      clear();
      return result;
    },

    cancel() {
      if (!target) return null;
      const restored = start;
      target.position.x = restored.x;
      target.position.z = restored.z;
      setDraggingFlag(false);
      clear();
      return restored;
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

    getPlanePoint() {
      return { x: lastPlane.x, z: lastPlane.z };
    },
  };
})();
