(function (root) {
  const Geo = root.Geo = root.Geo || {};
  const U = Geo.util;

  const reduced = root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const coarse = root.matchMedia && root.matchMedia('(hover: none), (pointer: coarse)').matches;

  const Engine = {
    reduced, coarse,
    clicks: 0,
    listeners: [],
    quiet: [],
    heatCells: null,
    ready: false
  };

  let canvas, renderer, mesh, evolver, rng, sand, cursor, facets, signals;
  let scan = null, scanClock = 4, rippleCount = 0;
  let env, w = 0, h = 0, dpr = 1, L = 56, margin = 100;
  let meshW = 0, meshH = 0;
  let foci = [];
  let appear = 0;
  let last = 0, running = false, rafId = 0;
  let scrollY = 0, scrollPrev = 0, scrollVel = 0, scrollMax = 0;
  let oy = 0;
  let frameAvg = 8, frameCount = 0, quality = 2, maxQuality = 2;
  let heatW = 0, heatH = 0, heatCell = 90;
  let trans = null, transitionStart = 0;
  let sandTimer = 0;
  let resizeTimer = 0;
  let evQueue = 0;
  let seeded = false;

  function storeSeed() {
    try {
      let s = sessionStorage.getItem('osi_seed');
      if (!s) { s = String((Math.random() * 1e9) | 0); sessionStorage.setItem('osi_seed', s); }
      return Number(s);
    } catch (e) { return (Math.random() * 1e9) | 0; }
  }

  function densAt(x, y) {
    let d = 0;
    for (let i = 0; i < foci.length; i++) {
      const f = foci[i];
      const dx = x - f.x, dy = y - f.y;
      const r2 = f.r * f.r;
      const dd = dx * dx + dy * dy;
      if (dd >= r2) continue;
      const q = 1 - Math.sqrt(dd) / f.r;
      d += f.amp * q * q;
    }
    return d > 1 ? 1 : d;
  }

  function spawnFocus() {
    const m = Math.min(w, h);
    foci.push({
      x: w * (0.1 + rng() * 0.8), y: h * (0.1 + rng() * 0.8),
      vx: (rng() - 0.5) * 9, vy: (rng() - 0.5) * 9,
      r: m * (0.2 + rng() * 0.16) * (coarse ? 0.9 : 1),
      peak: 0.55 + rng() * 0.4, age: 0, life: 18 + rng() * 22, amp: 0
    });
  }

  function updateFoci(dt) {
    for (let i = foci.length - 1; i >= 0; i--) {
      const f = foci[i];
      f.age += dt;
      if (f.age >= f.life) { foci.splice(i, 1); continue; }
      const s = Math.sin(Math.PI * f.age / f.life);
      f.amp = f.peak * Math.pow(s, 1.4);
      f.x += (f.vx - scrollVel * 0.12) * dt;
      f.y += f.vy * dt;
    }
    // a new gathering of geometry forms every so often, never more than two at once
    if (foci.length < 2 && rng() < dt * 0.09) spawnFocus();
  }

  function makeEnv() {
    env = {
      time: 0, L, w, h, margin, wander: 0.2, flow: 780, restMul: 1, homeBoost: 1,
      activity: 1, quality, cursorScale: 1, ripplesOn: true,
      Lmul: (x, y) => 1 - 0.42 * densAt(x, y) - 0.08 * (scrollMax > 0 ? scrollY / scrollMax : 0),
      dens: densAt,
      bounds: { x0: -L * 0.3, y0: -L * 0.3, x1: w + L * 0.3, y1: h + L * 0.3 + margin * 0.5 },
      cursor, sand, trans: null
    };
  }

  function emitTopo(type, x, y) {
    // heat grid used by the typography layer
    if (heatW) {
      const cx = Math.floor(x / heatCell), cy = Math.floor((y - oy) / heatCell);
      if (cx >= 0 && cy >= 0 && cx < heatW && cy < heatH) {
        const wgt = type === 'merge' || type === 'split' ? 0.5 : 1;
        Engine.heatCells[cy * heatW + cx] += wgt;
        // neighbours get a share so a cluster reads as one hot region
        if (cx > 0) Engine.heatCells[cy * heatW + cx - 1] += wgt * 0.3;
        if (cx < heatW - 1) Engine.heatCells[cy * heatW + cx + 1] += wgt * 0.3;
        if (cy > 0) Engine.heatCells[(cy - 1) * heatW + cx] += wgt * 0.3;
        if (cy < heatH - 1) Engine.heatCells[(cy + 1) * heatW + cx] += wgt * 0.3;
      }
    }
    for (let i = 0; i < Engine.listeners.length; i++) Engine.listeners[i](type, x, y - oy);
    if (signals && (type === 'split' || type === 'bridge') && Math.random() < 0.3) signals.burst(x, y, 2);
  }

  function build() {
    const seed = storeSeed();
    rng = U.mulberry32(seed);
    L = U.clamp(Math.sqrt(w * h) / 19, 44, 64) * (coarse ? 1.1 : 1);
    margin = L * 1.8;
    mesh = new Geo.Mesh();
    mesh.buildLattice(w, h, L, margin, rng, 0.1);
    for (const e of mesh.edges) { e.rest = e.restTarget = Math.hypot(e.a.x - e.b.x, e.a.y - e.b.y); }
    evolver = new Geo.Evolver(mesh, rng, L);
    meshW = w; meshH = h;
    heatW = Math.ceil(w / heatCell) + 1; heatH = Math.ceil((h + margin * 2) / heatCell) + 1;
    Engine.heatCells = new Float32Array(heatW * heatH);
    foci = [];
    makeEnv();
    env.cursor = cursor; env.sand = sand;
    mesh.onEvent = null;

    // settle: run the simulation ahead so the first frame already holds
    // pentagons, heptagons and open ends instead of a perfect honeycomb
    const steps = reduced ? 520 : 300;
    env.activity = 5;
    for (let i = 0; i < steps; i++) {
      env.time += 1 / 60;
      Geo.Physics.advance(mesh, 1 / 60, env);
      evolver.update(1 / 60, env);
    }
    env.activity = 1;
    for (const k in mesh.counters) mesh.counters[k] = 0;
    mesh.onEvent = emitTopo;
    facets = new Geo.Facets(mesh, rng, coarse, L);
    signals = new Geo.Signals(mesh, rng, coarse, L, facets);
    seeded = false;
    scan = null;
    scanClock = 3.5 + rng() * 3;
    if (!reduced) spawnFocus();
    Engine.mesh = mesh;
  }

  function applyEntrance() {
    let data = null;
    try { data = JSON.parse(sessionStorage.getItem('osi_tr') || 'null'); sessionStorage.removeItem('osi_tr'); } catch (e) { data = null; }
    if (!data || Date.now() - data.t > 4000 || reduced) return false;
    const ox = w * 0.5 + (data.x - w * 0.5) * 0.35;
    const oyy = h * 0.5 + (data.y - h * 0.5) * 0.35 + oy;
    const c = Math.cos(-0.14), s = Math.sin(-0.14), k = 0.82;
    for (const v of mesh.verts) {
      const dx = v.x - ox, dy = v.y - oyy;
      v.x = ox + (dx * c - dy * s) * k;
      v.y = oyy + (dx * s + dy * c) * k;
      v.vx = v.vy = 0;
    }
    transitionStart = performance.now();
    trans = { mode: 'in', t: 0 };
    appear = 0.15;
    return true;
  }

  function transApply() {
    return {
      apply(m, hh, e) {
        if (!trans || trans.mode !== 'out') return;
        const p = Math.min(1, trans.t / trans.dur);
        const k = 9 * p * p + 1.2;
        const sw = 0.35 * p;
        const tx = w * 0.5 + (trans.x - w * 0.5) * 0.35;
        const ty = h * 0.5 + (trans.y - h * 0.5) * 0.35 + oy;
        const verts = m.verts;
        for (let i = 0; i < verts.length; i++) {
          const v = verts[i];
          const dx = tx - v.x, dy = ty - v.y;
          v.ax += dx * k + -dy * sw * 4;
          v.ay += dy * k + dx * sw * 4;
        }
      }
    };
  }

  function resizeCanvas() {
    dpr = Math.min(root.devicePixelRatio || 1, quality >= 2 ? (coarse ? 1.5 : 2) : 1);
    renderer.resize(w, h, dpr);
  }

  function measure() {
    w = root.innerWidth; h = root.innerHeight;
    scrollMax = Math.max(0, (document.documentElement.scrollHeight || 0) - h);
  }

  function frame(now) {
    if (!running) return;
    rafId = requestAnimationFrame(frame);
    const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
    last = now;
    if (quality === 0 && (frameCount & 1)) { frameCount++; accDt += dt; return; }
    const step = dt + accDt; accDt = 0;
    frameCount++;
    const t0 = performance.now();
    advance(step, now);
    draw(now);
    const cost = performance.now() - t0;
    frameAvg += (Math.max(cost, dt * 1000 * 0.35) - frameAvg) * 0.05;
    tuneQuality(dt);
  }
  let accDt = 0;
  let slowFrames = 0, fastFrames = 0;

  function tuneQuality(dt) {
    if (frameAvg > 11 && dt > 0.02) { slowFrames++; fastFrames = 0; } else if (frameAvg < 5.5) { fastFrames++; slowFrames = 0; } else { slowFrames = Math.max(0, slowFrames - 1); fastFrames = Math.max(0, fastFrames - 1); }
    if (slowFrames > 90 && quality > 0) {
      quality--; slowFrames = 0; env.quality = quality; if (quality < 2) resizeCanvas();
    } else if (fastFrames > 600 && quality < maxQuality) {
      quality++; fastFrames = 0; env.quality = quality; resizeCanvas();
    }
  }

  function advance(dt, now) {
    env.time += dt;
    // scroll state
    const sy = root.scrollY || 0;
    const rawV = (sy - scrollPrev) / Math.max(dt, 1e-3);
    scrollPrev = sy; scrollY = sy;
    scrollVel += (rawV - scrollVel) * (1 - Math.exp(-dt * 7));
    const sv = Math.abs(scrollVel);
    env.activity = (1 + Math.min(2.4, sv / 650)) * (appear < 1 ? 1 : 1);
    env.flow = 780 * (1 + Math.min(0.9, sv / 1800));
    env.cursorScale = 1 + 0.3 * Math.min(1, sv / 1500);
    env.quality = quality;
    env.ripplesOn = quality >= 1;
    const wantOy = U.clamp(scrollY * 0.05, 0, margin * 0.55);
    oy += (wantOy - oy) * (1 - Math.exp(-dt * 5));

    if (trans) {
      trans.t += dt;
      if (trans.mode === 'in') {
        const p = Math.min(1, trans.t / 1.1);
        env.restMul = 0.6 + 0.4 * (1 - Math.pow(1 - p, 3));
        env.homeBoost = 1 + 7 * (1 - p);
        appear = Math.max(appear, Math.min(1, 0.15 + trans.t / 0.45));
        if (p >= 1) { env.restMul = 1; env.homeBoost = 1; trans = null; }
      } else if (trans.mode === 'out') {
        const p = Math.min(1, trans.t / trans.dur);
        env.restMul = 1 - 0.45 * p;
        appear = Math.max(0, 1 - Math.pow(p, 2.2));
      }
    } else if (appear < 1) appear = Math.min(1, appear + dt / 1.1);

    updateFoci(dt);
    sand.oy = oy;
    cursor.update(dt, env);
    sand.update(dt, now / 1000, env);

    // decay the heat grid
    const hc = Engine.heatCells, dec = Math.exp(-dt * 0.45);
    for (let i = 0; i < hc.length; i++) hc[i] *= dec;

    Geo.Physics.advance(mesh, dt, env);
    evolver.update(dt, env);

    const layerEnv = { w, h, oy, quiet: Engine.quiet, dens: densAt, cursor, facets };
    facets.update(dt, layerEnv);
    if (!reduced) {
      signals.update(dt, layerEnv);
      if (cursor.ripples.length > rippleCount && cursor.presence > 0.3) signals.burst(cursor.x, cursor.y, 2);
      rippleCount = cursor.ripples.length;
      updateScan(dt);
    }
  }

  // a wide band sweeps across the mesh now and then: lines thicken as it
  // passes and signals are released along its front
  function updateScan(dt) {
    if (quality < 1) return;
    if (!scan) {
      scanClock -= dt;
      if (scanClock > 0) return;
      const ang = rng() * Math.PI * 2;
      const dx = Math.cos(ang), dy = Math.sin(ang);
      let lo = 1e9, hi = -1e9;
      const corners = [[0, oy], [w, oy], [0, h + oy], [w, h + oy]];
      for (const c of corners) {
        const s = c[0] * dx + c[1] * dy;
        if (s < lo) lo = s;
        if (s > hi) hi = s;
      }
      scan = { dx, dy, pos: lo - 140, end: hi + 140, speed: 330, band: 120 };
      return;
    }
    scan.pos += scan.speed * dt;
    const { dx, dy, pos, band } = scan;
    const edges = mesh.edges;
    for (let i = 0; i < edges.length; i++) {
      const e = edges[i];
      const d = ((e.a.x + e.b.x) * 0.5) * dx + ((e.a.y + e.b.y) * 0.5) * dy - pos;
      if (d > -band && d < band * 0.25) {
        const hv = 0.9 * (1 - Math.abs(d + band * 0.375) / (band * 0.625));
        if (hv > e.heat) e.heat = hv;
      }
    }
    const verts = mesh.verts;
    for (let i = 0; i < verts.length; i++) {
      const v = verts[i];
      const d = v.x * dx + v.y * dy - pos;
      if (d > -band * 0.5 && d < band * 0.1) {
        if (v.heat < 0.7) v.heat = 0.7;
        if (rng() < 0.012) signals.launch(v, true);
      }
    }
    if (scan.pos > scan.end) { scan = null; scanClock = 14 + rng() * 18; }
  }

  function draw(now, instant) {
    renderer.frame(mesh, { appear, quiet: toWorldQuiet(), oy, instant: !!instant }, sand, now / 1000, [facets, signals]);
  }

  function toWorldQuiet() { return Engine.quiet; }

  function loop(on) {
    if (on && !running) { running = true; last = performance.now(); rafId = requestAnimationFrame(frame); }
    else if (!on && running) { running = false; cancelAnimationFrame(rafId); }
  }

  function renderStatic() {
    advance(1 / 60, performance.now());
    appear = 1;
    draw(performance.now(), true);
  }

  function onPointer(e) {
    if (e.pointerType === 'touch' || e.pointerType === 'pen' || e.pointerType === 'mouse') {
      cursor.move(e.clientX, e.clientY + oy);
    }
  }

  function bindEvents() {
    root.addEventListener('pointermove', onPointer, { passive: true });
    root.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'mouse') cursor.move(e.clientX, e.clientY + oy);
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      Engine.registerClick(e.clientX, e.clientY);
    }, { passive: true });
    root.addEventListener('pointerup', (e) => { if (e.pointerType === 'touch') cursor.leave(2.2); }, { passive: true });
    root.addEventListener('pointercancel', () => cursor.leave(0.5), { passive: true });
    document.documentElement.addEventListener('mouseleave', () => cursor.leave(0), { passive: true });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) loop(false); else if (!reduced) loop(true);
    });
    root.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(onResize, 120);
    }, { passive: true });
    if (!reduced) {
      root.addEventListener('scroll', () => {}, { passive: true });
    }
    root.addEventListener('pageshow', (e) => { if (e.persisted && trans && trans.mode === 'out') { trans = null; env.restMul = 1; appear = 1; } });
  }

  function onResize() {
    const ow = w, oh = h;
    measure();
    const rebuild = w > meshW * 1.06 || h > meshH + margin * 0.45 || w < meshW * 0.6 || h < meshH * 0.55;
    if (rebuild) {
      sand.setSize(w, h, coarse);
      build();
      env.cursor = cursor; env.sand = sand;
    } else {
      env.w = w; env.h = h;
      env.bounds = { x0: -L * 0.3, y0: -L * 0.3, x1: w + L * 0.3, y1: h + L * 0.3 + margin * 0.5 };
    }
    resizeCanvas();
    if (reduced) renderStatic();
  }

  Engine.onTopo = function (fn) { Engine.listeners.push(fn); };

  Engine.setQuiet = function (rects) {
    Engine.quiet = rects;
    if (ready && !reduced && !seeded && rects && rects.length) {
      seeded = true;
      signals.seedInitial({ w, h, oy, quiet: Engine.quiet, dens: densAt, cursor, facets });
    }
    if (reduced && ready) renderStatic();
  };

  Engine.densityAt = function (x, y) { return densAt(x, y + oy); };

  // concentration of geometry around a screen rect: 0..1
  Engine.concentration = function (r) {
    if (!mesh) return 0;
    const x0 = r.x - 40, y0 = r.y - 40 + oy, x1 = r.x + r.w + 40, y1 = r.y + r.h + 40 + oy;
    let n = 0;
    const vs = mesh.verts;
    for (let i = 0; i < vs.length; i++) {
      const v = vs[i];
      if (v.x > x0 && v.x < x1 && v.y > y0 && v.y < y1) n++;
    }
    const area = (x1 - x0) * (y1 - y0);
    const avg = vs.length / ((meshW + margin * 2) * (meshH + margin * 2));
    const ratio = n / Math.max(1, area * avg);
    // event heat inside the same box
    let hsum = 0;
    const cx0 = Math.max(0, Math.floor(x0 / heatCell)), cx1 = Math.min(heatW - 1, Math.floor(x1 / heatCell));
    const cy0 = Math.max(0, Math.floor((y0 - oy) / heatCell)), cy1 = Math.min(heatH - 1, Math.floor((y1 - oy) / heatCell));
    for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) hsum += Engine.heatCells[cy * heatW + cx];
    const heat = hsum / Math.max(1, (cx1 - cx0 + 1) * (cy1 - cy0 + 1)) * 2.2;
    const dens = densAt((r.x + r.w / 2), (r.y + r.h / 2) + oy);
    return U.clamp(U.smoothstep(1.18, 1.65, ratio) * 0.8 + Math.min(1, heat) * 0.7 + dens * 0.5, 0, 1);
  };

  Engine.registerClick = function (x, y) {
    if (!ready) return;
    if (sand.busy) return;
    Engine.clicks++;
    if (Engine.clicks < 5) return;
    Engine.clicks = 0;
    if (sand.state === 'idle') {
      const wy = y;
      if (reduced) {
        sand.trigger(x, wy, true);
        sand.update(0.016, performance.now() / 1000, env);
        renderStatic();
        clearTimeout(sandTimer);
        sandTimer = setTimeout(() => { sand.release(true); renderStatic(); }, 11000);
      } else {
        sand.trigger(x, wy, false);
        cursor.ripple(x, y + oy, 0.6);
        pushEvent('sand', x, y);
        signals.burst(x, y + oy, 5);
      }
    } else if (sand.state === 'settled') {
      if (reduced) { clearTimeout(sandTimer); sand.release(true); renderStatic(); }
      else { sand.release(false); pushEvent('sand-release', x, y); }
    }
  };

  function pushEvent(type, x, y) { for (let i = 0; i < Engine.listeners.length; i++) Engine.listeners[i](type, x, y); }

  Engine.pulse = function (x, y) {
    if (reduced || !ready) return;
    cursor.ripple(x, y + oy, 0.6);
    signals.burst(x, y + oy, 6);
    if (!scan) scanClock = 0;
  };

  Engine.glide = function (dir, x, y) {
    if (reduced || !ready || !mesh) return;
    const d = dir || 1;
    const verts = mesh.verts;
    const wx = x || w * 0.5;
    const wy = (y || h * 0.5) + oy;
    const denom = Math.max(1, w * h * 0.34);
    for (let i = 0; i < verts.length; i++) {
      const v = verts[i];
      const dx = v.x - wx, dy = v.y - wy;
      const fall = 1 / (1 + (dx * dx + dy * dy) / denom);
      v.vx += (-d * 13) * (0.35 + 0.65 * fall);
      v.vy += (-d * 21) * (0.4 + 0.6 * fall);
    }
    cursor.ripple(wx, wy, 0.32);
    signals.burst(wx, wy, 4);
  };

  Engine.transitionOut = function (x, y, ms) {
    if (reduced || !ready) return false;
    trans = { mode: 'out', t: 0, dur: (ms || 420) / 1000, x, y };
    env.trans = transApply();
    try { sessionStorage.setItem('osi_tr', JSON.stringify({ x, y, t: Date.now() })); } catch (e) {}
    return true;
  };

  Engine.init = function (cv) {
    canvas = cv;
    cursor = new Geo.Cursor();
    cursor.radius = coarse ? 120 : 150;
    sand = new Geo.Sand();
    renderer = new Geo.Renderer(canvas);
    measure();
    maxQuality = 2;
    quality = coarse ? 1 : 2;
    sand.setSize(w, h, coarse);
    build();
    env.cursor = cursor; env.sand = sand;
    env.trans = transApply();
    resizeCanvas();
    bindEvents();
    ready = true;
    Engine.ready = true;
    Engine.debug = { get mesh() { return mesh; }, get facets() { return facets; }, get signals() { return signals; }, get scan() { return scan; }, sand, cursor, get env() { return env; }, get quality() { return quality; }, get foci() { return foci; }, get appear() { return appear; } };
    if (reduced) {
      appear = 1;
      facets.snapshot({ w, h, oy, quiet: Engine.quiet, dens: densAt, cursor: null });
      renderStatic();
      return;
    }
    applyEntrance();
    loop(true);
  };

  let ready = false;
  root.__geo = Engine;
  Geo.Engine = Engine;
})(typeof window !== 'undefined' ? window : globalThis);
