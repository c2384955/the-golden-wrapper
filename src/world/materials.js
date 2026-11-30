/* OWNER: world-dev — shared geometry/materials and procedural Canvas textures.
 *
 * Everything the 3D world draws is built from three.js primitives (box, plane,
 * cylinder, cone, torus, sphere) plus textures painted at runtime with Canvas
 * 2D. There are no image files, fonts, or network requests in this layer.
 *
 * Public API (used by scene.js / magic.js / pile.js / fx.js / board.js):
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
 *
 * v0.7.8 (docs/22 §4.1): the old painted masonry-above-timber wall canvas and its
 * registrations are DELETED. All four room walls now sample ONE procedural
 * vertical tongue-and-groove board canvas ("wallPlanks", 512x512, 10 boards per
 * tile): the scene maps one tile to 2 m, so every board reads 0.20 m wide. Warm
 * mid-brown, vertical grain, knots, a 2 px dark seam + 1 px lit lip per board
 * and nail heads; there is deliberately no masonry course and no horizontal
 * mid rail band.
 * The wall/wallSide material factories point at that canvas and repeated()
 * clones carry a stable `name` equal to the source canvas name (e.g.
 * "wallPlanks") for QA.
 *
 * v0.7.5 (docs/17 §3): the short conveyor belt is DELETED, so the belt Canvas
 * painter, its 128x128 texture and its Lambert material are removed with it.
 * The opaque black `hatchMask` canopy stays — the east portal is now the iron
 * window pick target (frame/housing + padded opening proxy, built in scene.js),
 * so this file keeps the mask but renders no belt asset anywhere. The north
 * window stays the ONE real view.
 *
 * v0.7.4 (docs/16 §2/§3/§7): the exterior beyond the east portal is gone; the
 * portal is closed by a static black gradient canopy (`hatchMask`, Canvas
 * Basic, fully opaque) so the north window stays the ONE real view. New shell
 * wood material names (`woodCrate` / `woodShell`) all map the procedural
 * "woodCrate" canvas with one unified UV so open crates never show white faces;
 * the fixed foil detector uses `detectorDial` (Canvas face) + `brass`/glass.
 *
 * v0.7.2 window depth (archived in docs/13): the old windowNear/windowMid
 * canvas painters are gone; only the windowFar backdrop canvas + windowHaze
 * sheet are still painted here. The near/mid/far city geometry is real low-poly
 * 3D in scene.js and colours its instances through the outsideNear/outsideFar/
 * outsideGlow Basic materials.
 *
 * Dead v0.7.2/v0.7.3 press / tear-pad / exterior-masonry materials were removed
 * in v0.7.4 after a full-source usage grep; no external assets are ever loaded.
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

  /* Pre-baked blur pass: the scene is painted sharp into an offscreen canvas,
   * then composited once through ctx.filter. This is a one-time texture bake
   * (not runtime post-processing); the blur is stored in the canvas texture. */
  function blurredPass(ctx, w, h, blurPx, draw) {
    const offscreen = document.createElement("canvas");
    offscreen.width = w;
    offscreen.height = h;
    const off = offscreen.getContext("2d");
    draw(off, w, h);
    try {
      ctx.save();
      ctx.filter = "blur(" + blurPx + "px)";
      ctx.drawImage(offscreen, 0, 0);
      ctx.restore();
    } catch (error) {
      ctx.drawImage(offscreen, 0, 0);
    }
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

  /* Vertical version of woodGrain: wavy lines that run along the board length.
   * The wall-plank canvas is U = across the boards, V = board length, so the
   * grain has to travel top-to-bottom instead of left-to-right. */
  function verticalWoodGrain(ctx, w, h, rng, from, to, color, lineCount, amplitude) {
    for (let i = 0; i < lineCount; i += 1) {
      const base = from + ((to - from) * i) / lineCount + rng() * 2;
      ctx.strokeStyle = color;
      ctx.lineWidth = 0.6 + rng() * 1.4;
      ctx.beginPath();
      ctx.moveTo(base, 0);
      for (let y = 0; y <= h; y += 16) {
        const wobble = Math.sin((y + i * 37) * 0.02) * amplitude * (0.4 + rng() * 0.6);
        ctx.lineTo(base + wobble + (rng() - 0.5) * 1.4, y);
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

    /* Boarded crate faces: vertical planks with nails and grime. v0.7.6
     * (docs/19 §5.1): the old ugly large dark splotches (16-52 px @ alpha .16)
     * are replaced with 4 small 6-18 px @ alpha .08 patches, plus fine plank
     * seams / nail lines so a close-up reads as boards, not black blotches. */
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
        /* fine plank seam: one dark gap + one lit lip, no big blotch */
        ctx.fillStyle = "rgba(30,16,8,0.55)";
        ctx.fillRect(x + plankW - 2, 0, 2, h);
        ctx.fillStyle = "rgba(178,120,72,0.14)";
        ctx.fillRect(x, 0, 1, h);
        /* nail lines down both sides of each board */
        for (let y = 26; y < h; y += 56) {
          for (const nx of [x + 7, x + plankW - 9]) {
            ctx.fillStyle = "rgba(24,16,10,0.7)";
            ctx.beginPath();
            ctx.arc(nx, y, 2.1, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = "rgba(220,210,190,0.2)";
            ctx.beginPath();
            ctx.arc(nx - 0.6, y - 0.8, 1.1, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
      /* subtle horizontal batten seams (like the trim rails) */
      for (const fy of [0.27, 0.73]) {
        const y = Math.round(h * fy);
        ctx.fillStyle = "rgba(28,15,7,0.28)";
        ctx.fillRect(0, y, w, 1.4);
        ctx.fillStyle = "rgba(196,140,92,0.1)";
        ctx.fillRect(0, y + 1.4, w, 1);
      }
      splotches(ctx, w, h, rng, 4, [34, 18, 8], 6, 18, 0.08);
      splotches(ctx, w, h, rng, 3, [200, 150, 96], 6, 16, 0.04);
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

    /* Full-height vertical tongue-and-groove boards for EVERY room wall
     * (v0.7.8, docs/22 §4.1). 10 boards per 512 px tile; the scene maps one
     * tile to 2 m, so each board is 0.20 m wide on the wall. Warm mid-brown,
     * vertical grain, knots, one 2 px dark seam + 1 px lit lip per board and
     * nail heads. Deliberately no masonry course and no mid rail: the four
     * walls are one continuous boarded surface. */
    wallPlanks(ctx, w, h, rng) {
      const boards = 10;
      const tints = ["#8a5834", "#7d4e2b", "#93613a", "#794a29", "#8e5b35",
        "#82502e", "#95643c", "#764726", "#8b5933", "#7f4f2c"];
      ctx.fillStyle = "#7f4f2c";
      ctx.fillRect(0, 0, w, h);
      for (let p = 0; p < boards; p += 1) {
        const x0 = Math.round((p * w) / boards);
        const x1 = Math.round(((p + 1) * w) / boards);
        const boardW = x1 - x0;
        ctx.fillStyle = tints[p % tints.length];
        ctx.fillRect(x0, 0, boardW, h);
        /* tongue-and-groove cup: dark near the seams, a lit lip inboard */
        const cup = ctx.createLinearGradient(x0, 0, x1, 0);
        cup.addColorStop(0, "rgba(26,13,6,0.30)");
        cup.addColorStop(0.16, "rgba(0,0,0,0)");
        cup.addColorStop(0.74, "rgba(0,0,0,0)");
        cup.addColorStop(1, "rgba(255,214,160,0.10)");
        ctx.fillStyle = cup;
        ctx.fillRect(x0, 0, boardW, h);
        /* vertical grain travelling down the 5 m board length */
        verticalWoodGrain(ctx, w, h, rng, x0 + 4, x1 - 4, "rgba(46,24,11,0.30)", 11, 3.2);
        verticalWoodGrain(ctx, w, h, rng, x0 + 5, x1 - 5, "rgba(214,164,112,0.10)", 5, 2.4);
        /* tight knots: 1-2 per board, small enough to read at 0.2 m width */
        const knots = 1 + (rng() > 0.42 ? 1 : 0);
        for (let k = 0; k < knots; k += 1) {
          const kx = x0 + boardW * (0.28 + rng() * 0.44);
          const ky = 26 + rng() * (h - 52);
          drawKnot(ctx, kx, ky, 3.2 + rng() * 2.8, "rgba(52,27,12,0.46)");
        }
        /* 2 px dark seam + 1 px lit lip: the tongue-and-groove join */
        ctx.fillStyle = "rgba(22,11,5,0.78)";
        ctx.fillRect(x0, 0, 2, h);
        ctx.fillStyle = "rgba(218,166,112,0.18)";
        ctx.fillRect(x0 + 2, 0, 1, h);
        /* nail heads near both edges, staggered down the board */
        for (let y = 34 + (p % 2) * 30; y < h - 16; y += 92) {
          for (const nx of [x0 + 7, x1 - 8]) {
            ctx.fillStyle = "rgba(26,16,10,0.62)";
            ctx.beginPath();
            ctx.arc(nx, y, 1.9, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = "rgba(228,206,178,0.22)";
            ctx.beginPath();
            ctx.arc(nx - 0.5, y - 0.7, 0.9, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
      /* gentle warm/damp variation + fine tooth; no big dark blotches */
      splotches(ctx, w, h, rng, 6, [40, 20, 9], 18, 70, 0.06);
      splotches(ctx, w, h, rng, 5, [212, 158, 104], 14, 60, 0.045);
      grain(ctx, w, h, rng, 2600, 0.05);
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

    /* Crate stencil label: original artwork, generic factory wording. Painted
     * with chunky high-contrast shapes because v0.7.2 maps it onto a small
     * 0.20 x 0.12 m crate plane (docs/12 6.2) where fine detail turns to mud. */
    crateLabel(ctx, w, h, rng) {
      ctx.fillStyle = "#d9c9a8";
      ctx.fillRect(0, 0, w, h);
      /* burgundy header band with a cream rule */
      ctx.fillStyle = "#7c2b26";
      ctx.fillRect(0, 0, w, Math.round(h * 0.2));
      ctx.fillStyle = "#e8d7b4";
      ctx.fillRect(0, Math.round(h * 0.2) - 3, w, 3);
      /* heavy outer frame so the plane still reads as a label at distance */
      ctx.strokeStyle = "#7c2b26";
      ctx.lineWidth = 7;
      ctx.strokeRect(4, 4, w - 8, h - 8);
      ctx.textAlign = "center";
      ctx.fillStyle = "#f0e0bc";
      ctx.font = "700 " + Math.round(h * 0.14) + "px 'Segoe UI', system-ui, sans-serif";
      ctx.fillText("NIGHT SHIFT", w / 2, Math.round(h * 0.155));
      ctx.fillStyle = "#3a2216";
      ctx.font = "700 " + Math.round(h * 0.26) + "px 'Segoe UI', system-ui, sans-serif";
      ctx.fillText("WINTER", w / 2, Math.round(h * 0.5));
      ctx.font = "700 " + Math.round(h * 0.16) + "px 'Segoe UI', system-ui, sans-serif";
      ctx.fillStyle = "#7c2b26";
      ctx.fillText("CHOCOLATE", w / 2, Math.round(h * 0.7));
      ctx.fillStyle = "rgba(58,34,22,0.6)";
      ctx.font = "600 " + Math.round(h * 0.1) + "px 'Segoe UI', system-ui, sans-serif";
      ctx.fillText("HANDLE WITH CARE", w / 2, Math.round(h * 0.87));
      /* two chunky snowflake stamps in the header band */
      ctx.strokeStyle = "#e8d7b4";
      ctx.lineWidth = 2.4;
      for (const cx of [w * 0.12, w * 0.88]) {
        const cy = h * 0.1;
        for (let i = 0; i < 6; i += 1) {
          const a = (i * Math.PI) / 3;
          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.lineTo(cx + Math.cos(a) * h * 0.06, cy + Math.sin(a) * h * 0.06);
          ctx.stroke();
        }
      }
      splotches(ctx, w, h, rng, 7, [120, 96, 66], 5, 22, 0.12);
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

    /* v0.7.1 wrapped single chocolate: silver foil body, burgundy/gold band,
     * crimped ends. Visually distinct from the bare "chocolate" material. */
    wrappedChocolate(ctx, w, h, rng) {
      const foil = ctx.createLinearGradient(0, 0, w, h);
      foil.addColorStop(0, "#98a1ae");
      foil.addColorStop(0.28, "#e9eef5");
      foil.addColorStop(0.52, "#c3cad4");
      foil.addColorStop(0.76, "#f0f4f8");
      foil.addColorStop(1, "#939ca9");
      ctx.fillStyle = foil;
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 70; i += 1) {
        const x = rng() * w;
        const y = rng() * h;
        const size = 3 + rng() * 14;
        ctx.fillStyle = rng() > 0.5 ? "rgba(255,255,255,0.2)" : "rgba(56,66,80,0.16)";
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + size * (0.4 + rng()), y + size * rng() * 0.6);
        ctx.lineTo(x + size * rng() * 0.5, y + size * (0.4 + rng() * 0.6));
        ctx.closePath();
        ctx.fill();
      }
      /* burgundy band with gold pinstripes */
      const band = ctx.createLinearGradient(0, h * 0.26, 0, h * 0.74);
      band.addColorStop(0, "#7b2f2a");
      band.addColorStop(0.5, "#5e201d");
      band.addColorStop(1, "#451614");
      ctx.fillStyle = band;
      ctx.fillRect(0, h * 0.26, w, h * 0.48);
      ctx.fillStyle = "rgba(214,170,86,0.9)";
      ctx.fillRect(0, h * 0.26, w, 2);
      ctx.fillRect(0, h * 0.74 - 2, w, 2);
      /* crimped foil ends */
      for (const edge of [0, 1]) {
        const x0 = edge === 0 ? 0 : w - 18;
        for (let i = 0; i < 9; i += 1) {
          ctx.strokeStyle = "rgba(60,70,84,0.5)";
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(x0 + i * 2, 0);
          ctx.lineTo(x0 + i * 2 + (edge === 0 ? 3 : -3), h);
          ctx.stroke();
          ctx.strokeStyle = "rgba(255,255,255,0.45)";
          ctx.beginPath();
          ctx.moveTo(x0 + i * 2 + 1, 0);
          ctx.lineTo(x0 + i * 2 + 1 + (edge === 0 ? 2 : -2), h);
          ctx.stroke();
        }
      }
      ctx.fillStyle = "#f4e9cf";
      ctx.textAlign = "center";
      ctx.font = "700 13px Georgia, 'Times New Roman', serif";
      ctx.fillText("WINTER", w / 2, h * 0.5);
      ctx.font = "600 8px Georgia, 'Times New Roman', serif";
      ctx.fillStyle = "rgba(244,233,207,0.75)";
      ctx.fillText("CHOCOLATE", w / 2, h * 0.64);
      /* diagonal foil sheen */
      ctx.strokeStyle = "rgba(255,255,255,0.32)";
      ctx.lineWidth = 1;
      for (let i = 0; i < 10; i += 1) {
        const x = rng() * w;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x + h * 0.4, h);
        ctx.stroke();
      }
      ctx.strokeStyle = "rgba(0,0,0,0.22)";
      ctx.strokeRect(0, 0, w, h);
      grain(ctx, w, h, rng, 600, 0.06);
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

    /* v0.7.2 window backdrop: deeper sky, moon, distant skyline, haze. Painted
     * once into a CanvasTexture and mapped onto the 48x32 far background plane
     * at z~=+28 (docs/12 6.1). Blur is baked into the texture (offscreen
     * composite), never a runtime post-processing pass. The near/mid 3D layers
     * in front of this plane are real geometry (scene.js buildOutside). */
    windowFar(ctx, w, h, rng) {
      blurredPass(ctx, w, h, 1.3, (c) => {
        const sky = c.createLinearGradient(0, 0, 0, h);
        sky.addColorStop(0, "#050a14");
        sky.addColorStop(0.3, "#0a1428");
        sky.addColorStop(0.58, "#12233c");
        sky.addColorStop(0.82, "#1c314c");
        sky.addColorStop(1, "#2a405b");
        c.fillStyle = sky;
        c.fillRect(0, 0, w, h);
        for (let i = 0; i < 220; i += 1) {
          const x = rng() * w;
          const y = rng() * h * 0.68;
          const size = rng() > 0.94 ? 2 : 1;
          c.fillStyle = rgba(206, 224, 250, 0.12 + rng() * 0.55);
          c.fillRect(x, y, size, size);
        }
        const mx = w * 0.72;
        const my = h * 0.24;
        const mr = Math.max(8, Math.min(w, h) * 0.055);
        const halo = c.createRadialGradient(mx, my, mr * 0.5, mx, my, mr * 7);
        halo.addColorStop(0, "rgba(206,226,252,0.42)");
        halo.addColorStop(0.35, "rgba(150,182,228,0.11)");
        halo.addColorStop(1, "rgba(104,138,190,0)");
        c.fillStyle = halo;
        c.fillRect(mx - mr * 7.2, my - mr * 7.2, mr * 14.4, mr * 14.4);
        c.fillStyle = "#e6edf8";
        c.beginPath();
        c.arc(mx, my, mr, 0, Math.PI * 2);
        c.fill();
        c.fillStyle = "rgba(160,180,208,0.42)";
        c.beginPath();
        c.arc(mx - mr * 0.34, my + mr * 0.22, mr * 0.19, 0, Math.PI * 2);
        c.arc(mx + mr * 0.32, my - mr * 0.3, mr * 0.12, 0, Math.PI * 2);
        c.fill();
        /* three depth bands of distant towers: back (lightest) to front */
        const bands = [
          { color: "#17293f", cap: 0.2, horizon: 0.79, minH: 0.05, maxH: 0.15, step: 0.022 },
          { color: "#101f33", cap: 0.24, horizon: 0.82, minH: 0.07, maxH: 0.2, step: 0.03 },
          { color: "#0a1626", cap: 0.28, horizon: 0.86, minH: 0.09, maxH: 0.26, step: 0.042 },
        ];
        for (const band of bands) {
          let x = -w * 0.02;
          while (x < w + 8) {
            const bw = w * (0.018 + rng() * band.step);
            const bh = h * (band.minH + rng() * (band.maxH - band.minH));
            const y = h * band.horizon - bh;
            c.fillStyle = band.color;
            c.fillRect(x, y, bw, h - y);
            c.fillStyle = "rgba(196,216,240," + band.cap + ")";
            c.fillRect(x, y, bw, 1.2);
            const lights = Math.floor(rng() * 3);
            for (let i = 0; i < lights; i += 1) {
              if (rng() < 0.4) {
                c.fillStyle = rgba(238, 190, 118, 0.28 + rng() * 0.26);
                c.fillRect(x + 1 + rng() * Math.max(1, bw - 3), y + 3 + rng() * Math.max(2, bh - 6), 1.5, 2);
              }
            }
            x += bw + 1 + rng() * 4;
          }
        }
        const haze = c.createLinearGradient(0, h * 0.7, 0, h);
        haze.addColorStop(0, "rgba(120,150,190,0)");
        haze.addColorStop(1, "rgba(150,176,208,0.3)");
        c.fillStyle = haze;
        c.fillRect(0, h * 0.7, w, h);
      });
    },

    /* v0.7.2 removed the painted MID/NEAR window planes (docs/12 6.1): the
     * near/mid depth is now real low-poly 3D built in scene.js, so only the
     * far backdrop canvas + a soft additive haze sheet remain painted. */

    /* Soft haze sheet layered between/near the window depth planes. */
    windowHaze(ctx, w, h) {
      ctx.clearRect(0, 0, w, h);
      const vertical = ctx.createLinearGradient(0, 0, 0, h);
      vertical.addColorStop(0, "rgba(150,180,220,0.06)");
      vertical.addColorStop(0.55, "rgba(168,196,232,0.17)");
      vertical.addColorStop(1, "rgba(196,214,240,0.34)");
      ctx.fillStyle = vertical;
      ctx.fillRect(0, 0, w, h);
      const bloom = ctx.createRadialGradient(w * 0.66, h * 0.3, 8, w * 0.66, h * 0.3, w * 0.5);
      bloom.addColorStop(0, "rgba(206,226,252,0.2)");
      bloom.addColorStop(1, "rgba(206,226,252,0)");
      ctx.fillStyle = bloom;
      ctx.fillRect(0, 0, w, h);
    },

    /* Tiny soft snow dot for the points drifting past the glass. */
    snowflake(ctx, w, h) {
      ctx.clearRect(0, 0, w, h);
      const g = ctx.createRadialGradient(w / 2, h / 2, 1, w / 2, h / 2, w / 2);
      g.addColorStop(0, "rgba(244,249,255,0.95)");
      g.addColorStop(0.45, "rgba(228,240,255,0.55)");
      g.addColorStop(1, "rgba(220,236,255,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    },

    /* Chocolate box carton: cream card with the shift's burgundy band. */
    chocolateBox(ctx, w, h, rng) {
      ctx.fillStyle = "#e6d9bb";
      ctx.fillRect(0, 0, w, h);
      const band = ctx.createLinearGradient(0, h * 0.18, 0, h * 0.5);
      band.addColorStop(0, "#8a3a32");
      band.addColorStop(0.5, "#6e2723");
      band.addColorStop(1, "#53201c");
      ctx.fillStyle = band;
      ctx.fillRect(0, h * 0.18, w, h * 0.32);
      ctx.strokeStyle = "rgba(74,52,30,0.5)";
      ctx.lineWidth = 2;
      ctx.strokeRect(6, 6, w - 12, h - 12);
      ctx.strokeStyle = "rgba(255,236,200,0.35)";
      ctx.lineWidth = 1;
      ctx.strokeRect(10, 10, w - 20, h - 20);
      ctx.fillStyle = "#f2e6c8";
      ctx.font = "700 " + Math.round(h * 0.15) + "px Georgia, 'Times New Roman', serif";
      ctx.textAlign = "center";
      ctx.fillText("WINTER", w / 2, h * 0.42);
      ctx.fillText("CHOCOLATE", w / 2, h * 0.59);
      ctx.fillStyle = "#a8792f";
      ctx.fillRect(w / 2 - w * 0.12, h * 0.65, w * 0.24, 2);
      ctx.fillStyle = "rgba(90,64,30,0.55)";
      ctx.font = "600 " + Math.round(h * 0.075) + "px 'Segoe UI', system-ui, sans-serif";
      ctx.fillText("HANDLE WITH CARE", w / 2, h * 0.82);
      splotches(ctx, w, h, rng, 8, [128, 100, 62], 6, 26, 0.1);
      grain(ctx, w, h, rng, 900, 0.05);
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

    /* v0.7.5 east iron window canopy (frozen v0.7.4 painter docs/16 §2/§3): a
     * fully opaque near-black Canvas gradient that fills the 1.2 x 0.95 opening
     * so the player can never see outside through the cargo window. No exterior
     * geometry, no snow, no glow: the iron window target (scene.js) and this
     * canopy are all that exist behind the wall — the short belt is deleted in
     * v0.7.5 (docs/17 §3). The bottom edge is very slightly lighter so the
     * opening still reads as a shallow recess instead of a flat black sticker. */
    hatchMask(ctx, w, h, rng) {
      ctx.fillStyle = "#000000";
      ctx.fillRect(0, 0, w, h);
      const depth = ctx.createLinearGradient(0, 0, 0, h);
      depth.addColorStop(0, "rgba(0,0,0,1)");
      depth.addColorStop(0.52, "rgba(5,7,11,1)");
      depth.addColorStop(0.84, "rgba(9,13,19,1)");
      depth.addColorStop(1, "rgba(16,22,30,1)");
      ctx.fillStyle = depth;
      ctx.fillRect(0, 0, w, h);
      /* faint cool spill along the bottom lip where the iron sill meets it */
      const lip = ctx.createLinearGradient(0, h * 0.82, 0, h);
      lip.addColorStop(0, "rgba(24,32,42,0)");
      lip.addColorStop(1, "rgba(38,50,64,0.5)");
      ctx.fillStyle = lip;
      ctx.fillRect(0, h * 0.82, w, h * 0.18);
      /* crushed-velvet grain so the plane never reads as a pure flat fill */
      for (let i = 0; i < 90; i += 1) {
        const x = rng() * w;
        const y = rng() * h;
        ctx.fillStyle = rng() > 0.5 ? "rgba(0,0,0,0.25)" : "rgba(30,38,50,0.06)";
        ctx.fillRect(x, y, 1 + rng() * 3, 1 + rng() * 2);
      }
      /* soft side vignette so the opening edges stay dark */
      const vignette = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.2, w / 2, h / 2, Math.max(w, h) * 0.72);
      vignette.addColorStop(0, "rgba(0,0,0,0)");
      vignette.addColorStop(1, "rgba(0,0,0,0.85)");
      ctx.fillStyle = vignette;
      ctx.fillRect(0, 0, w, h);
    },

    /* v0.7.4 foil detector dial face (docs/16 §7): cream face, brass ring,
     * engraved ticks, "FOIL" legend and a search quadrant. The 3D needle,
     * brass housing and glass dome are mesh-built in magic.js. */
    detectorDial(ctx, w, h) {
      const cx = w / 2;
      const cy = h / 2;
      const r = Math.min(w, h) * 0.46;
      ctx.clearRect(0, 0, w, h);
      /* brass bezel */
      const bezel = ctx.createRadialGradient(cx - r * 0.3, cy - r * 0.35, r * 0.1, cx, cy, r);
      bezel.addColorStop(0, "#e0b45c");
      bezel.addColorStop(0.55, "#b9853a");
      bezel.addColorStop(1, "#6d4a1c");
      ctx.fillStyle = bezel;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      /* cream face */
      ctx.fillStyle = "#efe2c2";
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.82, 0, Math.PI * 2);
      ctx.fill();
      const face = ctx.createRadialGradient(cx, cy, r * 0.12, cx, cy, r * 0.82);
      face.addColorStop(0, "rgba(255,248,226,0.95)");
      face.addColorStop(0.75, "rgba(228,210,170,0.35)");
      face.addColorStop(1, "rgba(168,138,92,0.45)");
      ctx.fillStyle = face;
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.82, 0, Math.PI * 2);
      ctx.fill();
      /* engraved tick ring */
      ctx.strokeStyle = "rgba(58,40,18,0.9)";
      for (let i = 0; i < 36; i += 1) {
        const a = (i / 36) * Math.PI * 2;
        const outer = r * 0.74;
        const inner = i % 3 === 0 ? r * 0.58 : r * 0.66;
        ctx.lineWidth = i % 3 === 0 ? 2.4 : 1.1;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
        ctx.lineTo(cx + Math.cos(a) * outer, cy + Math.sin(a) * outer);
        ctx.stroke();
      }
      /* cardinal letters: N front, E right, S back, W left */
      ctx.fillStyle = "rgba(58,40,18,0.95)";
      ctx.textAlign = "center";
      ctx.font = "700 " + Math.round(r * 0.2) + "px 'Segoe UI', system-ui, sans-serif";
      const labels = [["N", 0], ["E", 1], ["S", 2], ["W", 3]];
      for (const [label, quadrant] of labels) {
        const a = -Math.PI / 2 + (quadrant * Math.PI) / 2;
        ctx.fillText(label, cx + Math.cos(a) * r * 0.44, cy + Math.sin(a) * r * 0.44 + r * 0.07);
      }
      /* legend + thin inner rule */
      ctx.fillStyle = "rgba(122,42,32,0.92)";
      ctx.font = "700 " + Math.round(r * 0.2) + "px Georgia, 'Times New Roman', serif";
      ctx.fillText("FOIL", cx, cy + r * 0.1);
      ctx.fillStyle = "rgba(58,40,18,0.72)";
      ctx.font = "600 " + Math.round(r * 0.12) + "px 'Segoe UI', system-ui, sans-serif";
      ctx.fillText("DETECTOR", cx, cy + r * 0.3);
      ctx.strokeStyle = "rgba(58,40,18,0.5)";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.36, 0, Math.PI * 2);
      ctx.stroke();
      /* centre pin */
      ctx.fillStyle = "#5a3d16";
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.05, 0, Math.PI * 2);
      ctx.fill();
    },

    /* v0.7.5 (docs/17 §3): the old "belt" conveyor Canvas painter was removed
     * together with the belt itself — the east portal is now an iron window pick
     * target built in scene.js, so no belt texture exists in the build. */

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

    /* Crinkled gold foil for the golden wrapper (breathing emissive gold).
     * v0.7.6 (docs/19 §5.1): brightened — no near-black edge bands, brighter
     * gold / champagne creases so the bar no longer reads dark/black. */
    goldFoil(ctx, w, h, rng) {
      const grad = ctx.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, "#d9a92c");
      grad.addColorStop(0.22, "#f2c95a");
      grad.addColorStop(0.46, "#fff3c4");
      grad.addColorStop(0.66, "#f4cf62");
      grad.addColorStop(0.86, "#ffe7a0");
      grad.addColorStop(1, "#cfa230");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 80; i += 1) {
        const x = rng() * w;
        const y = rng() * h;
        const size = 4 + rng() * 20;
        ctx.fillStyle = rng() > 0.45 ? "rgba(255,251,224,0.34)" : "rgba(196,148,44,0.22)";
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + size * (0.4 + rng()), y + size * rng() * 0.6);
        ctx.lineTo(x + size * rng() * 0.5, y + size * (0.4 + rng() * 0.6));
        ctx.closePath();
        ctx.fill();
      }
      ctx.strokeStyle = "rgba(255,253,235,0.62)";
      ctx.lineWidth = 1;
      for (let i = 0; i < 22; i += 1) {
        ctx.beginPath();
        ctx.moveTo(rng() * w, rng() * h);
        ctx.lineTo(rng() * w, rng() * h);
        ctx.stroke();
      }
      /* bright champagne folded edge bands (never dark) */
      ctx.fillStyle = "rgba(255,246,205,0.55)";
      ctx.fillRect(0, 0, 6, h);
      ctx.fillRect(w - 6, 0, 6, h);
      ctx.fillStyle = "rgba(255,240,190,0.18)";
      ctx.fillRect(0, Math.round(h * 0.18), w, 2);
      ctx.fillRect(0, Math.round(h * 0.62), w, 2);
      ctx.strokeStyle = "rgba(214,168,58,0.4)";
      ctx.strokeRect(0, 0, w, h);
      grain(ctx, w, h, rng, 500, 0.04);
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
    windowFar: [768, 512],
    windowHaze: [256, 256],
    snowflake: [32, 32],
    chocolateBox: [256, 128],
    woodTable: [512, 256],
    /* v0.7.8 (docs/22 §4.1): 10 vertical boards per 512 px tile = 0.20 m boards
     * at the scene's 2 m/tile wall UV. */
    wallPlanks: [512, 512],
    concrete: [512, 512],
    wrapper: [256, 128],
    wrappedChocolate: [128, 64],
    chocolate: [256, 128],
    foil: [256, 128],
    crateLabel: [256, 128],
    hatchMask: [128, 128],
    detectorDial: [256, 256],
    exitSign: [128, 64],
    /* v0.7.5 (docs/17 §3): no "belt" texture — the belt is deleted. */
    sugarVignette: [256, 256],
    goldFoil: [256, 128],
    glow: [64, 64],
    dust: [32, 32],
  };

  /* v0.7.4: several historic caller aliases must resolve to the ONE baked
   * "woodCrate" canvas. The rig previously asked for texture("wood") which used
   * to be NULL (docs/16 §1 bug b: open shell showed white faces); aliasing here
   * keeps every old/new wood caller working with a single 256x256 texture. */
  const TEXTURE_ALIASES = {
    wood: "woodCrate",
    woodShell: "woodCrate",
  };

  function texture(name) {
    const resolved = TEXTURE_ALIASES[name] || name;
    if (TEXTURES[resolved]) return TEXTURES[resolved];
    const painter = painters[resolved];
    if (!painter) return null;
    const size = TEXTURE_SIZES[resolved] || [256, 256];
    TEXTURES[resolved] = makeCanvasTexture(size[0], size[1], painter, { seed: 1000 + Object.keys(TEXTURES).length * 37 });
    /* stable texture names so QA can report e.g. map === "goldFoil" */
    try { TEXTURES[resolved].name = resolved; } catch (error) { /* ignore */ }
    return TEXTURES[resolved];
  }

  /* One texture, many repeat values: clone shares the canvas image. Each clone
   * carries a STABLE `name` equal to the source canvas name (e.g. "goldFoil",
   * "wallPlanks") so QA can report a map name instead of an empty string; the
   * repeat variant itself stays visible through map.repeat. */
  function repeated(name, u, v) {
    const resolved = TEXTURE_ALIASES[name] || name;
    const base = texture(resolved);
    if (!base) return null;
    const key = resolved + "@" + u + "x" + v;
    if (TEXTURES[key]) return TEXTURES[key];
    const clone = base.clone();
    clone.name = resolved;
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
    wall: () => lambert({ map: repeated("wallPlanks", 4, 1), color: 0xffffff }),
    wallSide: () => lambert({ map: repeated("wallPlanks", 3, 1), color: 0xffffff }),
    floor: () => lambert({ map: repeated("concrete", 3, 2), color: 0xffffff }),
    ceiling: () => lambert({ color: 0x241d17 }),
    /* v0.7.4 valid wood family (docs/16 §1 bug b / §2): every name resolves to
     * the ONE procedural "woodCrate" canvas via one unified 1x1 UV, so crate
     * bodies, open shells, lids and liners can never fall back to a NULL map. */
    wood: () => lambert({ map: repeated("woodCrate", 1, 1), color: 0xffffff }),
    woodCrate: () => lambert({ map: repeated("woodCrate", 1, 1), color: 0xffffff }),
    woodShell: () => lambert({ map: repeated("woodCrate", 1, 1), color: 0xffffff }),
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
    wrappedChocolate: () =>
      lambert({
        map: repeated("wrappedChocolate", 1, 1),
        color: 0xffffff,
        emissive: 0x17110b,
        emissiveIntensity: 0.65,
      }),
    boxLiner: () => lambert({ map: repeated("paper", 1, 1), color: 0x8d7a5e, emissive: 0x0a0806 }),
    padding: () => lambert({ color: 0x3a2c20 }),
    lampShade: () => lambert({ color: 0x2c3a3c, emissive: 0x1a1206, side: THREE.DoubleSide }),
    bulb: () => basic({ color: 0xffe3ac }),
    snow: () => basic({ color: 0xdfeaf8 }),
    snowSoft: () => lambert({ color: 0xccd9ea }),
    /* v0.7.5 (docs/17 §3): the "belt" material is removed with the belt — the
     * east portal is an iron window pick target, not a conveyor. */
    indicator: () => basic({ color: 0x8dffb0 }),
    goldWrapper: () =>
      lambert({
        map: repeated("goldFoil", 1, 1),
        color: 0xffffff,
        emissive: 0xffc24a,
        emissiveIntensity: 0.35,
      }),
    windowGlass: () =>
      basic({ color: 0xcfe0f2, transparent: true, opacity: 0.085, depthWrite: false }),
    windowFar: () => basic({ map: texture("windowFar"), toneMapped: false, fog: false }),
    /* v0.7.2 outside-window 3D depth (docs/12 6.1). Three new Basic materials:
     * near + far share per-instance colours (no lighting/textures), and one
     * additive kit carries the warm window lights, moon and rising smoke. The
     * far/mid geometry uses scene fog; near stays crisp. */
    outsideNear: () => basic({ color: 0xffffff, fog: false }),
    outsideFar: () => basic({ color: 0xffffff, fog: true }),
    /* v0.7.4 east portal canopy (docs/16 §2/§3), still used by the v0.7.5 east
     * iron window: a near-black Canvas gradient behind the pick target. It is
     * fully opaque (opacity 1, painted alpha 1) so the exterior is never
     * visible, but `transparent` stays true because the Canvas painter is a
     * gradient overlay and QA reads it as a mask material. The belt is gone
     * (docs/17 §3); there is deliberately NO exterior geometry behind the
     * portal any more. */
    hatchMask: () =>
      basic({ map: texture("hatchMask"), transparent: true, opacity: 1, depthWrite: true, toneMapped: false, fog: false }),
    outsideGlow: () =>
      basic({
        map: texture("glow"),
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
        fog: false,
      }),
    windowHaze: () =>
      basic({
        map: texture("windowHaze"),
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        opacity: 0.55,
        fog: false,
      }),
    snowPoint: () =>
      new THREE.PointsMaterial({
        size: 0.034,
        map: texture("snowflake"),
        color: 0xeaf4ff,
        transparent: true,
        depthWrite: false,
        opacity: 0.85,
        sizeAttenuation: true,
      }),
    chocolateBox: () => lambert({ map: repeated("chocolateBox", 1, 1), color: 0xffffff }),
    exitSign: () => basic({ map: texture("exitSign") }),
    gold: () => basic({ color: 0xffd76a }),
    goldSoft: () => lambert({ color: 0xffc75c, emissive: 0x6b4a10, emissiveIntensity: 1 }),
    /* v0.7.4 fixed foil detector (docs/16 §7): unlit Canvas dial face so the
     * engraved ring stays readable under the warm work lamps, plus a faint
     * cool glass dome that never turns opaque. The brass housing reuses the
     * shared `brass` material from the scene palette. */
    detectorDial: () =>
      basic({
        map: texture("detectorDial"),
        toneMapped: false,
        side: THREE.DoubleSide,
      }),
    detectorGlass: () =>
      basic({
        color: 0xcfe4ff,
        transparent: true,
        opacity: 0.16,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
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
    if (overrides) {
      /* docs/19 §5.1: Object.assign()-ing a numeric colour/emissive onto a
       * material replaces its THREE.Color with a raw number; three's
       * Color.copy(number) then produces {r:undefined,...} => NaN uniform =>
       * black (and QA only detects a Color). Convert numbers up-front. */
      const next = {};
      for (const key of Object.keys(overrides)) next[key] = overrides[key];
      if (typeof next.color === "number") next.color = new THREE.Color(next.color);
      if (typeof next.emissive === "number") next.emissive = new THREE.Color(next.emissive);
      Object.assign(material, next);
    }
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
