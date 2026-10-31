/* OWNER: interaction-dev — right-button tabletop drag, clamp, drop targets.
 *
 * The grab point is the crosshair ray intersected with the tabletop plane
 * (y = tableTopY).  The object keeps its initial offset from that point, so it
 * feels grabbed rather than teleported.  X/Z are clamped to the tabletop rect
 * inset by TUNING.layout.interact.dragInset, so an object can never be dragged
 * off the table.  Y and rotation stay world-owned (world lifts the prop 2cm and
 * moves follower meshes while dragging).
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
    return {
      minX: -table.length / 2,
      maxX: table.length / 2,
      minZ: -table.width / 2,
      maxZ: table.width / 2,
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

  function setDraggingFlag(value) {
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
      kind = dragKind || (obj.userData && obj.userData.type) || "crate";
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

    // Returns {kind, x, z, moved}; the caller decides snap/recycle/stay.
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
