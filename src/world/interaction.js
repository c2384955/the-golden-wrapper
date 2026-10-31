/* OWNER: interaction-dev — player controller, crosshair raycast, action dispatch. */
(() => {
  const GW = window.GW;
  GW.world = GW.world || {};
  GW.interaction = {};

  const L = GW.TUNING.layout;
  let camera = null;
  let yaw = 0;
  let pitch = -0.08;
  let prompt = "";
  let ready = false;

  function resetView() {
    const spawnZ = -1.75;
    camera.position.set(0, L.player.eyeY, spawnZ);
    yaw = 0;
    pitch = -0.08;
    GW.world.setView(yaw, pitch);
  }

  function blocked(x, z) {
    const radius = L.player.radius;
    for (const collider of GW.world.colliders) {
      if (
        x > collider.minX - radius &&
        x < collider.maxX + radius &&
        z > collider.minZ - radius &&
        z < collider.maxZ + radius
      ) {
        return true;
      }
    }
    return false;
  }

  function movePlayer(dx, dz) {
    const bounds = GW.world.bounds;
    let x = camera.position.x;
    let z = camera.position.z;
    if (!blocked(x + dx, z)) x += dx;
    if (!blocked(x, z + dz)) z += dz;
    x = Math.max(bounds.minX, Math.min(bounds.maxX, x));
    z = Math.max(bounds.minZ, Math.min(bounds.maxZ, z));
    camera.position.x = x;
    camera.position.z = z;
  }

  GW.interaction.init = function init(opts) {
    camera = opts.camera || GW.world.camera;
    resetView();
    ready = true;
  };

  GW.interaction.reset = function reset(state) {
    resetView();
    prompt = "";
  };

  GW.interaction.update = function update(dt) {
    if (!ready || !camera) return;
    if (!GW.input.canControl()) return;
    const look = GW.input.consumeLook();
    const limit = (L.look.pitchLimitDeg * Math.PI) / 180;
    yaw += look.yaw;
    pitch = Math.max(-limit, Math.min(limit, pitch + look.pitch));
    const move = GW.input.consumeMove();
    if (move.x || move.z) {
      const length = Math.hypot(move.x, move.z) || 1;
      const distance = L.player.speed * dt;
      const forwardX = -Math.sin(yaw);
      const forwardZ = -Math.cos(yaw);
      const rightX = Math.cos(yaw);
      const rightZ = -Math.sin(yaw);
      const dx = ((forwardX * move.z) + (rightX * move.x)) / length * distance;
      const dz = ((forwardZ * move.z) + (rightZ * move.x)) / length * distance;
      movePlayer(dx, dz);
    }
    GW.world.setView(yaw, pitch);
    prompt = "";
  };

  GW.interaction.onPrimary = function onPrimary() {
    // M1 fills this with crosshair raycast + the six actions.
  };

  GW.interaction.onSecondaryDown = function onSecondaryDown() {
    // M1 fills this with tabletop drag.
  };

  GW.interaction.onSecondaryUp = function onSecondaryUp() {
    // M1 fills this with drop/snap/recycle.
  };

  GW.interaction.getPrompt = function getPrompt() {
    return prompt;
  };

  GW.interaction.getPlayer = function getPlayer() {
    return { x: camera.position.x, z: camera.position.z, yaw, pitch };
  };
})();
