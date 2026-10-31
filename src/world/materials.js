/* OWNER: world-dev — shared geometry/materials and procedural Canvas textures. */
(() => {
  const GW = window.GW;
  GW.world = GW.world || {};

  function makeCanvasTexture(width, height, draw) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    draw(ctx, width, height);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    return texture;
  }

  function woodTexture() {
    return makeCanvasTexture(256, 256, (ctx, w, h) => {
      ctx.fillStyle = "#6b3f24";
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 42; i += 1) {
        const y = (i * 37) % h;
        ctx.strokeStyle = i % 3 === 0 ? "rgba(34,20,12,0.34)" : "rgba(138,87,48,0.24)";
        ctx.lineWidth = 1 + (i % 3);
        ctx.beginPath();
        ctx.moveTo(0, y);
        for (let x = 0; x <= w; x += 24) {
          ctx.lineTo(x, y + Math.sin((x + i * 19) * 0.05) * 3);
        }
        ctx.stroke();
      }
      ctx.fillStyle = "rgba(20,16,12,0.32)";
      for (let i = 0; i < 7; i += 1) {
        ctx.fillRect(0, i * 38 + 10, w, 2);
      }
    });
  }

  function metalTexture() {
    return makeCanvasTexture(256, 256, (ctx, w, h) => {
      ctx.fillStyle = "#3a3631";
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 80; i += 1) {
        const x = (i * 53) % w;
        const y = (i * 97) % h;
        ctx.fillStyle = i % 2 ? "rgba(255,255,255,0.035)" : "rgba(0,0,0,0.06)";
        ctx.fillRect(x, y, 24 + (i % 6) * 8, 2);
      }
    });
  }

  const materials = {};

  GW.world.materials = {
    makeCanvasTexture,
    get(name) {
      if (materials[name]) return materials[name];
      if (!document.body) return new THREE.MeshLambertMaterial({ color: 0x6b3f24 });
      if (name === "wood") {
        materials.wood = new THREE.MeshLambertMaterial({ map: woodTexture(), color: 0xb07850 });
      } else if (name === "woodDark") {
        materials.woodDark = new THREE.MeshLambertMaterial({ map: woodTexture(), color: 0x7a5034 });
      } else if (name === "metal") {
        materials.metal = new THREE.MeshLambertMaterial({ map: metalTexture(), color: 0x9d9487 });
      } else if (name === "brass") {
        materials.brass = new THREE.MeshLambertMaterial({ color: 0xb9823f, emissive: 0x1c0e04 });
      } else if (name === "paper") {
        materials.paper = new THREE.MeshLambertMaterial({ color: 0xd9c9aa });
      } else if (name === "foil") {
        materials.foil = new THREE.MeshLambertMaterial({ color: 0xcfd6e4, emissive: 0x14171e });
      } else if (name === "gold") {
        materials.gold = new THREE.MeshBasicMaterial({ color: 0xffd76a });
      } else if (name === "dark") {
        materials.dark = new THREE.MeshLambertMaterial({ color: 0x17120e });
      } else if (name === "chocolate") {
        materials.chocolate = new THREE.MeshLambertMaterial({ color: 0x3b1e12 });
      } else if (name === "wrapper") {
        materials.wrapper = new THREE.MeshLambertMaterial({ color: 0xc87b56 });
      } else {
        materials[name] = new THREE.MeshLambertMaterial({ color: 0x6b3f24 });
      }
      return materials[name];
    },
  };
})();
