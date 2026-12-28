(function (root) {
  const Geo = root.Geo = root.Geo || {};
  const U = Geo.util;

  function inQuiet(rects, x, y, oy, pad) {
    for (let i = 0; i < rects.length; i++) {
      const r = rects[i];
      if (x > r.x - pad && x < r.x + r.w + pad && y > r.y + oy - pad && y < r.y + r.h + oy + pad) return true;
    }
    return false;
  }

  function centroid(loop, out) {
    let x = 0, y = 0;
    for (let i = 0; i < loop.length; i++) { x += loop[i].x; y += loop[i].y; }
    out.x = x / loop.length; out.y = y / loop.length;
  }

  function polyArea(loop) {
    let a = 0;
    for (let i = 0; i < loop.length; i++) {
      const p = loop[i], q = loop[(i + 1) % loop.length];
      a += p.x * q.y - q.x * p.y;
    }
    return Math.abs(a) * 0.5;
  }

  // polygons that get engraved for a few seconds (hatching, cross hatching,
  // contour insets) and small markers on the faces that are not hexagons
  class Facets {
    constructor(mesh, rng, coarse, L) {
      this.mesh = mesh;
      this.rng = rng;
      this.coarse = coarse;
      this.L = L;
      this.list = [];
      this.marks = new Map();
      this.clock = 0;
      this.spawnClock = 0;
      this.markClock = 0;
      this.max = coarse ? 7 : 16;
      this.fixed = false;
      this.tmp = { x: 0, y: 0 };
    }

    valid(loop) {
      const m = this.mesh.map;
      for (let i = 0; i < loop.length; i++) {
        const v = loop[i];
        if (v.idx < 0) return false;
        const e = m.get(Geo.pairKey(v, loop[(i + 1) % loop.length]));
        if (!e || e.dying || e.grow < 0.9) return false;
      }
      return true;
    }

    pickVertex(env) {
      const verts = this.mesh.verts;
      if (!verts.length) return null;
      const cur = env.cursor;
      if (cur && cur.presence > 0.25 && this.rng() < 0.75) {
        const R = cur.R * 0.95;
        const near = [];
        for (let i = 0; i < verts.length; i++) {
          const v = verts[i];
          const dx = v.x - cur.x, dy = v.y - cur.y;
          if (dx * dx + dy * dy < R * R) near.push(v);
        }
        if (near.length) return near[(this.rng() * near.length) | 0];
      }
      for (let t = 0; t < 8; t++) {
        const v = verts[(this.rng() * verts.length) | 0];
        if (v.x < 0 || v.x > env.w || v.y < env.oy || v.y > env.h + env.oy) continue;
        if (this.rng() < 0.3 + env.dens(v.x, v.y) * 0.9) return v;
      }
      return null;
    }

    spawn(env) {
      const v = this.pickVertex(env);
      if (!v || v.adj.length < 2) return false;
      const nb = this.mesh.other(v.adj[(this.rng() * v.adj.length) | 0], v);
      const loop = this.mesh.faceLoop(v, nb, 10);
      if (!loop || loop.length < 4 || loop.length > 9 || new Set(loop).size !== loop.length) return false;
      if (!this.valid(loop)) return false;
      centroid(loop, this.tmp);
      const cx = this.tmp.x, cy = this.tmp.y;
      if (cx < -10 || cx > env.w + 10 || cy < env.oy - 10 || cy > env.h + env.oy + 10) return false;
      if (inQuiet(env.quiet, cx, cy, env.oy, 26)) return false;
      const area = polyArea(loop);
      if (area < this.L * this.L * 0.22 || area > this.L * this.L * 2.6) return false;
      for (let i = 0; i < this.list.length; i++) {
        const o = this.list[i].loop;
        for (let k = 0; k < loop.length; k++) if (o.indexOf(loop[k]) >= 0) return false;
      }
      this.list.push({
        loop, alpha: 0, age: 0, life: 5 + this.rng() * 8, dying: false,
        style: (this.rng() * 3) | 0, ang: this.rng() * Math.PI,
        sp: (this.coarse ? 6 : 4.4) + this.rng() * 2.2
      });
      return true;
    }

    refreshMarks(env) {
      const faces = this.mesh.faces();
      const seenNow = this.clock;
      for (let i = 0; i < faces.length; i++) {
        const f = faces[i];
        if (f.n === 6 || f.n < 4 || f.n > 9) continue;
        centroid(f.loop, this.tmp);
        if (this.tmp.x < -10 || this.tmp.x > env.w + 10 || this.tmp.y < env.oy - 10 || this.tmp.y > env.h + env.oy + 10) continue;
        const ids = f.loop.map((v) => v.id).sort((a, b) => a - b).join('_');
        let m = this.marks.get(ids);
        if (!m) {
          if (this.marks.size > 90) continue;
          m = { loop: f.loop, n: f.n, alpha: 0, seen: seenNow };
          this.marks.set(ids, m);
        }
        m.loop = f.loop; m.seen = seenNow;
      }
    }

    update(dt, env) {
      this.clock += dt;
      if (this.fixed) return;
      this.spawnClock += dt;
      if (this.spawnClock > 0.32) {
        this.spawnClock = 0;
        if (this.list.length < this.max && this.rng() < 0.7) this.spawn(env);
      }
      for (let i = this.list.length - 1; i >= 0; i--) {
        const f = this.list[i];
        f.age += dt;
        let fast = false;
        if (!this.valid(f.loop)) { f.dying = true; fast = true; }
        else if (f.age > f.life) f.dying = true;
        const rate = fast ? 8 : (f.dying ? 2.2 : 2.6);
        f.alpha += ((f.dying ? 0 : 1) - f.alpha) * (1 - Math.exp(-rate * dt));
        if (f.dying && f.alpha < 0.02) this.list.splice(i, 1);
      }
      this.markClock += dt;
      if (this.markClock > 0.8) {
        this.markClock = 0;
        this.refreshMarks(env);
      }
      for (const [k, m] of this.marks) {
        const ok = this.clock - m.seen < 1.8 && this.valid(m.loop);
        m.alpha += ((ok ? 1 : 0) - m.alpha) * (1 - Math.exp(-3.2 * dt));
        if (!ok && m.alpha < 0.02) this.marks.delete(k);
      }
    }

    // fill the static (reduced motion) scene right away
    snapshot(env) {
      this.fixed = true;
      for (let t = 0; t < 120 && this.list.length < Math.min(this.max, 10); t++) this.spawn(env);
      for (const f of this.list) { f.alpha = 1; f.life = 1e9; }
      this.refreshMarks(env);
      for (const m of this.marks.values()) m.alpha = 1;
    }

    draw(ctx, rgb, mult, st) {
      const quiet = st.quiet, oy = st.oy;
      const col = 'rgb(' + rgb + ')';
      ctx.strokeStyle = col;
      ctx.fillStyle = col;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      const tmp = this.tmp;

      for (let i = 0; i < this.list.length; i++) {
        const f = this.list[i];
        if (f.alpha < 0.02) continue;
        const loop = f.loop;
        centroid(loop, tmp);
        if (inQuiet(quiet, tmp.x, tmp.y, oy, 10)) continue;
        const cx = tmp.x, cy = tmp.y;
        ctx.globalAlpha = Math.min(1, f.alpha * mult * st.appear);
        ctx.lineWidth = 0.8;
        if (f.style === 2) {
          ctx.beginPath();
          const steps = [0.82, 0.64, 0.46, 0.28];
          for (let s = 0; s < steps.length; s++) {
            const k = steps[s];
            for (let j = 0; j < loop.length; j++) {
              const x = cx + (loop[j].x - cx) * k, y = cy + (loop[j].y - cy) * k;
              if (j === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
            }
            ctx.closePath();
          }
          ctx.stroke();
          continue;
        }
        ctx.save();
        ctx.beginPath();
        for (let j = 0; j < loop.length; j++) {
          if (j === 0) ctx.moveTo(loop[j].x, loop[j].y); else ctx.lineTo(loop[j].x, loop[j].y);
        }
        ctx.closePath();
        ctx.clip();
        ctx.beginPath();
        const passes = f.style === 1 ? 2 : 1;
        const sp = f.style === 1 ? f.sp * 1.5 : f.sp;
        for (let p = 0; p < passes; p++) {
          const a = f.ang + p * Math.PI * 0.5;
          const dx = Math.cos(a), dy = Math.sin(a), nx = -dy, ny = dx;
          let lo = 1e9, hi = -1e9;
          for (let j = 0; j < loop.length; j++) {
            const s = nx * loop[j].x + ny * loop[j].y;
            if (s < lo) lo = s;
            if (s > hi) hi = s;
          }
          const R = 400;
          const ox = dx * (cx * dx + cy * dy), oyy = dy * (cx * dx + cy * dy);
          for (let s = lo + sp * 0.5; s < hi; s += sp) {
            const bx = nx * s + ox, by = ny * s + oyy;
            ctx.moveTo(bx - dx * R, by - dy * R);
            ctx.lineTo(bx + dx * R, by + dy * R);
          }
        }
        ctx.stroke();
        ctx.restore();
      }

      // markers: dot on pentagons, ring on heptagons, square on quadrilaterals
      ctx.lineWidth = 1;
      for (const m of this.marks.values()) {
        if (m.alpha < 0.02) continue;
        centroid(m.loop, tmp);
        if (inQuiet(quiet, tmp.x, tmp.y, oy, 8)) continue;
        ctx.globalAlpha = Math.min(1, m.alpha * mult * st.appear);
        ctx.beginPath();
        if (m.n === 5) {
          ctx.arc(tmp.x, tmp.y, 2.5, 0, Math.PI * 2);
          ctx.fill();
        } else if (m.n === 7) {
          ctx.arc(tmp.x, tmp.y, 3.6, 0, Math.PI * 2);
          ctx.stroke();
        } else if (m.n === 4) {
          ctx.rect(tmp.x - 2.4, tmp.y - 2.4, 4.8, 4.8);
          ctx.fill();
        } else {
          ctx.arc(tmp.x, tmp.y, 4.6, 0, Math.PI * 2);
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(tmp.x, tmp.y, 1.6, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
    }
  }

  Geo.Facets = Facets;
  Geo.inQuiet = inQuiet;
})(typeof window !== 'undefined' ? window : globalThis);
