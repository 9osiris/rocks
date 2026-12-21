(function (root) {
  const Geo = root.Geo = root.Geo || {};
  const U = Geo.util;

  const MAX_RIPPLES = 6;

  // localized influence field: a soft bulge directly under the pointer, a weak
  // gravitational pull in the ring around it, drag along the motion, and
  // propagating ripples when the pointer moves quickly.
  class Cursor {
    constructor() {
      this.x = -9999; this.y = -9999;
      this.px = this.x; this.py = this.y;
      this.vx = 0; this.vy = 0;
      this.presence = 0;
      this.target = 0;
      this.ripples = [];
      this.lastRipple = -10;
      this.radius = 150;
      this.gain = 1;
      this.hold = 0;
      this.bt = { x: 0, y: 0, heat: 0 };
      this.time = 0;
      this.moved = false;
      this.rx = 0; this.ry = 0;
    }

    move(x, y) {
      if (this.target === 0 && this.presence < 0.02) { this.x = x; this.y = y; this.px = x; this.py = y; }
      this.rx = x; this.ry = y;
      this.target = 1;
      this.moved = true;
    }

    leave(holdSeconds) {
      this.hold = holdSeconds || 0;
      if (!this.hold) this.target = 0;
    }

    ripple(x, y, amp) {
      if (this.ripples.length >= MAX_RIPPLES) this.ripples.shift();
      this.ripples.push({ x, y, t: 0, amp });
    }

    update(dt, env) {
      this.time += dt;
      if (this.hold > 0) { this.hold -= dt; if (this.hold <= 0) this.target = 0; }
      // follow the real pointer with a short critically damped lag so the field is smooth
      const k = 1 - Math.exp(-dt * 26);
      this.x += (this.rx - this.x) * k;
      this.y += (this.ry - this.y) * k;
      const rvx = (this.x - this.px) / Math.max(dt, 1e-3);
      const rvy = (this.y - this.py) / Math.max(dt, 1e-3);
      this.px = this.x; this.py = this.y;
      const ks = 1 - Math.exp(-dt * 9);
      this.vx += (rvx - this.vx) * ks;
      this.vy += (rvy - this.vy) * ks;
      this.presence += (this.target - this.presence) * (1 - Math.exp(-dt * (this.target ? 7 : 2.2)));
      if (this.presence < 0.003 && !this.target) this.presence = 0;

      const sp = Math.hypot(this.vx, this.vy);
      if (env.ripplesOn && sp > 900 && this.time - this.lastRipple > 0.18 && this.presence > 0.5) {
        this.lastRipple = this.time;
        this.ripple(this.x, this.y, U.clamp(sp / 4200, 0.18, 0.6));
      }
      for (let i = this.ripples.length - 1; i >= 0; i--) {
        const r = this.ripples[i];
        r.t += dt;
        if (r.t > 1.7) this.ripples.splice(i, 1);
      }
      this.sp = sp;
      this.R = this.radius * this.gain * env.cursorScale;
    }

    // ripple acceleration direction and magnitude at a point
    rippleAt(x, y, out) {
      let fx = 0, fy = 0;
      for (let i = 0; i < this.ripples.length; i++) {
        const r = this.ripples[i];
        const dx = x - r.x, dy = y - r.y;
        const d = Math.hypot(dx, dy) + 1e-3;
        const front = 430 * r.t;
        const off = d - front;
        const wl = 120;
        if (off > wl * 0.9 || off < -wl * 1.6) continue;
        const env = Math.exp(-r.t * 1.9) / (1 + d / 260);
        const win = Math.exp(-(off * off) / (2 * (wl * 0.5) * (wl * 0.5)));
        const w = r.amp * env * win * Math.sin(off / wl * Math.PI * 2);
        fx += dx / d * w; fy += dy / d * w;
      }
      out.x = fx; out.y = fy;
    }

    apply(mesh, h, env) {
      const hasField = this.presence > 0.01;
      const R = this.R, cx = this.x, cy = this.y;
      const verts = mesh.verts;
      const s = this.presence;
      const ri = R * 0.36;
      const rip = { x: 0, y: 0 };
      const useRip = this.ripples.length > 0;
      for (let i = 0; i < verts.length; i++) {
        const v = verts[i];
        if (useRip) {
          this.rippleAt(v.x, v.y, rip);
          v.ax += rip.x * 9500; v.ay += rip.y * 9500;
        }
        if (!hasField) continue;
        const dx = v.x - cx, dy = v.y - cy;
        if (dx > R || dx < -R || dy > R || dy < -R) continue;
        const d2 = dx * dx + dy * dy;
        if (d2 >= R * R) continue;
        const d = Math.sqrt(d2) + 1e-3;
        const ux = dx / d, uy = dy / d;
        let a = 0;
        if (d < ri) { const q = 1 - d / ri; a = 10500 * q * q; }
        else {
          const q = (d - ri) / (R - ri);
          const sn = Math.sin(q * Math.PI);
          a = -3800 * sn * sn;
        }
        a *= s;
        v.ax += ux * a; v.ay += uy * a;
        const fall = (1 - d / R);
        const dr = 2.2 * fall * fall * s;
        v.ax += (this.vx * 0.55 - v.vx) * dr;
        v.ay += (this.vy * 0.55 - v.vy) * dr;
        const heat = fall * s;
        if (heat > v.heat) v.heat = heat;
      }
    }

    // where an edge midpoint wants to bow to. fills this.bt
    bendTarget(mx, my, e, env) {
      const bt = this.bt;
      bt.x = 0; bt.y = 0; bt.heat = 0;
      const s = this.presence;
      if (s > 0.01) {
        const dx = mx - this.x, dy = my - this.y;
        const R = this.R;
        if (dx < R && dx > -R && dy < R && dy > -R) {
          const d = Math.sqrt(dx * dx + dy * dy) + 1e-3;
          if (d < R) {
            const q = d / R;
            const bump = Math.sin(Math.min(1, q * 1.15) * Math.PI);
            const mag = -16 * bump * bump * s;
            bt.x = dx / d * mag; bt.y = dy / d * mag;
            bt.heat = (1 - q) * s;
          }
        }
      }
      if (this.ripples.length) {
        const out = { x: 0, y: 0 };
        this.rippleAt(mx, my, out);
        const ex = e.b.x - e.a.x, ey = e.b.y - e.a.y;
        const l = Math.hypot(ex, ey) + 1e-3;
        const nx = -ey / l, ny = ex / l;
        const proj = out.x * nx + out.y * ny;
        bt.x += nx * proj * 38; bt.y += ny * proj * 38;
        const m = Math.hypot(out.x, out.y);
        if (m * 2 > bt.heat) bt.heat = Math.min(1, m * 2);
      }
    }
  }

  Geo.Cursor = Cursor;
})(typeof window !== 'undefined' ? window : globalThis);
