(function (root) {
  const Geo = root.Geo = root.Geo || {};

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const lattice = new Float32Array(256 * 256);
  (function fill() {
    const r = mulberry32(1337);
    for (let i = 0; i < lattice.length; i++) lattice[i] = r() * 2 - 1;
  })();

  function fade(t) { return t * t * t * (t * (t * 6 - 15) + 10); }

  // smooth value noise, range -1..1
  function noise2(x, y) {
    const xf = Math.floor(x), yf = Math.floor(y);
    const xi = xf & 255, yi = yf & 255;
    const tx = fade(x - xf), ty = fade(y - yf);
    const x1 = (xi + 1) & 255, y1 = (yi + 1) & 255;
    const a = lattice[yi * 256 + xi], b = lattice[yi * 256 + x1];
    const c = lattice[y1 * 256 + xi], d = lattice[y1 * 256 + x1];
    const top = a + (b - a) * tx;
    const bot = c + (d - c) * tx;
    return top + (bot - top) * ty;
  }

  function fbm2(x, y, oct) {
    let sum = 0, amp = 0.5, f = 1, norm = 0;
    for (let i = 0; i < oct; i++) {
      sum += noise2(x * f + i * 17.3, y * f - i * 9.1) * amp;
      norm += amp;
      amp *= 0.5;
      f *= 2.03;
    }
    return sum / norm;
  }

  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function smoothstep(a, b, x) {
    const t = clamp((x - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
  }

  // segment intersection, strict interior crossing only
  function segCross(ax, ay, bx, by, cx, cy, dx, dy) {
    const d1x = bx - ax, d1y = by - ay;
    const d2x = dx - cx, d2y = dy - cy;
    const den = d1x * d2y - d1y * d2x;
    if (Math.abs(den) < 1e-9) return false;
    const t = ((cx - ax) * d2y - (cy - ay) * d2x) / den;
    const u = ((cx - ax) * d1y - (cy - ay) * d1x) / den;
    return t > 0.02 && t < 0.98 && u > 0.02 && u < 0.98;
  }

  Geo.util = { mulberry32, noise2, fbm2, clamp, lerp, smoothstep, segCross };
})(typeof window !== 'undefined' ? window : globalThis);
