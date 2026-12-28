(function (root) {
  const Geo = root.Geo = root.Geo || {};

  class Renderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d', { alpha: true });
      this.dpr = 1;
      this.w = 0;
      this.h = 0;
      this.path = null;
      this.dots = null;
      this.st = { appear: 1, oy: 0 };
    }

    resize(w, h, dpr) {
      this.w = w;
      this.h = h;
      this.dpr = dpr;
      this.canvas.width = Math.floor(w * dpr);
      this.canvas.height = Math.floor(h * dpr);
    }

    build(mesh, st) {
      const p = new Path2D();
      const hv = new Path2D();
      const dots = new Path2D();
      const oy = st.oy;
      const edges = mesh.edges;
      const x0 = -40, y0 = -40 + oy, x1 = this.w + 40, y1 = this.h + 40 + oy;

      for (let i = 0; i < edges.length; i++) {
        const e = edges[i];
        const a = e.from, b = e.from === e.a ? e.b : e.a;
        const mx = (a.x + b.x) * 0.5, my = (a.y + b.y) * 0.5;
        if (mx < x0 - 90 || mx > x1 + 90 || my < y0 - 90 || my > y1 + 90) continue;

        const g = e.grow;
        const q = e.heat > 0.42 ? hv : p;
        if (g < 0.999) {
          const t = g * g * (3 - 2 * g);
          q.moveTo(a.x, a.y);
          q.lineTo(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t);
        } else {
          q.moveTo(a.x, a.y);
          const bx = e.bx, by = e.by;
          if (bx * bx + by * by > 0.5) q.quadraticCurveTo(mx + bx, my + by, b.x, b.y);
          else q.lineTo(b.x, b.y);
        }
      }

      const verts = mesh.verts;
      for (let i = 0; i < verts.length; i++) {
        const v = verts[i];
        if (v.x < x0 || v.x > x1 || v.y < y0 || v.y > y1) continue;
        const d = v.adj.length;
        if (d === 0 || (d === 3 && v.heat < 0.55)) continue;
        const r = d === 3 ? 1.2 : d >= 4 ? 2.0 : 1.7;
        dots.moveTo(v.x + r, v.y);
        dots.arc(v.x, v.y, r, 0, Math.PI * 2);
      }

      this.path = p;
      this.heavy = hv;
      this.dots = dots;
      this.st = st;
    }

    strokeLayer(ctx, rgb, mult, widthMul) {
      const alpha = Math.min(1, mult * this.st.appear);
      if (alpha <= 0.002) return;
      const color = alpha >= 0.999 ? ('rgb(' + rgb + ')') : ('rgba(' + rgb + ',' + alpha.toFixed(3) + ')');
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.0 * widthMul;
      ctx.stroke(this.path);
      ctx.lineWidth = 1.9 * widthMul;
      ctx.stroke(this.heavy);
      ctx.fillStyle = color;
      ctx.fill(this.dots);
    }

    frame(mesh, st, sand, time, layers) {
      const ctx = this.ctx;
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.clearRect(0, 0, this.w, this.h);
      this.build(mesh, st);
      const extra = layers || [];

      ctx.save();
      ctx.translate(0, -st.oy);
      this.strokeLayer(ctx, '0,0,0', 1, 1);
      for (let i = 0; i < extra.length; i++) extra[i].draw(ctx, '0,0,0', 1, st);
      ctx.restore();

      if (sand && sand.active) {
        sand.draw(ctx);
        const self = this;
        sand.drawLit(ctx, (ectx) => {
          ectx.translate(0, -st.oy);
          self.strokeLayer(ectx, '245,245,245', 0.95, 1);
          for (let i = 0; i < extra.length; i++) extra[i].draw(ectx, '245,245,245', 0.95, st);
        });
        sand.drawParticles(ctx, time);
      }
    }
  }

  Geo.Renderer = Renderer;
})(typeof window !== 'undefined' ? window : globalThis);
