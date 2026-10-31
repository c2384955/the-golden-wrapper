/* OWNER: world-dev — room, table, lights, machines, layout, camera, colliders. */
(() => {
  const GW = window.GW;
  GW.world = GW.world || {};

  const L = GW.TUNING.layout;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x090c12);
  scene.fog = new THREE.FogExp2(0x090c12, 0.034);

  const camera = new THREE.PerspectiveCamera(L.look.fov, 1, 0.05, 60);
  camera.rotation.order = "YXZ";

  const ambient = new THREE.AmbientLight(0xffe2bd, 0.62);
  scene.add(ambient);
  const key = new THREE.DirectionalLight(0xffc47a, 1.05);
  key.position.set(-2.5, 5, 2.2);
  scene.add(key);

  const colliders = [];
  let rendererRef = null;

  function addBox(width, height, depth, material, x, y, z) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material);
    mesh.position.set(x, y, z);
    scene.add(mesh);
    return mesh;
  }

  function buildRoom() {
    const room = L.room;
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(room.width, room.depth),
      new THREE.MeshLambertMaterial({ color: 0x1a1410 })
    );
    floor.rotation.x = -Math.PI / 2;
    scene.add(floor);

    const back = new THREE.Mesh(
      new THREE.PlaneGeometry(room.width, room.height),
      new THREE.MeshLambertMaterial({ color: 0x241a14 })
    );
    back.position.set(0, room.height / 2, -room.depth / 2);
    scene.add(back);

    const front = back.clone();
    front.position.z = room.depth / 2;
    scene.add(front);

    const left = new THREE.Mesh(
      new THREE.PlaneGeometry(room.depth, room.height),
      new THREE.MeshLambertMaterial({ color: 0x1e1712 })
    );
    left.rotation.y = Math.PI / 2;
    left.position.set(-room.width / 2, room.height / 2, 0);
    scene.add(left);

    const right = left.clone();
    right.rotation.y = -Math.PI / 2;
    right.position.x = room.width / 2;
    scene.add(right);

    const table = addBox(
      L.table.length, 0.12, L.table.width,
      GW.world.materials.get("wood"), 0, L.table.topY - 0.06, 0
    );
    table.userData.kind = "table";
    colliders.push({ minX: -L.table.length / 2, maxX: L.table.length / 2, minZ: -L.table.width / 2, maxZ: L.table.width / 2 });

    const legGeometry = new THREE.BoxGeometry(0.09, L.table.legHeight, 0.09);
    const legMaterial = GW.world.materials.get("woodDark");
    for (const x of [-2.55, 2.55]) {
      for (const z of [-0.42, 0.42]) {
        const leg = new THREE.Mesh(legGeometry, legMaterial);
        leg.position.set(x, L.table.legHeight / 2, z);
        scene.add(leg);
      }
    }

    const backBoard = addBox(2.4, 1.6, 0.06, GW.world.materials.get("metal"), 0, 2.15, 2.96);
    backBoard.userData.kind = "board";
  }

  buildRoom();

  let yaw = 0;
  let pitch = 0;

  GW.world.scene = scene;
  GW.world.camera = camera;
  GW.world.renderer = null;
  GW.world.colliders = colliders;
  GW.world.bounds = {
    minX: -L.room.width / 2 + L.player.boundsInset,
    maxX: L.room.width / 2 - L.player.boundsInset,
    minZ: -L.room.depth / 2 + L.player.boundsInset,
    maxZ: L.room.depth / 2 - L.player.boundsInset,
  };

  GW.world.init = function init(renderer, state) {
    rendererRef = renderer;
    GW.world.renderer = renderer;
    camera.position.set(0, L.player.eyeY, -1.75);
    setView(0, -0.08);
  };

  GW.world.setView = setView;
  function setView(nextYaw, nextPitch) {
    yaw = nextYaw;
    pitch = Math.max(-1.396, Math.min(1.396, nextPitch));
    camera.rotation.set(pitch, yaw, 0, "YXZ");
  }

  GW.world.getView = function getView() {
    return { yaw, pitch };
  };

  GW.world.getColliders = function getColliders() {
    return colliders;
  };

  GW.world.resize = function resize(width, height) {
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  };

  GW.world.update = function update(dt, state, events) {
    if (rendererRef) rendererRef.render(scene, camera);
  };

  GW.world.reset = function reset(state) {
    camera.position.set(0, L.player.eyeY, -1.75);
    setView(0, -0.08);
  };
})();
