/* OWNER: world-dev — shared geometry/materials and procedural Canvas textures.
 *
 * Everything the 3D world draws is built from three.js primitives (box, plane,
 * cylinder, cone, torus, sphere) plus textures painted at runtime with Canvas
 * 2D. There are no image files, fonts, or network requests in this layer.
 *
 * Public API (used by scene.js / objects.js / fx.js):
 *   materials.get(name)                 -> cached THREE material (Lambert/Basic)
 *   materials.clone(name, overrides)    -> material clone (shares the texture)
 *   materials.texture(name)             -> cached THREE.CanvasTexture
 *   materials.repeated(name, u, v)      -> cached texture clone with repeat
 *   materials.canvasTexture(w, h, draw) -> one-off CanvasTexture
 *   materials.box(w, h, d)              -> cached BoxGeometry (shared by type)
 *   materials.plane(w, h)               -> cached PlaneGeometry
 *   materials.cylinder(rTop, rBottom, h, seg) -> cached CylinderGeometry
 *   materials.cone(r, h, seg) / materials.sphere(r, seg) / materials.torus(r, tube)
 *   materials.edgesOf(geometry)         -> cached EdgesGeometry
 *   materials.outlineMaterial()         -> shared gold outline material
 *   materials.unitBoxEdges()            -> shared unit-box EdgesGeometry
 *   materials.disposeAll()              -> QA/teardown helper (unused in game)
 */
(() => {
  const GW = window.GW;
  GW.world = GW.world || {};

  /* ------------------------------------------------------------------ *
   * random + canvas helpers
   * ------------------------------------------------------------------ */

  function rngFor(seed) {
    let s = seed >>> 0 || 1;
    return function rng() {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }

  function rgba(r, g, b, a) {
    return "rgba(" + r + "," + g + "," + b + "," + a + ")";
  }

  function makeCanvasTexture(width, height, draw, options) {
    const opts = options || {};
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    const rng = rngFor(opts.seed || 1);
    draw(ctx, width, height, rng);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    if (opts.repeat) {
      texture.wrapS = THREE.RepeatWrapping;
      texture.wrapT = THREE.RepeatWrapping;
      texture.repeat.set(opts.repeat[0], opts.repeat[1]);
    }
    if (opts.offset) texture.offset.set(opts.offset[0], opts.offset[1]);
    texture.needsUpdate = true;
    return texture;
  }

  /* Rounded-ish rectangle helper for labels and plates. */
  function roundRect(ctx, x, y, w, h, r) {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + w - radius, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
    ctx.lineTo(x + w, y + h - radius);
    ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
    ctx.lineTo(x + radius, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
    ctx.closePath();
  }

  /* Mottled surface: soft blobs of colour, used for concrete and paint wear. */
  function splotches(ctx, w, h, rng, count, color, minR, maxR, alpha) {
    for (let i = 0; i < count; i += 1) {
      const x = rng() * w;
      const y = rng() * h;
      const r = minR + rng() * (maxR - minR);
      const grad = ctx.createRadialGradient(x, y, 0, x, y, r);
      grad.addColorStop(0, rgba(color[0], color[1], color[2], alpha));
      grad.addColorStop(1, rgba(color[0], color[1], color[2], 0));
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  /* Fine grain overlay so flat textures do not look like plastic. */
  function grain(ctx, w, h, rng, count, alpha) {
    for (let i = 0; i < count; i += 1) {
      const x = rng() * w;
      const y = rng() * h;
      const shade = rng() > 0.5 ? 255 : 0;
      ctx.fillStyle = rgba(shade, shade, shade, alpha * (0.3 + rng() * 0.7));
      ctx.fillRect(x, y, 1 + (rng() > 0.8 ? 1 : 0), 1);
    }
  }

  /* Wavy wood grain lines: helper shared by the wood textures. */
  function woodGrain(ctx, w, h, rng, from, to, color, lineCount, amplitude) {
    for (let i = 0; i < lineCount; i += 1) {
      const base = from + ((to - from) * i) / lineCount + rng() * 3;
      ctx.strokeStyle = color;
      ctx.lineWidth = 0.6 + rng() * 1.6;
      ctx.beginPath();
      ctx.moveTo(0, base);
      for (let x = 0; x <= w; x += 16) {
        const wobble = Math.sin((x + i * 31) * 0.02) * amplitude * (0.4 + rng() * 0.6);
        ctx.lineTo(x, base + wobble + (rng() - 0.5) * 1.6);
      }
      ctx.stroke();
    }
  }

  function drawKnot(ctx, x, y, r, color) {
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.4;
    for (let ring = 1; ring <= 3; ring += 1) {
      ctx.beginPath();
      ctx.ellipse(x, y, r * ring * 0.55, r * ring * 0.34, 0.2, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.ellipse(x, y, r * 0.22, r * 0.14, 0.2, 0, Math.PI * 2);
    ctx.fill();
  }

  /* ------------------------------------------------------------------ *
   * texture painters
   * ------------------------------------------------------------------ */

  const painters = {
    /* Long warm planks for the work table. u runs along the 5.6 m length. */
    woodTable(ctx, w, h, rng) {
      ctx.fillStyle = "#7b4a2a";
      ctx.fillRect(0, 0, w, h);
      const planks = 4;
      const plankH = h / planks;
      const tints = ["#8a5730", "#7a4726", "#8f5c33", "#70401f"];
      for (let p = 0; p < planks; p += 1) {
        const y = p * plankH;
        ctx.fillStyle = tints[p % tints.length];
        ctx.fillRect(0, y, w, plankH);
        woodGrain(ctx, w, h, rng, y + 4, y + plankH - 4, "rgba(48,26,13,0.34)", 14, 5);
        woodGrain(ctx, w, h, rng, y + 4, y + plankH - 4, "rgba(196,140,88,0.16)", 6, 4);
        drawKnot(ctx, 60 + rng() * 380, y + plankH * (0.3 + rng() * 0.4), 9 + rng() * 6, "rgba(52,28,14,0.5)");
        ctx.fillStyle = "rgba(24,12,6,0.5)";
        ctx.fillRect(0, y + plankH - 2, w, 2);
        ctx.fillStyle = "rgba(196,140,88,0.1)";
        ctx.fillRect(0, y, w, 1);
        /* bolts along the long metal edge */
        for (let x = 22; x < w; x += 48) {
          ctx.fillStyle = "rgba(20,14,10,0.55)";
          ctx.beginPath();
          ctx.arc(x, y + 3, 1.6, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      splotches(ctx, w, h, rng, 12, [30, 16, 8], 18, 70, 0.14);
      splotches(ctx, w, h, rng, 7, [214, 160, 100], 20, 80, 0.05);
      /* knife scratches and cup rings from a long shift */
      ctx.strokeStyle = "rgba(230,200,160,0.09)";
      for (let i = 0; i < 14; i += 1) {
        const y = rng() * h;
        ctx.lineWidth = 0.6;
        ctx.beginPath();
        ctx.moveTo(rng() * w, y);
        ctx.lineTo(rng() * w, y + (rng() - 0.5) * 6);
        ctx.stroke();
      }
      ctx.strokeStyle = "rgba(40,22,10,0.22)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(w * 0.32, h * 0.42, 26, 0, Math.PI * 2);
      ctx.stroke();
      grain(ctx, w, h, rng, 2600, 0.05);
    },

    /* Boarded crate faces: vertical planks with nails and grime. */
    woodCrate(ctx, w, h, rng) {
      ctx.fillStyle = "#6b3f24";
      ctx.fillRect(0, 0, w, h);
      const planks = 4;
      const plankW = w / planks;
      const tints = ["#74452a", "#6b3f24", "#7c4a2b", "#623922"];
      for (let p = 0; p < planks; p += 1) {
        const x = p * plankW;
        ctx.fillStyle = tints[p % tints.length];
        ctx.fillRect(x, 0, plankW, h);
        woodGrain(ctx, w, h, rng, x + 4, x + plankW - 4, "rgba(40,22,11,0.4)", 22, 4);
        ctx.fillStyle = "rgba(30,16,8,0.55)";
        ctx.fillRect(x + plankW - 2, 0, 2, h);
        ctx.fillStyle = "rgba(178,120,72,0.12)";
        ctx.fillRect(x, 0, 1, h);
        for (let y = 26; y < h; y += 56) {
          ctx.fillStyle = "rgba(24,16,10,0.7)";
          ctx.beginPath();
          ctx.arc(x + 8, y, 2.1, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = "rgba(220,210,190,0.18)";
          ctx.beginPath();
          ctx.arc(x + 7.4, y - 0.8, 1.1, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      splotches(ctx, w, h, rng, 10, [34, 18, 8], 16, 52, 0.16);
      splotches(ctx, w, h, rng, 6, [200, 150, 96], 14, 40, 0.05);
      grain(ctx, w, h, rng, 1800, 0.06);
    },

    /* Darker planks for pallet / beams / pallet runners. */
    woodDark(ctx, w, h, rng) {
      ctx.fillStyle = "#4a2d1b";
      ctx.fillRect(0, 0, w, h);
      woodGrain(ctx, w, h, rng, 0, h, "rgba(24,13,6,0.4)", 30, 5);
      woodGrain(ctx, w, h, rng, 0, h, "rgba(150,100,62,0.1)", 12, 3);
      for (let i = 0; i < 5; i += 1) {
        ctx.fillStyle = "rgba(20,11,5,0.5)";
        ctx.fillRect(0, (i * h) / 5, w, 2);
      }
      splotches(ctx, w, h, rng, 8, [20, 12, 6], 20, 60, 0.2);
      grain(ctx, w, h, rng, 1400, 0.05);
    },

    /* Painted brick above a dark timber wainscot: one wall texture. */
    brick(ctx, w, h, rng) {
      const brickBottom = Math.floor(h * 0.74);
      const mortar = "#241e18";
      ctx.fillStyle = mortar;
      ctx.fillRect(0, 0, w, brickBottom);
      const rowH = 22;
      const brickW = 46;
      for (let row = 0; row * rowH < brickBottom; row += 1) {
        const offset = row % 2 === 0 ? 0 : brickW / 2;
        for (let col = -1; col * brickW + offset < w; col += 1) {
          const x = col * brickW + offset + 2;
          const y = row * rowH + 2;
          const shade = 0.66 + rng() * 0.52;
          const cool = rng() > 0.82 ? 1.18 : 1;
          const r = Math.floor(72 * shade);
          const g = Math.floor(55 * shade);
          const b = Math.floor(43 * shade * cool);
          ctx.fillStyle = "rgb(" + r + "," + g + "," + b + ")";
          ctx.fillRect(x, y, brickW - 4, rowH - 4);
          ctx.fillStyle = "rgba(255,220,180,0.045)";
          ctx.fillRect(x, y, brickW - 4, 1);
          ctx.fillStyle = "rgba(0,0,0,0.2)";
          ctx.fillRect(x, y + rowH - 5, brickW - 4, 1);
          if (rng() > 0.9) {
            ctx.fillStyle = "rgba(0,0,0,0.14)";
            ctx.fillRect(x, y, brickW - 4, rowH - 4);
          }
        }
      }
      /* soot streaks and damp patches */
      for (let i = 0; i < 22; i += 1) {
        const x = rng() * w;
        const grad = ctx.createLinearGradient(0, 0, 0, brickBottom);
        grad.addColorStop(0, "rgba(0,0,0,0.14)");
        grad.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = grad;
        ctx.fillRect(x, 0, 2 + rng() * 10, brickBottom * (0.4 + rng() * 0.6));
      }
      splotches(ctx, w, brickBottom, rng, 18, [14, 12, 9], 20, 90, 0.16);
      splotches(ctx, w, brickBottom, rng, 8, [120, 96, 68], 24, 90, 0.05);
      /* wainscot */
      ctx.fillStyle = "#2c1d13";
      ctx.fillRect(0, brickBottom, w, h - brickBottom);
      for (let x = 0; x < w; x += 42) {
        ctx.fillStyle = "rgba(0,0,0,0.34)";
        ctx.fillRect(x, brickBottom, 2, h - brickBottom);
        ctx.fillStyle = "rgba(120,84,52,0.1)";
        ctx.fillRect(x + 2, brickBottom, 1, h - brickBottom);
      }
      ctx.fillStyle = "#4a3320";
      ctx.fillRect(0, brickBottom - 6, w, 6);
      ctx.fillStyle = "rgba(196,150,92,0.18)";
      ctx.fillRect(0, brickBottom - 6, w, 1);
      for (let x = 12; x < w; x += 42) {
        ctx.fillStyle = "rgba(16,12,9,0.8)";
        ctx.beginPath();
        ctx.arc(x, brickBottom + 3, 2, 0, Math.PI * 2);
        ctx.fill();
      }
      var bottom = ctx.createLinearGradient(0, h - 70, 0, h);
      bottom.addColorStop(0, "rgba(0,0,0,0)");
      bottom.addColorStop(1, "rgba(0,0,0,0.38)");
      ctx.fillStyle = bottom;
      ctx.fillRect(0, h - 70, w, 70);
      grain(ctx, w, h, rng, 2400, 0.05);
    },

    /* Worn concrete slab floor. */
    concrete(ctx, w, h, rng) {
      ctx.fillStyle = "#3f352b";
      ctx.fillRect(0, 0, w, h);
      splotches(ctx, w, h, rng, 40, [92, 78, 60], 18, 90, 0.2);
      splotches(ctx, w, h, rng, 26, [16, 14, 11], 20, 100, 0.2);
      splotches(ctx, w, h, rng, 14, [112, 86, 54], 20, 60, 0.07);
      /* slab joints */
      ctx.strokeStyle = "rgba(10,8,6,0.55)";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(0, h / 2);
      ctx.lineTo(w, h / 2);
      ctx.moveTo(w / 2, 0);
      ctx.lineTo(w / 2, h);
      ctx.stroke();
      /* cracks */
      for (let i = 0; i < 9; i += 1) {
        let x = rng() * w;
        let y = rng() * h;
        ctx.strokeStyle = "rgba(8,7,6,0.5)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x, y);
        const steps = 4 + Math.floor(rng() * 5);
        for (let s = 0; s < steps; s += 1) {
          x += (rng() - 0.5) * 60;
          y += rng() * 26;
          ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
      /* drag scuffs */
      ctx.strokeStyle = "rgba(150,132,108,0.06)";
      for (let i = 0; i < 18; i += 1) {
        ctx.lineWidth = 1 + rng() * 2;
        ctx.beginPath();
        ctx.arc(rng() * w, rng() * h, 20 + rng() * 70, 0, 0.6 + rng() * 1.4);
        ctx.stroke();
      }
      grain(ctx, w, h, rng, 4200, 0.06);
    },

    /* Brushed steel plates with rivets: table edge, legs, machine frames. */
    steel(ctx, w, h, rng) {
      ctx.fillStyle = "#5a5d60";
      ctx.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 1) {
        const v = 0.86 + rng() * 0.2;
        ctx.fillStyle = rgba(Math.round(90 * v), Math.round(93 * v), Math.round(96 * v), 0.5);
        ctx.fillRect(0, y, w, 1);
      }
      splotches(ctx, w, h, rng, 16, [20, 22, 24], 14, 60, 0.2);
      splotches(ctx, w, h, rng, 10, [150, 150, 148], 10, 40, 0.08);
      /* plate seam + rivet rows */
      ctx.strokeStyle = "rgba(20,22,24,0.65)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, h / 2);
      ctx.lineTo(w, h / 2);
      ctx.stroke();
      for (let x = 16; x < w; x += 34) {
        ctx.fillStyle = "rgba(28,30,32,0.9)";
        ctx.beginPath();
        ctx.arc(x, 10, 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "rgba(180,182,184,0.55)";
        ctx.beginPath();
        ctx.arc(x - 0.8, 9, 1.4, 0, Math.PI * 2);
        ctx.fill();
      }
      /* scratches */
      ctx.strokeStyle = "rgba(210,212,214,0.16)";
      for (let i = 0; i < 30; i += 1) {
        ctx.lineWidth = 0.6;
        ctx.beginPath();
        ctx.moveTo(rng() * w, rng() * h);
        ctx.lineTo(rng() * w, rng() * h);
        ctx.stroke();
      }
      grain(ctx, w, h, rng, 1500, 0.05);
    },

    /* Dark painted machine steel for the press. */
    machine(ctx, w, h, rng) {
      ctx.fillStyle = "#4a534f";
      ctx.fillRect(0, 0, w, h);
      splotches(ctx, w, h, rng, 20, [30, 36, 33], 16, 70, 0.24);
      splotches(ctx, w, h, rng, 14, [118, 128, 120], 14, 50, 0.1);
      splotches(ctx, w, h, rng, 12, [104, 66, 30], 8, 26, 0.12);
      ctx.strokeStyle = "rgba(20,24,22,0.6)";
      ctx.lineWidth = 3;
      ctx.strokeRect(8, 8, w - 16, h - 16);
      ctx.fillStyle = "rgba(170,182,174,0.12)";
      ctx.fillRect(8, 8, w - 16, 3);
      for (let x = 26; x < w - 12; x += 40) {
        ctx.fillStyle = "rgba(18,20,19,0.8)";
        ctx.beginPath();
        ctx.arc(x, 18, 3.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "rgba(190,198,192,0.35)";
        ctx.beginPath();
        ctx.arc(x - 0.8, 16.8, 1.4, 0, Math.PI * 2);
        ctx.fill();
      }
      grain(ctx, w, h, rng, 1800, 0.06);
    },

    /* Yellow/black diagonal hazard plate for the press and chute edges. */
    hazard(ctx, w, h, rng) {
      ctx.fillStyle = "#191713";
      ctx.fillRect(0, 0, w, h);
      ctx.save();
      ctx.strokeStyle = "#d8a13a";
      ctx.lineWidth = 16;
      for (let x = -h; x < w + h; x += 34) {
        ctx.beginPath();
        ctx.moveTo(x, h);
        ctx.lineTo(x + h, 0);
        ctx.stroke();
      }
      ctx.restore();
      splotches(ctx, w, h, rng, 16, [10, 9, 8], 6, 26, 0.35);
      splotches(ctx, w, h, rng, 8, [220, 200, 170], 4, 16, 0.1);
      grain(ctx, w, h, rng, 700, 0.08);
    },

    /* Cream paper for labels and notices. */
    paper(ctx, w, h, rng) {
      ctx.fillStyle = "#d9caab";
      ctx.fillRect(0, 0, w, h);
      splotches(ctx, w, h, rng, 18, [168, 148, 112], 8, 40, 0.16);
      splotches(ctx, w, h, rng, 10, [246, 238, 220], 10, 40, 0.16);
      ctx.strokeStyle = "rgba(120,100,74,0.22)";
      ctx.lineWidth = 1;
      for (let y = 18; y < h; y += 22) {
        ctx.beginPath();
        ctx.moveTo(10, y);
        ctx.lineTo(w - 10, y);
        ctx.stroke();
      }
      grain(ctx, w, h, rng, 1200, 0.05);
    },

    /* Crate stencil label: original artwork, generic factory wording. */
    crateLabel(ctx, w, h, rng) {
      painters.paper(ctx, w, h, rng);
      ctx.fillStyle = "#7c2b26";
      ctx.fillRect(0, 0, w, 12);
      ctx.fillStyle = "#3a2216";
      ctx.font = "700 30px 'Segoe UI', system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("NIGHT SHIFT", w / 2, h * 0.42);
      ctx.font = "600 15px 'Segoe UI', system-ui, sans-serif";
      ctx.fillStyle = "#5a3a26";
      ctx.fillText("HANDLE WITH CARE", w / 2, h * 0.63);
      ctx.strokeStyle = "#7c2b26";
      ctx.lineWidth = 2;
      ctx.strokeRect(10, 20, w - 20, h - 34);
      /* small snowflake stamp, drawn from lines */
      ctx.strokeStyle = "rgba(124,43,38,0.75)";
      ctx.lineWidth = 1.4;
      const cx = w * 0.5;
      const cy = h * 0.83;
      for (let i = 0; i < 6; i += 1) {
        const a = (i * Math.PI) / 3;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + Math.cos(a) * 10, cy + Math.sin(a) * 10);
        ctx.stroke();
      }
      splotches(ctx, w, h, rng, 8, [120, 96, 66], 4, 20, 0.14);
    },

    /* Wrapped chocolate bar: burgundy paper, foil ends, cream label. */
    wrapper(ctx, w, h, rng) {
      const grad = ctx.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, "#8a3a32");
      grad.addColorStop(0.5, "#6e2723");
      grad.addColorStop(1, "#4e1a18");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
      /* foil ends */
      for (const edge of [0, 1]) {
        const x = edge === 0 ? 0 : w - 34;
        const foil = ctx.createLinearGradient(x, 0, x + 34, 0);
        foil.addColorStop(0, "#aab0ba");
        foil.addColorStop(0.35, "#eef1f5");
        foil.addColorStop(0.6, "#c3c9d2");
        foil.addColorStop(1, "#8e959f");
        ctx.fillStyle = foil;
        ctx.fillRect(x, 0, 34, h);
        ctx.strokeStyle = "rgba(70,76,86,0.4)";
        for (let i = 0; i < 12; i += 1) {
          ctx.lineWidth = 0.7;
          ctx.beginPath();
          ctx.moveTo(x + rng() * 34, rng() * h);
          ctx.lineTo(x + rng() * 34, rng() * h);
          ctx.stroke();
        }
      }
      /* cream label band */
      ctx.fillStyle = "#e9dcc0";
      ctx.fillRect(44, 12, w - 88, h - 24);
      ctx.strokeStyle = "#b98f4a";
      ctx.lineWidth = 2;
      ctx.strokeRect(48, 16, w - 96, h - 32);
      ctx.fillStyle = "#5a2418";
      ctx.textAlign = "center";
      ctx.font = "700 22px Georgia, 'Times New Roman', serif";
      ctx.fillText("WINTER", w / 2, h * 0.45);
      ctx.font = "700 17px Georgia, 'Times New Roman', serif";
      ctx.fillText("CHOCOLATE", w / 2, h * 0.68);
      ctx.fillStyle = "#a8792f";
      ctx.fillRect(w / 2 - 26, h * 0.77, 52, 2);
      /* crinkle sheen */
      ctx.strokeStyle = "rgba(255,235,200,0.13)";
      ctx.lineWidth = 1;
      for (let i = 0; i < 22; i += 1) {
        ctx.beginPath();
        ctx.moveTo(rng() * w, 0);
        ctx.lineTo(rng() * w, h);
        ctx.stroke();
      }
      ctx.strokeStyle = "rgba(0,0,0,0.18)";
      ctx.strokeRect(0, 0, w, h);
    },

    /* Crinkled silver foil (wrapper halves and foil leftovers). */
    foil(ctx, w, h, rng) {
      const grad = ctx.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, "#8f98a4");
      grad.addColorStop(0.3, "#d7dde6");
      grad.addColorStop(0.55, "#aab3bf");
      grad.addColorStop(0.8, "#e5eaf1");
      grad.addColorStop(1, "#8b95a1");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 90; i += 1) {
        const x = rng() * w;
        const y = rng() * h;
        const size = 4 + rng() * 22;
        ctx.fillStyle = rng() > 0.5 ? "rgba(255,255,255,0.16)" : "rgba(52,62,76,0.14)";
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + size * (0.4 + rng()), y + size * rng() * 0.6);
        ctx.lineTo(x + size * rng() * 0.5, y + size * (0.4 + rng() * 0.6));
        ctx.closePath();
        ctx.fill();
      }
      ctx.strokeStyle = "rgba(255,255,255,0.35)";
      ctx.lineWidth = 1;
      for (let i = 0; i < 26; i += 1) {
        ctx.beginPath();
        ctx.moveTo(rng() * w, rng() * h);
        ctx.lineTo(rng() * w, rng() * h);
        ctx.stroke();
      }
      grain(ctx, w, h, rng, 900, 0.07);
    },

    /* Naked chocolate bar top: segments, sheen, cocoa speckles. */
    chocolate(ctx, w, h, rng) {
      const grad = ctx.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, "#4a2415");
      grad.addColorStop(0.45, "#381a0e");
      grad.addColorStop(1, "#2a120a");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
      const cols = 4;
      const rows = 2;
      const padX = 6;
      const padY = 6;
      const cellW = (w - padX * 2) / cols;
      const cellH = (h - padY * 2) / rows;
      for (let r = 0; r < rows; r += 1) {
        for (let c = 0; c < cols; c += 1) {
          const x = padX + c * cellW + 3;
          const y = padY + r * cellH + 3;
          const cw = cellW - 6;
          const ch = cellH - 6;
          ctx.fillStyle = "#3f1f11";
          roundRect(ctx, x, y, cw, ch, 5);
          ctx.fill();
          const sheen = ctx.createLinearGradient(x, y, x, y + ch);
          sheen.addColorStop(0, "rgba(150,90,52,0.5)");
          sheen.addColorStop(0.35, "rgba(90,46,24,0.2)");
          sheen.addColorStop(1, "rgba(20,8,4,0.35)");
          ctx.fillStyle = sheen;
          roundRect(ctx, x, y, cw, ch, 5);
          ctx.fill();
          ctx.strokeStyle = "rgba(14,6,3,0.75)";
          ctx.lineWidth = 2;
          roundRect(ctx, x, y, cw, ch, 5);
          ctx.stroke();
          ctx.fillStyle = "rgba(210,160,110,0.12)";
          ctx.fillRect(x + 4, y + 3, cw - 8, 1);
        }
      }
      splotches(ctx, w, h, rng, 26, [12, 5, 2], 2, 14, 0.18);
      grain(ctx, w, h, rng, 1200, 0.07);
    },

    /* Winter night seen through the window: moon, roofs, snow, frost. */
    windowNight(ctx, w, h, rng) {
      const sky = ctx.createLinearGradient(0, 0, 0, h);
      sky.addColorStop(0, "#0a1224");
      sky.addColorStop(0.42, "#122036");
      sky.addColorStop(0.68, "#1b2b42");
      sky.addColorStop(1, "#26364a");
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 60; i += 1) {
        const x = rng() * w;
        const y = rng() * h * 0.55;
        ctx.fillStyle = rgba(230, 240, 255, 0.25 + rng() * 0.5);
        ctx.fillRect(x, y, rng() > 0.9 ? 2 : 1, 1);
      }
      /* moon with halo */
      const mx = w * 0.74;
      const my = h * 0.2;
      const halo = ctx.createRadialGradient(mx, my, 4, mx, my, 90);
      halo.addColorStop(0, "rgba(214,228,250,0.5)");
      halo.addColorStop(0.4, "rgba(170,196,236,0.16)");
      halo.addColorStop(1, "rgba(120,150,200,0)");
      ctx.fillStyle = halo;
      ctx.fillRect(mx - 100, my - 100, 200, 200);
      ctx.fillStyle = "#e6ecf6";
      ctx.beginPath();
      ctx.arc(mx, my, 26, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "rgba(160,178,204,0.5)";
      ctx.beginPath();
      ctx.arc(mx - 8, my + 4, 5, 0, Math.PI * 2);
      ctx.arc(mx + 7, my - 7, 4, 0, Math.PI * 2);
      ctx.fill();
      /* snowy rooftops and a distant neighbour with warm windows */
      ctx.fillStyle = "#0c1522";
      ctx.beginPath();
      ctx.moveTo(0, h * 0.78);
      ctx.lineTo(w * 0.12, h * 0.68);
      ctx.lineTo(w * 0.24, h * 0.78);
      ctx.lineTo(w * 0.38, h * 0.72);
      ctx.lineTo(w * 0.52, h * 0.8);
      ctx.lineTo(w * 0.68, h * 0.71);
      ctx.lineTo(w * 0.84, h * 0.79);
      ctx.lineTo(w, h * 0.73);
      ctx.lineTo(w, h);
      ctx.lineTo(0, h);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = "rgba(214,228,246,0.55)";
      for (let i = 0; i < 9; i += 1) {
        const x = rng() * w;
        const y = h * (0.68 + rng() * 0.12);
        ctx.beginPath();
        ctx.ellipse(x, y, 16 + rng() * 26, 3 + rng() * 3, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      const bx = w * 0.12;
      const by = h * 0.6;
      ctx.fillStyle = "#0a121d";
      ctx.fillRect(bx, by, 62, h * 0.2);
      for (let i = 0; i < 4; i += 1) {
        for (let j = 0; j < 3; j += 1) {
          if (rng() > 0.45) continue;
          ctx.fillStyle = rgba(242, 178, 92, 0.65);
          ctx.fillRect(bx + 8 + i * 13, by + 10 + j * 14, 6, 6);
        }
      }
      /* street lamp glow at the bottom left */
      const lampGlow = ctx.createRadialGradient(w * 0.2, h * 0.86, 2, w * 0.2, h * 0.86, 50);
      lampGlow.addColorStop(0, "rgba(255,198,120,0.55)");
      lampGlow.addColorStop(1, "rgba(255,198,120,0)");
      ctx.fillStyle = lampGlow;
      ctx.fillRect(w * 0.2 - 60, h * 0.86 - 60, 120, 120);
      /* falling snow */
      for (let i = 0; i < 150; i += 1) {
        const x = rng() * w;
        const y = rng() * h;
        ctx.fillStyle = rgba(240, 246, 255, 0.3 + rng() * 0.6);
        const size = rng() > 0.85 ? 2 : 1;
        ctx.fillRect(x, y, size, size);
      }
      /* glass reflections */
      ctx.fillStyle = "rgba(190,214,246,0.05)";
      ctx.beginPath();
      ctx.moveTo(w * 0.05, 0);
      ctx.lineTo(w * 0.22, 0);
      ctx.lineTo(w * 0.05, h * 0.55);
      ctx.closePath();
      ctx.fill();
      /* frost creeping in from the corners */
      for (const corner of [[0, 0, 1, 1], [w, 0, -1, 1], [0, h, 1, -1], [w, h, -1, -1]]) {
        const cg = ctx.createRadialGradient(corner[0], corner[1], 4, corner[0], corner[1], 120);
        cg.addColorStop(0, "rgba(226,238,255,0.4)");
        cg.addColorStop(0.6, "rgba(200,220,248,0.1)");
        cg.addColorStop(1, "rgba(200,220,248,0)");
        ctx.fillStyle = cg;
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = "rgba(226,240,255,0.22)";
        ctx.lineWidth = 1;
        for (let i = 0; i < 12; i += 1) {
          const len = 20 + rng() * 90;
          const a = rng() * Math.PI * 0.5;
          ctx.beginPath();
          ctx.moveTo(corner[0], corner[1]);
          ctx.lineTo(
            corner[0] + Math.cos(a) * len * corner[2],
            corner[1] + Math.sin(a) * len * corner[3]
          );
          ctx.stroke();
        }
      }
    },

    /* Transparent snow overlay that slowly drifts across the window. */
    snowDrift(ctx, w, h, rng) {
      ctx.clearRect(0, 0, w, h);
      for (let i = 0; i < 130; i += 1) {
        const x = rng() * w;
        const y = rng() * h;
        const size = rng() > 0.88 ? 2.5 : 1;
        ctx.fillStyle = rgba(240, 246, 255, 0.35 + rng() * 0.5);
        ctx.beginPath();
        ctx.arc(x, y, size, 0, Math.PI * 2);
        ctx.fill();
      }
    },

    /* Radial warm pool of lamp light (used with additive blending). */
    poolWarm(ctx, w, h) {
      const g = ctx.createRadialGradient(w / 2, h / 2, 2, w / 2, h / 2, w / 2);
      g.addColorStop(0, "rgba(255,198,124,0.5)");
      g.addColorStop(0.45, "rgba(255,170,92,0.2)");
      g.addColorStop(1, "rgba(255,150,70,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    },

    /* Radial cool pool of window moonlight. */
    poolCool(ctx, w, h) {
      const g = ctx.createRadialGradient(w / 2, h / 2, 2, w / 2, h / 2, w / 2);
      g.addColorStop(0, "rgba(168,204,255,0.4)");
      g.addColorStop(0.5, "rgba(120,164,240,0.14)");
      g.addColorStop(1, "rgba(90,130,210,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    },

    /* Soft dark fake shadow blob. */
    shadow(ctx, w, h) {
      const g = ctx.createRadialGradient(w / 2, h / 2, 2, w / 2, h / 2, w / 2);
      g.addColorStop(0, "rgba(0,0,0,0.55)");
      g.addColorStop(0.55, "rgba(0,0,0,0.3)");
      g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    },

    /* Soft round glow for lamp sprites, dust particles, glints. */
    glow(ctx, w, h) {
      const g = ctx.createRadialGradient(w / 2, h / 2, 1, w / 2, h / 2, w / 2);
      g.addColorStop(0, "rgba(255,255,255,1)");
      g.addColorStop(0.3, "rgba(255,240,210,0.65)");
      g.addColorStop(1, "rgba(255,220,170,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    },

    /* Small soft dot for dust motes. */
    dust(ctx, w, h) {
      const g = ctx.createRadialGradient(w / 2, h / 2, 1, w / 2, h / 2, w / 2);
      g.addColorStop(0, "rgba(255,244,222,0.9)");
      g.addColorStop(1, "rgba(255,244,222,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    },

    /* Stencilled work-zone decal: PRY. */
    zonePry(ctx, w, h) {
      ctx.clearRect(0, 0, w, h);
      ctx.strokeStyle = "rgba(226,178,92,0.6)";
      ctx.lineWidth = 4;
      ctx.setLineDash([14, 10]);
      ctx.strokeRect(8, 8, w - 16, h - 16);
      ctx.setLineDash([]);
      ctx.fillStyle = "rgba(226,178,92,0.55)";
      ctx.font = "700 26px 'Segoe UI', system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("PRY ZONE", w / 2, h / 2 + 9);
      ctx.strokeStyle = "rgba(226,178,92,0.5)";
      ctx.lineWidth = 3;
      for (const [cx, cy] of [[8, 8], [w - 8, 8], [8, h - 8], [w - 8, h - 8]]) {
        ctx.beginPath();
        ctx.moveTo(cx, cy + (cy < h / 2 ? 18 : -18));
        ctx.lineTo(cx, cy);
        ctx.lineTo(cx + (cx < w / 2 ? 18 : -18), cy);
        ctx.stroke();
      }
    },

    /* Stencilled work-zone decal: PRESS. */
    zonePress(ctx, w, h) {
      ctx.clearRect(0, 0, w, h);
      ctx.strokeStyle = "rgba(216,161,58,0.6)";
      ctx.lineWidth = 4;
      ctx.setLineDash([14, 10]);
      ctx.strokeRect(8, 8, w - 16, h - 16);
      ctx.setLineDash([]);
      ctx.fillStyle = "rgba(216,161,58,0.55)";
      ctx.font = "700 26px 'Segoe UI', system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("PRESS", w / 2, h / 2 + 9);
      ctx.strokeStyle = "rgba(216,161,58,0.5)";
      ctx.lineWidth = 3;
      for (const [cx, cy] of [[8, 8], [w - 8, 8], [8, h - 8], [w - 8, h - 8]]) {
        ctx.beginPath();
        ctx.moveTo(cx, cy + (cy < h / 2 ? 18 : -18));
        ctx.lineTo(cx, cy);
        ctx.lineTo(cx + (cx < w / 2 ? 18 : -18), cy);
        ctx.stroke();
      }
    },

    /* Dark leather felt mat for the tear pad: stitching, sheen, wear. */
    felt(ctx, w, h, rng) {
      ctx.fillStyle = "#453a2f";
      ctx.fillRect(0, 0, w, h);
      splotches(ctx, w, h, rng, 26, [96, 80, 62], 6, 30, 0.18);
      splotches(ctx, w, h, rng, 18, [24, 19, 14], 6, 30, 0.2);
      /* saddle stitching around the edge */
      ctx.strokeStyle = "rgba(196,170,124,0.4)";
      ctx.lineWidth = 2;
      ctx.setLineDash([7, 7]);
      ctx.strokeRect(20, 20, w - 40, h - 40);
      ctx.setLineDash([]);
      ctx.strokeStyle = "rgba(18,14,10,0.5)";
      ctx.lineWidth = 3;
      ctx.strokeRect(10, 10, w - 20, h - 20);
      grain(ctx, w, h, rng, 2600, 0.09);
    },

    /* Dark rubber conveyor belt with chevron treads (u scrolls with motion). */
    belt(ctx, w, h, rng) {
      const grad = ctx.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, "#151618");
      grad.addColorStop(0.18, "#2b2d31");
      grad.addColorStop(0.5, "#232529");
      grad.addColorStop(0.82, "#2b2d31");
      grad.addColorStop(1, "#141517");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
      /* chevron treads */
      ctx.strokeStyle = "rgba(122,128,136,0.28)";
      ctx.lineWidth = 7;
      for (let x = -h; x < w + h; x += 26) {
        ctx.beginPath();
        ctx.moveTo(x, h);
        ctx.lineTo(x + h, 0);
        ctx.stroke();
      }
      ctx.strokeStyle = "rgba(90,94,100,0.2)";
      ctx.lineWidth = 2;
      for (let x = -h; x < w + h; x += 26) {
        ctx.beginPath();
        ctx.moveTo(x + 8, h);
        ctx.lineTo(x + h + 8, 0);
        ctx.stroke();
      }
      /* centre groove and edge wear */
      ctx.fillStyle = "rgba(0,0,0,0.45)";
      ctx.fillRect(0, h / 2 - 1, w, 2);
      ctx.fillStyle = "rgba(0,0,0,0.5)";
      ctx.fillRect(0, 0, w, 3);
      ctx.fillRect(0, h - 3, w, 3);
      splotches(ctx, w, h, rng, 8, [12, 12, 12], 6, 24, 0.25);
      grain(ctx, w, h, rng, 800, 0.07);
    },

    /* Soft warm screen vignette for the Sugar Rush flash: clear centre, warm
     * edges so the HUD and scene stay readable. */
    sugarVignette(ctx, w, h) {
      ctx.clearRect(0, 0, w, h);
      const g = ctx.createRadialGradient(w / 2, h / 2, w * 0.18, w / 2, h / 2, w * 0.52);
      g.addColorStop(0, "rgba(255,196,126,0.07)");
      g.addColorStop(0.55, "rgba(255,186,112,0.13)");
      g.addColorStop(0.82, "rgba(255,168,92,0.4)");
      g.addColorStop(1, "rgba(255,150,70,0.64)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      const band = ctx.createLinearGradient(0, 0, 0, h);
      band.addColorStop(0, "rgba(255,170,96,0.22)");
      band.addColorStop(0.18, "rgba(255,170,96,0)");
      band.addColorStop(0.82, "rgba(255,170,96,0)");
      band.addColorStop(1, "rgba(255,170,96,0.18)");
      ctx.fillStyle = band;
      ctx.fillRect(0, 0, w, h);
    },

    /* Crinkled gold foil for the golden wrapper (breathing emissive gold). */
    goldFoil(ctx, w, h, rng) {
      const grad = ctx.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, "#8f6a12");
      grad.addColorStop(0.22, "#d9a92c");
      grad.addColorStop(0.46, "#ffe59a");
      grad.addColorStop(0.66, "#d8a62a");
      grad.addColorStop(0.86, "#f7d374");
      grad.addColorStop(1, "#8a6510");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 80; i += 1) {
        const x = rng() * w;
        const y = rng() * h;
        const size = 4 + rng() * 20;
        ctx.fillStyle = rng() > 0.5 ? "rgba(255,248,205,0.22)" : "rgba(112,80,10,0.2)";
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + size * (0.4 + rng()), y + size * rng() * 0.6);
        ctx.lineTo(x + size * rng() * 0.5, y + size * (0.4 + rng() * 0.6));
        ctx.closePath();
        ctx.fill();
      }
      ctx.strokeStyle = "rgba(255,252,224,0.5)";
      ctx.lineWidth = 1;
      for (let i = 0; i < 22; i += 1) {
        ctx.beginPath();
        ctx.moveTo(rng() * w, rng() * h);
        ctx.lineTo(rng() * w, rng() * h);
        ctx.stroke();
      }
      ctx.fillStyle = "rgba(255,240,190,0.35)";
      ctx.fillRect(0, 0, 6, h);
      ctx.fillRect(w - 6, 0, 6, h);
      ctx.strokeStyle = "rgba(90,64,8,0.55)";
      ctx.strokeRect(0, 0, w, h);
      grain(ctx, w, h, rng, 700, 0.06);
    },

    /* Illuminated EXIT sign above the door. */
    exitSign(ctx, w, h) {
      ctx.fillStyle = "#0d0f0d";
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = "#1d241d";
      ctx.lineWidth = 4;
      ctx.strokeRect(4, 4, w - 8, h - 8);
      ctx.fillStyle = "#f4c96a";
      ctx.font = "700 34px 'Segoe UI', system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.shadowColor = "rgba(244,201,106,0.9)";
      ctx.shadowBlur = 14;
      ctx.fillText("EXIT", w / 2, h / 2 + 12);
      ctx.shadowBlur = 0;
    },
  };

  /* ------------------------------------------------------------------ *
   * texture + material caches
   * ------------------------------------------------------------------ */

  const TEXTURES = Object.create(null);
  const MATERIALS = Object.create(null);

  const TEXTURE_SIZES = {
    windowNight: [512, 384],
    woodTable: [512, 256],
    brick: [512, 512],
    concrete: [512, 512],
    wrapper: [256, 128],
    chocolate: [256, 128],
    foil: [256, 128],
    crateLabel: [256, 128],
    zonePry: [256, 128],
    zonePress: [256, 128],
    exitSign: [128, 64],
    belt: [128, 128],
    sugarVignette: [256, 256],
    goldFoil: [256, 128],
    snowDrift: [256, 256],
    glow: [64, 64],
    dust: [32, 32],
  };

  function texture(name) {
    if (TEXTURES[name]) return TEXTURES[name];
    const painter = painters[name];
    if (!painter) return null;
    const size = TEXTURE_SIZES[name] || [256, 256];
    TEXTURES[name] = makeCanvasTexture(size[0], size[1], painter, { seed: 1000 + Object.keys(TEXTURES).length * 37 });
    return TEXTURES[name];
  }

  /* One texture, many repeat values: clone shares the canvas image. */
  function repeated(name, u, v) {
    const base = texture(name);
    if (!base) return null;
    const key = name + "@" + u + "x" + v;
    if (TEXTURES[key]) return TEXTURES[key];
    const clone = base.clone();
    clone.colorSpace = THREE.SRGBColorSpace;
    clone.anisotropy = 4;
    clone.wrapS = THREE.RepeatWrapping;
    clone.wrapT = THREE.RepeatWrapping;
    clone.repeat.set(u, v);
    clone.needsUpdate = true;
    TEXTURES[key] = clone;
    return clone;
  }

  function lambert(params) {
    return new THREE.MeshLambertMaterial(params);
  }

  function basic(params) {
    return new THREE.MeshBasicMaterial(params);
  }

  const materialFactories = {
    /* Textured materials keep color 0xffffff: the canvas painters already
     * carry the final palette, and the warm key light does the tinting. */
    wall: () => lambert({ map: repeated("brick", 4, 1), color: 0xffffff }),
    wallSide: () => lambert({ map: repeated("brick", 3, 1), color: 0xffffff }),
    floor: () => lambert({ map: repeated("concrete", 3, 2), color: 0xffffff }),
    ceiling: () => lambert({ color: 0x241d17 }),
    wood: () => lambert({ map: repeated("woodCrate", 1, 1), color: 0xffffff }),
    woodDark: () => lambert({ map: repeated("woodDark", 1, 1), color: 0xffffff }),
    woodTable: () => lambert({ map: repeated("woodTable", 2, 1), color: 0xffffff }),
    steel: () => lambert({ map: repeated("steel", 2, 1), color: 0xffffff }),
    steelDark: () => lambert({ map: repeated("machine", 1, 1), color: 0xffffff }),
    hazard: () => lambert({ map: repeated("hazard", 1, 1), color: 0xffffff }),
    brass: () => lambert({ color: 0xb98a48, emissive: 0x241305, emissiveIntensity: 1 }),
    tin: () => lambert({ color: 0x8b9099 }),
    interior: () => lambert({ color: 0x100c09 }),
    paper: () => lambert({ map: repeated("paper", 1, 1), color: 0xffffff }),
    crateLabel: () => lambert({ map: repeated("crateLabel", 1, 1), color: 0xffffff }),
    wrapper: () => lambert({ map: repeated("wrapper", 1, 1), color: 0xffffff }),
    foil: () => lambert({ map: repeated("foil", 1, 1), color: 0xc8cfd9, emissive: 0x0b0e13 }),
    foilBright: () => lambert({ map: repeated("foil", 1, 1), color: 0xe8edf3, emissive: 0x1a1f26, side: THREE.DoubleSide }),
    chocolate: () => lambert({ map: repeated("chocolate", 1, 1), color: 0xffffff, emissive: 0x0a0301 }),
    felt: () => lambert({ map: repeated("felt", 1, 1), color: 0xffffff }),
    lampShade: () => lambert({ color: 0x2c3a3c, emissive: 0x1a1206, side: THREE.DoubleSide }),
    bulb: () => basic({ color: 0xffe3ac }),
    snow: () => basic({ color: 0xdfeaf8 }),
    belt: () => lambert({ map: repeated("belt", 8, 1), color: 0xffffff }),
    indicator: () => basic({ color: 0x8dffb0 }),
    goldWrapper: () =>
      lambert({
        map: repeated("goldFoil", 1, 1),
        color: 0xffffff,
        emissive: 0x4c3408,
        emissiveIntensity: 0.55,
      }),
    windowGlass: () => basic({ map: texture("windowNight") }),
    exitSign: () => basic({ map: texture("exitSign") }),
    gold: () => basic({ color: 0xffd76a }),
    goldSoft: () => lambert({ color: 0xffc75c, emissive: 0x6b4a10, emissiveIntensity: 1 }),
    poolWarm: () =>
      basic({
        map: texture("poolWarm"),
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        opacity: 0.75,
        side: THREE.DoubleSide,
      }),
    poolCool: () =>
      basic({
        map: texture("poolCool"),
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        opacity: 0.6,
        side: THREE.DoubleSide,
      }),
    shadow: () =>
      basic({
        map: texture("shadow"),
        transparent: true,
        depthWrite: false,
        opacity: 0.62,
        side: THREE.DoubleSide,
      }),
    zonePry: () =>
      basic({
        map: texture("zonePry"),
        transparent: true,
        depthWrite: false,
        opacity: 0.35,
        side: THREE.DoubleSide,
      }),
    zonePress: () =>
      basic({
        map: texture("zonePress"),
        transparent: true,
        depthWrite: false,
        opacity: 0.3,
        side: THREE.DoubleSide,
      }),
    glow: () => basic({ map: texture("glow"), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
    dust: () => new THREE.PointsMaterial({
      size: 0.022,
      map: texture("dust"),
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      opacity: 0.34,
      sizeAttenuation: true,
    }),
  };

  function get(name) {
    if (MATERIALS[name]) return MATERIALS[name];
    const factory = materialFactories[name];
    if (!factory) {
      MATERIALS[name] = lambert({ color: 0x6b3f24 });
      return MATERIALS[name];
    }
    MATERIALS[name] = factory();
    return MATERIALS[name];
  }

  function clone(name, overrides) {
    const material = get(name).clone();
    if (overrides) Object.assign(material, overrides);
    return material;
  }

  /* ------------------------------------------------------------------ *
   * shared geometry
   * ------------------------------------------------------------------ */

  const GEOMETRIES = Object.create(null);

  function geometryFor(kind, args) {
    const key = kind + ":" + args.join(",");
    if (GEOMETRIES[key]) return GEOMETRIES[key];
    let geometry = null;
    if (kind === "box") geometry = new THREE.BoxGeometry(args[0], args[1], args[2]);
    else if (kind === "plane") geometry = new THREE.PlaneGeometry(args[0], args[1]);
    else if (kind === "cylinder") geometry = new THREE.CylinderGeometry(args[0], args[1], args[2], args[3]);
    else if (kind === "cone") geometry = new THREE.ConeGeometry(args[0], args[1], args[2]);
    else if (kind === "sphere") geometry = new THREE.SphereGeometry(args[0], args[1], args[2]);
    else if (kind === "torus") geometry = new THREE.TorusGeometry(args[0], args[1], args[2], args[3]);
    GEOMETRIES[key] = geometry;
    return geometry;
  }

  const box = (w, h, d) => geometryFor("box", [w, h, d]);
  const plane = (w, h) => geometryFor("plane", [w, h]);
  const cylinder = (rTop, rBottom, h, seg) => geometryFor("cylinder", [rTop, rBottom, h, seg || 12]);
  const cone = (r, h, seg) => geometryFor("cone", [r, h, seg || 16]);
  const sphere = (r, seg) => geometryFor("sphere", [r, seg || 14, Math.max(8, (seg || 14) - 2)]);
  const torus = (r, tube) => geometryFor("torus", [r, tube, 8, 20]);

  const EDGE_CACHE = new Map();
  function edgesOf(geometry) {
    let edges = EDGE_CACHE.get(geometry);
    if (!edges) {
      edges = new THREE.EdgesGeometry(geometry);
      EDGE_CACHE.set(geometry, edges);
    }
    return edges;
  }

  let outlineMaterial = null;
  function getOutlineMaterial() {
    if (!outlineMaterial) {
      outlineMaterial = new THREE.LineBasicMaterial({
        color: 0xffd76a,
        transparent: true,
        opacity: 0.85,
        depthTest: false,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
    }
    return outlineMaterial;
  }

  let unitBoxEdges = null;
  function getUnitBoxEdges() {
    if (!unitBoxEdges) unitBoxEdges = new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1));
    return unitBoxEdges;
  }

  function disposeAll() {
    Object.keys(GEOMETRIES).forEach((key) => { GEOMETRIES[key].dispose(); delete GEOMETRIES[key]; });
    Object.keys(TEXTURES).forEach((key) => { if (TEXTURES[key] && TEXTURES[key].dispose) TEXTURES[key].dispose(); delete TEXTURES[key]; });
    Object.keys(MATERIALS).forEach((key) => { if (MATERIALS[key] && MATERIALS[key].dispose) MATERIALS[key].dispose(); delete MATERIALS[key]; });
    EDGE_CACHE.clear();
    outlineMaterial = null;
    unitBoxEdges = null;
  }

  GW.world.materials = {
    canvasTexture: makeCanvasTexture,
    texture,
    repeated,
    get,
    clone,
    box,
    plane,
    cylinder,
    cone,
    sphere,
    torus,
    edgesOf,
    unitBoxEdges: getUnitBoxEdges,
    outlineMaterial: getOutlineMaterial,
    disposeAll,
    painters,
  };
})();
