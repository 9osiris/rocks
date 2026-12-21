(function (root) {
  const Geo = root.Geo = root.Geo || {};
  const U = Geo.util;

  const TILE = 256;
  const BASE = [45, 55, 69]; // #2D3745
  const DISTORT = 0.3, FORM = 2.3, HOLD = 11, REC = 2.7;
  const POOL = 340;

  // lighting tile: periodic value noise turned into a normal-ish shade map
  let shadeTile = null;
  function buildTile() {
    const rng = U.mulberry32(9001);
    const n = TILE;
    const h = new Float32Array(n * n);
    const layers = [[6, 0.55], [12, 0.6], [24, 0.7], [48, 0.55], [96, 0.4]];
    for (const [cells, wgt] of layers) {
      const g = new Float32Array(cells * cells);
      for (let i = 0; i < g.length; i++) g[i] = rng() * 2 - 1;
      const step = cells / n;
      for (let y = 0; y < n; y++) {
        const fy = y * step, y0 = Math.floor(fy), ty = fy - y0;
        const sy = ty * ty * (3 - 2 * ty);
        const ya = (y0 % cells) * cells, yb = ((y0 + 1) % cells) * cells;
        for (let x = 0; x < n; x++) {
          const fx = x * step, x0 = Math.floor(fx), tx = fx - x0;
          const sx = tx * tx * (3 - 2 * tx);
          const xa = x0 % cells, xb = (x0 + 1) % cells;
          const top = g[ya + xa] + (g[ya + xb] - g[ya + xa]) * sx;
          const bot = g[yb + xa] + (g[yb + xb] - g[yb + xa]) * sx;
          h[y * n + x] += (top + (bot - top) * sy) * wgt;
        }
      }
    }
    for (let i = 0; i < h.length; i++) h[i] += (rng() * 2 - 1) * 0.6;
    const out = new Int8Array(n * n);
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const a = h[((y + n - 1) % n) * n + (x + n - 1) % n];
        const b = h[((y + 1) % n) * n + (x + 1) % n];
        out[y * n + x] = Math.max(-127, Math.min(127, (a - b) * 46));
      }
    }
    shadeTile = out;
  }

  function hash2(x, y, seed) {
    let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 2147483647)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return (h ^ (h >>> 16)) >>> 0;
  }

  class Sand {
    constructor(opts) {
      this.opts = opts || {};
      this.state = 'idle';
      this.t = 0;
      this.cx = 0; this.cy = 0;
      this.R = 300;
      this.gs = 2;
      this.seed = 1;
      this.bnd = new Float32Array(360);
      this.front = 0;
      this.emerge = 0;
      this.frontVel = 0;
      this.dirty = false;
      this.layer = null;
      this.parts = [];
      for (let i = 0; i < POOL; i++) this.parts.push({ on: false, x: 0, y: 0, vx: 0, vy: 0, z: 0, vz: 0, life: 0, max: 1, s: 1, light: false, landed: false });
      this.shimmer = [];
      this.rng = U.mulberry32(77);
      this.W = 8;
      this.instantMode = false;
      this.frame = 0;
      this.maxB = 0;
      this.oy = 0;
    }

    get active() { return this.state !== 'idle'; }
    get busy() { return this.state === 'forming' || this.state === 'receding'; }

    setSize(w, h, coarse) {
      this.coarse = coarse;
      this.gs = coarse ? 2 : 1;
      this.R = coarse ? U.clamp(Math.min(w, h) * 0.42, 130, 220) : U.clamp(Math.max(w, h) * 0.22, 175, 315);
    }

    ensureLayer() {
      const S = Math.ceil((this.R + 28) * 2);
      const lw = Math.ceil(S / this.gs);
      if (this.layer && this.layer.width === lw) return;
      this.layer = document.createElement('canvas');
      this.layer.width = this.layer.height = lw;
      this.lctx = this.layer.getContext('2d');
      this.img = this.lctx.createImageData(lw, lw);
      this.buf = new Uint32Array(this.img.data.buffer);
      this.S = lw * this.gs;
      const er = Math.min(root.devicePixelRatio || 1, 1.5);
      this.er = er;
      this.edgeLayer = document.createElement('canvas');
      this.edgeLayer.width = this.edgeLayer.height = Math.ceil(this.S * er);
      this.ectx = this.edgeLayer.getContext('2d');
    }

    trigger(x, y, instant) {
      if (this.busy) return false;
      if (!shadeTile) buildTile();
      this.ensureLayer();
      this.cx = x; this.cy = y;
      this.seed = (Math.random() * 1000) | 0;
      this.nA = Math.random() * 40; this.nB = Math.random() * 40;
      this.t = 0;
      this.state = 'forming';
      this.wind = (Math.random() < 0.5 ? -1 : 1) * (6 + Math.random() * 8);
      this.instantMode = !!instant;
      if (instant) { this.state = 'settled'; this.front = 1; this.emerge = 1; }
      this.frontVel = 0;
      this.shimmer.length = 0;
      this.dirty = true;
      this.burstDone = false;
      return true;
    }

    release(instant) {
      if (this.state !== 'settled') return false;
      if (instant) { this.state = 'idle'; return true; }
      this.state = 'receding';
      this.t = 0;
      this.wind = (this.rng() < 0.5 ? -1 : 1) * (28 + this.rng() * 30);
      this.dirty = true;
      return true;
    }

    // irregular outline: radius per degree, shaped by noise that slowly drifts
    updateBoundary(time) {
      const R = this.R * this.front;
      const wob = time * 0.11;
      let mx = 0;
      for (let a = 0; a < 360; a++) {
        const th = a * Math.PI / 180;
        const cx = Math.cos(th), sy = Math.sin(th);
        const n1 = U.noise2(cx * 1.35 + this.nA, sy * 1.35 + this.nB + wob);
        const n2 = U.noise2(cx * 4.2 + this.nB, sy * 4.2 + this.nA - wob * 1.7);
        const n3 = U.noise2(cx * 11 + 3.1, sy * 11 + this.seed * 0.1);
        let shape = 0.76 + n1 * 0.3 + n2 * 0.1 + n3 * 0.035;
        shape = shape < 0.42 ? 0.42 : shape > 1 ? 1 : shape;
        const b = R * shape;
        this.bnd[a] = b;
        if (b > mx) mx = b;
      }
      this.maxB = mx;
    }

    radiusAt(dx, dy) {
      let a = Math.atan2(dy, dx) * 57.29578;
      if (a < 0) a += 360;
      return this.bnd[(a | 0) % 360];
    }

    // 0..1 how deep a point sits inside the material
    depth(x, y) {
      if (this.state === 'idle') return 0;
      const dx = x - this.cx, dy = y - this.oy - this.cy;
      if (dx * dx + dy * dy > (this.maxB + 40) * (this.maxB + 40)) return 0;
      const e = this.radiusAt(dx, dy) - Math.sqrt(dx * dx + dy * dy);
      return U.clamp(e / 34, 0, 1) * this.emerge;
    }

    drag(x, y) { return this.state === 'idle' ? 0 : this.depth(x, y); }

    spawn(x, y, vx, vy, vz, life, size, light) {
      for (let i = 0; i < this.parts.length; i++) {
        const p = this.parts[i];
        if (p.on) continue;
        p.on = true; p.x = x; p.y = y; p.vx = vx; p.vy = vy; p.z = 2 + this.rng() * 4; p.vz = vz;
        p.life = 0; p.max = life; p.s = size; p.light = light; p.landed = false;
        return;
      }
    }

    rimPoint() {
      const a = this.rng() * 360 | 0;
      const th = a * Math.PI / 180;
      const b = this.bnd[a];
      return { a, th, b, c: Math.cos(th), s: Math.sin(th) };
    }

    update(dt, time, env) {
      if (this.state === 'idle') return;
      this.t += dt;
      this.frame++;
      let prevFront = this.front;

      if (this.state === 'forming') {
        if (this.t < DISTORT) {
          const td = this.t / DISTORT;
          this.front = 0.05 + 0.08 * td;
          this.emerge = 0.55 * td;
        } else {
          const tf = U.clamp((this.t - DISTORT) / FORM, 0, 1);
          this.front = 0.13 + 0.87 * (1 - Math.pow(1 - tf, 2.5));
          this.emerge = 0.55 + 0.45 * U.smoothstep(0, 0.45, tf);
          if (tf >= 1) { this.state = 'settled'; this.t = 0; this.front = 1; this.emerge = 1; }
        }
      } else if (this.state === 'settled') {
        this.front = 1; this.emerge = 1;
        if (this.t > HOLD) this.release(this.instantMode);
      } else if (this.state === 'receding') {
        const tr = U.clamp(this.t / REC, 0, 1);
        this.front = 1 - Math.pow(tr, 1.55) * 0.96;
        this.emerge = 1 - U.smoothstep(0.65, 1, tr) * 0.82;
        if (tr >= 1) { this.state = 'idle'; this.front = 0; this.emerge = 0; this.clearParticles(); return; }
      }
      this.frontVel = (this.front - prevFront) / Math.max(dt, 1e-3);
      this.W = this.state === 'receding' ? 18 + 24 * (this.t / REC) : (this.state === 'forming' ? 14 + 18 * (1 - this.emerge) : 13);

      const quarter = env.quality < 1 && (this.frame & 1);
      if (this.state === 'forming' || this.state === 'receding' || this.dirty) {
        this.updateBoundary(time);
        if (!quarter) this.render();
        this.dirty = false;
      }

      this.emitParticles(dt);
      this.stepParticles(dt);
      this.stepShimmer(dt, env);
    }

    clearParticles() { for (const p of this.parts) p.on = false; this.shimmer.length = 0; }

    emitParticles(dt) {
      const R = this.R;
      if (this.state === 'forming') {
        if (!this.burstDone && this.t >= DISTORT) {
          this.burstDone = true;
          for (let i = 0; i < 110; i++) {
            const th = this.rng() * Math.PI * 2, sp = 55 + this.rng() * 215;
            this.spawn(this.cx + Math.cos(th) * 6, this.cy + Math.sin(th) * 6, Math.cos(th) * sp, Math.sin(th) * sp, 75 + this.rng() * 145, 1.3 + this.rng() * 1.1, 0.85 + this.rng() * 1.05, this.rng() < 0.2);
          }
        }
        if (this.t >= DISTORT) {
          const n = Math.max(0, this.frontVel * dt * R * 0.72 + this.rng());
          for (let i = 0; i < (n | 0); i++) {
            const r = this.rimPoint();
            const sp = 24 + this.rng() * 125;
            this.spawn(this.cx + r.c * r.b, this.cy + r.s * r.b, r.c * sp + (this.rng() - 0.5) * 28, r.s * sp + (this.rng() - 0.5) * 28, 34 + this.rng() * 95, 0.85 + this.rng() * 1.0, 0.85 + this.rng() * 1.0, this.rng() < 0.22);
          }
        } else if (this.rng() < 0.65) {
          const th = this.rng() * Math.PI * 2, rr = this.rng() * 22;
          this.spawn(this.cx + Math.cos(th) * rr, this.cy + Math.sin(th) * rr, Math.cos(th) * 20, Math.sin(th) * 20, 28 + this.rng() * 38, 0.5, 0.95, false);
        }
      } else if (this.state === 'receding') {
        const n = 4.5 + this.rng() * 3.5;
        for (let i = 0; i < n; i++) {
          const r = this.rimPoint();
          const inset = this.rng() * 26;
          const bx = this.cx + r.c * (r.b - inset), by = this.cy + r.s * (r.b - inset);
          this.spawn(bx, by, r.c * (12 + this.rng() * 44) + this.wind, r.s * (12 + this.rng() * 44) - 5, 18 + this.rng() * 70, 0.95 + this.rng() * 1.3, 0.85 + this.rng() * 1.0, this.rng() < 0.22);
        }
      }
    }

    stepParticles(dt) {
      for (let i = 0; i < this.parts.length; i++) {
        const p = this.parts[i];
        if (!p.on) continue;
        p.life += dt;
        if (p.life > p.max) { p.on = false; continue; }
        if (!p.landed) {
          p.vz -= 420 * dt;
          p.z += p.vz * dt;
          const k = Math.exp(-0.9 * dt);
          p.vx *= k; p.vy *= k;
          p.x += p.vx * dt; p.y += p.vy * dt;
          if (p.z <= 0) { p.z = 0; p.landed = true; p.vx *= 0.15; p.vy *= 0.15; p.life = Math.max(p.life, p.max * 0.45); }
        } else {
          p.x += p.vx * dt; p.y += p.vy * dt;
          p.vx *= Math.exp(-6 * dt); p.vy *= Math.exp(-6 * dt);
        }
      }
    }

    stepShimmer(dt, env) {
      const want = env.quality < 1 ? 0 : (this.coarse ? 36 : 70);
      const live = this.state === 'settled' || (this.state === 'forming' && this.emerge > 0.8) || (this.state === 'receding' && this.emerge > 0.5);
      if (!live) { if (this.shimmer.length) this.shimmer.length = Math.max(0, this.shimmer.length - 3); return; }
      while (this.shimmer.length < want) {
        const th = this.rng() * Math.PI * 2, rr = Math.sqrt(this.rng());
        this.shimmer.push({ th, rr, x: 0, y: 0, vx: (this.rng() - 0.5) * 12, vy: (this.rng() - 0.5) * 7, ph: this.rng() * 6.28, light: this.rng() < 0.6, init: false });
      }
      for (let i = 0; i < this.shimmer.length; i++) {
        const g = this.shimmer[i];
        if (!g.init) {
          const a = (this.rng() * 360) | 0;
          const rad = this.bnd[a] * 0.9 * Math.sqrt(this.rng());
          g.x = this.cx + Math.cos(a * 0.01745) * rad; g.y = this.cy + Math.sin(a * 0.01745) * rad; g.init = true;
        }
        g.x += (g.vx + (this.wind || 6) * 0.25) * dt;
        g.y += g.vy * dt;
        g.ph += dt * (1.5 + (i % 5) * 0.4);
        const dx = g.x - this.cx, dy = g.y - this.cy;
        if (dx * dx + dy * dy > this.maxB * this.maxB * 0.8) g.init = false;
      }
    }

    render() {
      const lw = this.layer.width, buf = this.buf, gs = this.gs;
      buf.fill(0);
      const half = this.S * 0.5;
      const W = this.W;
      const rEff = this.maxB + W * 1.7 + gs;
      const emerge = this.emerge;
      const seed = this.seed;
      const tile = shadeTile;
      const tOff = (seed * 37) & 255;
      for (let j = 0; j < lw; j++) {
        const dy = (j + 0.5) * gs - half;
        if (dy > rEff || dy < -rEff) continue;
        const span = Math.sqrt(Math.max(0, rEff * rEff - dy * dy));
        let i0 = Math.floor((half - span) / gs), i1 = Math.ceil((half + span) / gs);
        if (i0 < 0) i0 = 0; if (i1 > lw) i1 = lw;
        const jFine = ((j + tOff) & 255) << 8;
        const jLow = (((j >> 2) + tOff * 5) & 255) << 8;
        for (let i = i0; i < i1; i++) {
          const dx = (i + 0.5) * gs - half;
          const r = Math.sqrt(dx * dx + dy * dy);
          let a = Math.atan2(dy, dx) * 57.29578;
          if (a < 0) a += 360;
          const sh = tile[jFine | ((i + tOff * 3) & 255)];
          const shLow = tile[jLow | (((i >> 2) + tOff * 7) & 255)];
          const warp = (shLow * 0.0038 + sh * 0.0014) * W;
          const e = this.bnd[(a | 0) % 360] - r + warp;
          if (e <= 0) continue;
          const hv = hash2(i, j, seed);
          if (e < W) {
            const thr = Math.pow(e / W, 0.72) * (0.38 + 0.62 * emerge);
            if ((hv & 1023) >= thr * 1024) continue;
          } else if (emerge < 0.995) {
            const core = Math.min(1, 0.48 + emerge * 0.75 + (e - W) * 0.028);
            if (core < 1 && (hv & 1023) >= core * 1024) continue;
          }
          let d = sh * 0.095 + shLow * 0.038 + (((hv >>> 10) & 255) - 128) * 0.055;
          if (e < 10) d += (1 - e / 10) * 9.5;
          else if (e < 24) d -= (1 - (e - 10) / 14) * 4.5;
          if (((hv >>> 18) & 255) > 252) d += 26;
          let rr = BASE[0] + d, gg = BASE[1] + d, bb = BASE[2] + d * 1.05;
          rr = rr < 0 ? 0 : rr > 255 ? 255 : rr; gg = gg < 0 ? 0 : gg > 255 ? 255 : gg; bb = bb < 0 ? 0 : bb > 255 ? 255 : bb;
          buf[j * lw + i] = (255 << 24) | ((bb | 0) << 16) | ((gg | 0) << 8) | (rr | 0);
        }
      }
      this.lctx.putImageData(this.img, 0, 0);
    }

    // mesh response: the front shoves nearby vertices as it passes
    push(mesh, h, env) {
      if (this.state === 'idle') return;
      const verts = mesh.verts;
      const R = this.maxB + 50;
      const forming = this.state === 'forming';
      const receding = this.state === 'receding';
      const sp = U.clamp(Math.abs(this.frontVel) * 0.55, 0, 1.4);
      const dist = this.t < DISTORT && forming;
      const k = dist ? U.smoothstep(0, 1, this.t / DISTORT) : 0;
      for (let i = 0; i < verts.length; i++) {
        const v = verts[i];
        const dx = v.x - this.cx, dy = v.y - this.oy - this.cy;
        if (dx > R || dx < -R || dy > R || dy < -R) continue;
        const r = Math.sqrt(dx * dx + dy * dy) + 1e-3;
        const ux = dx / r, uy = dy / r;
        if (dist) {
          const q = 1 - r / (this.R * 0.55);
          if (q > 0) {
            const jitter = Math.sin(this.t * 44 + v.s1) * 0.5;
            v.ax += (ux * (-5200 * k * q) - uy * jitter * 2600 * q) ;
            v.ay += (uy * (-5200 * k * q) + ux * jitter * 2600 * q);
            v.heat = Math.max(v.heat, q);
          }
          continue;
        }
        if (!forming && !receding) continue;
        const e = this.radiusAt(dx, dy) - r;
        const ae = Math.abs(e);
        if (ae < 52) {
          const q = 1 - ae / 52;
          const dir = forming ? 1 : -0.6;
          const a = 9500 * sp * q * q * dir;
          v.ax += ux * a; v.ay += uy * a;
          v.heat = Math.max(v.heat, q * 0.8);
        }
      }
    }

    // overlay: lighter polygon outlines clipped to the material
    drawLit(ctx, drawEdges) {
      if (this.state === 'idle' || !this.layer) return;
      const S = this.S, er = this.er;
      const x0 = this.cx - S * 0.5, y0 = this.cy - S * 0.5;
      const ectx = this.ectx;
      ectx.setTransform(1, 0, 0, 1, 0, 0);
      ectx.globalCompositeOperation = 'source-over';
      ectx.clearRect(0, 0, this.edgeLayer.width, this.edgeLayer.height);
      ectx.setTransform(er, 0, 0, er, -x0 * er, -y0 * er);
      drawEdges(ectx);
      ectx.setTransform(1, 0, 0, 1, 0, 0);
      ectx.globalCompositeOperation = 'destination-in';
      ectx.imageSmoothingEnabled = false;
      ectx.drawImage(this.layer, 0, 0, this.layer.width, this.layer.height, 0, 0, this.edgeLayer.width, this.edgeLayer.height);
      ctx.drawImage(this.edgeLayer, 0, 0, this.edgeLayer.width, this.edgeLayer.height, x0, y0, S, S);
    }

    draw(ctx) {
      if (this.state === 'idle' || !this.layer) return;
      const S = this.S;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(this.layer, 0, 0, this.layer.width, this.layer.height, this.cx - S * 0.5, this.cy - S * 0.5, S, S);
    }

    drawParticles(ctx, time) {
      if (this.state === 'idle') return;
      const dark = 'rgba(45,55,69,', mid = 'rgba(92,106,124,';
      for (let i = 0; i < this.parts.length; i++) {
        const p = this.parts[i];
        if (!p.on) continue;
        const f = 1 - p.life / p.max;
        const a = Math.min(1, f * 1.8) * (p.landed ? 0.85 : 1);
        ctx.fillStyle = (p.light ? mid : dark) + a.toFixed(3) + ')';
        ctx.fillRect(p.x, p.y - p.z * 0.35, p.s, p.s);
      }
      for (let i = 0; i < this.shimmer.length; i++) {
        const g = this.shimmer[i];
        if (!g.init) continue;
        const a = 0.18 + 0.32 * (0.5 + 0.5 * Math.sin(g.ph));
        ctx.fillStyle = g.light ? 'rgba(130,146,166,' + a.toFixed(3) + ')' : 'rgba(18,24,33,' + a.toFixed(3) + ')';
        ctx.fillRect(g.x, g.y, 1.05, 1.05);
      }
    }

    rect() {
      if (!this.layer) return null;
      return { x: this.cx - this.S * 0.5, y: this.cy - this.S * 0.5, w: this.S, h: this.S };
    }
  }

  Geo.Sand = Sand;
  Geo.SAND_TIMING = { DISTORT, FORM, HOLD, REC };
})(typeof window !== 'undefined' ? window : globalThis);
