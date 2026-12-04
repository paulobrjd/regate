// Textures de la mer, calculées une fois au démarrage : elles remplacent le bruit calculé à chaque pixel
// (coûteux et qui scintille au loin). Toutes se raccordent à l'infini et ont des mipmaps : pas de grain.
import * as T from 'three';
import { makeRng, TAU } from '../util/math';
import { shoreR, type Island } from '../physics/world';

/**
 * Petites vagues : somme de vagues de directions aléatoires (spectre qui décroît avec la fréquence),
 * nombres d'onde entiers sur la tuile pour qu'elle se raccorde. R, G = pente de la surface (x, z).
 */
export function normalTex(N = 256): T.DataTexture {
  const rng = makeRng(1234), W: [number, number, number, number][] = [];
  for (let i = 0; i < 70; i++) {
    const k = 2 + Math.pow(rng(), 1.6) * 34, a = rng() * TAU;
    const kx = Math.round(Math.cos(a) * k), kz = Math.round(Math.sin(a) * k);
    if (!kx && !kz) continue;
    const kk = Math.hypot(kx, kz);
    W.push([kx, kz, Math.pow(kk, -1.7) * (0.6 + rng() * 0.8), rng() * TAU]);
  }
  const hx = new Float32Array(N * N), hz = new Float32Array(N * N);
  for (const [kx, kz, A, ph] of W) {
    const fx = TAU * kx / N, fz = TAU * kz / N, ax = A * TAU * kx, az = A * TAU * kz;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const c = Math.cos(fx * i + fz * j + ph), o = j * N + i;
      hx[o] -= ax * c; hz[o] -= az * c;
    }
  }
  let mx = 0; for (let o = 0; o < N * N; o++) mx = Math.max(mx, Math.abs(hx[o]), Math.abs(hz[o]));
  const d = new Uint8Array(N * N * 4), s = 0.5 / mx;
  for (let o = 0; o < N * N; o++) { d[o * 4] = (0.5 + hx[o] * s) * 255; d[o * 4 + 1] = (0.5 + hz[o] * s) * 255; d[o * 4 + 2] = 128; d[o * 4 + 3] = 255; }
  return tile(d, N);
}

/**
 * Écume : R = dentelle (les bords des cellules, comme l'écume qui se déchire en réseau),
 * G = grandes taches qui font varier la densité.
 */
export function foamTex(N = 256): T.DataTexture {
  const rng = makeRng(77);
  // champ aléatoire lisse et raccordable : somme de vagues de nombres d'onde entiers, amplitude en 1/k
  const field = (kmax: number, n: number, pw: number) => {
    const W: [number, number, number, number][] = [];
    for (let i = 0; i < n; i++) { const k = 1 + rng() * kmax, a = rng() * TAU, kx = Math.round(Math.cos(a) * k), kz = Math.round(Math.sin(a) * k); if (kx || kz) W.push([kx, kz, Math.pow(Math.hypot(kx, kz), -pw), rng() * TAU]); }
    const f = new Float32Array(N * N); let mn = 1e9, mx = -1e9;
    for (const [kx, kz, A, ph] of W) { const fx = TAU * kx / N, fz = TAU * kz / N; for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) f[j * N + i] += A * Math.cos(fx * i + fz * j + ph); }
    for (let o = 0; o < N * N; o++) { mn = Math.min(mn, f[o]); mx = Math.max(mx, f[o]); }
    for (let o = 0; o < N * N; o++) f[o] = (f[o] - mn) / (mx - mn);
    return f;
  };
  // filaments sinueux : bruit « en crêtes » (1 - |2f - 1|) sur deux échelles, déformé par un autre champ
  const f1 = field(9, 60, 0.9), f2 = field(22, 90, 0.7), warp = field(5, 20, 1), blot = field(6, 30, 1.1);
  const d = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const o = y * N + x, wx = x + (warp[o] - 0.5) * 24 + N, wy = y + (blot[o] - 0.5) * 24 + N;
    const x0 = Math.floor(wx), y0 = Math.floor(wy), fx = wx - x0, fy = wy - y0, at = (i: number, j: number) => f1[(j % N) * N + (i % N)];
    const fw = (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy;
    const r1 = Math.pow(1 - Math.abs(2 * fw - 1), 7), r2 = Math.pow(1 - Math.abs(2 * f2[o] - 1), 9);
    const patch = Math.max(0, (blot[o] - 0.55) * 2.2); // plaques plus denses par endroits
    const lace = Math.min(1, r1 * 0.85 + r2 * 0.55 + patch * patch * 0.6 * (0.4 + r2));
    d[o * 4] = lace * 255; d[o * 4 + 1] = blot[o] * 255; d[o * 4 + 2] = 0; d[o * 4 + 3] = 255;
  }
  return tile(d, N);
}

function tile(d: Uint8Array, N: number): T.DataTexture {
  const t = new T.DataTexture(d, N, N, T.RGBAFormat);
  t.wrapS = t.wrapT = T.RepeatWrapping; t.magFilter = T.LinearFilter; t.minFilter = T.LinearMipmapLinearFilter; t.generateMipmaps = true;
  t.anisotropy = 4; t.needsUpdate = true;
  return t;
}

/** Distance (m) au rivage le plus proche, en carte : -50 m (à terre) … 600 m (au large). */
export const SHORE_MIN = -50, SHORE_MAX = 600;
export function shoreTex(islands: Island[], N = 512): { tex: T.DataTexture; bounds: T.Vector4 } {
  const d = new Uint8Array(N * N);
  if (!islands.length) {
    d.fill(255); const t = new T.DataTexture(d, N, N, T.RedFormat); t.needsUpdate = true;
    return { tex: t, bounds: new T.Vector4(0, 0, 1e-6, 1e-6) };
  }
  let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9;
  for (const i of islands) { const r = i.r * 1.3 + SHORE_MAX + 50; x0 = Math.min(x0, i.x - r); x1 = Math.max(x1, i.x + r); z0 = Math.min(z0, i.y - r); z1 = Math.max(z1, i.y + r); }
  const w = x1 - x0, h = z1 - z0;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = x0 + (i + 0.5) / N * w, z = z0 + (j + 0.5) / N * h;
    let sh = 1e9;
    for (const isl of islands) {
      const dx = x - isl.x, dz = z - isl.y, dd = Math.hypot(dx, dz);
      if (dd - isl.r * 1.3 > sh) continue;
      sh = Math.min(sh, dd - shoreR(isl, Math.atan2(dz, dx)) * 1.04);
    }
    d[j * N + i] = Math.max(0, Math.min(1, (sh - SHORE_MIN) / (SHORE_MAX - SHORE_MIN))) * 255;
  }
  const t = new T.DataTexture(d, N, N, T.RedFormat);
  t.magFilter = t.minFilter = T.LinearFilter; t.wrapS = t.wrapT = T.ClampToEdgeWrapping; t.needsUpdate = true;
  return { tex: t, bounds: new T.Vector4(x0, z0, 1 / w, 1 / h) };
}
