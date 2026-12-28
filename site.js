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

    document.querySelectorAll('a.nav-link').forEach((el) => {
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

  let reactive = [];
  function collectReactive() {
    reactive = Array.from(document.querySelectorAll('[data-react]')).map((el) => ({ el, v: 0, shown: 0 }));
  }
  collectReactive();
  if (!reduced) {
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

  let quietEls = [];
  let quietQueued = false;
  let ro = null;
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
  function collectQuiet() {
    quietEls = Array.from(document.querySelectorAll('[data-quiet]'));
    if ('ResizeObserver' in window) {
      if (ro) ro.disconnect();
      ro = new ResizeObserver(queueQuiet);
      quietEls.forEach((el) => ro.observe(el));
    }
    updateQuiet();
  }
  collectQuiet();
  window.addEventListener('resize', queueQuiet, { passive: true });
  window.addEventListener('scroll', queueQuiet, { passive: true });
  window.addEventListener('load', queueQuiet);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(queueQuiet);

  /* ---------- discord handle copy ---------- */

  let copyResetTimer = null;
  document.addEventListener('click', (e) => {
    const card = e.target.closest && e.target.closest('#discord-card');
    if (!card) return;
    const handle = '@osirisplus';
    let done;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      done = navigator.clipboard.writeText(handle);
    } else {
      const ta = document.createElement('textarea');
      ta.value = handle;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      done = Promise.resolve();
    }
    done.then(() => {
      const badge = card.querySelector('#discord-copy-badge');
      const label = card.querySelector('#discord-copy-text');
      if (!badge || !label) return;
      badge.classList.add('copied');
      label.textContent = 'copied!';
      clearTimeout(copyResetTimer);
      copyResetTimer = setTimeout(() => {
        badge.classList.remove('copied');
        label.textContent = 'copy';
      }, 1800);
    }).catch(() => {});
  });

  /* ---------- seamless page swaps: the canvas never reloads, only the text changes ---------- */

  const pageCache = new Map();
  function fetchPage(path) {
    if (!pageCache.has(path)) {
      const p = fetch(path, { credentials: 'same-origin' })
        .then((r) => { if (!r.ok) throw new Error('bad status'); return r.text(); })
        .then((t) => new DOMParser().parseFromString(t, 'text/html'));
      p.catch(() => pageCache.delete(path));
      pageCache.set(path, p);
    }
    return pageCache.get(path);
  }

  function otherPath() { return location.pathname.replace(/\/+$/, '') === '/about' ? '/' : '/about'; }
  const warmOther = () => { fetchPage(otherPath()).catch(() => {}); };
  if ('requestIdleCallback' in window) requestIdleCallback(warmOther, { timeout: 1500 }); else setTimeout(warmOther, 600);

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  let navigating = false;

  async function swapTo(url, push, x, y) {
    if (navigating) return;
    navigating = true;
    let doc;
    try {
      doc = await fetchPage(url.pathname);
    } catch (err) {
      navigating = false;
      location.href = url.href;
      return;
    }
    const shell = document.getElementById('shell');
    const col = shell.querySelector('.column');
    const nav = shell.querySelector('.nav-link');
    const newShell = doc.getElementById('shell');
    const newCol = doc.querySelector('.column');
    const newNav = doc.querySelector('.nav-link');
    if (!newShell || !newCol || !newNav) { navigating = false; location.href = url.href; return; }

    if (!reduced) {
      Geo.Engine.pulse(x, y);
      col.classList.add('swap-out');
      nav.classList.add('swap-out');
      await wait(240);
    }

    col.innerHTML = newCol.innerHTML;
    shell.className = newShell.className;
    nav.textContent = newNav.textContent;
    nav.setAttribute('href', newNav.getAttribute('href'));
    document.title = doc.title;
    const d1 = document.querySelector('meta[name="description"]'), d2 = doc.querySelector('meta[name="description"]');
    if (d1 && d2) d1.setAttribute('content', d2.getAttribute('content'));
    const c1 = document.querySelector('link[rel="canonical"]'), c2 = doc.querySelector('link[rel="canonical"]');
    if (c1 && c2) c1.setAttribute('href', c2.getAttribute('href'));
    if (push) history.pushState({}, '', url.pathname);
    window.scrollTo(0, 0);

    col.querySelectorAll('.name').forEach(setupName);
    collectReactive();
    collectQuiet();
    warmOther();

    void col.offsetWidth;
    col.classList.remove('swap-out');
    nav.classList.remove('swap-out');
    navigating = false;
  }

  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target.closest && e.target.closest('a[href]');
    if (!a || a.target === '_blank' || a.hasAttribute('download')) return;
    const url = new URL(a.href, location.href);
    if (url.origin !== location.origin) return;
    if (url.pathname === location.pathname) { if (url.hash) return; e.preventDefault(); return; }
    if (!window.fetch || !window.history || !history.pushState) return;
    e.preventDefault();
    let x = e.clientX, y = e.clientY;
    if (!x && !y) { const r = a.getBoundingClientRect(); x = r.left + r.width / 2; y = r.top + r.height / 2; }
    swapTo(url, true, x, y);
  });

  window.addEventListener('popstate', () => {
    swapTo(new URL(location.href), false, window.innerWidth / 2, window.innerHeight / 2);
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
