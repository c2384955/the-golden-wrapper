/* OWNER: world-dev — pooled particles, fake light/shadow helpers, flashes.
 *
 * All effects are pooled and use one draw call per effect type:
 *   - woodchips  : instanced boxes thrown out when a crate is pried open
 *   - foil       : instanced foil scraps when a wrapper is torn
 *   - glint      : instanced gold sparkle quads from the press strike
 *   - sparkle    : warm ambient sparkles on lifts / tears
 *   - goldRise   : gold motes rising out of the golden wrapper
 *   - dust       : one THREE.Points cloud of slow motes in the lamp light
 *   - sugar flash: camera-facing warm vignette quad (Sugar Rush trigger)
 *   - claim flash: short camera-facing warm-white flash for the golden claim
 *
 * v0.7.4 removes the golden inspection BEAM entirely (docs/16 §9.5) and adds:
 *   - goldenReveal(position?)  warm soft world glow + a few gold motes
 *   - goldenClaim(position?)   warm full-screen flash + radial particles +
 *                              a short warm glow at the wrapper
 *
 * Public API:
 *   fx.init(scene) / fx.isInitialized()
 *   fx.update(dt, state)
 *   fx.burst(kind, position, count)     kind: 'woodchips'|'foil'|'glint'|'sparkle'|'goldRise'|'dustPuff'
 *   fx.sugarFlash()                      brief warm edge vignette (boot on sugarStart)
 *   fx.goldenReveal(position?)           warm soft glow + gold motes (reveal moment)
 *   fx.goldenClaim(position?)            claim flash + radial particles + short glow
 *   fx.goldenBurst(position?)            tolerant alias of goldenClaim (old caller)
 *   fx.clearGolden()                     clear reveal/claim glows
 *   fx.setReducedMotion(bool)
 *   fx.makeShadow(width, depth, opacity)  -> flat fake-shadow plane (mesh)
 *   fx.makeLightPool(width, depth, kind)  -> additive warm/cool pool plane (mesh)
 *   fx.getFlashState()                   -> QA facts (no beam key)
 */
(() => {
  const GW = window.GW;
  GW.world = GW.world || {};
  const MAT = GW.world.materials;

  const DEFAULT_GROUND_Y = 0.965; // fallback tabletop for particle bounces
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

  /* golden reveal/claim glows (no beam any more, docs/16 §9.5) */
  let revealGlow = null;
  let revealTarget = null;
  let revealOpacity = 0;
  let claimGlow = null;
  let claimTarget = null;
  let claimOpacity = 0;
  let claimParticleCount = 0;

  let whiteFlash = null;
  let whiteFlashOpacity = 0;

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
    /* Gold motes drifting up out of the golden wrapper while it waits to be
     * claimed; gravity is negative so they float upward and fade. */
    goldRise: {
      count: 30,
      gravity: -0.55,
      drag: 0.55,
      baseScale: 0.028,
      life: [0.9, 1.7],
      geometry: () => MAT.plane(1, 1),
      material: () =>
        new THREE.MeshBasicMaterial({
          color: 0xffd76a,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          side: THREE.DoubleSide,
          opacity: 0.85,
        }),
      spawn: (item, position) => {
        item.position.copy(position);
        item.position.x += (Math.random() - 0.5) * 0.24;
        item.position.y += (Math.random() - 0.5) * 0.06;
        item.position.z += (Math.random() - 0.5) * 0.24;
        item.velocity.set((Math.random() - 0.5) * 0.32, 0.4 + Math.random() * 0.55, (Math.random() - 0.5) * 0.32);
        item.rotation.set(0, 0, Math.random() * Math.PI);
        item.spin.set(0, 0, (Math.random() - 0.5) * 4);
        item.scale = (0.5 + Math.random() * 0.8) * 0.028;
      },
    },
    /* v0.7.6 (docs/19 §5.1): small warm dust puff for the pried panels/lids
     * landing at the pile foot (replaces the old transparent toss-panel boards). */
    dustPuff: {
      count: 14,
      gravity: 1.4,
      drag: 2.4,
      baseScale: 0.02,
      life: [0.45, 0.85],
      geometry: () => MAT.plane(1, 1),
      material: () =>
        new THREE.MeshBasicMaterial({
          map: MAT.texture("dust"),
          color: 0xd8c4a4,
          transparent: true,
          opacity: 0.42,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          side: THREE.DoubleSide,
        }),
      spawn: (item, position) => {
        item.position.copy(position);
        item.position.x += (Math.random() - 0.5) * 0.38;
        item.position.y += Math.random() * 0.04;
        item.position.z += (Math.random() - 0.5) * 0.5;
        item.velocity.set((Math.random() - 0.5) * 0.5, 0.12 + Math.random() * 0.3, (Math.random() - 0.5) * 0.5);
        item.rotation.set(0, 0, Math.random() * Math.PI);
        item.spin.set(0, 0, (Math.random() - 0.5) * 2);
        item.scale = (0.6 + Math.random() * 0.9) * 0.02;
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
        groundY: DEFAULT_GROUND_Y,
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

  /* burst(name, position, count, groundY?)
   * groundY lets the caller choose the collision plane for the bounced debris:
   * the crate pile sits on the floor (y=0), the manual table work sits at
   * tableTopY. Defaults to the tabletop height. */
  function burst(name, position, count, groundY) {
    if (!initialized || !position) return false;
    const pool = pools[name];
    if (!pool) return false;
    const plane =
      typeof groundY === "number"
        ? groundY
        : typeof GW.world.tableTopY === "number"
          ? GW.world.tableTopY
          : DEFAULT_GROUND_Y;
    const total = reducedMotion ? Math.max(2, Math.round((count || 8) * 0.5)) : count || 8;
    for (let n = 0; n < total; n += 1) {
      const item = pool.items[pool.cursor];
      pool.cursor = (pool.cursor + 1) % pool.items.length;
      item.active = true;
      item.age = 0;
      item.groundY = plane;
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
        if (item.position.y < item.groundY && item.velocity.y < 0) {
          item.position.y = item.groundY;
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
    const count = reducedMotion ? 40 : 86;
    const positions = new Float32Array(count * 3);
    dustBase = new Float32Array(count * 3);
    for (let i = 0; i < count; i += 1) {
      const x = -5.8 + Math.random() * 11.6;
      const y = 0.7 + Math.random() * 3.4;
      const z = -3.9 + Math.random() * 7.8;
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
    const texture = MAT.texture("sugarVignette");
    const material = new THREE.MeshBasicMaterial({
      map: texture,
      color: 0xffc48a,
      transparent: true,
      opacity: 0,
      depthTest: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    sugarQuad = new THREE.Mesh(MAT.plane(1, 1), material);
    sugarQuad.scale.set(3.4, 3.4, 1);
    sugarQuad.visible = false;
    sugarQuad.renderOrder = 999;
    sugarQuad.raycast = () => {};
    sceneRef.add(sugarQuad);
  }

  function updateSugarQuad(dt) {
    if (!sugarQuad) return;
    if (sugarOpacity > 0) {
      /* brief tasteful warm edge flash: ~0.45 peak, gone in ~0.25 s */
      sugarOpacity = Math.max(0, sugarOpacity - dt * 1.8);
      sugarVisible = sugarOpacity > 0;
      sugarQuad.material.opacity = Math.min(0.45, sugarOpacity);
      sugarQuad.visible = sugarVisible;
    }
    if (sugarQuad.visible && GW.world.camera) {
      const camera = GW.world.camera;
      const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
      sugarQuad.position.copy(camera.position).addScaledVector(forward, 0.6);
      sugarQuad.quaternion.copy(camera.quaternion);
    }
  }

  function buildWhiteFlash() {
    const material = new THREE.MeshBasicMaterial({
      map: MAT.texture("glow"),
      color: 0xfff4d8,
      transparent: true,
      opacity: 0,
      depthTest: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    whiteFlash = new THREE.Mesh(MAT.plane(1, 1), material);
    whiteFlash.scale.set(2.0, 2.0, 1);
    whiteFlash.visible = false;
    whiteFlash.renderOrder = 1000;
    whiteFlash.raycast = () => {};
    sceneRef.add(whiteFlash);
  }

  function updateWhiteFlash(dt) {
    if (!whiteFlash) return;
    if (whiteFlashOpacity > 0) {
      whiteFlashOpacity = Math.max(0, whiteFlashOpacity - dt * 3.0);
      whiteFlash.material.opacity = Math.min(0.62, whiteFlashOpacity);
      whiteFlash.visible = whiteFlashOpacity > 0;
    }
  }

  function buildGoldenGlows() {
    /* warm soft glow at the revealed wrapper (world-space sprite; fades fast) */
    const glowTexture = MAT.texture("glow");
    revealGlow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTexture,
        color: 0xffd76a,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        opacity: 0,
      })
    );
    revealGlow.scale.set(0.9, 0.9, 1);
    revealGlow.visible = false;
    revealGlow.renderOrder = 4;
    revealGlow.raycast = () => {};
    sceneRef.add(revealGlow);

    claimGlow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTexture,
        color: 0xffe1a0,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        opacity: 0,
      })
    );
    claimGlow.scale.set(1.8, 1.8, 1);
    claimGlow.visible = false;
    claimGlow.renderOrder = 5;
    claimGlow.raycast = () => {};
    sceneRef.add(claimGlow);
  }

  function updateGoldenGlows(dt) {
    if (revealGlow) {
      if (revealOpacity > 0) {
        revealOpacity = Math.max(0, revealOpacity - dt * 0.9);
        revealGlow.material.opacity = revealOpacity * 0.55;
        revealGlow.visible = revealOpacity > 0;
        const pulse = 0.85 + Math.sin(elapsed * 3.1) * 0.08;
        revealGlow.scale.set(pulse, pulse, 1);
      } else if (revealGlow.visible) {
        revealGlow.visible = false;
      }
    }
    if (claimGlow) {
      if (claimOpacity > 0) {
        claimOpacity = Math.max(0, claimOpacity - dt * 1.6);
        claimGlow.material.opacity = claimOpacity * 0.8;
        claimGlow.visible = claimOpacity > 0;
        const grow = 0.9 + (1 - claimOpacity) * 1.6;
        claimGlow.scale.set(grow * 1.4, grow * 1.4, 1);
      } else if (claimGlow.visible) {
        claimGlow.visible = false;
      }
    }
  }

  /* The golden wrapper manual visual is owned by GW.world.rig in v0.7; keep the
   * beam/burst helpers defensive when the rig is missing (e.g. partial builds).
   * docs/20 §3: the revealed wrapper is viewed in FRONT OF THE CAMERA, so the
   * fallback point follows the camera instead of the old table tray spot. */
  function goldenFallbackPoint() {
    const camera = GW.world.camera;
    if (camera && camera.position && camera.quaternion) {
      const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
      const down = new THREE.Vector3(0, -0.02, 0).applyQuaternion(camera.quaternion);
      return camera.position.clone().addScaledVector(forward, 0.55).add(down);
    }
    const tableTop = typeof GW.world.tableTopY === "number" ? GW.world.tableTopY : 0.95;
    const tray = GW.world.stations && GW.world.stations.tray ? GW.world.stations.tray : { x: 2.8, z: 0.45 };
    return new THREE.Vector3(tray.x, tableTop + 0.12, tray.z);
  }

  function goldenTargetPoint(position) {
    /* boot passes a plain {x,y,z} event payload, interaction/rig pass Vector3 */
    if (position && typeof position.x === "number" && typeof position.y === "number" && typeof position.z === "number") {
      return typeof position.clone === "function" ? position : new THREE.Vector3(position.x, position.y, position.z);
    }
    const rig = GW.world && GW.world.rig;
    if (rig && typeof rig.getGoldenPosition === "function") {
      try {
        const pos = rig.getGoldenPosition();
        if (pos) return new THREE.Vector3(pos.x, pos.y, pos.z);
      } catch (error) {
        /* fall through to the walkable fallback */
      }
    }
    if (rig && typeof rig.getGolden === "function") {
      try {
        const golden = rig.getGolden();
        if (golden && golden.visible && golden.position) return golden.position;
      } catch (error) {
        /* fall through */
      }
    }
    return goldenFallbackPoint();
  }

  function goldenVisibleFromWorld() {
    const rig = GW.world && GW.world.rig;
    if (rig && typeof rig.getGoldenState === "function") {
      try {
        const state = rig.getGoldenState();
        if (state && typeof state.visible === "boolean") return state.visible;
      } catch (error) {
        /* fall through */
      }
    }
    if (rig && typeof rig.getGolden === "function") {
      try {
        const golden = rig.getGolden();
        return !!(golden && golden.visible);
      } catch (error) {
        return false;
      }
    }
    return false;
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
      if (whiteFlash) {
        whiteFlashOpacity = 0;
        whiteFlash.visible = false;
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
    createPool("goldRise");
    createPool("dustPuff");
    buildDust();
    buildSugarQuad();
    buildWhiteFlash();
    buildGoldenGlows();
  }

  function update(dt, state) {
    if (!initialized) return;
    elapsed += dt;
    updatePools(dt);
    updateDust(dt);
    updateSugarQuad(dt);
    updateWhiteFlash(dt);
    updateGoldenGlows(dt);
    if (whiteFlash && whiteFlash.visible && GW.world.camera) {
      const camera = GW.world.camera;
      const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
      whiteFlash.position.copy(camera.position).addScaledVector(forward, 0.5);
      whiteFlash.quaternion.copy(camera.quaternion);
    }
  }

  function sugarFlash() {
    if (!initialized || !sugarQuad) return;
    sugarOpacity = 0.45;
    sugarQuad.material.opacity = 0;
    sugarQuad.visible = true;
    if (GW.world.camera) {
      const camera = GW.world.camera;
      const point = camera.position.clone();
      const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
      point.addScaledVector(forward, 1.4);
      burst("sparkle", point, 6);
    }
  }

  /* docs/16 §7/§9.5: reveal = warm soft glow + a few gold motes, no beam. */
  function goldenReveal(position) {
    if (!initialized) return false;
    const target = goldenTargetPoint(position);
    revealTarget = target.clone();
    revealOpacity = reducedMotion ? 0.6 : 1;
    if (revealGlow) {
      revealGlow.position.set(target.x, target.y + 0.04, target.z);
      revealGlow.visible = true;
      revealGlow.material.opacity = revealOpacity * 0.55;
    }
    burst("goldRise", target, reducedMotion ? 4 : 8);
    burst("sparkle", target, reducedMotion ? 3 : 5);
    return true;
  }

  /* docs/16 §7: claim = warm full-screen flash + radial particles + short glow.
   * Replaces the removed golden beam moment. */
  function goldenClaim(position) {
    if (!initialized) return false;
    const target = goldenTargetPoint(position);
    claimTarget = target.clone();
    claimParticleCount = reducedMotion ? 18 : 36;
    burst("glint", target, reducedMotion ? 10 : 22);
    burst("foil", target, reducedMotion ? 6 : 12);
    burst("sparkle", target, reducedMotion ? 6 : 10);
    burst("goldRise", target, reducedMotion ? 8 : 18);
    whiteFlashOpacity = 0.62;
    if (whiteFlash) {
      whiteFlash.visible = true;
      whiteFlash.material.opacity = 0.62;
    }
    claimOpacity = 1;
    if (claimGlow) {
      claimGlow.position.set(target.x, target.y + 0.05, target.z);
      claimGlow.visible = true;
      claimGlow.material.opacity = 0.8;
    }
    /* the reveal glow hands over to the claim glow */
    revealOpacity = 0;
    if (revealGlow) revealGlow.visible = false;
    return true;
  }

  /* tolerant alias: older callers use goldenBurst for the claim moment */
  function goldenBurst(position) {
    return goldenClaim(position);
  }

  function clearGolden() {
    revealTarget = null;
    revealOpacity = 0;
    claimTarget = null;
    claimOpacity = 0;
    claimParticleCount = 0;
    if (revealGlow) revealGlow.visible = false;
    if (claimGlow) claimGlow.visible = false;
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
    goldenReveal,
    goldenClaim,
    goldenBurst,
    clearGolden,
    getFlashState() {
      return {
        sugarOpacity: +sugarOpacity.toFixed(3),
        sugarVisible,
        whiteFlashOpacity: +whiteFlashOpacity.toFixed(3),
        whiteVisible: !!(whiteFlash && whiteFlash.visible),
        goldenReveal: {
          active: !!(revealGlow && revealGlow.visible),
          opacity: +revealOpacity.toFixed(3),
          position: revealTarget ? { x: revealTarget.x, y: revealTarget.y, z: revealTarget.z } : null,
        },
        goldenClaim: {
          active: !!(claimGlow && claimGlow.visible),
          opacity: +claimOpacity.toFixed(3),
          flash: whiteFlashOpacity > 0,
          particles: claimParticleCount,
          position: claimTarget ? { x: claimTarget.x, y: claimTarget.y, z: claimTarget.z } : null,
        },
        claimGlow: claimOpacity > 0,
      };
    },
    setReducedMotion,
    makeShadow,
    makeLightPool,
    isReducedMotion() {
      return reducedMotion;
    },
  };
})();
