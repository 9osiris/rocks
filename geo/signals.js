(function (root) {
  const Geo = root.Geo = root.Geo || {};

  // short bright strokes that run along the edges, hop across junctions and
  // fade out, like a signal being routed through the network
  class Signals {
    constructor(mesh, rng, coarse, L) {
      this.mesh = mesh;
      this.rng = rng;
      this.L = L;
      this.p = [];
      this.max = coarse ? 12 : 30;
      this.acc = 0;
    }

    startOn(v, avoidE) {
      const m = this.mesh;
      const opts = [];
      for (let i = 0; i < v.adj.length; i++) {
        const e = v.adj[i];
        if (e === avoidE || e.dying || e.grow < 0.9) continue;
        opts.push(e);
      }
      if (!opts.length) return null;
      return opts[(this.rng() * opts.length) | 0];
    }

    launch(v, fast) {
      if (this.p.length >= this.max) return false;
      const e = this.startOn(v, null);
      if (!e) return false;
      const b = this.mesh.other(e, v);
      this.p.push({
        e, a: v, b, t: 0, hops: 0, maxHops: 4 + ((this.rng() * 10) | 0),
        sp: (fast ? 260 : 150) + this.rng() * 130, tail: 34 + this.rng() * 40,
        w: 1.5 + this.rng() * 1.3, alpha: 0, dying: false
      });
      return true;
    }

    burst(x, y, n) {
      const verts = this.mesh.verts;
      let best = null, bd = 1e12;
      for (let i = 0; i < verts.length; i++) {
        const v = verts[i];
        const d = (v.x - x) * (v.x - x) + (v.y - y) * (v.y - y);
        if (d < bd && v.adj.length >= 2) { bd = d; best = v; }
      }
      if (!best) return;
      for (let i = 0; i < n; i++) this.launch(best, true);
    }

    update(dt, env) {
      this.acc += dt * 1.15;
      let guard = 0;
      while (this.acc >= 1 && guard++ < 3) {
        this.acc -= 1;
        const verts = this.mesh.verts;
        for (let t = 0; t < 8; t++) {
          const v = verts[(this.rng() * verts.length) | 0];
          if (!v || v.x < 0 || v.x > env.w || v.y < env.oy || v.y > env.h + env.oy) continue;
          if (this.rng() < 0.25 + env.dens(v.x, v.y) * 0.9 && this.launch(v, false)) break;
        }
      }
      if (this.acc > 2) this.acc = 2;

      for (let i = this.p.length - 1; i >= 0; i--) {
        const p = this.p[i];
        if (p.e.idx < 0) p.dying = true;
        p.alpha += ((p.dying ? 0 : 1) - p.alpha) * (1 - Math.exp(-(p.dying ? 9 : 10) * dt));
        if (p.dying) { if (p.alpha < 0.03) this.p.splice(i, 1); continue; }
        const len = Math.hypot(p.b.x - p.a.x, p.b.y - p.a.y) || 1;
        p.t += p.sp * dt / len;
        if (p.t >= 1) {
          const at = p.b;
          const next = p.hops < p.maxHops ? this.startOn(at, p.e) : null;
          if (!next) { p.t = 1; p.dying = true; continue; }
          p.hops++;
          p.e = next; p.a = at; p.b = this.mesh.other(next, at); p.t = 0;
        }
      }
    }

    draw(ctx, rgb, mult, st) {
      const col = 'rgb(' + rgb + ')';
      ctx.strokeStyle = col;
      ctx.fillStyle = col;
      ctx.lineCap = 'round';
      const quiet = st.quiet, oy = st.oy;
      for (let i = 0; i < this.p.length; i++) {
        const p = this.p[i];
        if (p.alpha < 0.03) continue;
        const ax = p.a.x, ay = p.a.y, bx = p.b.x, by = p.b.y;
        const len = Math.hypot(bx - ax, by - ay) || 1;
        const hx = ax + (bx - ax) * p.t, hy = ay + (by - ay) * p.t;
        if (Geo.inQuiet(quiet, hx, hy, oy, 10)) continue;
        const ts = Math.max(0, p.t - p.tail / len);
        ctx.globalAlpha = Math.min(1, p.alpha * mult * st.appear);
        ctx.lineWidth = p.w;
        ctx.beginPath();
        ctx.moveTo(ax + (bx - ax) * ts, ay + (by - ay) * ts);
        ctx.lineTo(hx, hy);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(hx, hy, p.w * 1.25, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
  }

  Geo.Signals = Signals;
})(typeof window !== 'undefined' ? window : globalThis);
