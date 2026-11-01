/* OWNER: interaction-dev — v0.7.5 tray HAND CARRY (docs/17 §4).
 *
 * v0.7.5 replaces the v0.7.4 table-plane telekinetic tray drag with a real hand
 * carry:
 *   - RMB down on the tray lifts it smoothly (CARRY_LIFT_MS) from its table pose
 *     into a lower-right camera-space pose (≈ (0.45, -0.42, -1.05), slightly
 *     tilted) and bobs gently while held; it follows the view through an
 *     exponential follow, never a table-plane clamp.
 *   - while carried the crosshair decides the drop:
 *       "window" — the ray hits the east iron-window opening plane
 *                  (GW.world.hatchOpening / GW.world.hatch, padded, in reach);
 *       "table"  — the ray hits the tabletop rect;
 *       "none"   — anything else (smooth restore).
 *   - end()/cancel()/beginReturnTo() hand the visual back: beginReturnTo runs a
 *     continuous 240 ms lower animation to the target (committed table position
 *     or the original start pose).  The caller (interaction.js) keeps updating
 *     the drag until isReturning() clears, then calls end()/cancel().
 *
 * The core data tray position never follows the carried visual: interaction.js
 * commits core.setTrayPosition only on a table release and calls
 * core.exportTray + rig.pourTrayToWindow({count, from: carriedPosition}) on a
 * window release.
 *
 * No belt exists in v0.7.5: this module never clamps to, or reads, a belt rect.
 * begin/update/end/cancel keep their historical signatures; "camera" mode is
 * still rejected.  This module never touches the cursor, pointer lock, focus or
 * any DOM style: it only moves the object the rig hands it.
 */
(() => {
  const GW = window.GW;
  GW.world = GW.world || {};
  const T = GW.TUNING || {};
  const L = T.layout || {};
  const INTERACT = L.interact || {};
  const RANGE = typeof INTERACT.range === "number" ? INTERACT.range : 2.6;

  // Frozen layout fallbacks (docs/16 §2 + docs/17 §3) for the window before the
  // scene/tuning owners land their files.  No belt fallback exists.
  const TABLE_DEFAULTS = { length: 7.4, width: 1.6, topY: 0.95, centerX: 0.4, centerZ: 0.6 };
  const HATCH_DEFAULTS = { x: 7.49, y: 1.45, z: 0.6, width: 1.2, height: 0.95 };

  // Hand-carry pose in camera space: lower right, slightly in front, tilted.
  const CARRY = { x: 0.45, y: -0.42, z: -1.05 };
  const CARRY_TILT = { x: 0.55, y: 0.18, z: -0.18 };
  const CARRY_LIFT_MS = 260; // smooth lift from table to hand (250-300 ms)
  const CARRY_RETURN_MS = 240; // continuous lower animation on restore/commit
  const CARRY_TAP_MS = 180; // release before this = quick tap (old semantics)
  const CARRY_FOLLOW = 22; // exponential follow rate (1/s)
  const CARRY_BOB_Y = 0.012;
  const CARRY_BOB_X = 0.006;
  const WINDOW_PAD = 0.1; // ray must land within opening + small padding
  const TWO_PI = Math.PI * 2;

  let target = null; // tray object being carried
  let kind = "";
  let mode = "";
  let options = null;
  let start = null; // {position:{x,y,z}, rotation:{x,y,z}} captured at begin
  let phase = "idle"; // idle | carry | return | done
  let carryAge = 0; // seconds since the carry began
  let elapsed = 0; // total seconds since begin
  let returnAge = 0;
  let returnTotal = CARRY_RETURN_MS / 1000;
  let returnFrom = null;
  let returnFromRot = null;
  let returnDest = null; // absolute {x,y,z}; null = the original table pose
  let pose = { x: 0, y: 0, z: 0 };
  let rot = { x: 0, y: 0, z: 0 };
  let zone = "none"; // window | table | none
  let zonePoint = null; // {x,y,z} of the crosshair drop target
  let tap = true; // release before CARRY_TAP_MS / no meaningful carry
  let moved = false;
  let aimMoved = 0; // accumulated look movement while carrying (radians)
  let lastYaw = 0;
  let lastPitch = 0;

  function numOr(value, fallback) {
    return typeof value === "number" && isFinite(value) ? value : fallback;
  }

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function lerp(from, to, k) {
    return from + (to - from) * k;
  }

  function smoothstep(k) {
    const t = clamp(k, 0, 1);
    return t * t * (3 - 2 * t);
  }

  function easeOutCubic(k) {
    const t = clamp(k, 0, 1);
    return 1 - Math.pow(1 - t, 3);
  }

  function wrapAngle(value) {
    let next = value % TWO_PI;
    if (next > Math.PI) next -= TWO_PI;
    if (next < -Math.PI) next += TWO_PI;
    return next;
  }

  function camera() {
    return (GW.world && GW.world.camera) || null;
  }

  function tableRect() {
    const world = GW.world || {};
    if (world.tableRect) return world.tableRect;
    const table = L.table || {};
    const center = table.center && typeof table.center.x === "number" ? table.center : null;
    const length = numOr(table.length, TABLE_DEFAULTS.length);
    const width = numOr(table.width, TABLE_DEFAULTS.width);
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

  // East iron-window opening (docs/17 §3): the frozen hatch metadata stays; the
  // pick target is the window itself (type "conveyor", kind "window").
  function hatchInfo() {
    const world = GW.world || {};
    const hatch = world.hatch && typeof world.hatch === "object" ? world.hatch : {};
    const opening =
      (world.hatchOpening && typeof world.hatchOpening === "object" ? world.hatchOpening : null) ||
      (hatch.opening && typeof hatch.opening === "object" ? hatch.opening : null);
    const tuningHatch = (L.conveyor && L.conveyor.hatch) || {};
    const centerX = numOr(hatch.x, numOr(tuningHatch.x, HATCH_DEFAULTS.x));
    const centerY = numOr(hatch.y, numOr(tuningHatch.y, HATCH_DEFAULTS.y));
    const centerZ = numOr(hatch.z, numOr(tuningHatch.z, HATCH_DEFAULTS.z));
    const width = numOr(hatch.width, numOr(tuningHatch.width, HATCH_DEFAULTS.width));
    const height = numOr(hatch.height, numOr(tuningHatch.height, HATCH_DEFAULTS.height));
    const planeX = numOr(
      opening && opening.wallX,
      numOr(opening && opening.minX, numOr(opening && opening.maxX, numOr(hatch.wallX, numOr(hatch.x, centerX))))
    );
    const minZ = numOr(opening && opening.minZ, centerZ - width / 2);
    const maxZ = numOr(opening && opening.maxZ, centerZ + width / 2);
    const minY = numOr(opening && opening.minY, centerY - height / 2);
    const maxY = numOr(opening && opening.maxY, centerY + height / 2);
    // docs/17 §3: the pour point is the window mouth, e.g. (hatch.x-0.28,
    // hatch.y-0.10, hatch.z).  The rig owns the real animation; this is the
    // shared QA/aim fact.
    const pour = {
      x: numOr(world.hatchPour && world.hatchPour.x, centerX - 0.28),
      y: numOr(world.hatchPour && world.hatchPour.y, centerY - 0.1),
      z: numOr(world.hatchPour && world.hatchPour.z, centerZ),
    };
    return {
      id: "east-window",
      kind: "window",
      planeX,
      minZ,
      maxZ,
      minY,
      maxY,
      width,
      height,
      center: { x: centerX, y: centerY, z: centerZ },
      pour,
    };
  }

  // Camera yaw/pitch from the live camera.  Real three keeps camera.rotation
  // (YXZ) in sync with the view; the world-direction fallback covers frozen /
  // synthetic cameras used by browser-free probes.
  function cameraPose() {
    const cam = camera();
    if (!cam || !cam.position) return null;
    let yaw = null;
    let pitch = null;
    // Live scene view (GW.world.setView/getView) is the canonical first source:
    // interaction.applyView writes it every frame and it mirrors camera.rotation.
    const world = GW.world || {};
    if (typeof world.getView === "function") {
      try {
        const view = world.getView();
        if (view && isFinite(view.yaw) && isFinite(view.pitch)) {
          yaw = view.yaw;
          pitch = view.pitch;
        }
      } catch (error) {
        // fall through to the camera rotation below
      }
    }
    if (yaw === null && cam.rotation && typeof cam.rotation.x === "number" && typeof cam.rotation.y === "number") {
      yaw = cam.rotation.y;
      pitch = cam.rotation.x;
    }
    if ((yaw === null || pitch === null) && typeof cam.getWorldDirection === "function") {
      const direction = new THREE.Vector3();
      try {
        cam.getWorldDirection(direction);
        if (isFinite(direction.x) && isFinite(direction.z) && (direction.x || direction.y || direction.z)) {
          const flat = Math.hypot(direction.x, direction.z);
          if (flat > 1e-6) {
            yaw = Math.atan2(-direction.x, -direction.z);
            pitch = Math.atan2(direction.y, flat);
          }
        }
      } catch (error) {
        // keep the defaults below
      }
    }
    return {
      x: numOr(cam.position.x, 0),
      y: numOr(cam.position.y, 1.6),
      z: numOr(cam.position.z, 0),
      yaw: numOr(yaw, Math.PI),
      pitch: numOr(pitch, 0),
    };
  }

  function cameraRay() {
    const view = cameraPose();
    if (!view) return null;
    const cosPitch = Math.cos(view.pitch);
    return {
      origin: { x: view.x, y: view.y, z: view.z },
      direction: {
        x: -Math.sin(view.yaw) * cosPitch,
        y: Math.sin(view.pitch),
        z: -Math.cos(view.yaw) * cosPitch,
      },
    };
  }

  // Camera-space offset -> world (inverse of Ry(yaw)·Rx(pitch) applied to the
  // camera-local point), matching three's YXZ camera rotation.
  function cameraSpaceToWorld(offset, view) {
    const cp = Math.cos(view.pitch);
    const sp = Math.sin(view.pitch);
    const cy = Math.cos(view.yaw);
    const sy = Math.sin(view.yaw);
    const y1 = offset.y * cp - offset.z * sp;
    const z1 = offset.y * sp + offset.z * cp;
    const x1 = offset.x;
    return {
      x: view.x + (x1 * cy + z1 * sy),
      y: view.y + y1,
      z: view.z + (-x1 * sy + z1 * cy),
    };
  }

  function pointOrNull(value) {
    if (!value) return null;
    const x = Number(value.x);
    const y = Number(value.y);
    const z = Number(value.z);
    if (!isFinite(x) || !isFinite(z)) return null;
    return { x, y: isFinite(y) ? y : tableTopY(), z };
  }

  // Aim helper: does the crosshair hit the east window opening plane within the
  // opening + small padding and the interaction reach?  (docs/17 §4)
  function windowAim() {
    const hatch = hatchInfo();
    const ray = cameraRay();
    if (!ray) return { on: false, zone: "window", point: null, distance: -1, opening: hatch };
    const denom = ray.direction.x;
    if (Math.abs(denom) < 1e-6) return { on: false, zone: "window", point: null, distance: -1, opening: hatch };
    const t = (hatch.planeX - ray.origin.x) / denom;
    if (!isFinite(t) || t <= 0 || t > RANGE) return { on: false, zone: "window", point: null, distance: -1, opening: hatch };
    const point = {
      x: ray.origin.x + ray.direction.x * t,
      y: ray.origin.y + ray.direction.y * t,
      z: ray.origin.z + ray.direction.z * t,
    };
    const on =
      point.y >= hatch.minY - WINDOW_PAD &&
      point.y <= hatch.maxY + WINDOW_PAD &&
      point.z >= hatch.minZ - WINDOW_PAD &&
      point.z <= hatch.maxZ + WINDOW_PAD;
    return { on, zone: "window", point: on ? point : null, distance: t, opening: hatch, aimPoint: point };
  }

  // Aim helper: does the crosshair hit the tabletop rect?  (docs/17 §4)
  function tableAim() {
    const ray = cameraRay();
    const topY = tableTopY();
    if (!ray) return { on: false, zone: "table", point: null, distance: -1 };
    const denom = ray.direction.y;
    if (Math.abs(denom) < 1e-6) return { on: false, zone: "table", point: null, distance: -1 };
    const t = (topY - ray.origin.y) / denom;
    if (!isFinite(t) || t <= 0) return { on: false, zone: "table", point: null, distance: -1 };
    const point = {
      x: ray.origin.x + ray.direction.x * t,
      y: topY,
      z: ray.origin.z + ray.direction.z * t,
    };
    const rect = tableRect();
    const on = point.x >= rect.minX && point.x <= rect.maxX && point.z >= rect.minZ && point.z <= rect.maxZ;
    return { on, zone: "table", point: on ? point : null, distance: t };
  }

  function computeZone() {
    const window = windowAim();
    if (window.on) return { zone: "window", point: window.point };
    const table = tableAim();
    if (table.on) return { zone: "table", point: table.point };
    return { zone: "none", point: null };
  }

  function applyPose() {
    if (!target || !target.position) return;
    target.position.x = pose.x;
    target.position.y = pose.y;
    target.position.z = pose.z;
    if (target.rotation && typeof target.rotation.set === "function") {
      target.rotation.set(rot.x, rot.y, rot.z);
    } else if (target.rotation) {
      target.rotation.x = rot.x;
      target.rotation.y = rot.y;
      target.rotation.z = rot.z;
    }
  }

  function setDraggingFlag(value) {
    const rig = GW.world && GW.world.rig;
    if (!rig || typeof rig.setDragState !== "function") return;
    try {
      // rig.setDragState(object, dragging) releases highlight/position sync.
      if (rig.setDragState(target, value) === false) rig.setDragState(value);
    } catch (error) {
      // Highlight is cosmetic; carrying itself must keep working.
    }
  }

  function copyVector(source) {
    return source ? { x: numOr(source.x, 0), y: numOr(source.y, 0), z: numOr(source.z, 0) } : { x: 0, y: 0, z: 0 };
  }

  function clear() {
    const previous = target;
    target = null;
    kind = "";
    mode = "";
    options = null;
    start = null;
    phase = "idle";
    carryAge = 0;
    elapsed = 0;
    returnAge = 0;
    returnFrom = null;
    returnFromRot = null;
    returnDest = null;
    pose = { x: 0, y: 0, z: 0 };
    rot = { x: 0, y: 0, z: 0 };
    zone = "none";
    zonePoint = null;
    tap = true;
    moved = false;
    aimMoved = 0;
    return previous;
  }

  GW.world.drag = {
    /*
     * begin(obj, dragKind, opts)
     *   obj       rig tray object to carry (required)
     *   dragKind  only "tray" is carried
     *   opts      optional; "camera" mode is rejected (removed in v0.7.3).
     */
    begin(obj, dragKind, opts) {
      if (target) return false;
      if (opts && opts.mode === "camera") return false;
      const chosenKind = dragKind || "tray";
      if (chosenKind !== "tray") return false;
      if (!obj || !obj.position) return false;
      target = obj;
      kind = chosenKind;
      mode = "hand";
      options = opts || null;
      start = {
        position: copyVector(obj.position),
        rotation: obj.rotation ? copyVector(obj.rotation) : { x: 0, y: 0, z: 0 },
      };
      pose = copyVector(obj.position);
      rot = obj.rotation ? copyVector(obj.rotation) : { x: 0, y: 0, z: 0 };
      phase = "carry";
      carryAge = 0;
      elapsed = 0;
      tap = true;
      moved = false;
      aimMoved = 0;
      zone = "none";
      zonePoint = null;
      const view = cameraPose();
      lastYaw = view ? view.yaw : 0;
      lastPitch = view ? view.pitch : 0;
      setDraggingFlag(true);
      return true;
    },

    // dt in seconds.  Advances the lift/follow or the return animation.
    update(dt) {
      if (!target) return;
      const step = clamp(numOr(dt, 0), 0, 0.1);
      elapsed += step;
      if (phase === "carry") {
        carryAge += step;
        const view = cameraPose();
        if (!view) return;
        aimMoved += Math.abs(wrapAngle(view.yaw - lastYaw)) + Math.abs(view.pitch - lastPitch);
        lastYaw = view.yaw;
        lastPitch = view.pitch;
        const lift = smoothstep(carryAge / (CARRY_LIFT_MS / 1000));
        const bob = Math.sin(carryAge * 2.6) * CARRY_BOB_Y * lift;
        const sway = Math.sin(carryAge * 1.9) * CARRY_BOB_X * lift;
        const carried = cameraSpaceToWorld({ x: CARRY.x + sway, y: CARRY.y + bob, z: CARRY.z }, view);
        const desired = {
          x: lerp(start.position.x, carried.x, lift),
          y: lerp(start.position.y, carried.y, lift),
          z: lerp(start.position.z, carried.z, lift),
        };
        const k = 1 - Math.exp(-step * CARRY_FOLLOW);
        pose.x = lerp(pose.x, desired.x, k);
        pose.y = lerp(pose.y, desired.y, k);
        pose.z = lerp(pose.z, desired.z, k);
        const desiredRot = {
          x: lerp(start.rotation.x, view.pitch + CARRY_TILT.x, lift),
          y: lerp(start.rotation.y, view.yaw + CARRY_TILT.y, lift),
          z: lerp(start.rotation.z, CARRY_TILT.z, lift),
        };
        rot.x = lerp(rot.x, desiredRot.x, k);
        rot.y = lerp(rot.y, desiredRot.y, k);
        rot.z = lerp(rot.z, desiredRot.z, k);
        applyPose();
        const next = computeZone();
        zone = next.zone;
        zonePoint = next.point;
        moved = carryAge >= CARRY_TAP_MS / 1000;
        tap = !moved;
      } else if (phase === "return") {
        returnAge += step;
        const t = returnTotal > 0 ? clamp(returnAge / returnTotal, 0, 1) : 1;
        const e = easeOutCubic(t);
        const dest = returnDest || start.position;
        pose.x = lerp(returnFrom.x, dest.x, e);
        pose.y = lerp(returnFrom.y, dest.y, e);
        pose.z = lerp(returnFrom.z, dest.z, e);
        rot.x = lerp(returnFromRot.x, start.rotation.x, e);
        rot.y = lerp(returnFromRot.y, start.rotation.y, e);
        rot.z = lerp(returnFromRot.z, start.rotation.z, e);
        applyPose();
        zone = "none";
        zonePoint = null;
        if (t >= 1) phase = "done";
      }
    },

    // Continuous lower animation to a committed table position ({x,y,z}) or,
    // when dest is null, back to the pose captured at begin().
    beginReturnTo(dest) {
      if (!target) return false;
      phase = "return";
      returnAge = 0;
      returnTotal = CARRY_RETURN_MS / 1000;
      returnFrom = copyVector(pose);
      returnFromRot = copyVector(rot);
      const target3 = pointOrNull(dest);
      returnDest = target3 ? { x: target3.x, y: numOr(target3.y, tableTopY()), z: target3.z } : null;
      zone = "none";
      zonePoint = null;
      return true;
    },

    // Releases the object.  Returns the final carry snapshot for interaction.
    end() {
      if (!target) return null;
      const result = {
        kind,
        mode: mode || "hand",
        target,
        x: target.position ? target.position.x : pose.x,
        y: target.position ? target.position.y : pose.y,
        z: target.position ? target.position.z : pose.z,
        zone,
        point: zonePoint ? copyVector(zonePoint) : null,
        moved,
        tap,
        aimMoved: Math.round(aimMoved * 1000) / 1000,
        elapsedMs: Math.round(elapsed * 1000),
        start: start ? copyVector(start.position) : null,
        pose: copyVector(pose),
      };
      setDraggingFlag(false);
      clear();
      return result;
    },

    // Immediate restore (pause / focus loss / end of run): snaps the visual back
    // to the original table pose; data is untouched.
    cancel() {
      if (!target) return null;
      const restored = start;
      const cancelled = {
        kind,
        mode: mode || "hand",
        cancelled: true,
        zone: "none",
        x: restored ? restored.position.x : 0,
        y: restored ? restored.position.y : 0,
        z: restored ? restored.position.z : 0,
        start: restored ? copyVector(restored.position) : null,
      };
      if (restored && target.position) {
        target.position.x = restored.position.x;
        target.position.y = restored.position.y;
        target.position.z = restored.position.z;
        if (target.rotation && typeof target.rotation.set === "function") {
          target.rotation.set(restored.rotation.x, restored.rotation.y, restored.rotation.z);
        }
      }
      setDraggingFlag(false);
      clear();
      return cancelled;
    },

    isDragging() {
      return !!target;
    },

    isCarried() {
      return !!target && phase === "carry";
    },

    isReturning() {
      return !!target && phase === "return";
    },

    isReturnDone() {
      return !!target && phase === "done";
    },

    // Quick tap = released before CARRY_TAP_MS, i.e. no meaningful carry.
    isTap() {
      return !!tap;
    },

    getTarget() {
      return target;
    },

    getKind() {
      return kind;
    },

    getMode() {
      return mode; // "hand"
    },

    getStart() {
      return start ? copyVector(start.position) : null;
    },

    getReach() {
      return RANGE;
    },

    getTableRect() {
      return tableRect();
    },

    getWindowOpening() {
      return hatchInfo();
    },

    // {zone:"window"|"table"|"none", x,y,z} for interaction release handling.
    getDropZone() {
      const point =
        zonePoint || (zone === "window" ? windowAim().point : zone === "table" ? tableAim().point : null);
      return {
        zone: target ? zone : "none",
        x: point ? point.x : 0,
        y: point ? point.y : 0,
        z: point ? point.z : 0,
        point: point ? copyVector(point) : null,
      };
    },

    getZone() {
      return target ? zone : "none";
    },

    // Crosshair window-aim fact (works while carrying or not).
    getWindowAim() {
      const aim = windowAim();
      return {
        on: !!aim.on,
        zone: "window",
        point: aim.point ? copyVector(aim.point) : null,
        aimPoint: aim.aimPoint ? copyVector(aim.aimPoint) : null,
        distance: Math.round(numOr(aim.distance, -1) * 1000) / 1000,
        opening: aim.opening,
      };
    },

    getTableAim() {
      const aim = tableAim();
      return {
        on: !!aim.on,
        zone: "table",
        point: aim.point ? copyVector(aim.point) : null,
        distance: Math.round(numOr(aim.distance, -1) * 1000) / 1000,
      };
    },

    // Current carried tray world position (used as pourTrayToWindow `from`).
    getCarriedPosition() {
      if (!target || !target.position) return null;
      return { x: target.position.x, y: target.position.y, z: target.position.z };
    },

    getPose() {
      return { x: pose.x, y: pose.y, z: pose.z, rotation: copyVector(rot) };
    },

    // Compat shims for older QA helpers.
    getPlanePoint() {
      const point = zonePoint || (target ? pose : null) || { x: 0, z: 0 };
      return { x: point.x, z: point.z };
    },

    getAim() {
      const view = cameraPose();
      const point = zonePoint || (view ? { x: view.x, y: view.y, z: view.z } : { x: 0, y: 0, z: 0 });
      return { x: point.x, y: point.y, z: point.z };
    },

    isMoved() {
      return !!moved;
    },

    // Compact QA snapshot (interaction.getDebug/drag facts).
    getState() {
      const view = cameraPose();
      const dragApi = GW.world.drag;
      return {
        mode: target ? (phase === "return" ? "return" : "hand") : "",
        phase,
        carried: !!target && phase === "carry",
        returning: !!target && phase === "return",
        dragging: !!target,
        tap: !!tap,
        moved: !!moved,
        zone: target ? zone : "none",
        point: zonePoint ? copyVector(zonePoint) : null,
        pose: copyVector(pose),
        rotation: copyVector(rot),
        start: start ? copyVector(start.position) : null,
        carriedPosition: target && target.position ? copyVector(target.position) : null,
        elapsedMs: Math.round(elapsed * 1000),
        carryMs: Math.round(carryAge * 1000),
        aimMoved: Math.round(aimMoved * 1000) / 1000,
        view: view ? { x: view.x, y: view.y, z: view.z, yaw: view.yaw, pitch: view.pitch } : null,
        windowAim: dragApi.getWindowAim(),
        tableAim: dragApi.getTableAim(),
        windowOpening: hatchInfo(),
        tapMs: CARRY_TAP_MS,
        liftMs: CARRY_LIFT_MS,
        returnMs: CARRY_RETURN_MS,
        carryPose: { x: CARRY.x, y: CARRY.y, z: CARRY.z },
      };
    },
  };
})();
