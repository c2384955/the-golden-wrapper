/* OWNER: world-dev — pooled particles, fake light/shadow helpers, flashes.
 *
 * All effects are pooled and use one draw call per effect type:
 *   - woodchips  : instanced boxes thrown out when a crate is pried open
 *   - foil       : instanced foil scraps when a wrapper is torn
 *   - glint      : instanced gold sparkle quads from the press strike
 *   - sparkle    : warm ambient sparkles on lifts / tears
 *   - dust       : one THREE.Points cloud of slow motes in the lamp light
 *   - sugar flash: camera-facing warm vignette quad (Sugar Rush trigger)
 *   - golden beam: additive gold column for inspection mode (M2/M3)
 *
 * Public API:
 *   fx.init(scene) / fx.isInitialized()
 *   fx.update(dt, state)
 *   fx.burst(kind, position, count)     kind: 'woodchips'|'foil'|'glint'|'sparkle'
 *   fx.sugarFlash()                      warm full-view flash (boot on sugarStart)
 *   fx.goldenBeam(position?) / fx.clearGolden()
 *   fx.setReducedMotion(bool)
 *   fx.makeShadow(width, depth, opacity)  -> flat fake-shadow plane (mesh)
 *   fx.makeLightPool(width, depth, kind)  -> additive warm/cool pool plane (mesh)
 */
(() => {
  const GW = window.GW;
  GW.world = GW.world || {};
  const MAT = GW.world.materials;

  const GROUND_Y = 0.965; // tabletop for particle bounces
  const REDUCED_MOTION =
    typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  let initialized = false;
  let sceneRef = null;
  let reducedMotion = REDUCED_MOTION;
  let elapsed = 0;

  const pools = Object.create(null);
  const activePools = [];

  let dust = null;
  let dustPositions = null;
  let dustBase = null;

  let sugarQuad = null;
  let sugarOpacity = 0;
  let sugarVisible = false;

  let goldenBeamMesh = null;
  let goldenBeamGlow = null;

  const dummy = new THREE.Object3D();

  /* ------------------------------------------------------------------ *
   * pool definitions
   * ------------------------------------------------------------------ */

  const POOL_DEFS = {
    woodchips: {
      count: 22,
      gravity: 6.2,
      drag: 0.6,
      baseScale: 0.03,
      life: [0.7, 1.1],
      geometry: () => MAT.box(1.4, 0.5, 1),
      material: () => MAT.get("wood"),
      spawn: (item, position) => {
        item.position.copy(position);
        item.position.x += (Math.random() - 0.5) * 0.24;
        item.position.z += (Math.random() - 0.5) * 0.2;
        item.velocity.set((Math.random() - 0.5) * 1.8, 1.1 + Math.random() * 1.2, (Math.random() - 0.5) * 1.8);
        item.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
        item.spin.set((Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14);
        item.scale = (0.7 + Math.random() * 0.8) * 0.03;
      },
    },
    foil: {
      count: 26,
      gravity: 3.4,
      drag: 1.1,
      baseScale: 0.04,
      life: [0.9, 1.3],
      geometry: () => MAT.plane(1, 0.55),
      material: () => MAT.clone("foilBright", { side: THREE.DoubleSide }),
      spawn: (item, position) => {
        item.position.copy(position);
        item.position.x += (Math.random() - 0.5) * 0.12;
        item.position.y += (Math.random() - 0.5) * 0.06;
        item.velocity.set((Math.random() - 0.5) * 2.2, 0.7 + Math.random() * 1.3, (Math.random() - 0.5) * 2.2);
        item.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
        item.spin.set((Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12);
        item.scale = (0.6 + Math.random() * 0.9) * 0.04;
      },
    },
    glint: {
      count: 26,
      gravity: -0.4,
      drag: 1.8,
      baseScale: 0.035,
      life: [0.45, 0.9],
      geometry: () => MAT.plane(1, 1),
      material: () =>
        new THREE.MeshBasicMaterial({
          color: 0xffd76a,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          side: THREE.DoubleSide,
          opacity: 0.9,
        }),
      spawn: (item, position) => {
        item.position.copy(position);
        item.position.x += (Math.random() - 0.5) * 0.2;
        item.position.y += (Math.random() - 0.5) * 0.12;
        item.position.z += (Math.random() - 0.5) * 0.2;
        item.velocity.set((Math.random() - 0.5) * 1.4, 0.4 + Math.random() * 1.0, (Math.random() - 0.5) * 1.4);
        item.rotation.set(0, 0, Math.random() * Math.PI);
        item.spin.set(0, 0, (Math.random() - 0.5) * 6);
        item.scale = (0.6 + Math.random() * 1.0) * 0.035;
      },
    },
    sparkle: {
      count: 20,
      gravity: -0.8,
      drag: 1.4,
      baseScale: 0.03,
      life: [0.4, 0.8],
      geometry: () => MAT.plane(1, 1),
      material: () =>
        new THREE.MeshBasicMaterial({
          color: 0xffe4b0,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          side: THREE.DoubleSide,
          opacity: 0.8,
        }),
      spawn: (item, position) => {
        item.position.copy(position);
        item.position.x += (Math.random() - 0.5) * 0.16;
        item.position.y += (Math.random() - 0.5) * 0.1;
        item.position.z += (Math.random() - 0.5) * 0.16;
        item.velocity.set((Math.random() - 0.5) * 0.8, 0.3 + Math.random() * 0.7, (Math.random() - 0.5) * 0.8);
        item.rotation.set(0, 0, Math.random() * Math.PI);
        item.spin.set(0, 0, (Math.random() - 0.5) * 8);
        item.scale = (0.5 + Math.random()) * 0.03;
      },
    },
  };

  function createPool(name) {
    const def = POOL_DEFS[name];
    const count = reducedMotion ? Math.max(6, Math.round(def.count * 0.5)) : def.count;
    const mesh = new THREE.InstancedMesh(def.geometry(), def.material(), count);
    mesh.frustumCulled = false;
    mesh.visible = false;
    mesh.renderOrder = 5;
    mesh.raycast = () => {};
    const items = [];
    for (let i = 0; i < count; i += 1) {
      items.push({
        active: false,
        age: 0,
        life: 1,
        scale: def.baseScale,
        position: new THREE.Vector3(),
        velocity: new THREE.Vector3(),
        rotation: new THREE.Euler(),
        spin: new THREE.Vector3(),
      });
      dummy.position.set(0, -20, 0);
      dummy.scale.set(0.001, 0.001, 0.001);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
    const pool = { name, def, mesh, items, cursor: 0, active: 0 };
    pools[name] = pool;
    activePools.push(pool);
    return pool;
  }

  function hideAllSlots(pool) {
    if (!pool.mesh) return;
    for (let i = 0; i < pool.items.length; i += 1) {
      dummy.position.set(0, -20, 0);
      dummy.scale.set(0.001, 0.001, 0.001);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      pool.mesh.setMatrixAt(i, dummy.matrix);
    }
    pool.mesh.instanceMatrix.needsUpdate = true;
    pool.mesh.visible = false;
  }

  function burst(name, position, count) {
    if (!initialized || !position) return false;
    const pool = pools[name];
    if (!pool) return false;
    const total = reducedMotion ? Math.max(2, Math.round((count || 8) * 0.5)) : count || 8;
    for (let n = 0; n < total; n += 1) {
      const item = pool.items[pool.cursor];
      pool.cursor = (pool.cursor + 1) % pool.items.length;
      item.active = true;
      item.age = 0;
      item.life = pool.def.life[0] + Math.random() * (pool.def.life[1] - pool.def.life[0]);
      pool.def.spawn(item, position);
      pool.active += 1;
    }
    return true;
  }

  function updatePools(dt) {
    for (const pool of activePools) {
      if (!pool || !pool.mesh) continue;
      let any = false;
      const def = pool.def;
      for (let i = 0; i < pool.items.length; i += 1) {
        const item = pool.items[i];
        if (!item.active) {
          continue;
        }
        any = true;
        item.age += dt;
        if (item.age >= item.life) {
          item.active = false;
          dummy.position.set(0, -20, 0);
          dummy.scale.set(0.001, 0.001, 0.001);
          dummy.rotation.set(0, 0, 0);
          dummy.updateMatrix();
          pool.mesh.setMatrixAt(i, dummy.matrix);
          continue;
        }
        item.velocity.y -= def.gravity * dt;
        item.velocity.multiplyScalar(Math.max(0, 1 - def.drag * dt));
        item.position.addScaledVector(item.velocity, dt);
        if (item.position.y < GROUND_Y && item.velocity.y < 0) {
          item.position.y = GROUND_Y;
          item.velocity.y *= -0.28;
          item.velocity.x *= 0.55;
          item.velocity.z *= 0.55;
          item.spin.multiplyScalar(0.5);
        }
        item.rotation.x += item.spin.x * dt;
        item.rotation.y += item.spin.y * dt;
        item.rotation.z += item.spin.z * dt;
        const lifeRatio = item.age / item.life;
        const scale = item.scale * (1 - lifeRatio * lifeRatio * 0.85);
        dummy.position.copy(item.position);
        dummy.rotation.copy(item.rotation);
        dummy.scale.set(scale, scale, scale);
        dummy.updateMatrix();
        pool.mesh.setMatrixAt(i, dummy.matrix);
      }
      if (any) {
        pool.mesh.instanceMatrix.needsUpdate = true;
        pool.mesh.visible = true;
      } else if (pool.mesh.visible) {
        pool.mesh.visible = false;
      }
    }
  }

  /* ------------------------------------------------------------------ *
   * dust motes
   * ------------------------------------------------------------------ */

  function buildDust() {
    const count = reducedMotion ? 34 : 74;
    const positions = new Float32Array(count * 3);
    dustBase = new Float32Array(count * 3);
    for (let i = 0; i < count; i += 1) {
      const x = -3.2 + Math.random() * 6.4;
      const y = 0.7 + Math.random() * 2.9;
      const z = -1.4 + Math.random() * 3.1;
      positions[i * 3] = x;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = z;
      dustBase[i * 3] = x;
      dustBase[i * 3 + 1] = y;
      dustBase[i * 3 + 2] = z;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    dust = new THREE.Points(geometry, MAT.get("dust"));
    dust.frustumCulled = false;
    dust.renderOrder = 3;
    dust.raycast = () => {};
    dustPositions = positions;
    sceneRef.add(dust);
  }

  function updateDust(dt) {
    if (!dust || !dustPositions) return;
    for (let i = 0; i < dustPositions.length / 3; i += 1) {
      const ix = i * 3;
      dustPositions[ix] = dustBase[ix] + Math.sin(elapsed * 0.22 + i * 1.7) * 0.18;
      dustPositions[ix + 1] = dustBase[ix + 1] + ((elapsed * 0.035 + i * 0.13) % 1) * 0.9 - 0.45;
      dustPositions[ix + 2] = dustBase[ix + 2] + Math.cos(elapsed * 0.18 + i * 2.3) * 0.16;
    }
    dust.geometry.attributes.position.needsUpdate = true;
  }

  /* ------------------------------------------------------------------ *
   * sugar flash + golden beam
   * ------------------------------------------------------------------ */

  function buildSugarQuad() {
    const material = new THREE.MeshBasicMaterial({
      map: MAT.texture("glow"),
      color: 0xffb264,
      transparent: true,
      opacity: 0,
      depthTest: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    sugarQuad = new THREE.Mesh(MAT.plane(1, 1), material);
    sugarQuad.scale.set(2.6, 2.6, 1);
    sugarQuad.visible = false;
    sugarQuad.renderOrder = 999;
    sugarQuad.raycast = () => {};
    sceneRef.add(sugarQuad);
  }

  function updateSugarQuad(dt) {
    if (!sugarQuad) return;
    if (sugarOpacity > 0) {
      sugarOpacity = Math.max(0, sugarOpacity - dt * 1.35);
      sugarVisible = sugarOpacity > 0;
      sugarQuad.material.opacity = sugarOpacity * 0.85;
      sugarQuad.visible = sugarVisible;
    }
    if (sugarQuad.visible && GW.world.camera) {
      const camera = GW.world.camera;
      const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
      sugarQuad.position.copy(camera.position).addScaledVector(forward, 0.55);
      sugarQuad.quaternion.copy(camera.quaternion);
    }
  }

  function buildGoldenBeam() {
    const material = new THREE.MeshBasicMaterial({
      color: 0xffd76a,
      transparent: true,
      opacity: 0.14,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const geometry = new THREE.CylinderGeometry(0.12, 0.42, 2.2, 14, 1, true);
    goldenBeamMesh = new THREE.Mesh(geometry, material);
    goldenBeamMesh.visible = false;
    goldenBeamMesh.raycast = () => {};
    goldenBeamMesh.renderOrder = 4;
    sceneRef.add(goldenBeamMesh);

    goldenBeamGlow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: MAT.texture("glow"),
        color: 0xffd76a,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        opacity: 0.9,
      })
    );
    goldenBeamGlow.scale.set(1.1, 1.1, 1);
    goldenBeamGlow.visible = false;
    goldenBeamGlow.renderOrder = 4;
    sceneRef.add(goldenBeamGlow);
  }

  function updateGoldenBeam(dt) {
    if (!goldenBeamMesh) return;
    if (goldenBeamMesh.visible) {
      goldenBeamMesh.rotation.y += dt * 0.7;
      const pulse = 0.12 + Math.sin(elapsed * 3.4) * 0.05;
      goldenBeamMesh.material.opacity = pulse;
      if (goldenBeamGlow) goldenBeamGlow.material.opacity = 0.7 + Math.sin(elapsed * 4.2) * 0.25;
      const golden = GW.world.objects && GW.world.objects.getGoldenState ? GW.world.objects.getGoldenState() : null;
      if (golden && !golden.visible) clearGolden();
    }
  }

  /* ------------------------------------------------------------------ *
   * fake shadow / light helpers used by scene.js + objects.js
   * ------------------------------------------------------------------ */

  function makeShadow(width, depth, opacity) {
    const mesh = new THREE.Mesh(MAT.plane(1, 1), MAT.clone("shadow", { opacity: opacity || 0.45 }));
    mesh.rotation.x = -Math.PI / 2;
    mesh.scale.set(width, depth, 1);
    mesh.renderOrder = 2;
    mesh.raycast = () => {};
    return mesh;
  }

  function makeLightPool(width, depth, kind) {
    const mesh = new THREE.Mesh(MAT.plane(1, 1), MAT.get(kind === "cool" ? "poolCool" : "poolWarm"));
    mesh.rotation.x = -Math.PI / 2;
    mesh.scale.set(width, depth, 1);
    mesh.renderOrder = 2;
    mesh.raycast = () => {};
    return mesh;
  }

  /* ------------------------------------------------------------------ *
   * public API
   * ------------------------------------------------------------------ */

  function init(scene) {
    if (scene) sceneRef = scene;
    if (!sceneRef) return;
    if (initialized) {
      /* Re-entering the game: clear transient effects, keep the pools. */
      for (const pool of activePools) hideAllSlots(pool);
      if (sugarQuad) {
        sugarOpacity = 0;
        sugarQuad.visible = false;
      }
      clearGolden();
      return;
    }
    initialized = true;
    sceneRef = scene;
    createPool("woodchips");
    createPool("foil");
    createPool("glint");
    createPool("sparkle");
    buildDust();
    buildSugarQuad();
    buildGoldenBeam();
  }

  function update(dt, state) {
    if (!initialized) return;
    elapsed += dt;
    updatePools(dt);
    updateDust(dt);
    updateSugarQuad(dt);
    updateGoldenBeam(dt);
  }

  function sugarFlash() {
    if (!initialized || !sugarQuad) return;
    sugarOpacity = 0.85;
    sugarQuad.visible = true;
    if (GW.world.camera) {
      const camera = GW.world.camera;
      const point = camera.position.clone();
      const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
      point.addScaledVector(forward, 1.4);
      burst("sparkle", point, 8);
    }
  }

  function goldenBeam(position) {
    if (!initialized || !goldenBeamMesh) return;
    let target = position || null;
    if (!target && GW.world.objects && GW.world.objects.getGoldenState) {
      const golden = GW.world.objects.getGolden();
      if (golden && golden.visible) target = golden.position;
    }
    if (!target) target = new THREE.Vector3(0.36, GW.world.tableTopY || 0.95, 0.02);
    goldenBeamMesh.position.set(target.x, target.y + 1.1, target.z);
    goldenBeamMesh.visible = true;
    if (goldenBeamGlow) {
      goldenBeamGlow.position.set(target.x, target.y + 0.1, target.z);
      goldenBeamGlow.visible = true;
    }
  }

  function clearGolden() {
    if (goldenBeamMesh) goldenBeamMesh.visible = false;
    if (goldenBeamGlow) goldenBeamGlow.visible = false;
  }

  function setReducedMotion(value) {
    reducedMotion = !!value;
  }

  GW.world.fx = {
    init,
    isInitialized() {
      return initialized;
    },
    update,
    burst,
    sugarFlash,
    goldenBeam,
    clearGolden,
    setReducedMotion,
    makeShadow,
    makeLightPool,
    isReducedMotion() {
      return reducedMotion;
    },
  };
})();
