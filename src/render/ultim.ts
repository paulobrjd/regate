// Modèle 3D d'un trimaran Ultim de 32 m × 23 m : coque centrale à étrave perce-vagues et cockpit couvert,
// deux flotteurs, bras en arche profilés, trampolines, mât-aile de 35 m, bout-dehors, haubans sur les flotteurs,
// foils en L qui descendent des flotteurs, safrans de flotteurs et de coque centrale, dérive.
// Unités : mètres, étrave vers -z, tribord vers +x ; flottaison à y = 0 (bateau à plat, à l'arrêt).
import * as T from 'three';
import { mats, liveryTex, blade, drumTex, type ImocaParts } from './imoca';
import type { Geo } from './geo';

export const L = 32;
const sm = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** t ∈ [0,1] de l'étrave au tableau (coque centrale). */
export const HZ = (t: number) => -L / 2 + t * L;
/** Coque centrale : demi-largeur au livet, fine et tendue. */
export const HW = (t: number) => t < 0.58 ? 1.65 - 1.5 * Math.pow(1 - t / 0.58, 2.2) : 1.65 - 0.3 * Math.pow((t - 0.58) / 0.42, 1.5);
/** Hauteur du livet : étrave haute (perce-vagues), tableau plus bas. */
const HT = (t: number) => 1.95 - 0.55 * t + 0.1 * Math.sin(Math.PI * t);
/** Quille : l'étrave sort de l'eau, l'arrière effleure la surface. */
const HK = (t: number) => t < 0.42 ? 0.6 - 1.25 * (1 - Math.pow(1 - t / 0.42, 2)) : -0.65 + 0.5 * Math.pow((t - 0.42) / 0.58, 1.3);
const HC = (t: number) => 0.35 + 0.4 * Math.pow(1 - t, 3);
/** Pont : bombé en dos de baleine ; cockpit en creux sous la casquette, entre 58 % et 80 %. */
export const deckY = (t: number, w: number) => {
  const pit = sm(0.8, 0.68, Math.abs(w)) * sm(0.57, 0.61, t) * sm(0.81, 0.78, t);
  return HT(t) + 0.28 * (1 - w * w) - 0.75 * pit;
};
export const MAST_T = 0.37, MAST_Z = HZ(MAST_T), DECK = HT(MAST_T) + 0.28;
/** Winchs dans le cockpit (écoutes de voile d'avant). */
export const WINCHES = [{ x: 0.95, t: 0.66, r: 0.17 }, { x: 1.0, t: 0.74, r: 0.14 }];
/** Chariot de grand-écoute : sur le bras arrière, au niveau de la coque centrale. */
export const TRAV_T = 0.69;
export const TILLER_L = 1.1, EXT_L = 0.95;
/** Bras de liaison (t sur la coque centrale), écartement des flotteurs. */
const BEAM_F = 0.33, BEAM_A = 0.66, AMA_X = 10.4;
/** Bout-dehors (m devant l'étrave). */
const SPRIT = 4;

/** Flotteurs : z de l'étrave et longueur, demi-largeur, hauteur, quille (u ∈ [0,1] le long du flotteur). */
const AMA_Z0 = -14.8, AMA_LEN = 29.5;
const AW = (u: number) => u < 0.5 ? 0.95 - 0.88 * Math.pow(1 - u / 0.5, 2) : 0.95 - 0.35 * Math.pow((u - 0.5) / 0.5, 1.6);
const AT = (u: number) => 1.55 - 0.35 * u + 0.15 * Math.sin(Math.PI * u);
const AK = (u: number) => u < 0.35 ? 0.9 - 1.6 * (1 - Math.pow(1 - u / 0.35, 2)) : -0.7 + 0.6 * Math.pow((u - 0.35) / 0.65, 1.2);

export const ULTIM_GEO: Geo = {
  L, HZ, HW, deckY, MAST_Z, DECK, WINCHES, TRAV_T, EXT_L,
  mastTop: 35, headFwd: 0.6, mainFoot: 10.5, mainTop: 4.2, reefH: [34, 29.5, 25, 20.5], wingMast: true, sheetOnBoom: 9.5,
  sails: {
    J1: { tz: 0.2, head: 30, foot: 10.8, clewH: 0.6, out: 1.1, camber: 0.1, draft: 0.37, twist: 0.2, sag: 0.45, luffFwd: 0, leech: -0.015, footRound: 0.45, leechPow: 1 },
    J2: { tz: 1.4, head: 27.5, foot: 9.0, clewH: 1.1, out: 1.1, camber: 0.095, draft: 0.38, twist: 0.2, sag: 0.35, luffFwd: 0, leech: -0.02, footRound: 0.35, leechPow: 1 },
    J3: { tz: 4.2, head: 21, foot: 6.2, clewH: 1.6, out: 1, camber: 0.09, draft: 0.4, twist: 0.18, sag: 0.22, luffFwd: 0, leech: 0, footRound: 0.2, leechPow: 1 },
    J0: { tz: -SPRIT, head: 33.5, foot: 14.5, clewH: 1.4, out: 1.1, camber: 0.08, draft: 0.34, twist: 0.3, sag: 0.25, luffFwd: 0, leech: 0.03, footRound: 0.4, leechPow: 0.9 },
  },
  big: ['J0'], lead: { t: 0.5, k: 0.85 }, leadBig: { t: 0.66, k: 0.95 },
  sk: { helmX: 0.75, helmT: 0.775, pedT: 0.7, trimX: 0.62, trimT: 0.665 },
  // foils en L : ils descendent du flotteur (y) au lieu de coulisser en travers
  foilPos: (sx, d) => [sx * (AMA_X - 0.75), 2.6 - 2.6 * d],
  multiArm: AMA_X,
  flyH: 1.8,
};

/** Demi-section d'une coque : s ∈ [0,1] de la quille au livet. */
function section(xc: number, hk: number, hc: number, hw: number, ht: number, s: number): [number, number] {
  const k = 0.55;
  if (s <= k) { const u = s / k; return [xc * Math.pow(u, 0.7), hk + (hc - hk) * Math.pow(u, 2.1)]; }
  const v = (s - k) / (1 - k);
  return [xc + (hw - xc) * Math.pow(v, 1.4), hc + (ht - hc) * v];
}

/** Carène fermée (étrave et tableau) avec la livrée, plus son pont bombé. */
function hullMesh(z0: number, len: number, w: (u: number) => number, ht: (u: number) => number, hk: (u: number) => number,
  hc: (u: number) => number, xcK: number, deck: (u: number, w: number) => number, livery: T.Material, deckM: T.Material, x0 = 0): T.Group {
  const g = new T.Group(); g.position.x = x0;
  const N = 80, S = 20, pos: number[] = [], uv: number[] = [], colr: number[] = [], idx: number[] = [];
  const tOf = (i: number) => Math.pow(i / N, 1.1);
  for (let i = 0; i <= N; i++) {
    const u = tOf(i), W = w(u);
    for (let j = -S; j <= S; j++) {
      const s = Math.abs(j) / S, [x, y] = section(W * (xcK - 0.25 * Math.pow(1 - u, 4)), hk(u), hc(u), W, ht(u), s);
      pos.push(Math.sign(j) * x, y, z0 + u * len); uv.push(u, (j + S) / (2 * S));
      const k = y < -0.01 ? 0.18 : y < 0.07 ? 0.05 : 1; colr.push(k, k, k);
    }
  }
  const W2 = 2 * S + 1;
  for (let i = 0; i < N; i++) for (let j = 0; j < 2 * S; j++) { const a = i * W2 + j, b = a + 1, c = a + W2, d = c + 1; idx.push(a, b, c, b, d, c); }
  const cap = (i: number, flip: boolean) => {
    const u = tOf(i), ci = pos.length / 3; pos.push(0, (ht(u) + hk(u)) / 2, z0 + u * len); uv.push(u, 0.5); colr.push(1, 1, 1);
    for (let j = 0; j < 2 * S; j++) { const a = i * W2 + j; if (flip) idx.push(ci, a + 1, a); else idx.push(ci, a, a + 1); }
  };
  cap(0, true); cap(N, false);
  const hg = new T.BufferGeometry();
  hg.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); hg.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  hg.setAttribute('color', new T.Float32BufferAttribute(colr, 3)); hg.setIndex(idx); hg.computeVertexNormals();
  const hull = new T.Mesh(hg, livery); hull.castShadow = true; hull.receiveShadow = true; g.add(hull);
  // pont
  const K = 14, p: number[] = [], u2: number[] = [], id: number[] = [];
  for (let i = 0; i <= N; i++) { const u = tOf(i); for (let k = 0; k <= K; k++) { const ww = -1 + 2 * k / K; p.push(ww * w(u) * 0.995, deck(u, ww), z0 + u * len); u2.push(u * len / 6, ww + 1); } }
  for (let i = 0; i < N; i++) for (let k = 0; k < K; k++) { const a = i * (K + 1) + k, b = a + 1, c = a + K + 1, d = c + 1; id.push(a, c, b, b, c, d); }
  const dg = new T.BufferGeometry(); dg.setAttribute('position', new T.Float32BufferAttribute(p, 3)); dg.setAttribute('uv', new T.Float32BufferAttribute(u2, 2)); dg.setIndex(id); dg.computeVertexNormals();
  const dm = new T.Mesh(dg, deckM); dm.receiveShadow = true; dm.castShadow = true; g.add(dm);
  return g;
}

/** Bras de liaison : profil elliptique (corde selon z) balayé le long d'une arche, effilé vers le flotteur. */
function beamGeo(pts: T.Vector3[], chord0: number, chord1: number, th0: number, th1: number): T.BufferGeometry {
  const curve = new T.CatmullRomCurve3(pts), NS = 30, NC = 14, pos: number[] = [], idx: number[] = [];
  for (let i = 0; i <= NS; i++) {
    const u = i / NS, P = curve.getPointAt(u), Tg = curve.getTangentAt(u);
    const nx = -Tg.y, ny = Tg.x, nl = Math.hypot(nx, ny) || 1, ch = chord0 + (chord1 - chord0) * u, th = th0 + (th1 - th0) * u;
    for (let j = 0; j < NC; j++) {
      const a = j / NC * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
      // bord d'attaque arrondi devant (-z), bord de fuite effilé derrière
      const zz = c < 0 ? c * ch * 0.42 : c * ch * 0.58, tt = th * s * (c < 0 ? 1 : 1 - 0.6 * c);
      pos.push(P.x + nx / nl * tt / 2, P.y + ny / nl * tt / 2, P.z + zz);
    }
  }
  for (let i = 0; i < NS; i++) for (let j = 0; j < NC; j++) { const a = i * NC + j, b = i * NC + (j + 1) % NC, c = a + NC, d = b + NC; idx.push(a, c, b, b, c, d); }
  const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}

/** Arche d'un bras, du livet de la coque centrale au pont du flotteur. */
function arch(t: number, sx: number): T.Vector3[] {
  const z = HZ(t), y0 = deckY(t, 0.9) - 0.15, y1 = AT((z - AMA_Z0) / AMA_LEN) + 0.05;
  const pts: T.Vector3[] = [];
  for (let k = 0; k <= 6; k++) {
    const f = k / 6, x = sx * (HW(t) * 0.85 + (AMA_X - HW(t) * 0.85) * f);
    pts.push(new T.Vector3(x, y0 + (y1 - y0) * f + 1.05 * Math.sin(Math.PI * f) * (1 - 0.3 * f), z + 0.5 * f));
  }
  return pts;
}
const archY = (t: number, f: number) => { const z = HZ(t), y0 = deckY(t, 0.9) - 0.15, y1 = AT((z - AMA_Z0) / AMA_LEN) + 0.05; return y0 + (y1 - y0) * f + 1.05 * Math.sin(Math.PI * f) * (1 - 0.3 * f); };

/** Texture de trampoline : filet tressé sombre. */
function netTex(): T.CanvasTexture {
  const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d')!;
  x.clearRect(0, 0, 128, 128); x.strokeStyle = 'rgba(30,36,42,.95)'; x.lineWidth = 3;
  for (let i = -128; i < 256; i += 16) { x.beginPath(); x.moveTo(i, 0); x.lineTo(i + 128, 128); x.stroke(); x.beginPath(); x.moveTo(i, 128); x.lineTo(i + 128, 0); x.stroke(); }
  const t = new T.CanvasTexture(c); t.wrapS = t.wrapT = T.RepeatWrapping; t.repeat.set(10, 10); return t;
}

function cables(segs: number[][][], r: number, mat: T.Material): T.Mesh {
  const gs: T.BufferGeometry[] = [];
  const up = new T.Vector3(0, 1, 0), a = new T.Vector3(), b = new T.Vector3(), d = new T.Vector3();
  for (const [p, q] of segs) {
    a.set(p[0], p[1], p[2]); b.set(q[0], q[1], q[2]); d.subVectors(b, a); const l = d.length();
    const g = new T.CylinderGeometry(r, r, l, 5, 1, true);
    g.applyQuaternion(new T.Quaternion().setFromUnitVectors(up, d.normalize())); g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
    gs.push(g);
  }
  const m = new T.Mesh(mergeAll(gs), mat); m.castShadow = true; return m;
}
function mergeAll(gs: T.BufferGeometry[]): T.BufferGeometry {
  // fusion simple de géométries non indexées de même format
  let n = 0; const ng = gs.map(g => { const h = g.index ? g.toNonIndexed() : g; n += h.attributes.position.count; return h; });
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3); let o = 0;
  for (const g of ng) { pos.set(g.attributes.position.array as Float32Array, o * 3); nor.set(g.attributes.normal.array as Float32Array, o * 3); o += g.attributes.position.count; }
  const out = new T.BufferGeometry(); out.setAttribute('position', new T.BufferAttribute(pos, 3)); out.setAttribute('normal', new T.BufferAttribute(nor, 3)); return out;
}

export function buildUltim(roll: T.Group, col: string, name: string, num: string): ImocaParts {
  const M = mats();
  const livery = new T.MeshStandardMaterial({ map: liveryTex(col, name, num), vertexColors: true, roughness: 0.22, metalness: 0.05, side: T.DoubleSide });
  // --- coque centrale ---
  roll.add(hullMesh(HZ(0), L, HW, HT, HK, HC, 0.82, deckY, livery, M.deck));
  // --- flotteurs ---
  const amaDeck = (u: number, w: number) => AT(u) + 0.18 * (1 - w * w);
  for (const sx of [-1, 1]) roll.add(hullMesh(AMA_Z0, AMA_LEN, AW, AT, AK, (u) => 0.3 + 0.3 * Math.pow(1 - u, 3), 0.85, amaDeck, livery, M.deck, sx * AMA_X));
  // --- bras de liaison en arche, carénages ---
  const beamM = new T.MeshStandardMaterial({ color: '#f1f3f4', roughness: 0.25, metalness: 0.05 });
  for (const t of [BEAM_F, BEAM_A]) for (const sx of [-1, 1]) {
    const m = new T.Mesh(beamGeo(arch(t, sx), t === BEAM_F ? 2.0 : 1.7, 1.1, 0.75, 0.42), beamM); m.castShadow = true; roll.add(m);
    // bande de couleur d'équipe sur le bras
    const st = new T.Mesh(beamGeo(arch(t, sx).map(p => p.clone().add(new T.Vector3(0, 0.02, 0))), 0.5, 0.3, 0.77, 0.44), new T.MeshStandardMaterial({ color: col, roughness: 0.4 }));
    roll.add(st);
  }
  // --- trampolines entre les bras et à l'avant du bras avant ---
  {
    const net = new T.MeshStandardMaterial({ map: netTex(), transparent: true, side: T.DoubleSide, roughness: 0.9, depthWrite: false, color: '#ffffff' });
    for (const sx of [-1, 1]) {
      const NX = 12, NZ = 10, p: number[] = [], u: number[] = [], id: number[] = [];
      for (let i = 0; i <= NZ; i++) for (let k = 0; k <= NX; k++) {
        const f = k / NX, tz = BEAM_F + (BEAM_A - BEAM_F) * i / NZ, fx = 0.02 + 0.5 * f;
        const yA = archY(BEAM_F, fx) - 0.25, yB = archY(BEAM_A, fx) - 0.25, y = yA + (yB - yA) * i / NZ - 0.15 * Math.sin(Math.PI * i / NZ) * Math.sin(Math.PI * f);
        const xh = HW(tz) * 0.9;
        p.push(sx * (xh + (AMA_X * 0.5 - xh) * f), y, HZ(tz)); u.push(f, i / NZ);
      }
      for (let i = 0; i < NZ; i++) for (let k = 0; k < NX; k++) { const a = i * (NX + 1) + k, b = a + 1, c = a + NX + 1, d = c + 1; id.push(a, c, b, b, c, d); }
      const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(p, 3)); g.setAttribute('uv', new T.Float32BufferAttribute(u, 2)); g.setIndex(id); g.computeVertexNormals();
      roll.add(new T.Mesh(g, net));
      // filet avant : triangle entre le bras avant et l'étrave
      const fp = new Float32Array([sx * HW(BEAM_F) * 0.9, archY(BEAM_F, 0.02) - 0.25, HZ(BEAM_F), sx * AMA_X * 0.45, archY(BEAM_F, 0.45) - 0.25, HZ(BEAM_F), sx * HW(0.12) * 0.9, deckY(0.12, 0.9) - 0.05, HZ(0.12)]);
      const fg = new T.BufferGeometry(); fg.setAttribute('position', new T.BufferAttribute(fp, 3)); fg.setAttribute('uv', new T.Float32BufferAttribute([0, 0, 1, 0, 0.5, 1], 2)); fg.computeVertexNormals();
      roll.add(new T.Mesh(fg, net));
    }
  }
  // --- casquette du cockpit : coque de protection avec vitrages ---
  {
    const NT = 10, NP = 14, p: number[] = [], id: number[] = [], t0 = 0.56, t1 = 0.7;
    for (let i = 0; i <= NT; i++) {
      const f = i / NT, t = t0 + (t1 - t0) * f, a = HW(t) * 0.82, h = 0.25 + 0.75 * Math.min(1, f * 2.5);
      for (let k = 0; k <= NP; k++) { const ph = Math.PI * k / NP, c = Math.cos(ph), s = Math.sin(ph); p.push(a * Math.sign(c) * Math.pow(Math.abs(c), 0.35), deckY(t, 0.82) - 0.05 + h * Math.pow(s, 0.3), HZ(t)); }
    }
    for (let i = 0; i < NT; i++) for (let k = 0; k < NP; k++) { const a = i * (NP + 1) + k, b = a + 1, c = a + NP + 1, d = c + 1; id.push(a, c, b, b, c, d); }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(p, 3)); g.setIndex(id); g.computeVertexNormals();
    const roof = new T.Mesh(g, new T.MeshStandardMaterial({ color: '#e4e8ea', roughness: 0.3, side: T.DoubleSide })); roof.castShadow = true; roll.add(roof);
    const win = new T.Mesh(new T.BoxGeometry(HW(0.57) * 1.3, 0.35, 0.04), M.glass); win.position.set(0, deckY(0.57, 0.5) + 0.55, HZ(0.575)); win.rotation.x = -0.8; roll.add(win);
    for (const sx of [-1, 1]) { const sw = new T.Mesh(new T.BoxGeometry(0.04, 0.3, 2.6), M.glass); sw.position.set(sx * HW(0.64) * 0.8, deckY(0.64, 0.8) + 0.62, HZ(0.64)); roll.add(sw); }
  }
  // --- winchs, colonne de moulin à café, écrans ---
  const winches: { g: T.Group; i: number; sx: number }[] = [];
  const drumM = new T.MeshStandardMaterial({ map: drumTex(), roughness: 0.3, metalness: 0.85 });
  WINCHES.forEach((wp, i) => { for (const sx of [-1, 1]) {
    const x = sx * wp.x, t = wp.t, y = deckY(t, x / HW(t));
    const g = new T.Group(); g.position.set(x, y, HZ(t)); roll.add(g);
    const w = new T.Mesh(new T.CylinderGeometry(wp.r, wp.r * 1.2, 0.3, 20), drumM); w.position.y = 0.18; w.castShadow = true; g.add(w);
    const top = new T.Mesh(new T.CylinderGeometry(wp.r * 0.7, wp.r * 0.9, 0.09, 14), M.carbon); top.position.y = 0.37; g.add(top);
    winches.push({ g, i, sx });
  } });
  const floor = (t: number) => deckY(t, 0);
  { const ped = new T.Mesh(new T.CylinderGeometry(0.09, 0.14, 0.95, 12), M.carbon); ped.position.set(0, floor(0.7) + 0.47, HZ(0.7)); roll.add(ped);
    const scr = new T.Mesh(new T.PlaneGeometry(0.9, 0.4), new T.MeshBasicMaterial({ color: '#3fa7ff' })); scr.position.set(0, floor(0.6) + 0.95, HZ(0.585)); roll.add(scr); }
  // --- grand-écoute : rail sur le bras arrière ---
  { const track = new T.Mesh(new T.BoxGeometry(HW(TRAV_T) * 1.4, 0.06, 0.12), M.metal); track.position.set(0, deckY(TRAV_T, 0) + 0.06, HZ(TRAV_T)); roll.add(track); }
  const car = new T.Mesh(new T.BoxGeometry(0.26, 0.12, 0.18), M.dark); car.position.set(0, deckY(TRAV_T, 0) + 0.14, HZ(TRAV_T)); roll.add(car);
  // --- barre franche dans le cockpit, avec son stick ---
  const tiller = new T.Group(); tiller.position.set(0, floor(0.8) + 0.45, HZ(0.8)); roll.add(tiller);
  { const g = new T.CylinderGeometry(0.03, 0.045, TILLER_L, 12); g.rotateX(Math.PI / 2); g.translate(0, 0, -TILLER_L / 2);
    tiller.add(new T.Mesh(g, M.carbon)); }
  const tillerExt = new T.Group(); tillerExt.position.set(0, 0, -TILLER_L); tiller.add(tillerExt);
  { const g = new T.CylinderGeometry(0.016, 0.016, EXT_L, 8); g.translate(0, EXT_L / 2, 0); tillerExt.add(new T.Mesh(g, M.carbon)); }
  // --- bout-dehors et sous-barbe ---
  { const bs = new T.Mesh(new T.CylinderGeometry(0.08, 0.14, SPRIT + 1.5, 10), M.carbon); bs.rotation.x = Math.PI / 2 - 0.04; bs.position.set(0, HT(0) - 0.05, HZ(0) - SPRIT / 2 + 0.6); roll.add(bs); }
  // --- mât-aile ---
  const mg = new T.CylinderGeometry(0.16, 0.28, 35, 20); mg.scale(1, 1, 2.6);
  const mast = new T.Mesh(mg, M.carbon); mast.position.set(0, DECK + 17.5, MAST_Z); mast.castShadow = true; roll.add(mast);
  for (const [hgt, len] of [[12, 2.6], [22, 2.0], [29, 1.4]]) for (const sx of [-1, 1]) {
    const sp = new T.Mesh(new T.BoxGeometry(len, 0.09, 0.22), M.carbon); sp.position.set(sx * len / 2, hgt - 17.5, 0.2); sp.rotation.y = sx * 0.2; mast.add(sp);
  }
  const boomG = new T.Group(); boomG.position.set(0, DECK + 1.6, MAST_Z + 0.55); roll.add(boomG);
  { const bg = new T.CylinderGeometry(0.12, 0.2, 11, 12); bg.rotateX(Math.PI / 2); bg.translate(0, 0, 5.5); bg.scale(1, 2.0, 1);
    const boom = new T.Mesh(bg, M.carbon); boom.castShadow = true; boomG.add(boom); }
  // --- gréement dormant : haubans sur les flotteurs, étais, sous-barbe, martingales ---
  {
    const segs: number[][][] = [];
    const top = [0, DECK + 34.5, MAST_Z], hi = [0, DECK + 30, MAST_Z - 0.2];
    for (const sx of [-1, 1]) {
      const cp = [sx * (AMA_X - 0.2), AT((MAST_Z + 1 - AMA_Z0) / AMA_LEN) + 0.15, MAST_Z + 1];
      segs.push([top, cp], [hi, cp], [[0, DECK + 22, MAST_Z], cp]);
      // martingales de flotteur (de l'étrave du flotteur à la sous-barbe)
      segs.push([[sx * AMA_X, AT(0.02) - 0.2, AMA_Z0 + 0.6], [0, HK(0.02) + 0.2, HZ(0.02)]]);
    }
    segs.push([[0, HT(0) - 0.05, HZ(0) - SPRIT + 0.5], hi]); // étai de J0
    segs.push([[0, HT(0) + 0.3, HZ(0) + 0.2], [0, DECK + 30.5, MAST_Z]]); // étai de J1
    segs.push([[0, HT(0.13) + 0.25, HZ(0.13)], [0, DECK + 23, MAST_Z]]); // étai de trinquette
    segs.push([[0, HT(0) - 0.1, HZ(0) - SPRIT + 0.5], [0, HK(0.03), HZ(0.03)]]); // sous-barbe
    roll.add(cables(segs, 0.012, new T.MeshStandardMaterial({ color: '#2a2f33', roughness: 0.5 })));
  }
  // --- dérive centrale ---
  const keelG = new T.Group(); keelG.position.set(0, HK(0.45) + 0.1, HZ(0.45)); roll.add(keelG);
  { const fin = blade(1.3, 0.12, 4.2, M.carbon); fin.castShadow = true; keelG.add(fin); }
  // --- foils en L dans les flotteurs (descendent quand ils sont sortis), avec plan porteur horizontal ---
  const mkFoil = (sx: number) => {
    const g = new T.Group();
    const shaft = blade(0.95, 0.12, 5.2, M.carbon); shaft.position.y = 1.6; g.add(shaft);
    const tip = blade(0.8, 0.12, 3.2, M.carbon); tip.rotation.z = -sx * (Math.PI / 2 - 0.18); tip.position.set(0, -3.55, 0); g.add(tip);
    const elbow = new T.Mesh(new T.SphereGeometry(0.22, 10, 8), M.carbon); elbow.scale.set(0.6, 1, 2.2); elbow.position.set(0, -3.6, 0.1); g.add(elbow);
    const [x, y] = ULTIM_GEO.foilPos!(sx, 0); g.position.set(x, y, HZ(BEAM_F) + 1.6); roll.add(g); return g;
  };
  const foilP = mkFoil(-1), foilS = mkFoil(1);
  // --- safrans : coque centrale et flotteurs, avec plan porteur en T ---
  const ruds = [[0, HZ(0.975), HK(0.975)], [-AMA_X, AMA_Z0 + AMA_LEN - 0.6, AK(0.98)], [AMA_X, AMA_Z0 + AMA_LEN - 0.6, AK(0.98)]].map(([x, z, y]) => {
    const g = new T.Group(); g.position.set(x, y + 0.6, z);
    const bl = blade(0.8, 0.11, 3.4, M.carbon); bl.position.y = 0.3; g.add(bl);
    const el = new T.Mesh(new T.BoxGeometry(1.6, 0.06, 0.45), M.carbon); el.position.y = -3.0; g.add(el);
    roll.add(g); return g;
  });
  // manivelles (montrées quand le skipper mouline)
  const handles = [-1, 1].map(sx => {
    const wp = WINCHES[0], g = new T.Group(); g.position.set(sx * wp.x, deckY(wp.t, wp.x / HW(wp.t)) + 0.43, HZ(wp.t));
    const arm = new T.Mesh(new T.BoxGeometry(0.25, 0.025, 0.035), M.metal); arm.position.x = 0.125; g.add(arm);
    const grip = new T.Mesh(new T.CylinderGeometry(0.022, 0.022, 0.12, 8), M.dark); grip.position.set(0.25, 0.07, 0); g.add(grip);
    g.visible = false; roll.add(g); return g;
  });
  const pedCrank = new T.Group(); pedCrank.position.set(0, floor(0.7) + 0.95, HZ(0.7)); roll.add(pedCrank);
  for (const sx of [-1, 1]) {
    const arm = new T.Mesh(new T.BoxGeometry(0.03, 0.22, 0.03), M.metal); arm.position.set(sx * 0.1, sx * 0.1, 0); pedCrank.add(arm);
    const grip = new T.Mesh(new T.CylinderGeometry(0.02, 0.02, 0.12, 8), M.dark); grip.rotation.z = Math.PI / 2; grip.position.set(sx * 0.16, sx * 0.2, 0); pedCrank.add(grip);
  }
  return { roll, mast, boomG, keelG, foilP, foilS, ruds, car, tiller, tillerExt, winches, handles, pedCrank };
}
