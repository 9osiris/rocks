(function (root) {
  const Geo = root.Geo = root.Geo || {};
  const U = Geo.util;

  const KEY_SPAN = 67108864; // 2^26

  function pairKey(a, b) {
    return a.id < b.id ? a.id * KEY_SPAN + b.id : b.id * KEY_SPAN + a.id;
  }

  class Mesh {
    constructor() {
      this.verts = [];
      this.edges = [];
      this.map = new Map();
      this.nextVid = 1;
      this.nextEid = 1;
      this.onEvent = null;
      this.counters = { t1: 0, merge: 0, split: 0, bridge: 0, dissolve: 0, refine: 0, tri: 0 };
    }

    emit(type, x, y) {
      this.counters[type] = (this.counters[type] || 0) + 1;
      if (this.onEvent) this.onEvent(type, x, y);
    }

    addVertex(x, y, rng) {
      const r = rng || Math.random;
      const v = {
        id: this.nextVid++, idx: this.verts.length,
        x, y, vx: 0, vy: 0, ax: 0, ay: 0,
        bx: x, by: y, hx: x, hy: y, fx: 0, fy: 0,
        s1: r() * 200, s2: r() * 200, sp: 0.035 + r() * 0.09,
        adj: [], open: 0, pend: false, heat: 0, need: false, wvx: 0, wvy: 0, wn: 0, pin: 0, gc: 0
      };
      this.verts.push(v);
      return v;
    }

    removeVertex(v) {
      while (v.adj.length) this.removeEdge(v.adj[v.adj.length - 1]);
      const last = this.verts.pop();
      if (last !== v) { this.verts[v.idx] = last; last.idx = v.idx; }
      v.idx = -1;
    }

    findEdge(a, b) { return this.map.get(pairKey(a, b)) || null; }

    addEdge(a, b, rest, grow, from) {
      if (a === b) return null;
      const k = pairKey(a, b);
      const have = this.map.get(k);
      if (have) return have;
      const e = {
        id: this.nextEid++, idx: this.edges.length, a, b,
        rest, restTarget: rest, grow: grow === undefined ? 1 : grow, growTarget: 1,
        from: from || a, dying: false, shrink: false, shrinkT: 0, noSplit: false,
        bx: 0, by: 0, bvx: 0, bvy: 0, heat: 0, q: 1, bornAt: 0
      };
      this.edges.push(e);
      this.map.set(k, e);
      a.adj.push(e);
      b.adj.push(e);
      return e;
    }

    removeEdge(e) {
      if (e.idx < 0) return;
      this.map.delete(pairKey(e.a, e.b));
      let i = e.a.adj.indexOf(e);
      if (i >= 0) { e.a.adj[i] = e.a.adj[e.a.adj.length - 1]; e.a.adj.pop(); }
      i = e.b.adj.indexOf(e);
      if (i >= 0) { e.b.adj[i] = e.b.adj[e.b.adj.length - 1]; e.b.adj.pop(); }
      const last = this.edges.pop();
      if (last !== e) { this.edges[e.idx] = last; last.idx = e.idx; }
      e.idx = -1;
    }

    other(e, v) { return e.a === v ? e.b : e.a; }

    neighbors(v) {
      const out = new Array(v.adj.length);
      for (let i = 0; i < v.adj.length; i++) out[i] = this.other(v.adj[i], v);
      return out;
    }

    // merge edge e into a single vertex at its midpoint. returns survivor.
    collapseEdge(e) {
      const u = e.a, v = e.b;
      const keep = [];
      for (let i = 0; i < v.adj.length; i++) {
        const f = v.adj[i];
        if (f === e) continue;
        keep.push({ w: this.other(f, v), rest: f.rest, restTarget: f.restTarget, grow: f.grow, dying: f.dying, growTarget: f.growTarget, fromV: f.from === v, bx: f.bx, by: f.by });
      }
      const mx = (u.x + v.x) * 0.5, my = (u.y + v.y) * 0.5;
      u.vx = (u.vx + v.vx) * 0.5; u.vy = (u.vy + v.vy) * 0.5;
      u.bx = (u.bx + v.bx) * 0.5; u.by = (u.by + v.by) * 0.5;
      u.heat = Math.max(u.heat, v.heat) + 0.4;
      u.x = mx; u.y = my;
      this.removeVertex(v);
      for (let i = 0; i < keep.length; i++) {
        const k = keep[i];
        if (k.w === u || k.w.idx < 0) continue;
        const have = this.map.get(pairKey(u, k.w));
        if (have) {
          have.heat += 0.5;
          if (!k.dying && have.dying) { have.dying = false; have.growTarget = 1; }
          continue;
        }
        const ne = this.addEdge(u, k.w, k.rest, k.grow, k.fromV ? u : k.w);
        ne.restTarget = k.restTarget; ne.dying = k.dying; ne.growTarget = k.growTarget;
        ne.bx = k.bx; ne.by = k.by;
      }
      this.emit('merge', mx, my);
      return u;
    }

    // split a vertex of degree >= 4 into two joined by a fresh edge.
    // pref is the preferred orientation (unit vector) of the new edge.
    splitVertex(v, prefX, prefY, sep, restTo, rng) {
      const d = v.adj.length;
      if (d < 4) return null;
      const r = rng || Math.random;
      const items = v.adj.map((e) => {
        const w = this.other(e, v);
        return { e, w, ang: Math.atan2(w.y - v.y, w.x - v.x) };
      }).sort((p, q) => p.ang - q.ang);

      let best = null, bestScore = -1e9;
      for (let i = 0; i < d; i++) {
        for (let k = 2; k <= d - 2; k++) {
          let ax = 0, ay = 0, bx = 0, by = 0;
          for (let j = 0; j < d; j++) {
            const it = items[(i + j) % d];
            const ux = Math.cos(it.ang), uy = Math.sin(it.ang);
            if (j < k) { ax += ux; ay += uy; } else { bx += ux; by += uy; }
          }
          ax /= k; ay /= k; bx /= (d - k); by /= (d - k);
          let nx = ax - bx, ny = ay - by;
          const nl = Math.hypot(nx, ny);
          if (nl < 1e-4) continue;
          nx /= nl; ny /= nl;
          let score = -Math.abs(k - (d - k)) * 0.25 + r() * 0.05;
          if (prefX !== undefined) score += Math.abs(nx * prefX + ny * prefY);
          if (score > bestScore) { bestScore = score; best = { i, k, nx, ny }; }
        }
      }
      if (!best) return null;

      const nv = this.addVertex(v.x - best.nx * sep * 0.5, v.y - best.ny * sep * 0.5, r);
      nv.bx = v.bx - best.nx * sep * 0.5; nv.by = v.by - best.ny * sep * 0.5;
      nv.vx = v.vx; nv.vy = v.vy;
      v.x += best.nx * sep * 0.5; v.y += best.ny * sep * 0.5;
      v.bx += best.nx * sep * 0.5; v.by += best.ny * sep * 0.5;

      for (let j = best.k; j < d; j++) {
        const it = items[(best.i + j) % d];
        const e = it.e;
        this.map.delete(pairKey(e.a, e.b));
        const slot = v.adj.indexOf(e);
        v.adj[slot] = v.adj[v.adj.length - 1]; v.adj.pop();
        if (e.a === v) e.a = nv; else e.b = nv;
        if (e.from === v) e.from = nv;
        nv.adj.push(e);
        this.map.set(pairKey(e.a, e.b), e);
      }
      const ne = this.addEdge(v, nv, sep, 1, v);
      ne.restTarget = restTo;
      ne.heat = 1;
      v.heat += 0.6; nv.heat += 0.6;
      this.emit('split', v.x, v.y);
      return { a: v, b: nv, edge: ne };
    }

    // insert a vertex into the middle of an edge
    splitEdge(e, rng) {
      const a = e.a, b = e.b;
      const m = this.addVertex((a.x + b.x) * 0.5, (a.y + b.y) * 0.5, rng);
      m.bx = (a.bx + b.bx) * 0.5; m.by = (a.by + b.by) * 0.5;
      m.vx = (a.vx + b.vx) * 0.5; m.vy = (a.vy + b.vy) * 0.5;
      const rt = e.restTarget * 0.5;
      this.removeEdge(e);
      const e1 = this.addEdge(a, m, rt, 1, a);
      const e2 = this.addEdge(m, b, rt, 1, b);
      e1.heat = e2.heat = 1;
      m.need = true;
      m.heat = 1;
      this.emit('refine', m.x, m.y);
      return m;
    }

    // vertices of the face on the left of the half edge x -> y, or null when it
    // is open, degenerate or longer than max sides
    faceLoop(x, y, max) {
      const loop = [x];
      let a = x, b = y;
      for (let guard = 0; guard < max; guard++) {
        loop.push(b);
        // next vertex: at b, the neighbour that follows a in clockwise order
        let best = null, bestTurn = -1e9;
        const inAng = Math.atan2(a.y - b.y, a.x - b.x);
        for (let i = 0; i < b.adj.length; i++) {
          const c = this.other(b.adj[i], b);
          if (c === a && b.adj.length > 1) continue;
          let turn = Math.atan2(c.y - b.y, c.x - b.x) - inAng;
          while (turn <= 0) turn += Math.PI * 2;
          while (turn > Math.PI * 2) turn -= Math.PI * 2;
          // smallest positive turn from the incoming direction
          if (best === null || turn < bestTurn) { best = c; bestTurn = turn; }
        }
        if (!best) return null;
        a = b; b = best;
        if (a === x && b === y) { loop.pop(); return loop; }
        if (a === x) { loop.pop(); return null; }
      }
      return null;
    }

    findTriangle(v) {
      for (let i = 0; i < v.adj.length; i++) {
        const a = this.other(v.adj[i], v);
        for (let j = 0; j < a.adj.length; j++) {
          const b = this.other(a.adj[j], a);
          if (b === v) continue;
          if (this.map.has(pairKey(v, b))) return [v, a, b];
        }
      }
      return null;
    }

    // planar face walk, used for diagnostics and tests
    faces() {
      const order = new Map();
      for (const v of this.verts) {
        const list = v.adj.map((e) => this.other(e, v));
        list.sort((p, q) => Math.atan2(p.y - v.y, p.x - v.x) - Math.atan2(q.y - v.y, q.x - v.x));
        order.set(v, list);
      }
      const seen = new Set();
      const faces = [];
      for (const u of this.verts) {
        for (const v of order.get(u)) {
          const hk = u.id * KEY_SPAN + v.id;
          if (seen.has(hk)) continue;
          const loop = [];
          let a = u, b = v, guard = 0;
          while (guard++ < 200) {
            const k = a.id * KEY_SPAN + b.id;
            if (seen.has(k)) break;
            seen.add(k);
            loop.push(a);
            const nb = order.get(b);
            const i = nb.indexOf(a);
            const c = nb[(i - 1 + nb.length) % nb.length];
            a = b; b = c;
          }
          if (loop.length >= 3) {
            let area = 0;
            for (let i = 0; i < loop.length; i++) {
              const p = loop[i], q = loop[(i + 1) % loop.length];
              area += p.x * q.y - q.x * p.y;
            }
            const uniq = new Set(loop).size === loop.length;
            faces.push({ n: loop.length, area: area * 0.5, simple: uniq, loop });
          }
        }
      }
      let pos = 0, neg = 0;
      for (const f of faces) { if (f.area > 0) pos++; else neg++; }
      const sign = pos >= neg ? 1 : -1;
      return faces.filter((f) => f.area * sign > 0 && f.simple);
    }

    // honeycomb lattice covering [-margin, w+margin] x [-margin, h+margin]
    buildLattice(w, h, e, margin, rng, jitter) {
      const r = rng || Math.random;
      const dx = Math.sqrt(3) * e;
      const dy = 1.5 * e;
      const lut = new Map();
      const pointAt = (x, y) => {
        const k = Math.round(x * 2) + ',' + Math.round(y * 2);
        let v = lut.get(k);
        if (!v) {
          const jx = (r() - 0.5) * 2 * jitter * e, jy = (r() - 0.5) * 2 * jitter * e;
          v = this.addVertex(x + jx, y + jy, r);
          v.bx = v.x; v.by = v.y;
          lut.set(k, v);
        }
        return v;
      };
      let row = 0;
      for (let cy = -margin; cy < h + margin + dy; cy += dy, row++) {
        const off = (row % 2) * dx * 0.5;
        for (let cx = -margin - dx + off; cx < w + margin + dx; cx += dx) {
          const corners = [];
          for (let k = 0; k < 6; k++) {
            const ang = Math.PI / 6 + k * Math.PI / 3;
            corners.push(pointAt(cx + e * Math.cos(ang), cy + e * Math.sin(ang)));
          }
          for (let k = 0; k < 6; k++) this.addEdge(corners[k], corners[(k + 1) % 6], e, 1, corners[k]);
        }
      }
      // drop corner pieces that stick out far beyond the margin
      for (let i = this.verts.length - 1; i >= 0; i--) {
        const v = this.verts[i];
        if (v.x < -margin - e || v.x > w + margin + e || v.y < -margin - e || v.y > h + margin + e) this.removeVertex(v);
      }
      for (const v of this.verts) { v.bx = v.x; v.by = v.y; }
    }
  }

  Geo.Mesh = Mesh;
  Geo.pairKey = pairKey;
})(typeof window !== 'undefined' ? window : globalThis);
