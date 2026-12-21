console.log('%cwhy are you here bru stop trying to look at my shit', 'color: #000; font-size: 14px; font-weight: bold; font-family: monospace;');

(function () {
  const Geo = window.Geo;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)').matches;

  Geo.Engine.init(document.getElementById('bg-canvas'));

  /* ---------- custom cursor ---------- */

  const dot = document.getElementById('cursor-dot');
  if (finePointer && !reduced && dot) {
    let mx = -100, my = -100;
    let lastX = -100, lastY = -100;
    let target = null;
    const box = { x: 0, y: 0, w: 10, h: 10, r: 50 };

    document.addEventListener('mousemove', (e) => { mx = e.clientX; my = e.clientY; }, { passive: true });

    const lerp = (a, b, f) => a + (b - a) * f;

    function stepCursor() {
      if (target) {
        const rect = target.getBoundingClientRect();
        const targetRadius = parseFloat(window.getComputedStyle(target).borderRadius) || 0;
        box.x = lerp(box.x, rect.left, 0.25);
        box.y = lerp(box.y, rect.top, 0.25);
        box.w = lerp(box.w, rect.width, 0.25);
        box.h = lerp(box.h, rect.height, 0.25);
        box.r = lerp(box.r, targetRadius, 0.25);
        dot.style.transform = 'translate3d(' + box.x + 'px, ' + box.y + 'px, 0)';
        dot.style.width = box.w + 'px';
        dot.style.height = box.h + 'px';
        dot.style.borderRadius = box.r + 'px';
      } else {
        dot.style.width = '10px';
        dot.style.height = '10px';
        dot.style.borderRadius = '50%';
        const dx = mx - lastX, dy = my - lastY;
        lastX = mx; lastY = my;
        const dist = Math.sqrt(dx * dx + dy * dy);
        if (dist < 0.3) {
          dot.style.transform = 'translate3d(' + (mx - 5) + 'px, ' + (my - 5) + 'px, 0)';
        } else {
          const angle = Math.atan2(dy, dx) * (180 / Math.PI);
          const stretch = Math.min(dist * 0.05, 1.2);
          dot.style.transform = 'translate3d(' + (mx - 5) + 'px, ' + (my - 5) + 'px, 0) rotate(' + angle + 'deg) scale(' + (1 + stretch) + ', ' + Math.max(1 - stretch * 0.3, 0.5) + ')';
        }
      }
      requestAnimationFrame(stepCursor);
    }
    requestAnimationFrame(stepCursor);

    document.querySelectorAll('a:not(.inline-link):not(.brand), .social-link, .floating-audio-player, .audio-btn, .audio-vol-btn').forEach((el) => {
      el.addEventListener('mouseenter', () => {
        if (!target) {
          const rect = el.getBoundingClientRect();
          box.x = rect.left; box.y = rect.top; box.w = rect.width; box.h = rect.height;
        }
        target = el;
        dot.classList.add('on-box');
      });
      el.addEventListener('mouseleave', () => {
        if (target === el) { target = null; dot.classList.remove('on-box'); }
      });
    });
  }

  /* ---------- name: typographic recalculation on hover ---------- */

  const SERIF = 'Georgia, "Times New Roman", serif';
  const MONO = '"JetBrains Mono", ui-monospace, Consolas, monospace';
  const FLEX = '"Roboto Flex", "Arial Narrow", "Helvetica Neue", sans-serif';
  const SANS = '"Plus Jakarta Sans", sans-serif';
  const STYLES = [
    { f: SERIF, w: 400, st: 100, fv: '', ls: 0.01, sx: 1, sy: 1, sk: 0 },
    { f: MONO, w: 500, st: 100, fv: '"wght" 500', ls: 0.04, sx: 1, sy: 1, sk: 0 },
    { f: FLEX, w: 300, st: 36, fv: '"wght" 300, "wdth" 36, "opsz" 16', ls: -0.01, sx: 0.88, sy: 1.12, sk: 0 },
    { f: SANS, w: 800, st: 100, fv: '"wght" 800', ls: 0.05, sx: 1.32, sy: 0.82, sk: 0 },
    { f: SERIF, w: 700, st: 100, fv: '', ls: 0, sx: 1, sy: 1.14, sk: -8 },
    { f: FLEX, w: 900, st: 148, fv: '"wght" 900, "wdth" 148, "opsz" 120', ls: 0.02, sx: 1.08, sy: 0.94, sk: 3 },
    { f: MONO, w: 300, st: 100, fv: '"wght" 300', ls: 0.09, sx: 0.82, sy: 1.2, sk: 0 },
    { f: SANS, w: 200, st: 100, fv: '"wght" 200', ls: -0.02, sx: 1.12, sy: 1, sk: 6 },
    { f: FLEX, w: 620, st: 62, fv: '"wght" 620, "wdth" 62, "opsz" 48', ls: 0.03, sx: 1, sy: 1.24, sk: -4 }
  ];

  function setupName(el) {
    const text = el.textContent;
    el.setAttribute('aria-label', text);
    let busy = false;

    function run() {
      if (busy || reduced) return;
      busy = true;
      const rect = el.getBoundingClientRect();
      el.style.minWidth = rect.width + 'px';
      el.style.height = rect.height + 'px';
      el.classList.add('is-anim');
      el.textContent = '';
      const spans = [];
      for (const c of text) {
        const s = document.createElement('span');
        s.className = 'ch';
        s.textContent = c;
        s.setAttribute('aria-hidden', 'true');
        el.appendChild(s);
        spans.push(s);
      }
      const order = spans.map((_, i) => (i * 5 + ((Math.random() * 9) | 0)) % STYLES.length);
      const dur = 560, stagger = 36, hold = 72;
      const t0 = performance.now();
      const total = dur + stagger * spans.length;
      let lastIdx = spans.map(() => -2);

      (function tick(now) {
        const t = now - t0;
        for (let i = 0; i < spans.length; i++) {
          const lt = t - i * stagger;
          const s = spans[i];
          let idx = -1;
          if (lt >= 0 && lt < dur) idx = (order[i] + Math.floor(lt / hold)) % STYLES.length;
          if (idx === lastIdx[i]) continue;
          lastIdx[i] = idx;
          if (idx < 0) {
            s.style.cssText = '';
          } else {
            const st = STYLES[idx];
            s.style.fontFamily = st.f;
            s.style.fontWeight = st.w;
            s.style.fontStretch = st.st + '%';
            s.style.fontVariationSettings = st.fv;
            s.style.letterSpacing = st.ls + 'em';
            s.style.transform = 'scale(' + st.sx + ',' + st.sy + ') skewX(' + st.sk + 'deg)';
          }
        }
        if (t < total) requestAnimationFrame(tick);
        else {
          el.textContent = text;
          el.classList.remove('is-anim');
          el.style.minWidth = '';
          el.style.height = '';
          setTimeout(() => { busy = false; }, 120);
        }
      })(t0);
    }

    el.addEventListener('mouseenter', run);
    el.addEventListener('pointerenter', run);
    el.addEventListener('pointerdown', run);
    el.addEventListener('focus', run);
  }

  document.querySelectorAll('.name').forEach(setupName);
  if (!reduced && document.fonts && document.fonts.load) {
    const warm = () => {
      document.fonts.load('300 1em "Roboto Flex"');
      document.fonts.load('500 1em "JetBrains Mono"');
      document.fonts.load('800 1em "Plus Jakarta Sans"');
    };
    if ('requestIdleCallback' in window) requestIdleCallback(warm); else setTimeout(warm, 1200);
  }

  /* ---------- text that quietly notices dense geometry ---------- */

  const reactive = Array.from(document.querySelectorAll('[data-react]')).map((el) => ({ el, v: 0, shown: 0 }));
  if (!reduced && reactive.length) {
    setInterval(() => {
      if (document.hidden) return;
      const vh = window.innerHeight;
      for (const r of reactive) {
        const b = r.el.getBoundingClientRect();
        if (b.bottom < 0 || b.top > vh) continue;
        const c = Geo.Engine.concentration({ x: b.left, y: b.top, w: b.width, h: b.height });
        // only unusually concentrated moments register at all
        const target = c > 0.62 ? Math.min(1, (c - 0.62) / 0.3) : 0;
        r.v += (target - r.v) * 0.4;
        if (Math.abs(r.v - r.shown) > 0.035 || (r.v < 0.01 && r.shown !== 0)) {
          r.shown = r.v < 0.01 ? 0 : r.v;
          r.el.style.setProperty('--react', r.shown.toFixed(3));
        }
      }
    }, 150);
  }

  /* ---------- keep the lines calm behind text ---------- */

  const quietEls = Array.from(document.querySelectorAll('[data-quiet]'));
  let quietQueued = false;
  function updateQuiet() {
    quietQueued = false;
    const rects = [];
    for (const el of quietEls) {
      const b = el.getBoundingClientRect();
      if (b.width < 2 || b.height < 2) continue;
      rects.push({ x: b.left - 8, y: b.top - 6, w: b.width + 16, h: b.height + 12, k: 0.26 });
    }
    Geo.Engine.setQuiet(rects);
  }
  function queueQuiet() {
    if (quietQueued) return;
    quietQueued = true;
    requestAnimationFrame(updateQuiet);
  }
  updateQuiet();
  window.addEventListener('resize', queueQuiet, { passive: true });
  window.addEventListener('scroll', queueQuiet, { passive: true });
  window.addEventListener('load', queueQuiet);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(queueQuiet);
  if ('ResizeObserver' in window) {
    const ro = new ResizeObserver(queueQuiet);
    quietEls.forEach((el) => ro.observe(el));
  }

  /* ---------- page transition: the mesh collapses toward the click, then the next page unfolds from it ---------- */

  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target.closest && e.target.closest('a[href]');
    if (!a || a.target === '_blank' || a.hasAttribute('download')) return;
    const url = new URL(a.href, location.href);
    if (url.origin !== location.origin) return;
    if (url.pathname === location.pathname) { if (url.hash) return; e.preventDefault(); return; }
    if (reduced) return;
    let x = e.clientX, y = e.clientY;
    if (!x && !y) { const r = a.getBoundingClientRect(); x = r.left + r.width / 2; y = r.top + r.height / 2; }
    if (!Geo.Engine.transitionOut(x, y, 430)) return;
    e.preventDefault();
    document.documentElement.classList.add('leaving');
    setTimeout(() => { location.href = url.href; }, 440);
  });

  window.addEventListener('pageshow', (e) => {
    if (e.persisted) document.documentElement.classList.remove('leaving');
  });

  /* ---------- fibre keyboard easter egg ---------- */

  let secretKeys = '';
  let lastPointer = { x: window.innerWidth * 0.62, y: window.innerHeight * 0.5 };
  window.addEventListener('pointermove', (e) => {
    lastPointer.x = e.clientX;
    lastPointer.y = e.clientY;
  }, { passive: true });

  document.addEventListener('keydown', (e) => {
    const tag = document.activeElement && document.activeElement.tagName ? document.activeElement.tagName.toLowerCase() : '';
    if (tag === 'input' || tag === 'textarea') return;
    if (!e.key || e.key.length !== 1 || e.key === ' ') return;
    secretKeys = (secretKeys + e.key.toLowerCase()).slice(-8);
    if (secretKeys.endsWith('fibre')) {
      secretKeys = '';
      for (let i = 0; i < 5; i++) Geo.Engine.registerClick(lastPointer.x, lastPointer.y);
    }
  });
})();
