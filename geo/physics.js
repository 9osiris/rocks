(function (root) {
  const Geo = root.Geo = root.Geo || {};
  const U = Geo.util;

  const STEP = 1 / 60;
  const K_EDGE = 170;
  const C_EDGE = 7.5;
  const K_HOME = 5.5;
  const K_REPEL = 2600;
  const K_COUPLE = 2.6;
  const GAMMA = 3.7;
  const VMAX = 760;

  let gridHead = new Int32Array(0);
  let gridNext = new Int32Array(0);

  function buildGrid(mesh, cell, ox, oy, cols, rows) {
    const n = mesh.verts.length;
    if (gridNext.length < n) gridNext = new Int32Array(n * 2);
    if (gridHead.length < cols * rows) gridHead = new Int32Array(cols * rows);
    gridHead.fill(-1, 0, cols * rows);
    for (let i = 0; i < n; i++) {
      const v = mesh.verts[i];
      let cx = ((v.x - ox) / cell) | 0, cy = ((v.y - oy) / cell) | 0;
      if (cx < 0) cx = 0; else if (cx >= cols) cx = cols - 1;
      if (cy < 0) cy = 0; else if (cy >= rows) cy = rows - 1;
      const c = cy * cols + cx;
      gridNext[i] = gridHead[c];
      gridHead[c] = i;
      v.gc = c;
    }
  }

  // per frame work that does not need to run per sub step
  function prepare(mesh, dt, env) {
    const t = env.time;
    const L = env.L;
    const verts = mesh.verts;
    const w = env.w, h = env.h, m = env.margin;
    for (let i = 0; i < verts.length; i++) {
      const v = verts[i];
      // coherent swell shared by neighbours plus a small private wander
      const sx = v.bx * 0.0055, sy = v.by * 0.0055;
      const gx = U.noise2(sx + t * 0.045, sy + 11.3);
      const gy = U.noise2(sx - t * 0.04 + 5.7, sy + 37.1);
      const px = U.noise2(t * v.sp + v.s1, v.s2);
      const py = U.noise2(t * v.sp * 0.83 + v.s2, v.s1 + 3.3);
      const amp = L * env.wander;
      v.hx = v.bx + (gx * 0.8 + px * 0.5) * amp;
      v.hy = v.by + (gy * 0.8 + py * 0.5) * amp;

      // divergence free flow, curl of a slow noise potential
      const f = 0.0042, e = 3;
      const tt = t * 0.06;
      const nx = v.x * f, ny = v.y * f;
      const dpdx = (U.noise2(nx + e * f + tt, ny) - U.noise2(nx - e * f + tt, ny)) / (2 * e * f);
      const dpdy = (U.noise2(nx + tt, ny + e * f) - U.noise2(nx + tt, ny - e * f)) / (2 * e * f);
      v.fx = dpdy * env.flow;
      v.fy = -dpdx * env.flow;

      // pin the outer rim so the lattice never unravels at the viewport edge
      const dxo = Math.max(-v.x, v.x - w, 0), dyo = Math.max(-v.y, v.y - h, 0);
      const out = Math.hypot(dxo, dyo);
      v.pin = U.smoothstep(m * 0.25, m * 0.9, out);
      v.heat *= Math.exp(-dt * 0.9);
    }

    const edges = mesh.edges;
    const kr = 1 - Math.exp(-1.35 * dt);
    const ks = 1 - Math.exp(-2.6 * dt);
    for (let i = edges.length - 1; i >= 0; i--) {
      const e = edges[i];
      const mx = (e.a.x + e.b.x) * 0.5, my = (e.a.y + e.b.y) * 0.5;
      if (!e.shrink) e.restTarget = L * env.Lmul(mx, my) * env.restMul;
      e.rest += (e.restTarget - e.rest) * (e.shrink ? ks : kr);
      if (e.dying) {
        e.grow -= dt * 0.75;
        if (e.grow <= 0.02) { mesh.removeEdge(e); continue; }
      } else if (e.grow < e.growTarget) {
        e.grow = Math.min(e.growTarget, e.grow + dt * 0.85);
      }
      e.heat *= Math.exp(-dt * 0.9);
    }
  }

  function substep(mesh, h, env) {
    const verts = mesh.verts, edges = mesh.edges;
    const n = verts.length;
    for (let i = 0; i < n; i++) {
      const v = verts[i];
      const kh = K_HOME * env.homeBoost * (1 + v.pin * 40);
      v.ax = (v.hx - v.x) * kh + v.fx;
      v.ay = (v.hy - v.y) * kh + v.fy;
      v.wvx = 0; v.wvy = 0; v.wn = 0;
    }

    for (let i = 0; i < edges.length; i++) {
      const e = edges[i];
      const a = e.a, b = e.b;
      const dx = b.x - a.x, dy = b.y - a.y;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d < 1e-3) continue;
      const ux = dx / d, uy = dy / d;
      const g = e.grow;
      let k = K_EDGE * (e.shrink ? 2.1 : 1) * (g < 1 ? g * g : 1);
      const rvx = b.vx - a.vx, rvy = b.vy - a.vy;
      const f = k * (d - e.rest) + C_EDGE * (rvx * ux + rvy * uy) * (g < 1 ? g : 1);
      const fx = f * ux, fy = f * uy;
      a.ax += fx; a.ay += fy;
      b.ax -= fx; b.ay -= fy;
      a.wvx += b.vx; a.wvy += b.vy; a.wn++;
      b.wvx += a.vx; b.wvy += a.vy; b.wn++;
    }

    // short range repulsion keeps unconnected vertices from piling up
    const r0 = env.L * 0.58;
    const cell = r0;
    const ox = -env.margin * 1.4, oy = -env.margin * 1.4;
    const cols = Math.max(1, Math.ceil((env.w + env.margin * 2.8) / cell));
    const rows = Math.max(1, Math.ceil((env.h + env.margin * 2.8) / cell));
    buildGrid(mesh, cell, ox, oy, cols, rows);
    for (let i = 0; i < n; i++) {
      const v = verts[i];
      const cx = v.gc % cols, cy = (v.gc / cols) | 0;
      for (let gy = Math.max(0, cy - 1); gy <= Math.min(rows - 1, cy + 1); gy++) {
        for (let gx = Math.max(0, cx - 1); gx <= Math.min(cols - 1, cx + 1); gx++) {
          let j = gridHead[gy * cols + gx];
          while (j !== -1) {
            if (j > i) {
              const w = verts[j];
              const dx = w.x - v.x, dy = w.y - v.y;
              const d2 = dx * dx + dy * dy;
              if (d2 < r0 * r0 && d2 > 1e-6) {
                const link = mesh.map.get(Geo.pairKey(v, w));
                if (!(link && link.shrink)) {
                  const d = Math.sqrt(d2);
                  const s = 1 - d / r0;
                  const f = K_REPEL * s * s * (link ? 0.35 : 1) / d;
                  v.ax -= dx * f; v.ay -= dy * f;
                  w.ax += dx * f; w.ay += dy * f;
                }
              }
            }
            j = gridNext[j];
          }
        }
      }
    }

    if (env.cursor) env.cursor.apply(mesh, h, env);
    if (env.sand) env.sand.push(mesh, h, env);
    if (env.trans) env.trans.apply(mesh, h, env);

    const damp = Math.exp(-GAMMA * h);
    for (let i = 0; i < n; i++) {
      const v = verts[i];
      if (v.wn) {
        v.ax += (v.wvx / v.wn - v.vx) * K_COUPLE;
        v.ay += (v.wvy / v.wn - v.vy) * K_COUPLE;
      }
      let dm = damp;
      if (env.sand) dm *= Math.exp(-env.sand.drag(v.x, v.y) * 2.4 * h);
      v.vx = (v.vx + v.ax * h) * dm;
      v.vy = (v.vy + v.ay * h) * dm;
      const sp = v.vx * v.vx + v.vy * v.vy;
      if (sp > VMAX * VMAX) { const s = VMAX / Math.sqrt(sp); v.vx *= s; v.vy *= s; }
      v.x += v.vx * h;
      v.y += v.vy * h;
      if (v.x !== v.x || v.y !== v.y) { v.x = v.bx; v.y = v.by; v.vx = v.vy = 0; }
    }
  }

  // edge bend: a damped spring per edge so lines bow and then settle back
  function bends(mesh, dt, env) {
    const edges = mesh.edges;
    const cur = env.cursor;
    for (let i = 0; i < edges.length; i++) {
      const e = edges[i];
      let tx = 0, ty = 0;
      if (cur) {
        const mx = (e.a.x + e.b.x) * 0.5, my = (e.a.y + e.b.y) * 0.5;
        cur.bendTarget(mx, my, e, env);
        tx = cur.bt.x; ty = cur.bt.y;
        if (cur.bt.heat > e.heat) e.heat = cur.bt.heat;
      }
      const ax = (tx - e.bx) * 90 - e.bvx * 9;
      const ay = (ty - e.by) * 90 - e.bvy * 9;
      e.bvx += ax * dt; e.bvy += ay * dt;
      e.bx += e.bvx * dt; e.by += e.bvy * dt;
    }
  }

  function advance(mesh, frameDt, env) {
    prepare(mesh, frameDt, env);
    let left = Math.min(frameDt, STEP * 3);
    while (left > 1e-5) {
      const h = Math.min(STEP, left);
      substep(mesh, h, env);
      left -= h;
    }
    bends(mesh, frameDt, env);
  }

  Geo.Physics = { advance, STEP };
})(typeof window !== 'undefined' ? window : globalThis);
