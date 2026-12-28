(function (root) {
  const Geo = root.Geo = root.Geo || {};

  function inQuiet(rects, x, y, oy, pad) {
    if (!rects) return false;
    for (let i = 0; i < rects.length; i++) {
      const r = rects[i];
      if (x > r.x - pad && x < r.x + r.w + pad && y > r.y + oy - pad && y < r.y + r.h + oy + pad) return true;
    }
    return false;
  }

  function centroid(loop, out) {
    let x = 0, y = 0;
    const n = loop.length || 1;
    for (let i = 0; i < n; i++) { x += loop[i].x; y += loop[i].y; }
    out.x = x / n; out.y = y / n;
  }

  function polyArea(loop) {
    let a = 0;
    for (let i = 0; i < loop.length; i++) {
      const p = loop[i], q = loop[(i + 1) % loop.length];
      a += p.x * q.y - q.x * p.y;
    }
    return Math.abs(a) * 0.5;
  }

  function inradius(loop, cx, cy) {
    let best = 1e9;
    const n = loop.length;
    for (let i = 0; i < n; i++) {
      const a = loop[i], b = loop[(i + 1) % n];
      const ex = b.x - a.x, ey = b.y - a.y;
      const el = Math.hypot(ex, ey) || 1;
      const d = Math.abs((cx - a.x) * ey - (cy - a.y) * ex) / el;
      if (d < best) best = d;
    }
    return best < 1e8 ? best : 12;
  }

  function loopHash(loop) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < loop.length; i++) {
      h ^= (loop[i].id + 1) >>> 0;
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h >>> 0;
  }

  // architectural cell engravings, reactive center dots, shock-rings and geodesic spokes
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
      this.markClock = 99;
      this.max = coarse ? 9 : 20;
      this.fixed = false;
      this.strikes = 0;
      this.tmp = { x: 0, y: 0 };
      this.wx = new Float32Array(12);
      this.wy = new Float32Array(12);
      this.nx = new Float32Array(12);
      this.ny = new Float32Array(12);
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

    hasLoop(loop) {
      for (let i = 0; i < this.list.length; i++) {
        const o = this.list[i].loop;
        let shared = 0;
        for (let k = 0; k < loop.length; k++) if (o.indexOf(loop[k]) >= 0) shared++;
        if (shared >= 3) return true;
      }
      return false;
    }

    pickStyle() {
      const r = this.rng();
      if (r < 0.24) return 3; // pursuit-curve whirl vortex
      if (r < 0.44) return 4; // inscribed star chords + pinhole core
      if (r < 0.60) return 2; // stepped concentric contours
      if (r < 0.75) return 1; // micro cross-hatch
      if (r < 0.88) return 5; // inward edge graduations + orbit
      return 0;               // fine parallel drafting hatch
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
          if (dx * dx + dy * dy < R * R && !inQuiet(env.quiet, v.x, v.y, env.oy, 24)) near.push(v);
        }
        if (near.length) return near[(this.rng() * near.length) | 0];
      }
      for (let t = 0; t < 10; t++) {
        const v = verts[(this.rng() * verts.length) | 0];
        if (v.x < 0 || v.x > env.w || v.y < env.oy || v.y > env.h + env.oy) continue;
        if (inQuiet(env.quiet, v.x, v.y, env.oy, 24)) continue;
        if (this.rng() < 0.34 + env.dens(v.x, v.y) * 0.9) return v;
      }
      return null;
    }

    igniteLoop(loop, env, forcedStyle) {
      if (!loop || loop.length < 4 || loop.length > 9) return false;
      if (!this.valid(loop) || this.hasLoop(loop)) return false;
      centroid(loop, this.tmp);
      const cx = this.tmp.x, cy = this.tmp.y;
      if (cx < -10 || cx > env.w + 10 || cy < env.oy - 10 || cy > env.h + env.oy + 10) return false;
      if (inQuiet(env.quiet, cx, cy, env.oy, 44)) return false;
      const area = polyArea(loop);
      if (area < this.L * this.L * 0.2 || area > this.L * this.L * 2.8) return false;
      this.list.push({
        loop,
        alpha: 0,
        reveal: 0,
        age: 0,
        life: 5.5 + this.rng() * 7.5,
        dying: false,
        style: forcedStyle !== undefined ? forcedStyle : this.pickStyle(),
        ang: this.rng() * Math.PI,
        dir: this.rng() < 0.5 ? -1 : 1,
        sp: (this.coarse ? 6 : 4.5) + this.rng() * 2.1
      });
      return true;
    }

    spawn(env) {
      const v = this.pickVertex(env);
      if (!v || v.adj.length < 2) return false;
      const nb = this.mesh.other(v.adj[(this.rng() * v.adj.length) | 0], v);
      const loop = this.mesh.faceLoop(v, nb, 10);
      if (!loop || loop.length < 4 || loop.length > 9 || new Set(loop).size !== loop.length) return false;
      return this.igniteLoop(loop, env);
    }

    refreshMarks(env, instant) {
      const faces = this.mesh.faces();
      const seenNow = this.clock;
      const maxMarks = this.coarse ? 55 : 115;
      for (let i = 0; i < faces.length; i++) {
        const f = faces[i];
        if (f.n < 4 || f.n > 9) continue;
        // include all non-hexagons plus a stable deterministic subset of hexagons
        if (f.n === 6 && (loopHash(f.loop) % 5) !== 0) continue;
        centroid(f.loop, this.tmp);
        const cx = this.tmp.x, cy = this.tmp.y;
        if (cx < -10 || cx > env.w + 10 || cy < env.oy - 10 || cy > env.h + env.oy + 10) continue;
        if (inQuiet(env.quiet, cx, cy, env.oy, 20)) continue;
        const ids = f.loop.map((v) => v.id).sort((a, b) => a - b).join('_');
        let m = this.marks.get(ids);
        if (!m) {
          if (this.marks.size >= maxMarks) continue;
          m = {
            key: ids,
            loop: f.loop,
            n: f.n,
            alpha: instant ? 0.85 : 0,
            seen: seenNow,
            cx,
            cy,
            charge: 0,
            anticipate: 0,
            spokes: 0,
            spokeHold: 0,
            lastHit: -10,
            rings: []
          };
          this.marks.set(ids, m);
        }
        m.loop = f.loop;
        m.n = f.n;
        m.cx = cx;
        m.cy = cy;
        m.seen = seenNow;
      }
    }

    findTarget(x, y, minR, maxR, visited, quiet, oy, cursor) {
      let best = null, bestScore = -1e9;
      const curOn = cursor && cursor.presence > 0.25;
      for (const m of this.marks.values()) {
        if (m.alpha < 0.32) continue;
        if (visited && visited.has(m.key)) continue;
        if (!this.valid(m.loop)) continue;
        if (inQuiet(quiet, m.cx, m.cy, oy, 20)) continue;
        const d = Math.hypot(m.cx - x, m.cy - y);
        if (d < minR || d > maxR) continue;
        let score = 1.0 - Math.abs(d - (minR + maxR) * 0.44) / maxR;
        if (this.clock - m.lastHit > 1.2) score += 0.55;
        if (m.n !== 6) score += 0.28;
        if (m.anticipate > 0.2) score -= 0.35;
        if (curOn) {
          const cd = Math.hypot(m.cx - cursor.x, m.cy - cursor.y);
          if (cd < cursor.R * 1.45) score += 0.75 * (1 - cd / (cursor.R * 1.45));
        }
        score += this.rng() * 0.42;
        if (score > bestScore) { bestScore = score; best = m; }
      }
      return best;
    }

    strike(m, power, env) {
      if (!m || !this.valid(m.loop)) return;
      this.strikes++;
      const k = Math.min(1.4, Math.max(0.55, power || 1));
      centroid(m.loop, this.tmp);
      m.cx = this.tmp.x; m.cy = this.tmp.y;
      m.charge = Math.min(1.45, m.charge + 0.95 * k);
      m.anticipate = 0;
      m.lastHit = this.clock;
      m.spokeHold = Math.max(m.spokeHold, (1.05 + this.rng() * 1.35) * k);
      if (m.rings.length < 3) {
        m.rings.push({ p: 0.05, poly: this.rng() < 0.68 });
      }
      const loop = m.loop;
      const n = loop.length;
      const map = this.mesh.map;
      for (let i = 0; i < n; i++) {
        const v = loop[i];
        const dx = v.x - m.cx, dy = v.y - m.cy;
        const len = Math.hypot(dx, dy) || 1;
        const kick = (15 + 13 * k);
        v.vx += (dx / len) * kick;
        v.vy += (dy / len) * kick;
        if (v.heat < 0.78) v.heat = 0.78;
        const e = map.get(Geo.pairKey(v, loop[(i + 1) % n]));
        if (e && e.heat < 0.86) e.heat = 0.86;
      }
      if (env && this.list.length < this.max + 4 && !this.hasLoop(loop) && this.rng() < 0.56) {
        this.igniteLoop(loop, env);
      }
    }

    update(dt, env) {
      this.clock += dt;
      if (this.fixed) return;
      this.spawnClock += dt;
      if (this.spawnClock > 0.28) {
        this.spawnClock = 0;
        if (this.list.length < this.max && this.rng() < 0.76) this.spawn(env);
      }
      for (let i = this.list.length - 1; i >= 0; i--) {
        const f = this.list[i];
        f.age += dt;
        f.reveal = Math.min(1, f.reveal + dt * 2.5);
        let fast = false;
        if (!this.valid(f.loop)) { f.dying = true; fast = true; }
        else if (f.age > f.life) f.dying = true;
        const rate = fast ? 8 : (f.dying ? 2.2 : 3.0);
        f.alpha += ((f.dying ? 0 : 1) - f.alpha) * (1 - Math.exp(-rate * dt));
        if (f.dying && f.alpha < 0.02) this.list.splice(i, 1);
      }
      this.markClock += dt;
      if (this.markClock > 0.65) {
        this.markClock = 0;
        this.refreshMarks(env);
      }
      const cDec = Math.exp(-2.5 * dt);
      const aDec = Math.exp(-4.6 * dt);
      for (const [k, m] of this.marks) {
        centroid(m.loop, this.tmp);
        m.cx = this.tmp.x;
        m.cy = this.tmp.y;
        const quietBlocked = inQuiet(env.quiet, m.cx, m.cy, env.oy, 18);
        const ok = !quietBlocked && this.clock - m.seen < 1.75 && this.valid(m.loop);
        m.alpha += ((ok ? 1 : 0) - m.alpha) * (1 - Math.exp(-3.6 * dt));
        m.charge *= cDec;
        m.anticipate *= aDec;
        if (m.spokeHold > 0) m.spokeHold = Math.max(0, m.spokeHold - dt);
        const wantSpoke = m.spokeHold > 0 ? 1 : 0;
        m.spokes += (wantSpoke - m.spokes) * (1 - Math.exp(-(wantSpoke ? 14 : 2.5) * dt));
        for (let r = m.rings.length - 1; r >= 0; r--) {
          m.rings[r].p += dt * 1.45;
          if (m.rings[r].p >= 1) m.rings.splice(r, 1);
        }
        if (!ok && m.alpha < 0.02) this.marks.delete(k);
      }
    }

    // fill the static (reduced motion) scene right away
    snapshot(env) {
      this.fixed = true;
      for (let t = 0; t < 160 && this.list.length < Math.min(this.max, 12); t++) this.spawn(env);
      for (const f of this.list) { f.alpha = 1; f.reveal = 1; f.life = 1e9; }
      this.refreshMarks(env);
      for (const m of this.marks.values()) m.alpha = 1;
    }

    drawFacet(ctx, f, cx, cy, baseAlpha) {
      const loop = f.loop;
      const n = loop.length;
      const rev = f.reveal * (2 - f.reveal);
      ctx.globalAlpha = baseAlpha;
      ctx.lineWidth = 0.78;

      if (f.style === 2) {
        ctx.beginPath();
        const steps = [0.84, 0.68, 0.52, 0.36, 0.2];
        const count = Math.max(1, Math.ceil(steps.length * rev));
        for (let s = 0; s < count; s++) {
          const k = steps[s];
          for (let j = 0; j < n; j++) {
            const x = cx + (loop[j].x - cx) * k, y = cy + (loop[j].y - cy) * k;
            if (j === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
          }
          ctx.closePath();
        }
        ctx.stroke();
        return;
      }

      if (f.style === 3) {
        // pursuit-curve whirl vortex spiraling into the polygon center
        const wx = this.wx, wy = this.wy, nx = this.nx, ny = this.ny;
        for (let j = 0; j < n; j++) {
          wx[j] = cx + (loop[j].x - cx) * 0.94;
          wy[j] = cy + (loop[j].y - cy) * 0.94;
        }
        const rings = Math.max(1, Math.round((this.coarse ? 6 : 9) * rev));
        const twist = 0.165 + 0.03 * Math.sin(f.age * 1.15);
        ctx.beginPath();
        for (let r = 0; r < rings; r++) {
          for (let j = 0; j < n; j++) {
            if (j === 0) ctx.moveTo(wx[j], wy[j]); else ctx.lineTo(wx[j], wy[j]);
          }
          ctx.closePath();
          for (let j = 0; j < n; j++) {
            const k = f.dir > 0 ? (j + 1) % n : (j + n - 1) % n;
            nx[j] = wx[j] + (wx[k] - wx[j]) * twist;
            ny[j] = wy[j] + (wy[k] - wy[j]) * twist;
          }
          for (let j = 0; j < n; j++) { wx[j] = nx[j]; wy[j] = ny[j]; }
        }
        ctx.stroke();
        return;
      }

      if (f.style === 4) {
        // inscribed star chords + solid micro-core with evenodd pinhole
        ctx.beginPath();
        const step = n >= 5 ? 2 : 2;
        for (let j = 0; j < n; j++) {
          const k = (j + step) % n;
          if (n === 4 && j >= 2) break;
          const ax = loop[j].x, ay = loop[j].y;
          const bx = ax + (loop[k].x - ax) * rev, by = ay + (loop[k].y - ay) * rev;
          ctx.moveTo(ax, ay);
          ctx.lineTo(bx, by);
        }
        ctx.stroke();

        const ks = 0.25 * rev;
        if (ks > 0.04) {
          ctx.beginPath();
          for (let j = 0; j < n; j++) {
            const x = cx + (loop[j].x - cx) * ks, y = cy + (loop[j].y - cy) * ks;
            if (j === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
          }
          ctx.closePath();
          const pr = Math.min(2.6, inradius(loop, cx, cy) * ks * 0.48);
          if (pr > 0.7) {
            ctx.moveTo(cx + pr, cy);
            ctx.arc(cx, cy, pr, 0, Math.PI * 2);
          }
          ctx.fill('evenodd');
        }
        return;
      }

      if (f.style === 5) {
        // perpendicular inward edge graduations + inner scaled frame
        ctx.beginPath();
        const ticks = 3;
        for (let j = 0; j < n; j++) {
          const a = loop[j], b = loop[(j + 1) % n];
          for (let t = 1; t <= ticks; t++) {
            const u = t / (ticks + 1);
            const px = a.x + (b.x - a.x) * u, py = a.y + (b.y - a.y) * u;
            const k = (t === 2 ? 0.34 : 0.21) * rev;
            ctx.moveTo(px, py);
            ctx.lineTo(px + (cx - px) * k, py + (cy - py) * k);
          }
        }
        const kf = 0.44 * rev;
        if (kf > 0.08) {
          for (let j = 0; j < n; j++) {
            const x = cx + (loop[j].x - cx) * kf, y = cy + (loop[j].y - cy) * kf;
            if (j === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
          }
          ctx.closePath();
        }
        ctx.stroke();
        return;
      }

      // style 0 & 1: parallel hatch / cross-hatch clipped to progressive reveal polygon
      ctx.save();
      ctx.beginPath();
      for (let j = 0; j < n; j++) {
        const x = cx + (loop[j].x - cx) * rev, y = cy + (loop[j].y - cy) * rev;
        if (j === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.clip();
      ctx.beginPath();
      const passes = f.style === 1 ? 2 : 1;
      const sp = f.style === 1 ? f.sp * 1.45 : f.sp;
      for (let p = 0; p < passes; p++) {
        const a = f.ang + p * Math.PI * 0.5;
        const dx = Math.cos(a), dy = Math.sin(a), nx = -dy, ny = dx;
        let lo = 1e9, hi = -1e9;
        for (let j = 0; j < n; j++) {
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
        if (f.alpha < 0.02 || f.reveal < 0.03) continue;
        centroid(f.loop, tmp);
        if (inQuiet(quiet, tmp.x, tmp.y, oy, 36)) continue;
        this.drawFacet(ctx, f, tmp.x, tmp.y, Math.min(1, f.alpha * mult * st.appear));
      }

      // interactive center nodes, impact shock-rings, and geodesic spokes
      for (const m of this.marks.values()) {
        if (m.alpha < 0.02) continue;
        const cx = m.cx, cy = m.cy;
        if (inQuiet(quiet, cx, cy, oy, 14)) continue;
        const baseA = Math.min(1, m.alpha * mult * st.appear);
        const loop = m.loop;
        const n = loop.length;
        const boost = 1 + Math.min(0.85, m.charge * 0.58);

        // geodesic radial spokes + inner web triggered when a wriggler jumps into the dot
        if (m.spokes > 0.025) {
          const sp = m.spokes;
          ctx.globalAlpha = baseA * Math.min(1, sp * 0.92);
          ctx.lineWidth = 0.8 + m.charge * 0.35;
          ctx.beginPath();
          for (let j = 0; j < n; j++) {
            const vx = loop[j].x, vy = loop[j].y;
            const dx = vx - cx, dy = vy - cy;
            const len = Math.hypot(dx, dy) || 1;
            const r0 = Math.min(len * 0.35, 5.2 * boost);
            const r1 = r0 + (len - r0) * sp;
            ctx.moveTo(cx + (dx / len) * r0, cy + (dy / len) * r0);
            ctx.lineTo(cx + (dx / len) * r1, cy + (dy / len) * r1);
          }
          const kw = 0.38 * sp;
          if (kw > 0.08) {
            for (let j = 0; j < n; j++) {
              const x = cx + (loop[j].x - cx) * kw, y = cy + (loop[j].y - cy) * kw;
              if (j === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
            }
            ctx.closePath();
          }
          ctx.stroke();
        }

        // expanding impact shockwaves inside the polygon
        if (m.rings.length) {
          const rMax = inradius(loop, cx, cy) * 0.92;
          for (let r = 0; r < m.rings.length; r++) {
            const rg = m.rings[r];
            const ease = 1 - Math.pow(1 - rg.p, 2.2);
            ctx.globalAlpha = baseA * (1 - rg.p) * 0.95;
            ctx.lineWidth = 0.75 + (1 - rg.p) * 0.95;
            ctx.beginPath();
            if (rg.poly) {
              const k = 0.1 + ease * 0.84;
              for (let j = 0; j < n; j++) {
                const x = cx + (loop[j].x - cx) * k, y = cy + (loop[j].y - cy) * k;
                if (j === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
              }
              ctx.closePath();
            } else {
              const rad = Math.max(2.5, 3 + ease * Math.max(6, rMax - 3));
              ctx.arc(cx, cy, rad, 0, Math.PI * 2);
            }
            ctx.stroke();
          }
        }

        // contracting capture ring when an incoming wriggling filament locks onto this dot
        if (m.anticipate > 0.05) {
          ctx.globalAlpha = baseA * Math.min(1, m.anticipate * 0.85);
          ctx.lineWidth = 0.85;
          const ar = 4.8 + (1 - Math.min(1, m.anticipate)) * 5.5;
          ctx.beginPath();
          ctx.arc(cx, cy, ar, 0, Math.PI * 2);
          ctx.stroke();
        }

        // center dot marker by polygon degree
        ctx.globalAlpha = baseA;
        ctx.lineWidth = 1.05;
        if (m.n === 5) {
          ctx.beginPath();
          ctx.arc(cx, cy, 2.8 * boost, 0, Math.PI * 2);
          ctx.fill();
          if (m.charge > 0.14) {
            ctx.lineWidth = 0.85;
            ctx.beginPath();
            ctx.arc(cx, cy, 5.6 * boost, 0, Math.PI * 2);
            ctx.stroke();
          }
        } else if (m.n === 7) {
          ctx.beginPath();
          ctx.arc(cx, cy, 3.9 * boost, 0, Math.PI * 2);
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(cx, cy, 1.35 * boost, 0, Math.PI * 2);
          ctx.fill();
        } else if (m.n === 4) {
          const s = 3.2 * boost;
          ctx.beginPath();
          ctx.moveTo(cx, cy - s);
          ctx.lineTo(cx + s, cy);
          ctx.lineTo(cx, cy + s);
          ctx.lineTo(cx - s, cy);
          ctx.closePath();
          ctx.fill();
        } else if (m.n === 6) {
          ctx.beginPath();
          ctx.arc(cx, cy, 2.15 * boost, 0, Math.PI * 2);
          ctx.fill();
          if (m.charge > 0.18) {
            const c = 4.8 * boost;
            ctx.lineWidth = 0.8;
            ctx.beginPath();
            ctx.moveTo(cx - c, cy); ctx.lineTo(cx + c, cy);
            ctx.moveTo(cx, cy - c); ctx.lineTo(cx, cy + c);
            ctx.stroke();
          }
        } else {
          ctx.beginPath();
          ctx.arc(cx, cy, 4.7 * boost, 0, Math.PI * 2);
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(cx, cy, 1.85 * boost, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
    }
  }

  Geo.Facets = Facets;
  Geo.inQuiet = inQuiet;
})(typeof window !== 'undefined' ? window : globalThis);
