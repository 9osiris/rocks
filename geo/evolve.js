(function (root) {
  const Geo = root.Geo = root.Geo || {};
  const U = Geo.util;

  // drives the connectivity changes: edge contraction and perpendicular re-split
  // (hexagon -> pentagon), polygon collapse, ripping edges apart, bridging open
  // ends back together and refining / coarsening with the local density field.
  class Evolver {
    constructor(mesh, rng, L) {
      this.mesh = mesh;
      this.rng = rng;
      this.L = L;
      this.n0 = mesh.verts.length;
      this.now = 0;
      this.budget = 0;
      this.shrinking = [];
      this.pending = [];
      this.bridgeClock = 0;
      this.scanClock = 0;
      this.recent = new Map();
      this.rate = 1.15;
    }

    inBounds(x, y, b) { return x > b.x0 && x < b.x1 && y > b.y0 && y < b.y1; }

    pickEdge(env, need) {
      const edges = this.mesh.edges;
      if (!edges.length) return null;
      for (let t = 0; t < 14; t++) {
        const e = edges[(this.rng() * edges.length) | 0];
        if (e.dying || e.shrink || e.grow < 0.98) continue;
        const mx = (e.a.x + e.b.x) * 0.5, my = (e.a.y + e.b.y) * 0.5;
        if (!this.inBounds(mx, my, env.bounds)) continue;
        const d = env.dens(mx, my);
        if (this.rng() > 0.4 + d * 0.9) continue;
        if (need && !need(e, mx, my, d)) continue;
        return e;
      }
      return null;
    }

    startContract(e, env, noSplit) {
      e.shrink = true;
      e.shrinkT = this.now;
      e.noSplit = !!noSplit;
      e.restTarget = this.L * 0.05;
      this.shrinking.push(e);
      e.heat = 1;
    }

    cancelContract(e, env) {
      e.shrink = false;
      e.restTarget = this.L;
    }

    // side faces lose a side, the two end faces gain one. returns the change in
    // sum (n - 6)^2, or null when the surrounding faces are not closed polygons
    flipCost(e) {
      const u = e.a, v = e.b;
      const sA = this.mesh.faceLoop(u, v, 14), sB = this.mesh.faceLoop(v, u, 14);
      if (!sA || !sB) return null;
      const ends = [];
      for (const p of [u, v]) {
        for (let i = 0; i < p.adj.length; i++) {
          const n = this.mesh.other(p.adj[i], p);
          if (n === (p === u ? v : u)) continue;
          const loop = this.mesh.faceLoop(p, n, 14);
          if (loop && loop.indexOf(p === u ? v : u) < 0) { ends.push(loop.length); break; }
        }
      }
      if (ends.length < 2) return null;
      const s = sA.length + sB.length;
      return 4 - 2 * (s - ends[0] - ends[1]);
    }

    tryFlip(env) {
      const e = this.pickEdge(env, (ed) => {
        if (ed.a.adj.length !== 3 || ed.b.adj.length !== 3) return false;
        const len = Math.hypot(ed.a.x - ed.b.x, ed.a.y - ed.b.y);
        return len > this.L * 0.5 && len < this.L * 1.6;
      });
      if (!e) return;
      const cost = this.flipCost(e);
      if (cost === null) return;
      if (this.rng() > Math.min(1, Math.exp(-cost / 3.4))) return;
      this.startContract(e, env, false);
    }

    tryCoarsen(env) {
      const e = this.pickEdge(env, (ed, mx, my) => {
        if (ed.a.adj.length < 3 || ed.b.adj.length < 3) return false;
        const lm = this.L * env.Lmul(mx, my);
        return Math.hypot(ed.a.x - ed.b.x, ed.a.y - ed.b.y) < lm * 0.95;
      });
      if (e) this.startContract(e, env, true);
    }

    tryRefine(env) {
      const e = this.pickEdge(env, (ed, mx, my) => {
        const lm = this.L * env.Lmul(mx, my);
        return Math.hypot(ed.a.x - ed.b.x, ed.a.y - ed.b.y) > lm * 1.28;
      });
      if (e) this.mesh.splitEdge(e, this.rng);
    }

    tryDissolve(env) {
      let open = 0;
      const vs = this.mesh.verts, bb = env.bounds;
      for (let i = 0; i < vs.length; i++) if (vs[i].adj.length < 3 && this.inBounds(vs[i].x, vs[i].y, bb)) open++;
      if (open > vs.length * 0.05) return;
      const e = this.pickEdge(env, (ed) => ed.a.adj.length >= 3 && ed.b.adj.length >= 3);
      if (!e) return;
      e.dying = true;
      e.growTarget = 0;
      e.from = this.rng() < 0.5 ? e.a : e.b;
      this.recent.set(Geo.pairKey(e.a, e.b), this.now + 9);
      this.mesh.emit('dissolve', (e.a.x + e.b.x) * 0.5, (e.a.y + e.b.y) * 0.5);
    }

    edgeCrossed(e) {
      const a = e.a, b = e.b;
      const verts = this.mesh.verts;
      const mx = (a.x + b.x) * 0.5, my = (a.y + b.y) * 0.5;
      const rad = Math.hypot(b.x - a.x, b.y - a.y) * 0.5 + this.L * 1.2;
      for (let i = 0; i < verts.length; i++) {
        const v = verts[i];
        if (Math.abs(v.x - mx) > rad || Math.abs(v.y - my) > rad) continue;
        for (let j = 0; j < v.adj.length; j++) {
          const f = v.adj[j];
          if (f.a !== v || f === e) continue;
          if (f.a === a || f.b === a || f.a === b || f.b === b) continue;
          if (U.segCross(a.x, a.y, b.x, b.y, f.a.x, f.a.y, f.b.x, f.b.y)) return true;
        }
      }
      return false;
    }

    crossesAny(a, ex, ey, b) {
      const verts = this.mesh.verts;
      const mx = (a.x + ex) * 0.5, my = (a.y + ey) * 0.5;
      const rad = Math.hypot(ex - a.x, ey - a.y) * 0.5 + this.L * 1.2;
      for (let i = 0; i < verts.length; i++) {
        const v = verts[i];
        if (Math.abs(v.x - mx) > rad || Math.abs(v.y - my) > rad) continue;
        for (let j = 0; j < v.adj.length; j++) {
          const e = v.adj[j];
          if (e.a !== v) continue;
          if (e.a === a || e.b === a || e.a === b || e.b === b) continue;
          if (U.segCross(a.x, a.y, ex, ey, e.a.x, e.a.y, e.b.x, e.b.y)) return true;
        }
      }
      return false;
    }

    tryBridge(v, env) {
      const verts = this.mesh.verts;
      const reach = this.L * 1.75;
      const myN = new Set(this.mesh.neighbors(v));
      const cands = [];
      for (let i = 0; i < verts.length; i++) {
        const w = verts[i];
        if (w === v || myN.has(w)) continue;
        const dx = w.x - v.x, dy = w.y - v.y;
        if (Math.abs(dx) > reach || Math.abs(dy) > reach) continue;
        const d = Math.hypot(dx, dy);
        if (d > reach || d < this.L * 0.42) continue;
        const wd = w.adj.length;
        if (wd > 3 || (wd === 3 && !v.need && v.adj.length > 1)) continue;
        const exp = this.recent.get(Geo.pairKey(v, w));
        if (exp && exp > this.now) continue;
        // never close a triangle by accident
        let tri = false;
        for (const n of myN) if (this.mesh.map.has(Geo.pairKey(n, w))) { tri = true; break; }
        if (tri) continue;
        cands.push({ w, d, score: d + (wd < 3 ? -this.L * 0.5 : 0) + this.rng() * this.L * 0.35 });
      }
      cands.sort((p, q) => p.score - q.score);
      for (let i = 0; i < Math.min(4, cands.length); i++) {
        const w = cands[i].w;
        if (this.crossesAny(v, w.x, w.y, w)) continue;
        const rest = Math.min(cands[i].d, this.L * 1.15);
        const e = this.mesh.addEdge(v, w, rest, 0, v);
        if (e) {
          e.growTarget = 1;
          e.restTarget = this.L * env.Lmul((v.x + w.x) * 0.5, (v.y + w.y) * 0.5);
          e.heat = 1;
          v.need = false;
          this.mesh.emit('bridge', (v.x + w.x) * 0.5, (v.y + w.y) * 0.5);
          return true;
        }
      }
      return false;
    }

    update(dt, env) {
      const mesh = this.mesh;
      this.now += dt;
      const L = this.L;

      for (const [k, t] of this.recent) if (t < this.now) this.recent.delete(k);

      // contraction pipeline
      for (let i = this.shrinking.length - 1; i >= 0; i--) {
        const e = this.shrinking[i];
        if (e.idx < 0) { this.shrinking.splice(i, 1); continue; }
        const len = Math.hypot(e.a.x - e.b.x, e.a.y - e.b.y);
        if (len < L * 0.2) {
          this.shrinking.splice(i, 1);
          const dx = (e.b.x - e.a.x) / (len || 1), dy = (e.b.y - e.a.y) / (len || 1);
          const noSplit = e.noSplit;
          const hadTri = false;
          const u = mesh.collapseEdge(e);
          if (!noSplit || u.adj.length >= 5) {
            u.pend = true;
            this.pending.push({ v: u, at: this.now + 0.12 + this.rng() * 0.35, px: -dy, py: dx });
          }
          if (!noSplit) mesh.counters.t1++;
        } else if (this.now - e.shrinkT > 5) {
          this.shrinking.splice(i, 1);
          this.cancelContract(e, env);
        }
      }

      for (let i = this.pending.length - 1; i >= 0; i--) {
        const p = this.pending[i];
        if (p.v.idx < 0) { this.pending.splice(i, 1); continue; }
        if (p.at > this.now) continue;
        this.pending.splice(i, 1);
        p.v.pend = false;
        if (p.v.adj.length >= 4) {
          const base = L * env.Lmul(p.v.x, p.v.y);
          mesh.splitVertex(p.v, p.px, p.py, base * 0.12, base, this.rng);
        }
      }

      // slow scan for leftover junctions with more than three branches
      this.scanClock += dt;
      if (this.scanClock > 0.6) {
        this.scanClock = 0;
        const lowCount = mesh.verts.length < this.n0 * 1.02;
        for (let i = 0; i < mesh.verts.length; i++) {
          const v = mesh.verts[i];
          if (v.pend) continue;
          const d = v.adj.length;
          if (d >= 5 || (d === 4 && lowCount && this.rng() < 0.5)) {
            v.pend = true;
            this.pending.push({ v, at: this.now + 0.1 + this.rng() * 0.6, px: undefined, py: undefined });
          }
          // an end that never found a partner eventually retracts
          if (d === 1) {
            v.open += 0.6;
            if (v.open > 14) { const e = v.adj[0]; e.dying = true; e.growTarget = 0; e.from = this.other(e, v); v.open = 0; }
          } else if (d === 0) {
            v.open += 0.6;
            if (v.open > 3) { mesh.removeVertex(v); i--; }
          } else if (d >= 3) v.open = 0;
        }
        // small polygons collapse: shrink the shortest edge of any triangle
        for (let t = 0; t < 8; t++) {
          const v = mesh.verts[(this.rng() * mesh.verts.length) | 0];
          if (!v) break;
          const tri = mesh.findTriangle(v);
          if (!tri) continue;
          let best = null, bl = 1e9;
          for (let k = 0; k < 3; k++) {
            const e = mesh.findEdge(tri[k], tri[(k + 1) % 3]);
            if (!e || e.shrink || e.dying) continue;
            const len = Math.hypot(e.a.x - e.b.x, e.a.y - e.b.y);
            if (len < bl) { bl = len; best = e; }
          }
          if (best) { this.startContract(best, env, true); mesh.counters.tri++; }
        }
      }

      // lines that stay crossed for a while are pulled apart
      this.xClock = (this.xClock || 0) + dt;
      if (this.xClock > 0.5) {
        this.xClock = 0;
        const edges = mesh.edges;
        for (let t = 0; t < 36 && edges.length; t++) {
          const e = edges[(this.rng() * edges.length) | 0];
          if (e.dying || e.grow < 1) continue;
          if (this.edgeCrossed(e)) {
            e.xc = (e.xc || 0) + 1;
            if (e.xc >= 3) { e.dying = true; e.growTarget = 0; e.from = this.rng() < 0.5 ? e.a : e.b; e.shrink = false; }
          } else e.xc = 0;
        }
      }

      // events
      this.budget += dt * this.rate * env.activity;
      let guard = 0;
      while (this.budget >= 1 && guard++ < 4) {
        this.budget -= 1;
        const n = mesh.verts.length;
        const wFlip = 1.0;
        const wDis = 0.2;
        const wRef = n < this.n0 * 1.5 ? 0.34 : 0.04;
        const wCoa = n > this.n0 * 0.82 ? 0.3 : 0.02;
        const total = wFlip + wDis + wRef + wCoa;
        let pick = this.rng() * total;
        if ((pick -= wFlip) < 0) this.tryFlip(env);
        else if ((pick -= wDis) < 0) this.tryDissolve(env);
        else if ((pick -= wRef) < 0) this.tryRefine(env);
        else this.tryCoarsen(env);
      }
      if (this.budget > 3) this.budget = 3;

      // open ends look for something to join
      this.bridgeClock += dt;
      if (this.bridgeClock > 0.22) {
        this.bridgeClock = 0;
        let tries = 0;
        const verts = mesh.verts;
        const start = (this.rng() * verts.length) | 0;
        for (let i = 0; i < verts.length && tries < 5; i++) {
          const v = verts[(start + i) % verts.length];
          if (v.adj.length >= 3 || v.pend) continue;
          if (!this.inBounds(v.x, v.y, env.bounds)) continue;
          if (v.adj.length === 2 && !v.need && v.open < 1) { v.open += 0.22; continue; }
          tries++;
          if (this.tryBridge(v, env)) v.open = 0;
        }
      }
    }

    other(e, v) { return e.a === v ? e.b : e.a; }
  }

  Geo.Evolver = Evolver;
})(typeof window !== 'undefined' ? window : globalThis);
