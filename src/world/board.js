/* OWNER: lead — physical tech board and notice board Canvas textures / UV hit. */
(() => {
  const GW = window.GW;
  GW.world = GW.world || {};
  const T = GW.TUNING;
  const COPY = GW.COPY;

  const TECH_W = 1024;
  const TECH_H = 768;
  const NOTICE_W = 768;
  const NOTICE_H = 512;
  const BOARD_W = 2.4;
  const BOARD_H = 1.6;
  const COLUMNS = ["tools", "machines", "detectors"];
  const HEADER_PX = 96;
  const PAD = 26;
  const GAP = 10;
  const CELL_H = 112;
  const ROW_TOP = 124;
  const COL_W = (TECH_W - PAD * 2 - GAP * 2) / 3;

  let techMesh = null;
  let noticeMesh = null;
  let techCanvas = null;
  let noticeCanvas = null;
  let techTexture = null;
  let noticeTexture = null;
  let hoverNode = null;
  let lastKey = "";
  let boardNodes = [];

  function nodeById(id) {
    return T.nodes.find((node) => node.id === id);
  }

  function nodeName(id) {
    const data = COPY.nodes[id];
    return data ? data.label : id;
  }

  function cellRect(columnIndex, rowIndex) {
    const x = PAD + columnIndex * (COL_W + GAP);
    const y = ROW_TOP + rowIndex * (CELL_H + GAP);
    return { x, y, w: COL_W, h: CELL_H };
  }

  function wrapText(ctx, text, maxWidth) {
    const words = String(text).split(/\s+/);
    const lines = [];
    let line = "";
    for (const word of words) {
      const candidate = line ? line + " " + word : word;
      if (ctx.measureText(candidate).width > maxWidth && line) {
        lines.push(line);
        line = word;
      } else {
        line = candidate;
      }
    }
    if (line) lines.push(line);
    return lines;
  }

  function statusFor(state, node) {
    const data = state.data;
    const owned = data.nodes.indexOf(node.id) >= 0;
    if (owned) return { kind: "owned", text: COPY.board.installed };
    if (data.challenge < node.unlockChallenge) {
      return {
        kind: "locked",
        text: node.unlockChallenge === 2 ? COPY.board.completeChallengeOne : COPY.board.completeChallengeTwo,
      };
    }
    const missing = node.requires.find((id) => data.nodes.indexOf(id) < 0);
    if (missing) return { kind: "requires", text: COPY.board.requires.replace("{name}", nodeName(missing)) };
    if (data.foil < node.cost) return { kind: "poor", text: COPY.board.notEnough };
    return { kind: "buy", text: COPY.board.buy.replace("{cost}", node.cost) };
  }

  function drawTechBoard(state) {
    if (!techCanvas) return;
    const ctx = techCanvas.getContext("2d");
    ctx.clearRect(0, 0, TECH_W, TECH_H);

    const grd = ctx.createLinearGradient(0, 0, 0, TECH_H);
    grd.addColorStop(0, "#151b1d");
    grd.addColorStop(0.5, "#10171a");
    grd.addColorStop(1, "#0a0f12");
    ctx.fillStyle = grd;
    ctx.fillRect(0, 0, TECH_W, TECH_H);

    ctx.strokeStyle = "rgba(199,154,85,0.55)";
    ctx.lineWidth = 6;
    ctx.strokeRect(10, 10, TECH_W - 20, TECH_H - 20);
    ctx.strokeStyle = "rgba(255,255,255,0.06)";
    ctx.lineWidth = 1;
    for (let x = 20; x < TECH_W; x += 32) {
      ctx.beginPath();
      ctx.moveTo(x, 20);
      ctx.lineTo(x, TECH_H - 20);
      ctx.stroke();
    }

    ctx.fillStyle = "#ffd76a";
    ctx.font = "700 34px system-ui, sans-serif";
    ctx.fillText(COPY.board.heading, PAD, 56);
    ctx.fillStyle = "#b8a78f";
    ctx.font = "500 14px system-ui, sans-serif";
    ctx.fillText(COPY.board.hint, PAD, 80);

    const headers = [COPY.board.tools, COPY.board.automation, COPY.board.detector];
    for (let c = 0; c < COLUMNS.length; c += 1) {
      const x = PAD + c * (COL_W + GAP);
      ctx.fillStyle = "#c79a55";
      ctx.font = "700 15px system-ui, sans-serif";
      ctx.fillText(headers[c], x + 2, HEADER_PX);
      ctx.fillStyle = "rgba(199,154,85,0.35)";
      ctx.fillRect(x, HEADER_PX + 8, COL_W, 2);
    }

    const byColumn = COLUMNS.map((column) => boardNodes.filter((node) => node.column === column));
    for (let c = 0; c < byColumn.length; c += 1) {
      for (let r = 0; r < byColumn[c].length; r += 1) {
        const node = byColumn[c][r];
        const rect = cellRect(c, r);
        const status = statusFor(state, node);
        const hover = hoverNode === node.id;
        ctx.fillStyle = hover ? "rgba(255,215,106,0.16)" : "rgba(255,255,255,0.035)";
        ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
        ctx.strokeStyle = hover ? "#ffd76a" : status.kind === "owned" ? "rgba(255,215,106,0.28)" : "rgba(246,234,214,0.14)";
        ctx.lineWidth = hover ? 3 : 1.5;
        ctx.strokeRect(rect.x + 1, rect.y + 1, rect.w - 2, rect.h - 2);

        const label = nodeName(node.id);
        ctx.fillStyle = status.kind === "owned" ? "#b8a78f" : "#f6ead6";
        ctx.font = "700 21px system-ui, sans-serif";
        ctx.fillText(label, rect.x + 14, rect.y + 34);
        ctx.fillStyle = "#8d7b65";
        ctx.font = "500 12px system-ui, sans-serif";
        const blurb = COPY.nodes[node.id] ? COPY.nodes[node.id].blurb : "";
        const lines = wrapText(ctx, blurb, rect.w - 28).slice(0, 2);
        lines.forEach((line, index) => ctx.fillText(line, rect.x + 14, rect.y + 55 + index * 15));

        ctx.fillStyle = status.kind === "buy" ? "#ffd76a" : status.kind === "poor" ? "#b86d55" : "#c79a55";
        ctx.font = "700 12px system-ui, sans-serif";
        const statusLines = wrapText(ctx, status.text, rect.w - 28).slice(0, 2);
        statusLines.forEach((line, index) => ctx.fillText(line, rect.x + 14, rect.y + rect.h - 25 - (statusLines.length - 1 - index) * 13));

        if (status.kind === "owned") {
          ctx.fillStyle = "#ffd76a";
          ctx.font = "700 24px system-ui, sans-serif";
          ctx.fillText("✓", rect.x + rect.w - 38, rect.y + 38);
        }
      }
    }

    if (techTexture) techTexture.needsUpdate = true;
  }

  function drawNoticeBoard(state) {
    if (!noticeCanvas) return;
    const ctx = noticeCanvas.getContext("2d");
    ctx.fillStyle = "#d9c9aa";
    ctx.fillRect(0, 0, NOTICE_W, NOTICE_H);
    ctx.strokeStyle = "rgba(40,28,18,0.3)";
    ctx.lineWidth = 3;
    ctx.strokeRect(14, 14, NOTICE_W - 28, NOTICE_H - 28);
    ctx.fillStyle = "#2b1c12";
    ctx.font = "700 28px Georgia, serif";
    ctx.fillText(COPY.notice.heading, 34, 58);
    ctx.fillStyle = "#6c4a2d";
    ctx.font = "600 14px system-ui, sans-serif";
    ctx.fillText(COPY.notice.subheading, 34, 82);
    ctx.fillStyle = "rgba(40,28,18,0.25)";
    ctx.fillRect(34, 96, NOTICE_W - 68, 2);

    const challenge = state.data.challenge;
    const lines = [
      ["DATE", COPY.facts.date, true],
      ["VENUE", COPY.facts.venue, true],
      ["EVENT", COPY.facts.event, challenge >= 2],
      ["THEME", COPY.facts.theme, challenge >= 2],
      ["TICKETS", COPY.facts.tickets, challenge >= 3],
    ];
    ctx.font = "700 12px system-ui, sans-serif";
    for (let i = 0; i < lines.length; i += 1) {
      const [label, value, visible] = lines[i];
      const y = 132 + i * 50;
      ctx.fillStyle = "#6c4a2d";
      ctx.fillText(label, 34, y);
      ctx.fillStyle = visible ? "#2b1c12" : "#9d8a72";
      ctx.font = visible ? "600 18px Georgia, serif" : "600 18px Georgia, serif";
      ctx.fillText(visible ? value : COPY.notice.lockedLine, 118, y);
      ctx.fillStyle = "rgba(40,28,18,0.12)";
      ctx.fillRect(34, y + 14, NOTICE_W - 68, 1);
      ctx.font = "700 12px system-ui, sans-serif";
    }

    if (noticeTexture) noticeTexture.needsUpdate = true;
  }

  function createCanvas(width, height) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }

  function createTextureMaterial(canvas, width, height) {
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    return new THREE.MeshBasicMaterial({ map: texture, toneMapped: false });
  }

  GW.world.board = {
    init(scene) {
      boardNodes = T.nodes.slice();
      techCanvas = createCanvas(TECH_W, TECH_H);
      noticeCanvas = createCanvas(NOTICE_W, NOTICE_H);
      techTexture = new THREE.CanvasTexture(techCanvas);
      techTexture.colorSpace = THREE.SRGBColorSpace;
      noticeTexture = new THREE.CanvasTexture(noticeCanvas);
      noticeTexture.colorSpace = THREE.SRGBColorSpace;

      const anchors = GW.world.anchors || {};
      const tech = anchors.techBoard || { x: 0, y: 2.15, z: 2.925, rotationY: Math.PI, width: 2.4, height: 1.6 };
      const notice = anchors.noticeBoard || { x: -3.93, y: 1.7, z: 1.2, rotationY: Math.PI / 2, width: 1.2, height: 0.8 };

      techMesh = new THREE.Mesh(
        new THREE.PlaneGeometry(tech.width || BOARD_W, tech.height || BOARD_H),
        new THREE.MeshBasicMaterial({ map: techTexture, toneMapped: false })
      );
      techMesh.position.set(tech.x, tech.y, tech.z);
      techMesh.rotation.y = tech.rotationY;
      techMesh.userData.type = "tech-board";
      scene.add(techMesh);

      noticeMesh = new THREE.Mesh(
        new THREE.PlaneGeometry(notice.width || 1.2, notice.height || 0.8),
        new THREE.MeshBasicMaterial({ map: noticeTexture, toneMapped: false })
      );
      noticeMesh.position.set(notice.x, notice.y, notice.z);
      noticeMesh.rotation.y = notice.rotationY;
      noticeMesh.userData.type = "notice-board";
      scene.add(noticeMesh);

      lastKey = "";
    },

    update(state) {
      if (!techCanvas) return;
      const affordability = T.nodes.map((node) => (state.data.foil >= node.cost ? "1" : "0")).join("");
      const key = [
        state.data.challenge,
        affordability,
        state.data.nodes.join(","),
        hoverNode || "",
      ].join("|");
      if (key !== lastKey) {
        lastKey = key;
        drawTechBoard(state);
        drawNoticeBoard(state);
      }
    },

    setHover(nodeId) {
      hoverNode = nodeId || null;
      lastKey = "";
    },

    getHover() {
      return hoverNode;
    },

    getInteractables() {
      return techMesh ? [techMesh] : [];
    },

    hitFromUV(uv) {
      if (!uv) return null;
      const x = uv.x * TECH_W;
      const y = (1 - uv.y) * TECH_H;
      if (y < ROW_TOP) return null;
      for (let c = 0; c < COLUMNS.length; c += 1) {
        for (let r = 0; r < 5; r += 1) {
          const rect = cellRect(c, r);
          if (x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h) {
            const columnNodes = boardNodes.filter((node) => node.column === COLUMNS[c]);
            return columnNodes[r] ? columnNodes[r].id : null;
          }
        }
      }
      return null;
    },

    promptFor(state, nodeId) {
      const node = nodeById(nodeId);
      if (!node) return "";
      const status = statusFor(state, node);
      if (status.kind === "buy") return status.text;
      return status.text;
    },
  };
})();
