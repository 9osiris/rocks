(function (root) {
  const Geo = root.Geo = root.Geo || {};
  const U = Geo.util;

  const LEVELS = 7;

  // builds batched Path2D buckets so the same geometry can be stroked on the
  // main canvas in black and again, clipped to the sand, in a light tone
  class Renderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d', { alpha: true });
      this.dpr = 1;
      this.w = 0; this.h = 0;
      this.paths = [];
      this.dots = null;
      this.levelAlpha = [];
      for (let i = 0; i < LEVELS; i++) this.levelAlpha.push(0.1 + (i / (LEVELS - 1)) * 0.78);
    }

    resize(w, h, dpr) {
      this.w = w; this.h = h; this.dpr = dpr;
      this.canvas.width = Math.floor(w * dpr);
      this.canvas.height = Math.floor(h * dpr);
    }

    build(mesh, st) {
      const paths = [];
      for (let i = 0; i < LEVELS; i++) paths.push(new Path2D());
      const dots = new Path2D();
      const appear = st.appear;
      const quiet = st.quiet, nq = quiet.length;
      const oy = st.oy;
      const edges = mesh.edges;
      const x0 = -40, y0 = -40 + oy, x1 = this.w + 40, y1 = this.h + 40 + oy;
      for (let i = 0; i < edges.length; i++) {
        const e = edges[i];
        const a = e.from, b = e.from === e.a ? e.b : e.a;
        const mx = (a.x + b.x) * 0.5, my = (a.y + b.y) * 0.5;
        if (mx < x0 - 90 || mx > x1 + 90 || my < y0 - 90 || my > y1 + 90) continue;

        // keep lines calm behind text: a soft halo around each text block
        let tq = 1;
        for (let k = 0; k < nq; k++) {
          const r = quiet[k];
          const ddx = mx < r.x ? r.x - mx : mx > r.x + r.w ? mx - r.x - r.w : 0;
          const ddy = my < r.y + oy ? r.y + oy - my : my > r.y + r.h + oy ? my - r.y - r.h - oy : 0;
          if (ddx > 64 || ddy > 64) continue;
          const dd = Math.sqrt(ddx * ddx + ddy * ddy);
          const f = r.k + (1 - r.k) * U.smoothstep(0, 64, dd);
          if (f < tq) tq = f;
        }
        e.q = st.instant ? tq : (e.q + (tq - e.q) * 0.1);

        let alpha = (0.46 + Math.min(1, e.heat) * 0.34) * e.q * appear;
        const g = e.grow;
        if (g < 1) alpha *= 0.4 + 0.6 * g;
        const lv = Math.min(LEVELS - 1, Math.max(0, Math.round((alpha - 0.1) / 0.78 * (LEVELS - 1))));
        const p = paths[lv];
        if (g < 0.999) {
          const t = g * g * (3 - 2 * g);
          p.moveTo(a.x, a.y);
          p.lineTo(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t);
        } else {
          p.moveTo(a.x, a.y);
          const bx = e.bx, by = e.by;
          if (bx * bx + by * by > 0.5) p.quadraticCurveTo(mx + bx, my + by, b.x, b.y);
          else p.lineTo(b.x, b.y);
        }
      }

      const verts = mesh.verts;
      for (let i = 0; i < verts.length; i++) {
        const v = verts[i];
        if (v.x < x0 || v.x > x1 || v.y < y0 || v.y > y1) continue;
        const d = v.adj.length;
        if (d === 3 && v.heat < 0.55) continue;
        const r = d === 3 ? 1.1 : d >= 4 ? 1.9 : 1.6;
        dots.moveTo(v.x + r, v.y);
        dots.arc(v.x, v.y, r, 0, Math.PI * 2);
      }
      this.paths = paths;
      this.dots = dots;
      this.st = st;
    }

    strokeLayer(ctx, rgb, mult, widthMul) {
      ctx.lineWidth = 0.85 * widthMul;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (let i = 0; i < LEVELS; i++) {
        ctx.strokeStyle = 'rgba(' + rgb + ',' + Math.min(1, this.levelAlpha[i] * mult).toFixed(3) + ')';
        ctx.stroke(this.paths[i]);
      }
      ctx.fillStyle = 'rgba(' + rgb + ',' + Math.min(1, 0.7 * mult * this.st.appear).toFixed(3) + ')';
      ctx.fill(this.dots);
    }

    frame(mesh, st, sand, time) {
      const ctx = this.ctx;
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.clearRect(0, 0, this.w, this.h);
      this.build(mesh, st);

      ctx.save();
      ctx.translate(0, -st.oy);
      this.strokeLayer(ctx, '0,0,0', 1, 1);
      ctx.restore();

      if (sand && sand.active) {
        sand.draw(ctx);
        const self = this;
        sand.drawLit(ctx, (ectx) => {
          ectx.translate(0, -st.oy);
          self.strokeLayer(ectx, '216,208,194', 0.95, 1);
        });
        sand.drawParticles(ctx, time);
      }
    }
  }

  Geo.Renderer = Renderer;
})(typeof window !== 'undefined' ? window : globalThis);
