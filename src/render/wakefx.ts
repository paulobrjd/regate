// Carte d'écume : une texture centrée sur le joueur, peinte par la carte graphique à chaque image
// (des milliers de petites formes additionnées en un seul appel de dessin), que la mer lit directement.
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

/** Cellules de l'atlas : tache d'écume, rond doux, crête, trait. */
const FOAM = 0, SOFT = 1, RIDGE = 2, BAR = 3;
const MAXI = 14000;

export class WakeMap {
  readonly size = 1024;
  /** Côté de la zone couverte (m). */
  readonly span = 440;
  readonly rt: T.WebGLRenderTarget;
  readonly center = new T.Vector2();
  get tex(): T.Texture { return this.rt.texture; }
  private idx: number[] = [];
  private scene = new T.Scene(); private cam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private mesh: T.InstancedMesh; private iA: Float32Array; private iB: Float32Array; private iC: Float32Array;
  private aA: T.InstancedBufferAttribute; private aB: T.InstancedBufferAttribute; private aC: T.InstancedBufferAttribute;
  private n = 0; private ox = 0; private oz = 0;
  private clr = new T.Color();

  constructor() {
    this.rt = new T.WebGLRenderTarget(this.size, this.size, { depthBuffer: false, stencilBuffer: false, minFilter: T.LinearFilter, magFilter: T.LinearFilter, generateMipmaps: false });
    // atlas 2×2 : tache d'écume (R taches, G halo), rond doux, crête, trait
    const c = document.createElement('canvas'); c.width = c.height = 256; const x = c.getContext('2d')!;
    x.fillStyle = '#000'; x.fillRect(0, 0, 256, 256);
    const rng = makeRng(31);
    { // tache d'écume
      const g = x.createRadialGradient(64, 64, 0, 64, 64, 62); g.addColorStop(0, 'rgba(0,255,0,0.9)'); g.addColorStop(1, 'rgba(0,255,0,0)'); x.fillStyle = g; x.fillRect(0, 0, 128, 128);
      x.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 40; i++) {
        const a = rng() * TAU, r = Math.pow(rng(), 0.7) * 44, cx = 64 + Math.cos(a) * r, cy = 64 + Math.sin(a) * r, s = 6 + rng() * 16;
        const q = x.createRadialGradient(cx, cy, 0, cx, cy, s); q.addColorStop(0, `rgba(255,0,0,${0.3 + rng() * 0.4})`); q.addColorStop(1, 'rgba(255,0,0,0)'); x.fillStyle = q; x.fillRect(cx - s, cy - s, s * 2, s * 2);
      }
      x.globalCompositeOperation = 'source-over';
    }
    { const g = x.createRadialGradient(192, 64, 0, 192, 64, 62); g.addColorStop(0, '#fff'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(128, 0, 128, 128); }
    { // crête : bande, bouts adoucis
      for (let i = 0; i < 128; i++) { const e = Math.min(1, i / 26, (127 - i) / 26); const g = x.createLinearGradient(0, 128, 0, 256); g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.5, `rgba(255,255,255,${e})`); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(i, 128 + 40, 1, 48); }
    }
    { // trait : profil doux en travers, plein en long
      const g = x.createLinearGradient(0, 128, 0, 256); g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.5, '#fff'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(128, 128, 128, 128);
    }
    const atlas = new T.CanvasTexture(c); atlas.flipY = false; atlas.generateMipmaps = false; atlas.minFilter = T.LinearFilter;
    const geo = new T.InstancedBufferGeometry(); const pl = new T.PlaneGeometry(1, 1);
    geo.index = pl.index; geo.setAttribute('position', pl.attributes.position); geo.setAttribute('uv', pl.attributes.uv);
    this.iA = new Float32Array(MAXI * 4); this.iB = new Float32Array(MAXI * 4); this.iC = new Float32Array(MAXI * 4);
    this.aA = new T.InstancedBufferAttribute(this.iA, 4).setUsage(T.DynamicDrawUsage) as T.InstancedBufferAttribute;
    this.aB = new T.InstancedBufferAttribute(this.iB, 4).setUsage(T.DynamicDrawUsage) as T.InstancedBufferAttribute;
    this.aC = new T.InstancedBufferAttribute(this.iC, 4).setUsage(T.DynamicDrawUsage) as T.InstancedBufferAttribute;
    geo.setAttribute('iA', this.aA); geo.setAttribute('iB', this.aB); geo.setAttribute('iC', this.aC);
    const mat = new T.ShaderMaterial({
      uniforms: { atlas: { value: atlas }, hs: { value: this.span / 2 } },
      vertexShader: 'attribute vec4 iA,iB,iC;uniform float hs;varying vec2 vUv;varying vec3 vC;void main(){vec2 q=position.xy*iA.zw;q=vec2(q.x*iB.x-q.y*iB.y,q.x*iB.y+q.y*iB.x);vec2 o=vec2(mod(iB.z,2.),floor(iB.z*.5))*.5;vUv=o+(.02+uv*.96)*.5;vC=iC.rgb;gl_Position=vec4((iA.xy+q)/hs,0.,1.);}',
      fragmentShader: 'uniform sampler2D atlas;varying vec2 vUv;varying vec3 vC;void main(){gl_FragColor=vec4(texture2D(atlas,vUv).rgb*vC,1.);}',
      blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneFactor, blendEquation: T.AddEquation, depthTest: false, depthWrite: false, transparent: true,
    });
    this.mesh = new T.InstancedMesh(geo as unknown as T.BufferGeometry, mat, MAXI); this.mesh.frustumCulled = false; this.mesh.count = 0;
    this.scene.add(this.mesh);
  }

  /** Une forme : centre (monde), taille (m), angle, cellule, couleur par canal (déjà multipliée par l'opacité). */
  private put(x: number, z: number, sx: number, sy: number, ang: number, cell: number, r: number, g: number, b: number): void {
    if (this.n >= MAXI) return;
    const i = this.n++ * 4;
    this.iA[i] = x - this.ox; this.iA[i + 1] = z - this.oz; this.iA[i + 2] = sx; this.iA[i + 3] = sy;
    this.iB[i] = Math.cos(ang); this.iB[i + 1] = Math.sin(ang); this.iB[i + 2] = cell;
    this.iC[i] = r; this.iC[i + 1] = g; this.iC[i + 2] = b;
  }
  private line(x0: number, z0: number, x1: number, z1: number, w: number, r: number, g: number, b: number): void {
    const dx = x1 - x0, dz = z1 - z0, len = Math.hypot(dx, dz);
    this.put((x0 + x1) / 2, (z0 + z1) / 2, len + w * 0.6, w, Math.atan2(dz, dx), BAR, r, g, b);
  }

  /** Prépare la carte autour de (cx, cz) ; render() la peint. */
  draw(srcs: WakeSrc[], cx: number, cz: number, now: number): void {
    const tx = this.span / this.size, ox = Math.round(cx / tx) * tx, oz = Math.round(cz / tx) * tx;
    this.center.set(ox, oz); this.ox = ox; this.oz = oz; this.n = 0;
    const half = this.span / 2 + 40;
    for (const s of srcs) {
      if (Math.abs(s.x - ox) > half + 300 || Math.abs(s.z - oz) > half + 300) continue;
      const k = s.k ?? 1, P = s.trail.pts, fly = s.fly ?? 0, sq = Math.sqrt(9.81 * s.L);
      // l'écume blanche dépend du nombre de Froude : un bateau lent brasse l'eau sans la faire mousser
      const fr = (v: number) => clamp01((v / sq - 0.15) / 0.35);
      // points retenus : tous les récents, un sur deux puis un sur quatre pour la vieille trace
      const I = this.idx; I.length = 0;
      for (let i = P.length - 1; i >= 0;) { const age = now - P[i].t; if (age >= 0) I.push(i); i -= age < 6 ? 1 : age < 16 ? 2 : 4; }
      const inMap = (wx: number, wz: number, m: number) => Math.abs(wx - ox) < half + m && Math.abs(wz - oz) < half + m;
      // --- sillage de Kelvin : deux bras à ~19,5° partant de l'étrave, des crêtes en travers ---
      for (const side of [-1, 1]) {
        let lx = 0, lz = 0, has = false;
        for (let n = 0; n < I.length; n++) {
          const p = P[I[n]], age = now - p.t, hull = 1 - p.fly;
          const aB = clamp01(p.v / 5) * Math.exp(-age / 16) * hull * Math.min(1, k);
          if (aB < 0.01) { has = false; continue; }
          const sp = Math.min(p.v, 14), fx = Math.sin(p.h), fz = -Math.cos(p.h), rx = -fz, rz = fx;
          const off = side * (s.B * 0.45 + age * sp * 0.354);
          const ax = p.x + fx * s.L * 0.42 + rx * off, az = p.z + fz * s.L * 0.42 + rz * off;
          if (!inMap(ax, az, 20)) { has = false; continue; }
          const aR = fr(p.v) * Math.exp(-age / 3.5) * 0.8 * hull * k;
          const aG = clamp01(p.v / 5) * Math.exp(-age / 9) * 0.3 * hull * k;
          if (has) {
            const w = 1.2 + age * 0.25;
            this.line(lx, lz, ax, az, w * 2.2, 0, 0, aB);
            if (aR > 0.01) this.line(lx, lz, ax, az, w * 0.8, aR, aR * 0.4, 0);
            if (aG > 0.01) { const r = 4 + age * 0.8; this.put(ax, az, r, r, 0, SOFT, 0, aG, 0); }
          }
          if (aB > 0.05 && n % 3 === 0 && age > 0.6) {
            const len = (2.5 + Math.min(age, 10) * 0.9) * Math.min(1, k);
            this.put(ax - rx * side * 1.5, az - rz * side * 1.5, len, 4.4, p.h + side * 0.95 - Math.PI / 2, RIDGE, 0, 0, aB * 0.7);
          }
          lx = ax; lz = az; has = true;
        }
      }
      // --- sillage turbulent derrière la poupe : écume qui s'élargit, se déchire et s'efface ---
      for (let n = 0; n < I.length; n++) {
        const p = P[I[n]], age = now - p.t, hull = 1 - p.fly, fx = Math.sin(p.h), fz = -Math.cos(p.h);
        const sx = p.x - fx * s.L * 0.47, sz = p.z - fz * s.L * 0.47;
        const wm = s.B * 0.55 + age * 0.45 + Math.sqrt(age) * 0.8;
        if (!inMap(sx, sz, wm)) continue;
        const a = fr(p.v) * (0.25 + 0.75 * Math.exp(-age / 3)) * Math.exp(-age / 10) * 0.85 * hull * k;
        const aG = clamp01(p.v / 4) * Math.exp(-age / 24) * hull * Math.min(1.2, k);
        const q = n + 1 < I.length ? P[I[n + 1]] : null, gap = q ? Math.hypot(q.x - p.x, q.z - p.z) : 0;
        const nSub = q ? Math.min(10, Math.floor(gap / Math.max(1.5, wm * 0.6))) : 0;
        if (a > 0.02 || aG > 0.02) for (let j = 0; j <= nSub; j++) {
          const f = nSub ? j / (nSub + 1) : 0, cx2 = sx + (q ? (q.x - p.x) * f : 0), cz2 = sz + (q ? (q.z - p.z) * f : 0), sd = p.seed * 7 + j;
          if (a > 0.02) { const al = Math.min(1, a * 1.15) * (nSub ? 0.8 : 1); this.put(cx2, cz2, wm * 2, wm * 2, sd * 2.39, FOAM, al, al, 0); }
          else this.put(cx2, cz2, wm * 2, wm * 2, 0, SOFT, 0, aG, 0);
        }
        // traînées des foils et safrans quand ça vole : des fils d'écume fins et longs
        if (p.fly > 0.05 && s.foils && age < 14 && n > 0) {
          const q2 = P[I[n - 1]], rx = -fz, rz = fx, af = clamp01(p.v / 10) * Math.exp(-age / 4) * p.fly;
          const qfx = Math.sin(q2.h), qfz = -Math.cos(q2.h), w = 0.6 + age * 0.35;
          for (const o of s.foils) this.line(p.x - fx * s.L * 0.3 + rx * o, p.z - fz * s.L * 0.3 + rz * o, q2.x - qfx * s.L * 0.3 - qfz * o, q2.z - qfz * s.L * 0.3 + qfx * o, w, af, af * 0.55, 0);
        }
      }
      // --- écume le long de la coque : la vague d'étrave qui s'ouvre et court jusqu'au maître-bau ---
      const hull = 1 - fly;
      if (hull > 0.05 && s.v > 0.8) {
        const fx = Math.sin(s.h), fz = -Math.cos(s.h), rx = -fz, rz = fx, a = (0.35 + 0.65 * fr(s.v)) * clamp01(s.v / 3) * hull * k * 0.9;
        const w = 0.8 + s.v * 0.08;
        for (const side of [-1, 1]) {
          let px = 0, pz = 0;
          for (let j = 0; j <= 8; j++) {
            const f = j / 8, along = s.L * (0.5 - f * 0.95), out = s.B * 0.5 * Math.sin(Math.min(1, f * 1.6 + 0.12) * Math.PI / 2) + 0.4 + f * s.v * 0.12;
            const wx = s.x + fx * along + rx * side * out, wz = s.z + fz * along + rz * side * out;
            if (j) this.line(px, pz, wx, wz, w, a, a * 0.5, 0);
            px = wx; pz = wz;
          }
        }
      }
    }
    this.mesh.count = this.n;
    for (const a of [this.aA, this.aB, this.aC]) { a.clearUpdateRanges(); a.addUpdateRange(0, this.n * 4); a.needsUpdate = true; }
  }

  /** Peint la carte dans sa texture (à appeler avant le rendu de la scène). */
  render(ren: T.WebGLRenderer): void {
    const prevT = ren.getRenderTarget(), prevA = ren.getClearAlpha(); ren.getClearColor(this.clr);
    ren.setRenderTarget(this.rt); ren.setClearColor(0x000000, 1); ren.clear(true, false, false);
    if (this.n) ren.render(this.scene, this.cam);
    ren.setRenderTarget(prevT); ren.setClearColor(this.clr, prevA);
  }
}
