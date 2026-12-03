// Carte d'écume : une texture centrée sur le joueur, redessinée à chaque image, que la mer lit directement.
// R = écume blanche (sillage turbulent, vague d'étrave qui déferle, écume le long de la coque),
// G = eau brassée (plus claire, plus rugueuse), B = crêtes du sillage de Kelvin (relief des vagues d'étrave).
import * as T from 'three';
import { makeRng, TAU } from '../util/math';

/** Un point de la trace laissée par un bateau (position du centre, cap, vitesse, instant). */
export interface TrailPt { x: number; z: number; h: number; v: number; t: number; fly: number; seed: number }

/** Trace d'un bateau : un point toutes les `dtS` secondes, gardée `maxAge` secondes. */
export class Trail {
  pts: TrailPt[] = [];
  private last = -1e9; private n = 0;
  constructor(private dtS = 0.3, private maxAge = 36) {}
  push(x: number, z: number, h: number, v: number, t: number, fly = 0): void {
    if (t < this.last) { this.pts.length = 0; this.last = -1e9; } // le temps est reparti en arrière (nouvelle course)
    const p = this.pts[this.pts.length - 1];
    if (p && Math.hypot(p.x - x, p.z - z) > 120) this.pts.length = 0; // téléporté : on repart de zéro
    if (t - this.last >= this.dtS) { this.pts.push({ x, z, h, v, t, fly, seed: this.n++ }); this.last = t; }
    while (this.pts.length && t - this.pts[0].t > this.maxAge) this.pts.shift();
  }
}

/** Ce qu'il faut pour dessiner le sillage d'un bateau. */
export interface WakeSrc {
  trail: Trail;
  /** Position et état actuels. */
  x: number; z: number; h: number; v: number;
  /** Longueur et largeur de coque (m). */
  L: number; B: number;
  /** 0 = coque dans l'eau, 1 = elle vole (foils) : plus de sillage de coque, des traînées de foils. */
  fly?: number;
  /** Décalages latéraux (m) des appendices qui restent dans l'eau quand ça vole (flotteur, foil, safran). */
  foils?: number[];
  /** Puissance du sillage (une vedette brasse plus qu'un voilier de même taille). */
  k?: number;
}

const clamp01 = (v: number) => v < 0 ? 0 : v > 1 ? 1 : v;

export class WakeMap {
  readonly size = 512;
  /** Côté de la zone couverte (m). */
  readonly span = 520;
  readonly tex: T.CanvasTexture;
  readonly center = new T.Vector2();
  private cv: HTMLCanvasElement; private x: CanvasRenderingContext2D;
  private idx: number[] = [];
  private foamB: HTMLCanvasElement[]; private soft: HTMLCanvasElement; private ridge: HTMLCanvasElement;

  constructor() {
    this.cv = document.createElement('canvas'); this.cv.width = this.cv.height = this.size;
    this.x = this.cv.getContext('2d')!;
    this.x.fillStyle = '#000'; this.x.fillRect(0, 0, this.size, this.size);
    this.tex = new T.CanvasTexture(this.cv);
    this.tex.flipY = false; this.tex.wrapS = this.tex.wrapT = T.ClampToEdgeWrapping;
    this.tex.minFilter = T.LinearFilter; this.tex.magFilter = T.LinearFilter; this.tex.generateMipmaps = false;
    const rng = makeRng(31);
    // taches d'écume irrégulières (rouge) avec un halo d'eau brassée (vert)
    this.foamB = [0, 1, 2, 3].map(() => {
      const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d')!;
      const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
      g.addColorStop(0, 'rgba(90,255,0,0.9)'); g.addColorStop(1, 'rgba(0,255,0,0)'); x.fillStyle = g; x.fillRect(0, 0, 64, 64);
      x.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 26; i++) {
        const a = rng() * TAU, r = Math.pow(rng(), 0.7) * 22, cx = 32 + Math.cos(a) * r, cy = 32 + Math.sin(a) * r, s = 3 + rng() * 9;
        const q = x.createRadialGradient(cx, cy, 0, cx, cy, s);
        q.addColorStop(0, `rgba(255,0,0,${0.35 + rng() * 0.4})`); q.addColorStop(1, 'rgba(255,0,0,0)'); x.fillStyle = q; x.fillRect(cx - s, cy - s, s * 2, s * 2);
      }
      return c;
    });
    this.soft = (() => {
      const c = document.createElement('canvas'); c.width = c.height = 32; const x = c.getContext('2d')!, g = x.createRadialGradient(16, 16, 0, 16, 16, 16);
      g.addColorStop(0, 'rgba(0,255,0,1)'); g.addColorStop(1, 'rgba(0,255,0,0)'); x.fillStyle = g; x.fillRect(0, 0, 32, 32); return c;
    })();
    // crête : bande allongée (bleu), un peu d'écume au sommet
    this.ridge = (() => {
      const c = document.createElement('canvas'); c.width = 64; c.height = 16; const x = c.getContext('2d')!;
      const g = x.createLinearGradient(0, 0, 0, 16); g.addColorStop(0, 'rgba(0,0,255,0)'); g.addColorStop(0.5, 'rgba(0,0,255,1)'); g.addColorStop(1, 'rgba(0,0,255,0)');
      x.fillStyle = g; x.fillRect(0, 0, 64, 16);
      x.globalCompositeOperation = 'destination-in';
      const h = x.createLinearGradient(0, 0, 64, 0); h.addColorStop(0, 'rgba(0,0,0,0)'); h.addColorStop(0.2, 'rgba(0,0,0,1)'); h.addColorStop(0.8, 'rgba(0,0,0,1)'); h.addColorStop(1, 'rgba(0,0,0,0)');
      x.fillStyle = h; x.fillRect(0, 0, 64, 16); return c;
    })();
  }

  /** Redessine la carte autour de (cx, cz). */
  draw(srcs: WakeSrc[], cx: number, cz: number, now: number): void {
    const S = this.size, px = S / this.span, x = this.x;
    // centre calé sur la grille des texels : la carte ne scintille pas quand le bateau avance
    const ox = Math.round(cx * px) / px, oz = Math.round(cz * px) / px;
    this.center.set(ox, oz);
    x.globalCompositeOperation = 'source-over'; x.globalAlpha = 1; x.fillStyle = '#000'; x.fillRect(0, 0, S, S);
    x.globalCompositeOperation = 'lighter';
    const X = (wx: number) => (wx - ox) * px + S / 2, Z = (wz: number) => (wz - oz) * px + S / 2;
    const half = this.span / 2 + 80;
    for (const s of srcs) {
      if (Math.abs(s.x - ox) > half + 300 || Math.abs(s.z - oz) > half + 300) continue;
      const k = s.k ?? 1, P = s.trail.pts, fly = s.fly ?? 0, sq = Math.sqrt(9.81 * s.L);
      // l'écume blanche dépend du nombre de Froude : un bateau lent brasse l'eau sans la faire mousser
      const fr = (v: number) => clamp01((v / sq - 0.15) / 0.35);
      // points retenus : tous les récents, un sur deux puis un sur quatre pour la vieille trace (qui s'étale de toute façon)
      const I = this.idx; I.length = 0;
      for (let i = P.length - 1; i >= 0;) {
        const p = P[i], age = now - p.t;
        if (age >= 0) I.push(i);
        i -= age < 6 ? 1 : age < 16 ? 2 : 4;
      }
      const inMap = (wx: number, wz: number, m: number) => Math.abs(wx - ox) < half + m && Math.abs(wz - oz) < half + m;
      // --- sillage de Kelvin : deux bras à ~19,5° partant de l'étrave, des crêtes en travers ---
      for (const side of [-1, 1]) {
        let lx = 0, lz = 0, has = false;
        for (let n = 0; n < I.length; n++) {
          const i = I[n], p = P[i], age = now - p.t, hull = 1 - p.fly;
          const aB = clamp01(p.v / 5) * Math.exp(-age / 16) * hull * Math.min(1, k);
          if (aB < 0.01) { has = false; continue; }
          const sp = Math.min(p.v, 14), fx = Math.sin(p.h), fz = -Math.cos(p.h), rx = -fz, rz = fx;
          const off = side * (s.B * 0.45 + age * sp * 0.354);
          const ax = p.x + fx * s.L * 0.42 + rx * off, az = p.z + fz * s.L * 0.42 + rz * off;
          if (!inMap(ax, az, 20)) { has = false; continue; }
          const aR = fr(p.v) * Math.exp(-age / 3.5) * 0.85 * hull * k;
          const aG = clamp01(p.v / 5) * Math.exp(-age / 9) * 0.35 * hull * k;
          const X1 = X(ax), Z1 = Z(az);
          if (has) {
            const w = (1.2 + age * 0.25) * px, X0 = X(lx), Z0 = Z(lz);
            x.globalAlpha = aB; x.strokeStyle = '#0000ff'; x.lineWidth = Math.max(2, w * 2.2); x.beginPath(); x.moveTo(X0, Z0); x.lineTo(X1, Z1); x.stroke();
            if (aR > 0.01) { x.globalAlpha = aR; x.strokeStyle = '#ff6000'; x.lineWidth = Math.max(1, w * 0.8); x.beginPath(); x.moveTo(X0, Z0); x.lineTo(X1, Z1); x.stroke(); }
            if (aG > 0.01) { x.globalAlpha = aG; const r = (2 + age * 0.4) * px; x.drawImage(this.soft, X1 - r, Z1 - r, r * 2, r * 2); }
          }
          // crêtes transversales derrière le bras (les petites vagues divergentes)
          if (aB > 0.05 && n % 3 === 0 && age > 0.6) {
            const ca = p.h + side * 0.95 - Math.PI / 2, len = (2.5 + Math.min(age, 10) * 0.9) * px * Math.min(1, k), c = Math.cos(ca), sn = Math.sin(ca);
            x.setTransform(c, sn, -sn, c, X(ax - rx * side * 1.5), Z(az - rz * side * 1.5));
            x.globalAlpha = aB * 0.7; x.drawImage(this.ridge, -len / 2, -2.2 * px, len, 4.4 * px); x.setTransform(1, 0, 0, 1, 0, 0);
          }
          lx = ax; lz = az; has = true;
        }
      }
      // --- sillage turbulent derrière la poupe : écume qui s'élargit, se déchire et s'efface ---
      for (let n = 0; n < I.length; n++) {
        const i = I[n], p = P[i], age = now - p.t;
        const hull = 1 - p.fly, fx = Math.sin(p.h), fz = -Math.cos(p.h);
        const sx = p.x - fx * s.L * 0.47, sz = p.z - fz * s.L * 0.47;
        const wm = s.B * 0.55 + age * 0.45 + Math.sqrt(age) * 0.8, w = wm * px;
        if (!inMap(sx, sz, wm)) continue;
        const a = fr(p.v) * (0.25 + 0.75 * Math.exp(-age / 3)) * Math.exp(-age / 10) * 0.85 * hull * k;
        const aG = clamp01(p.v / 4) * Math.exp(-age / 24) * hull * Math.min(1.2, k);
        // vers le point retenu suivant (plus ancien), on bouche les trous (image lente, bateau rapide, trace allégée)
        const q = n + 1 < I.length ? P[I[n + 1]] : null, gap = q ? Math.hypot(q.x - p.x, q.z - p.z) : 0;
        const nSub = q ? Math.min(10, Math.floor(gap / Math.max(1.5, wm * 0.6))) : 0;
        if (a > 0.02 || aG > 0.02) for (let j = 0; j <= nSub; j++) {
          const f = nSub ? j / (nSub + 1) : 0, cx = X(sx + (q ? (q.x - p.x) * f : 0)), cz = Z(sz + (q ? (q.z - p.z) * f : 0)), sd = p.seed * 7 + j;
          if (a > 0.02) {
            const ang = sd * 2.39, c = Math.cos(ang), sn = Math.sin(ang);
            x.setTransform(c, sn, -sn, c, cx, cz); x.globalAlpha = Math.min(1, a * 1.15) * (nSub ? 0.8 : 1);
            x.drawImage(this.foamB[sd & 3], -w, -w, w * 2, w * 2);
          } else { x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = aG; x.drawImage(this.soft, cx - w, cz - w, w * 2, w * 2); }
        }
        x.setTransform(1, 0, 0, 1, 0, 0);
        // traînées des foils et safrans quand ça vole : des fils d'écume fins et longs
        if (p.fly > 0.05 && s.foils && age < 14 && n > 0) {
          const q2 = P[I[n - 1]], rx = -fz, rz = fx, af = clamp01(p.v / 10) * Math.exp(-age / 4) * p.fly;
          const qfx = Math.sin(q2.h), qfz = -Math.cos(q2.h);
          x.globalAlpha = af; x.strokeStyle = '#ff9000'; x.lineWidth = Math.max(1, (0.6 + age * 0.35) * px);
          x.beginPath();
          for (const o of s.foils) { x.moveTo(X(p.x - fx * s.L * 0.3 + rx * o), Z(p.z - fz * s.L * 0.3 + rz * o)); x.lineTo(X(q2.x - qfx * s.L * 0.3 - qfz * o), Z(q2.z - qfz * s.L * 0.3 + qfx * o)); }
          x.stroke();
        }
      }
      // --- écume le long de la coque : la vague d'étrave qui s'ouvre et court jusqu'au maître-bau ---
      const hull = 1 - fly;
      if (hull > 0.05 && s.v > 0.8) {
        const fx = Math.sin(s.h), fz = -Math.cos(s.h), rx = -fz, rz = fx, a = (0.35 + 0.65 * fr(s.v)) * clamp01(s.v / 3) * hull * k;
        for (const side of [-1, 1]) {
          x.globalAlpha = a * 0.9; x.strokeStyle = '#ff8000'; x.lineWidth = Math.max(1.5, (0.8 + s.v * 0.08) * px); x.beginPath();
          for (let j = 0; j <= 8; j++) {
            const f = j / 8, along = s.L * (0.5 - f * 0.95), out = s.B * 0.5 * Math.sin(Math.min(1, f * 1.6 + 0.12) * Math.PI / 2) + 0.4 + f * s.v * 0.12;
            const wx = s.x + fx * along + rx * side * out, wz = s.z + fz * along + rz * side * out;
            if (j) x.lineTo(X(wx), Z(wz)); else x.moveTo(X(wx), Z(wz));
          }
          x.stroke();
        }
      }
    }
    x.globalAlpha = 1;
    this.tex.needsUpdate = true;
  }
}
