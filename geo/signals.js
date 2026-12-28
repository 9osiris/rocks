(function (root) {
  const Geo = root.Geo = root.Geo || {};

  const N = 18;

  // live wriggling filaments that slither along edges, peel off into free space,
  // whip across cells, dive into polygon center dots, and stitch dual-graph tethers
  class Signals {
    constructor(mesh, rng, coarse, L, facets) {
      this.mesh = mesh;
      this.rng = rng;
      this.coarse = coarse;
      this.L = L;
      this.facets = facets || null;
      this.p = [];
      this.tethers = [];
      this.max = coarse ? 11 : 24;
      this.acc = 0;
      this.jumps = 0;
      this.rx = new Float32Array(N);
      this.ry = new Float32Array(N);
    }

    startOn(v, avoidE) {
      const opts = [];
      for (let i = 0; i < v.adj.length; i++) {
        const e = v.adj[i];
        if (e === avoidE || e.dying || e.grow < 0.9) continue;
        opts.push(e);
      }
      if (!opts.length) return null;
      return opts[(this.rng() * opts.length) | 0];
    }

    edgePoint(e, a, b, t, out) {
      const mx = (a.x + b.x) * 0.5 + e.bx;
      const my = (a.y + b.y) * 0.5 + e.by;
      const om = 1 - t;
      out.x = om * om * a.x + 2 * om * t * mx + t * t * b.x;
      out.y = om * om * a.y + 2 * om * t * my + t * t * b.y;
    }

    makeSpine(x, y, dx, dy, segLen) {
      const sx = new Float32Array(N);
      const sy = new Float32Array(N);
      for (let k = 0; k < N; k++) {
        sx[k] = x - dx * segLen * k * 0.35;
        sy[k] = y - dy * segLen * k * 0.35;
      }
      return { sx, sy };
    }

    launch(v, fast) {
      if (this.p.length >= this.max || !v) return false;
      const e = this.startOn(v, null);
      if (!e) return false;
      const b = this.mesh.other(e, v);
      const dx = b.x - v.x, dy = b.y - v.y;
      const len = Math.hypot(dx, dy) || 1;
      const segLen = (this.coarse ? 2.8 : 3.3) + this.rng() * 1.1;
      const sp = this.makeSpine(v.x, v.y, dx / len, dy / len, segLen);
      const baseAmp = (this.coarse ? 3.8 : 4.8) + this.rng() * 2.5;
      const baseOmega = 16 + this.rng() * 8;
      this.p.push({
        mode: 'crawl',
        e, a: v, b, t: 0,
        hops: 0,
        leapAtHop: 1 + ((this.rng() * 2) | 0),
        maxHops: 4 + ((this.rng() * 5) | 0),
        sp: (fast ? 225 : 155) + this.rng() * 95,
        w: 1.65 + this.rng() * 0.55,
        segLen,
        curSeg: segLen,
        sx: sp.sx,
        sy: sp.sy,
        hx: v.x,
        hy: v.y,
        vx: dx / len,
        vy: dy / len,
        phase: this.rng() * Math.PI * 2,
        seed: this.rng() * Math.PI * 2,
        freq: 8.2 + this.rng() * 3.8,
        baseAmp,
        amp: baseAmp,
        baseOmega,
        omega: baseOmega,
        fast: !!fast,
        chainLeft: this.rng() < 0.62 ? (1 + ((this.rng() * 2) | 0)) : 0,
        visited: new Set(),
        target: null,
        fromDot: null,
        x0: v.x, y0: v.y, tx: v.x, ty: v.y,
        arc: 0, u: 0, leapDur: 0.3, sinkT: 0,
        alpha: 0,
        dying: false
      });
      return true;
    }

    beginLeap(p, mark, fromDot) {
      const x0 = p.sx[0], y0 = p.sy[0];
      const tx = mark.cx, ty = mark.cy;
      const dx = tx - x0, dy = ty - y0;
      const dist = Math.hypot(dx, dy) || 1;
      const nx = -dy / dist, ny = dx / dist;
      const cross = p.vx * nx + p.vy * ny;
      const sign = Math.abs(cross) > 0.15 ? (cross > 0 ? 1 : -1) : (this.rng() < 0.5 ? -1 : 1);
      const arcMag = Math.min(60, Math.max(16, dist * (0.24 + this.rng() * 0.25)));
      p.mode = 'leap';
      p.target = mark;
      p.fromDot = fromDot || null;
      p.x0 = x0; p.y0 = y0;
      p.tx = tx; p.ty = ty;
      p.arc = sign * arcMag;
      p.u = 0;
      p.leapDur = Math.max(0.21, Math.min(0.46, dist / ((p.fast ? 275 : 220) + this.rng() * 75)));
      p.amp = p.baseAmp * 1.48;
      p.omega = p.baseOmega * 1.42;
      p.curSeg = p.segLen;
      p.visited.add(mark.key);
      mark.anticipate = Math.max(mark.anticipate, 0.92);
    }

    tryLeap(p, env, minR, maxR) {
      const facets = this.facets || env.facets;
      if (!facets) return false;
      const m = facets.findTarget(p.sx[0], p.sy[0], minR, maxR, p.visited, env.quiet, env.oy, env.cursor);
      if (!m) return false;
      this.beginLeap(p, m, null);
      return true;
    }

    advanceSpine(p, hx, hy) {
      const prevX = p.sx[0], prevY = p.sy[0];
      const mdx = hx - prevX, mdy = hy - prevY;
      const ml = Math.hypot(mdx, mdy);
      if (ml > 0.05) { p.vx = mdx / ml; p.vy = mdy / ml; }
      p.sx[0] = hx;
      p.sy[0] = hy;
      p.hx = hx;
      p.hy = hy;
      const seg = p.curSeg;
      for (let k = 1; k < N; k++) {
        const dx = p.sx[k] - p.sx[k - 1];
        const dy = p.sy[k] - p.sy[k - 1];
        const d = Math.hypot(dx, dy);
        if (d > seg && d > 1e-4) {
          const r = seg / d;
          p.sx[k] = p.sx[k - 1] + dx * r;
          p.sy[k] = p.sy[k - 1] + dy * r;
        } else if (p.mode === 'sink' && d > 1e-4) {
          p.sx[k] += (p.sx[k - 1] - p.sx[k]) * 0.48;
          p.sy[k] += (p.sy[k - 1] - p.sy[k]) * 0.48;
        }
      }
    }

    burst(x, y, n) {
      const verts = this.mesh.verts;
      const near = [];
      for (let i = 0; i < verts.length; i++) {
        const v = verts[i];
        if (v.adj.length < 2) continue;
        const d2 = (v.x - x) * (v.x - x) + (v.y - y) * (v.y - y);
        if (d2 < this.L * this.L * 6.5) near.push({ v, d2 });
      }
      near.sort((a, b) => a.d2 - b.d2);
      if (!near.length) return;
      for (let i = 0; i < n; i++) {
        const pick = near[Math.min(near.length - 1, (i + ((this.rng() * 3) | 0)) % Math.min(near.length, 6))];
        this.launch(pick.v, true);
      }
    }

    seedInitial(env) {
      const facets = this.facets || env.facets;
      if (facets) {
        facets.refreshMarks(env, true);
        for (let i = 0; i < (this.coarse ? 3 : 6); i++) {
          if (facets.spawn(env)) {
            const f = facets.list[facets.list.length - 1];
            f.alpha = 0.75;
            f.reveal = 0.7;
          }
        }
      }
      const count = this.coarse ? 4 : 9;
      const verts = this.mesh.verts;
      if (!verts.length) return;
      let spawned = 0;
      for (let t = 0; t < 60 && spawned < count; t++) {
        const v = verts[(this.rng() * verts.length) | 0];
        if (!v || v.x < 20 || v.x > env.w - 20 || v.y < env.oy + 20 || v.y > env.h + env.oy - 20) continue;
        if (Geo.inQuiet(env.quiet, v.x, v.y, env.oy, 26)) continue;
        if (this.launch(v, spawned < 3)) {
          const p = this.p[this.p.length - 1];
          p.alpha = 0.85;
          if (spawned % 2 === 0) this.tryLeap(p, env, 18, this.L * 2.5);
          spawned++;
        }
      }
    }

    update(dt, env) {
      const facets = this.facets || env.facets;
      const cur = env.cursor;
      const curActive = cur && cur.presence > 0.25;
      const rate = (this.coarse ? 1.5 : 3.1) * (curActive ? 1.35 : 1);
      this.acc += dt * rate;
      let guard = 0;
      while (this.acc >= 1 && guard++ < 3) {
        this.acc -= 1;
        if (this.p.length >= this.max) break;
        const verts = this.mesh.verts;
        for (let t = 0; t < 10; t++) {
          const v = verts[(this.rng() * verts.length) | 0];
          if (!v || v.x < 8 || v.x > env.w - 8 || v.y < env.oy + 8 || v.y > env.h + env.oy - 8) continue;
          if (Geo.inQuiet(env.quiet, v.x, v.y, env.oy, 24)) continue;
          let prob = 0.36 + env.dens(v.x, v.y) * 0.85;
          if (curActive && Math.hypot(v.x - cur.x, v.y - cur.y) < cur.R * 1.3) prob += 0.55;
          if (this.rng() < prob && this.launch(v, curActive && this.rng() < 0.45)) break;
        }
      }
      if (this.acc > 2) this.acc = 2;

      const pt = { x: 0, y: 0 };
      for (let i = this.p.length - 1; i >= 0; i--) {
        const p = this.p[i];
        p.phase += dt * p.omega;
        p.alpha += ((p.dying ? 0 : 1) - p.alpha) * (1 - Math.exp(-(p.dying ? 9 : 12) * dt));
        if (p.dying) {
          if (p.alpha < 0.03) this.p.splice(i, 1);
          continue;
        }

        if (p.mode === 'crawl') {
          if (p.e.idx < 0 || p.a.idx < 0 || p.b.idx < 0) {
            if (!this.tryLeap(p, env, 12, this.L * 2.6)) p.dying = true;
            continue;
          }
          const len = Math.hypot(p.b.x - p.a.x, p.b.y - p.a.y) || 1;
          p.t += (p.sp * dt) / len;
          const clampedT = Math.min(1, p.t);
          this.edgePoint(p.e, p.a, p.b, clampedT, pt);
          this.advanceSpine(p, pt.x, pt.y);

          // peel off mid-edge or near cursor to jump straight into a nearby shape's dot
          const nearCur = curActive && Math.hypot(pt.x - cur.x, pt.y - cur.y) < cur.R * 1.35;
          if ((p.hops >= p.leapAtHop && p.t > 0.32 && this.rng() < dt * (nearCur ? 9.5 : 4.8)) || (nearCur && p.t > 0.25 && this.rng() < dt * 5.5)) {
            if (this.tryLeap(p, env, 16, this.L * 2.45)) continue;
          }

          if (p.t >= 1) {
            const at = p.b;
            p.hops++;
            if (p.hops >= p.leapAtHop && this.tryLeap(p, env, 14, this.L * 2.6)) continue;
            const next = p.hops < p.maxHops ? this.startOn(at, p.e) : null;
            if (!next) {
              if (!this.tryLeap(p, env, 12, this.L * 2.8)) p.dying = true;
              continue;
            }
            p.e = next;
            p.a = at;
            p.b = this.mesh.other(next, at);
            p.t = 0;
          }
        } else if (p.mode === 'leap') {
          const tgt = p.target;
          if (tgt && tgt.alpha > 0.08 && (!facets || facets.valid(tgt.loop))) {
            p.tx = tgt.cx;
            p.ty = tgt.cy;
            tgt.anticipate = Math.max(tgt.anticipate, 0.45 + 0.55 * (1 - p.u));
          }
          p.u += dt / p.leapDur;
          const u = Math.min(1, p.u);
          // accelerates smoothly into the dot's pull
          const ue = u * (0.7 + 0.3 * u);
          const dx = p.tx - p.x0, dy = p.ty - p.y0;
          const dist = Math.hypot(dx, dy) || 1;
          const mx = (p.x0 + p.tx) * 0.5 + (-dy / dist) * p.arc;
          const my = (p.y0 + p.ty) * 0.5 + (dx / dist) * p.arc;
          const om = 1 - ue;
          const hx = om * om * p.x0 + 2 * om * ue * mx + ue * ue * p.tx;
          const hy = om * om * p.y0 + 2 * om * ue * my + ue * ue * p.ty;
          this.advanceSpine(p, hx, hy);

          if (p.u >= 1) {
            this.jumps++;
            if (facets && tgt) facets.strike(tgt, p.fast ? 1.2 : 0.95, env);
            if (p.fromDot && tgt && p.fromDot !== tgt && this.tethers.length < (this.coarse ? 6 : 15)) {
              this.tethers.push({
                a: p.fromDot,
                b: tgt,
                arc: p.arc * 0.52,
                age: 0,
                life: 1.35 + this.rng() * 0.95,
                pluck: (this.rng() < 0.5 ? -1 : 1) * (5.5 + this.rng() * 6.5)
              });
            }
            p.mode = 'sink';
            p.sinkT = 0;
          }
        } else if (p.mode === 'sink') {
          const tgt = p.target;
          if (tgt && tgt.alpha > 0.05) { p.tx = tgt.cx; p.ty = tgt.cy; }
          p.sinkT += dt / 0.15;
          p.curSeg = p.segLen * Math.max(0, 1 - p.sinkT);
          this.advanceSpine(p, p.tx, p.ty);
          if (p.sinkT >= 1) {
            if (p.chainLeft > 0 && facets && tgt && tgt.alpha > 0.3 && !Geo.inQuiet(env.quiet, p.tx, p.ty, env.oy, 20)) {
              const nextMark = facets.findTarget(p.tx, p.ty, 22, this.L * 2.6, p.visited, env.quiet, env.oy, env.cursor);
              if (nextMark) {
                p.chainLeft--;
                for (let k = 0; k < N; k++) { p.sx[k] = p.tx; p.sy[k] = p.ty; }
                p.curSeg = p.segLen;
                this.beginLeap(p, nextMark, tgt);
                continue;
              }
            }
            this.p.splice(i, 1);
          }
        }
      }

      for (let i = this.tethers.length - 1; i >= 0; i--) {
        const th = this.tethers[i];
        th.age += dt;
        if (th.age >= th.life || th.a.alpha < 0.05 || th.b.alpha < 0.05) {
          this.tethers.splice(i, 1);
        }
      }
    }

    draw(ctx, rgb, mult, st) {
      const col = 'rgb(' + rgb + ')';
      ctx.strokeStyle = col;
      ctx.fillStyle = col;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      const quiet = st.quiet, oy = st.oy;
      const rx = this.rx, ry = this.ry;

      // plucked dual-graph threads linking neighboring polygon dots after a chain-jump
      for (let i = 0; i < this.tethers.length; i++) {
        const th = this.tethers[i];
        const ax = th.a.cx, ay = th.a.cy, bx = th.b.cx, by = th.b.cy;
        const mx0 = (ax + bx) * 0.5, my0 = (ay + by) * 0.5;
        if (Geo.inQuiet(quiet, mx0, my0, oy, 16)) continue;
        const prog = th.age / th.life;
        const fade = Math.sin(Math.PI * Math.min(1, prog * 1.15));
        const a = Math.min(1, (1 - prog * prog) * Math.min(th.a.alpha, th.b.alpha) * mult * st.appear * 0.9);
        if (a < 0.03 || fade < 0.02) continue;
        const dx = bx - ax, dy = by - ay;
        const dist = Math.hypot(dx, dy) || 1;
        const vib = th.pluck * Math.cos(th.age * 27) * Math.exp(-th.age * 4.2);
        const cx = mx0 + (-dy / dist) * (th.arc + vib);
        const cy = my0 + (dx / dist) * (th.arc + vib);
        ctx.globalAlpha = a;
        ctx.lineWidth = 0.85;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.quadraticCurveTo(cx, cy, bx, by);
        ctx.stroke();
      }

      // wriggling filaments
      for (let i = 0; i < this.p.length; i++) {
        const p = this.p[i];
        if (p.alpha < 0.03) continue;
        if (Geo.inQuiet(quiet, p.sx[0], p.sy[0], oy, 15)) continue;

        const envScale = p.mode === 'sink' ? Math.max(0, 1 - p.sinkT * 0.92) : 1;
        const nosePin = p.mode === 'sink'
          ? 0
          : (p.mode === 'leap' ? Math.max(0, 1 - Math.max(0, p.u - 0.42) / 0.58) : 0.48);

        for (let k = 0; k < N; k++) {
          const k0 = k === 0 ? 0 : k - 1;
          const k1 = k === N - 1 ? N - 1 : k + 1;
          let tx = p.sx[k0] - p.sx[k1];
          let ty = p.sy[k0] - p.sy[k1];
          const tl = Math.hypot(tx, ty);
          const span = (k1 - k0) * Math.max(0.6, p.curSeg);
          const stretch = Math.min(1, tl / Math.max(0.8, span * 0.78));
          if (tl > 1e-3) { tx /= tl; ty /= tl; } else { tx = p.vx; ty = p.vy; }
          const nx = -ty, ny = tx;
          const s = k / (N - 1);
          const bell = Math.sin(Math.PI * Math.pow(s, 0.72));
          const envW = (bell * 0.88 + (1 - s) * 0.24 * nosePin) * envScale * stretch * stretch;
          const wave = Math.sin(p.phase - s * p.freq) + 0.34 * Math.sin(p.phase * 1.65 - s * p.freq * 1.85 + p.seed);
          const off = p.amp * envW * wave * 0.76;
          rx[k] = p.sx[k] + nx * off;
          ry[k] = p.sy[k] + ny * off;
        }

        const baseA = Math.min(1, p.alpha * mult * st.appear);
        ctx.globalAlpha = baseA;

        // dotted capture sightline pulling the wriggler's nose into the target dot
        if (p.mode === 'leap' && p.u > 0.3) {
          ctx.save();
          ctx.globalAlpha = baseA * Math.min(0.85, (p.u - 0.3) * 1.25);
          ctx.lineWidth = 0.72;
          ctx.setLineDash([2.2, 3.8]);
          ctx.beginPath();
          ctx.moveTo(rx[0], ry[0]);
          ctx.lineTo(p.tx, p.ty);
          ctx.stroke();
          ctx.restore();
          ctx.globalAlpha = baseA;
        }

        // full wriggling whip body (tapered tail pass)
        ctx.lineWidth = p.w * 0.62;
        ctx.beginPath();
        ctx.moveTo(rx[0], ry[0]);
        for (let k = 1; k < N - 1; k++) {
          ctx.quadraticCurveTo(rx[k], ry[k], (rx[k] + rx[k + 1]) * 0.5, (ry[k] + ry[k + 1]) * 0.5);
        }
        ctx.lineTo(rx[N - 1], ry[N - 1]);
        ctx.stroke();

        // crisp thicker front body pass
        const midN = 8;
        ctx.lineWidth = p.w;
        ctx.beginPath();
        ctx.moveTo(rx[0], ry[0]);
        for (let k = 1; k < midN; k++) {
          ctx.quadraticCurveTo(rx[k], ry[k], (rx[k] + rx[k + 1]) * 0.5, (ry[k] + ry[k + 1]) * 0.5);
        }
        ctx.stroke();

        // head bead diving into the dot
        const hr = p.w * 1.15 * (p.mode === 'sink' ? Math.max(0.25, 1 - p.sinkT * 0.8) : 1);
        ctx.beginPath();
        ctx.arc(rx[0], ry[0], hr, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
  }

  Geo.Signals = Signals;
})(typeof window !== 'undefined' ? window : globalThis);
