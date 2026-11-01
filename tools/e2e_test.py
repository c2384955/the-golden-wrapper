#!/usr/bin/env python3
"""The Golden Wrapper - reproducible browser acceptance harness (M1 + M2).

Runs the single-file build in headless Chrome / Edge via the Chrome DevTools
Protocol using ONLY the Python 3.13 standard library (minimal RFC 6455
WebSocket client + HTTP discovery below; no third-party packages).

What it verifies (see docs/02-standards.md section 8 and docs/03-gdd.md section 16):

  * final file: one HTML, one inline <script>, no external tags, size budget,
    facts F1-F5 and three.js MIT credit present, ``qa=1`` helper gate present
  * page boot: load event, GW.app ready, WebGL renderer created, no page
    errors / exceptions / console errors / console warnings, zero runtime
    network requests (Performance.getEntriesByType('resource') empty)
  * 1280x720 via Emulation.setDeviceMetricsOverride, no scrollbars, title
    overlay fits inside the viewport
  * title overlay: PLAY/DEMO visible, CONTINUE hidden without a save, the five
    required facts printed verbatim
  * Page.bringToFront() then a trusted click on PLAY -> pointer lock acquired
  * pointer lock failure path: a pre-injected Element.prototype.requestPointerLock
    override rejects, the game must fall back to Q/E-turn mode with one hint
  * synthetic mouse look (sensitivity / pitch +/-80 deg clamp), WASD movement,
    table collision and room-bound clamping, fixed 1.6 m eye height, no jump
  * FPS measured over 3-5 s in headless mode; renderer/GPU string recorded
    honestly (headless rAF is not vsync limited; SwiftShader vs ANGLE noted)
  * world/interaction slice: object API, mesh budget, right-button tabletop drag
    clamp and drop stability, and the full six-action manual crate cycle
    (drag -> pry -> lift -> pick x3 -> tear x3 -> press -> +3 FOIL -> reset)
  * ``?qa=1`` helper gating: GW.app.qa exists with ?qa=1 and is absent without it

With ``--m2`` the M2 scenarios are added (both browsers, 1280x720, file://):
  * tech board: reach/hover, locked T1 before C1 and T3 before C2, all 13 node
    purchases in dependency order with QA-granted FOIL, C2 completion, T3 unlock,
    inspection mode, automation flags and glove action speed
  * Sugar Rush: eat a bare chocolate, HUD countdown, action-duration shortening,
    re-eat blocked, expiry and eat-again, auto multiplier
  * save/CONTINUE: canonical localStorage save, CONTINUE reload restores state
    and rebuilds the world, autosave interval, corrupt save graceful fallback,
    and a CONTINUE save with huntGolden=1 re-spawning one restored golden wrapper
  * DEMO: late-shift demo state, read-only isolation of the active save, forced
    golden wrapper after TUNING.demo.goldenAfterMs, claim -> ending page with
    facts/credits, CONTINUE preserved after the demo
  * M1 regression: the normal/gating/fallback scenarios above still run first

With ``--m3`` the M3 golden-wrapper scenario is added (real sequential run):
  * seeded 14/15 -> real crate cycle -> C1 -> six real board buys -> C2/C3 +
    inspection mode -> hunt-guard golden spawn -> glowing/beam/no-auto-claim ->
    claim -> ending stats/F1-F5/credits/1280x720 no-scroll -> PLAY AGAIN fresh game

With ``--m4`` the M4 performance/layout suite is added (all imply the suites above):
  * 1280x720 and 1920x1080 at DPR 1 / 1.5 / 2: title/game/ending fit, no
    scrollbars, canvas fill, pixel-ratio cap min(dpr,1.5), mesh budget, FPS,
    draw calls and DPR screenshots
  * long-run stability: repeated demo/save/CONTINUE cycles plus an accelerated
    600 s engine-time soak (memory/heap, FPS, mesh and state checks)
  * offline/network: file:// load with the network stack forced offline, game
    playable, zero resource-timing entries and no page errors
  * five scripted full UI runs (Chrome): real PLAY -> 5 real crate cycles ->
    real board purchases -> real hunt-guard golden -> claim -> ending. These are
    QA-SCRIPTED timings, not human player results; run 1 uses the real funding
    path, runs 2-5 use a documented FOIL top-up and huntCrates guard seeding.

Outputs (both gitignored):
  .tmp/qa/report-<browser>.json   full machine readable report
  .tmp/qa/title-<browser>.png    title screen screenshot (1280x720)
  .tmp/qa/play-<browser>.png     first-person view after PLAY (1280x720)
  .tmp/qa/fallback-<browser>.png fallback (keyboard look) mode screenshot
  .tmp/qa/rig-*.png              manual rig states (grip/pry/tray/torn/press/reset)
  .tmp/qa/m2-*.png               M2 board/sugar/save/DEMO evidence screenshots
  .tmp/qa/m3-*.png               M3 inspection/golden/ending/PLAY-AGAIN screenshots
  .tmp/qa/m4-*.png               M4 title/game/end layout screenshots per DPR
  .tmp/qa/summary.json           combined per-browser summary

Usage:
  python tools/e2e_test.py --browsers chrome,edge
  python tools/e2e_test.py --browsers chrome,edge --m2 --build .tmp/qa/m2-snapshot.html
  python tools/e2e_test.py --browsers chrome,edge --m3 --build .tmp/qa/m3-snapshot.html
  python tools/e2e_test.py --browsers chrome,edge --m4 --build .tmp/qa/m4-snapshot.html
  python tools/e2e_test.py --browsers chrome --fps-seconds 2.5 --verbose
  python tools/e2e_test.py --browsers edge --build .tmp/build/world-m1.html
  python tools/e2e_test.py --browsers chrome --m4 --only m4five   # one M4 scenario

Exit code is 0 only when every executed check passes (skips are allowed and are
printed with their reason), 1 when a check fails or the harness itself errors.
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import math
import os
import platform
import re
import select
import shutil
import socket
import struct
import subprocess
import sys
import tempfile
import time
import traceback
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_BUILD = ROOT / "game" / "the-golden-wrapper.html"
DEFAULT_OUT = ROOT / ".tmp" / "qa"

VIEWPORT_WIDTH = 1280
VIEWPORT_HEIGHT = 720
MIN_FPS = 30.0

EXPECTED_FACTS = (
    ("F1", "date", "11 December"),
    ("F2", "venue", "Grand Theater, our school"),
    ("F3", "event", "Winter Concert"),
    ("F4", "theme", "Charlie and the Chocolate Factory"),
    ("F5", "tickets", "Tickets: ask the concert committee"),
)
EXPECTED_CREDITS = ("three.js r158", "The MIT License", "three.js authors")

BROWSER_CANDIDATES = {
    "chrome": (
        Path(os.environ.get("PROGRAMFILES", r"C:\Program Files")) / "Google" / "Chrome" / "Application" / "chrome.exe",
        Path(os.environ.get("PROGRAMFILES(X86)", r"C:\Program Files (x86)")) / "Google" / "Chrome" / "Application" / "chrome.exe",
        Path(os.environ.get("LOCALAPPDATA", "")) / "Google" / "Chrome" / "Application" / "chrome.exe",
    ),
    "edge": (
        Path(os.environ.get("PROGRAMFILES(X86)", r"C:\Program Files (x86)")) / "Microsoft" / "Edge" / "Application" / "msedge.exe",
        Path(os.environ.get("PROGRAMFILES", r"C:\Program Files")) / "Microsoft" / "Edge" / "Application" / "msedge.exe",
    ),
}

# Keyboard code -> (key, windows virtual key code) for CDP Input.dispatchKeyEvent.
KEYS = {
    "KeyW": ("w", 87),
    "KeyA": ("a", 65),
    "KeyS": ("s", 83),
    "KeyD": ("d", 68),
    "KeyQ": ("q", 81),
    "KeyE": ("e", 69),
    "KeyR": ("r", 82),
    "KeyF": ("f", 70),
    "Space": (" ", 32),
    "Escape": ("Escape", 27),
}

# Forces the documented pointer-lock failure path.  Injected with
# Page.addScriptToEvaluateOnNewDocument *before* the game scripts run, and only
# on ?qa=1 pages so a normal play session can never be affected.
FORCE_LOCK_FAILURE_JS = r"""
(() => {
  if (location.search.indexOf('qa=1') < 0) return;
  const forced = { calls: 0 };
  try { Object.defineProperty(window, '__qaForcedLock', { value: forced, configurable: true }); } catch (e) {}
  try {
    Element.prototype.requestPointerLock = function requestPointerLockQA() {
      forced.calls += 1;
      return Promise.reject(new DOMException('QA forced pointer-lock failure', 'NotSupportedError'));
    };
  } catch (e) {
    window.__qaPatchError = String(e && e.message ? e.message : e);
  }
})();
"""

# Harness-side probe helpers.  They are injected at runtime via Runtime.evaluate
# into ?qa=1 pages only and add no DOM nodes; the shipped game still owns the
# only test API (GW.app.qa, gated on ?qa=1 in src/boot.js).
HELPERS_JS = r"""
(() => {
  if (location.search.indexOf('qa=1') < 0) return false;
  const GW = window.GW || {};
  const q = (id) => document.getElementById(id);
  const text = (id) => { const n = q(id); return n ? (n.textContent || '').trim() : null; };
  const rect = (id) => {
    const n = q(id);
    if (!n) return null;
    const r = n.getBoundingClientRect();
    return [r.left, r.top, r.width, r.height];
  };
  const visible = (id) => {
    const n = q(id);
    if (!n) return null;
    const cs = getComputedStyle(n);
    const r = n.getBoundingClientRect();
    return {
      hidden: !!n.hidden, display: cs.display, visibility: cs.visibility,
      opacity: cs.opacity, rect: [r.left, r.top, r.width, r.height],
    };
  };
  window.__gwqa = {
    version: 1,
    player() {
      if (!GW.interaction || typeof GW.interaction.getPlayer !== 'function') return null;
      return GW.interaction.getPlayer();
    },
    camera() {
      const c = GW.world && GW.world.camera;
      if (!c) return null;
      return [c.position.x, c.position.y, c.position.z, c.rotation.x, c.rotation.y];
    },
    app() {
      const a = GW.app;
      if (!a) return null;
      const st = a.state;
      const clamp = (n) => Math.max(0, n);
      return {
        playing: !!a.playing, paused: !!a.paused, ended: !!a.ended,
        renderer: !!a.renderer, qa: !!a.qa,
        state: st ? {
          mode: st.mode,
          data: st.data ? {
            foil: st.data.foil, challenge: st.data.challenge,
            elapsedMs: st.data.elapsedMs, started: !!st.data.started,
            chocolatesRecycled: st.data.chocolatesRecycled,
            cratesOpened: st.data.cratesOpened,
            sugarRushMsLeft: st.data.sugarRushMsLeft,
            nodes: Array.isArray(st.data.nodes) ? st.data.nodes.slice() : [],
          } : null,
        } : null,
        hoverPrompt: GW.interaction && typeof GW.interaction.getPrompt === 'function' ? GW.interaction.getPrompt() : null,
        busy: GW.interaction && typeof GW.interaction.isBusy === 'function' ? GW.interaction.isBusy() : null,
      };
    },
    ui() {
      return {
        title: visible('title-screen'), hud: visible('hud'), end: visible('end-screen'),
        pause: visible('pause-screen'), webgl: visible('webgl-screen'),
        play: visible('btn-play'), demo: visible('btn-demo'), cont: visible('btn-continue'),
        playRect: rect('btn-play'), demoRect: rect('btn-demo'),
        againRect: rect('btn-again'), endRect: rect('end-screen'),
        titleName: text('title-name'), titleSubtitle: text('title-subtitle'),
        titleControls: text('title-controls'),
        hudFoil: text('hud-foil-value'), hudTime: text('hud-time-value'),
        hudChallenge: (text('hud-challenge-title') || '') + ' ' + (text('hud-challenge-progress') || ''),
        hudPrompt: text('hud-prompt'),
        toast: text('toast'),
        toastVisible: q('toast') ? q('toast').classList.contains('visible') : false,
        banner: text('hud-banner'),
      };
    },
    facts() {
      return {
        dom: {
          date: text('title-fact-date'), venue: text('title-fact-venue'),
          event: text('title-fact-event'), theme: text('title-fact-theme'),
          tickets: text('title-fact-tickets'),
        },
        copy: GW.COPY && GW.COPY.facts ? GW.COPY.facts : null,
      };
    },
    input() {
      const i = GW.input;
      if (!i) return null;
      return {
        locked: typeof i.isLocked === 'function' ? i.isLocked() : null,
        fallback: typeof i.isFallback === 'function' ? i.isFallback() : null,
        canControl: typeof i.canControl === 'function' ? i.canControl() : null,
        playing: typeof i.isPlaying === 'function' ? i.isPlaying() : null,
        hintShown: typeof i.getHintShown === 'function' ? i.getHintShown() : null,
        debugLog: Array.isArray(i.debugLog) ? i.debugLog.slice(-16) : [],
        pointerLockTag: document.pointerLockElement ? document.pointerLockElement.tagName : null,
      };
    },
    viewport() {
      const de = document.documentElement;
      const body = document.body;
      const canvas = q('game-canvas');
      const cr = canvas ? canvas.getBoundingClientRect() : null;
      return {
        inner: [window.innerWidth, window.innerHeight],
        dpr: window.devicePixelRatio,
        deClient: [de.clientWidth, de.clientHeight],
        deScroll: [de.scrollWidth, de.scrollHeight],
        bodyScroll: [body.scrollWidth, body.scrollHeight],
        scroll: [window.scrollX, window.scrollY],
        canvasRect: cr ? [cr.left, cr.top, cr.width, cr.height] : null,
        canvasSize: canvas ? [canvas.width, canvas.height] : null,
        overflow: [getComputedStyle(de).overflowX, getComputedStyle(de).overflowY],
      };
    },
    titleFit() {
      const screen = q('title-screen');
      const grid = document.querySelector('#title-screen .title-grid');
      const box = (n) => {
        if (!n) return null;
        const r = n.getBoundingClientRect();
        return [r.left, r.top, r.right, r.bottom];
      };
      return {
        screen: box(screen),
        screenScroll: screen ? [screen.scrollWidth, screen.scrollHeight] : null,
        screenClient: screen ? [screen.clientWidth, screen.clientHeight] : null,
        grid: box(grid),
      };
    },
    collision() {
      const W = GW.world || {};
      const c = W.camera;
      if (!c) return null;
      const p = c.position;
      const r = GW.TUNING.layout.player.radius;
      const m = 1e-3;
      let inside = null;
      (W.colliders || []).forEach((b, i) => {
        if (p.x > b.minX - r + m && p.x < b.maxX + r - m &&
            p.z > b.minZ - r + m && p.z < b.maxZ + r - m) inside = i;
      });
      const b = W.bounds;
      return {
        pos: [p.x, p.y, p.z], radius: r, colliders: (W.colliders || []).length,
        insideCollider: inside,
        bounds: b || null,
        inBounds: b ? (p.x >= b.minX - m && p.x <= b.maxX + m && p.z >= b.minZ - m && p.z <= b.maxZ + m) : null,
        eyeY: GW.TUNING.layout.player.eyeY,
      };
    },
    world() {
      const W = GW.world || {};
      const O = W.objects;
      const I = GW.interaction || {};
      const meshPos = (mesh) => {
        if (!mesh) return null;
        try {
          const v = new THREE.Vector3();
          mesh.getWorldPosition(v);
          return [v.x, v.y, v.z];
        } catch (e) {
          return null;
        }
      };
      const fnPos = (obj, name) => {
        if (!obj || typeof obj[name] !== 'function') return null;
        try {
          const p = obj[name]();
          return p ? [p.x, p.y, p.z] : null;
        } catch (e) {
          return null;
        }
      };
      const out = {
        objects: !!O, drag: !!W.drag, built: null,
        bounds: W.bounds || null, tableRect: null, tableTopY: W.tableTopY,
        zones: null, spawn: W.spawn || null, stations: W.stations || null,
        meshCount: -1, meshStats: null, interactables: -1, interactableTypes: [],
        fns: [], dragFns: [], dragActive: false, dragTarget: null, dragPlanePoint: null,
        crate: null, tray: null, press: null, bars: null, barStates: null,
        rig: null, interactionRig: null, interactionDebug: null, hit: null,
        prompt: null, busy: null, foil: null,
      };
      if (O) {
        out.built = typeof O.isBuilt === 'function' ? !!O.isBuilt() : null;
        out.fns = ['getInteractables', 'getCrate', 'getCrateLid', 'getTray', 'getBars', 'getPress',
                   'getCratePosition', 'getTrayPosition', 'getRigState', 'isBuilt', 'resetRig']
          .filter((f) => typeof O[f] === 'function');
        if (typeof O.getInteractables === 'function') {
          try {
            const list = O.getInteractables();
            out.interactables = Array.isArray(list) ? list.length : -1;
            out.interactableTypes = Array.isArray(list)
              ? list.map((m) => (m && m.userData ? String(m.userData.type || '') : '')).slice(0, 20) : [];
          } catch (e) {
            out.interactablesError = String(e && e.message ? e.message : e);
          }
        }
        out.crate = fnPos(O, 'getCratePosition') || meshPos(typeof O.getCrate === 'function' ? O.getCrate() : null);
        out.tray = fnPos(O, 'getTrayPosition') || meshPos(typeof O.getTray === 'function' ? O.getTray() : null);
        out.press = meshPos(typeof O.getPress === 'function' ? O.getPress() : null);
        if (typeof O.getBars === 'function') {
          try {
            const bars = O.getBars();
            out.bars = Array.isArray(bars) ? bars.map(meshPos) : null;
          } catch (e) { out.barsError = String(e); }
        }
        if (typeof O.getRigState === 'function') {
          try {
            out.rig = O.getRigState();
            out.barStates = out.rig.barStates;
            out.busy = out.rig.busy;
          } catch (e) { out.rigError = String(e); }
        }
      }
      if (typeof I.getRig === 'function') { try { out.interactionRig = I.getRig(); } catch (e) {} }
      if (typeof I.getDebug === 'function') { try { out.interactionDebug = I.getDebug(); } catch (e) {} }
      if (typeof I.getHit === 'function') { try { out.hit = I.getHit(); } catch (e) {} }
      if (typeof I.getPrompt === 'function') { try { out.prompt = I.getPrompt(); } catch (e) {} }
      if (typeof I.isBusy === 'function') { try { out.busy = !!I.isBusy(); } catch (e) {} }
      if (W.drag) {
        out.dragFns = ['begin', 'end', 'cancel', 'update', 'isDragging', 'getTarget', 'getPlanePoint']
          .filter((f) => typeof W.drag[f] === 'function');
        if (typeof W.drag.isDragging === 'function') out.dragActive = !!W.drag.isDragging();
        if (typeof W.drag.getTarget === 'function') out.dragTarget = meshPos(W.drag.getTarget());
        if (typeof W.drag.getPlanePoint === 'function') {
          try { const p = W.drag.getPlanePoint(); out.dragPlanePoint = p ? [p.x, p.z] : null; } catch (e) {}
        }
      }
      if (W.tableRect) {
        out.tableRect = { minX: W.tableRect.minX, maxX: W.tableRect.maxX, minZ: W.tableRect.minZ, maxZ: W.tableRect.maxZ };
      }
      if (W.zones) {
        out.zones = {};
        ['pallet', 'pry', 'tear', 'press'].forEach((name) => {
          const zone = W.zones[name];
          if (zone) out.zones[name] = { minX: zone.minX, maxX: zone.maxX, minZ: zone.minZ, maxZ: zone.maxZ };
        });
      }
      if (typeof W.getMeshStats === 'function') {
        try { out.meshStats = W.getMeshStats(); } catch (e) {}
      }
      if (W.scene) {
        let n = 0;
        W.scene.traverse((node) => { if (node.isMesh) n += 1; });
        out.meshCount = n;
      }
      return out;
    },
    cratePos() {
      const O = GW.world && GW.world.objects;
      if (!O || typeof O.getCratePosition !== 'function') return null;
      const p = O.getCratePosition();
      return p ? [p.x, p.y, p.z] : null;
    },
    trayPos() {
      const O = GW.world && GW.world.objects;
      if (!O || typeof O.getTrayPosition !== 'function') return null;
      const p = O.getTrayPosition();
      return p ? [p.x, p.y, p.z] : null;
    },
    bars() {
      const O = GW.world && GW.world.objects;
      if (!O || typeof O.getBars !== 'function') return null;
      try {
        const v = new THREE.Vector3();
        return O.getBars().map((mesh) => { mesh.getWorldPosition(v); return [v.x, v.y, v.z]; });
      } catch (e) { return null; }
    },
    rig() {
      const I = GW.interaction;
      return I && typeof I.getRig === 'function' ? I.getRig() : null;
    },
    prompt() {
      const I = GW.interaction;
      return I && typeof I.getPrompt === 'function' ? I.getPrompt() : null;
    },
    hit() {
      const I = GW.interaction;
      return I && typeof I.getHit === 'function' ? I.getHit() : null;
    },
    foil() {
      const a = GW.app;
      return a && a.state && a.state.data ? a.state.data.foil : null;
    },
    tableTopY() {
      return GW.world && typeof GW.world.tableTopY === 'number' ? GW.world.tableTopY : (GW.TUNING ? GW.TUNING.layout.table.topY : null);
    },
    aimAtPoint(x, y, z) {
      // Deterministic aiming that still exercises the real controller/raycast path:
      // inject one look delta through GW.input.consumeLook, run GW.interaction.update
      // once, then restore the original function.  Used for fallback-mode tests where
      // pixel-perfect synthetic mouse look is unavailable by design.
      const I = GW.interaction;
      const IN = GW.input;
      const cam = GW.world && GW.world.camera;
      if (!I || !cam || typeof I.update !== 'function' || typeof IN.consumeLook !== 'function') return null;
      const dx = x - cam.position.x;
      const dy = y - cam.position.y;
      const dz = z - cam.position.z;
      const horiz = Math.hypot(dx, dz);
      if (horiz < 1e-6) return null;
      const yaw = Math.atan2(-dx, -dz);
      const pitch = Math.atan2(dy, horiz);
      const player = I.getPlayer();
      const original = IN.consumeLook;
      const look = { yaw: yaw - player.yaw, pitch: pitch - player.pitch };
      IN.consumeLook = () => look;
      try {
        I.update(0.016);
      } finally {
        IN.consumeLook = original;
      }
      return { yaw, pitch, player: I.getPlayer() };
    },
    // ---- M2: tech board, economy state, Sugar Rush, save/demo helpers ------
    boardMap() {
      // nodeId -> {u, v, world:[x,y,z]} using the live board mesh + hitFromUV(),
      // so the harness never duplicates board layout numbers.
      const B = GW.world && GW.world.board;
      if (!B || typeof B.hitFromUV !== 'function' || typeof B.getInteractables !== 'function') return null;
      if (window.__gwqa._boardMap) return window.__gwqa._boardMap;
      const list = B.getInteractables();
      const tech = list && list[0];
      if (!tech || !tech.geometry) return null;
      const params = tech.geometry.parameters || {};
      const w = params.width || 2.4;
      const h = params.height || 1.6;
      const acc = {};
      for (let iu = 0; iu <= 240; iu += 1) {
        const u = iu / 240;
        for (let iv = 0; iv <= 240; iv += 1) {
          const v = iv / 240;
          let id = null;
          try { id = B.hitFromUV({ x: u, y: v }); } catch (e) { id = null; }
          if (!id) continue;
          const a = acc[id] || (acc[id] = { su: 0, sv: 0, n: 0 });
          a.su += u;
          a.sv += v;
          a.n += 1;
        }
      }
      const out = {};
      const v3 = new THREE.Vector3();
      for (const id of Object.keys(acc)) {
        const a = acc[id];
        const u = a.su / a.n;
        const v = a.sv / a.n;
        v3.set((u - 0.5) * w, (v - 0.5) * h, 0);
        tech.localToWorld(v3);
        out[id] = { u: u, v: v, world: [v3.x, v3.y, v3.z] };
      }
      window.__gwqa._boardMap = out;
      return out;
    },
    boardInfo() {
      const B = GW.world && GW.world.board;
      if (!B) return null;
      return {
        ready: true,
        hover: typeof B.getHover === 'function' ? B.getHover() : null,
        interactables: typeof B.getInteractables === 'function' ? B.getInteractables().length : -1,
        canHit: typeof B.hitFromUV === 'function',
        canPrompt: typeof B.promptFor === 'function',
      };
    },
    stateData() {
      const a = GW.app;
      if (!a || !a.state || !a.state.data) return null;
      return JSON.parse(JSON.stringify(a.state.data));
    },
    stateMode() {
      return GW.app && GW.app.state ? GW.app.state.mode : null;
    },
    stateEnded() {
      return !!(GW.app && GW.app.state && GW.app.state.ended);
    },
    patchState(patch) {
      const a = GW.app;
      if (!a || !a.state || !a.state.data || !patch) return false;
      Object.assign(a.state.data, patch);
      if (GW.world && GW.world.board && typeof GW.world.board.update === 'function') {
        try { GW.world.board.update(a.state); } catch (e) {}
      }
      return true;
    },
    nodeStatus(id) {
      const a = GW.app;
      if (!a || !a.state || !GW.core || typeof GW.core.nodeStatus !== 'function') return null;
      return GW.core.nodeStatus(a.state, id);
    },
    derivedInfo() {
      const a = GW.app;
      if (!a || !a.state || !GW.core || typeof GW.core.derived !== 'function') return null;
      const info = GW.core.derived(a.state);
      return {
        sugarActive: info.sugarActive,
        autoRate: info.autoRate,
        autoRateEffective: info.autoRateEffective,
        checkRate: info.checkRate,
        t1Unlocked: info.t1Unlocked,
        t2Unlocked: info.t2Unlocked,
        t3Unlocked: info.t3Unlocked,
        actionTimeMult: info.actionTimeMult,
        animTimeMult: info.animTimeMult,
        challenge: info.challenge,
        nodeCount: info.nodeCount,
        automationCount: info.automationCount,
        isInspecting: info.isInspecting,
        cratesPerSecond: info.cratesPerSecond,
      };
    },
    automationInfo() {
      // M2 world may expose automation visuals; probe a few optional APIs so the
      // harness can check scene changes when they exist and skip honestly when not.
      const O = GW.world && GW.world.objects;
      if (!O) return null;
      const out = { available: false, api: null, state: null, meshStats: null };
      if (typeof O.getAutomationState === 'function') {
        out.available = true;
        out.api = 'getAutomationState';
        try { out.state = O.getAutomationState(); } catch (e) { out.state = String(e); }
      } else if (typeof O.getMachineStates === 'function') {
        out.available = true;
        out.api = 'getMachineStates';
        try { out.state = O.getMachineStates(); } catch (e) { out.state = String(e); }
      } else if (typeof O.getRigState === 'function') {
        out.api = 'getRigState';
        try { out.state = O.getRigState(); } catch (e) { out.state = String(e); }
      }
      if (GW.world && typeof GW.world.getMeshStats === 'function') {
        try { out.meshStats = GW.world.getMeshStats(); } catch (e) {}
      }
      return out;
    },
    actionDuration(baseMs) {
      const a = GW.app;
      if (!a || !a.state || !GW.core || typeof GW.core.actionDuration !== 'function') return null;
      return GW.core.actionDuration(a.state, baseMs);
    },
    sugar() {
      const data = this.stateData();
      const derived = this.derivedInfo() || {};
      const node = document.getElementById('hud-sugar');
      const label = document.getElementById('hud-sugar-label');
      return {
        msLeft: data ? data.sugarRushMsLeft : null,
        active: !!derived.sugarActive,
        hudVisible: node ? !node.hidden : null,
        hudLabel: label ? (label.textContent || '').trim() : null,
      };
    },
    saveRaw() {
      try { return localStorage.getItem('golden-wrapper-save'); } catch (e) { return null; }
    },
    saveData() {
      if (!GW.core || !GW.core.save) return null;
      try { return GW.core.save.load(); } catch (e) { return null; }
    },
    saveHas() {
      if (!GW.core || !GW.core.save || typeof GW.core.save.has !== 'function') return null;
      try { return !!GW.core.save.has(); } catch (e) { return false; }
    },
    goldenPos() {
      const O = GW.world && GW.world.objects;
      if (!O || typeof O.getGolden !== 'function') return null;
      const g = O.getGolden();
      if (!g || !g.visible) return null;
      const v = new THREE.Vector3();
      g.getWorldPosition(v);
      return [v.x, v.y, v.z];
    },
    goldenState() {
      const O = GW.world && GW.world.objects;
      if (!O || typeof O.getGoldenState !== 'function') return null;
      return O.getGoldenState();
    },
    // ---- M3: inspection mode, golden visuals, ending fit -------------------
    goldenVisuals() {
      const W = GW.world || {};
      const O = W.objects || {};
      const out = {
        goldenVisible: false, goldenPos: null, goldenChildSprites: 0, glowSprites: 0,
        glowOpacity: null, beamMeshes: 0, beamVisible: false, beamPos: null, goldTypeObjects: 0,
      };
      const v = new THREE.Vector3();
      if (W.scene) {
        W.scene.traverse((node) => {
          if (!node.visible) return;
          const mat = node.material;
          if (node.userData && node.userData.type === 'golden') out.goldTypeObjects += 1;
          if (node.isSprite && mat && mat.color && typeof mat.color.getHex === 'function'
              && mat.color.getHex() === 0xffd76a) {
            out.glowSprites += 1;
            if (typeof mat.opacity === 'number') out.glowOpacity = mat.opacity;
          }
          if (node.isMesh && mat && mat.blending === THREE.AdditiveBlending && mat.color
              && typeof mat.color.getHex === 'function' && mat.color.getHex() === 0xffd76a) {
            out.beamMeshes += 1;
            node.getWorldPosition(v);
            out.beamPos = [v.x, v.y, v.z];
            out.beamVisible = true;
          }
        });
      }
      let golden = null;
      if (typeof O.getGolden === 'function') { try { golden = O.getGolden(); } catch (e) { golden = null; } }
      if (golden && golden.visible) {
        out.goldenVisible = true;
        golden.getWorldPosition(v);
        out.goldenPos = [v.x, v.y, v.z];
        let sprites = 0;
        golden.traverse((node) => { if (node.isSprite && node.visible) sprites += 1; });
        out.goldenChildSprites = sprites;
      }
      return out;
    },
    inspectionInfo() {
      const W = GW.world || {};
      const O = W.objects || {};
      const data = this.stateData();
      const state = GW.app && GW.app.state ? GW.app.state : null;
      const out = {
        challenge: data ? data.challenge : null,
        huntCrates: data ? data.huntCrates : null,
        huntGolden: data ? data.huntGolden : null,
        ended: this.stateEnded(),
        linePaused: null, worldInspection: null,
      };
      if (typeof O.getInspectionState === 'function') {
        try { out.worldInspection = O.getInspectionState(); } catch (e) { out.worldInspectionError = String(e); }
      } else if (typeof W.getInspectionState === 'function') {
        try { out.worldInspection = W.getInspectionState(); } catch (e) { out.worldInspectionError = String(e); }
      }
      // M3 world keeps the inspection/line visual state on world.refs.inspection
      // (lights dim + golden mix while the golden wrapper is on the line).
      if (!out.worldInspection && W.refs && W.refs.inspection) {
        const ref = W.refs.inspection;
        out.worldInspection = {
          source: 'world.refs.inspection',
          inspecting: !!ref.inspecting,
          goldenActive: !!ref.goldenActive,
          dim: typeof ref.dim === 'number' ? ref.dim : null,
          goldenMix: typeof ref.goldenMix === 'number' ? ref.goldenMix : null,
        };
      }
      if (typeof O.isLinePaused === 'function') {
        try { out.linePaused = !!O.isLinePaused(); } catch (e) {}
      } else if (typeof W.isLinePaused === 'function') {
        try { out.linePaused = !!W.isLinePaused(); } catch (e) {}
      }
      if (out.linePaused === null && state && typeof state.linePaused === 'boolean') {
        out.linePaused = state.linePaused;
      }
      out.golden = this.goldenVisuals();
      return out;
    },
    instrumentGolden() {
      window.__qaGolden = { objectSpawns: 0, coreSpawns: 0, claims: 0, claimOk: 0, spawnEvents: [], bursts: 0 };
      const O = GW.world && GW.world.objects;
      const FX = GW.world && GW.world.fx;
      if (FX && typeof FX.goldenBurst === 'function') {
        const origBurst = FX.goldenBurst;
        FX.goldenBurst = function () {
          window.__qaGolden.bursts += 1;
          return origBurst.apply(this, arguments);
        };
      }
      if (O && typeof O.spawnGolden === 'function') {
        const orig = O.spawnGolden;
        O.spawnGolden = function () {
          window.__qaGolden.objectSpawns += 1;
          return orig.apply(this, arguments);
        };
      }
      if (GW.core && typeof GW.core.spawnGolden === 'function') {
        const orig = GW.core.spawnGolden;
        GW.core.spawnGolden = function () {
          const result = orig.apply(this, arguments);
          if (result) window.__qaGolden.coreSpawns += 1;
          return result;
        };
      }
      if (GW.core && typeof GW.core.claimGolden === 'function') {
        const orig = GW.core.claimGolden;
        GW.core.claimGolden = function () {
          const result = orig.apply(this, arguments);
          window.__qaGolden.claims += 1;
          if (result && result.ok) window.__qaGolden.claimOk += 1;
          return result;
        };
      }
      if (GW.core && typeof GW.core.tick === 'function') {
        const tick0 = GW.core.tick;
        GW.core.tick = function (state, dt) {
          const out = tick0(state, dt);
          const arr = (out && out.length) ? out : (state && state.events);
          if (Array.isArray(arr)) {
            for (const event of arr) {
              if (event && event.type === 'goldenSpawn') {
                window.__qaGolden.spawnEvents.push({ restored: !!event.restored });
              }
            }
          }
          return out;
        };
      }
      return true;
    },
    goldenStats() {
      return window.__qaGolden || null;
    },
    endFit() {
      const de = document.documentElement;
      const body = document.body;
      const screen = document.getElementById('end-screen');
      const grid = document.querySelector('#end-screen .end-grid');
      const credits = document.getElementById('end-credits');
      const actions = document.getElementById('end-actions');
      const box = (node) => {
        if (!node) return null;
        const r = node.getBoundingClientRect();
        return [r.left, r.top, r.right, r.bottom];
      };
      return {
        inner: [window.innerWidth, window.innerHeight],
        deClient: [de.clientWidth, de.clientHeight],
        deScroll: [de.scrollWidth, de.scrollHeight],
        bodyScroll: [body.scrollWidth, body.scrollHeight],
        screenHidden: screen ? screen.hidden : null,
        screenScroll: screen ? [screen.scrollWidth, screen.scrollHeight] : null,
        screenClient: screen ? [screen.clientWidth, screen.clientHeight] : null,
        grid: box(grid),
        credits: box(credits),
        actions: box(actions),
      };
    },
    demoInfo() {
      const a = GW.app;
      const badge = document.getElementById('hud-demo-badge');
      const state = a && a.state ? a.state : null;
      return {
        mode: state ? state.mode : null,
        demoElapsedMs: state ? state.demoElapsedMs : null,
        goldenAfterMs: state ? state.goldenAfterMs : null,
        huntGolden: state ? state.data.huntGolden : null,
        badgeVisible: badge ? !badge.hidden : null,
        badgeText: badge ? (badge.textContent || '').trim() : null,
        ended: !!(state && state.ended),
      };
    },
    // ---- M4: layout / performance probes ----------------------------------
    layoutFit() {
      const de = document.documentElement;
      const body = document.body;
      const box = (node) => {
        if (!node) return null;
        const r = node.getBoundingClientRect();
        return [r.left, r.top, r.right, r.bottom];
      };
      const scroll = (node) => {
        if (!node) return null;
        return [node.scrollWidth, node.scrollHeight, node.clientWidth, node.clientHeight];
      };
      const canvas = document.getElementById('game-canvas');
      const title = document.getElementById('title-screen');
      const hud = document.getElementById('hud');
      const end = document.getElementById('end-screen');
      return {
        inner: [window.innerWidth, window.innerHeight],
        dpr: window.devicePixelRatio,
        deClient: [de.clientWidth, de.clientHeight],
        deScroll: [de.scrollWidth, de.scrollHeight],
        bodyScroll: [body.scrollWidth, body.scrollHeight],
        scrollXY: [window.scrollX, window.scrollY],
        canvasRect: box(canvas),
        canvasSize: canvas ? [canvas.width, canvas.height] : null,
        title: {
          hidden: title ? title.hidden : null, rect: box(title), scroll: scroll(title),
          grid: box(document.querySelector('#title-screen .title-grid')),
        },
        hud: { hidden: hud ? hud.hidden : null, rect: box(hud) },
        end: {
          hidden: end ? end.hidden : null, rect: box(end), scroll: scroll(end),
          grid: box(document.querySelector('#end-screen .end-grid')),
          credits: box(document.getElementById('end-credits')),
          actions: box(document.getElementById('end-actions')),
        },
      };
    },
    perfInfo() {
      const r = GW.app && GW.app.renderer;
      const info = r && r.info ? {
        calls: r.info.render.calls, triangles: r.info.render.triangles,
        points: r.info.render.points, lines: r.info.render.lines,
        geometries: r.info.memory.geometries, textures: r.info.memory.textures,
      } : null;
      let meshes = 0;
      if (GW.world && GW.world.scene) GW.world.scene.traverse((node) => { if (node.isMesh) meshes += 1; });
      const canvas = document.getElementById('game-canvas');
      const gl = r ? r.getContext() : null;
      return {
        pixelRatio: r ? r.getPixelRatio() : null,
        drawingBuffer: gl ? [gl.drawingBufferWidth, gl.drawingBufferHeight] : null,
        canvas: canvas ? [canvas.width, canvas.height] : null,
        render: info,
        meshCount: meshes,
        renderer: (function () {
          if (!gl) return null;
          const dbg = gl.getExtension('WEBGL_debug_renderer_info');
          return dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
        })(),
      };
    },
    endInfo() {
      const el = (id) => document.getElementById(id);
      const screen = el('end-screen');
      const text = (id) => { const n = el(id); return n ? (n.textContent || '').trim() : null; };
      return {
        visible: screen ? !screen.hidden : null,
        title: text('end-title'),
        time: text('end-time'),
        chocolates: text('end-chocolates'),
        crates: text('end-crates'),
        facts: {
          date: text('end-fact-date'), venue: text('end-fact-venue'), event: text('end-fact-event'),
          theme: text('end-fact-theme'), tickets: text('end-fact-tickets'),
        },
        credits: {
          design: text('credit-design'), aiTools: text('credit-ai-tools'), engine: text('credit-engine'),
          art: text('credit-art'), noCopyright: text('credit-no-copyright'), fonts: text('credit-fonts'),
        },
      };
    },
    domButtons() {
      return {
        total: document.querySelectorAll('button').length,
        hud: document.querySelectorAll('#hud button').length,
        title: document.querySelectorAll('#title-screen button').length,
      };
    },
    renderer() {
      const r = GW.app && GW.app.renderer;
      if (!r) return null;
      try {
        const gl = r.getContext();
        const dbg = gl.getExtension('WEBGL_debug_renderer_info');
        return {
          renderer: gl.getParameter(gl.RENDERER),
          vendor: gl.getParameter(gl.VENDOR),
          unmaskedRenderer: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : null,
          unmaskedVendor: dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : null,
          pixelRatio: r.getPixelRatio(),
          drawingBufferSize: [gl.drawingBufferWidth, gl.drawingBufferHeight],
          version: gl.getParameter(gl.VERSION),
        };
      } catch (e) {
        return { error: String(e && e.message ? e.message : e) };
      }
    },
    fps(ms) {
      return new Promise((resolve) => {
        const duration = Math.max(250, Number(ms) || 3000);
        const t0 = performance.now();
        let frames = 0;
        const tick = (now) => {
          frames += 1;
          const elapsed = now - t0;
          if (elapsed >= duration) {
            resolve({ frames: frames, elapsedMs: elapsed, fps: frames * 1000 / Math.max(1, elapsed) });
          } else {
            requestAnimationFrame(tick);
          }
        };
        requestAnimationFrame(tick);
      });
    },
    domFingerprint() {
      const root = q('game-root');
      const title = q('title-screen');
      return {
        rootChildren: root ? root.children.length : -1,
        bodyChildren: document.body ? document.body.children.length : -1,
        titleText: title ? (title.textContent || '').replace(/\s+/g, ' ').trim() : '',
        qaMarkers: document.querySelectorAll('[data-qa], [id^="qa-"], [class*="qa-"]').length,
      };
    },
  };
  return true;
})()
"""


# ---------------------------------------------------------------------------
# Minimal RFC 6455 WebSocket client (text frames; no extensions offered).
# ---------------------------------------------------------------------------
class WebSocket:
    def __init__(self, url: str, timeout: float = 30.0):
        parsed = urllib.parse.urlparse(url)
        host = parsed.hostname or "127.0.0.1"
        port = parsed.port or 80
        path = parsed.path + (("?" + parsed.query) if parsed.query else "")
        self.sock = socket.create_connection((host, port), timeout=timeout)
        key = base64.b64encode(os.urandom(16)).decode("ascii")
        request = (
            f"GET {path} HTTP/1.1\r\n"
            f"Host: {host}:{port}\r\n"
            "Upgrade: websocket\r\n"
            "Connection: Upgrade\r\n"
            f"Sec-WebSocket-Key: {key}\r\n"
            "Sec-WebSocket-Version: 13\r\n"
            "\r\n"
        )
        self.sock.sendall(request.encode("ascii"))
        buf = b""
        while b"\r\n\r\n" not in buf:
            chunk = self.sock.recv(4096)
            if not chunk:
                raise ConnectionError("websocket handshake: connection closed")
            buf += chunk
        head, self._buf = buf.split(b"\r\n\r\n", 1)
        status = head.split(b"\r\n", 1)[0].decode("latin-1")
        if "101" not in status:
            raise ConnectionError(f"websocket handshake failed: {status}")

    def _ensure(self, count: int, deadline: float) -> None:
        while len(self._buf) < count:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise TimeoutError("websocket read timed out")
            ready, _, _ = select.select([self.sock], [], [], min(remaining, 0.25))
            if not ready:
                continue
            chunk = self.sock.recv(1 << 20)
            if not chunk:
                raise ConnectionError("websocket closed by peer")
            self._buf += chunk

    def _recv_frame(self, deadline: float):
        self._ensure(2, deadline)
        b1, b2 = self._buf[0], self._buf[1]
        fin = bool(b1 & 0x80)
        opcode = b1 & 0x0F
        masked = bool(b2 & 0x80)
        length = b2 & 0x7F
        pos = 2
        if length == 126:
            self._ensure(pos + 2, deadline)
            length = struct.unpack("!H", self._buf[pos:pos + 2])[0]
            pos += 2
        elif length == 127:
            self._ensure(pos + 8, deadline)
            length = struct.unpack("!Q", self._buf[pos:pos + 8])[0]
            pos += 8
        if masked:
            self._ensure(pos + 4, deadline)
            mask = self._buf[pos:pos + 4]
            pos += 4
        else:
            mask = None
        self._ensure(pos + length, deadline)
        payload = self._buf[pos:pos + length]
        self._buf = self._buf[pos + length:]
        if mask:
            payload = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
        return fin, opcode, payload

    def send_text(self, text: str) -> None:
        payload = text.encode("utf-8")
        length = len(payload)
        header = bytearray([0x81])  # FIN + text frame
        mask = os.urandom(4)
        if length < 126:
            header.append(0x80 | length)
        elif length < 65536:
            header.append(0x80 | 126)
            header += struct.pack("!H", length)
        else:
            header.append(0x80 | 127)
            header += struct.pack("!Q", length)
        header += mask
        masked = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
        self.sock.sendall(bytes(header) + masked)

    def _send_pong(self, payload: bytes) -> None:
        length = len(payload)
        header = bytearray([0x8A])
        mask = os.urandom(4)
        header.append(0x80 | length)
        header += mask
        self.sock.sendall(bytes(header) + bytes(b ^ mask[i % 4] for i, b in enumerate(payload)))

    def recv_text(self, deadline: float):
        """Return the next complete text message, or None on timeout/close."""
        chunks: list[bytes] = []
        while True:
            try:
                fin, opcode, payload = self._recv_frame(deadline)
            except (TimeoutError, ConnectionError, OSError):
                return None
            if opcode == 0x8:  # close
                try:
                    self.sock.close()
                except OSError:
                    pass
                return None
            if opcode == 0x9:  # ping
                self._send_pong(payload)
                continue
            if opcode == 0xA:  # pong
                continue
            if opcode in (0x1, 0x2):
                chunks = [payload]
                if fin:
                    return b"".join(chunks).decode("utf-8")
                continue
            if opcode == 0x0:  # continuation
                chunks.append(payload)
                if fin:
                    return b"".join(chunks).decode("utf-8")
                continue
            raise ConnectionError(f"unexpected websocket opcode {opcode}")

    def close(self) -> None:
        try:
            self.sock.close()
        except OSError:
            pass


class CDP:
    """Blocking CDP client: one request at a time, async events are queued."""

    def __init__(self, ws: WebSocket):
        self.ws = ws
        self.next_id = 1
        self.events: list[dict] = []
        self.phase = "boot"
        self._responses: dict[int, dict] = {}

    def _store(self, message: dict) -> None:
        if "id" in message:
            self._responses[message["id"]] = message
        else:
            message["_phase"] = self.phase
            self.events.append(message)

    def call(self, method: str, params: dict | None = None, timeout: float = 30.0) -> dict:
        request_id = self.next_id
        self.next_id += 1
        self.ws.send_text(json.dumps({"id": request_id, "method": method, "params": params or {}}))
        deadline = time.monotonic() + timeout
        while True:
            if request_id in self._responses:
                message = self._responses.pop(request_id)
                if "error" in message:
                    raise RuntimeError(f"CDP {method} failed: {message['error']}")
                return message.get("result", {})
            raw = self.ws.recv_text(deadline)
            if raw is None:
                raise TimeoutError(f"CDP {method} timed out after {timeout:.0f}s")
            self._store(json.loads(raw))

    def pump(self, seconds: float) -> list[dict]:
        start = len(self.events)
        deadline = time.monotonic() + seconds
        while True:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                break
            raw = self.ws.recv_text(remaining)
            if raw is None:
                break
            self._store(json.loads(raw))
        return self.events[start:]

    def wait_event(self, method: str, timeout: float) -> dict | None:
        deadline = time.monotonic() + timeout
        while True:
            for index, message in enumerate(self.events):
                if message.get("method") == method:
                    return self.events.pop(index)
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                return None
            raw = self.ws.recv_text(remaining)
            if raw is None:
                continue
            self._store(json.loads(raw))

    def close(self) -> None:
        self.ws.close()


# ---------------------------------------------------------------------------
# Report / check bookkeeping
# ---------------------------------------------------------------------------
class ScenarioReport:
    def __init__(self, name: str):
        self.name = name
        self.url = ""
        self.checks: list[dict] = []
        self.fps: dict = {}
        self.screenshots: list[dict] = []
        self.console: dict = {}
        self.notes: list[str] = []
        self.environment: dict = {}

    def add(self, check_id: str, status: str, detail: str = "") -> str:
        if status not in ("pass", "fail", "skip"):
            raise ValueError(f"bad check status {status!r}")
        self.checks.append({"id": check_id, "status": status, "detail": _truncate(detail)})
        return status

    def check(self, condition: bool, check_id: str, ok_detail: str = "", fail_detail: str = "") -> str:
        if condition:
            return self.add(check_id, "pass", ok_detail)
        return self.add(check_id, "fail", fail_detail or ok_detail)

    def skip(self, check_id: str, reason: str) -> str:
        return self.add(check_id, "skip", reason)

    def to_dict(self) -> dict:
        return {
            "name": self.name,
            "url": self.url,
            "checks": self.checks,
            "fps": self.fps,
            "screenshots": self.screenshots,
            "console": self.console,
            "notes": self.notes,
            "environment": self.environment,
        }


def _truncate(value: object, limit: int = 2000) -> str:
    text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, default=str)
    return text if len(text) <= limit else text[: limit - 3] + "..."


def _summarize(scenarios: list[ScenarioReport]) -> dict:
    counts = {"pass": 0, "fail": 0, "skip": 0}
    failures = []
    skips = []
    for scenario in scenarios:
        for check in scenario.checks:
            counts[check["status"]] += 1
            if check["status"] == "fail":
                failures.append(f"{scenario.name}.{check['id']}: {check['detail']}")
            elif check["status"] == "skip":
                skips.append(f"{scenario.name}.{check['id']}: {check['detail']}")
    result = "PASS" if counts["fail"] == 0 else "FAIL"
    return {"counts": counts, "result": result, "failures": failures, "skips": skips}


# ---------------------------------------------------------------------------
# Event classification (page errors / warnings / network)
# ---------------------------------------------------------------------------
def _frame_location(stack: dict | None) -> str:
    frames = (stack or {}).get("callFrames") or []
    if not frames:
        return ""
    frame = frames[0]
    return f"{frame.get('url', '')}:{frame.get('lineNumber', '')}"


def _format_console_call(params: dict) -> dict:
    parts: list[str] = []
    for argument in params.get("args") or []:
        if "value" in argument:
            value = argument["value"]
            parts.append(value if isinstance(value, str) else json.dumps(value, ensure_ascii=False))
        elif "description" in argument:
            parts.append(str(argument["description"]))
        else:
            parts.append(str(argument.get("type")))
    return {
        "kind": "console",
        "type": params.get("type"),
        "text": " ".join(parts),
        "location": _frame_location(params.get("stackTrace")),
    }


def _format_exception(params: dict) -> dict:
    details = params.get("exceptionDetails") or {}
    exception = details.get("exception") or {}
    description = exception.get("description") or details.get("text") or "unknown exception"
    location = _frame_location(details.get("stackTrace"))
    if not location:
        location = f"{details.get('url', '')}:{details.get('lineNumber', '')}"
    return {"kind": "exception", "type": exception.get("className") or "exception", "text": description, "location": location}


def _format_log_entry(params: dict) -> dict:
    entry = params.get("entry") or {}
    return {
        "kind": "log",
        "level": entry.get("level"),
        "source": entry.get("source"),
        "text": entry.get("text"),
        "location": f"{entry.get('url', '')}:{entry.get('lineNumber', '')}",
    }


def _is_page_origin(item: dict) -> bool:
    location = str(item.get("location") or "")
    if not location:
        return True
    if location.startswith("file:") or ".html" in location:
        return True
    if location.startswith(("extensions::", "chrome-extension:", "devtools:")):
        return False
    return True


def classify_events(events: list[dict]) -> dict:
    """Split CDP events into page errors, page warnings, environment logs, network."""
    result = {"errors": [], "warnings": [], "environment": [], "network": []}
    for event in events:
        method = event.get("method")
        params = event.get("params") or {}
        if method == "Runtime.exceptionThrown":
            result["errors"].append(_format_exception(params))
        elif method == "Runtime.consoleAPICalled":
            item = _format_console_call(params)
            kind = item.get("type")
            if kind in ("error", "assert"):
                (result["errors"] if _is_page_origin(item) else result["environment"]).append(item)
            elif kind == "warning":
                (result["warnings"] if _is_page_origin(item) else result["environment"]).append(item)
        elif method == "Log.entryAdded":
            item = _format_log_entry(params)
            level = item.get("level")
            if level in ("error", "warning"):
                (result["warnings"] if level == "warning" else result["errors"]).append(item) if _is_page_origin(item) else result["environment"].append(item)
            else:
                result["environment"].append(item)
        elif method == "Network.requestWillBeSent":
            request = params.get("request") or {}
            result["network"].append({
                "url": request.get("url"),
                "type": params.get("type"),
                "method": request.get("method"),
            })
    return result


def add_console_checks(report: ScenarioReport, prefix: str, console: dict) -> None:
    errors = console.get("errors") or []
    warnings = console.get("warnings") or []
    if errors:
        report.add(f"{prefix}.console_errors", "fail",
                   f"{len(errors)} page error(s): " + " | ".join(_truncate(e.get("text", ""), 300) for e in errors[:4]))
    else:
        report.add(f"{prefix}.console_errors", "pass", "0 page errors")
    if warnings:
        report.add(f"{prefix}.console_warnings", "fail",
                   f"{len(warnings)} page warning(s): " + " | ".join(_truncate(w.get("text", ""), 300) for w in warnings[:4]))
    else:
        report.add(f"{prefix}.console_warnings", "pass", "0 page warnings")
    requests = console.get("network") or []
    violations = [r for r in requests if not (r.get("type") == "Document" and str(r.get("url", "")).startswith("file:"))]
    if violations:
        report.add(f"{prefix}.network", "fail",
                   f"{len(violations)} unexpected network request(s): " + " | ".join(str(v.get("url")) for v in violations[:4]))
    else:
        report.add(f"{prefix}.network", "pass", f"{len(requests)} request(s), document only")


# ---------------------------------------------------------------------------
# Browser launch / lifecycle
# ---------------------------------------------------------------------------
def http_json(url: str, method: str = "GET", timeout: float = 20.0):
    request = urllib.request.Request(url, method=method)
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return json.loads(response.read().decode("utf-8"))


class Browser:
    def __init__(self, name: str, executable: Path):
        self.name = name
        self.executable = executable
        self.profile = Path(tempfile.mkdtemp(prefix=f"gwqa-{name}-"))
        self.flags = [
            "--headless=new",
            "--remote-debugging-port=0",
            f"--user-data-dir={self.profile}",
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-background-networking",
            "--disable-component-update",
            "--disable-sync",
            "--disable-extensions",
            "--disable-default-apps",
            "--disable-popup-blocking",
            "--disable-hang-monitor",
            "--disable-prompt-on-repost",
            "--disable-client-side-phishing-detection",
            "--metrics-recording-only",
            "--safebrowsing-disable-auto-update",
            "--password-store=basic",
            "--use-mock-keychain",
            "--allow-file-access-from-files",
            "--hide-scrollbars",
            "--mute-audio",
            f"--window-size={VIEWPORT_WIDTH},{VIEWPORT_HEIGHT}",
            "--force-device-scale-factor=1",
            "about:blank",
        ]
        self._browser_ws_path = ""
        self.proc = subprocess.Popen(
            [str(executable), *self.flags],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            cwd=str(ROOT),
        )
        self.port = self._wait_for_port()
        self.base = f"http://127.0.0.1:{self.port}"
        self.browser_ws_path = self._browser_ws_path
        info = http_json(self.base + "/json/version")
        self.version_info = info
        self.version = info.get("Browser", "unknown")
        self.user_agent = info.get("User-Agent", "")
        self.created_targets: list[str] = []

    def _wait_for_port(self) -> int:
        port_file = self.profile / "DevToolsActivePort"
        deadline = time.monotonic() + 30
        while time.monotonic() < deadline:
            if self.proc.poll() is not None:
                raise RuntimeError(f"{self.name} exited during startup (code {self.proc.returncode})")
            if port_file.exists():
                try:
                    lines = port_file.read_text(encoding="utf-8").splitlines()
                    if lines and lines[0].strip():
                        self._browser_ws_path = lines[1].strip() if len(lines) > 1 else ""
                        return int(lines[0].strip())
                except (OSError, ValueError):
                    pass
            time.sleep(0.1)
        raise RuntimeError(f"{self.name} did not open a remote-debugging port within 30s")

    def new_target(self) -> dict:
        target = http_json(self.base + "/json/new?" + urllib.parse.quote("about:blank", safe=""), method="PUT")
        if not target.get("webSocketDebuggerUrl"):
            raise RuntimeError(f"{self.name}: /json/new returned no webSocketDebuggerUrl: {_truncate(target)}")
        self.created_targets.append(target.get("id", ""))
        return target

    def close_target(self, target_id: str) -> None:
        if not target_id:
            return
        try:
            http_json(f"{self.base}/json/close/{target_id}")
        except Exception:
            pass

    def close(self) -> None:
        try:
            if self.browser_ws_path:
                ws = WebSocket(f"ws://127.0.0.1:{self.port}{self.browser_ws_path}", timeout=5)
                cdp = CDP(ws)
                try:
                    cdp.call("Browser.close", timeout=5)
                except Exception:
                    pass
                finally:
                    cdp.close()
        except Exception:
            pass
        try:
            self.proc.wait(timeout=15)
        except subprocess.TimeoutExpired:
            self.proc.terminate()
            try:
                self.proc.wait(timeout=8)
            except subprocess.TimeoutExpired:
                self.proc.kill()
                self.proc.wait(timeout=8)
        for _ in range(10):
            try:
                shutil.rmtree(self.profile)
                break
            except FileNotFoundError:
                break
            except OSError:
                time.sleep(0.25)
        else:
            shutil.rmtree(self.profile, ignore_errors=True)


# ---------------------------------------------------------------------------
# Page session (one CDP page target)
# ---------------------------------------------------------------------------
class PageSession:
    def __init__(self, browser: Browser, name: str):
        self.browser = browser
        self.name = name
        self.target = browser.new_target()
        self.target_id = self.target.get("id", "")
        self.ws = WebSocket(self.target["webSocketDebuggerUrl"])
        self.cdp = CDP(self.ws)
        for domain in ("Page", "Runtime", "Log", "Network"):
            self.cdp.call(domain + ".enable", timeout=20)
        self.cdp.call("Page.bringToFront")
        self.set_metrics()
        self.cdp.call("Emulation.setFocusEmulationEnabled", {"enabled": True})
        self.mouse_x = float(VIEWPORT_WIDTH) / 2
        self.mouse_y = float(VIEWPORT_HEIGHT) / 2

    # -- generic helpers -------------------------------------------------
    def set_metrics(self, width: int = VIEWPORT_WIDTH, height: int = VIEWPORT_HEIGHT, dpr: float = 1.0) -> None:
        self.cdp.call(
            "Emulation.setDeviceMetricsOverride",
            {"width": width, "height": height, "deviceScaleFactor": dpr, "mobile": False},
        )

    def set_viewport(self, width: int, height: int, dpr: float) -> None:
        self.set_metrics(width=width, height=height, dpr=dpr)
        self.mouse_x = float(width) / 2
        self.mouse_y = float(height) / 2
        self.cdp.pump(0.05)

    def heap(self) -> dict:
        try:
            return self.cdp.call("Runtime.getHeapUsage", timeout=10)
        except Exception:
            return {}

    def bring_to_front(self) -> None:
        self.cdp.call("Page.bringToFront")
        self.cdp.call("Emulation.setFocusEmulationEnabled", {"enabled": True})

    def evaluate(self, expression: str, await_promise: bool = False, timeout: float = 30.0):
        result = self.cdp.call(
            "Runtime.evaluate",
            {"expression": expression, "awaitPromise": await_promise, "returnByValue": True, "userGesture": True},
            timeout=timeout,
        )
        if "exceptionDetails" in result:
            details = result["exceptionDetails"]
            text = details.get("text", "JavaScript exception")
            exception = (details.get("exception") or {}).get("description")
            raise RuntimeError(f"{text}{': ' + exception if exception else ''}")
        return result.get("result", {}).get("value")

    def pump(self, seconds: float) -> list[dict]:
        return self.cdp.pump(seconds)

    def wait_frames(self, seconds: float) -> dict:
        """Let the page render for `seconds` of wall clock.

        Headless-new only produces animation frames on demand (input, screenshot,
        or while a CDP Runtime.evaluate is pending), so a plain socket wait does
        NOT advance the game loop.  A pending page-side rAF wait does, which is
        what makes synthetic key/mouse holds behave like real play.  The number
        of frames actually produced is returned and reported by the FPS checks.
        """
        milliseconds = max(16, int(round(seconds * 1000)))
        try:
            result = self.evaluate(f"__gwqa.fps({milliseconds})", await_promise=True, timeout=120)
            return result or {}
        except Exception:
            return {}

    def wait_until(self, expression: str, timeout: float, poll: float = 0.05, description: str = "",
                   drive_frames: bool = False):
        deadline = time.monotonic() + timeout
        last_error = None
        while time.monotonic() < deadline:
            try:
                value = self.evaluate(expression)
                if value:
                    return value
            except Exception as exc:  # context destroyed while navigating
                last_error = exc
            if drive_frames:
                self.wait_frames(0.05)
            else:
                self.cdp.pump(poll)
        if description:
            raise TimeoutError(f"timeout waiting for {description}")
        return None

    def install_helpers(self) -> bool:
        try:
            return bool(self.evaluate(HELPERS_JS))
        except Exception:
            return False

    def navigate(self, url: str, timeout: float = 30.0) -> bool:
        self.url = url
        self.cdp.phase = "load"
        self.cdp.call("Page.navigate", {"url": url}, timeout=30)
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            try:
                state = self.evaluate("({readyState: document.readyState, hasGW: !!(window.GW && window.GW.app)})")
                if state and state.get("readyState") == "complete" and state.get("hasGW"):
                    return True
            except Exception:
                pass
            self.cdp.pump(0.05)
        return False

    def screenshot(self, path: Path) -> int:
        self.bring_to_front()
        result = self.cdp.call(
            "Page.captureScreenshot",
            {"format": "png", "fromSurface": True, "captureBeyondViewport": False},
            timeout=60,
        )
        data = base64.b64decode(result["data"])
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        return len(data)

    # -- input -----------------------------------------------------------
    def mouse_move(self, x: float, y: float, button: str = "none", buttons: int = 0) -> None:
        self.mouse_x, self.mouse_y = x, y
        self.cdp.call(
            "Input.dispatchMouseEvent",
            {"type": "mouseMoved", "x": x, "y": y, "button": button, "buttons": buttons},
        )

    def relative_mouse(self, dx: float, dy: float, button: str = "none", buttons: int = 0) -> None:
        self.mouse_move(self.mouse_x + dx, self.mouse_y + dy, button=button, buttons=buttons)

    def mouse_press(self, button: str = "left") -> None:
        buttons = {"left": 1, "right": 2, "middle": 4}.get(button, 1)
        self.cdp.call(
            "Input.dispatchMouseEvent",
            {"type": "mousePressed", "x": self.mouse_x, "y": self.mouse_y, "button": button, "buttons": buttons, "clickCount": 1},
        )

    def mouse_release(self, button: str = "left") -> None:
        self.cdp.call(
            "Input.dispatchMouseEvent",
            {"type": "mouseReleased", "x": self.mouse_x, "y": self.mouse_y, "button": button, "buttons": 0, "clickCount": 1},
        )

    def click(self, x: float, y: float, button: str = "left") -> None:
        self.mouse_move(x, y)
        self.mouse_press(button)
        self.mouse_release(button)

    def key_down(self, code: str) -> None:
        key, vk = KEYS[code]
        self.cdp.call(
            "Input.dispatchKeyEvent",
            {"type": "rawKeyDown", "code": code, "key": key, "windowsVirtualKeyCode": vk, "nativeVirtualKeyCode": vk},
        )

    def key_up(self, code: str) -> None:
        key, vk = KEYS[code]
        self.cdp.call(
            "Input.dispatchKeyEvent",
            {"type": "keyUp", "code": code, "key": key, "windowsVirtualKeyCode": vk, "nativeVirtualKeyCode": vk},
        )

    def hold_key(self, code: str, milliseconds: int) -> None:
        self.key_down(code)
        self.wait_frames(milliseconds / 1000.0)
        self.key_up(code)
        self.wait_frames(0.05)

    def close(self) -> None:
        try:
            self.cdp.close()
        finally:
            self.browser.close_target(getattr(self, "target_id", ""))


# ---------------------------------------------------------------------------
# Shared scenario utilities
# ---------------------------------------------------------------------------
def require_helper(value, name: str):
    if value is None:
        raise RuntimeError(f"page helper returned null for {name}")
    return value


def snapshot_player(page: PageSession) -> dict | None:
    return page.evaluate("__gwqa.player()")


def snapshot_app(page: PageSession) -> dict | None:
    return page.evaluate("__gwqa.app()")


def snapshot_input(page: PageSession) -> dict | None:
    return page.evaluate("__gwqa.input()")


def snapshot_ui(page: PageSession) -> dict | None:
    return page.evaluate("__gwqa.ui()")


def page_sensitivity(page: PageSession) -> float:
    return float(page.evaluate("GW.TUNING.layout.look.sensitivity"))


def page_pitch_limit(page: PageSession) -> float:
    degrees = float(page.evaluate("GW.TUNING.layout.look.pitchLimitDeg"))
    return math.radians(degrees)


def set_look(page: PageSession, target_yaw: float, target_pitch: float, tolerance: float = 0.012, attempts: int = 8,
             button: str = "none", buttons: int = 0) -> bool:
    """Drive the pointer-lock view to (yaw, pitch) using only synthetic mouse input."""
    sensitivity = page_sensitivity(page)
    for _ in range(attempts):
        player = snapshot_player(page)
        if not player:
            return False
        delta_yaw = math.atan2(math.sin(target_yaw - player["yaw"]), math.cos(target_yaw - player["yaw"]))
        delta_pitch = target_pitch - player["pitch"]
        if abs(delta_yaw) <= tolerance and abs(delta_pitch) <= tolerance:
            return True
        dx = -delta_yaw / sensitivity
        dy = -delta_pitch / sensitivity
        page.relative_mouse(dx, dy, button=button, buttons=buttons)
        page.wait_frames(0.06)
    player = snapshot_player(page)
    return bool(
        player
        and abs(math.atan2(math.sin(target_yaw - player["yaw"]), math.cos(target_yaw - player["yaw"]))) <= tolerance * 3
        and abs(target_pitch - player["pitch"]) <= tolerance * 3
    )


def aim_at(page: PageSession, target: list[float], tolerance: float = 0.012, attempts: int = 8) -> bool:
    """Rotate the first-person camera so the crosshair points at a world position."""
    camera = page.evaluate("__gwqa.camera()")
    if not camera:
        return False
    eye_x, eye_y, eye_z = camera[0], camera[1], camera[2]
    dx = target[0] - eye_x
    dy = target[1] - eye_y
    dz = target[2] - eye_z
    distance = math.sqrt(dx * dx + dy * dy + dz * dz)
    if distance < 1e-6:
        return False
    yaw = math.atan2(-dx, -dz)
    pitch = math.asin(max(-1.0, min(1.0, dy / distance)))
    return set_look(page, yaw, pitch, tolerance=tolerance, attempts=attempts)


def table_rect(page: PageSession) -> dict:
    world = page.evaluate("__gwqa.world()") or {}
    rect = world.get("tableRect")
    if rect:
        return rect
    # Fallback derived from the frozen tuning contract (table 5.6 x 1.1, inset 0.06).
    return {"minX": -2.74, "maxX": 2.74, "minZ": -0.49, "maxZ": 0.49}


def inside_rect(point: list[float] | None, rect: dict, eps: float = 0.03) -> bool:
    if not point:
        return False
    return (
        rect["minX"] - eps <= point[0] <= rect["maxX"] + eps
        and rect["minZ"] - eps <= point[2] <= rect["maxZ"] + eps
    )


# ---------------------------------------------------------------------------
# First-person helpers: aim with synthetic mouse, drive a right-button drag,
# and the keyboard-only equivalents for the fallback (no pointer lock) mode.
# ---------------------------------------------------------------------------
def page_table_top_y(page: PageSession) -> float:
    value = page.evaluate("__gwqa.tableTopY()")
    return float(value) if isinstance(value, (int, float)) else 0.95


def page_plane_point(page: PageSession, table_top_y: float) -> tuple[float, float] | None:
    """Where the current crosshair ray crosses the tabletop plane (x, z)."""
    player = snapshot_player(page)
    camera = page.evaluate("__gwqa.camera()")
    if not player or not camera:
        return None
    yaw, pitch = float(player["yaw"]), float(player["pitch"])
    cos_pitch = math.cos(pitch)
    forward = (-math.sin(yaw) * cos_pitch, math.sin(pitch), -math.cos(yaw) * cos_pitch)
    if abs(forward[1]) < 1e-4:
        return None
    t = (table_top_y - camera[1]) / forward[1]
    if t <= 0:
        return None
    return (camera[0] + forward[0] * t, camera[2] + forward[2] * t)


def look_at_plane_point(page: PageSession, x: float, z: float, table_top_y: float, button: str = "none", buttons: int = 0) -> bool:
    camera = page.evaluate("__gwqa.camera()")
    if not camera:
        return False
    dx, dy, dz = x - camera[0], table_top_y - camera[1], z - camera[2]
    distance = math.sqrt(dx * dx + dy * dy + dz * dz)
    if distance < 1e-6:
        return False
    yaw = math.atan2(-dx, -dz)
    pitch = math.asin(max(-1.0, min(1.0, dy / distance)))
    return set_look(page, yaw, pitch, button=button, buttons=buttons)


def drag_object_to(page: PageSession, position_expr: str, target_xz: tuple[float, float],
                   table_top_y: float, tolerance: float = 0.06, iterations: int = 10) -> tuple[list[float] | None, list[list[float]]]:
    """While a right-button drag is active, steer the crosshair plane point until the
    dragged object's XZ centre reaches target.  Returns (final position, samples)."""
    samples: list[list[float]] = []
    position = page.evaluate(position_expr)
    for _ in range(iterations):
        position = page.evaluate(position_expr)
        if not position:
            return position, samples
        samples.append([float(position[0]), float(position[1]), float(position[2])])
        error_x = target_xz[0] - position[0]
        error_z = target_xz[1] - position[2]
        if math.hypot(error_x, error_z) <= tolerance:
            break
        plane = page_plane_point(page, table_top_y)
        if plane is None:
            break
        look_at_plane_point(page, plane[0] + error_x, plane[1] + error_z, table_top_y,
                            button="right", buttons=2)
        page.wait_frames(0.08)
    final = page.evaluate(position_expr)
    if final:
        samples.append([float(final[0]), float(final[1]), float(final[2])])
    return final, samples


def update_action_state(page: PageSession) -> dict | None:
    return page.evaluate("__gwqa.rig()")


def aim_override(page: PageSession, target: list[float]) -> bool:
    """Deterministically aim at a world position.

    Uses the interaction-dev recommended hook: temporarily replace
    GW.input.consumeLook with the required yaw/pitch delta and run
    GW.interaction.update(0.016) once, so the real controller, raycast and drag
    update path execute.  No pixel steering, works in fallback mode too.
    """
    if not target:
        return False
    result = page.evaluate(
        f"__gwqa.aimAtPoint({float(target[0])}, {float(target[1])}, {float(target[2])})")
    page.wait_frames(0.08)
    return bool(result)


def path_drag_to(page: PageSession, position_expr: str, target_xz: tuple[float, float],
                 table_top_y: float, tolerance: float = 0.06, iterations: int = 12) -> tuple[list[float] | None, list[list[float]]]:
    """Steer an active drag towards target by aiming the real camera/update path.

    Works with pointer lock (trusted synthetic mouse look) and in fallback mode
    (deterministic consumeLook override) because the object follows the camera
    ray/tabletop plane intersection owned by src/world/drag.js.
    """
    samples: list[list[float]] = []
    for _ in range(iterations):
        position = page.evaluate(position_expr)
        if not position:
            return position, samples
        samples.append([float(position[0]), float(position[1]), float(position[2])])
        error_x = target_xz[0] - position[0]
        error_z = target_xz[1] - position[2]
        if math.hypot(error_x, error_z) <= tolerance:
            break
        plane = page_plane_point(page, table_top_y)
        if plane is None:
            break
        aim_override(page, [plane[0] + error_x, table_top_y, plane[1] + error_z])
        page.wait_frames(0.1)
    final = page.evaluate(position_expr)
    if final:
        samples.append([float(final[0]), float(final[1]), float(final[2])])
    return final, samples


def fallback_drag_to(page: PageSession, position_expr: str, target_xz: tuple[float, float],
                     table_top_y: float, tolerance: float = 0.08, iterations: int = 12) -> tuple[list[float] | None, list[list[float]]]:
    """Fallback-mode drag steering through the real update path (see aim_override)."""
    return path_drag_to(page, position_expr, target_xz, table_top_y,
                        tolerance=tolerance, iterations=iterations)



# ---------------------------------------------------------------------------
# Static file checks (independent of the browser)
# ---------------------------------------------------------------------------
def run_static_checks(build_path: Path) -> dict:
    checks: list[dict] = []

    def add(check_id: str, status: str, detail: str) -> None:
        checks.append({"id": check_id, "status": status, "detail": _truncate(detail)})

    info: dict = {"path": _relative(build_path), "exists": build_path.exists()}
    if not build_path.exists():
        add("file.exists", "fail", f"missing build file: {build_path}")
        return {"checks": checks, "info": info}
    data = build_path.read_bytes()
    info.update({"bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()})
    add("file.exists", "pass", f"{info['bytes']:,} bytes, sha256 {info['sha256'][:16]}...")
    add("file.size_budget", "pass" if len(data) <= 1_450_000 else "fail",
        f"{len(data):,} bytes (budget 1,450,000; v0.7.5 user-approved increase)")

    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError as exc:
        add("file.utf8", "fail", f"not valid UTF-8: {exc}")
        return {"checks": checks, "info": info}
    add("file.utf8", "pass", "valid UTF-8")

    lower = text.lower()
    first_script = lower.find("<script")
    last_close = lower.rfind("</script")
    if first_script < 0 or last_close < 0:
        add("file.single_inline_script", "fail", "no <script> element found")
        shell = text
    else:
        open_end = text.find(">", first_script) + 1
        # HTML shell = everything except the inline script body (the body would
        # otherwise pollute tag scans with JS string literals).
        shell = text[:open_end] + text[last_close:]
        script_opens = len(re.findall(r"<script\b", shell))
        script_closes = len(re.findall(r"</script\s*>", shell))
        opening_tag = text[first_script:open_end]
        has_src = bool(re.search(r"\bsrc\s*=", opening_tag, re.I))
        ok = script_opens == 1 and script_closes == 1 and not has_src
        add("file.single_inline_script", "pass" if ok else "fail",
            f"script tags={script_opens}/{script_closes}, src attr={has_src}")
        add("file.no_external_script", "pass" if not has_src else "fail",
            "no <script src=...>" if not has_src else f"opening tag has src: {opening_tag}")
        add("file.single_closing_script", "pass" if lower.count("</script") == 1 else "fail",
            f"closing </script> count={lower.count('</script')}")

    external_tags = re.findall(r"<(?:link|img|iframe|source|audio|video|object|embed)\b[^>]*(?:href|src)\s*=\s*['\"]?http", shell, re.I)
    add("file.no_external_tags", "pass" if not external_tags else "fail",
        "no external link/img/iframe/audio/video tags" if not external_tags else f"{len(external_tags)} external tag(s)")

    missing_facts = [f"{fid}:{value}" for fid, _key, value in EXPECTED_FACTS if value not in text]
    add("file.required_facts", "pass" if not missing_facts else "fail",
        "F1-F5 present verbatim" if not missing_facts else "missing: " + ", ".join(missing_facts))

    missing_credits = [token for token in EXPECTED_CREDITS if token not in text]
    add("file.credits", "pass" if not missing_credits else "fail",
        "three.js r158 + MIT licence text present" if not missing_credits else "missing: " + ", ".join(missing_credits))

    add("file.title_tag", "pass" if "<title>The Golden Wrapper" in text else "fail",
        "document title tag present" if "<title>The Golden Wrapper" in text else "missing title tag")

    qa_gated = "qa=1" in text and "GW.app.qa" in text
    add("file.qa_gate", "pass" if qa_gated else "fail",
        "?qa=1 helper gate present in build" if qa_gated else "no ?qa=1 helper gate found")

    # The game/ directory must stay a single deliverable (checked even when an
    # alternate .tmp/build file is under test, which is how M1 is verified).
    game_dir = ROOT / "game"
    html_files = sorted(p.name for p in game_dir.glob("*.html")) if game_dir.exists() else []
    expected_game = ["the-golden-wrapper.html"]
    add("file.single_html", "pass" if html_files == expected_game else "fail",
        f"game/ contains exactly {expected_game[0]}" if html_files == expected_game else f"game/ html files: {html_files}")

    return {"checks": checks, "info": info}


# ---------------------------------------------------------------------------
# Scenario: normal qa=1 run
# ---------------------------------------------------------------------------
def run_normal_scenario(browser: Browser, build_uri: str, fps_seconds: float, out_dir: Path) -> ScenarioReport:
    report = ScenarioReport("normal")
    report.url = build_uri + "?qa=1"
    page = PageSession(browser, "normal")
    event_start = len(page.cdp.events)
    try:
        page.cdp.phase = "load"
        loaded = page.navigate(report.url)
        report.add("page.load", "pass" if loaded else "fail",
                   "document complete and GW.app present" if loaded else "load/ready timeout (document.readyState or GW.app)")
        if not loaded:
            return report
        if not page.install_helpers():
            report.add("page.helpers", "fail", "could not install ?qa=1 harness helpers")
            return report
        report.add("page.helpers", "pass", "harness helpers installed on ?qa=1 page")
        page.bring_to_front()
        page.pump(0.4)

        app = snapshot_app(page) or {}
        input_state = snapshot_input(page) or {}
        ui = snapshot_ui(page) or {}
        viewport = page.evaluate("__gwqa.viewport()") or {}
        fit = page.evaluate("__gwqa.titleFit()") or {}
        facts = page.evaluate("__gwqa.facts()") or {}
        renderer = page.evaluate("__gwqa.renderer()")

        report.environment = {"renderer": renderer, "gui_url": report.url}
        report.add("page.game_ready", "pass" if app.get("renderer") else "fail",
                   "GW.app renderer created" if app.get("renderer") else "GW.app.renderer is null")
        report.add("page.webgl_screen_hidden", "pass" if (ui.get("webgl") or {}).get("hidden") else "fail",
                   "no WebGL failure overlay" if (ui.get("webgl") or {}).get("hidden") else "webgl-screen visible: WebGL unavailable")
        report.check(bool(app.get("qa")), "page.qa_gate_exposed",
                     "GW.app.qa exposed on ?qa=1 page", "GW.app.qa missing on ?qa=1 page")
        report.add("page.title_tag", "pass" if "The Golden Wrapper" in str(page.evaluate("document.title")) else "fail",
                   f"document.title={page.evaluate('document.title')!r}")
        report.add("page.ready_state", "pass" if page.evaluate("document.readyState") == "complete" else "fail",
                   f"readyState={page.evaluate('document.readyState')}")

        # -- viewport / no scrollbars -----------------------------------
        inner = viewport.get("inner") or [0, 0]
        de_client = viewport.get("deClient") or [0, 0]
        de_scroll = viewport.get("deScroll") or [0, 0]
        body_scroll = viewport.get("bodyScroll") or [0, 0]
        canvas_rect = viewport.get("canvasRect") or [0, 0, 0, 0]
        viewport_ok = inner == [VIEWPORT_WIDTH, VIEWPORT_HEIGHT]
        report.add("viewport.emulated_1280x720", "pass" if viewport_ok else "fail",
                   f"innerWidth/Height={inner}, devicePixelRatio={viewport.get('dpr')}")
        no_scroll = de_scroll == de_client and body_scroll[0] <= inner[0] and body_scroll[1] <= inner[1]
        report.add("viewport.no_scrollbars", "pass" if no_scroll else "fail",
                   f"documentElement client={de_client} scroll={de_scroll}, body scroll={body_scroll}, scrollX/Y={viewport.get('scroll')}")
        canvas_ok = (
            abs(canvas_rect[0]) < 0.5 and abs(canvas_rect[1]) < 0.5
            and abs(canvas_rect[2] - VIEWPORT_WIDTH) < 0.5 and abs(canvas_rect[3] - VIEWPORT_HEIGHT) < 0.5
        )
        report.add("viewport.canvas_fills_window", "pass" if canvas_ok else "fail",
                   f"canvas rect={canvas_rect}, drawing buffer={viewport.get('canvasSize')}")

        screen = fit.get("screen") or [0, 0, 0, 0]
        grid = fit.get("grid")
        screen_scroll = fit.get("screenScroll") or [0, 0]
        screen_client = fit.get("screenClient") or [0, 0]
        title_fits = (
            screen[0] <= 0.5 and screen[1] <= 0.5
            and screen[2] >= VIEWPORT_WIDTH - 0.5 and screen[3] >= VIEWPORT_HEIGHT - 0.5
            and screen_scroll[0] <= screen_client[0] + 1 and screen_scroll[1] <= screen_client[1] + 1
            and (grid is None or (grid[0] >= -0.5 and grid[1] >= -0.5 and grid[2] <= VIEWPORT_WIDTH + 0.5 and grid[3] <= VIEWPORT_HEIGHT + 0.5))
        )
        report.add("viewport.title_fits", "pass" if title_fits else "fail",
                   f"title-screen scroll={screen_scroll} client={screen_client}, title-grid={grid}")
        report.screenshots.append({**_save_shot(page, out_dir / f"title-{browser.name}.png", report), "label": "title"})

        # -- title screen facts / menu -----------------------------------
        report.add("title.visible", "pass" if not (ui.get("title") or {}).get("hidden") else "fail",
                   "title overlay visible")
        name = ui.get("titleName") or ""
        report.check(name == "THE GOLDEN WRAPPER", "title.name", f"title name={name!r}",
                     f"unexpected title name {name!r}")
        subtitle = ui.get("titleSubtitle") or ""
        report.check("Winter Concert" in subtitle, "title.subtitle",
                     f"subtitle={subtitle!r}", f"subtitle missing 'Winter Concert': {subtitle!r}")
        dom_facts = facts.get("dom") or {}
        copy_facts = facts.get("copy") or {}
        bad_dom = []
        for fact_id, key, value in EXPECTED_FACTS:
            actual = dom_facts.get(key)
            if actual != value:
                bad_dom.append(f"{fact_id} expected {value!r} got {actual!r}")
        report.add("title.facts_dom", "pass" if not bad_dom else "fail",
                   "F1-F5 rendered verbatim in title DOM" if not bad_dom else " | ".join(bad_dom))
        bad_copy = []
        for fact_id, key, value in EXPECTED_FACTS:
            actual = copy_facts.get(key) if isinstance(copy_facts, dict) else None
            if actual != value:
                bad_copy.append(f"{fact_id} copy={actual!r}")
        report.add("title.facts_copy", "pass" if not bad_copy else "fail",
                   "GW.COPY.facts matches F1-F5" if not bad_copy else " | ".join(bad_copy))
        play_rect = ui.get("playRect")
        report.add("title.play_button", "pass" if play_rect and (ui.get("play") or {}).get("hidden") is False else "fail",
                   f"PLAY rect={play_rect}")
        report.add("title.demo_button", "pass" if ui.get("demoRect") and (ui.get("demo") or {}).get("hidden") is False else "fail",
                   f"DEMO rect={ui.get('demoRect')}")
        continue_hidden = bool((ui.get("cont") or {}).get("hidden"))
        report.add("title.continue_hidden_without_save", "pass" if continue_hidden else "fail",
                   "CONTINUE hidden (fresh profile, no save)" if continue_hidden else "CONTINUE visible without a save")
        report.add("title.hud_hidden", "pass" if (ui.get("hud") or {}).get("hidden") else "fail",
                   "in-game HUD hidden on title screen")
        controls = ui.get("titleControls") or ""
        report.check("WASD" in controls and "Mouse" in controls, "title.controls",
                     f"controls={controls!r}", f"control hint missing WASD/Mouse: {controls!r}")
        title_fingerprint = page.evaluate("__gwqa.domFingerprint()") or {}
        report.environment["titleFingerprint"] = title_fingerprint

        # -- FPS on title screen -----------------------------------------
        report.fps["title"] = _measure_fps(page, fps_seconds)
        _add_fps_check(report, "fps.title", report.fps["title"], "title screen (idle menu, scene still rendered)")

        # -- PLAY click + pointer lock -----------------------------------
        page.cdp.phase = "play"
        page.bring_to_front()
        if play_rect:
            clicked_detail = _click_center(page, play_rect)
            report.add("play.click", "pass", clicked_detail)
        else:
            report.add("play.click", "fail", "PLAY button rect unavailable")
        entered = page.wait_until("!!(window.GW && GW.app && GW.app.playing)", 8, description="GW.app.playing")
        lock = page.wait_until(
            "(() => { const i = __gwqa.input(); return i && (i.locked || i.fallback) ? i : null; })()",
            8, description="pointer lock or fallback",
        )
        ui_after = snapshot_ui(page) or {}
        input_after = lock or snapshot_input(page) or {}
        report.add("play.enters_game", "pass" if entered else "fail",
                   "playing=true" if entered else "GW.app.playing never became true after PLAY")
        report.add("play.title_hidden", "pass" if (ui_after.get("title") or {}).get("hidden") else "fail",
                   "title overlay hidden after PLAY")
        report.add("play.hud_visible", "pass" if not (ui_after.get("hud") or {}).get("hidden") else "fail",
                   "HUD visible after PLAY")
        report.add("play.pause_hidden", "pass" if (ui_after.get("pause") or {}).get("hidden") else "fail",
                   "pause overlay hidden")
        report.add("play.hud_initial_foil", "pass" if ui_after.get("hudFoil") == "0" else "fail",
                   f"HUD FOIL={ui_after.get('hudFoil')!r} (expected '0')")
        time_text = ui_after.get("hudTime") or ""
        report.add("play.hud_initial_time", "pass" if re.fullmatch(r"0:0\d", time_text) else "fail",
                   f"HUD TIME={time_text!r}")
        report.add("play.hud_challenge", "pass" if "CHALLENGE 1/3" in (ui_after.get("hudChallenge") or "") else "fail",
                   f"HUD challenge={ui_after.get('hudChallenge')!r}")

        locked = bool(input_after.get("locked"))
        fallback = bool(input_after.get("fallback"))
        lock_element = str(input_after.get("pointerLockTag") or "")
        lock_detail = json.dumps(input_after)
        if not locked:
            console_so_far = classify_events(page.cdp.events[event_start:])
            error_text = " | ".join(e.get("text", "") for e in console_so_far.get("errors", [])[:3])
            lock_detail = (json.dumps(input_after) + (f" | errors: {error_text}" if error_text else "")).strip()
        report.add("play.pointer_lock", "pass" if locked else "fail",
                   lock_detail if locked else f"pointer lock NOT acquired. {lock_detail}")
        report.add("play.pointer_lock_target",
                   "pass" if (not locked or lock_element in ("CANVAS", "BODY")) else "fail",
                   f"pointerLockElement={lock_element or 'none'} (the game may lock BODY or the #game-canvas CANVAS)")
        report.add("play.fallback_not_triggered", "pass" if not fallback or locked else "fail",
                   "pointer lock path used" if locked else f"unexpected fallback mode: {lock_detail}")
        page.wait_frames(0.5)
        report.screenshots.append({**_save_shot(page, out_dir / f"play-{browser.name}.png", report), "label": "play"})
        page.pump(0.2)
        if locked:
            # src/input.js skips the first mousemove after a lock change (it is a
            # synthetic jump from wherever the cursor was).  Consume it here with a
            # zero-delta move so the mouse-look assertions below are deterministic.
            page.relative_mouse(0, 0)
            page.wait_frames(0.05)

        # -- synthetic mouse look / pitch clamp (only meaningful when locked)
        can_control = bool(input_after.get("canControl"))
        sensitivity = page_sensitivity(page)
        limit = page_pitch_limit(page)
        base_yaw, base_pitch = math.pi, -0.08
        if locked:
            page.cdp.phase = "look"
            if set_look(page, base_yaw, base_pitch):
                before = snapshot_player(page) or {}
                page.relative_mouse(200, 80)
                page.wait_frames(0.12)
                after = snapshot_player(page) or {}
                got_yaw = math.atan2(math.sin((after.get("yaw", 0)) - (before.get("yaw", 0))),
                                     math.cos((after.get("yaw", 0)) - (before.get("yaw", 0))))
                got_pitch = after.get("pitch", 0) - before.get("pitch", 0)
                want_yaw = -200 * sensitivity
                want_pitch = -80 * sensitivity
                yaw_ok = abs(got_yaw - want_yaw) <= 0.015
                pitch_ok = abs(got_pitch - want_pitch) <= 0.015
                report.add("input.mouse_look_yaw", "pass" if yaw_ok else "fail",
                           f"200px right -> dyaw={got_yaw:.5f} rad (expected {want_yaw:.5f}, sensitivity={sensitivity})")
                report.add("input.mouse_look_pitch", "pass" if pitch_ok else "fail",
                           f"80px down -> dpitch={got_pitch:.5f} rad (expected {want_pitch:.5f})")
                # input.js clamps each look delta to +/-pitchLimit, so drive several
                # large moves and confirm the accumulated pitch stops at the limit.
                for _ in range(3):
                    page.relative_mouse(0, 6000)
                    page.wait_frames(0.05)
                over = (snapshot_player(page) or {}).get("pitch", 0)
                for _ in range(3):
                    page.relative_mouse(0, -6000)
                    page.wait_frames(0.05)
                under = (snapshot_player(page) or {}).get("pitch", 0)
                limit_ok = abs(over + limit) <= 0.02 and abs(under - limit) <= 0.02
                report.add("input.pitch_clamped_80deg", "pass" if limit_ok else "fail",
                           f"pitch after 3x+6000px={over:.4f}, after 3x-6000px={under:.4f}, limit=+/-{limit:.4f} rad")
                set_look(page, base_yaw, base_pitch)
            else:
                report.add("input.mouse_look_yaw", "fail", "could not drive view to reference orientation with synthetic mouse input")
                report.add("input.mouse_look_pitch", "fail", "could not drive view to reference orientation with synthetic mouse input")
                report.add("input.pitch_clamped_80deg", "skip", "not attempted: view could not be controlled")
        else:
            for check_id in ("input.mouse_look_yaw", "input.mouse_look_pitch", "input.pitch_clamped_80deg"):
                report.skip(check_id, f"pointer lock unavailable; mouse look not testable (fallback={fallback})")

        # -- WASD movement / collision / bounds / no jump ------------------
        if can_control:
            page.cdp.phase = "move"
            set_look(page, math.pi, -0.08) if locked else None
            camera_before = page.evaluate("__gwqa.camera()")
            player_before = snapshot_player(page) or {}
            page.hold_key("KeyW", 500)
            player_after = snapshot_player(page) or {}
            camera_after = page.evaluate("__gwqa.camera()")
            dx = player_after.get("x", 0) - player_before.get("x", 0)
            dz = player_after.get("z", 0) - player_before.get("z", 0)
            distance = math.hypot(dx, dz)
            speed = float(page.evaluate("GW.TUNING.layout.player.speed"))
            expected = speed * 0.5
            moved_ok = 0.20 <= distance <= expected * 2.0 + 0.6
            report.add("input.wasd_moves", "pass" if moved_ok else "fail",
                       f"W 500ms moved {distance:.2f}m (speed {speed} m/s, expected ~{expected:.2f}m), pos=({player_after.get('x'):.2f},{player_after.get('z'):.2f})")
            collision = page.evaluate("__gwqa.collision()") or {}
            report.add("input.not_inside_colliders", "pass" if collision.get("insideCollider") is None else "fail",
                       f"insideCollider={collision.get('insideCollider')}, pos={collision.get('pos')}, colliders={collision.get('colliders')}")
            in_bounds = collision.get("inBounds")
            report.add("input.in_room_bounds", "pass" if in_bounds else "fail",
                       f"bounds={collision.get('bounds')}, pos={collision.get('pos')}")
            eye_y = float(page.evaluate("GW.TUNING.layout.player.eyeY"))
            camera_y = float(camera_before[1]) if camera_before else -1
            report.add("input.eye_height_fixed", "pass" if abs(camera_y - eye_y) <= 1e-4 else "fail",
                       f"camera.y={camera_y} (eyeY={eye_y} m)")
            page.hold_key("Space", 350)
            jump_camera = page.evaluate("__gwqa.camera()")
            report.add("input.no_jump", "pass" if jump_camera and abs(float(jump_camera[1]) - eye_y) <= 1e-4 else "fail",
                       f"camera.y after Space={jump_camera[1] if jump_camera else None}")
            page.hold_key("KeyD", 2400)
            bounds_player = snapshot_player(page) or {}
            bounds = (page.evaluate("__gwqa.world()") or {}).get("bounds") or {}
            limit_x = max(abs(bounds.get("minX", 0)), abs(bounds.get("maxX", 0)))
            bounded = abs(bounds_player.get("x", 0)) <= limit_x + 0.02
            reached = abs(abs(bounds_player.get("x", 0)) - limit_x) <= 0.3
            report.add("input.bounds_clamp", "pass" if bounded and reached else "fail",
                       f"D 2400ms -> x={bounds_player.get('x'):.3f}, room clamp |x|={limit_x:.3f}, bounded={bounded}, reached={reached}")
            report.add("input.eye_height_after_moves", "pass" if abs(float((page.evaluate('__gwqa.camera()') or [0, -1])[1]) - eye_y) <= 1e-4 else "fail",
                       "camera stays at fixed eye height while walking")
            context = page.evaluate(
                "(() => { const e = new MouseEvent('contextmenu', {bubbles: true, cancelable: true});"
                " const notPrevented = document.body.dispatchEvent(e);"
                " return {defaultPrevented: e.defaultPrevented, notPrevented: notPrevented}; })()"
            ) or {}
            report.add("input.contextmenu_prevented", "pass" if context.get("defaultPrevented") else "fail",
                       f"contextmenu defaultPrevented={context.get('defaultPrevented')}")
            # Restore a known position/orientation for the remaining checks.
            if locked:
                set_look(page, math.pi, -0.08)
        else:
            for check_id in ("input.wasd_moves", "input.not_inside_colliders", "input.in_room_bounds",
                             "input.eye_height_fixed", "input.no_jump", "input.bounds_clamp",
                             "input.eye_height_after_moves", "input.contextmenu_prevented"):
                report.skip(check_id, "player cannot move: neither pointer lock nor fallback active")

        # -- FPS in game --------------------------------------------------
        report.fps["play"] = _measure_fps(page, fps_seconds)
        _add_fps_check(report, "fps.play", report.fps["play"], "in-game (first-person view)")

        # -- world readiness / drag / six-action flow ----------------------
        page.cdp.phase = "world"
        world = page.evaluate("__gwqa.world()") or {}
        mesh_count = world.get("meshCount", -1)
        report.add("world.mesh_budget", "pass" if 0 <= mesh_count <= 120 else "fail",
                   f"scene mesh count={mesh_count} (GDD budget <=120); stats={_truncate(world.get('meshStats'))}")
        _run_integrated_world_checks(report, page, browser, out_dir)

        # -- lock-loss pause handshake (Esc equivalent, standards section 8A) --
        if locked:
            page.cdp.phase = "pause"
            try:
                page.evaluate("(() => { if (document.pointerLockElement) { document.exitPointerLock(); return true; }"
                              " return false; })()")
                paused = page.wait_until("!!(window.GW && GW.app && GW.app.paused)", 4, drive_frames=True)
                pause_ui = snapshot_ui(page) or {}
                pause_visible = not (pause_ui.get("pause") or {}).get("hidden")
                report.add("pause.lock_loss_overlay",
                           "pass" if paused and pause_visible else "fail",
                           f"document.exitPointerLock() -> paused={paused}, pauseOverlayVisible={pause_visible}")
                if paused and pause_visible and (pause_ui.get("pause") or {}).get("rect"):
                    page.bring_to_front()
                    _click_center(page, (pause_ui.get("pause") or {}).get("rect"))
                    resumed = page.wait_until("!!(window.GW && GW.app && !GW.app.paused)", 6, drive_frames=True)
                    # Lock re-acquisition is asynchronous; give the browser the full
                    # gesture -> request -> pointerlockchange round trip.
                    lock_state = None
                    if resumed:
                        lock_state = page.wait_until(
                            "(() => { const s = GW.input.getLockState ? GW.input.getLockState() : null;"
                            " return s && (s.locked || s.fallback) ? s : null; })()",
                            5, drive_frames=True)
                    report.add("pause.resume_click",
                               "pass" if resumed and lock_state else "fail",
                               f"click pause overlay -> resumed={bool(resumed)}, lockState={lock_state}")
                    page.relative_mouse(0, 0)
                    page.wait_frames(0.1)
                else:
                    report.skip("pause.resume_click", "pause overlay was not shown after lock loss")
            except Exception:
                report.add("pause.harness_error", "fail", traceback.format_exc(limit=4))
        else:
            report.skip("pause.lock_loss_overlay", "pointer lock not acquired in this run")
            report.skip("pause.resume_click", "pointer lock not acquired in this run")

        # -- closing network/resource assertions --------------------------
        page.cdp.phase = "final"
        page.pump(0.4)
        resources = page.evaluate("performance.getEntriesByType('resource').map((e) => e.name)") or []
        report.add("page.no_resource_entries", "pass" if not resources else "fail",
                   f"resource timing entries={resources}")
        report.check(bool(app.get("renderer")), "page.webgl", "WebGL renderer available",
                     "no WebGL renderer (webgl-screen path)")
    except Exception:
        report.add("scenario.harness_error", "fail", traceback.format_exc(limit=6))
    finally:
        try:
            page.pump(0.3)
        except Exception:
            pass
        report.console = classify_events(page.cdp.events[event_start:])
        add_console_checks(report, "normal", report.console)
        page.close()
    return report


def _click_center(page: PageSession, rect: list[float] | None) -> str:
    if not rect:
        raise RuntimeError("cannot click: rect missing")
    x = rect[0] + rect[2] / 2.0
    y = rect[1] + rect[3] / 2.0
    page.bring_to_front()
    page.click(x, y)
    return f"clicked at ({x:.1f}, {y:.1f})"


def _measure_fps(page: PageSession, seconds: float) -> dict:
    result = page.evaluate(f"__gwqa.fps({int(seconds * 1000)})", await_promise=True, timeout=90) or {}
    page.pump(0.1)
    renderer = page.evaluate("__gwqa.renderer()") or {}
    return {
        "fps": round(float(result.get("fps", 0.0)), 2),
        "frames": result.get("frames"),
        "elapsedMs": round(float(result.get("elapsedMs", 0.0)), 1),
        "method": f"requestAnimationFrame count over {seconds:.1f}s; headless-new is not vsync-limited",
        "renderer": renderer.get("unmaskedRenderer") or renderer.get("renderer"),
        "gpuMode": classify_gpu(renderer),
        "pixelRatio": renderer.get("pixelRatio"),
        "drawingBuffer": renderer.get("drawingBufferSize"),
    }


def classify_gpu(renderer: dict | None) -> str:
    text = " ".join(str(renderer.get(k) or "") for k in ("unmaskedRenderer", "unmaskedVendor", "renderer")) if renderer else ""
    lowered = text.lower()
    if "swiftshader" in lowered:
        return "software (SwiftShader)"
    if "angle" in lowered or "direct3d" in lowered:
        return "hardware (ANGLE/D3D11 via headless)"
    if "llvmpipe" in lowered:
        return "software (llvmpipe)"
    return "unknown"


def _add_fps_check(report: ScenarioReport, check_id: str, fps: dict, context: str) -> None:
    value = float(fps.get("fps") or 0.0)
    detail = (
        f"{value:.1f} fps over {fps.get('elapsedMs')}ms ({fps.get('frames')} frames) {context}; "
        f"renderer={fps.get('renderer')!r}; mode={fps.get('gpuMode')}; pixelRatio={fps.get('pixelRatio')}"
    )
    if value >= MIN_FPS:
        report.add(check_id, "pass", detail)
    else:
        report.add(check_id, "fail", f"below {MIN_FPS:.0f} fps (headless not vsync-limited; investigate): " + detail)


def _save_shot(page: PageSession, path: Path, report: ScenarioReport) -> dict:
    try:
        size = page.screenshot(path)
    except Exception as exc:
        report.add(f"screenshot.{path.stem}", "fail", f"screenshot failed: {exc}")
        return {"path": _relative(path), "bytes": 0}
    report.add(f"screenshot.{path.stem}", "pass", f"{_relative(path)} ({size:,} bytes)")
    return {"path": _relative(path), "bytes": size}


def _approach_crate(page: PageSession, target_distance: float = 1.8) -> list[float] | None:
    """Walk to the table edge and strafe until the crate is comfortably in reach.

    Uses the live crate position instead of frozen layout numbers so retuned
    stations keep working.  yaw=PI means D strafes towards -x and A towards +x.
    """
    page.hold_key("KeyW", 1500)  # table AABB stops the player at the edge
    crate = page.evaluate("__gwqa.cratePos()")
    for _ in range(8):
        player = snapshot_player(page) or {}
        crate = page.evaluate("__gwqa.cratePos()") or crate
        if not crate or player.get("x") is None:
            return crate
        distance = math.hypot(float(crate[0]) - float(player["x"]), float(crate[2]) - float(player["z"]))
        if distance <= target_distance:
            return crate
        key = "KeyD" if float(crate[0]) < float(player["x"]) else "KeyA"
        page.hold_key(key, 200)
    return page.evaluate("__gwqa.cratePos()")


def _walk_to_pallet(page: PageSession) -> list[float] | None:
    page.evaluate("(() => { if (GW.interaction && GW.interaction.reset) GW.interaction.reset(GW.app.state); return true; })()")
    page.wait_frames(0.2)
    return _approach_crate(page)


def _left_click(page: PageSession) -> None:
    page.mouse_press("left")
    page.mouse_release("left")


def _wait_idle(page: PageSession, timeout: float = 6.0) -> bool:
    return bool(page.wait_until(
        "(() => { const i = GW.interaction; if (!i || typeof i.isBusy !== 'function') return true;"
        " return i.isBusy() ? null : true; })()",
        timeout, drive_frames=True,
    ))


def _zone_center(zone: dict) -> tuple[float, float]:
    return ((float(zone["minX"]) + float(zone["maxX"])) / 2.0,
            (float(zone["minZ"]) + float(zone["maxZ"])) / 2.0)


def _clamped_to_table(point: list[float] | None, rect: dict, inset: float = 0.06, eps: float = 0.03) -> bool:
    if not point:
        return False
    return (
        rect["minX"] + inset - eps <= point[0] <= rect["maxX"] - inset + eps
        and rect["minZ"] + inset - eps <= point[2] <= rect["maxZ"] - inset + eps
    )


def _in_zone(point: list[float] | None, zone: dict, margin: float = 0.12) -> bool:
    if not point or not zone:
        return False
    return (zone["minX"] - margin <= point[0] <= zone["maxX"] + margin
            and zone["minZ"] - margin <= point[2] <= zone["maxZ"] + margin)


def _wait_phase(page: PageSession, phase: str, timeout: float = 5.0):
    return page.wait_until(
        f"(() => {{ const r = GW.interaction && GW.interaction.getRig ? GW.interaction.getRig() : null;"
        f" return r && r.phase === '{phase}' ? r : null; }})()",
        timeout, drive_frames=True,
    )


def _aim_and_prompt(page: PageSession, target: list[float], tolerance: float = 0.009, timeout: float = 3.0):
    """Point the crosshair at a world position and return (prompt, hit)."""
    if not target:
        return None, None
    aim_at(page, target, tolerance=tolerance)
    page.wait_frames(0.1)
    prompt = page.wait_until("(() => { const p = GW.interaction.getPrompt(); return p || null; })()",
                              timeout, drive_frames=True)
    return prompt, page.evaluate("__gwqa.hit()")


def _run_integrated_world_checks(report: ScenarioReport, page: PageSession, browser: Browser, out_dir: Path) -> None:
    """M1 integrated build: world API, right-button drag clamp and the six-action flow."""
    name = browser.name
    expected_fns = {"getInteractables", "getCrate", "getTray", "getBars", "getPress"}
    world = page.evaluate("__gwqa.world()") or {}
    have = set(world.get("fns") or [])
    rect = world.get("tableRect")
    zones = world.get("zones") or {}
    top_y = world.get("tableTopY")
    zone_names = {"pallet", "pry", "tear", "press"}
    api_ok = (expected_fns.issubset(have) and bool(rect) and isinstance(top_y, (int, float))
              and zone_names.issubset(set(zones)))
    action_checks = (
        "world.api", "world.table_rect", "world.zones", "world.spawn", "world.objects_built",
        "world.interactables_initial", "world.crate_initial", "world.lid_closed_initial",
        "world.tray_hidden_initial",
        "drag.hover_prompt", "drag.hover_hit", "drag.begin", "drag.follows_cursor",
        "drag.clamped_to_table", "drag.release_into_pry_zone", "drag.clamped_outward",
        "drag.stays_after_release", "drag.return_to_pry_zone",
        "actions.prompt_pry", "actions.pry", "actions.prompt_lift", "actions.lift",
        "actions.tray_and_bars_visible", "actions.pick_slots", "actions.pick_prompts",
        "actions.tear_prompts", "actions.torn_count", "actions.chocolates_landed",
        "actions.prompt_recycle", "actions.tray_drag", "actions.tray_clamped",
        "actions.press_started", "actions.foil_plus_3", "actions.hud_foil",
        "actions.c1_progress", "actions.rig_reset", "actions.crate_back_on_pallet",
    )
    if not api_ok:
        reason = (f"world API not ready: fns={sorted(have)}, interactables={world.get('interactables')}, "
                  f"tableRect={bool(rect)}, tableTopY={top_y}, zones={sorted(zones)}")
        for check_id in action_checks:
            report.skip(check_id, reason)
        return

    copy_prompts = page.evaluate(
        "({drag: GW.COPY.prompt.drag, pry: GW.COPY.prompt.pry, lift: GW.COPY.prompt.lift,"
        " pick: GW.COPY.prompt.pick, tear: GW.COPY.prompt.tear, recycle: GW.COPY.prompt.recycle})"
    ) or {}

    # -- world API / layout contract ---------------------------------
    report.add("world.api", "pass", f"fns={sorted(have)}")
    expected_rect = {"minX": -2.8, "maxX": 2.8, "minZ": -0.55, "maxZ": 0.55}
    rect_ok = all(abs(float(rect[key]) - value) <= 1e-6 for key, value in expected_rect.items())
    report.add("world.table_rect", "pass" if rect_ok else "fail",
               f"tableRect={rect}, tableTopY={top_y} (expected {expected_rect}, 0.95)")
    # Zones are verified against their own stations and the table footprint rather
    # than frozen numbers, so world-dev can retune the layout without breaking QA.
    stations = world.get("stations") or {}
    station_for_zone = {"pallet": "pallet", "pry": "pry", "tear": "tearPad", "press": "press"}
    zone_problems = []
    for zone_name in ("pallet", "pry", "tear", "press"):
        zone = zones.get(zone_name)
        if not zone:
            zone_problems.append(f"{zone_name} missing")
            continue
        if not (zone["minX"] < zone["maxX"] and zone["minZ"] < zone["maxZ"]):
            zone_problems.append(f"{zone_name} inverted")
        if (zone["minX"] < expected_rect["minX"] - 1e-6 or zone["maxX"] > expected_rect["maxX"] + 1e-6
                or zone["minZ"] < expected_rect["minZ"] - 1e-6 or zone["maxZ"] > expected_rect["maxZ"] + 1e-6):
            zone_problems.append(f"{zone_name} outside table")
        station = stations.get(station_for_zone[zone_name])
        if station:
            # 0.12 m is the release tolerance interaction.js uses for zones.
            if not (zone["minX"] - 0.15 <= station.get("x", 99) <= zone["maxX"] + 0.15
                    and zone["minZ"] - 0.15 <= station.get("z", 99) <= zone["maxZ"] + 0.15):
                zone_problems.append(f"station {station_for_zone[zone_name]} not in {zone_name} zone")
    report.add("world.zones", "pass" if not zone_problems else "fail",
               f"zones={json.dumps(zones)}; stations={json.dumps(stations)}; problems={zone_problems}")
    spawn = world.get("spawn") or {}
    spawn_ok = (
        abs(float(spawn.get("x", 99))) <= 1e-6
        and abs(float(spawn.get("z", 0)) + 1.75) <= 0.05
        and abs(abs(float(spawn.get("yaw", 0))) - math.pi) <= 0.05
    )
    report.add("world.spawn", "pass" if spawn_ok else "fail", f"spawn={spawn}")
    report.add("world.objects_built", "pass" if world.get("built") is True else "fail",
               f"objects.isBuilt()={world.get('built')}")
    types = world.get("interactableTypes") or []
    count = world.get("interactables", -1)
    report.add("world.interactables_initial",
               "pass" if count >= 2 and "crate" in types and "press" in types else "fail",
               f"interactables={count} types={types} (crate + press before the tray exists)")
    crate = world.get("crate")
    rig = world.get("rig") or {}
    pallet_station = stations.get("pallet") or {"x": -2.25, "z": 0}
    crate_ok = (bool(crate)
                and abs(float(crate[0]) - float(pallet_station.get("x", 0))) <= 0.25
                and abs(float(crate[2]) - float(pallet_station.get("z", 0))) <= 0.2)
    report.add("world.crate_initial", "pass" if crate_ok else "fail",
               f"crate={crate} (live pallet station is {pallet_station})")
    report.add("world.lid_closed_initial", "pass" if not rig.get("lidOpen") and not rig.get("lidOpening") else "fail",
               f"lidOpen={rig.get('lidOpen')}, lidOpening={rig.get('lidOpening')}")
    report.add("world.tray_hidden_initial", "pass" if not rig.get("trayVisible") else "fail",
               f"trayVisible={rig.get('trayVisible')}, trayState={rig.get('trayState')}")

    # -- walk to the pallet side and grab the crate --------------------
    try:
        crate = _walk_to_pallet(page)
        player = snapshot_player(page) or {}
        world = page.evaluate("__gwqa.world()") or {}
        crate = world.get("crate") or crate
        prompt, hit = _aim_and_prompt(page, crate)
        report.add("drag.hover_prompt", "pass" if prompt == copy_prompts.get("drag") else "fail",
                   f"player={player}, prompt={prompt!r} (expected {copy_prompts.get('drag')!r})")
        report.add("drag.hover_hit", "pass" if hit and hit.get("type") in ("crate", "lid") else "fail",
                   f"hit={hit}")
        report.screenshots.append({**_save_shot(page, out_dir / f"rig-1-grip-{name}.png", report), "label": "rig-grip"})
        page.mouse_press("right")
        dragging = page.wait_until("!!(GW.world.drag && GW.world.drag.isDragging())", 2, drive_frames=True)
        report.add("drag.begin", "pass" if dragging else "fail",
                   f"right press on crate -> dragActive={bool(dragging)}")
        if not dragging:
            page.mouse_release("right")
            for check_id in action_checks:
                if check_id.startswith(("drag.follows", "drag.clamped", "drag.release", "drag.stays",
                                        "drag.return", "actions.")):
                    report.skip(check_id, "right-button drag never began")
            return

        pry_zone = zones.get("pry") or {"minX": -1.5, "maxX": -0.8, "minZ": -0.35, "maxZ": 0.35}
        target = _zone_center(pry_zone)
        final, samples = drag_object_to(page, "__gwqa.cratePos()", target, float(top_y))
        travel = math.hypot(final[0] - samples[0][0], final[2] - samples[0][2]) if final and samples else 0.0
        report.add("drag.follows_cursor", "pass" if travel >= 0.4 else "fail",
                   f"crate travelled {travel:.2f}m while dragging, final={final}")
        report.add("drag.clamped_to_table", "pass" if samples and all(_clamped_to_table(s, rect) for s in samples) else "fail",
                   f"tableRect={rect} inset=0.06, samples={[[round(s[0], 3), round(s[2], 3)] for s in samples]}")
        page.mouse_release("right")
        phase = _wait_phase(page, "PRY_ZONE", 5)
        page.wait_frames(0.7)  # let the snap tween settle
        crate = page.evaluate("__gwqa.cratePos()")
        report.add("drag.release_into_pry_zone",
                   "pass" if phase and _in_zone(crate, pry_zone) else "fail",
                   f"phase={phase!r}, crate={crate}, pryZone={pry_zone}")
        report.screenshots.append({**_save_shot(page, out_dir / f"rig-2-pry-zone-{name}.png", report), "label": "rig-pry-zone"})

        # -- clamp: drag far past the table end; the crate must stay on it
        _wait_idle(page)
        aim_at(page, crate or page.evaluate("__gwqa.cratePos()"))
        page.wait_frames(0.1)
        page.mouse_press("right")
        dragging = page.wait_until("!!(GW.world.drag && GW.world.drag.isDragging())", 2, drive_frames=True)
        if dragging:
            final, samples = drag_object_to(page, "__gwqa.cratePos()", (-5.0, 0.0), float(top_y),
                                            tolerance=0.03, iterations=12)
            clamp_ok = bool(samples) and all(_clamped_to_table(s, rect) for s in samples)
            edge_ok = bool(final) and final[0] <= float(rect["minX"]) + 0.06 + 0.05
            report.add("drag.clamped_outward", "pass" if clamp_ok and edge_ok else "fail",
                       f"target=(-5,0), final={final}, clamped={clamp_ok}, reachedLeftEdge={edge_ok}, rect={rect}")
            page.mouse_release("right")
            page.wait_frames(0.6)
            after = page.evaluate("__gwqa.cratePos()")
            stable = bool(final and after and math.hypot(after[0] - final[0], after[2] - final[2]) < 0.03)
            report.add("drag.stays_after_release",
                       "pass" if stable and _clamped_to_table(after, rect) else "fail",
                       f"released={final}, 0.6s later={after}")
            # bring it back for the manual sequence
            _wait_idle(page)
            aim_at(page, after or page.evaluate("__gwqa.cratePos()"))
            page.wait_frames(0.1)
            page.mouse_press("right")
            dragging = page.wait_until("!!(GW.world.drag && GW.world.drag.isDragging())", 2, drive_frames=True)
            if dragging:
                final, _samples = drag_object_to(page, "__gwqa.cratePos()", _zone_center(pry_zone), float(top_y))
                page.mouse_release("right")
                phase = _wait_phase(page, "PRY_ZONE", 5)
                page.wait_frames(0.7)
                report.add("drag.return_to_pry_zone", "pass" if phase else "fail",
                           f"phase={phase!r}, crate={page.evaluate('__gwqa.cratePos()')}")
            else:
                report.skip("drag.return_to_pry_zone", "could not begin the second drag")
        else:
            page.mouse_release("right")
            report.skip("drag.clamped_outward", "could not begin the outward clamp drag")
            report.skip("drag.stays_after_release", "could not begin the outward clamp drag")
            report.skip("drag.return_to_pry_zone", "could not begin the outward clamp drag")
    except Exception:
        report.add("drag.harness_error", "fail", traceback.format_exc(limit=6))

    # -- six manual actions -------------------------------------------
    try:
        _rig_flow_six_actions(report, page, name, out_dir, copy_prompts, zones, rect,
                              float(top_y), world.get("stations") or {})
    except Exception:
        report.add("actions.harness_error", "fail", traceback.format_exc(limit=6))
        for check_id in action_checks:
            if check_id.startswith("actions.") and not any(c["id"] == check_id for c in report.checks):
                report.skip(check_id, "aborted after harness error (see actions.harness_error)")


def _rig_flow_six_actions(report: ScenarioReport, page: PageSession, name: str, out_dir: Path,
                          copy_prompts: dict, zones: dict, rect: dict, top_y: float,
                          stations: dict | None = None) -> None:
    """pry -> lift -> pick x3 -> tear x3 -> drag tray into press -> +3 FOIL -> reset."""
    stations = stations or {}
    shots = report.screenshots
    # The crate must be sitting in the pry zone from the drag checks.
    phase = _wait_phase(page, "PRY_ZONE", 5)
    page.wait_frames(0.5)
    crate = page.evaluate("__gwqa.cratePos()")
    report.add("actions.crate_in_pry_zone", "pass" if phase else "fail",
               f"crate ready in pry zone at {crate} (phase={phase!r})")
    if not phase:
        for check_id in ("actions.prompt_pry", "actions.pry", "actions.prompt_lift", "actions.lift",
                         "actions.tray_and_bars_visible", "actions.pick_slots", "actions.pick_prompts",
                         "actions.tear_prompts", "actions.torn_count", "actions.chocolates_landed",
                         "actions.prompt_recycle", "actions.tray_drag", "actions.tray_clamped",
                         "actions.press_started", "actions.foil_plus_3", "actions.hud_foil",
                         "actions.c1_progress", "actions.rig_reset", "actions.crate_back_on_pallet"):
            report.skip(check_id, "crate never reached the pry zone")
        return

    # 2. PRY OPEN (left click)
    prompt, hit = _aim_and_prompt(page, crate)
    report.add("actions.prompt_pry", "pass" if prompt == copy_prompts.get("pry") else "fail",
               f"prompt={prompt!r} (expected {copy_prompts.get('pry')!r}), hit={hit}")
    shots.append({**_save_shot(page, out_dir / f"rig-3-pry-{name}.png", report), "label": "rig-pry"})
    _left_click(page)
    phase = _wait_phase(page, "LID_OPEN", 5)
    report.add("actions.pry", "pass" if phase else "fail", f"phase after left click={phase!r}")
    _wait_idle(page)

    # 3. LIFT TRAY (left click)
    prompt, hit = _aim_and_prompt(page, page.evaluate("__gwqa.cratePos()"))
    report.add("actions.prompt_lift", "pass" if prompt == copy_prompts.get("lift") else "fail",
               f"prompt={prompt!r} (expected {copy_prompts.get('lift')!r}), hit={hit}")
    _left_click(page)
    phase = _wait_phase(page, "TRAY_ON_TABLE", 5)
    report.add("actions.lift", "pass" if phase else "fail", f"phase after left click={phase!r}")
    _wait_idle(page)
    # Side-step right along the table edge: the open crate sits in the pry zone on
    # the left and would otherwise occlude the left-most bar.
    page.hold_key("KeyA", 340)
    world = page.evaluate("__gwqa.world()") or {}
    tray = world.get("tray")
    bars = world.get("bars") or []
    types = world.get("interactableTypes") or []
    visible_ok = bool(tray) and len(bars) == 3 and (world.get("rig") or {}).get("trayVisible") is True and len(types) >= 5
    report.add("actions.tray_and_bars_visible", "pass" if visible_ok else "fail",
               f"interactables={world.get('interactables')} types={types}, bars={len(bars)}, trayVisible={(world.get('rig') or {}).get('trayVisible')}")
    if tray:
        aim_at(page, tray)
        page.wait_frames(0.25)
        shots.append({**_save_shot(page, out_dir / f"rig-4-tray-{name}.png", report), "label": "rig-tray"})

    # 4+5. PICK BAR x3 then TEAR WRAPPER x3
    pick_prompts_ok = 0
    tear_prompts_ok = 0
    picked_count = 0
    torn_count = 0
    for index in range(3):
        bars = page.evaluate("__gwqa.bars()") or []
        if index >= len(bars) or not bars[index]:
            break
        prompt, hit = _aim_and_prompt(page, bars[index])
        pick_ok = prompt == copy_prompts.get("pick")
        pick_prompts_ok += 1 if pick_ok else 0
        if pick_ok:
            _left_click(page)
            picked = page.wait_until(
                f"(() => {{ const r = __gwqa.rig(); return r && r.bars[{index}] && r.bars[{index}].picked ? true : null; }})()",
                5, drive_frames=True)
        else:
            picked = False
            report.add(f"actions.pick_prompt_{index + 1}", "fail",
                       f"bar {index}: prompt={prompt!r} (expected {copy_prompts.get('pick')!r}), hit={hit}, "
                       f"barPos={bars[index]}, player={snapshot_player(page)}")
        picked_count += 1 if picked else 0
        _wait_idle(page)
        bars = page.evaluate("__gwqa.bars()") or []
        if index >= len(bars) or not bars[index]:
            continue
        prompt, hit = _aim_and_prompt(page, bars[index])
        tear_ok = prompt == copy_prompts.get("tear")
        tear_prompts_ok += 1 if tear_ok else 0
        if tear_ok:
            _left_click(page)
            torn = page.wait_until(
                f"(() => {{ const r = __gwqa.rig(); return r && r.bars[{index}] && r.bars[{index}].torn ? true : null; }})()",
                5, drive_frames=True)
        else:
            torn = False
            report.add(f"actions.tear_prompt_{index + 1}", "fail",
                       f"bar {index}: prompt={prompt!r} (expected {copy_prompts.get('tear')!r}), hit={hit}, "
                       f"barPos={bars[index]}, player={snapshot_player(page)}")
        torn_count += 1 if torn else 0
        _wait_idle(page)
        page.wait_frames(0.35)
    report.add("actions.pick_slots", "pass" if picked_count == 3 else "fail",
               f"{picked_count}/3 bars picked")
    report.add("actions.pick_prompts", "pass" if pick_prompts_ok == 3 else "fail",
               f"{pick_prompts_ok}/3 PICK BAR prompts")
    report.add("actions.tear_prompts", "pass" if tear_prompts_ok == 3 else "fail",
               f"{tear_prompts_ok}/3 TEAR WRAPPER prompts")
    report.add("actions.torn_count", "pass" if torn_count == 3 else "fail",
               f"{torn_count}/3 wrappers torn")
    dropped = page.wait_until(
        "(() => { const w = __gwqa.world(); const s = w && w.barStates;"
        " return s && s.length === 3 && s.every((x) => x === 'dropped') ? s : null; })()",
        4, drive_frames=True)
    report.add("actions.chocolates_landed", "pass" if dropped else "fail",
               f"barStates={page.evaluate('(__gwqa.world() || {}).barStates')}")
    tray = page.evaluate("__gwqa.trayPos()")
    if tray:
        aim_at(page, tray)
        page.wait_frames(0.2)
    shots.append({**_save_shot(page, out_dir / f"rig-5-torn-{name}.png", report), "label": "rig-torn"})

    # 6. DRAG TRAY TO THE PRESS
    prompt, hit = _aim_and_prompt(page, page.evaluate("__gwqa.trayPos()"))
    report.add("actions.prompt_recycle", "pass" if prompt == copy_prompts.get("recycle") else "fail",
               f"prompt={prompt!r} (expected {copy_prompts.get('recycle')!r}), hit={hit}")
    press_zone = zones.get("press") or {"minX": 1.85, "maxX": 2.35, "minZ": -0.38, "maxZ": 0.38}
    page.mouse_press("right")
    dragging = page.wait_until("!!(GW.world.drag && GW.world.drag.isDragging())", 2, drive_frames=True)
    if dragging:
        target = _zone_center(press_zone)
        final, samples = drag_object_to(page, "__gwqa.trayPos()", target, top_y, tolerance=0.05, iterations=12)
        clamped = bool(samples) and all(_clamped_to_table(s, rect) for s in samples)
        page.mouse_release("right")
        phase = _wait_phase(page, "PRESSING", 5)
        report.add("actions.tray_drag", "pass" if final and _in_zone(final, press_zone) else "fail",
                   f"tray={final}, pressZone={press_zone}, phase={phase!r}")
        report.add("actions.tray_clamped", "pass" if clamped else "fail",
                   f"samples={[[round(s[0], 3), round(s[2], 3)] for s in samples]}")
        report.add("actions.press_started", "pass" if phase else "fail", f"phase={phase!r}")
    else:
        page.mouse_release("right")
        for check_id in ("actions.tray_drag", "actions.tray_clamped", "actions.press_started"):
            report.skip(check_id, "right-button drag on the tray did not begin")
    shots.append({**_save_shot(page, out_dir / f"rig-6-press-{name}.png", report), "label": "rig-press"})

    # FOIL +3 on the piston strike, HUD update, challenge progress, rig reset
    foil_before = page.evaluate("__gwqa.foil()")
    foil_before = int(foil_before) if isinstance(foil_before, (int, float)) else 0
    foil_after = page.wait_until(
        f"(() => {{ const f = __gwqa.foil(); return (typeof f === 'number' && f >= {foil_before + 3}) ? f : null; }})()",
        10, drive_frames=True)
    report.add("actions.foil_plus_3", "pass" if foil_after == foil_before + 3 else "fail",
               f"FOIL {foil_before} -> {foil_after} (expected +3)")
    if foil_after is not None:
        expected_hud = str(int(foil_after))
        hud_ok = page.wait_until(
            f"(() => {{ const u = __gwqa.ui(); return u && u.hudFoil === '{expected_hud}' ? true : null; }})()",
            3, drive_frames=True)
        report.add("actions.hud_foil", "pass" if hud_ok else "fail",
                   f"HUD FOIL={page.evaluate('__gwqa.ui().hudFoil')!r} (expected {expected_hud!r})")
    else:
        report.skip("actions.hud_foil", "FOIL never increased")
    total = page.evaluate("GW.TUNING.challenge1Bars")
    ui = snapshot_ui(page) or {}
    progress = f"{int(foil_after or 0)}/{int(total or 15)}"
    report.add("actions.c1_progress", "pass" if progress in (ui.get("hudChallenge") or "") else "fail",
               f"HUD challenge={ui.get('hudChallenge')!r} (expected progress {progress})")
    reset = _wait_phase(page, "PALLET", 12)
    page.wait_frames(0.4)
    crate = page.evaluate("__gwqa.cratePos()")
    pallet = stations.get("pallet") or {"x": -2.25, "z": 0}
    pallet_ok = (bool(crate)
                 and abs(float(crate[0]) - float(pallet.get("x", 0))) <= 0.25
                 and abs(float(crate[2]) - float(pallet.get("z", 0))) <= 0.2)
    report.add("actions.rig_reset", "pass" if reset else "fail",
               f"phase after press cycles back to PALLET: {reset!r}")
    report.add("actions.crate_back_on_pallet", "pass" if pallet_ok else "fail",
               f"crate={crate} (live pallet station is {pallet})")
    shots.append({**_save_shot(page, out_dir / f"rig-7-reset-{name}.png", report), "label": "rig-reset"})



# ---------------------------------------------------------------------------
# Scenario: qa gate must be absent without ?qa=1 (and markup unchanged)
# ---------------------------------------------------------------------------
GATING_PROBE = r"""
(() => {
  const root = document.getElementById('game-root');
  const title = document.getElementById('title-screen');
  const fps = window.__gwqa;
  return {
    qaApi: typeof (window.GW && window.GW.app && window.GW.app.qa),
    helperInstalled: !!fps,
    rootChildren: root ? root.children.length : -1,
    bodyChildren: document.body ? document.body.children.length : -1,
    titleText: title ? (title.textContent || '').replace(/\s+/g, ' ').trim() : '',
    titleVisible: title ? !title.hidden : false,
    qaMarkers: document.querySelectorAll('[data-qa], [id^="qa-"], [class*="qa-"]').length,
    readyState: document.readyState,
  };
})()
"""


def run_gating_scenario(browser: Browser, build_uri: str, normal_fingerprint: dict | None) -> ScenarioReport:
    report = ScenarioReport("gating")
    report.url = build_uri
    page = PageSession(browser, "gating")
    event_start = len(page.cdp.events)
    try:
        page.cdp.phase = "load"
        loaded = page.navigate(build_uri)
        report.add("gating.load", "pass" if loaded else "fail",
                   "no-query build loaded" if loaded else "load timeout without ?qa=1")
        if not loaded:
            return report
        page.pump(0.3)
        probe = page.evaluate(GATING_PROBE) or {}
        report.add("gating.qa_api_absent", "pass" if probe.get("qaApi") == "undefined" else "fail",
                   f"typeof GW.app.qa={probe.get('qaApi')!r} without ?qa=1"
                   + ("" if probe.get("qaApi") == "undefined" else " - test helpers leak into normal play"))
        report.add("gating.title_visible", "pass" if probe.get("titleVisible") else "fail",
                   "title screen visible without ?qa=1")
        report.add("gating.no_qa_dom", "pass" if probe.get("qaMarkers") == 0 else "fail",
                   f"qa DOM markers={probe.get('qaMarkers')}")
        if normal_fingerprint:
            same = (
                probe.get("rootChildren") == normal_fingerprint.get("rootChildren")
                and probe.get("bodyChildren") == normal_fingerprint.get("bodyChildren")
                and probe.get("titleText") == normal_fingerprint.get("titleText")
            )
            report.add("gating.markup_identical_to_qa_page", "pass" if same else "fail",
                       f"qa=1 fingerprint={_truncate(normal_fingerprint, 400)} | plain fingerprint={_truncate(probe, 400)}")
        else:
            report.skip("gating.markup_identical_to_qa_page", "normal-scenario fingerprint unavailable")
    except Exception:
        report.add("scenario.harness_error", "fail", traceback.format_exc(limit=6))
    finally:
        try:
            page.pump(0.2)
        except Exception:
            pass
        report.console = classify_events(page.cdp.events[event_start:])
        add_console_checks(report, "gating", report.console)
        page.close()
    return report


# ---------------------------------------------------------------------------
# Scenario: forced pointer-lock failure -> keyboard fallback
# ---------------------------------------------------------------------------
def run_fallback_scenario(browser: Browser, build_uri: str, out_dir: Path) -> ScenarioReport:
    report = ScenarioReport("fallback")
    report.url = build_uri + "?qa=1"
    page = PageSession(browser, "fallback")
    event_start = len(page.cdp.events)
    try:
        page.cdp.phase = "inject"
        page.cdp.call("Page.addScriptToEvaluateOnNewDocument", {"source": FORCE_LOCK_FAILURE_JS})
        page.cdp.phase = "load"
        loaded = page.navigate(report.url)
        report.add("fallback.load", "pass" if loaded else "fail",
                   "build loaded with forced pointer-lock failure hook" if loaded else "load timeout")
        if not loaded:
            return report
        page.install_helpers()
        page.pump(0.3)
        patch_error = page.evaluate("window.__qaPatchError || null")
        report.add("fallback.injection", "pass" if not patch_error else "fail",
                   "requestPointerLock override installed" if not patch_error else f"patch failed: {patch_error}")
        ui = snapshot_ui(page) or {}
        page.cdp.phase = "play"
        page.bring_to_front()
        if ui.get("playRect"):
            _click_center(page, ui.get("playRect"))
        else:
            report.add("fallback.play_click", "fail", "PLAY button rect unavailable")
        fallback_state = page.wait_until(
            "(() => { const i = __gwqa.input(); return i && i.fallback ? i : null; })()", 8,
            description="fallback mode after rejected pointer lock")
        page.pump(0.2)
        input_state = fallback_state or snapshot_input(page) or {}
        forced = page.evaluate("window.__qaForcedLock ? {calls: window.__qaForcedLock.calls} : null") or {}
        app = snapshot_app(page) or {}
        ui_after = snapshot_ui(page) or {}
        report.add("fallback.enters_game", "pass" if app.get("playing") else "fail",
                   f"playing={app.get('playing')}, paused={app.get('paused')}")
        report.add("fallback.triggered", "pass" if input_state.get("fallback") else "fail",
                   f"isFallback={input_state.get('fallback')}, requestPointerLock calls={forced.get('calls')}, "
                   f"debugLog={json.dumps(input_state.get('debugLog'))}")
        report.add("fallback.not_locked", "pass" if not input_state.get("locked") else "fail",
                   f"pointerLockElement={input_state.get('pointerLockTag')}, locked={input_state.get('locked')}")
        hint_text = ((page.evaluate("GW.COPY.errors.pointerLock") or "") if page.evaluate("!!(GW.COPY && GW.COPY.errors)") else "")
        hint_ok = input_state.get("hintShown") and ui_after.get("toastVisible") and ui_after.get("toast") == hint_text
        report.add("fallback.hint_once", "pass" if hint_ok else "fail",
                   f"hintShown={input_state.get('hintShown')}, toast={ui_after.get('toast')!r}, expected={hint_text!r}, "
                   f"visible={ui_after.get('toastVisible')}")
        report.add("fallback.controls_available", "pass" if input_state.get("canControl") else "fail",
                   f"canControl={input_state.get('canControl')}")
        # Q/E turning and R/F look.
        yaw_rate = float(page.evaluate("GW.TUNING.layout.look.fallbackYawRate"))
        pitch_rate = float(page.evaluate("GW.TUNING.layout.look.fallbackPitchRate"))
        before = snapshot_player(page) or {}
        page.hold_key("KeyE", 400)
        after_e = snapshot_player(page) or {}
        delta_yaw = after_e.get("yaw", 0) - before.get("yaw", 0)
        yaw_ok = abs(abs(delta_yaw) - yaw_rate * 0.4) <= 0.25 and delta_yaw < 0
        report.add("fallback.qe_turns", "pass" if yaw_ok else "fail",
                   f"E 400ms -> dyaw={delta_yaw:.3f} rad (rate={yaw_rate} rad/s, expected ~{-yaw_rate * 0.4:.3f})")
        page.hold_key("KeyQ", 300)
        page.hold_key("KeyR", 350)
        after_r = snapshot_player(page) or {}
        delta_pitch = after_r.get("pitch", 0) - after_e.get("pitch", 0)
        pitch_ok = abs(delta_pitch - pitch_rate * 0.35) <= 0.2
        report.add("fallback.rf_look", "pass" if pitch_ok else "fail",
                   f"R 350ms -> dpitch={delta_pitch:.3f} rad (rate={pitch_rate} rad/s, expected ~{pitch_rate * 0.35:.3f})")
        page.hold_key("KeyF", 200)
        # WASD must work without pointer lock.
        before_move = snapshot_player(page) or {}
        page.hold_key("KeyW", 400)
        after_move = snapshot_player(page) or {}
        moved = math.hypot(after_move.get("x", 0) - before_move.get("x", 0), after_move.get("z", 0) - before_move.get("z", 0))
        report.add("fallback.wasd_moves", "pass" if moved >= 0.15 else "fail",
                   f"W 400ms moved {moved:.2f}m in fallback mode")
        pause_after = (snapshot_app(page) or {}).get("paused")
        report.add("fallback.not_paused", "pass" if not pause_after else "fail",
                   f"paused={pause_after} (a rejected lock must not trigger the Esc pause overlay)")
        report.screenshots.append({**_save_shot(page, out_dir / f"fallback-{browser.name}.png", report), "label": "fallback"})

        # -- fallback keeps the six-action controls (keyboard look + mouse buttons)
        flow_checks = ("fallback.aim_prompt", "fallback.drag_begins", "fallback.drag_clamped",
                       "fallback.drag_into_pry_zone", "fallback.aim_after_drag", "fallback.left_click_action")
        try:
            world = page.evaluate("__gwqa.world()") or {}
            if not (world.get("zones") and world.get("tableRect") and "pallet" in (world.get("zones") or {})):
                for check_id in flow_checks:
                    report.skip(check_id, "world API not ready in fallback build")
            else:
                page.evaluate("(() => { if (GW.interaction && GW.interaction.reset) GW.interaction.reset(GW.app.state); return true; })()")
                page.wait_frames(0.2)
                _approach_crate(page)
                crate = page.evaluate("__gwqa.cratePos()") or world.get("crate")
                top_y = float(world.get("tableTopY") or 0.95)
                rect = world.get("tableRect") or {}
                zones = world.get("zones") or {}
                copy_drag = page.evaluate("GW.COPY.prompt.drag")
                copy_pry = page.evaluate("GW.COPY.prompt.pry")
                aimed = aim_override(page, crate) if crate else False
                page.wait_frames(0.2)
                prompt = page.wait_until("(() => { const p = GW.interaction.getPrompt(); return p || null; })()",
                                         3, drive_frames=True)
                report.add("fallback.aim_prompt", "pass" if prompt == copy_drag else "fail",
                           f"deterministic aim (consumeLook override + real interaction.update): aimed={aimed}, "
                           f"player={snapshot_player(page)}, crate={crate}, prompt={prompt!r} (expected {copy_drag!r})")
                if prompt == copy_drag:
                    page.mouse_press("right")
                    dragging = page.wait_until("!!(GW.world.drag && GW.world.drag.isDragging())", 2,
                                               drive_frames=True)
                    report.add("fallback.drag_begins", "pass" if dragging else "fail",
                               f"right press in fallback mode -> dragActive={bool(dragging)}")
                    if dragging:
                        target = _zone_center(zones["pry"])
                        final, samples = fallback_drag_to(page, "__gwqa.cratePos()", target, top_y)
                        report.add("fallback.drag_clamped",
                                   "pass" if samples and all(_clamped_to_table(s, rect) for s in samples) else "fail",
                                   f"tableRect={rect} inset=0.06, samples={[[round(s[0], 3), round(s[2], 3)] for s in samples]}")
                        page.mouse_release("right")
                        phase = _wait_phase(page, "PRY_ZONE", 6)
                        page.wait_frames(0.7)
                        report.add("fallback.drag_into_pry_zone", "pass" if phase else "fail",
                                   f"phase={phase!r}, crate={page.evaluate('__gwqa.cratePos()')}")
                        if phase:
                            _wait_idle(page)
                            aim_override(page, page.evaluate("__gwqa.cratePos()"))
                            page.wait_frames(0.2)
                            prompt = page.wait_until(
                                "(() => { const p = GW.interaction.getPrompt(); return p || null; })()",
                                3, drive_frames=True)
                            report.add("fallback.aim_after_drag", "pass" if prompt == copy_pry else "fail",
                                       f"prompt={prompt!r} (expected {copy_pry!r})")
                            if prompt == copy_pry:
                                _left_click(page)
                                opened = _wait_phase(page, "LID_OPEN", 5)
                                report.add("fallback.left_click_action", "pass" if opened else "fail",
                                           f"left click in fallback mode -> phase={opened!r}")
                            else:
                                report.skip("fallback.left_click_action",
                                            "crosshair prompt was not PRY OPEN after keyboard aim")
                        else:
                            for check_id in ("fallback.aim_after_drag", "fallback.left_click_action"):
                                report.skip(check_id, "keyboard drag did not get the crate into the pry zone")
                    else:
                        for check_id in ("fallback.drag_clamped", "fallback.drag_into_pry_zone",
                                         "fallback.aim_after_drag", "fallback.left_click_action"):
                            report.skip(check_id, "right-button drag did not begin in fallback mode")
                else:
                    for check_id in flow_checks[1:]:
                        report.skip(check_id, "deterministic aim did not reach the crate; drag/click flow not attempted")
                page.wait_frames(0.2)
                report.screenshots.append({**_save_shot(page, out_dir / f"fallback-pry-{browser.name}.png", report),
                                           "label": "fallback-pry"})
        except Exception:
            report.add("fallback.flow_error", "fail", traceback.format_exc(limit=6))
            for check_id in flow_checks:
                if not any(c["id"] == check_id for c in report.checks):
                    report.skip(check_id, "aborted after harness error")
    except Exception:
        report.add("scenario.harness_error", "fail", traceback.format_exc(limit=6))
    finally:
        try:
            page.pump(0.3)
        except Exception:
            pass
        report.console = classify_events(page.cdp.events[event_start:])
        add_console_checks(report, "fallback", report.console)
        page.close()
    return report


# ---------------------------------------------------------------------------
# M2 helpers: start game, tech-board aiming/purchase, manual cycle driver
# ---------------------------------------------------------------------------
def _start_game(page: PageSession) -> bool:
    """Click PLAY with a trusted CDP click and wait for playing + control."""
    ui = snapshot_ui(page) or {}
    play_rect = ui.get("playRect")
    if not play_rect:
        return False
    page.bring_to_front()
    _click_center(page, play_rect)
    entered = page.wait_until("!!(window.GW && GW.app && GW.app.playing)", 8, drive_frames=True)
    lock = page.wait_until(
        "(() => { const i = __gwqa.input(); return i && (i.locked || i.fallback) ? i : null; })()",
        8, drive_frames=True)
    if lock and lock.get("locked"):
        page.relative_mouse(0, 0)
        page.wait_frames(0.1)
    return bool(entered and lock)


def _reload_page(page: PageSession, url: str) -> bool:
    page.cdp.phase = "reload"
    if not page.navigate(url):
        return False
    page.install_helpers()
    page.bring_to_front()
    page.pump(0.2)
    return True


def _state(page: PageSession) -> dict:
    return page.evaluate("__gwqa.stateData()") or {}


def _save_json(page: PageSession) -> dict | None:
    raw = page.evaluate("__gwqa.saveRaw()")
    if not raw:
        return None
    try:
        return json.loads(raw)
    except (TypeError, json.JSONDecodeError):
        return None


def _walk_to_board(page: PageSession, target: tuple[float, float] = (0.6, 1.7)) -> dict:
    """Walk around the table to the tech-board wall (live positions, no frozen units)."""
    page.evaluate("(() => { if (GW.interaction && GW.interaction.reset) GW.interaction.reset(GW.app.state); return true; })()")
    page.wait_frames(0.2)
    page.hold_key("KeyA", 1200)   # yaw=PI -> A strafes +x around the right end of the table
    page.hold_key("KeyW", 1150)   # +z past the table toward the board wall
    page.hold_key("KeyD", 1000)   # -x back towards the centre line
    for _ in range(10):
        player = snapshot_player(page) or {}
        dx = float(target[0]) - float(player.get("x", 0.0))
        dz = float(target[1]) - float(player.get("z", 0.0))
        if abs(dx) <= 0.3 and abs(dz) <= 0.3:
            break
        if abs(dx) > 0.25:
            page.hold_key("KeyA" if dx > 0 else "KeyD", max(80, min(400, int(abs(dx) / 3.0 * 1000))))
        if abs(dz) > 0.25:
            page.hold_key("KeyW" if dz > 0 else "KeyS", max(80, min(400, int(abs(dz) / 3.0 * 1000))))
    return snapshot_player(page) or {}


def _aim_board_node(page: PageSession, node_id: str, board_map: dict | None = None):
    """Aim at a tech-board node; returns (prompt, hit) after the real raycast."""
    board_map = board_map if board_map is not None else (page.evaluate("__gwqa.boardMap()") or {})
    entry = board_map.get(node_id) or {}
    point = entry.get("world")
    if not point:
        return None, None
    offsets = ((0.0, 0.0), (0.02, 0.0), (-0.02, 0.0), (0.0, 0.02), (0.0, -0.02), (0.04, 0.0), (0.04, 0.02))
    hit = None
    for off_x, off_y in offsets:
        aim_at(page, [point[0] + off_x, point[1] + off_y, point[2]], tolerance=0.006)
        page.wait_frames(0.1)
        hit = page.evaluate("__gwqa.hit()")
        if hit and hit.get("type") == "tech-board" and hit.get("nodeId") == node_id:
            break
    page.wait_frames(0.05)
    return page.evaluate("__gwqa.prompt()"), hit


def _click_current(page: PageSession) -> None:
    page.mouse_press("left")
    page.mouse_release("left")


def _buy_board_node(page: PageSession, node_id: str, board_map: dict) -> dict:
    """Aim at a node, click, verify purchase. One retry absorbs a swallowed click.

    The retry is recorded (attempt list + instrumentation) so an intermittent
    input problem cannot silently disappear from the report.
    """
    before = _state(page)
    attempts: list[dict] = []
    for attempt in range(2):
        prompt, hit = _aim_board_node(page, node_id, board_map)
        info = {
            "attempt": attempt,
            "prompt": prompt,
            "hit": hit,
            "mouse": [round(page.mouse_x), round(page.mouse_y)],
            "pre": page.evaluate(
                "(() => { const i = GW.interaction;"
                " return { lock: GW.input.getLockState ? GW.input.getLockState() : null,"
                " paused: !!(GW.app && GW.app.paused), ended: !!(GW.app && GW.app.ended),"
                " busy: i && i.isBusy ? i.isBusy() : null,"
                " debug: i && i.getDebug ? i.getDebug() : null,"
                " hit: __gwqa.hit(), prompt: __gwqa.prompt(),"
                " instr: window.__qaInstr || null }; })()"),
        }
        attempts.append(info)
        if not prompt:
            info["reason"] = "no prompt under crosshair"
            break
        _click_current(page)
        _wait_idle(page, timeout=4)
        page.wait_frames(0.15)
        after = _state(page)
        info["ok"] = node_id in (after.get("nodes") or [])
        info["foil_after"] = after.get("foil")
        if info["ok"]:
            break
    after = _state(page)
    result = {
        "ok": bool(attempts and attempts[-1].get("ok")),
        "retried": len(attempts) > 1 and bool(attempts[-1].get("ok")),
        "attempts": attempts,
        "prompt": attempts[-1].get("prompt") if attempts else None,
        "hit": attempts[-1].get("hit") if attempts else None,
        "before": before,
        "after": after,
        "instr": page.evaluate("window.__qaInstr || null"),
    }
    return result


def _board_prompt_map(page: PageSession) -> dict:
    return page.evaluate(
        "(() => { const s = GW.app.state; const B = GW.world.board; const out = {};"
        " if (!B || typeof B.promptFor !== 'function') return out;"
        " for (const n of GW.TUNING.nodes) { try { out[n.id] = B.promptFor(s, n.id); } catch (e) { out[n.id] = String(e); } }"
        " return out; })()") or {}


def _wait_rig_reset(page: PageSession, timeout: float = 10.0) -> bool:
    """Wait until the world rig has fully cycled back (lid closed, tray hidden, no tweens).

    Needed before starting the next manual crate cycle; boot's press-await can still be
    finishing its reset animation when the previous cycle's FOIL has already landed.
    """
    return bool(page.wait_until(
        "(() => { const w = __gwqa.world(); const r = w && w.rig;"
        " if (!r) return null;"
        " return (!r.lidOpen && !r.lidOpening && !r.busy && r.trayState === 'hidden') ? true : null; })()",
        timeout, drive_frames=True))


def _manual_cycle(page: PageSession, stage: str = "press") -> dict:
    """Drive one manual crate cycle with trusted input; no assertions, returns facts."""
    info: dict = {"ok": False, "stage": "start", "prompts": [], "foil_before": None, "foil_after": None}
    try:
        _wait_rig_reset(page)
        copy_prompts = page.evaluate(
            "({drag: GW.COPY.prompt.drag, pry: GW.COPY.prompt.pry, pick: GW.COPY.prompt.pick,"
            " tear: GW.COPY.prompt.tear, lift: GW.COPY.prompt.lift, recycle: GW.COPY.prompt.recycle})") or {}
        world = page.evaluate("__gwqa.world()") or {}
        zones = world.get("zones") or {}
        top_y = float(world.get("tableTopY") or 0.95)
        crate = _walk_to_pallet(page)
        if not crate:
            info["reason"] = "no crate"
            return info
        prompt, _hit = _aim_and_prompt(page, crate)
        info["prompts"].append(prompt)
        if prompt != copy_prompts.get("drag"):
            info["reason"] = f"crate prompt {prompt!r} != drag prompt"
            return info
        page.mouse_press("right")
        dragging = page.wait_until("!!(GW.world.drag && GW.world.drag.isDragging())", 2, drive_frames=True)
        if not dragging:
            page.mouse_release("right")
            info["reason"] = "drag did not begin"
            return info
        info["stage"] = "drag"
        drag_object_to(page, "__gwqa.cratePos()",
                       _zone_center(zones.get("pry") or {"minX": -1.5, "maxX": -0.8, "minZ": -0.35, "maxZ": 0.35}), top_y)
        page.mouse_release("right")
        if not _wait_phase(page, "PRY_ZONE", 5):
            info["reason"] = "crate did not reach PRY_ZONE"
            return info
        page.wait_frames(0.7)
        if stage == "pry":
            info["ok"] = True
            return info
        _wait_idle(page)
        prompt, _hit = _aim_and_prompt(page, page.evaluate("__gwqa.cratePos()"))
        info["prompts"].append(prompt)
        _click_current(page)
        # Crowbar merges pry+lift, so the phase can jump straight to TRAY_ON_TABLE.
        phase = page.wait_until(
            "(() => { const r = GW.interaction.getRig();"
            " return r && (r.phase === 'LID_OPEN' || r.phase === 'TRAY_ON_TABLE') ? r.phase : null; })()",
            5, drive_frames=True)
        if not phase:
            # One retry absorbs a click swallowed by a still-running world tween.
            _wait_idle(page)
            _wait_rig_reset(page, timeout=4)
            prompt, _hit = _aim_and_prompt(page, page.evaluate("__gwqa.cratePos()"))
            info["prompts"].append(prompt)
            _click_current(page)
            phase = page.wait_until(
                "(() => { const r = GW.interaction.getRig();"
                " return r && (r.phase === 'LID_OPEN' || r.phase === 'TRAY_ON_TABLE') ? r.phase : null; })()",
                5, drive_frames=True)
        if not phase:
            info["reason"] = "pry did not open the lid"
            info["debug"] = _interaction_debug(page)
            return info
        info["stage"] = "pry"
        if phase == "LID_OPEN":
            _wait_idle(page)
            prompt, _hit = _aim_and_prompt(page, page.evaluate("__gwqa.cratePos()"))
            info["prompts"].append(prompt)
            _click_current(page)
            if not _wait_phase(page, "TRAY_ON_TABLE", 5):
                info["reason"] = "lift did not place the tray"
                return info
        info["stage"] = "lift"
        _wait_idle(page)
        page.hold_key("KeyA", 340)  # side-step so the open crate cannot hide the tray
        for index in range(3):
            bars = page.evaluate("__gwqa.bars()") or []
            if index >= len(bars):
                info["reason"] = f"bar {index} missing"
                return info
            prompt, _hit = _aim_and_prompt(page, bars[index])
            info["prompts"].append(prompt)
            _click_current(page)
            if not page.wait_until(
                    f"(() => {{ const r = __gwqa.rig(); return r && r.bars[{index}] && r.bars[{index}].picked ? true : null; }})()",
                    5, drive_frames=True):
                info["reason"] = f"bar {index} pick failed"
                return info
            _wait_idle(page)
            bars = page.evaluate("__gwqa.bars()") or []
            prompt, _hit = _aim_and_prompt(page, bars[index])
            info["prompts"].append(prompt)
            _click_current(page)
            if not page.wait_until(
                    f"(() => {{ const r = __gwqa.rig(); return r && r.bars[{index}] && r.bars[{index}].torn ? true : null; }})()",
                    5, drive_frames=True):
                info["reason"] = f"bar {index} tear failed"
                return info
            _wait_idle(page)
            page.wait_frames(0.3)
        info["stage"] = "torn"
        if stage == "torn":
            info["ok"] = True
            return info
        page.wait_until(
            "(() => { const w = __gwqa.world(); const s = w && w.barStates;"
            " return s && s.length === 3 && s.every((x) => x === 'dropped') ? s : null; })()",
            4, drive_frames=True)
        prompt, _hit = _aim_and_prompt(page, page.evaluate("__gwqa.trayPos()"))
        info["prompts"].append(prompt)
        foil_before = (_state(page) or {}).get("foil")
        info["foil_before"] = foil_before
        page.mouse_press("right")
        dragging = page.wait_until("!!(GW.world.drag && GW.world.drag.isDragging())", 2, drive_frames=True)
        if not dragging:
            page.mouse_release("right")
            info["reason"] = "tray drag did not begin"
            return info
        drag_object_to(page, "__gwqa.trayPos()",
                       _zone_center(zones.get("press") or {"minX": 1.85, "maxX": 2.35, "minZ": -0.38, "maxZ": 0.38}),
                       top_y, tolerance=0.05)
        page.mouse_release("right")
        if not _wait_phase(page, "PRESSING", 5):
            info["reason"] = "tray did not reach PRESSING"
            return info
        page.wait_frames(0.3)
        target = (int(foil_before) if isinstance(foil_before, (int, float)) else 0) + 3
        foil_after = page.wait_until(
            f"(() => {{ const f = __gwqa.foil(); return (typeof f === 'number' && f >= {target}) ? f : null; }})()",
            10, drive_frames=True)
        info["foil_after"] = foil_after
        if foil_after is None:
            info["reason"] = "FOIL did not increase by 3"
            return info
        page.wait_frames(0.4)
        info["stage"] = "press"
        info["ok"] = True
        return info
    except Exception as exc:
        info["error"] = str(exc) + "\n" + traceback.format_exc(limit=3)
        return info


# ---------------------------------------------------------------------------
# Scenario: M2 tech board - locked gates, C1/C2, all 13 nodes with QA foil
# ---------------------------------------------------------------------------
# Node costs are read live from GW.TUNING.nodes inside the scenario; this tuple is
# only the dependency-safe purchase order (tuning may be rebalanced without QA churn).
M2_BUY_ORDER = (
    "t1-crowbar", "t1-tongs", "t1-gloves", "t1-peeler",
    "t2-conveyor", "t2-winder", "t2-chute",
    "t2-pulley", "t2-secondline",
    "t3-magnet", "t3-ratchet", "t3-xray", "t3-goldentongs",
)


def run_m2_board_scenario(browser: Browser, build_uri: str, out_dir: Path) -> ScenarioReport:
    report = ScenarioReport("m2board")
    report.url = build_uri + "?qa=1"
    page = PageSession(browser, "m2board")
    event_start = len(page.cdp.events)
    try:
        page.cdp.phase = "m2board-load"
        if not page.navigate(report.url):
            report.add("m2.board.load", "fail", "load timeout")
            return report
        report.add("m2.board.load", "pass", "build loaded with ?qa=1")
        page.install_helpers()
        page.bring_to_front()
        if not _start_game(page):
            report.add("m2.board.start", "fail", "could not start the game (PLAY/pointer lock)")
            return report
        report.add("m2.board.start", "pass", "PLAY + pointer lock or fallback")
        # Lightweight instrumentation: count real onPrimary dispatches and core buyNode
        # results so a swallowed click can never masquerade as a game-rule failure.
        page.evaluate(
            "(() => { window.__qaInstr = { primary: 0, buys: [], lockChanges: [], blurs: 0 };"
            " const I = GW.interaction; const origPrimary = I.onPrimary;"
            " I.onPrimary = function () { window.__qaInstr.primary += 1; return origPrimary.apply(this, arguments); };"
            " const origBuy = GW.core.buyNode;"
            " GW.core.buyNode = function (s, id) { const r = origBuy.apply(this, arguments);"
            "   window.__qaInstr.buys.push({ id: id, ok: !!(r && r.ok), reason: (r && r.reason) || null });"
            "   return r; };"
            " document.addEventListener('pointerlockchange', function () {"
            "   window.__qaInstr.lockChanges.push(document.pointerLockElement ? document.pointerLockElement.tagName : null);"
            " }, true);"
            " window.addEventListener('blur', function () { window.__qaInstr.blurs += 1; }, true);"
            " return true; })()")
        copy = page.evaluate("({installed: GW.COPY.board.installed, buy: GW.COPY.board.buy,"
                             " lockedT1: GW.COPY.board.completeChallengeOne, lockedT2: GW.COPY.board.completeChallengeTwo,"
                             " requires: GW.COPY.board.requires, notEnough: GW.COPY.board.notEnough,"
                             " claim: GW.COPY.prompt.claim, eat: GW.COPY.prompt.eat, eatBlocked: GW.COPY.prompt.eatBlocked})") or {}
        all_ids = [node["id"] for node in (page.evaluate("GW.TUNING.nodes") or [])]
        node_meta = {node["id"]: node for node in (page.evaluate("GW.TUNING.nodes") or [])}
        live_costs = {node_id: int(node_meta[node_id]["cost"]) for node_id in all_ids}
        live_cost_sum = sum(live_costs.values())
        report.environment["node_costs"] = live_costs
        page.evaluate("__gwqa.patchState({foil: 1000})")
        page.wait_frames(0.1)

        # -- reach the tech board ---------------------------------------
        player = _walk_to_board(page)
        board_info = page.evaluate("__gwqa.boardInfo()")
        board_map = page.evaluate("__gwqa.boardMap()")
        board_center = page.evaluate("({x: GW.world.anchors.techBoard.x, y: GW.world.anchors.techBoard.y, z: GW.world.anchors.techBoard.z})")
        distance = math.sqrt(
            (float(board_center["x"]) - float(player.get("x", 0))) ** 2
            + (float(board_center["y"]) - 1.6) ** 2
            + (float(board_center["z"]) - float(player.get("z", 0))) ** 2
        ) if board_center else 99.0
        report.add("m2.board.reachable", "pass" if board_info and distance <= 2.4 else "fail",
                   f"player={player}, board={board_center}, distance={distance:.2f}m (interact range 2.4m)")
        map_ids = set((board_map or {}).keys())
        report.add("m2.board.map", "pass" if map_ids == set(all_ids) and len(all_ids) == 13 else "fail",
                   f"aimable nodes={len(map_ids)}/13; missing={sorted(set(all_ids) - map_ids)}; extra={sorted(map_ids - set(all_ids))}")
        report.add("m2.board.interactables", "pass" if board_info and board_info.get("interactables", 0) >= 1 else "fail",
                   f"boardInfo={board_info}")
        buttons = page.evaluate("__gwqa.domButtons()") or {}
        no_buttons = buttons.get("hud") == 0 and buttons.get("total") == 4
        report.add("m2.board.no_buttons", "pass" if no_buttons else "fail",
                   f"DOM buttons={buttons} (only the 4 title/end text options, 0 in the HUD)")
        report.screenshots.append({**_save_shot(page, out_dir / f"m2-board-locked-{browser.name}.png", report),
                                   "label": "m2-board-locked"})

        # -- locked gates before C1: T1 needs C1, T3 needs C2 -------------
        prompt_t1, hit_t1 = _aim_board_node(page, "t1-crowbar", board_map)
        report.add("m2.board.locked_t1", "pass" if prompt_t1 == copy.get("lockedT1") and hit_t1 and hit_t1.get("nodeId") == "t1-crowbar" else "fail",
                   f"crowbar prompt={prompt_t1!r} (expected {copy.get('lockedT1')!r}), hit={hit_t1}")
        hover = (page.evaluate("__gwqa.boardInfo()") or {}).get("hover")
        report.add("m2.board.hover", "pass" if hover == "t1-crowbar" else "fail",
                   f"board.getHover()={hover!r} after aiming at t1-crowbar")
        before = _state(page)
        _click_current(page)
        _wait_idle(page, 3)
        page.wait_frames(0.1)
        after = _state(page)
        report.add("m2.board.locked_buy_blocked",
                   "pass" if after.get("nodes") == before.get("nodes") and after.get("foil") == before.get("foil") else "fail",
                   f"left click on locked node: nodes {before.get('nodes')} -> {after.get('nodes')}, foil {before.get('foil')} -> {after.get('foil')}")
        prompt_t3, _hit = _aim_board_node(page, "t3-magnet", board_map)
        report.add("m2.board.locked_t3", "pass" if prompt_t3 == copy.get("lockedT2") else "fail",
                   f"t3-magnet prompt={prompt_t3!r} (expected {copy.get('lockedT2')!r})")
        prompt_req, _hit = _aim_board_node(page, "t2-conveyor", board_map)
        expected_req = str(copy.get("requires") or "").replace("{name}", "Crowbar")
        report.add("m2.board.requires_gate", "pass" if prompt_req == expected_req else "fail",
                   f"t2-conveyor prompt={prompt_req!r} (expected {expected_req!r})")

        # -- C1 completion through one real crate cycle (seeded 14/15) ----
        page.evaluate("__gwqa.patchState({chocolatesRecycled: 14, foil: 1000})")
        cycle = _manual_cycle(page, stage="press")
        report.add("m2.board.c1_cycle", "pass" if cycle.get("ok") else "fail",
                   f"manual crate cycle={_truncate(cycle, 600)}")
        state = _state(page)
        derived = page.evaluate("__gwqa.derivedInfo()") or {}
        ui = snapshot_ui(page) or {}
        report.add("m2.board.c1_complete",
                   "pass" if state.get("challenge") == 2 and (state.get("chocolatesRecycled") or 0) >= 15 else "fail",
                   f"challenge={state.get('challenge')}, chocolatesRecycled={state.get('chocolatesRecycled')}, foil={state.get('foil')}")
        report.add("m2.board.c1_unlock_t1", "pass" if derived.get("t1Unlocked") else "fail",
                   f"derived.t1Unlocked={derived.get('t1Unlocked')} at challenge {derived.get('challenge')}")
        report.add("m2.board.c1_hud", "pass" if "CHALLENGE 2/3" in (ui.get("hudChallenge") or "") else "fail",
                   f"HUD challenge={ui.get('hudChallenge')!r}")

        # -- back to the board: T1 buyable, T3 still locked, poor/requires gates
        player = _walk_to_board(page)
        board_map = page.evaluate("__gwqa.boardMap()") or board_map
        prompt_t1, _hit = _aim_board_node(page, "t1-crowbar", board_map)
        expected_buy = str(copy.get("buy") or "").replace("{cost}", str(live_costs["t1-crowbar"]))
        report.add("m2.board.t1_buyable", "pass" if prompt_t1 == expected_buy else "fail",
                   f"crowbar prompt={prompt_t1!r} (expected {expected_buy!r})")
        prompt_t3, _hit = _aim_board_node(page, "t3-magnet", board_map)
        report.add("m2.board.t3_still_locked", "pass" if prompt_t3 == copy.get("lockedT2") else "fail",
                   f"t3-magnet prompt={prompt_t3!r} at challenge 2")
        page.evaluate("__gwqa.patchState({foil: 0})")
        page.wait_frames(0.1)
        prompt_poor, _hit = _aim_board_node(page, "t1-crowbar", board_map)
        report.add("m2.board.insufficient_foil", "pass" if prompt_poor == copy.get("notEnough") else "fail",
                   f"0 FOIL prompt={prompt_poor!r} (expected {copy.get('notEnough')!r})")
        before = _state(page)
        _click_current(page)
        _wait_idle(page, 3)
        after = _state(page)
        report.add("m2.board.poor_buy_blocked",
                   "pass" if after.get("nodes") == before.get("nodes") else "fail",
                   f"nodes {before.get('nodes')} -> {after.get('nodes')} with 0 FOIL")
        page.evaluate("__gwqa.patchState({foil: 5000})")
        page.wait_frames(0.1)
        prompt_req, _hit = _aim_board_node(page, "t1-tongs", board_map)
        expected_req = str(copy.get("requires") or "").replace("{name}", "Crowbar")
        report.add("m2.board.requires_before_owned", "pass" if prompt_req == expected_req else "fail",
                   f"tongs before crowbar prompt={prompt_req!r} (expected {expected_req!r})")

        # -- buy all 13 nodes in dependency order -------------------------
        seed_foil = int((_state(page) or {}).get("foil") or 0)
        spent = 0
        bought: list[str] = []
        buy_error = None
        buy_started = time.monotonic()
        for node_id in M2_BUY_ORDER:
            expected = str(copy.get("buy") or "").replace("{cost}", str(live_costs[node_id]))
            result = _buy_board_node(page, node_id, board_map)
            prompt = result.get("prompt")
            after = result.get("after") or {}
            before_foil = float((result.get("before") or {}).get("foil") or 0)
            after_foil = float(after.get("foil") or 0)
            cost = live_costs[node_id]
            # Passive machine income starts the moment the first machine is owned,
            # so allow a small auto-production drift around the exact cost.
            auto_rate = float((page.evaluate("__gwqa.derivedInfo()") or {}).get("autoRate") or 0.0)
            tolerance = max(3.0, auto_rate * 1.5 + 3.0)
            delta = before_foil - after_foil
            prompt_ok = prompt == expected
            ok = (prompt_ok and result.get("ok") and node_id in (after.get("nodes") or [])
                  and abs(delta - cost) <= tolerance)
            report.add(f"m2.board.buy_{node_id}", "pass" if ok else "fail",
                       f"prompt={prompt!r}, owned={node_id in (after.get('nodes') or [])}, "
                       f"FOIL delta={delta:.2f} (cost {cost}, autoRate {auto_rate}, tolerance {tolerance:.1f}), "
                       f"nodes={len(after.get('nodes') or [])}/13, retried={bool(result.get('retried'))}"
                       + ("" if ok else f", expected prompt={expected!r}, "
                                          f"attempts={_truncate(result.get('attempts'), 900)}, "
                                          f"instr={_truncate(result.get('instr'), 400)}"))
            if not ok:
                buy_error = f"{node_id}: purchase verification failed"
                break
            bought.append(node_id)
            spent += cost
            if node_id == "t2-chute":
                page.wait_frames(0.3)
                c2_state = _state(page)
                c2_derived = page.evaluate("__gwqa.derivedInfo()") or {}
                c2_ui = snapshot_ui(page) or {}
                report.add("m2.board.c2_complete",
                           "pass" if c2_state.get("challenge") == 3 and c2_derived.get("automationCount") == 3 else "fail",
                           f"after conveyor+winder+chute: challenge={c2_state.get('challenge')}, "
                           f"automationCount={c2_derived.get('automationCount')}")
                report.add("m2.board.c2_unlock_t3", "pass" if c2_derived.get("t3Unlocked") else "fail",
                           f"derived.t3Unlocked={c2_derived.get('t3Unlocked')}")
                report.add("m2.board.c2_hud", "pass" if "CHALLENGE 3/3" in (c2_ui.get("hudChallenge") or "") else "fail",
                           f"HUD challenge={c2_ui.get('hudChallenge')!r}")
        if not bought or buy_error:
            for node_id in M2_BUY_ORDER[len(bought):]:
                if not any(c["id"] == f"m2.board.buy_{node_id}" for c in report.checks):
                    report.skip(f"m2.board.buy_{node_id}", buy_error or "earlier purchase failed")
        state = _state(page)
        all_ids_set = set(all_ids)
        report.add("m2.board.all_nodes",
                   "pass" if set(state.get("nodes") or []) == all_ids_set else "fail",
                   f"owned {len(state.get('nodes') or [])}/13: {sorted(state.get('nodes') or [])}")
        # Passive auto income is allowed on top of the exact FOIL ledger; the upper
        # bound uses the maximum possible rate (all machines: 30/sec) over the loop.
        loop_seconds = time.monotonic() - buy_started
        min_expected = seed_foil - live_cost_sum
        max_expected = min_expected + 30.0 * loop_seconds + 10.0
        actual_foil = float(state.get("foil") or 0)
        report.add("m2.board.foil_ledger",
                   "pass" if min_expected - 1.0 <= actual_foil <= max_expected else "fail",
                   f"FOIL ledger: start {seed_foil}, costs {live_cost_sum}, passive income allowed; "
                   f"expected [{min_expected:.0f} .. {max_expected:.0f}], actual {actual_foil:.2f} "
                   f"(loop {loop_seconds:.1f}s)")
        prompts = _board_prompt_map(page)
        instr = page.evaluate("window.__qaInstr || null") or {}
        lock_changes = instr.get("lockChanges") or []
        stable = (instr.get("blurs") == 0 and len(lock_changes) <= 1
                  and bool((page.evaluate("GW.input.getLockState()") or {}).get("locked")))
        report.add("m2.board.session_stable", "pass" if stable else "fail",
                   f"input instrumentation during board flow: {_truncate(instr, 600)} "
                   f"(one lock change = initial grant is expected; blurs/lock losses are bugs)")
        report.add("m2.board.click_dispatch",
                   "pass" if (instr.get("primary") or 0) >= len(bought) and instr.get("buys") else "fail",
                   f"onPrimary dispatches={instr.get('primary')}, core.buyNode calls={len(instr.get('buys') or [])} "
                   f"for {len(bought)} successful purchases")
        installed_bad = [node_id for node_id in all_ids if prompts.get(node_id) != copy.get("installed")]
        report.add("m2.board.installed_text",
                   "pass" if not installed_bad else "fail",
                   f"13/13 board.promptFor == INSTALLED" if not installed_bad else f"not INSTALLED: {installed_bad}, map={_truncate(prompts, 600)}")
        sample_prompts = {}
        for node_id in ("t1-crowbar", "t2-secondline", "t3-goldentongs"):
            prompt, _hit = _aim_board_node(page, node_id, board_map)
            sample_prompts[node_id] = prompt
        report.add("m2.board.installed_hover_text",
                   "pass" if all(value == copy.get("installed") for value in sample_prompts.values()) else "fail",
                   f"aimed prompts={sample_prompts}")
        automation = page.evaluate("__gwqa.automationInfo()")
        final_derived = page.evaluate("__gwqa.derivedInfo()") or {}
        report.add("m2.board.inspection_mode",
                   "pass" if final_derived.get("isInspecting") and final_derived.get("challenge") == 3 else "fail",
                   f"derived: isInspecting={final_derived.get('isInspecting')}, challenge={final_derived.get('challenge')}, "
                   f"checkRate={final_derived.get('checkRate')}")
        if automation and automation.get("available") and isinstance(automation.get("state"), dict):
            auto_state = automation["state"]
            expected_flags = ["crowbar", "tongs", "peeler", "gloves", "conveyor", "winder", "chute",
                              "pulley", "secondLine", "magnet", "ratchet", "xray", "goldenTongs"]
            flags_on = all(auto_state.get(flag) is True for flag in expected_flags)
            report.add("m2.board.automation_scene",
                       "pass" if auto_state.get("built") is True and flags_on else "fail",
                       f"objects.getAutomationState()={_truncate(auto_state, 500)}")
            speed = auto_state.get("speed")
            report.add("m2.board.action_speed_gloves",
                       "pass" if isinstance(speed, (int, float)) and abs(float(speed) - 0.6) <= 0.05 else "fail",
                       f"objects.getAutomationState().speed={speed} with Work Gloves owned (expected 0.6)")
        else:
            report.skip("m2.board.automation_scene",
                        "M2 world automation-state API not present in this build (world task-8 in progress)")
            report.skip("m2.board.action_speed_gloves", "objects.getAutomationState() not available")
        report.screenshots.append({**_save_shot(page, out_dir / f"m2-board-owned-{browser.name}.png", report),
                                   "label": "m2-board-owned"})
        console = classify_events(page.cdp.events[event_start:])
        report.console = console
        add_console_checks(report, "m2board", console)
    except Exception:
        report.add("m2.board.harness_error", "fail", traceback.format_exc(limit=6))
        report.console = classify_events(page.cdp.events[event_start:])
        add_console_checks(report, "m2board", report.console)
    finally:
        page.close()
    return report


# ---------------------------------------------------------------------------
# Scenario: M2 Sugar Rush - eat, block, countdown, expire and eat again
# ---------------------------------------------------------------------------
def run_m2_sugar_scenario(browser: Browser, build_uri: str, out_dir: Path) -> ScenarioReport:
    report = ScenarioReport("m2sugar")
    report.url = build_uri + "?qa=1"
    page = PageSession(browser, "m2sugar")
    event_start = len(page.cdp.events)
    try:
        page.cdp.phase = "m2sugar-load"
        if not page.navigate(report.url):
            report.add("m2.sugar.load", "fail", "load timeout")
            return report
        report.add("m2.sugar.load", "pass", "build loaded with ?qa=1")
        page.install_helpers()
        page.bring_to_front()
        if not _start_game(page):
            report.add("m2.sugar.start", "fail", "could not start the game")
            return report
        report.add("m2.sugar.start", "pass", "PLAY + pointer lock or fallback")
        copy = page.evaluate("({eat: GW.COPY.prompt.eat, eatBlocked: GW.COPY.prompt.eatBlocked})") or {}
        cycle = _manual_cycle(page, stage="torn")
        report.add("m2.sugar.cycle", "pass" if cycle.get("ok") else "fail",
                   f"manual cycle to torn tray={_truncate(cycle, 500)}")
        if not cycle.get("ok"):
            return report
        page.wait_until(
            "(() => { const w = __gwqa.world(); const s = w && w.barStates;"
            " return s && s.length === 3 && s.every((x) => x === 'dropped') ? s : null; })()",
            4, drive_frames=True)
        page.wait_frames(0.2)
        duration_before = page.evaluate("__gwqa.actionDuration(300)")
        derived_before = page.evaluate("__gwqa.derivedInfo()") or {}
        bars = page.evaluate("__gwqa.bars()") or []
        prompt, _hit = _aim_and_prompt(page, bars[0])
        report.add("m2.sugar.eat_prompt", "pass" if prompt == copy.get("eat") else "fail",
                   f"chocolate prompt={prompt!r} (expected {copy.get('eat')!r}), player={snapshot_player(page)}")
        _click_current(page)
        sugar = page.wait_until(
            "(() => { const s = __gwqa.sugar(); return s && s.active ? s : null; })()", 3, drive_frames=True) or {}
        # Let the HUD frame update (sugar banner unhides on the next render tick).
        page.wait_until("(() => { const s = __gwqa.sugar(); return s && s.hudVisible ? true : null; })()",
                        2, drive_frames=True)
        sugar_after = page.evaluate("__gwqa.sugar()") or {}
        derived_after = page.evaluate("__gwqa.derivedInfo()") or {}
        duration_after = page.evaluate("__gwqa.actionDuration(300)")
        report.add("m2.sugar.start_120s",
                   "pass" if (sugar_after.get("msLeft") or 0) >= 119000 and (sugar_after.get("msLeft") or 0) <= 120000 else "fail",
                   f"sugarRushMsLeft={sugar_after.get('msLeft')} after eating a chocolate")
        report.add("m2.sugar.hud",
                   "pass" if sugar_after.get("hudVisible") and "SUGAR RUSH" in (sugar_after.get("hudLabel") or "") else "fail",
                   f"hudVisible={sugar_after.get('hudVisible')}, hudLabel={sugar_after.get('hudLabel')!r}")
        shorten_ok = (isinstance(duration_before, (int, float)) and isinstance(duration_after, (int, float))
                      and abs(float(duration_before) - 300.0) < 1e-6
                      and abs(float(duration_after) - 300.0 / 1.6) <= 2.0)
        report.add("m2.sugar.action_shorten", "pass" if shorten_ok else "fail",
                   f"core.actionDuration(300): {duration_before} -> {duration_after} ms "
                   f"(actionTimeMult {derived_before.get('actionTimeMult')} -> {derived_after.get('actionTimeMult')}, 1/1.6 expected)")
        report.screenshots.append({**_save_shot(page, out_dir / f"m2-sugar-active-{browser.name}.png", report),
                                   "label": "m2-sugar-active"})
        bars = page.evaluate("__gwqa.bars()") or []
        ms_before = sugar_after.get("msLeft") or 0
        prompt, _hit = _aim_and_prompt(page, bars[1])
        report.add("m2.sugar.block_prompt", "pass" if prompt == copy.get("eatBlocked") else "fail",
                   f"second chocolate prompt={prompt!r} (expected {copy.get('eatBlocked')!r})")
        toast = None
        if prompt == copy.get("eatBlocked"):
            _click_current(page)
            page.wait_frames(0.4)
            toast = (snapshot_ui(page) or {}).get("toast")
        rig_after = page.evaluate("__gwqa.rig()") or {}
        ms_after_block = page.evaluate("__gwqa.sugar().msLeft") or 0
        blocked_ok = (prompt == copy.get("eatBlocked")
                      and ms_after_block < ms_before + 2000
                      and not ((rig_after.get("bars") or [{}] * 2)[1].get("eaten")))
        report.add("m2.sugar.reblocked", "pass" if blocked_ok else "fail",
                   f"second eat blocked: prompt={prompt!r}, toast={toast!r}, "
                   f"msLeft {ms_before:.0f} -> {ms_after_block:.0f}, bars={_truncate(rig_after.get('bars'))}")
        page.wait_frames(1.2)
        ms_later = page.evaluate("__gwqa.sugar().msLeft") or 0
        label_later = (page.evaluate("__gwqa.sugar()") or {}).get("hudLabel")
        countdown_ok = 800 <= (ms_before - ms_later) <= 3500
        report.add("m2.sugar.countdown", "pass" if countdown_ok else "fail",
                   f"sugarRushMsLeft {ms_before:.0f} -> {ms_later:.0f} (~1.2s of game time), HUD={label_later!r}")
        page.evaluate("__gwqa.patchState({sugarRushMsLeft: 300})")
        expired = page.wait_until(
            "(() => { const s = __gwqa.sugar(); return s && s.active === false ? s : null; })()", 3, drive_frames=True)
        sugar_expired = page.evaluate("__gwqa.sugar()") or {}
        report.add("m2.sugar.expires",
                   "pass" if expired and not sugar_expired.get("hudVisible") else "fail",
                   f"after 300ms seed: active={sugar_expired.get('active')}, hudVisible={sugar_expired.get('hudVisible')}")
        bars = page.evaluate("__gwqa.bars()") or []
        prompt, _hit = _aim_and_prompt(page, bars[2] if len(bars) > 2 else bars[0])
        report.add("m2.sugar.eat_prompt_after_end", "pass" if prompt == copy.get("eat") else "fail",
                   f"prompt after buff ended={prompt!r} (expected {copy.get('eat')!r})")
        _click_current(page)
        sugar_again = page.wait_until(
            "(() => { const s = __gwqa.sugar(); return s && s.active ? s : null; })()", 3, drive_frames=True) or {}
        report.add("m2.sugar.eat_after_end", "pass" if (sugar_again.get("msLeft") or 0) >= 119000 else "fail",
                   f"eaten again after buff ended: sugarRushMsLeft={sugar_again.get('msLeft')}")
        page.evaluate("__gwqa.patchState({nodes: ['t2-conveyor', 't2-winder', 't2-chute'], sugarRushMsLeft: 0})")
        page.wait_frames(0.1)
        base_rate = (page.evaluate("__gwqa.derivedInfo()") or {}).get("autoRate")
        page.evaluate("__gwqa.patchState({sugarRushMsLeft: 60000})")
        page.wait_frames(0.1)
        sugar_rate = (page.evaluate("__gwqa.derivedInfo()") or {}).get("autoRate")
        mult = (float(sugar_rate) / float(base_rate)) if base_rate else 0.0
        report.add("m2.sugar.auto_mult", "pass" if abs(mult - 1.25) <= 0.001 else "fail",
                   f"derived.autoRate {base_rate} -> {sugar_rate} with Sugar Rush (expected x1.25 = {float(base_rate) * 1.25 if base_rate else 0})")
        report.console = classify_events(page.cdp.events[event_start:])
        add_console_checks(report, "m2sugar", report.console)
    except Exception:
        report.add("m2.sugar.harness_error", "fail", traceback.format_exc(limit=6))
        report.console = classify_events(page.cdp.events[event_start:])
        add_console_checks(report, "m2sugar", report.console)
    finally:
        page.close()
    return report


# ---------------------------------------------------------------------------
# Scenario: M2 save / CONTINUE reload / autosave / corrupt-save grace
# ---------------------------------------------------------------------------
def run_m2_save_scenario(browser: Browser, build_uri: str, out_dir: Path) -> ScenarioReport:
    report = ScenarioReport("m2save")
    report.url = build_uri + "?qa=1"
    page = PageSession(browser, "m2save")
    event_start = len(page.cdp.events)
    try:
        page.cdp.phase = "m2save-load"
        if not page.navigate(report.url):
            report.add("m2.save.load", "fail", "load timeout")
            return report
        report.add("m2.save.load", "pass", "build loaded with ?qa=1")
        page.install_helpers()
        page.bring_to_front()
        if not _start_game(page):
            report.add("m2.save.start", "fail", "could not start the game")
            return report
        # Canonical state via the game's own save API (QA-granted progress).
        page.evaluate("__gwqa.patchState({version: 1, started: true, foil: 42, chocolatesRecycled: 15,"
                      " cratesOpened: 5, nodes: ['t1-crowbar'], challenge: 2, huntCrates: 0, huntGolden: 0,"
                      " elapsedMs: 123456, sugarRushMsLeft: 0})")
        page.wait_frames(0.2)
        page.evaluate("GW.app.qa.saveNow()")
        page.wait_frames(0.1)
        save = _save_json(page)
        canonical = (isinstance(save, dict)
                     and save.get("version") == 1 and save.get("started") is True
                     and save.get("foil") == 42 and save.get("chocolatesRecycled") == 15
                     and save.get("nodes") == ["t1-crowbar"] and save.get("challenge") == 2
                     and (save.get("elapsedMs") or 0) >= 123456)
        report.add("m2.save.write", "pass" if canonical else "fail",
                   f"localStorage['golden-wrapper-save'] canonical={canonical}, payload={_truncate(save, 500)}")
        save_data = page.evaluate("__gwqa.saveData()") or {}
        report.add("m2.save.canonical",
                   "pass" if save_data.get("foil") == 42 and save_data.get("challenge") == 2
                   and save_data.get("nodes") == ["t1-crowbar"] and save_data.get("started") is True else "fail",
                   f"core.save.load()={_truncate(save_data, 400)}")

        # Reload -> CONTINUE visible and restores exactly
        if not _reload_page(page, report.url):
            report.add("m2.save.reload", "fail", "reload timeout")
            return report
        ui = snapshot_ui(page) or {}
        continue_visible = not bool((ui.get("cont") or {}).get("hidden"))
        report.add("m2.save.continue_visible", "pass" if continue_visible else "fail",
                   f"CONTINUE hidden={(ui.get('cont') or {}).get('hidden')}, saveHas={page.evaluate('__gwqa.saveHas()')}")
        report.screenshots.append({**_save_shot(page, out_dir / f"m2-title-continue-{browser.name}.png", report),
                                   "label": "m2-title-continue"})
        if continue_visible:
            page.bring_to_front()
            _click_center(page, (ui.get("cont") or {}).get("rect") or [0, 0, 0, 0])
            page.wait_until("!!(window.GW && GW.app && GW.app.playing)", 8, drive_frames=True)
            page.wait_until("(() => { const i = __gwqa.input(); return i && (i.locked || i.fallback) ? i : null; })()",
                            8, drive_frames=True)
            page.wait_frames(0.3)
        state = _state(page)
        mode = page.evaluate("__gwqa.stateMode()")
        restored = (mode == "continue" and state.get("foil") == 42 and state.get("challenge") == 2
                    and state.get("nodes") == ["t1-crowbar"] and state.get("chocolatesRecycled") == 15
                    and (state.get("elapsedMs") or 0) >= 123456)
        report.add("m2.save.restore", "pass" if restored else "fail",
                   f"CONTINUE loaded: mode={mode}, state={_truncate(state, 500)}")
        world = page.evaluate("__gwqa.world()") or {}
        ui_after = snapshot_ui(page) or {}
        rebuilt = (world.get("built") is True and world.get("crate")
                   and (page.evaluate("__gwqa.boardInfo()") or {}).get("ready") is True
                   and ui_after.get("hudFoil") == "42")
        report.add("m2.save.world_rebuild", "pass" if rebuilt else "fail",
                   f"objects.isBuilt={world.get('built')}, crate={world.get('crate')}, board={page.evaluate('__gwqa.boardInfo()')}, HUD FOIL={ui_after.get('hudFoil')!r}")
        report.screenshots.append({**_save_shot(page, out_dir / f"m2-continue-state-{browser.name}.png", report),
                                   "label": "m2-continue-state"})

        # Autosave interval: mutate through the harness, wait > T.save.intervalMs
        page.evaluate("__gwqa.patchState({foil: 77})")
        saved_before = _save_json(page) or {}
        page.wait_frames(3.4)
        saved_after = _save_json(page) or {}
        autosave_ok = (saved_after.get("foil") == 77
                       and (saved_after.get("elapsedMs") or 0) > (saved_before.get("elapsedMs") or 0))
        report.add("m2.save.autosave", "pass" if autosave_ok else "fail",
                   f"after 3.4s: saved foil {saved_before.get('foil')} -> {saved_after.get('foil')}, "
                   f"elapsed {saved_before.get('elapsedMs')} -> {saved_after.get('elapsedMs')}")

        # Corrupt save: title falls back gracefully, PLAY still works
        page.evaluate("localStorage.setItem('golden-wrapper-save', '{\"version\":1,broken')")
        if not _reload_page(page, report.url):
            report.add("m2.save.corrupt_reload", "fail", "reload timeout")
            return report
        ui = snapshot_ui(page) or {}
        continue_hidden = bool((ui.get("cont") or {}).get("hidden"))
        save_has = page.evaluate("__gwqa.saveHas()")
        ok = False
        if ui.get("playRect"):
            ok = _start_game(page)
        report.add("m2.save.corrupt_graceful",
                   "pass" if continue_hidden and save_has is False and ok else "fail",
                   f"corrupt save: CONTINUE hidden={continue_hidden}, saveHas={save_has}, PLAY works={ok}")

        # -- CONTINUE with huntGolden=1: re-emit restored golden exactly once --
        page.cdp.phase = "m2save-restored-golden"
        if not _reload_page(page, report.url):
            report.add("m2.save.restored_golden_visible", "fail", "reload timeout")
            return report
        if not _start_game(page):
            report.add("m2.save.restored_golden_visible", "fail", "could not start the game for the golden-save setup")
            return report
        page.evaluate("__gwqa.patchState({version: 1, started: true, foil: 50, chocolatesRecycled: 30,"
                      " cratesOpened: 10, nodes: ['t1-crowbar', 't1-tongs', 't1-peeler',"
                      " 't2-conveyor', 't2-winder', 't2-chute'], challenge: 3, huntCrates: 40,"
                      " huntGolden: 1, elapsedMs: 200000, sugarRushMsLeft: 0})")
        page.wait_frames(0.1)
        page.evaluate("GW.app.qa.saveNow()")
        page.wait_frames(0.1)
        saved_golden = _save_json(page) or {}
        if not _reload_page(page, report.url):
            report.add("m2.save.restored_golden_visible", "fail", "reload timeout")
            return report
        page.evaluate(
            "(() => { window.__qaSpawnCalls = 0; window.__qaGoldenEvents = [];"
            " const O = GW.world && GW.world.objects;"
            " if (O && typeof O.spawnGolden === 'function') {"
            "   const orig = O.spawnGolden;"
            "   window.__qaOrigSpawnGolden = orig;"
            "   O.spawnGolden = function () { window.__qaSpawnCalls += 1; return orig.apply(this, arguments); };"
            " }"
            " if (GW.core && typeof GW.core.tick === 'function') {"
            "   const tick0 = GW.core.tick;"
            "   GW.core.tick = function (state, dt) {"
            "     const out = tick0(state, dt);"
            "     const arr = (out && out.length) ? out : (state && state.events);"
            "     if (Array.isArray(arr)) {"
            "       for (const e of arr) if (e && e.type === 'goldenSpawn') window.__qaGoldenEvents.push({restored: !!e.restored});"
            "     }"
            "     return out;"
            "   };"
            " }"
            " return true; })()")
        ui = snapshot_ui(page) or {}
        continue_visible = not bool((ui.get("cont") or {}).get("hidden"))
        if not continue_visible:
            report.add("m2.save.restored_golden_visible", "fail",
                       f"CONTINUE not visible for huntGolden=1 save; saved={_truncate(saved_golden, 300)}")
            return report
        page.bring_to_front()
        _click_center(page, (ui.get("cont") or {}).get("rect") or [0, 0, 0, 0])
        page.wait_until("!!(window.GW && GW.app && GW.app.playing)", 8, drive_frames=True)
        page.wait_until("(() => { const i = __gwqa.input(); return i && (i.locked || i.fallback) ? i : null; })()",
                        8, drive_frames=True)
        page.wait_frames(1.5)
        golden_pos = page.evaluate("__gwqa.goldenPos()")
        golden_state = page.evaluate("__gwqa.goldenState()")
        spawn_calls = page.evaluate("window.__qaSpawnCalls")
        golden_events = page.evaluate("window.__qaGoldenEvents") or []
        state = _state(page)
        restored_visible = bool(golden_pos) and bool((golden_state or {}).get("visible"))
        report.add("m2.save.restored_golden_visible",
                   "pass" if restored_visible and state.get("huntGolden") == 1 else "fail",
                   f"CONTINUE save with huntGolden=1: goldenPos={golden_pos}, goldenState={golden_state}, "
                   f"state.huntGolden={state.get('huntGolden')}")
        single_spawn = (spawn_calls == 1 and len(golden_events) == 1
                        and golden_events[0].get("restored") is True)
        report.add("m2.save.restored_golden_single_spawn",
                   "pass" if single_spawn else "fail",
                   f"objects.spawnGolden calls={spawn_calls}, goldenSpawn events={golden_events} (expect exactly one restored:true)")
        claim_prompt_expected = page.evaluate("GW.COPY.prompt.claim")
        prompt = None
        if golden_pos:
            prompt, _hit = _aim_and_prompt(page, golden_pos)
        report.add("m2.save.restored_golden_claimable",
                   "pass" if prompt == claim_prompt_expected else "fail",
                   f"golden prompt={prompt!r} (expected {claim_prompt_expected!r})")
        if prompt == claim_prompt_expected:
            _click_current(page)
            ending = page.wait_until("(() => { const e = __gwqa.endInfo(); return e && e.visible ? e : null; })()",
                                     8, drive_frames=True)
            save_after = page.evaluate("__gwqa.saveRaw()")
            report.add("m2.save.restored_golden_ending",
                       "pass" if ending and not save_after else "fail",
                       f"endingVisible={bool(ending)}, saveSlotAfterEnd={'cleared' if not save_after else 'still present'} "
                       f"(a finished CONTINUE run must clear its save)")
        else:
            report.skip("m2.save.restored_golden_ending", "golden wrapper was not claimable")
        report.console = classify_events(page.cdp.events[event_start:])
        add_console_checks(report, "m2save", report.console)
    except Exception:
        report.add("m2.save.harness_error", "fail", traceback.format_exc(limit=6))
        report.console = classify_events(page.cdp.events[event_start:])
        add_console_checks(report, "m2save", report.console)
    finally:
        page.close()
    return report


# ---------------------------------------------------------------------------
# Scenario: M2 DEMO read-only isolation + forced golden path
# ---------------------------------------------------------------------------
def run_m2_demo_scenario(browser: Browser, build_uri: str, out_dir: Path) -> ScenarioReport:
    report = ScenarioReport("m2demo")
    report.url = build_uri + "?qa=1"
    page = PageSession(browser, "m2demo")
    event_start = len(page.cdp.events)
    try:
        page.cdp.phase = "m2demo-load"
        if not page.navigate(report.url):
            report.add("m2.demo.load", "fail", "load timeout")
            return report
        report.add("m2.demo.load", "pass", "build loaded with ?qa=1")
        page.install_helpers()
        page.bring_to_front()
        if not _start_game(page):
            report.add("m2.demo.setup", "fail", "could not start the game")
            return report
        # Create an active CONTINUE save first.
        page.evaluate("__gwqa.patchState({version: 1, started: true, foil: 42, chocolatesRecycled: 15,"
                      " cratesOpened: 5, nodes: ['t1-crowbar'], challenge: 2, elapsedMs: 123456, sugarRushMsLeft: 0})")
        page.wait_frames(0.1)
        page.evaluate("GW.app.qa.saveNow()")
        page.wait_frames(0.1)
        save_before = page.evaluate("__gwqa.saveRaw()")
        if not _reload_page(page, report.url):
            report.add("m2.demo.reload", "fail", "reload timeout")
            return report
        ui = snapshot_ui(page) or {}
        continue_visible = not bool((ui.get("cont") or {}).get("hidden"))
        if not continue_visible:
            report.add("m2.demo.continue_present", "fail", "active save missing before DEMO")
            return report
        report.add("m2.demo.continue_present", "pass", "active CONTINUE save present before DEMO")
        page.bring_to_front()
        _click_center(page, (ui.get("demo") or {}).get("rect") or [0, 0, 0, 0])
        page.wait_until("!!(window.GW && GW.app && GW.app.playing)", 8, drive_frames=True)
        page.wait_until("(() => { const i = __gwqa.input(); return i && (i.locked || i.fallback) ? i : null; })()",
                        8, drive_frames=True)
        page.wait_frames(0.3)
        page.evaluate("__gwqa.instrumentGolden()")
        demo = page.evaluate("__gwqa.demoInfo()") or {}
        state = _state(page)
        mode = page.evaluate("__gwqa.stateMode()")
        demo_state_ok = (mode == "demo" and (state.get("foil") or 0) >= 80 and state.get("challenge") == 3
                         and len(state.get("nodes") or []) >= 9 and demo.get("badgeVisible"))
        report.add("m2.demo.mode_state", "pass" if demo_state_ok else "fail",
                   f"mode={mode}, foil={state.get('foil')}, challenge={state.get('challenge')}, "
                   f"nodes={len(state.get('nodes') or [])}, demo={_truncate(demo, 400)}")
        report.add("m2.demo.badge", "pass" if demo.get("badgeVisible") and "DEMO" in (demo.get("badgeText") or "") else "fail",
                   f"badgeVisible={demo.get('badgeVisible')}, badgeText={demo.get('badgeText')!r}")
        page.evaluate("__gwqa.patchState({foil: 4321})")
        page.wait_frames(0.3)
        report.add("m2.demo.save_isolated_live",
                   "pass" if page.evaluate("__gwqa.saveRaw()") == save_before else "fail",
                   "DEMO live mutation must not write the active save slot")
        report.screenshots.append({**_save_shot(page, out_dir / f"m2-demo-hud-{browser.name}.png", report),
                                   "label": "m2-demo-hud"})
        # Forced golden wrapper after TUNING.demo.goldenAfterMs
        golden_after = page.evaluate("GW.TUNING.demo.goldenAfterMs")
        spawned = page.wait_until(
            "(() => { const d = __gwqa.stateData(); return d && d.huntGolden === 1 ? true : null; })()",
            max(8.0, float(golden_after or 6000) / 1000.0 + 6.0), drive_frames=True)
        golden_pos = page.evaluate("__gwqa.goldenPos()")
        golden_state = page.evaluate("__gwqa.goldenState()")
        report.add("m2.demo.golden_spawn",
                   "pass" if spawned and golden_pos else "fail",
                   f"huntGolden after ~{golden_after}ms demo: state={spawned}, goldenPos={golden_pos}, goldenState={golden_state}")
        if spawned and golden_pos:
            # M3: glowing golden visual + beam, no auto/duplicate claim while idle.
            page.wait_frames(1.0)
            visuals = page.evaluate("__gwqa.goldenVisuals()") or {}
            inspection = page.evaluate("__gwqa.inspectionInfo()") or {}
            stats = page.evaluate("__gwqa.goldenStats()") or {}
            idle_state = _state(page)
            idle_ended = page.evaluate("__gwqa.stateEnded()")
            report.add("m2.demo.golden_visual",
                       "pass" if visuals.get("goldenVisible") and (visuals.get("goldenChildSprites") or 0) > 0 else "fail",
                       f"goldenVisible={visuals.get('goldenVisible')}, childSprites={visuals.get('goldenChildSprites')}, "
                       f"glowSprites={visuals.get('glowSprites')}, beamVisible={visuals.get('beamVisible')}")
            report.add("m2.demo.golden_no_auto_claim",
                       "pass" if not idle_ended else "fail",
                       f"after 1s idle: ended={idle_ended}, huntGolden={idle_state.get('huntGolden')}")
            report.add("m2.demo.golden_single_spawn",
                       "pass" if stats.get("objectSpawns") == 1 and len(stats.get("spawnEvents") or []) == 1 else "fail",
                       f"objects.spawnGolden calls={stats.get('objectSpawns')}, goldenSpawn events={stats.get('spawnEvents')}")
            demo_world = inspection.get("worldInspection") or {}
            demo_dim = demo_world.get("dim")
            demo_vis = (demo_world.get("goldenActive") is True or demo_world.get("inspecting") is True
                        or (isinstance(demo_dim, (int, float)) and float(demo_dim) < 0.9))
            if inspection.get("linePaused") is True or demo_vis:
                report.add("m2.demo.line_pause", "pass",
                           f"inspection state={_truncate(inspection, 400)}")
            elif demo_world:
                report.add("m2.demo.line_pause", "fail",
                           f"golden spawned but inspection/line state is not active: {_truncate(inspection, 400)}")
            else:
                report.skip("m2.demo.line_pause",
                            "M3 world inspection/line-pause visual not present in this build (world task-13 in progress)")
            prompt, _hit = _aim_and_prompt(page, golden_pos)
            claim_prompt = page.evaluate("GW.COPY.prompt.claim")
            report.add("m2.demo.claim_prompt", "pass" if prompt == claim_prompt else "fail",
                       f"golden prompt={prompt!r} (expected {claim_prompt!r})")
            _click_current(page)
            ended = page.wait_until("(() => { const e = __gwqa.endInfo(); return e && e.visible ? e : null; })()",
                                    8, drive_frames=True)
            end_info = page.evaluate("__gwqa.endInfo()") or {}
            facts = end_info.get("facts") or {}
            credits = end_info.get("credits") or {}
            facts_expected = {key: value for _fid, key, value in EXPECTED_FACTS}
            facts_ok = all(facts.get(key) == value for key, value in facts_expected.items())
            credit_blob = " ".join(str(value or "") for value in credits.values())
            credits_ok = ("three.js r158" in credit_blob and "MIT" in credit_blob
                          and "primitives" in (credits.get("art") or "")
                          and "No characters" in (credits.get("noCopyright") or "")
                          and bool(credits.get("design")))
            report.add("m2.demo.ending", "pass" if ended and end_info.get("visible") else "fail",
                       f"ending visible={end_info.get('visible')}, mode still demo={page.evaluate('__gwqa.stateMode()')}")
            report.add("m2.demo.ending_facts", "pass" if facts_ok else "fail",
                       f"F1-F5={facts}")
            report.add("m2.demo.ending_credits", "pass" if credits_ok else "fail",
                       f"credits={_truncate(credits, 500)}")
            demo_fit = page.evaluate("__gwqa.endFit()")
            demo_fit_problems = _ending_fit_problems(demo_fit)
            report.add("m2.demo.ending_no_scroll", "pass" if not demo_fit_problems else "fail",
                       f"1280x720 demo ending fit problems={demo_fit_problems}")
            report.screenshots.append({**_save_shot(page, out_dir / f"m2-demo-ending-{browser.name}.png", report),
                                       "label": "m2-demo-ending"})
            save_after_end = page.evaluate("__gwqa.saveRaw()")
            report.add("m2.demo.save_isolated_after_end",
                       "pass" if save_after_end == save_before else "fail",
                       "DEMO ending must not overwrite/clear the active CONTINUE save")
        else:
            for check_id in ("m2.demo.claim_prompt", "m2.demo.ending", "m2.demo.ending_facts",
                             "m2.demo.ending_credits", "m2.demo.save_isolated_after_end"):
                report.skip(check_id, "DEMO golden wrapper did not spawn in this build (M3 golden path not complete)")
        # Reload: the active CONTINUE save must still be intact after DEMO
        if not _reload_page(page, report.url):
            report.add("m2.demo.reload_after", "fail", "reload timeout")
            return report
        ui = snapshot_ui(page) or {}
        save_data = page.evaluate("__gwqa.saveData()") or {}
        preserved = (not bool((ui.get("cont") or {}).get("hidden"))
                     and save_data.get("foil") == 42 and save_data.get("challenge") == 2
                     and save_data.get("nodes") == ["t1-crowbar"])
        report.add("m2.demo.continue_preserved", "pass" if preserved else "fail",
                   f"after DEMO: CONTINUE hidden={(ui.get('cont') or {}).get('hidden')}, saveData={_truncate(save_data, 400)}")
        report.console = classify_events(page.cdp.events[event_start:])
        add_console_checks(report, "m2demo", report.console)
    except Exception:
        report.add("m2.demo.harness_error", "fail", traceback.format_exc(limit=6))
        report.console = classify_events(page.cdp.events[event_start:])
        add_console_checks(report, "m2demo", report.console)
    finally:
        page.close()
    return report


# ---------------------------------------------------------------------------
# M3 helpers: sequential challenge run, forced golden spawn, ending checks
# ---------------------------------------------------------------------------
M3_CHALLENGE_BUY_ORDER = ("t1-crowbar", "t1-tongs", "t1-peeler", "t2-conveyor", "t2-winder", "t2-chute")


def _format_game_time(ms: object) -> str:
    total = max(0, int(math.floor(float(ms or 0) / 1000.0)))
    return f"{total // 60}:{total % 60:02d}"


def _force_golden_spawn(page: PageSession, timeout: float = 10.0):
    """Seed huntCrates to just below the hard guard so the next inspected crate spawns
    the golden wrapper through the real core.tick -> goldenSpawn -> boot/world path."""
    guard = page.evaluate("(GW.core.goldenGuard ? GW.core.goldenGuard(GW.app.state) : GW.TUNING.golden.guard)")
    guard = int(guard or 220)
    page.evaluate(f"__gwqa.patchState({{huntCrates: {guard - 1}}})")
    page.wait_frames(0.2)
    spawned = page.wait_until(
        "(() => { const d = __gwqa.stateData(); return d && d.huntGolden === 1 ? true : null; })()",
        timeout, drive_frames=True)
    page.wait_frames(1.0)  # let boot handle goldenSpawn -> world golden + beam
    return spawned, guard


def _buy_challenge2_nodes(page: PageSession, report: ScenarioReport, prefix: str = "m3.run") -> dict:
    _walk_to_board(page)
    board_map = page.evaluate("__gwqa.boardMap()") or {}
    meta = {node["id"]: node for node in (page.evaluate("GW.TUNING.nodes") or [])}
    results = {}
    for node_id in M3_CHALLENGE_BUY_ORDER:
        result = _buy_board_node(page, node_id, board_map)
        expected_cost = int(meta[node_id]["cost"])
        after = result.get("after") or {}
        before_foil = float((result.get("before") or {}).get("foil") or 0)
        auto_rate = float((page.evaluate("__gwqa.derivedInfo()") or {}).get("autoRate") or 0.0)
        tolerance = max(3.0, auto_rate * 1.5 + 3.0)
        delta = before_foil - float(after.get("foil") or 0)
        ok = (bool(result.get("ok")) and node_id in (after.get("nodes") or [])
              and abs(delta - expected_cost) <= tolerance)
        results[node_id] = {"ok": ok, "cost": expected_cost, "delta": delta, "prompt": result.get("prompt")}
        report.add(f"{prefix}.buy_{node_id}", "pass" if ok else "fail",
                   f"cost={expected_cost}, FOIL delta={delta:.2f}, owned={node_id in (after.get('nodes') or [])}, "
                   f"prompt={result.get('prompt')!r}")
    return {"ok": all(item["ok"] for item in results.values()), "board_map": board_map}


def _ending_fit_problems(fit: dict | None) -> list[str]:
    problems: list[str] = []
    if not fit:
        return ["end-fit probe missing"]
    if fit.get("inner") != [VIEWPORT_WIDTH, VIEWPORT_HEIGHT]:
        problems.append(f"viewport={fit.get('inner')}")
    if fit.get("deScroll") != fit.get("deClient"):
        problems.append(f"document scroll={fit.get('deScroll')} client={fit.get('deClient')}")
    scroll = fit.get("screenScroll") or [0, 0]
    client = fit.get("screenClient") or [0, 0]
    if scroll[0] > client[0] + 1 or scroll[1] > client[1] + 1:
        problems.append(f"end-screen scroll={scroll} client={client}")
    grid = fit.get("grid") or [0, 0, 0, 0]
    if not (grid[0] >= -1 and grid[1] >= -1 and grid[2] <= VIEWPORT_WIDTH + 1 and grid[3] <= VIEWPORT_HEIGHT + 1):
        problems.append(f"end-grid out of viewport={grid}")
    credits = fit.get("credits") or [0, 0, 0, 0]
    if credits[3] > VIEWPORT_HEIGHT + 1 or credits[2] > VIEWPORT_WIDTH + 1:
        problems.append(f"credits clipped={credits}")
    actions = fit.get("actions") or [0, 0, 0, 0]
    if actions[3] > VIEWPORT_HEIGHT + 1 or actions[2] > VIEWPORT_WIDTH + 1:
        problems.append(f"PLAY AGAIN clipped={actions}")
    return problems


def run_m3_run_scenario(browser: Browser, build_uri: str, out_dir: Path) -> ScenarioReport:
    """Real sequential C1 -> C2 -> C3 run, forced golden spawn, claim and ending page."""
    report = ScenarioReport("m3run")
    report.url = build_uri + "?qa=1"
    page = PageSession(browser, "m3run")
    event_start = len(page.cdp.events)
    try:
        page.cdp.phase = "m3run-load"
        if not page.navigate(report.url):
            report.add("m3.run.load", "fail", "load timeout")
            return report
        report.add("m3.run.load", "pass", "build loaded with ?qa=1")
        page.install_helpers()
        page.bring_to_front()
        if not _start_game(page):
            report.add("m3.run.start", "fail", "could not start the game")
            return report
        report.add("m3.run.start", "pass", "PLAY + pointer lock or fallback")
        page.evaluate("__gwqa.instrumentGolden()")
        copy = page.evaluate("({claim: GW.COPY.prompt.claim, hint: GW.COPY.prompt.goldenClose})") or {}
        page.evaluate("__gwqa.patchState({foil: 3000, chocolatesRecycled: 14, cratesOpened: 2,"
                      " challenge: 1, nodes: [], huntCrates: 0, huntGolden: 0, elapsedMs: 0,"
                      " sugarRushMsLeft: 0, started: true})")
        page.wait_frames(0.2)

        # -- C1: one real crate cycle takes 14 -> 17 recycled -------------
        cycle = _manual_cycle(page, stage="press")
        report.add("m3.run.c1_cycle", "pass" if cycle.get("ok") else "fail",
                   f"manual crate cycle={_truncate(cycle, 600)}")
        state = _state(page)
        ui = snapshot_ui(page) or {}
        report.add("m3.run.c1_complete",
                   "pass" if state.get("challenge") == 2 and (state.get("chocolatesRecycled") or 0) >= 15 else "fail",
                   f"challenge={state.get('challenge')}, chocolatesRecycled={state.get('chocolatesRecycled')}, foil={state.get('foil')}")
        report.add("m3.run.c1_hud", "pass" if "CHALLENGE 2/3" in (ui.get("hudChallenge") or "") else "fail",
                   f"HUD={ui.get('hudChallenge')!r}")

        # -- C2: buy the six dependency nodes through the real board -------
        buys = _buy_challenge2_nodes(page, report)
        state = _state(page)
        derived = page.evaluate("__gwqa.derivedInfo()") or {}
        ui = snapshot_ui(page) or {}
        c2_ok = (state.get("challenge") == 3 and (derived.get("automationCount") or 0) >= 3
                 and derived.get("isInspecting") is True)
        report.add("m3.run.c2_complete", "pass" if c2_ok else "fail",
                   f"challenge={state.get('challenge')}, automationCount={derived.get('automationCount')}, "
                   f"isInspecting={derived.get('isInspecting')}, nodes={state.get('nodes')}")
        report.add("m3.run.c2_hud", "pass" if "CHALLENGE 3/3" in (ui.get("hudChallenge") or "") else "fail",
                   f"HUD={ui.get('hudChallenge')!r}")
        report.add("m3.run.inspection_mode",
                   "pass" if derived.get("isInspecting") and derived.get("challenge") == 3 else "fail",
                   f"derived.isInspecting={derived.get('isInspecting')}, checkRate={derived.get('checkRate')}, "
                   f"cratesPerSecond={derived.get('cratesPerSecond')}")
        report.screenshots.append({**_save_shot(page, out_dir / f"m3-inspection-{browser.name}.png", report),
                                   "label": "m3-inspection"})

        # -- golden spawn through the real hunt guard ----------------------
        spawned, guard = _force_golden_spawn(page)
        visuals = page.evaluate("__gwqa.goldenVisuals()") or {}
        inspection = page.evaluate("__gwqa.inspectionInfo()") or {}
        stats = page.evaluate("__gwqa.goldenStats()") or {}
        spawn_events = stats.get("spawnEvents") or []
        report.add("m3.golden.spawn",
                   "pass" if spawned and visuals.get("goldenVisible") and visuals.get("goldenPos") else "fail",
                   f"guard={guard}, huntGolden={(inspection.get('huntGolden'))}, "
                   f"goldenVisible={visuals.get('goldenVisible')}, goldenPos={visuals.get('goldenPos')}, "
                   f"huntCrates={inspection.get('huntCrates')}")
        report.add("m3.golden.single_spawn",
                   "pass" if stats.get("objectSpawns") == 1 and len(spawn_events) == 1 else "fail",
                   f"objects.spawnGolden calls={stats.get('objectSpawns')}, core spawn count={stats.get('coreSpawns')}, "
                   f"goldenSpawn events={spawn_events}")
        glowing = bool(visuals.get("goldenChildSprites")) or (visuals.get("glowSprites") or 0) > 0
        report.add("m3.golden.glowing", "pass" if glowing and visuals.get("goldenVisible") else "fail",
                   f"glow sprites={visuals.get('glowSprites')}, golden child sprites={visuals.get('goldenChildSprites')}, "
                   f"glowOpacity={visuals.get('glowOpacity')}")
        report.add("m3.golden.beam",
                   "pass" if visuals.get("beamVisible") and (visuals.get("beamMeshes") or 0) >= 1 else "fail",
                   f"beamMeshes={visuals.get('beamMeshes')}, beamVisible={visuals.get('beamVisible')}, "
                   f"beamPos={visuals.get('beamPos')}")
        world_inspection = inspection.get("worldInspection") or {}
        dim = world_inspection.get("dim")
        vis_active = (world_inspection.get("goldenActive") is True
                      or world_inspection.get("inspecting") is True
                      or (isinstance(dim, (int, float)) and float(dim) < 0.9))
        if inspection.get("linePaused") is True or vis_active:
            report.add("m3.golden.line_pause", "pass",
                       f"inspection state={_truncate(inspection, 500)}")
        elif world_inspection:
            report.add("m3.golden.line_pause", "fail",
                       f"golden spawned but inspection/line state is not active: {_truncate(inspection, 500)}")
        else:
            report.skip("m3.golden.line_pause",
                        "M3 world inspection/line-pause visual not present in this build (world task-13 in progress); "
                        f"state.linePaused={inspection.get('linePaused')}")

        # no auto claim / no duplicate spawn while the player does nothing
        page.wait_frames(1.5)
        idle_state = _state(page)
        idle_end = page.evaluate("__gwqa.endInfo()") or {}
        idle_ended = page.evaluate("__gwqa.stateEnded()")
        idle_stats = page.evaluate("__gwqa.goldenStats()") or {}
        report.add("m3.golden.no_auto_claim",
                   "pass" if not idle_ended and not idle_end.get("visible") and idle_state.get("huntGolden") == 1 else "fail",
                   f"after 1.5s idle: ended={idle_ended}, endVisible={idle_end.get('visible')}, "
                   f"huntGolden={idle_state.get('huntGolden')}")
        report.add("m3.golden.no_duplicate",
                   "pass" if idle_stats.get("objectSpawns") == 1 and len(idle_stats.get("spawnEvents") or []) == 1 else "fail",
                   f"objects.spawnGolden calls={idle_stats.get('objectSpawns')}, "
                   f"goldenSpawn events={idle_stats.get('spawnEvents')}")

        # -- hover: prompt must be CLAIM THE GOLDEN WRAPPER, no auto claim --
        golden_pos = visuals.get("goldenPos")
        aim_at(page, golden_pos) if golden_pos else None
        page.wait_frames(0.2)
        prompt = page.wait_until("(() => { const p = GW.interaction.getPrompt(); return p || null; })()",
                                 3, drive_frames=True)
        hit = page.evaluate("__gwqa.hit()")
        report.add("m3.golden.hover_prompt",
                   "pass" if prompt == copy.get("claim") and hit and hit.get("type") == "golden" else "fail",
                   f"prompt={prompt!r} (expected {copy.get('claim')!r}), hit={hit}")
        page.wait_frames(0.8)
        still_open = _state(page)
        still_ended = page.evaluate("__gwqa.stateEnded()")
        report.add("m3.golden.hover_no_auto_claim",
                   "pass" if not still_ended else "fail",
                   f"after hovering 0.8s ended={still_ended}")
        report.screenshots.append({**_save_shot(page, out_dir / f"m3-golden-hover-{browser.name}.png", report),
                                   "label": "m3-golden-hover"})

        # -- claim: one ending, one claim --------------------------------
        claims_before = (page.evaluate("__gwqa.goldenStats()") or {}).get("claims")
        _click_current(page)
        ended = page.wait_until("(() => { const e = __gwqa.endInfo(); return e && e.visible ? e : null; })()",
                                6, drive_frames=True)
        state_after = _state(page)
        state_ended = page.evaluate("__gwqa.stateEnded()")
        end_info = page.evaluate("__gwqa.endInfo()") or {}
        stats_after = page.evaluate("__gwqa.goldenStats()") or {}
        report.add("m3.claim.ends_once",
                   "pass" if ended and state_ended else "fail",
                   f"ended={state_ended}, end-screen visible={end_info.get('visible')}")
        report.add("m3.claim.single_claim",
                   "pass" if stats_after.get("claims") == 1 and stats_after.get("claimOk") == 1 else "fail",
                   f"core.claimGolden calls={stats_after.get('claims')}, ok={stats_after.get('claimOk')}, "
                   f"before={claims_before}")
        if (page.evaluate("!!(GW.world && GW.world.fx && GW.world.fx.goldenBurst)")):
            report.add("m3.claim.golden_burst",
                       "pass" if (stats_after.get("bursts") or 0) >= 1 else "fail",
                       f"fx.goldenBurst calls on claim={stats_after.get('bursts')}")
        else:
            report.skip("m3.claim.golden_burst", "fx.goldenBurst not present in this build")
        expected = {
            "time": _format_game_time(state_after.get("elapsedMs")),
            "chocolates": str(int(math.floor(float(state_after.get("chocolatesRecycled") or 0)))),
            "crates": str(int(math.floor(float(state_after.get("cratesOpened") or 0)))),
        }
        stats_ok = (end_info.get("time") == expected["time"]
                    and end_info.get("chocolates") == expected["chocolates"]
                    and end_info.get("crates") == expected["crates"])
        report.add("m3.ending.stats", "pass" if stats_ok else "fail",
                   f"ending T/C/C={end_info.get('time')!r}/{end_info.get('chocolates')!r}/{end_info.get('crates')!r}, "
                   f"state expected {expected}")
        facts = end_info.get("facts") or {}
        facts_expected = {key: value for _fid, key, value in EXPECTED_FACTS}
        report.add("m3.ending.facts",
                   "pass" if all(facts.get(key) == value for key, value in facts_expected.items()) else "fail",
                   f"F1-F5={facts}")
        credits = end_info.get("credits") or {}
        blob = " ".join(str(value or "") for value in credits.values())
        credits_ok = ("three.js r158" in blob and "MIT" in blob
                      and "primitives" in (credits.get("art") or "")
                      and "No characters" in (credits.get("noCopyright") or "")
                      and "system fonts" in (credits.get("fonts") or "")
                      and "AI tools" in (credits.get("aiTools") or "")
                      and bool(credits.get("design")))
        report.add("m3.ending.credits", "pass" if credits_ok else "fail", f"credits={_truncate(credits, 500)}")
        fit = page.evaluate("__gwqa.endFit()")
        fit_problems = _ending_fit_problems(fit)
        report.add("m3.ending.no_scroll", "pass" if not fit_problems else "fail",
                   f"1280x720 ending page fit problems={fit_problems}, fit={_truncate(fit, 500)}")
        report.screenshots.append({**_save_shot(page, out_dir / f"m3-ending-{browser.name}.png", report),
                                   "label": "m3-ending"})

        # duplicate clicks after the ending must be inert (no second end/claim)
        _click_current(page)
        _click_current(page)
        page.wait_frames(0.4)
        stats_dup = page.evaluate("__gwqa.goldenStats()") or {}
        end_dup = page.evaluate("__gwqa.endInfo()") or {}
        report.add("m3.claim.duplicate_click_ignored",
                   "pass" if stats_dup.get("claims") == 1 and end_dup.get("visible") else "fail",
                   f"claims after 2 extra clicks={stats_dup.get('claims')}, endVisible={end_dup.get('visible')}")
        save_after_end = page.evaluate("__gwqa.saveRaw()")
        report.add("m3.ending.save_cleared",
                   "pass" if not save_after_end else "fail",
                   f"save slot after a finished real run={'cleared' if not save_after_end else 'PRESENT'}")

        # -- PLAY AGAIN: fresh game, save still cleared ------------------
        ui_after = snapshot_ui(page) or {}
        again_rect = ui_after.get("againRect")
        if again_rect:
            page.bring_to_front()
            _click_center(page, again_rect)
            replaying = page.wait_until("!!(window.GW && GW.app && GW.app.playing)", 8, drive_frames=True)
            page.wait_frames(0.4)
        else:
            replaying = False
        fresh = _state(page)
        ui_fresh = snapshot_ui(page) or {}
        input_fresh = page.evaluate("__gwqa.input()") or {}
        fresh_ok = (replaying and fresh.get("foil") == 0 and fresh.get("challenge") == 1
                    and (fresh.get("nodes") or []) == [] and fresh.get("started") is False)
        report.add("m3.playagain.fresh_game", "pass" if fresh_ok else "fail",
                   f"playing={bool(replaying)}, state={_truncate(fresh, 400)}")
        report.add("m3.playagain.ui_reset",
                   "pass" if (ui_fresh.get("hudFoil") == "0" and (ui_fresh.get("end") or {}).get("hidden")
                              and (ui_fresh.get("title") or {}).get("hidden")) else "fail",
                   f"HUD FOIL={ui_fresh.get('hudFoil')!r}, endHidden={(ui_fresh.get('end') or {}).get('hidden')}, "
                   f"titleHidden={(ui_fresh.get('title') or {}).get('hidden')}")
        report.add("m3.playagain.save_cleared",
                   "pass" if not page.evaluate("__gwqa.saveRaw()") and page.evaluate("__gwqa.saveHas()") is False else "fail",
                   "PLAY AGAIN starts a new game and must not resurrect the finished save")
        report.add("m3.playagain.control_lock",
                   "pass" if input_fresh.get("locked") or input_fresh.get("fallback") else "fail",
                   f"input after PLAY AGAIN={input_fresh}")
        report.screenshots.append({**_save_shot(page, out_dir / f"m3-playagain-{browser.name}.png", report),
                                   "label": "m3-playagain"})
        report.console = classify_events(page.cdp.events[event_start:])
        add_console_checks(report, "m3run", report.console)
    except Exception:
        report.add("m3.run.harness_error", "fail", traceback.format_exc(limit=6))
        report.console = classify_events(page.cdp.events[event_start:])
        add_console_checks(report, "m3run", report.console)
    finally:
        page.close()
    return report



# ---------------------------------------------------------------------------
# M4 helpers/scenarios: layout+DPR, long-run stability, offline, five QA runs
# ---------------------------------------------------------------------------
M4_LAYOUT_COMBOS = (
    (1280, 720, 1.0), (1280, 720, 1.5), (1280, 720, 2.0),
    (1920, 1080, 1.0), (1920, 1080, 1.5), (1920, 1080, 2.0),
)


def _png_size(path: Path) -> tuple[int, int] | None:
    try:
        data = path.read_bytes()[:32]
    except OSError:
        return None
    if len(data) < 24 or data[:8] != b"\x89PNG\r\n\x1a\n":
        return None
    return int.from_bytes(data[16:20], "big"), int.from_bytes(data[20:24], "big")


def _inside(rect: list[float] | None, width: int, height: int, pad: float = 1.0) -> bool:
    if not rect:
        return False
    return rect[0] >= -pad and rect[1] >= -pad and rect[2] <= width + pad and rect[3] <= height + pad


def _m4_title_problems(fit: dict, width: int, height: int) -> list[str]:
    problems: list[str] = []
    if not fit:
        return ["layout probe missing"]
    if fit.get("inner") != [width, height]:
        problems.append(f"inner={fit.get('inner')}")
    if fit.get("deScroll") != fit.get("deClient"):
        problems.append(f"document scroll={fit.get('deScroll')} client={fit.get('deClient')}")
    body = fit.get("bodyScroll") or [0, 0]
    if body[0] > width or body[1] > height:
        problems.append(f"body scroll={body}")
    if fit.get("scrollXY") != [0, 0]:
        problems.append(f"scrollXY={fit.get('scrollXY')}")
    title = fit.get("title") or {}
    if title.get("hidden"):
        problems.append("title hidden")
    rect = title.get("rect") or [0, 0, 0, 0]
    if not (rect[0] <= 0.5 and rect[1] <= 0.5 and rect[2] >= width - 0.5 and rect[3] >= height - 0.5):
        problems.append(f"title overlay rect={rect}")
    scroll = title.get("scroll")
    if scroll and (scroll[0] > scroll[2] + 1 or scroll[1] > scroll[3] + 1):
        problems.append(f"title scroll={scroll}")
    if not _inside(title.get("grid"), width, height):
        problems.append(f"title grid={title.get('grid')}")
    return problems


def _m4_game_problems(fit: dict, width: int, height: int) -> list[str]:
    problems: list[str] = []
    if not fit:
        return ["layout probe missing"]
    if fit.get("inner") != [width, height]:
        problems.append(f"inner={fit.get('inner')}")
    if fit.get("deScroll") != fit.get("deClient"):
        problems.append(f"document scroll={fit.get('deScroll')} client={fit.get('deClient')}")
    body = fit.get("bodyScroll") or [0, 0]
    if body[0] > width or body[1] > height:
        problems.append(f"body scroll={body}")
    canvas = fit.get("canvasRect") or [0, 0, 0, 0]
    if not (abs(canvas[0]) <= 0.5 and abs(canvas[1]) <= 0.5
            and abs(canvas[2] - width) <= 0.5 and abs(canvas[3] - height) <= 0.5):
        problems.append(f"canvas rect={canvas}")
    hud = fit.get("hud") or {}
    if hud.get("hidden"):
        problems.append("HUD hidden in game")
    if not _inside(hud.get("rect"), width, height):
        problems.append(f"HUD rect={hud.get('rect')}")
    return problems


def _m4_end_problems(fit: dict, width: int, height: int) -> list[str]:
    problems: list[str] = []
    if not fit:
        return ["end-fit probe missing"]
    if fit.get("screenHidden"):
        problems.append("end screen hidden")
    scroll = fit.get("screenScroll") or [0, 0]
    client = fit.get("screenClient") or [0, 0]
    if scroll[0] > client[0] + 1 or scroll[1] > client[1] + 1:
        problems.append(f"end screen scroll={scroll} client={client}")
    if not _inside(fit.get("grid"), width, height):
        problems.append(f"end grid={fit.get('grid')}")
    if not _inside(fit.get("credits"), width, height):
        problems.append(f"credits={fit.get('credits')}")
    if not _inside(fit.get("actions"), width, height):
        problems.append(f"actions={fit.get('actions')}")
    return problems


def run_m4_layout_scenario(browser: Browser, build_uri: str, out_dir: Path) -> ScenarioReport:
    """1280x720 and 1920x1080 at DPR 1 / 1.5 / 2: overlays fit, no scrollbars, pixel-ratio cap."""
    report = ScenarioReport("m4layout")
    report.url = build_uri + "?qa=1"
    page = PageSession(browser, "m4layout")
    event_start = len(page.cdp.events)
    try:
        for width, height, dpr in M4_LAYOUT_COMBOS:
            tag = f"{width}x{height}-dpr{dpr:g}"
            page.cdp.phase = f"m4layout-{tag}"
            page.set_viewport(width, height, dpr)
            if not page.navigate(report.url):
                report.add(f"m4.layout.{tag}.load", "fail", "load timeout")
                continue
            page.install_helpers()
            page.bring_to_front()
            page.set_viewport(width, height, dpr)
            page.wait_frames(0.3)
            fit = page.evaluate("__gwqa.layoutFit()") or {}
            title_problems = _m4_title_problems(fit, width, height)
            report.add(f"m4.layout.{tag}.title", "pass" if not title_problems else "fail",
                       f"fit problems={title_problems}, inner={fit.get('inner')}, dpr={fit.get('dpr')}")
            report.screenshots.append({**_save_shot(page, out_dir / f"m4-title-{tag}-{browser.name}.png", report),
                                       "label": f"m4-title-{tag}"})
            if not _start_game(page):
                report.add(f"m4.layout.{tag}.game", "fail", "could not start the game at this viewport")
                continue
            page.wait_frames(0.4)
            fit2 = page.evaluate("__gwqa.layoutFit()") or {}
            perf = page.evaluate("__gwqa.perfInfo()") or {}
            renderer = page.evaluate("__gwqa.renderer()") or {}
            ratio = min(float(dpr), 1.5)
            game_problems = _m4_game_problems(fit2, width, height)
            report.add(f"m4.layout.{tag}.game", "pass" if not game_problems else "fail",
                       f"fit problems={game_problems}, canvasRect={fit2.get('canvasRect')}, "
                       f"canvasSize={fit2.get('canvasSize')}")
            expected_buffer = [int(round(width * ratio)), int(round(height * ratio))]
            actual_ratio = perf.get("pixelRatio")
            actual_buffer = perf.get("drawingBuffer")
            cap_ok = (isinstance(actual_ratio, (int, float)) and abs(float(actual_ratio) - ratio) <= 1e-6
                      and actual_buffer == expected_buffer)
            report.add(f"m4.layout.{tag}.pixel_ratio_cap", "pass" if cap_ok else "fail",
                       f"renderer.getPixelRatio()={actual_ratio} (expected min(dpr,1.5)={ratio}), "
                       f"drawingBuffer={actual_buffer} (expected {expected_buffer}), devicePixelRatio={fit2.get('dpr')}")
            fps = _measure_fps(page, 2.0)
            report.fps[tag] = fps
            report.environment.setdefault("layout", {})[tag] = {
                "renderer": perf.get("renderer"),
                "pixelRatio": actual_ratio,
                "drawingBuffer": actual_buffer,
                "render": perf.get("render"),
                "meshCount": perf.get("meshCount"),
                "dpr": fit2.get("dpr"),
                "fps": fps.get("fps"),
            }
            meshes = perf.get("meshCount")
            report.add(f"m4.layout.{tag}.meshes", "pass" if isinstance(meshes, int) and meshes <= 120 else "fail",
                       f"scene meshes={meshes}/120 budget, drawCalls={(perf.get('render') or {}).get('calls')}, "
                       f"triangles={(perf.get('render') or {}).get('triangles')}, renderer={perf.get('renderer')}")
            report.screenshots.append({**_save_shot(page, out_dir / f"m4-game-{tag}-{browser.name}.png", report),
                                       "label": f"m4-game-{tag}"})
            # Ending overlay fit at this viewport (QA hook displays the ending for the current state).
            page.evaluate("GW.app.qa.showEnd()")
            page.wait_until("(() => { const e = __gwqa.endInfo(); return e && e.visible ? e : null; })()",
                            4, drive_frames=True)
            page.wait_frames(0.3)
            end_fit = page.evaluate("__gwqa.endFit()") or {}
            end_problems = _m4_end_problems(end_fit, width, height)
            report.add(f"m4.layout.{tag}.end", "pass" if not end_problems else "fail",
                       f"end fit problems={end_problems}, inner={end_fit.get('inner')}, "
                       f"screenScroll={end_fit.get('screenScroll')}")
            report.screenshots.append({**_save_shot(page, out_dir / f"m4-end-{tag}-{browser.name}.png", report),
                                       "label": f"m4-end-{tag}"})
        report.console = classify_events(page.cdp.events[event_start:])
        add_console_checks(report, "m4layout", report.console)
    except Exception:
        report.add("m4.layout.harness_error", "fail", traceback.format_exc(limit=6))
        report.console = classify_events(page.cdp.events[event_start:])
        add_console_checks(report, "m4layout", report.console)
    finally:
        page.close()
    return report


def run_m4_stability_scenario(browser: Browser, build_uri: str, out_dir: Path) -> ScenarioReport:
    """Repeated demo/save/continue cycles + accelerated 10-minute engine run (600 s game time)."""
    report = ScenarioReport("m4stability")
    report.url = build_uri + "?qa=1"
    page = PageSession(browser, "m4stability")
    event_start = len(page.cdp.events)
    try:
        page.cdp.phase = "m4stability-load"
        if not page.navigate(report.url):
            report.add("m4.stability.load", "fail", "load timeout")
            return report
        page.install_helpers()
        page.bring_to_front()
        if not _start_game(page):
            report.add("m4.stability.start", "fail", "could not start the game")
            return report
        page.evaluate("__gwqa.patchState({started: true, foil: 42, chocolatesRecycled: 15, cratesOpened: 5,"
                      " nodes: ['t1-crowbar'], challenge: 2, elapsedMs: 123456, sugarRushMsLeft: 0})")
        page.wait_frames(0.1)
        page.evaluate("GW.app.qa.saveNow()")
        page.wait_frames(0.1)
        save_reference = page.evaluate("__gwqa.saveRaw()")

        for cycle in (1, 2):
            page.cdp.phase = f"m4stability-cycle{cycle}"
            if not _reload_page(page, report.url):
                report.add(f"m4.stability.cycle{cycle}.reload", "fail", "reload timeout")
                return report
            ui = snapshot_ui(page) or {}
            continue_visible = not bool((ui.get("cont") or {}).get("hidden"))
            page.bring_to_front()
            _click_center(page, (ui.get("cont") or {}).get("rect") or [0, 0, 0, 0])
            resumed = page.wait_until("!!(window.GW && GW.app && GW.app.playing)", 8, drive_frames=True)
            state = _state(page)
            restored = (resumed and state.get("foil") == 42 and state.get("challenge") == 2
                        and state.get("nodes") == ["t1-crowbar"])
            report.add(f"m4.stability.cycle{cycle}.continue", "pass" if continue_visible and restored else "fail",
                       f"CONTINUE visible={continue_visible}, restored={restored}, state={_truncate(state, 300)}")
            # DEMO branch, then claim the forced golden and return to the save slot.
            page.evaluate("__gwqa.instrumentGolden()")
            # Use the QA start hook to enter DEMO without depending on title button geometry.
            page.evaluate("GW.app.qa.start('demo')")
            page.wait_until("(() => { const d = __gwqa.demoInfo(); return d && d.mode === 'demo' ? d : null; })()",
                            6, drive_frames=True)
            spawned, _guard = _force_demo_golden(page)
            demo_claimed = _claim_golden_from_current(page)
            save_after_demo = page.evaluate("__gwqa.saveRaw()")
            report.add(f"m4.stability.cycle{cycle}.demo", "pass" if spawned and demo_claimed and save_after_demo == save_reference else "fail",
                       f"golden spawned={spawned}, claimed={demo_claimed}, save untouched={save_after_demo == save_reference}")
            if not _reload_page(page, report.url):
                report.add(f"m4.stability.cycle{cycle}.reload_after", "fail", "reload timeout")
                return report
            ui = snapshot_ui(page) or {}
            save_after = page.evaluate("__gwqa.saveData()") or {}
            preserved = (not bool((ui.get("cont") or {}).get("hidden"))
                         and save_after.get("foil") == 42 and save_after.get("nodes") == ["t1-crowbar"])
            report.add(f"m4.stability.cycle{cycle}.save_preserved", "pass" if preserved else "fail",
                       f"after demo cycle: CONTINUE hidden={(ui.get('cont') or {}).get('hidden')}, save={_truncate(save_after, 300)}")

        # Accelerated long run: 600 s of engine time via the real core.tick (no waits).
        page.cdp.phase = "m4stability-longrun"
        if not _reload_page(page, report.url):
            report.add("m4.stability.longrun_load", "fail", "reload timeout")
            return report
        page.install_helpers()
        if not _start_game(page):
            report.add("m4.stability.longrun_start", "fail", "could not start")
            return report
        page.evaluate("__gwqa.patchState({started: true, foil: 100, chocolatesRecycled: 10, cratesOpened: 3,"
                      " nodes: ['t1-crowbar', 't1-tongs', 't1-peeler', 't2-conveyor', 't2-winder', 't2-chute'],"
                      " challenge: 2, elapsedMs: 0, sugarRushMsLeft: 0})")
        page.wait_frames(0.2)
        heap_before = page.heap()
        perf_before = page.evaluate("__gwqa.perfInfo()") or {}
        state_before = _state(page)
        elapsed_after = page.evaluate(
            "(() => { const s = GW.app.state; for (let i = 0; i < 6000; i += 1) GW.core.tick(s, 100);"
            " return s.data.elapsedMs; })()")
        page.wait_frames(1.0)
        state_after = _state(page)
        perf_after = page.evaluate("__gwqa.perfInfo()") or {}
        heap_after = page.heap()
        derived = page.evaluate("__gwqa.derivedInfo()") or {}
        fps_long = _measure_fps(page, 2.0)
        report.fps["longrun"] = fps_long
        long_ok = (isinstance(elapsed_after, (int, float)) and elapsed_after >= 600000
                   and (state_after.get("elapsedMs") or 0) >= 600000)
        report.add("m4.stability.accelerated_600s",
                   "pass" if long_ok else "fail",
                   f"accelerated QA loop: core.tick x6000 @100ms -> elapsedMs={elapsed_after} "
                   f"(state {state_after.get('elapsedMs')}); this is a 10-minute engine-time soak, not 10 wall-clock minutes")
        auto_rate = float(derived.get("autoRate") or 0)
        crates_per_second = float(derived.get("cratesPerSecond") or 0)
        crate_bars = 3.0
        foil_before = float(state_before.get("foil") or 0)
        foil_after = float(state_after.get("foil") or 0)
        # After 600 s the challenge may have advanced to inspection mode, which caps the
        # passive line by the crate check rate; use the effective rate the engine reports.
        effective_rate = min(auto_rate, crates_per_second * crate_bars) if auto_rate > 0 else 0.0
        expected_gain = effective_rate * 600.0
        actual_gain = foil_after - foil_before
        economy_ok = effective_rate > 0 and abs(actual_gain - expected_gain) <= max(60.0, expected_gain * 0.05)
        report.add("m4.stability.auto_economy", "pass" if economy_ok else "fail",
                   f"derived autoRate={auto_rate}/s, effective (inspection-capped) rate={effective_rate}/s, "
                   f"FOIL {foil_before:.1f} -> {foil_after:.1f} over 600 s (gain {actual_gain:.0f}, "
                   f"expected ~+{expected_gain:.0f}), challenge={state_after.get('challenge')}")
        report.add("m4.stability.fps", "pass" if (fps_long.get("fps") or 0) >= 30 else "fail",
                   f"FPS after the soak: {fps_long.get('fps')} ({fps_long.get('gpuMode')}), meshCount="
                   f"{perf_after.get('meshCount')}, drawCalls={(perf_after.get('render') or {}).get('calls')}")
        heap_growth = (float((heap_after or {}).get("usedSize") or 0) - float((heap_before or {}).get("usedSize") or 0))
        heap_ok = heap_growth <= 40 * 1024 * 1024  # 40 MB allowance for the accelerated soak
        report.add("m4.stability.heap", "pass" if heap_ok else "fail",
                   f"JS heap usedSize {float((heap_before or {}).get('usedSize') or 0):.0f} -> "
                   f"{float((heap_after or {}).get('usedSize') or 0):.0f} bytes (growth {heap_growth:.0f} B, allowance 40 MB)")
        mesh_before = perf_before.get("meshCount")
        mesh_after = perf_after.get("meshCount")
        report.add("m4.stability.mesh_stable", "pass" if mesh_before == mesh_after else "fail",
                   f"scene meshes {mesh_before} -> {mesh_after}; geometries "
                   f"{(perf_before.get('render') or {}).get('geometries')} -> {(perf_after.get('render') or {}).get('geometries')}")
        finite_fields = all(isinstance(state_after.get(k), (int, float))
                            and not math.isnan(float(state_after.get(k))) and not math.isinf(float(state_after.get(k)))
                            for k in ("foil", "elapsedMs", "chocolatesRecycled", "cratesOpened"))
        report.add("m4.stability.state_finite", "pass" if finite_fields else "fail",
                   f"state after soak={_truncate(state_after, 400)}")
        report.screenshots.append({**_save_shot(page, out_dir / f"m4-longrun-{browser.name}.png", report),
                                   "label": "m4-longrun"})
        report.console = classify_events(page.cdp.events[event_start:])
        add_console_checks(report, "m4stability", report.console)
    except Exception:
        report.add("m4.stability.harness_error", "fail", traceback.format_exc(limit=6))
        report.console = classify_events(page.cdp.events[event_start:])
        add_console_checks(report, "m4stability", report.console)
    finally:
        page.close()
    return report


def _force_demo_golden(page: PageSession, timeout: float = 12.0) -> tuple[bool, dict]:
    """Wait for DEMO's TUNING.demo.goldenAfterMs forced spawn (no guard seeding in DEMO)."""
    spawned = page.wait_until(
        "(() => { const d = __gwqa.stateData(); return d && d.huntGolden === 1 ? true : null; })()",
        timeout, drive_frames=True)
    page.wait_frames(0.6)
    return bool(spawned), page.evaluate("__gwqa.goldenVisuals()") or {}


def _claim_golden_from_current(page: PageSession) -> bool:
    visuals = page.evaluate("__gwqa.goldenVisuals()") or {}
    pos = visuals.get("goldenPos")
    if not pos:
        return False
    prompt, _hit = _aim_and_prompt(page, pos)
    if prompt != (page.evaluate("GW.COPY.prompt.claim")):
        return False
    _click_current(page)
    return bool(page.wait_until(
        "(() => { const e = __gwqa.endInfo(); return e && e.visible ? e : null; })()", 6, drive_frames=True))


def run_m4_offline_scenario(browser: Browser, build_uri: str, out_dir: Path) -> ScenarioReport:
    """file:// playability with the network stack forced offline + zero resource/network entries."""
    report = ScenarioReport("m4offline")
    report.url = build_uri + "?qa=1"
    page = PageSession(browser, "m4offline")
    event_start = len(page.cdp.events)
    try:
        page.cdp.phase = "m4offline-load"
        page.cdp.call("Network.emulateNetworkConditions",
                      {"offline": True, "latency": 0, "downloadThroughput": 0, "uploadThroughput": 0})
        loaded = page.navigate(report.url)
        report.add("m4.offline.load", "pass" if loaded else "fail", "file:// build loads with network forced offline")
        if loaded:
            page.install_helpers()
            page.bring_to_front()
            fit = page.evaluate("__gwqa.layoutFit()") or {}
            report.add("m4.offline.layout", "pass" if not _m4_title_problems(fit, VIEWPORT_WIDTH, VIEWPORT_HEIGHT) else "fail",
                       f"offline title fit problems={_m4_title_problems(fit, VIEWPORT_WIDTH, VIEWPORT_HEIGHT)}")
            started = _start_game(page)
            before = snapshot_player(page) or {}
            page.hold_key("KeyW", 400)
            after = snapshot_player(page) or {}
            moved = math.hypot(after.get("x", 0) - before.get("x", 0), after.get("z", 0) - before.get("z", 0))
            report.add("m4.offline.playable", "pass" if started and moved >= 0.15 else "fail",
                       f"offline PLAY+pointer lock={started}, WASD moved {moved:.2f} m")
            resources = page.evaluate("performance.getEntriesByType('resource').map((e) => e.name)") or []
            report.add("m4.offline.resource_entries", "pass" if not resources else "fail",
                       f"resource timing entries={resources}")
            report.console = classify_events(page.cdp.events[event_start:])
            add_console_checks(report, "m4offline", report.console)
        page.cdp.call("Network.emulateNetworkConditions",
                      {"offline": False, "latency": 0, "downloadThroughput": -1, "uploadThroughput": -1})
    except Exception:
        report.add("m4.offline.harness_error", "fail", traceback.format_exc(limit=6))
        report.console = classify_events(page.cdp.events[event_start:])
        add_console_checks(report, "m4offline", report.console)
    finally:
        page.close()
    return report


def _interaction_debug(page: PageSession) -> dict:
    """Full triage snapshot used when a scripted action fails (game vs harness evidence)."""
    try:
        return page.evaluate(
            "(() => ({ primaryDispatches: window.__qaPrimary || 0,"
            " debugLog: GW.input.debugLog ? GW.input.debugLog.slice(-10) : null,"
            " interactionDebug: GW.interaction.getDebug ? GW.interaction.getDebug() : null,"
            " interactionRig: GW.interaction.getRig ? GW.interaction.getRig() : null,"
            " worldRig: (function () { const w = __gwqa.world(); return w ? w.rig : null; })(),"
            " cratePos: __gwqa.cratePos(), trayPos: __gwqa.trayPos(),"
            " player: __gwqa.player(), camera: __gwqa.camera(),"
            " prompt: __gwqa.prompt(), hit: __gwqa.hit(),"
            " busy: GW.interaction.isBusy ? GW.interaction.isBusy() : null,"
            " lock: GW.input.getLockState ? GW.input.getLockState() : null,"
            " paused: !!(GW.app && GW.app.paused), ended: __gwqa.stateEnded(),"
            " state: __gwqa.stateData() }))()")
    except Exception as exc:
        return {"error": f"debug capture failed: {exc}"}


def _m4_scripted_full_run(page: PageSession, url: str, index: int, accelerate_funding: bool) -> dict:
    """One scripted full UI run: real PLAY -> 5 real crate cycles (C1) -> real board buys (C2)
    -> real hunt-guard golden spawn (QA wait reduction: huntCrates seeded to guard-1)
    -> hover/claim -> ending. Funding top-up (accelerate_funding) is documented, not hidden."""
    result: dict = {"index": index, "accelerate_funding": accelerate_funding, "ok": False, "errors": []}
    started_at = time.monotonic()
    try:
        if not _reload_page(page, url):
            result["errors"].append("reload timeout")
            return result
        if not _start_game(page):
            result["errors"].append("PLAY/pointer-lock failed")
            return result
        result["play_ms"] = int((time.monotonic() - started_at) * 1000)
        # Count clicks that actually reach the interaction layer (triage for swallowed input).
        page.evaluate(
            "(() => { window.__qaPrimary = 0; const I = GW.interaction;"
            " if (I.__qaWrapped) return true;"
            " const orig = I.onPrimary;"
            " I.onPrimary = function () { window.__qaPrimary += 1; return orig.apply(this, arguments); };"
            " I.__qaWrapped = true; return true; })()")
        # C1: five real crate cycles = 15 recycled.
        for cycle in range(5):
            cycle_result = _manual_cycle(page, "press")
            if not cycle_result.get("ok"):
                result["errors"].append(f"crate cycle {cycle + 1} failed: {cycle_result.get('reason')}")
                result["debug"] = _interaction_debug(page)
                return result
        state = _state(page)
        result["c1"] = {"challenge": state.get("challenge"), "recycled": state.get("chocolatesRecycled"),
                        "foil": state.get("foil"), "t_ms": int((time.monotonic() - started_at) * 1000)}
        if state.get("challenge") != 2:
            result["errors"].append(f"C1 did not complete (challenge={state.get('challenge')})")
            return result
        # C2: real UI progression. Runs 2-5 use a documented FOIL top-up; run 1 funds the
        # board with real plain (pre-tool) crate cycles so its timing includes genuine manual
        # work. Grinding before tools also avoids exercising merged-tool cycles mid-timing.
        meta = {node["id"]: node for node in (page.evaluate("GW.TUNING.nodes") or [])}
        pre_board_cycles = 0
        if not accelerate_funding:
            target_foil = int(meta["t1-crowbar"]["cost"]) + int(meta["t2-conveyor"]["cost"]) + 4
            while float((_state(page).get("foil") or 0)) < target_foil:
                if pre_board_cycles >= 8:
                    result["errors"].append("could not fund the first board purchases with real cycles")
                    result["debug"] = _interaction_debug(page)
                    return result
                pre_board_cycles += 1
                cycle_result = _manual_cycle(page, "press")
                if not cycle_result.get("ok"):
                    result["errors"].append(f"funding cycle failed: {cycle_result.get('reason')}")
                    result["debug"] = _interaction_debug(page)
                    return result
        result["funding_cycles"] = pre_board_cycles
        _walk_to_board(page)
        board_map = page.evaluate("__gwqa.boardMap()") or {}
        crowbar = _buy_board_node(page, "t1-crowbar", board_map)
        if not crowbar.get("ok"):
            result["errors"].append("crowbar purchase failed")
            result["debug"] = _interaction_debug(page)
            return result
        if accelerate_funding:
            top_up = sum(int(meta[node_id]["cost"])
                         for node_id in ("t1-tongs", "t1-peeler", "t2-conveyor", "t2-winder", "t2-chute"))
            page.evaluate(f"__gwqa.patchState({{foil: {top_up}}})")
            page.wait_frames(0.1)
            for node_id in ("t1-tongs", "t1-peeler", "t2-conveyor", "t2-winder", "t2-chute"):
                purchase = _buy_board_node(page, node_id, board_map)
                if not purchase.get("ok"):
                    result["errors"].append(f"{node_id} purchase failed")
                    result["debug"] = _interaction_debug(page)
                    return result
        else:
            # Real funding path: the pre-tool grind paid for Crowbar + Conveyor; the newly
            # bought machine line then pays for the rest of the board while the QA script waits.
            conveyor = _buy_board_node(page, "t2-conveyor", board_map)
            if not conveyor.get("ok"):
                result["errors"].append("conveyor purchase failed")
                result["debug"] = _interaction_debug(page)
                return result
            for node_id in ("t1-tongs", "t1-peeler", "t2-winder", "t2-chute"):
                cost = int(meta[node_id]["cost"])
                foil = page.wait_until(
                    f"(() => {{ const f = __gwqa.stateData().foil; return f >= {cost} ? f : null; }})()",
                    180, drive_frames=True)
                if foil is None:
                    result["errors"].append(f"auto-income timeout waiting for {node_id} ({cost} FOIL)")
                    return result
                purchase = _buy_board_node(page, node_id, board_map)
                if not purchase.get("ok"):
                    result["errors"].append(f"{node_id} purchase failed")
                    result["debug"] = _interaction_debug(page)
                    return result
        state = _state(page)
        result["c2"] = {"challenge": state.get("challenge"), "nodes": state.get("nodes"),
                        "foil": state.get("foil"), "t_ms": int((time.monotonic() - started_at) * 1000)}
        if state.get("challenge") != 3:
            result["errors"].append(f"C2 did not complete (challenge={state.get('challenge')})")
            return result
        # C3: real hunt-guard spawn (wait reduction documented), real claim.
        spawned, guard = _force_golden_spawn(page)
        result["guard"] = guard
        if not spawned:
            result["errors"].append("golden wrapper did not spawn")
            return result
        visuals = page.evaluate("__gwqa.goldenVisuals()") or {}
        golden_pos = visuals.get("goldenPos")
        prompt = None
        if golden_pos:
            prompt, _hit = _aim_and_prompt(page, golden_pos)
        result["claim_prompt"] = prompt
        expected_claim = page.evaluate("GW.COPY.prompt.claim")
        if prompt != expected_claim:
            result["errors"].append(f"claim prompt={prompt!r} (expected {expected_claim!r})")
            return result
        _click_current(page)
        ended = page.wait_until(
            "(() => { const e = __gwqa.endInfo(); return e && e.visible ? e : null; })()", 8, drive_frames=True)
        if not ended:
            result["errors"].append("ending overlay did not appear")
            return result
        result["end_ms"] = int((time.monotonic() - started_at) * 1000)
        state = _state(page)
        end_info = page.evaluate("__gwqa.endInfo()") or {}
        result["ended"] = page.evaluate("__gwqa.stateEnded()")
        result["ending_time"] = end_info.get("time")
        result["state_elapsed_ms"] = state.get("elapsedMs")
        result["foil"] = state.get("foil")
        result["nodes"] = len(state.get("nodes") or [])
        result["ok"] = not result["errors"]
        return result
    except Exception as exc:
        result["errors"].append(str(exc) + "\n" + traceback.format_exc(limit=3))
        return result


def run_m4_five_scenario(browser: Browser, build_uri: str, out_dir: Path) -> ScenarioReport:
    """Five scripted full UI runs. QA-scripted timings, NOT human player results.

    Run 1 uses the real funding path (no FOIL grants, only the C3 guard wait is shortened);
    runs 2-5 use a documented FOIL top-up for the C2 board (C1 still 5 real crate cycles,
    board buys and golden claim are real UI actions)."""
    report = ScenarioReport("m4five")
    report.url = build_uri + "?qa=1"
    page = PageSession(browser, "m4five")
    event_start = len(page.cdp.events)
    runs: list[dict] = []
    try:
        for index in range(5):
            accelerate = index > 0
            page.cdp.phase = f"m4five-run{index + 1}"
            run = _m4_scripted_full_run(page, report.url, index, accelerate)
            runs.append(run)
            report.add(f"m4.five.run{index + 1}.complete", "pass" if run.get("ok") else "fail",
                       f"QA-scripted run {index + 1} ({'accelerated funding' if accelerate else 'real funding path'}): "
                       f"{_truncate({k: run.get(k) for k in ('end_ms', 'c1', 'c2', 'claim_prompt', 'ending_time', 'foil', 'nodes', 'errors')}, 700)}")
            if run.get("ok"):
                report.screenshots.append({**_save_shot(page, out_dir / f"m4-five-run{index + 1}-ending-{browser.name}.png",
                                                         report), "label": f"m4-five-run{index + 1}-ending"})
        report.environment["five_runs"] = runs
        completed = [run for run in runs if run.get("ok")]
        times = [float(run["end_ms"]) for run in completed]
        summary = {
            "label": "QA-scripted full UI runs (automated CDP input; not human player timings)",
            "runs_attempted": len(runs),
            "runs_completed": len(completed),
            "times_ms": times,
            "min_ms": min(times) if times else None,
            "median_ms": sorted(times)[len(times) // 2] if times else None,
            "max_ms": max(times) if times else None,
            "real_funding_run_ms": next((float(run["end_ms"]) for run in completed if not run.get("accelerate_funding")), None),
            "accelerated_runs_ms": [float(run["end_ms"]) for run in completed if run.get("accelerate_funding")],
            "caveats": "Run 1 real funding: 5 real crate cycles + real board funding via machine income. "
                       "Runs 2-5 keep the 5 real crate cycles, real board purchases and real golden claim, but the "
                       "C2 FOIL is topped up and huntCrates is seeded to guard-1 to cut QA wall time; not human data.",
        }
        report.environment["five_summary"] = summary
        report.add("m4.five.all_complete", "pass" if len(completed) == 5 else "fail",
                   f"{len(completed)}/5 scripted runs reached the ending")
        if times:
            median_ms = sorted(times)[len(times) // 2]
            report.add("m4.five.timing_summary", "pass" if len(times) == 5 and max(times) < 300000 else "fail",
                       f"QA-scripted PLAY->ending: min {min(times) / 1000:.1f}s, median "
                       f"{median_ms / 1000:.1f}s, max {max(times) / 1000:.1f}s "
                       f"(label: QA-scripted, NOT human); balance_sim normal p50 is 3:31 for human play")
        else:
            report.add("m4.five.timing_summary", "fail", "no scripted run completed; no timings to report")
        report.console = classify_events(page.cdp.events[event_start:])
        add_console_checks(report, "m4five", report.console)
    except Exception:
        report.add("m4.five.harness_error", "fail", traceback.format_exc(limit=6))
        report.console = classify_events(page.cdp.events[event_start:])
        add_console_checks(report, "m4five", report.console)
    finally:
        page.close()
    return report


# ---------------------------------------------------------------------------
# Browser driver + report output
# ---------------------------------------------------------------------------
def _relative(path: Path) -> str:
    try:
        return path.resolve().relative_to(ROOT).as_posix()
    except ValueError:
        return path.as_posix()


def find_browser(name: str, override: str | None) -> Path:
    if override:
        path = Path(override)
        if not path.exists():
            raise SystemExit(f"[qa] {name} executable not found: {path}")
        return path
    tried = []
    for candidate in BROWSER_CANDIDATES.get(name, ()):
        tried.append(str(candidate))
        if candidate.exists():
            return candidate
    raise SystemExit(f"[qa] {name} executable not found. Tried:\n  " + "\n  ".join(tried))


def run_browser(name: str, executable: Path, build_path: Path, build_uri: str, static_section: dict,
                fps_seconds: float, out_dir: Path, verbose: bool, m2: bool = False,
                only: set[str] | None = None, m3: bool = False, m4: bool = False) -> dict:
    started = time.time()
    browser = Browser(name, executable)
    scenarios: list[ScenarioReport] = []
    run_m2 = m2 or m3 or m4
    run_m3 = m3 or m4

    def wanted(scenario_name: str) -> bool:
        return not only or scenario_name in only

    try:
        print(f"[qa] {name}: {browser.version}")
        print(f"[qa] {name}: headless=new, temp profile, file:// build, {VIEWPORT_WIDTH}x{VIEWPORT_HEIGHT}")
        normal = None
        if wanted("normal"):
            normal = run_normal_scenario(browser, build_uri, fps_seconds, out_dir)
            scenarios.append(normal)
        fingerprint = (normal.environment or {}).get("titleFingerprint") if normal else None
        if wanted("gating"):
            scenarios.append(run_gating_scenario(browser, build_uri, fingerprint))
        if wanted("fallback"):
            scenarios.append(run_fallback_scenario(browser, build_uri, out_dir))
        if run_m2 and wanted("m2board"):
            scenarios.append(run_m2_board_scenario(browser, build_uri, out_dir))
        if run_m2 and wanted("m2sugar"):
            scenarios.append(run_m2_sugar_scenario(browser, build_uri, out_dir))
        if run_m2 and wanted("m2save"):
            scenarios.append(run_m2_save_scenario(browser, build_uri, out_dir))
        if run_m2 and wanted("m2demo"):
            scenarios.append(run_m2_demo_scenario(browser, build_uri, out_dir))
        if run_m3 and wanted("m3run"):
            print(f"[qa] {name}: M3 sequential C1->C2->C3 + golden claim + ending scenario")
            scenarios.append(run_m3_run_scenario(browser, build_uri, out_dir))
        if m4 and wanted("m4layout"):
            print(f"[qa] {name}: M4 layout/performance at 1280x720 + 1920x1080, DPR 1/1.5/2")
            scenarios.append(run_m4_layout_scenario(browser, build_uri, out_dir))
        if m4 and wanted("m4stability"):
            print(f"[qa] {name}: M4 long-run stability + demo/save/continue cycles")
            scenarios.append(run_m4_stability_scenario(browser, build_uri, out_dir))
        if m4 and wanted("m4offline"):
            scenarios.append(run_m4_offline_scenario(browser, build_uri, out_dir))
        if m4 and wanted("m4five"):
            if name == "chrome":
                print(f"[qa] {name}: M4 five scripted full UI runs (QA-scripted timings)")
                scenarios.append(run_m4_five_scenario(browser, build_uri, out_dir))
            else:
                skipped = ScenarioReport("m4five")
                for index in range(5):
                    skipped.skip(f"m4.five.run{index + 1}.complete",
                                 "scripted timing runs are executed on Chrome only (performance profile); "
                                 "Edge is covered by the full layout/stability/regression suites")
                skipped.skip("m4.five.all_complete", "five-run timing executed on Chrome only")
                skipped.skip("m4.five.timing_summary", "five-run timing executed on Chrome only")
                scenarios.append(skipped)
    finally:
        browser.close()
    summary = _summarize(scenarios)
    build_info = dict(static_section.get("info") or {})
    build_info["sha256_after_run"] = hashlib.sha256(build_path.read_bytes()).hexdigest() if build_path.exists() else None
    build_info["changed_during_run"] = bool(
        build_info.get("sha256") and build_info.get("sha256_after_run") and build_info["sha256"] != build_info["sha256_after_run"]
    )
    report = {
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "harness": {
            "python": sys.version.split()[0],
            "platform": platform.platform(),
            "args": {"fps_seconds": fps_seconds, "viewport": [VIEWPORT_WIDTH, VIEWPORT_HEIGHT],
                     "m2": m2, "m3": m3, "m4": m4},
            "duration_s": round(time.time() - started, 1),
        },
        "browser": {
            "name": name,
            "executable": str(executable),
            "version": browser.version,
            "user_agent": browser.user_agent,
            "headless": True,
            "flags": [flag for flag in browser.flags if not flag.startswith("--user-data-dir")],
        },
        "build": build_info,
        "static_checks": static_section.get("checks", []),
        "scenarios": [scenario.to_dict() for scenario in scenarios],
        "summary": summary,
    }
    report_path = out_dir / f"report-{name}.json"
    report_path.parent.mkdir(parents=True, exist_ok=True)
    report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    report["_report_path"] = _relative(report_path)
    if verbose:
        for scenario in scenarios:
            print(f"[qa]   scenario {scenario.name}: {len(scenario.checks)} checks")
    return report


def print_browser_report(report: dict) -> None:
    summary = report["summary"]
    counts = summary["counts"]
    name = report["browser"]["name"]
    print(f"[qa] === {name} ({report['browser']['version']}) ===")
    print(f"[qa]   PASS {counts['pass']}  FAIL {counts['fail']}  SKIP {counts['skip']}")
    fps_title = _scenario_fps(report, "normal", "title")
    fps_play = _scenario_fps(report, "normal", "play")
    if fps_title:
        print(f"[qa]   fps title: {fps_title['fps']:.1f} ({fps_title['gpuMode']}, {fps_title['renderer']})")
    if fps_play:
        print(f"[qa]   fps play:  {fps_play['fps']:.1f} ({fps_play['gpuMode']})")
    for failure in summary["failures"]:
        print(f"[qa]   FAIL {failure}")
    for skip in summary["skips"]:
        print(f"[qa]   SKIP {skip}")
    if report.get("build", {}).get("changed_during_run"):
        print("[qa]   WARNING build file changed while tests were running; results may be inconsistent")
    print(f"[qa]   report: {report['_report_path']}")
    for scenario in report["scenarios"]:
        for shot in scenario.get("screenshots") or []:
            print(f"[qa]   screenshot {shot['label']}: {shot['path']} ({shot['bytes']:,} bytes)")
    print(f"[qa]   RESULT: {summary['result']}")


def _scenario_fps(report: dict, scenario_name: str, key: str):
    for scenario in report["scenarios"]:
        if scenario["name"] == scenario_name:
            return (scenario.get("fps") or {}).get(key)
    return None


def main(argv: list[str] | None = None) -> int:
    sys.stdout.reconfigure(errors="replace")
    parser = argparse.ArgumentParser(description="The Golden Wrapper stdlib browser acceptance harness (M1/M2).")
    parser.add_argument("--browsers", default="chrome,edge", help="comma separated: chrome,edge (default both)")
    parser.add_argument("--build", default=str(DEFAULT_BUILD), help="single-file build to test")
    parser.add_argument("--out", default=str(DEFAULT_OUT), help="output directory for reports/screenshots")
    parser.add_argument("--fps-seconds", type=float, default=3.0, help="FPS measurement window in seconds (2-5)")
    parser.add_argument("--chrome-path", default=None, help="override chrome.exe path")
    parser.add_argument("--edge-path", default=None, help="override msedge.exe path")
    parser.add_argument("--m2", action="store_true",
                        help="also run the M2 scenarios (tech board/C1/C2, Sugar Rush, save/CONTINUE, DEMO)")
    parser.add_argument("--m3", action="store_true",
                        help="run M1+M2+M3 (adds the sequential C1->C2->C3, golden claim and ending scenario)")
    parser.add_argument("--m4", action="store_true",
                        help="run M1+M2+M3+M4 (adds layout/DPR, stability, offline and five scripted runs)")
    parser.add_argument("--only", default=None,
                        help="debug: comma list of scenarios to run "
                             "(normal,gating,fallback,m2board,m2sugar,m2save,m2demo,m3run)")
    parser.add_argument("--verbose", action="store_true", help="print extra harness progress")
    args = parser.parse_args(argv)

    build_path = Path(args.build)
    if not build_path.is_absolute():
        build_path = (ROOT / build_path).resolve()
    out_dir = Path(args.out)
    if not out_dir.is_absolute():
        out_dir = (ROOT / out_dir).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    fps_seconds = max(2.0, min(5.0, args.fps_seconds))

    static_section = run_static_checks(build_path)
    static_failures = [check for check in static_section["checks"] if check["status"] == "fail"]
    print(f"[qa] build: {_relative(build_path)}")
    if static_section.get("info", {}).get("sha256"):
        info = static_section["info"]
        print(f"[qa] build: {info['bytes']:,} bytes, sha256 {info['sha256']}")
    for check in static_section["checks"]:
        if check["status"] == "fail":
            print(f"[qa] STATIC FAIL {check['id']}: {check['detail']}")
    if not build_path.exists():
        print("[qa] RESULT: FAIL (missing build)")
        return 1
    static_ok = not static_failures

    build_uri = build_path.as_uri()
    names = [part.strip().lower() for part in args.browsers.split(",") if part.strip()]
    if not names:
        parser.error("--browsers is empty")
    reports: list[dict] = []
    exit_code = 0 if static_ok else 1
    for name in names:
        if name not in BROWSER_CANDIDATES:
            print(f"[qa] unknown browser {name!r}; expected chrome or edge")
            exit_code = 1
            continue
        override = args.chrome_path if name == "chrome" else args.edge_path
        try:
            executable = find_browser(name, override)
        except SystemExit as exc:
            print(str(exc))
            exit_code = 1
            continue
        try:
            only = {part.strip() for part in (args.only or "").split(",") if part.strip()} or None
            report = run_browser(name, executable, build_path, build_uri, static_section, fps_seconds,
                                 out_dir, args.verbose, m2=args.m2, only=only, m3=args.m3, m4=args.m4)
        except Exception:
            print(f"[qa] {name}: harness crashed")
            traceback.print_exc()
            exit_code = 1
            continue
        reports.append(report)
        print_browser_report(report)
        if report["summary"]["counts"]["fail"]:
            exit_code = 1

    if reports:
        combined = {
            "generated_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
            "build": static_section.get("info"),
            "browsers": {
                report["browser"]["name"]: {
                    "version": report["browser"]["version"],
                    "summary": report["summary"],
                    "fps": {
                        scenario["name"]: scenario.get("fps")
                        for scenario in report["scenarios"] if scenario.get("fps")
                    },
                    "screenshots": [
                        shot["path"] for scenario in report["scenarios"] for shot in scenario.get("screenshots") or []
                    ],
                    "report": report["_report_path"],
                }
                for report in reports
            },
        }
        (out_dir / "summary.json").write_text(json.dumps(combined, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"[qa] combined summary: {_relative(out_dir / 'summary.json')}")
    if not static_ok:
        print("[qa] RESULT: FAIL (static build checks)")
        return 1
    print(f"[qa] RESULT: {'PASS' if exit_code == 0 else 'FAIL'}")
    return exit_code


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        print("[qa] interrupted")
        sys.exit(130)
